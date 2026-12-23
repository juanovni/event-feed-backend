import { createHmac, timingSafeEqual } from "node:crypto";
import { Prisma } from "@prisma/client";
import prisma from "../../prisma/client";
import { preparationDigest, PaymentPreparationConflict } from "./payment-preparation.service";
import { calculateTicketLineAmounts } from "../ticket/ticket-line-amounts";
import { percentageCommission, settlementRates } from "../settlement/settlement.service";

type Rates = Awaited<ReturnType<typeof settlementRates>>;
type Unit = { id: string; name: string; minimum: number; tax: number; commission: number; commissionTax: number; processing: number; total: number };
type Pricing = {
  version: string;
  currency: string;
  taxRate: number;
  rates: Rates;
  commissionType: "fixed" | "percent";
  commissionValue: number;
  units: Unit[];
};
type Minimums = Record<string, number>;
type Selection = { eventTicketTypeId: string; quantity: number }[];

export function readUnifiedPricing(value: Prisma.JsonValue | null) {
  // The persisted policy is produced exclusively by activateUnifiedPricing.
  return value as Pricing | null;
}

export function processingCost(total: number, rates: Pick<Rates, "processingRate" | "processingTaxRate">) {
  const fee = Math.round(total * rates.processingRate);
  return fee + Math.round(fee * rates.processingTaxRate);
}

function minimumTotal(base: number, rates: Rates) {
  const cap = 2147483647;
  if (base > cap || processingCost(cap, rates) > cap - base) throw new Error("El precio supera el máximo permitido.");
  // Limit the search interval even if the configured rate is outside ordinary ranges.
  const effective = rates.processingRate * (1 + rates.processingTaxRate);
  if (effective > 0.5) throw new Error("La tarifa de procesamiento no admite un neto positivo.");
  // The rounded fee differs from the linear fee by at most 1.5 cents.
  const start = Math.max(base, Math.floor((base - 1.5) / (1 - effective)));
  for (let gross = start; gross <= cap; gross++) {
    if (gross - processingCost(gross, rates) >= base) return gross;
  }
  throw new Error("El precio supera el máximo permitido.");
}

async function pricingContext(db: Prisma.TransactionClient, eventId: string, ownerId: string, minimums: Minimums) {
  const event = await db.event.findFirst({
    where: { id: eventId, userId: ownerId, user: { role: { in: ["publisher", "admin"] } }, publicationStatus: "published", eventDate: { gt: new Date() } },
    select: { currency: true, unifiedPricing: true, platformCommissionType: true, platformCommissionValue: true,
      platformCommissionTaxRate: true, eventTicketTypes: { orderBy: { id: "asc" }, select: { id: true, name: true, price: true } } },
  });
  if (!event) throw new Error("El evento debe estar publicado, próximo y pertenecer a tu cuenta.");
  const stored = readUnifiedPricing(event.unifiedPricing);
  if (stored) return { active: true, pricing: stored };
  if (event.currency !== "USD" || process.env.PAYPHONE_CURRENCY !== "USD") throw new Error("El precio único está habilitado para eventos en USD.");
  const taxRate = Number(process.env.TICKET_TAX_RATE);
  if (!process.env.TICKET_TAX_RATE || !Number.isFinite(taxRate) || taxRate < 0 || taxRate > 1) throw new Error("La tasa de entradas no está configurada.");
  const rates = await settlementRates(db);
  const commission = event.platformCommissionType && event.platformCommissionValue !== null
    ? { type: event.platformCommissionType, value: event.platformCommissionValue }
    : percentageCommission(rates.commissionRate);
  const applied = {
    ...rates,
    commissionRate: commission.type === "percent" ? commission.value / 1_000_000 : 0,
    commissionTaxRate: event.platformCommissionTaxRate === null ? rates.commissionTaxRate : Number(event.platformCommissionTaxRate),
  };
  if (!event.eventTicketTypes.some(ticket => ticket.price > 0)) throw new Error("El evento necesita una entrada pagada.");
  if (Object.keys(minimums).some(id => !event.eventTicketTypes.some(ticket => ticket.id === id && ticket.price > 0))) {
    throw new Error("Configura el neto de una entrada pagada del evento.");
  }
  const units = event.eventTicketTypes.map(ticket => {
    const minimum = minimums[ticket.id] ?? Math.round(ticket.price * 100);
    if (!Number.isSafeInteger(minimum) || minimum < 0 || minimum > 2147483647) throw new Error("El precio base no es válido.");
    const tax = Math.round(minimum * taxRate);
    const fee = !minimum ? 0 : commission.type === "fixed" ? commission.value : Math.round(minimum * applied.commissionRate);
    const commissionTax = Math.round(fee * applied.commissionTaxRate);
    const total = minimum ? minimumTotal(minimum + tax + fee + commissionTax, applied) : 0;
    return { id: ticket.id, name: ticket.name, minimum, tax, commission: fee, commissionTax, processing: processingCost(total, applied), total };
  });
  const terms = { currency: event.currency, taxRate, rates: applied, commissionType: commission.type, commissionValue: commission.value, units };
  return { active: false, pricing: { ...terms, version: preparationDigest(terms) } };
}

