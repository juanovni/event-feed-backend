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

export async function settlementRates() {
  const config = await prisma.settlementConfig.findUnique({ where: { id: "global" } });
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
      subtotalCents: row.ticketSubtotalCents,
      taxCents: row.ticketTaxCents,
      buyerTotalCents: row.buyerTotalCents,
      commissionCents: row.commissionCents,
      commissionTaxCents: row.commissionTaxCents,
      estimatedProcessingCents: direct ? 0 : row.estimatedProcessingCents,
      actualProcessingCents: direct ? 0 : row.actualProcessingCents,
      estimatedOrganizerCents: direct ? 0 : row.buyerTotalCents - row.commissionCents - row.commissionTaxCents - row.estimatedProcessingCents,
      reconciledOrganizerCents: direct ? 0 : row.actualProcessingCents === null ? null : row.buyerTotalCents - row.commissionCents - row.commissionTaxCents - row.actualProcessingCents,
      paidAt: row.ticket.paidAt,
    };
  });
}

export async function recordProcessingFee(actorId: string, settlementId: string, actualProcessingCents: number) {
  if (!Number.isSafeInteger(actualProcessingCents) || actualProcessingCents < 0) {
    throw new Error("El costo debe ser un número entero de centavos no negativo.");
  }
  return prisma.$transaction(async tx => {
    const row = await tx.ticketSettlement.findUnique({ where: { id: settlementId }, include: { ticket: { include: { payment: { select: { method: true } } } } } });
    if (!row || !row.ticket.isPaid) throw new Error("Venta pagada no encontrada.");
    if (row.ticket.payment?.method === "SMARTPAY") throw new Error("Esta transferencia no tiene costo de PayPhone.");
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${JSON.stringify(["organizer-settlement", row.eventId, row.currency])}))`;
    if (actualProcessingCents > row.buyerTotalCents - row.commissionCents - row.commissionTaxCents) {
      throw new Error("El costo excede el saldo disponible.");
    }
    return tx.ticketSettlement.update({
      where: { id: settlementId },
      data: { actualProcessingCents, actualProcessingRecordedAt: new Date(), actualProcessingRecordedBy: actorId },
      select: { id: true, actualProcessingCents: true, actualProcessingRecordedAt: true },
    });
  });
}
