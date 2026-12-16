import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import prisma from "../../prisma/client";

export function settlementAvailability(endDate: Date | null, days: number | null, now = new Date()) {
  if (!endDate || days === null) return { availableAt: null, status: "unconfigured" as const };
  const availableAt = new Date(endDate);
  availableAt.setUTCDate(availableAt.getUTCDate() + days);
  return { availableAt, status: availableAt <= now ? "available" as const : "waiting" as const };
}

function rate(name: string): number {
  const raw = process.env[name];
  const value = Number(raw);
  if (!raw || !Number.isFinite(value) || value < 0 || value > 1 || !/^\d+(\.\d{1,6})?$/.test(raw)) {
    throw new Error(`La tasa ${name} no está configurada correctamente.`);
  }
  return value;
}

export async function settlementRates(db: Prisma.TransactionClient = prisma) {
  const config = await db.settlementConfig.findUnique({ where: { id: "global" } });
  if (config) {
    return {
      commissionRate: Number(config.commissionRate),
      commissionTaxRate: Number(config.commissionTaxRate),
      processingRate: Number(config.processingRate),
      processingTaxRate: Number(config.processingTaxRate),
    };
  }
  return {
    commissionRate: rate("PLATFORM_COMMISSION_RATE"),
    commissionTaxRate: rate("PLATFORM_COMMISSION_TAX_RATE"),
    processingRate: rate("PAYPHONE_PROCESSING_RATE"),
    processingTaxRate: rate("PAYPHONE_PROCESSING_TAX_RATE"),
  };
}

export function protectedPayout(buyerTotal: number, platformFees: number, processing: number, minimum: number | null, tax: number) {
  const ordinary = buyerTotal - platformFees - processing;
  return minimum === null ? ordinary : Math.max(ordinary, minimum + tax);
}

export type PlatformCommission = { type: "percent" | "fixed"; value: number };

export const percentageCommission = (rate: number): PlatformCommission => ({
  type: "percent",
  value: Math.round(rate * 1_000_000),
});

export function calculateSettlement(
  subtotal: number,
  ticketTax: number,
  rates: Awaited<ReturnType<typeof settlementRates>>,
  commission: PlatformCommission = percentageCommission(rates.commissionRate),
  paidQuantity = 0,
) {
  if (![subtotal, ticketTax].every(value => Number.isSafeInteger(value) && value >= 0)) {
    throw new Error("Importes inválidos.");
  }
  const buyerTotal = subtotal + ticketTax;
  const commissionCents = commission.type === "fixed"
    ? commission.value * paidQuantity
    : Math.round(subtotal * (commission.value / 1_000_000));
  const commissionTaxCents = Math.round(commissionCents * rates.commissionTaxRate);
  const processingBase = Math.round(buyerTotal * rates.processingRate);
  const estimatedProcessingCents = processingBase + Math.round(processingBase * rates.processingTaxRate);
  if (!Number.isSafeInteger(buyerTotal) || !Number.isSafeInteger(commissionCents) || buyerTotal - commissionCents - commissionTaxCents - estimatedProcessingCents < 0) {
    throw new Error("Los costos exceden el valor de la compra.");
  }
  return { buyerTotal, commissionCents, commissionTaxCents, estimatedProcessingCents };
}

function buyerAgeRange(birthdate: Date | null, paidAt: Date | null) {
  if (!birthdate || !paidAt || birthdate > paidAt) return "unknown";
  const beforeBirthday = paidAt.getUTCMonth() < birthdate.getUTCMonth()
    || (paidAt.getUTCMonth() === birthdate.getUTCMonth() && paidAt.getUTCDate() < birthdate.getUTCDate());
  const age = paidAt.getUTCFullYear() - birthdate.getUTCFullYear() - Number(beforeBirthday);
  if (age < 18) return "under18";
  if (age < 25) return "18to24";
  if (age < 35) return "25to34";
  if (age < 45) return "35to44";
  return "45plus";
}

function emptyAudience() {
  return {
    gender: { women: 0, men: 0, other: 0 },
    age: { under18: 0, "18to24": 0, "25to34": 0, "35to44": 0, "45plus": 0, unknown: 0 },
  };
}

