import { createHmac, randomBytes, randomUUID, timingSafeEqual } from "crypto";
import prisma from "../../prisma/client";
import { resolveEventSocialShare } from "../event/event-social-share.service";
import { z } from "zod";
import { Prisma, type PaymentMethod } from "@prisma/client";
import { completeReservedPayment } from "./payment-finalization";
import { smartPayPilotEmail } from "../smartpay/smartpay-pilot";
import { getSmartPayCheckout } from "../smartpay/smartpay-checkout";
import { calculateSettlement, percentageCommission, settlementRates } from "../settlement/settlement.service";
import { calculatePromoterCommission } from "./promoter-commission";
import { consumeWhatsAppCheckoutVerification, WhatsAppCheckoutVerificationRequired } from "../whatsapp/whatsapp-checkout-verification.service";
import { automaticWhatsAppConfirmationEnabled, resolveWhatsAppPurchaseConsent } from "../whatsapp/whatsapp-chat-consent.service";
import { resolveTicketPurchaseChannel } from "../whatsapp/whatsapp-checkout-link.service";
import { calculateTicketLineAmounts } from "../ticket/ticket-line-amounts";

import {
  findExistingPreparation, PaymentPreparationConflict, preparationDigest, reusePreparation,
} from "./payment-preparation.service";

import { issueUnifiedQuote, processingCost, readUnifiedPricing, unifiedAmounts, validUnifiedQuote } from "./unified-pricing.service";

class PayPhonePreparationRejected extends Error {}

const billingSchema = z.object({
  name: z.string().trim().min(1).max(150),
  email: z.string().trim().email().max(254),
  phone: z.string().trim().min(5).max(30),
  documentType: z.enum(["cedula", "ruc", "passport"]),
  documentNumber: z.string().trim().min(3).max(30),
  billingName: z.string().trim().min(1).max(150),
}).superRefine((data, ctx) => {
  const patterns = { cedula: /^\d{10}$/, ruc: /^\d{13}$/, passport: /^[a-zA-Z0-9-]{3,30}$/ };
  if (!patterns[data.documentType].test(data.documentNumber)) {
    ctx.addIssue({ code: "custom", path: ["documentNumber"], message: "Número de identificación inválido." });
  }
});

type PurchaseItem = { eventId: string; eventTicketTypeId: string; quantity: number };

function configuration() {
  const { PAYPHONE_TOKEN, PAYPHONE_STORE_ID, PAYPHONE_RESPONSE_URL, PAYPHONE_CURRENCY, TICKET_TAX_RATE } = process.env;
  const taxRate = Number(TICKET_TAX_RATE);
  if (!PAYPHONE_TOKEN || !PAYPHONE_STORE_ID || !PAYPHONE_RESPONSE_URL || !PAYPHONE_CURRENCY || !/^[A-Z]{3}$/.test(PAYPHONE_CURRENCY) ||
      !TICKET_TAX_RATE || !Number.isFinite(taxRate) || taxRate < 0 || taxRate > 1) {
    throw new Error("La configuración de pagos está incompleta.");
  }
  const responseUrl = new URL(PAYPHONE_RESPONSE_URL);
  if (responseUrl.protocol !== "https:" &&
      !(responseUrl.protocol === "http:" && responseUrl.hostname === "localhost")) {
    throw new Error("La URL de respuesta de pagos no es válida.");
  }
  return { token: PAYPHONE_TOKEN, storeId: PAYPHONE_STORE_ID, responseUrl: responseUrl.href, currency: PAYPHONE_CURRENCY, taxRate };
}

function localAbandonmentSeconds() {
  const seconds = Number(process.env.PAYPHONE_LOCAL_ABANDON_AFTER_SECONDS);
  if (process.env.NODE_ENV !== "development" || !Number.isSafeInteger(seconds) || seconds < 30) return;
  const localHost = (value?: string) => value && URL.canParse(value)
    && ["localhost", "127.0.0.1", "[::1]"].includes(new URL(value).hostname);
  if (localHost(process.env.DATABASE_URL) && localHost(process.env.PAYPHONE_RESPONSE_URL)) return seconds;
}