export function previewUnifiedPricing(eventId: string, ownerId: string, minimums: Minimums = {}) {
  return pricingContext(prisma, eventId, ownerId, minimums);
}

export function activateUnifiedPricing(eventId: string, ownerId: string, version: string, minimums: Minimums = {}) {
  return prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT "id" FROM "Event" WHERE "id" = ${eventId} AND "userId" = ${ownerId} FOR UPDATE`;
    const preview = await pricingContext(tx, eventId, ownerId, minimums);
    if (preview.pricing.version !== version) throw new Error("La estimación cambió. Actualízala antes de activar.");
    if (preview.active) return preview;
    const { pricing } = preview;
    await tx.event.update({ where: { id: eventId }, data: { unifiedPricing: pricing } });
    for (const unit of pricing.units) {
      await tx.eventTicketType.update({ where: { id: unit.id }, data: { publicPriceCents: unit.total } });
    }
    return { active: true, pricing };
  }, { timeout: 15000 });
}

export function unifiedAmounts(pricing: Pricing, items: Selection) {
  const lines = items.map(item => {
    const unit = pricing.units.find(entry => entry.id === item.eventTicketTypeId);
    if (!unit) throw new PaymentPreparationConflict("PRICE_CHANGED", "Actualiza la selección.");
    return { unit, quantity: item.quantity };
  });
  const sum = (field: "minimum" | "tax" | "commission" | "commissionTax" | "total") =>
    lines.reduce((total, line) => total + line.unit[field] * line.quantity, 0);
  const buyerTotal = sum("total");
  if (buyerTotal > 2147483647) throw new Error("La orden excede el máximo permitido.");
  return { buyerTotal, minimum: sum("minimum"), commissionCents: sum("commission"), commissionTaxCents: sum("commissionTax"), tax: sum("tax") };
}

function quoteSignature(key: string, pricing: Pricing, eventId: string, items: Selection, total: number, expiresAt: number) {
  const selection = items.map(item => [item.eventTicketTypeId, item.quantity]).sort((a, b) => String(a[0]).localeCompare(String(b[0])));
  return createHmac("sha256", key).update(JSON.stringify([pricing.version, eventId, selection, total, expiresAt])).digest("hex");
}

export function issueUnifiedQuote(key: string, pricing: Pricing, eventId: string, items: Selection, total: number) {
  const expiresAt = Date.now() + 10 * 60_000;
  return `${expiresAt}.${quoteSignature(key, pricing, eventId, items, total, expiresAt)}`;
}

export function validUnifiedQuote(token: unknown, key: string, pricing: Pricing, eventId: string, items: Selection, total: number) {
  if (typeof token !== "string" || !/^\d{13}\.[a-f0-9]{64}$/.test(token)) return false;
  const [expiry, signature] = token.split(".");
  const expiresAt = Number(expiry);
  return expiresAt > Date.now() && timingSafeEqual(Buffer.from(signature, "hex"),
    Buffer.from(quoteSignature(key, pricing, eventId, items, total, expiresAt), "hex"));
}

// A published policy is a snapshot: its unit total and tax are authoritative.
export function publishedTicketAmounts(ticket: { id: string; price: number }, pricing: Pricing | null, quantity: number, taxRate: number) {
  if (!pricing) return calculateTicketLineAmounts(ticket.price, quantity, taxRate);
  const unit = pricing.units.find(entry => entry.id === ticket.id);
  if (!unit) return null;
  return { subtotal: (unit.total - unit.tax) * quantity, tax: unit.tax * quantity };
}