export async function listSettlements(organizerId: string) {
  const rows = await prisma.ticketSettlement.findMany({
    where: { organizerId, ticket: { isPaid: true } },
    include: { ticket: { select: {
      purchaseChannel: true,
      payment: { select: { method: true } },
      paidAt: true,
      itemsInOrder: true,
      user: { select: { gender: true, birthdate: true } },
      TicketItem: { select: { eventTicketTypeId: true, quantity: true, price: true } },
      promoterAttribution: { select: { promoter: { select: { userId: true, user: { select: { name: true, username: true } } } } } },
    } } },
    orderBy: { createdAt: "desc" },
  });
  const events = await prisma.event.findMany({
    where: { id: { in: [...new Set(rows.map(row => row.eventId))] } },
    select: {
      id: true, title: true, eventDate: true, endDate: true, settlementDelayDays: true,
      eventTicketTypes: { select: { id: true, name: true, price: true, quantity: true }, orderBy: { createdAt: "asc" } },
    },
  });
  const eventDetails = new Map(events.map(event => [event.id, event]));
  const eventIds = events.map(event => event.id);
  const [reservations, attributions, payments] = await Promise.all([
    prisma.ticketItem.groupBy({
      by: ["eventTicketTypeId"],
      where: { eventId: { in: eventIds }, eventTicketTypeId: { not: null }, ticket: { isPaid: false, payment: { status: "pending" } } },
      _sum: { quantity: true },
    }),
    prisma.promoterAttribution.findMany({ where: { promoter: { eventId: { in: eventIds } }, ticket: { isPaid: true } }, select: { commissionCents: true, promoter: { select: { eventId: true, userId: true } }, ticket: { select: { settlement: { select: { currency: true } } } }, adjustments: { where: { reversedAt: null }, select: { amountCents: true } } } }),
    prisma.promoterPayment.findMany({ where: { eventId: { in: eventIds } }, select: { eventId: true, promoterId: true, currency: true, amountCents: true } }),
  ]);
  const reservedByType = new Map(reservations.map(row => [row.eventTicketTypeId, row._sum.quantity ?? 0]));
  const localitiesByEvent = new Map(events.map(event => [
    event.id,
    event.eventTicketTypes.map(type => ({ ...type, reserved: reservedByType.get(type.id) ?? 0 })),
  ]));
  const balances = new Map<string, { eventId: string; currency: string; commission: number; paid: number }>();
  for (const item of attributions) {
    const currency = item.ticket.settlement?.currency;
    if (!currency) continue;
    const key = JSON.stringify([item.promoter.eventId, item.promoter.userId, currency]);
    const balance = balances.get(key) ?? { eventId: item.promoter.eventId, currency, commission: 0, paid: 0 };
    balance.commission += item.commissionCents - item.adjustments.reduce((sum, adjustment) => sum + adjustment.amountCents, 0);
    balances.set(key, balance);
  }
  for (const payment of payments) {
    const balance = balances.get(JSON.stringify([payment.eventId, payment.promoterId, payment.currency]));
    if (balance) balance.paid += payment.amountCents;
  }
  const promoterTotals = new Map<string, { commissionCents: number; paidCents: number; pendingCents: number; overpaidCents: number }>();
  for (const balance of balances.values()) {
    const key = JSON.stringify([balance.eventId, balance.currency]);
    const total = promoterTotals.get(key) ?? { commissionCents: 0, paidCents: 0, pendingCents: 0, overpaidCents: 0 };
    total.commissionCents += balance.commission;
    total.paidCents += balance.paid;
    total.pendingCents += Math.max(0, balance.commission - balance.paid);
    total.overpaidCents += Math.max(0, balance.paid - balance.commission);
    promoterTotals.set(key, total);
  }
  const audienceByGroup = new Map<string, ReturnType<typeof emptyAudience>>();
  for (const row of rows) {
    const key = JSON.stringify([row.eventId, row.currency]);
    const audience = audienceByGroup.get(key) ?? emptyAudience();
    const gender = row.ticket.user.gender?.trim().toLowerCase();
    const genderGroup = gender === "mujer" ? "women" : gender === "hombre" ? "men" : "other";
    const ageGroup = buyerAgeRange(row.ticket.user.birthdate, row.ticket.paidAt);
    audience.gender[genderGroup] += row.ticket.itemsInOrder;
    audience.age[ageGroup] += row.ticket.itemsInOrder;
    audienceByGroup.set(key, audience);
  }
  return rows.map(row => {
    const direct = row.ticket.payment?.method === "SMARTPAY";
    return {
      id: row.id,
      ticketId: row.ticketId,
      eventId: row.eventId,
      eventTitle: eventDetails.get(row.eventId)?.title ?? "Evento",
      eventDate: eventDetails.get(row.eventId)?.eventDate ?? null,
      availability: settlementAvailability(eventDetails.get(row.eventId)?.endDate ?? null, eventDetails.get(row.eventId)?.settlementDelayDays ?? null),
      promoters: promoterTotals.get(JSON.stringify([row.eventId, row.currency])) ?? { commissionCents: 0, paidCents: 0, pendingCents: 0, overpaidCents: 0 },
      localities: localitiesByEvent.get(row.eventId) ?? [],
      ticketItems: row.ticket.TicketItem,
      promoter: row.ticket.promoterAttribution?.promoter ?? null,
      purchaseChannel: row.ticket.purchaseChannel,
      paymentMethod: row.ticket.payment?.method ?? "PAYPHONE",
      directTransferCents: direct ? row.buyerTotalCents : 0,
      audience: audienceByGroup.get(JSON.stringify([row.eventId, row.currency])),
      ticketsSold: row.ticket.itemsInOrder,
      currency: row.currency,
      organizerMinimumCents: row.organizerMinimumCents,
      pricingVersion: row.pricingVersion,
      smartPayCommissionCents: direct && row.pricingVersion ? row.commissionCents + row.commissionTaxCents : 0,
      minimumCoverageCents: direct || row.organizerMinimumCents === null ? 0 : Math.max(0, row.organizerMinimumCents + row.ticketTaxCents - (row.buyerTotalCents - row.commissionCents - row.commissionTaxCents - (row.actualProcessingCents ?? row.estimatedProcessingCents))),
      subtotalCents: row.ticketSubtotalCents,
      taxCents: row.ticketTaxCents,
      buyerTotalCents: row.buyerTotalCents,
      commissionCents: row.commissionCents,
      commissionTaxCents: row.commissionTaxCents,
      estimatedProcessingCents: direct ? 0 : row.estimatedProcessingCents,
      processingRate: Number(row.processingRate),
      processingTaxRate: Number(row.processingTaxRate),
      processingDifferencePending: !direct && row.pendingProcessingCents !== null,
      processingReportReference: row.processingReportReference,
      processingAdjustmentReason: row.processingAdjustmentReason,
      actualProcessingCents: direct ? 0 : row.actualProcessingCents,
      estimatedOrganizerCents: direct ? 0 : protectedPayout(row.buyerTotalCents, row.commissionCents + row.commissionTaxCents, row.estimatedProcessingCents, row.organizerMinimumCents, row.ticketTaxCents),
      reconciledOrganizerCents: direct ? 0 : row.actualProcessingCents === null ? null : protectedPayout(row.buyerTotalCents, row.commissionCents + row.commissionTaxCents, row.actualProcessingCents, row.organizerMinimumCents, row.ticketTaxCents),
      paidAt: row.ticket.paidAt,
    };
  });
}