function cancellationProof(token: string, paymentId: string) {
  return createHmac("sha256", token).update(`payphone-button-cancel:${paymentId}`).digest();
}

async function requestPayphone(path: string, token: string, body: object) {
  const response = await fetch(`https://pay.payphonetodoesposible.com/api/button/${path}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) {
    if (path === "Prepare" && response.status === 400) {
      const error = await response.json().catch(() => null);
      if (error?.errorCode === 800) throw new PayPhonePreparationRejected();
    }
    throw new Error("PayPhone no pudo procesar la solicitud.");
  }
  return await response.json() as Record<string, any>;
}

const SMARTPAY_RESERVATION_MINUTES = 15;

export async function quotePayment(items: PurchaseItem[]) {
  const config = configuration();
  if (!Array.isArray(items) || !items.length || items.length > 20 ||
      items.some(item => !item || typeof item.eventId !== "string" ||
        typeof item.eventTicketTypeId !== "string" ||
        !Number.isSafeInteger(item.quantity) || item.quantity < 1 || item.quantity > 50) ||
      new Set(items.map(item => item.eventTicketTypeId)).size !== items.length ||
      new Set(items.map(item => item.eventId)).size !== 1) {
    throw new Error("La selección de entradas no es válida.");
  }
  const types = await prisma.eventTicketType.findMany({
    where: { id: { in: items.map(item => item.eventTicketTypeId) } },
    include: { event: true },
  });
  const pricing = readUnifiedPricing(types[0]?.event.unifiedPricing ?? null);
  const lines = items.map(item => {
    const type = types.find(entry => entry.id === item.eventTicketTypeId);
    if (!type || type.eventId !== item.eventId || type.event.publicationStatus !== "published" || type.event.eventDate <= new Date() ||
        (type.validUntil && type.validUntil < new Date()) || type.quantity < item.quantity ||
        !Number.isFinite(type.price) || type.price < 0) {
      throw new Error("Una entrada no está disponible.");
    }
    const unit = pricing?.units.find(entry => entry.id === type.id);
    if (pricing && !unit) throw new Error("La entrada no tiene un precio publicado.");
    const { subtotal, tax } = unit
      ? { subtotal: (unit.total - unit.tax) * item.quantity, tax: unit.tax * item.quantity }
      : calculateTicketLineAmounts(type.price, item.quantity, config.taxRate);
    return { name: type.name, quantity: item.quantity, amount: subtotal, tax };
  });
  const subtotal = lines.reduce((sum, line) => sum + line.amount, 0);
  const tax = lines.reduce((sum, line) => sum + line.tax, 0);
  const pilotEmail = smartPayPilotEmail();
  return {
    lines: lines.map(({ name, quantity, amount }) => ({ name, quantity, amount })),
    subtotal,
    tax,
    total: subtotal + tax,
    taxRate: pricing?.taxRate ?? config.taxRate,
    ...(pricing ? { unifiedPricing: true, quoteToken: issueUnifiedQuote(config.token, pricing, items[0].eventId, items, unifiedAmounts(pricing, items).buyerTotal) } : {}),
    currency: config.currency,
    smartPayReservationMinutes: SMARTPAY_RESERVATION_MINUTES,
    smartPayAvailable: pilotEmail !== null && config.currency === "USD" && subtotal + tax > 0 && Boolean(await prisma.smartPayConnection.findFirst({
      where: {
        status: "ACTIVE",
        organizer: { role: "publisher", ...(pilotEmail ? { email: { equals: pilotEmail, mode: "insensitive" } } : {}) },
        events: { some: { id: items[0].eventId, userId: types[0].event.userId, smartPayPaused: false } },
      },
      select: { id: true },
    })),
  };
}

export async function preparePayment(userId: string, items: PurchaseItem[], expectedTotal?: number, billingData?: unknown, termsAccepted?: unknown, promoterCode?: unknown, whatsappCheckoutToken?: unknown, whatsappVerificationCode?: unknown, idempotencyKey?: unknown, eventSocialShareCode?: unknown, method: PaymentMethod = "PAYPHONE", quoteToken?: unknown) {
  const payphone = method === "PAYPHONE" ? configuration() : undefined;
  const billingTaxRate = process.env.TICKET_TAX_RATE;
  const taxRate = payphone?.taxRate ?? Number(billingTaxRate);
  if (!billingTaxRate || !Number.isFinite(taxRate) || taxRate < 0 || taxRate > 1) {
    throw new Error("La configuración de impuestos está incompleta.");
  }
  const currency = payphone?.currency ?? "USD";
  if (!Array.isArray(items) || items.length === 0 || items.length > 20 ||
      items.some(item => !item || typeof item.eventId !== "string" ||
        typeof item.eventTicketTypeId !== "string" ||
        !Number.isSafeInteger(item.quantity) || item.quantity < 1 || item.quantity > 50) ||
      new Set(items.map(item => item.eventTicketTypeId)).size !== items.length ||
      new Set(items.map(item => item.eventId)).size !== 1) {
    throw new Error("La selección de entradas no es válida.");
  }

  if (termsAccepted !== true) throw new Error("Debes aceptar los términos y condiciones.");
  if (promoterCode !== undefined && (typeof promoterCode !== "string" || !promoterCode.trim() || promoterCode.trim().length > 64)) throw new Error("Código de promotor inválido.");
  if (idempotencyKey !== undefined && (typeof idempotencyKey !== "string" || !z.uuid().safeParse(idempotencyKey).success)) {
    throw new PaymentPreparationConflict("INVALID_CHECKOUT_KEY", "La clave de compra es inválida.");
  }
  if (expectedTotal !== undefined && (!Number.isSafeInteger(expectedTotal) || Number(expectedTotal) < 0)) {
    throw new Error("El precio de compra no es válido.");
  }
  const billing = billingSchema.parse(billingData);
  const checkoutKey = idempotencyKey ? preparationDigest([userId, idempotencyKey.toLowerCase()]) : undefined;
  const fingerprint = preparationDigest({
    items: items.map(({ eventId, eventTicketTypeId, quantity }) => ({ eventId, eventTicketTypeId, quantity }))
      .sort((a, b) => a.eventTicketTypeId.localeCompare(b.eventTicketTypeId)),
    expectedTotal, billing, promoterCode: typeof promoterCode === "string" ? promoterCode.trim() : undefined,
    whatsappCheckoutToken, whatsappVerificationCode,
    ...(method === "SMARTPAY" ? { method } : {}),
  });
  const rates = await settlementRates();
  const paymentId = randomUUID();
  const purchase = await prisma.$transaction(async tx => {
    const existing = await findExistingPreparation(tx, userId, items[0].eventId, checkoutKey, fingerprint);
    if (existing) return { existing } as const;
    let promoter: { id: string; commissionType: string | null; commissionValue: number | null } | null = null;
    if (typeof promoterCode === "string") {
      const locked = await tx.$queryRaw<{ id: string; commissionType: string | null; commissionValue: number | null }[]>`SELECT "id", "commissionType", "commissionValue" FROM "EventPromoter" WHERE "eventId" = ${items[0].eventId} AND "code" = ${promoterCode.trim()} AND "status" = 'accepted' AND "commissionType" IS NOT NULL AND "commissionValue" IS NOT NULL FOR UPDATE`;
      promoter = locked[0] ?? null;
      if (!promoter || !["percent", "fixed"].includes(promoter.commissionType!) || !promoter.commissionValue) throw new Error("El código de promotor no está disponible para este evento.");
    }
    await tx.$queryRaw`SELECT "id" FROM "Event" WHERE "id" = ${items[0].eventId} FOR SHARE`;
    const types = await tx.eventTicketType.findMany({
      where: { id: { in: items.map(item => item.eventTicketTypeId) } },
      include: { event: true },
    });
    if (types.length !== items.length) throw new Error("Una entrada no existe.");
    const pricing = readUnifiedPricing(types[0].event.unifiedPricing);
    const unified = pricing ? unifiedAmounts(pricing, items) : null;
    if (pricing && unified && (currency !== pricing.currency || expectedTotal !== unified.buyerTotal ||
      !validUnifiedQuote(quoteToken, configuration().token, pricing, items[0].eventId, items, unified.buyerTotal))) {
      throw new PaymentPreparationConflict("PRICE_CHANGED", "Actualiza y confirma el precio antes de continuar.");
    }
    let subtotal = 0;
    let tax = 0;
    let eligibleSubtotal = 0;
    let eligibleQuantity = 0;
    for (const item of [...items].sort((a, b) => a.eventTicketTypeId.localeCompare(b.eventTicketTypeId))) {
      const type = types.find(entry => entry.id === item.eventTicketTypeId);
      if (!type || type.eventId !== item.eventId || type.event.publicationStatus !== "published" || type.event.eventDate <= new Date() ||
          (type.validUntil && type.validUntil < new Date()) || !Number.isFinite(type.price) || type.price < 0) {
        throw new Error("Una entrada no está disponible.");
      }
      const updated = await tx.eventTicketType.updateMany({
        where: { id: type.id, quantity: { gte: item.quantity } },
        data: { quantity: { decrement: item.quantity } },
      });
      if (updated.count !== 1) throw new Error("No quedan suficientes entradas.");
      const line = calculateTicketLineAmounts(type.price, item.quantity, taxRate);
      subtotal += line.subtotal;
      tax += line.tax;
      if (type.price > 0) {
        eligibleSubtotal += line.subtotal;
        eligibleQuantity += item.quantity;
      }
    }
    if (unified) {
      subtotal = unified.buyerTotal - unified.tax;
      tax = unified.tax;
      eligibleSubtotal = unified.minimum;
    }
    if (expectedTotal !== undefined && expectedTotal !== subtotal + tax) {
      throw new PaymentPreparationConflict("PRICE_CHANGED", "El precio cambió. Actualiza el resumen antes de continuar.");
    }
    const event = types[0].event;
    const pilotEmail = smartPayPilotEmail();
    const smartPayConnection = method === "SMARTPAY" && pilotEmail !== null && subtotal + tax > 0
      ? (await tx.$queryRaw<{ id: string; bankAccount: string; beneficiaryName: string; accountType: string }[]>`
        SELECT c."id", c."bankAccount", c."beneficiaryName", c."accountType"
        FROM "Event" e
        JOIN "SmartPayConnection" c ON c."id" = e."smartPayConnectionId"
        JOIN "User" u ON u."id" = c."organizerId"
        WHERE e."id" = ${event.id} AND e."userId" = c."organizerId"
          AND NOT e."smartPayPaused"
          AND c."status" = 'ACTIVE' AND u."role" = 'publisher'
        ${pilotEmail ? Prisma.sql`AND LOWER(u."email") = ${pilotEmail}` : Prisma.empty}
        FOR SHARE OF e, c, u
      `)[0]
      : null;
    if (method === "SMARTPAY" && !smartPayConnection) {
      throw new PaymentPreparationConflict("SMARTPAY_UNAVAILABLE", "La transferencia bancaria no está disponible para este evento.");
    }
    const platformCommission = pricing ? { type: pricing.commissionType, value: pricing.commissionValue } : smartPayConnection
      ? percentageCommission(0)
      : event.platformCommissionType && event.platformCommissionValue !== null
        ? { type: event.platformCommissionType, value: event.platformCommissionValue }
        : percentageCommission(rates.commissionRate);
    const appliedRates = {
      ...(pricing?.rates ?? rates),
      ...(smartPayConnection ? { processingRate: 0, processingTaxRate: 0 } : {}),
      commissionRate: platformCommission.type === "percent" ? platformCommission.value / 1_000_000 : 0,
      commissionTaxRate: pricing?.rates.commissionTaxRate ?? (event.platformCommissionTaxRate === null ? rates.commissionTaxRate : Number(event.platformCommissionTaxRate)),
    };
    const amounts = unified
      ? { ...unified, estimatedProcessingCents: processingCost(unified.buyerTotal, appliedRates) }
      : calculateSettlement(subtotal, tax, appliedRates, platformCommission, eligibleQuantity);
    const organizerId = event.userId;
    const commissionCents = promoter ? calculatePromoterCommission(promoter.commissionType!, promoter.commissionValue!, eligibleSubtotal, eligibleQuantity) : 0;
    const purchaseChannel = await resolveTicketPurchaseChannel(tx, items[0].eventId, whatsappCheckoutToken);
    if (whatsappVerificationCode !== undefined && purchaseChannel !== "WHATSAPP") {
      throw new WhatsAppCheckoutVerificationRequired();
    }
    const verifiedChat = automaticWhatsAppConfirmationEnabled()
      ? purchaseChannel === "WHATSAPP" ? await resolveWhatsAppPurchaseConsent(tx, event.id, whatsappCheckoutToken) : null
      : await consumeWhatsAppCheckoutVerification(tx, userId, whatsappCheckoutToken, whatsappVerificationCode);
    const reservationSeconds = smartPayConnection ? SMARTPAY_RESERVATION_MINUTES * 60 : subtotal > 0 ? localAbandonmentSeconds() : undefined;
    const abandonAfter = reservationSeconds ? new Date(Date.now() + reservationSeconds * 1000) : undefined;
    const eventSocialShareId = await resolveEventSocialShare(tx, userId, event.id, eventSocialShareCode);
    const ticket = await tx.ticket.create({
      data: {
        ...(verifiedChat ? { whatsappConfirmation: { create: { ...verifiedChat, status: "awaitingPayment" } } } : {}),
        userId, purchaseChannel, eventSocialShareId, billingData: billing, termsVersion: "2026-11-26", termsAcceptedAt: new Date(), subTotal: subtotal / 100, tax: tax / 100, total: (subtotal + tax) / 100,
        itemsInOrder: items.reduce((sum, item) => sum + item.quantity, 0),
        TicketItem: { create: items.map(item => ({
          eventId: item.eventId,
          eventTicketTypeId: item.eventTicketTypeId,
          quantity: item.quantity,
          price: pricing
            ? pricing.units.find(unit => unit.id === item.eventTicketTypeId)!.minimum / 100
            : types.find(type => type.id === item.eventTicketTypeId)!.price,
        })) },
        payment: { create: {
          id: paymentId, method, abandonAfter, checkoutKey, preparationFingerprint: fingerprint,
          ...(smartPayConnection ? { smartPayCheckout: { create: {
            connectionId: smartPayConnection.id,
            orderCode: `TNT${randomBytes(12).toString("hex").toUpperCase()}`,
            bankAccount: smartPayConnection.bankAccount,
            beneficiaryName: smartPayConnection.beneficiaryName,
            accountType: smartPayConnection.accountType,
            amountCents: subtotal + tax,
          } } } : {}),
        } },
        ...(promoter ? { promoterAttribution: { create: { promoterId: promoter.id, commissionType: promoter.commissionType!, commissionValue: promoter.commissionValue!, eligibleSubtotalCents: eligibleSubtotal, eligibleQuantity, commissionCents } } } : {}),
        settlement: { create: {
          organizerId,
          eventId: items[0].eventId,
          currency,
          ticketSubtotalCents: unified?.minimum ?? subtotal,
          ...(pricing && unified ? { organizerMinimumCents: unified.minimum, pricingVersion: pricing.version } : {}),
          ticketTaxCents: tax,
          buyerTotalCents: amounts.buyerTotal,
          ...appliedRates,
          platformCommissionType: platformCommission.type,
          platformCommissionValue: platformCommission.value,
          commissionCents: amounts.commissionCents,
          commissionTaxCents: amounts.commissionTaxCents,
          estimatedProcessingCents: amounts.estimatedProcessingCents,
        } },
      },
    });
    return { ticket, subtotal, tax } as const;
  });

  if (!payphone) {
    const checkout = await getSmartPayCheckout(userId, { attemptId: purchase.existing?.id ?? paymentId });
    if (!checkout || checkout.status === "expired") {
      throw new PaymentPreparationConflict("CHECKOUT_CLOSED", "La reserva venció. Si ya transferiste, no vuelvas a pagar.");
    }
    return checkout;
  }
  const config = payphone;
  if (purchase.existing) return reusePreparation(purchase.existing);
  if (purchase.subtotal === 0) {
    await finalizePayment(paymentId, userId, null);
    return { status: "approved", ticketId: purchase.ticket.id };
  }

  const cancellationUrl = new URL(config.responseUrl);
  cancellationUrl.searchParams.set("return", "cancel");
  cancellationUrl.searchParams.set("checkoutAttempt", paymentId);
  cancellationUrl.searchParams.set("cancelProof", cancellationProof(config.token, paymentId).toString("hex"));

  let paymentUrl: URL;
  try {
    const response = await requestPayphone("Prepare", config.token, {
      amount: purchase.subtotal + purchase.tax,
      amountWithTax: purchase.tax > 0 ? purchase.subtotal : 0,
      amountWithoutTax: purchase.tax > 0 ? 0 : purchase.subtotal,
      tax: purchase.tax,
      currency: config.currency,
      clientTransactionId: paymentId,
      storeId: config.storeId,
      responseUrl: config.responseUrl,
      cancellationUrl: cancellationUrl.href,
      reference: `Ticket ${purchase.ticket.id}`,
    });
    paymentUrl = new URL(response.payWithCard);
    if (paymentUrl.origin !== "https://pay.payphonetodoesposible.com" || paymentUrl.username || paymentUrl.password) {
      throw new Error("La dirección de pago no es válida.");
    }
  } catch (error) {
    if (error instanceof PayPhonePreparationRejected) {
      await releasePendingPayment(paymentId, { status: "canceled", userId });
      throw new PaymentPreparationConflict("CHECKOUT_REJECTED", "PayPhone rechazó la solicitud. Puedes iniciar una compra nueva.");
    }
    throw new PaymentPreparationConflict("CHECKOUT_PREPARING", "No se pudo confirmar la preparación del pago. Reintenta con este mismo checkout.");
  }
  const saved = await prisma.paymentAttempt.updateMany({
    where: { id: paymentId, status: "pending" },
    data: { paymentPageUrl: paymentUrl.href },
  });
  if (!saved.count) {
    throw new PaymentPreparationConflict("CHECKOUT_CLOSED", "El intento terminó. Vuelve a iniciar la compra.");
  }
  return { paymentUrl: paymentUrl.href, attemptId: paymentId };
}

async function finalizePayment(paymentId: string, userId: string, transactionId: string | null) {
  return prisma.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${paymentId}))`;
    const attempt = await tx.paymentAttempt.findUnique({
      where: { id: paymentId },
      include: { ticket: { include: { TicketItem: true } } },
    });
    if (!attempt || attempt.method !== "PAYPHONE" || attempt.ticket.userId !== userId) throw new Error("Compra no encontrada.");
    if (attempt.status === "approved") return { status: "approved", ticketId: attempt.ticketId };
    if (attempt.status !== "pending") throw new Error("La compra ya no está pendiente.");
    return completeReservedPayment(tx, attempt, transactionId);
  });
}

async function releasePendingPayment(
  paymentId: string,
  resolution: { status: "canceled"; userId: string; isFormExit?: boolean; method?: PaymentMethod } | { status: "abandoned" },
) {
  return prisma.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${paymentId}))`;
    const attempt = await tx.paymentAttempt.findUnique({
      where: { id: paymentId },
      include: { smartPayCheckout: { select: { reference: true } }, ticket: { include: { TicketItem: true } } },
    });
    if (!attempt || (resolution.status === "canceled" && (attempt.method !== (resolution.method ?? "PAYPHONE") || attempt.ticket.userId !== resolution.userId))) {
      if (resolution.status === "abandoned") return { status: "missing" };
      if (resolution.method === "SMARTPAY") return { status: "missing" };
      throw new Error("Compra no encontrada.");
    }
    if (attempt.status === "approved" || attempt.ticket.isPaid) {
      return { status: "approved", ticketId: attempt.ticketId };
    }
    if (resolution.status === "canceled" && resolution.method === "SMARTPAY") {
      if (!attempt.smartPayCheckout) return { status: "missing" };
      if (attempt.smartPayCheckout.reference) return { status: "review_required" };
      if (attempt.status === "abandoned") {
        await tx.paymentAttempt.update({ where: { id: paymentId }, data: { status: "canceled" } });
        return { status: "canceled" };
      }
    }
    if (attempt.status !== "pending") return { status: attempt.status };

    if (resolution.status === "abandoned" &&
        (!attempt.abandonAfter || attempt.abandonAfter > new Date() || attempt.confirmationStartedAt)) {
      return { status: "pending" };
    }
    if (resolution.status === "canceled" && resolution.isFormExit && attempt.confirmationStartedAt) {
      return { status: "pending" };
    }
    // Match the order used to reserve ticket types in checkout.
    await tx.paymentAttempt.update({ where: { id: paymentId }, data: { status: resolution.status } });
    for (const item of [...attempt.ticket.TicketItem].sort((a, b) =>
      (a.eventTicketTypeId ?? "").localeCompare(b.eventTicketTypeId ?? ""))) {
      if (item.eventTicketTypeId) await tx.eventTicketType.update({
        where: { id: item.eventTicketTypeId }, data: { quantity: { increment: item.quantity } },
      });
    }
    await tx.whatsAppPurchaseConfirmation.updateMany({
      where: { ticketId: attempt.ticketId, status: "awaitingPayment" },
      data: { status: "skipped" },
    });
    return { status: resolution.status };
  });
}

export function cancelSmartPayPayment(userId: string, attemptId: string) {
  return releasePendingPayment(attemptId, { status: "canceled", method: "SMARTPAY", userId });
}

export async function abandonExpiredLocalPayments() {
  const includePayPhone = Boolean(localAbandonmentSeconds());
  const attempts = await prisma.paymentAttempt.findMany({
    where: { status: "pending", abandonAfter: { lte: new Date() }, confirmationStartedAt: null, ...(includePayPhone ? {} : { method: "SMARTPAY" }) },
    orderBy: [{ abandonAfter: "asc" }, { id: "asc" }],
    take: 20,
    select: { id: true },
  });
  for (const attempt of attempts) {
    try {
      await releasePendingPayment(attempt.id, { status: "abandoned" });
    } catch {
      console.error("No se pudo liberar una reserva de pago.");
    }
  }
}

export function startLocalPaymentAbandonment() {
  const poll = async () => {
    try {
      await abandonExpiredLocalPayments();
    } catch {
      console.error("No se pudieron consultar las reservas de pago.");
    } finally {
      setTimeout(poll, 5000).unref();
    }
  };
  void poll();
}

export async function reconcilePayphoneFailure(userId: string, attemptId: string) {
  const attempt = await prisma.paymentAttempt.findFirst({
    where: { id: attemptId, method: "PAYPHONE", status: "pending", ticket: { userId, isPaid: false } },
    select: { providerId: true, ticket: { select: { total: true, settlement: { select: { currency: true } } } } },
  });
  if (!attempt) return;

  const { token, currency } = configuration();
  const url = `https://pay.payphonetodoesposible.com/api/Sale/client/${encodeURIComponent(attemptId)}`;
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
    redirect: "error",
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw new Error("No se pudo consultar el pago con PayPhone.");

  const transaction = z.object({
    clientTransactionId: z.literal(attemptId),
    transactionId: z.number().int().positive(),
    statusCode: z.number().int(),
    transactionStatus: z.string().optional(),
    amount: z.literal(Math.round(attempt.ticket.total * 100)),
    currency: z.literal(attempt.ticket.settlement?.currency ?? currency),
  });
  const body: unknown = await response.json();
  // PayPhone lookups can return a list for a merchant reference.
  const result = transaction.safeParse(Array.isArray(body) && body.length === 1 ? body[0] : body);
  if (!result.success || (attempt.providerId && attempt.providerId !== String(result.data.transactionId))) {
    throw new Error("PayPhone no devolvió un resultado verificable para este intento.");
  }
  if (result.data.statusCode === 2) {
    if (result.data.transactionStatus !== "Canceled") {
      throw new Error("El estado del pago no es definitivo.");
    }
    await releasePendingPayment(attemptId, { status: "canceled", userId });
  }
}