export class ProcessingReconciliationError extends Error {}

async function lockProcessingFees(tx: Prisma.TransactionClient, eventId: string, currency: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${JSON.stringify(["organizer-settlement", eventId, currency])}))`;
  if (await tx.organizerSettlementPayment.findUnique({ where: { eventId_currency: { eventId, currency } }, select: { id: true } })) {
    throw new ProcessingReconciliationError("La liquidación ya tiene un pago registrado.");
  }
}

type ProcessingEntry = { transactionId: string; actualProcessingCents: number };

async function classifyPayphoneBatch(db: Prisma.TransactionClient, eventId: string, currency: string,
  reference: string, entries: ProcessingEntry[], detailed: boolean) {
  const rows = await db.ticketSettlement.findMany({
    where: { eventId, currency, ticket: { isPaid: true, payment: { method: "PAYPHONE", status: "approved", providerId: { in: entries.map(entry => entry.transactionId) } } } },
    select: { id: true, estimatedProcessingCents: true, actualProcessingCents: true, pendingProcessingCents: true, pendingProcessingReference: true, ticket: { select: { payment: { select: { providerId: true } } } } },
  });
  const byReference = new Map(rows.map(row => [row.ticket.payment?.providerId, row]));
  const unmatched = detailed ? entries.filter(entry => !byReference.has(entry.transactionId)).map(entry => entry.transactionId) : [];
  const outside = new Set(unmatched.length ? (await db.paymentAttempt.findMany({
    where: { method: "PAYPHONE", status: "approved", providerId: { in: unmatched },
      ticket: { isPaid: true, settlement: { OR: [{ eventId: { not: eventId } }, { currency: { not: currency } }] } } },
    select: { providerId: true },
  })).map(payment => payment.providerId) : []);
  const matched: string[] = [];
  const differences: Prisma.Sql[] = [];
  const results = entries.map(entry => {
    const row = byReference.get(entry.transactionId);
    if (!row) return { ...entry, status: outside.has(entry.transactionId) ? "out_of_scope" as const : "not_found" as const };
    const current = row.actualProcessingCents ?? row.estimatedProcessingCents;
    if (entry.actualProcessingCents !== current) {
      differences.push(Prisma.sql`(${row.id}::text, ${entry.actualProcessingCents}::integer)`);
      return { ...entry, status: "difference" as const, settlementId: row.id, expectedProcessingCents: current, reportReference: reference };
    }
    if (row.pendingProcessingCents !== null) {
      return { ...entry, status: "difference" as const, settlementId: row.id, expectedProcessingCents: current,
        actualProcessingCents: row.pendingProcessingCents, reportReference: row.pendingProcessingReference ?? reference };
    }
    if (row.actualProcessingCents !== null) return { ...entry, status: "already_reconciled" as const };
    matched.push(row.id);
    return { ...entry, status: "reconciled" as const };
  });
  // Include the reviewed inputs and underlying state, even when a concurrent
  // update leaves the visible classification unchanged.
  const state = rows.sort((a, b) => a.id.localeCompare(b.id));
  const previewToken = createHash("sha256").update(JSON.stringify([eventId, currency, reference, entries, results, state])).digest("hex");
  return { results, previewToken, matched, differences };
}

export async function previewPayphoneBatch(eventId: string, currency: string, reference: string, entries: ProcessingEntry[]) {
  const { results, previewToken } = await classifyPayphoneBatch(prisma, eventId, currency, reference, entries, true);
  return { results, previewToken };
}

export async function reconcilePayphoneBatch(actorId: string, eventId: string, currency: string, reference: string,
  entries: ProcessingEntry[], reviewedToken?: string) {
  return prisma.$transaction(async tx => {
    await lockProcessingFees(tx, eventId, currency);
    const { results, previewToken, matched, differences } =
      await classifyPayphoneBatch(tx, eventId, currency, reference, entries, reviewedToken !== undefined);
    if (reviewedToken !== undefined && reviewedToken !== previewToken) {
      throw new ProcessingReconciliationError("El lote cambió desde la vista previa. Genera una nueva antes de conciliar.");
    }
    if (differences.length) {
      await tx.$executeRaw`
        UPDATE "TicketSettlement" AS sale
        SET "pendingProcessingCents" = difference.cost,
            "pendingProcessingReference" = ${reference},
            "updatedAt" = NOW()
        FROM (VALUES ${Prisma.join(differences)}) AS difference(id, cost)
        WHERE sale."id" = difference.id
          AND (sale."pendingProcessingCents", sale."pendingProcessingReference")
            IS DISTINCT FROM (difference.cost, ${reference}::text)
      `;
    }
    if (matched.length) {
      const recordedAt = new Date();
      await tx.$executeRaw`
        UPDATE "TicketSettlement"
        SET "actualProcessingCents" = "estimatedProcessingCents",
            "actualProcessingRecordedAt" = ${recordedAt},
            "actualProcessingRecordedBy" = ${actorId},
            "processingReportReference" = ${reference},
            "updatedAt" = ${recordedAt}
        WHERE "id" IN (${Prisma.join(matched)}) AND "actualProcessingCents" IS NULL
      `;
    }
    return results;
  });
}

export async function recordProcessingFee(actorId: string, settlementId: string, actualProcessingCents: number,
  expectedProcessingCents: number, reference: string, reason: string) {
  return prisma.$transaction(async tx => {
    const scope = await tx.ticketSettlement.findUnique({ where: { id: settlementId }, select: { eventId: true, currency: true } });
    if (!scope) throw new ProcessingReconciliationError("Venta pagada no encontrada.");
    await lockProcessingFees(tx, scope.eventId, scope.currency);
    const row = await tx.ticketSettlement.findUnique({
      where: { id: settlementId }, include: { ticket: { include: { payment: { select: { method: true, status: true } } } } },
    });
    if (!row?.ticket.isPaid || row.ticket.payment?.method !== "PAYPHONE" || row.ticket.payment.status !== "approved") throw new ProcessingReconciliationError("Venta PayPhone pagada no encontrada.");
    if (row.pendingProcessingCents === null && row.actualProcessingCents === actualProcessingCents && row.processingReportReference === reference && row.processingAdjustmentReason === reason) {
      return { actualProcessingCents: row.actualProcessingCents, actualProcessingRecordedAt: row.actualProcessingRecordedAt };
    }
    const current = row.actualProcessingCents ?? row.estimatedProcessingCents;
    if (current !== expectedProcessingCents) throw new ProcessingReconciliationError("El costo cambió. Vuelve a conciliar el reporte.");
    if (row.pendingProcessingCents !== actualProcessingCents || row.pendingProcessingReference !== reference) {
      throw new ProcessingReconciliationError("La diferencia cambió. Vuelve a consultar el reporte.");
    }
    if (actualProcessingCents === current) throw new ProcessingReconciliationError("Usa la conciliación por lote cuando el costo coincide.");
    if (actualProcessingCents > row.buyerTotalCents - row.commissionCents - row.commissionTaxCents) {
      throw new ProcessingReconciliationError("El costo excede el saldo disponible.");
    }
    return tx.ticketSettlement.update({
      where: { id: settlementId },
      data: { actualProcessingCents, actualProcessingRecordedAt: new Date(), actualProcessingRecordedBy: actorId,
        processingReportReference: reference, processingAdjustmentReason: reason, pendingProcessingCents: null, pendingProcessingReference: null },
      select: { actualProcessingCents: true, actualProcessingRecordedAt: true },
    });
  });
}