export async function confirmPayment(userId: string, id: unknown, clientTransactionId: unknown, cancelProof?: unknown) {
  if (id === "0" || id === 0) {
    const token = process.env.PAYPHONE_TOKEN;
    if (!token || typeof clientTransactionId !== "string" || !z.uuid().safeParse(clientTransactionId).success ||
        typeof cancelProof !== "string" || !/^[a-f0-9]{64}$/.test(cancelProof) ||
        !timingSafeEqual(cancellationProof(token, clientTransactionId), Buffer.from(cancelProof, "hex"))) {
      throw new Error("No se pudo comprobar el retorno de cancelación.");
    }
    return releasePendingPayment(clientTransactionId, { status: "canceled", userId, isFormExit: true });
  }
  if (typeof clientTransactionId !== "string" || !/^[0-9a-f-]{36}$/i.test(clientTransactionId) ||
      !/^\d+$/.test(String(id)) || !Number.isSafeInteger(Number(id)) || Number(id) <= 0) {
    throw new Error("Datos de pago inválidos.");
  }
  const attempt = await prisma.paymentAttempt.findUnique({
    where: { id: clientTransactionId },
    include: { ticket: { select: { userId: true, total: true, settlement: { select: { currency: true } } } } },
  });
  if (!attempt || attempt.method !== "PAYPHONE" || attempt.ticket.userId !== userId) throw new Error("Compra no encontrada.");
  if (attempt.status === "approved") {
    if (attempt.providerId !== String(id)) throw new Error("Transacción incorrecta.");
    return { status: "approved", ticketId: attempt.ticketId };
  }
  if (attempt.status !== "pending") return { status: attempt.status };
  const config = configuration();
  if (attempt.abandonAfter) {
    // Persist before contacting PayPhone. A timeout can hide an accepted confirmation.
    const canConfirm = await prisma.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${clientTransactionId}))`;
      const claimed = await tx.paymentAttempt.updateMany({
        where: { id: clientTransactionId, status: "pending" },
        data: { confirmationStartedAt: new Date() },
      });
      return claimed.count === 1;
    });
    if (!canConfirm) {
      const current = await prisma.paymentAttempt.findUnique({
        where: { id: clientTransactionId }, select: { status: true, providerId: true, ticketId: true },
      });
      if (current?.status === "approved" && current.providerId === String(id)) {
        return { status: "approved", ticketId: current.ticketId };
      }
      if (current?.status === "abandoned" || current?.status === "canceled") return { status: current.status };
      throw new Error("La compra ya no se puede confirmar.");
    }
  }
  const result = await requestPayphone("V2/Confirm", config.token, {
    id: Number(id), clientTxId: clientTransactionId,
  });
  if (result.clientTransactionId !== clientTransactionId ||
      String(result.transactionId) !== String(id) ||
      result.amount !== Math.round(attempt.ticket.total * 100) || result.currency !== (attempt.ticket.settlement?.currency ?? config.currency)) {
    throw new Error("Los datos del pago no coinciden con la compra.");
  }
  if (result.statusCode === 3 && result.transactionStatus === "Approved") {
    return finalizePayment(clientTransactionId, userId, String(id));
  }
  if (result.statusCode === 2 && result.transactionStatus === "Canceled") {
    return releasePendingPayment(clientTransactionId, { status: "canceled", userId });
  }
  throw new Error("El estado del pago no es definitivo.");
}
