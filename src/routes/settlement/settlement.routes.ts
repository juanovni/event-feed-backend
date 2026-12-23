import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { createHash } from "crypto";
import { Prisma } from "@prisma/client";
import prisma from "../../prisma/client";
import { authenticate } from "../../middlewares/auth";
import { ProcessingReconciliationError, calculateSettlement, listSettlements, previewPayphoneBatch, reconcilePayphoneBatch, recordProcessingFee, protectedPayout, settlementRates, settlementAvailability } from "../../services/settlement/settlement.service";
import { calculateTicketLineAmounts } from "../../services/ticket/ticket-line-amounts";

import { PaymentReversalError, recordReversal, reversalInput } from "../../services/payment/payment-reversal.service";

import { activateUnifiedPricing, previewUnifiedPricing } from "../../services/payment/unified-pricing.service";

const router = Router();

router.get("/events/:eventId/unified-pricing", authenticate, async (req, res) => {
  try { return res.json(await previewUnifiedPricing(String(req.params.eventId), String(req.user!.id))); }
  catch (error) { return res.status(400).json({ message: error instanceof Error ? error.message : "Precio no disponible." }); }
});

const netMinimums = z.record(z.string().uuid(), z.number().int().min(1).max(2147483647)).default({});

router.post("/events/:eventId/unified-pricing/preview", authenticate, async (req, res) => {
  const minimums = netMinimums.safeParse(req.body?.minimums);
  if (!minimums.success) return res.status(400).json({ message: "Revisa los netos mínimos por entrada." });
  try { return res.json(await previewUnifiedPricing(String(req.params.eventId), String(req.user!.id), minimums.data)); }
  catch (error) { return res.status(400).json({ message: error instanceof Error ? error.message : "Precio no disponible." }); }
});

router.post("/events/:eventId/unified-pricing", authenticate, async (req, res) => {
  const version = z.string().regex(/^[a-f0-9]{64}$/).safeParse(req.body?.version);
  const minimums = netMinimums.safeParse(req.body?.minimums);
  if (!version.success || !minimums.success) return res.status(400).json({ message: "Confirma la estimación vigente." });
  try { return res.json(await activateUnifiedPricing(String(req.params.eventId), String(req.user!.id), version.data, minimums.data)); }
  catch (error) { return res.status(409).json({ message: error instanceof Error ? error.message : "No se pudo activar el precio." }); }
});


router.get("/payphone-estimate", authenticate, async (req, res) => {
  try {
    const actor = await prisma.user.findUnique({ where: { id: String(req.user!.id) }, select: { role: true } });
    if (actor?.role !== "publisher" && actor?.role !== "admin") {
      return res.status(403).json({ message: "No autorizado." });
    }

    const input = req.query.baseCents;
    const baseCents = typeof input === "string" && /^\d+$/.test(input) ? Number(input) : NaN;
    if (!Number.isSafeInteger(baseCents) || baseCents > 2147483647) {
      return res.status(400).json({ message: "El precio de la entrada no es válido." });
    }

    const rawTaxRate = process.env.TICKET_TAX_RATE;
    const taxRate = Number(rawTaxRate);
    if (!rawTaxRate || !Number.isFinite(taxRate) || taxRate < 0 || taxRate > 1) {
      return res.status(503).json({ message: "La tasa de IVA de entradas no está disponible." });
    }

    const rates = await settlementRates();
    const { subtotal, tax } = calculateTicketLineAmounts(baseCents / 100, 1, taxRate);
    const { buyerTotal, commissionCents, commissionTaxCents, estimatedProcessingCents } = calculateSettlement(subtotal, tax, rates);
    return res.json({
      buyerTotalCents: buyerTotal,
      processingCents: estimatedProcessingCents,
      platformFeeCents: commissionCents + commissionTaxCents,
      afterProcessingCents: buyerTotal - estimatedProcessingCents,
      estimatedOrganizerCents: buyerTotal - commissionCents - commissionTaxCents - estimatedProcessingCents,
    });
  } catch {
    return res.status(503).json({ message: "No se pudo calcular la estimación con Payphone." });
  }
});

const ratesSchema = z.object({
  commissionRate: z.number().min(0).max(1).multipleOf(0.000001),
  commissionTaxRate: z.number().min(0).max(1).multipleOf(0.000001),
  processingRate: z.number().min(0).max(1).multipleOf(0.000001),
  processingTaxRate: z.number().min(0).max(1).multipleOf(0.000001),
});

router.use("/admin", authenticate, async (req, res, next) => {
  const actor = await prisma.user.findUnique({ where: { id: String(req.user!.id) }, select: { role: true } });
  if (actor?.role !== "admin") return res.status(403).json({ message: "No autorizado." });
  next();
});

router.get("/admin/config", async (_req, res) => {
  try {
    return res.json(await settlementRates());
  } catch {
    return res.status(500).json({ message: "No se pudo leer la configuración." });
  }
});

router.put("/admin/config", async (req, res) => {
  const parsed = ratesSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: "Las tasas deben estar entre 0 y 1." });
  const data = { ...parsed.data, updatedBy: String(req.user!.id) };
  await prisma.settlementConfig.upsert({ where: { id: "global" }, create: { id: "global", ...data }, update: data });
  return res.json(parsed.data);
});

const excludedDashboardEventIds = (process.env.SETTLEMENT_DASHBOARD_EXCLUDED_EVENT_IDS ?? "")
  .split(",").map(id => id.trim()).filter(Boolean);

async function settlementDashboardExcludedEventIds() {
  const archived = await prisma.event.findMany({ where: { pastEventArchive: true }, select: { id: true } });
  return [...excludedDashboardEventIds, ...archived.map(event => event.id)];
}

const dashboardFiltersSchema = z.object({
  organizerId: z.string().uuid().optional(),
  eventId: z.string().uuid().optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
}).refine(filters => !filters.from || !filters.to || filters.from <= filters.to);

function dashboardDateFilter(filters: z.infer<typeof dashboardFiltersSchema>) {
  if (!filters.from && !filters.to) return undefined;
  // Ecuador continental (UTC-5): include the entire last calendar day.
  return {
    gte: filters.from ? new Date(filters.from + "T00:00:00-05:00") : undefined,
    lt: filters.to ? new Date(+new Date(filters.to + "T00:00:00-05:00") + 86400000) : undefined,
  };
}

router.get("/admin/events", async (req, res, next) => {
  try {
    const events = await prisma.event.findMany({ where: { pastEventArchive: false, id: { notIn: excludedDashboardEventIds } }, select: { id: true, title: true, eventDate: true, endDate: true, settlementDelayDays: true, user: { select: { id: true, name: true, username: true } } }, orderBy: { eventDate: "desc" } });
    const rows = events.map(event => ({ ...event, availability: settlementAvailability(event.endDate, event.settlementDelayDays) }));
    if (req.query.attention !== "1") return res.json(rows);
    const attention = await eventSettlementAttention(rows.filter(event => event.availability.status === "available").map(event => event.id));
    return res.json(rows.map(event => ({
      ...event,
      reviewPending: attention.reviewEvents.has(event.id),
      readyToPay: attention.payableEvents.has(event.id),
      payphoneDifferences: attention.differencesByEvent.get(event.id) ?? 0,
      smartPayOutstanding: attention.smartPayByEvent.get(event.id) ?? [],
    })));
  } catch (error) { next(error); }
});

// Only for isolated development data: never enable this endpoint in production.
router.put("/admin/dev/events/:eventId/dates", async (req, res) => {
  if (process.env.NODE_ENV !== "development" || process.env.ENABLE_DEV_SETTLEMENT_TESTS !== "true") return res.status(404).json({ message: "No encontrado." });
  const parsed = z.object({ start: z.string().datetime({ offset: true }), end: z.string().datetime({ offset: true }) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: "Indica fechas válidas." });
  const start = new Date(parsed.data.start), end = new Date(parsed.data.end);
  if (end <= start) return res.status(400).json({ message: "La finalización debe ser posterior al inicio." });
  const eventId = String(req.params.eventId);
  const result = await prisma.event.updateMany({ where: { id: eventId }, data: { eventDate: start, endDate: end } });
  if (!result.count) return res.status(404).json({ message: "Evento no encontrado." });
  return res.json({ ok: true });
});

router.put("/admin/events/:eventId/delay", async (req, res) => {
  const parsed = z.object({ days: z.number().int().min(0).max(3650) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: "Ingresa una cantidad válida de días calendario." });
  const result = await prisma.event.updateMany({ where: { id: String(req.params.eventId) }, data: { settlementDelayDays: parsed.data.days, settlementDelayUpdatedBy: String(req.user!.id), settlementDelayUpdatedAt: new Date() } });
  if (!result.count) return res.status(404).json({ message: "Evento no encontrado." });
  return res.json({ ok: true });
});

router.get("/admin/payment-attempts/:attemptId/reversals", async (req, res, next) => {
  try {
    const attemptId = String(req.params.attemptId);
    if (!await prisma.paymentAttempt.findUnique({ where: { id: attemptId }, select: { id: true } })) {
      return res.status(404).json({ message: "Intento de pago no encontrado." });
    }
    return res.json(await prisma.paymentReversalMovement.findMany({
      where: { attemptId }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], omit: { inputHash: true },
    }));
  } catch (error) { next(error); }
});

router.post("/admin/payment-attempts/:attemptId/reversals", async (req, res, next) => {
  const parsed = reversalInput.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: "Revisa los datos del reverso." });
  try {
    const { inputHash, ...movement } = await recordReversal(String(req.params.attemptId), String(req.user!.id), parsed.data);
    return res.json(movement);
  } catch (error) {
    if (error instanceof PaymentReversalError) return res.status(409).json({ message: error.message });
    next(error);
  }
});

const disbursableTicket = {
  isPaid: true,
  OR: [{ payment: null }, { payment: { method: "PAYPHONE" } }],
} satisfies Prisma.TicketWhereInput;

const settlementSaleSelect = { id: true, ticketId: true, buyerTotalCents: true, commissionCents: true, commissionTaxCents: true, actualProcessingCents: true, pendingProcessingCents: true, organizerMinimumCents: true, ticketTaxCents: true, ticket: { select: { payment: { select: { reversals: {
    select: { id: true, organizerDeltaCents: true, organizerExposureCents: true, settlementPaymentId: true },
    orderBy: { id: "asc" },
  } } } } } } satisfies Prisma.TicketSettlementSelect;

type SettlementSale = Prisma.TicketSettlementGetPayload<{ select: typeof settlementSaleSelect }>;

async function settlementSnapshot(eventId: string, currency: string, db: Prisma.TransactionClient = prisma) {
  const sales = await db.ticketSettlement.findMany({
    where: { eventId, currency, ticket: disbursableTicket },
    orderBy: { id: "asc" },
    select: settlementSaleSelect,
  });
  return calculateSettlementSnapshot(sales);
}

function calculateSettlementSnapshot(sales: SettlementSale[]) {
  const pendingFees = sales.filter(row => row.actualProcessingCents === null || row.pendingProcessingCents !== null).length;
  const rows = sales.map(({ pendingProcessingCents, organizerMinimumCents, ticketTaxCents, ticket, ...row }) => {
    const terms = organizerMinimumCents === null ? row : { ...row, organizerMinimumCents, ticketTaxCents };
    const adjustments = ticket.payment?.reversals.filter(movement => movement.settlementPaymentId === null) ?? [];
    return adjustments.length ? { ...terms, adjustments } : terms;
  });
  const movements = sales.flatMap(sale => sale.ticket.payment?.reversals ?? []);
  const afterPayment = movements.filter(movement => movement.settlementPaymentId !== null);
  const beforePayment = movements.filter(movement => movement.settlementPaymentId === null);
  const exposureCents = Math.max(0, beforePayment.reduce((sum, row) => sum + row.organizerExposureCents, 0));
  const adjustmentCents = beforePayment.reduce((sum, row) => sum + row.organizerDeltaCents, 0);
  const baseCents = sales.reduce((sum, row) => sum + protectedPayout(row.buyerTotalCents, row.commissionCents + row.commissionTaxCents, row.actualProcessingCents ?? 0, row.organizerMinimumCents, row.ticketTaxCents), 0);
  const availableCents = baseCents - adjustmentCents - exposureCents;
  return {
    rows, amountCents: Math.max(0, availableCents), pendingFees,
    ready: rows.length > 0 && pendingFees === 0,
    exposureCents, adjustmentCents, deficitCents: Math.max(0, -availableCents),
    afterPaymentAdjustmentCents: afterPayment.reduce((sum, row) => sum + row.organizerDeltaCents, 0),
    afterPaymentExposureCents: Math.max(0, afterPayment.reduce((sum, row) => sum + row.organizerExposureCents, 0)),
    hash: createHash("sha256").update(JSON.stringify(rows)).digest("hex"),
  };
}

async function eventSettlementAttention(reviewableEventIds: string[]) {
  const [sales, reviews, payments, differences, smartPay] = await Promise.all([
    prisma.ticketSettlement.findMany({
      where: { eventId: { in: reviewableEventIds }, ticket: disbursableTicket },
      orderBy: { id: "asc" },
      select: { ...settlementSaleSelect, eventId: true, currency: true },
    }),
    prisma.organizerSettlementReview.findMany({
      where: { eventId: { in: reviewableEventIds } },
      orderBy: { createdAt: "desc" },
      distinct: ["eventId", "currency"],
      select: { eventId: true, currency: true, snapshotHash: true },
    }),
    prisma.organizerSettlementPayment.findMany({
      where: { eventId: { in: reviewableEventIds } },
      select: { eventId: true, currency: true },
    }),
    prisma.ticketSettlement.groupBy({
      by: ["eventId"],
      where: { pendingProcessingCents: { not: null }, ticket: { isPaid: true, payment: { method: "PAYPHONE", status: "approved" } } },
      _count: { _all: true },
    }),
    prisma.$queryRaw<{ eventId: string; currency: string; outstandingCents: bigint }[]>`
      SELECT balances."eventId", balances."currency", SUM(balances.outstanding)::bigint AS "outstandingCents"
      FROM (
        SELECT cut."eventId", cut."currency", cut."totalCents" - COALESCE(SUM(payment."amountCents"), 0) AS outstanding
        FROM "SmartPayFeeCut" cut
        LEFT JOIN "SmartPayFeePayment" payment ON payment."cutId" = cut.id AND payment.status = 'VERIFIED'
        WHERE cut."totalCents" > 0
        GROUP BY cut.id
      ) balances
      WHERE balances.outstanding > 0
      GROUP BY balances."eventId", balances."currency"
      ORDER BY balances."currency"
    `,
  ]);
  const key = (eventId: string, currency: string) => JSON.stringify([eventId, currency]);
  const paid = new Set(payments.map(payment => key(payment.eventId, payment.currency)));
  const reviewHashes = new Map(reviews.map(review => [key(review.eventId, review.currency), review.snapshotHash]));
  const groups = new Map<string, { eventId: string; sales: SettlementSale[] }>();
  for (const { eventId, currency, ...sale } of sales) {
    const groupKey = key(eventId, currency);
    if (paid.has(groupKey)) continue;
    let group = groups.get(groupKey);
    if (!group) {
      group = { eventId, sales: [] };
      groups.set(groupKey, group);
    }
    group.sales.push(sale);
  }
  const reviewEvents = new Set<string>();
  const payableEvents = new Set<string>();
  for (const [groupKey, group] of groups) {
    const current = calculateSettlementSnapshot(group.sales);
    if (!current.ready || current.amountCents > 2147483647) continue;
    if (reviewHashes.get(groupKey) !== current.hash) reviewEvents.add(group.eventId);
    else if (current.amountCents > 0) payableEvents.add(group.eventId);
  }
  const smartPayByEvent = new Map<string, { currency: string; cents: number }[]>();
  for (const row of smartPay) {
    const balances = smartPayByEvent.get(row.eventId) ?? [];
    balances.push({ currency: row.currency, cents: Number(row.outstandingCents) });
    smartPayByEvent.set(row.eventId, balances);
  }
  return {
    reviewEvents, payableEvents, smartPayByEvent,
    differencesByEvent: new Map(differences.map(row => [row.eventId, row._count._all])),
  };
}

router.get("/admin/events/:eventId/settlements", async (req, res) => {
  const eventId = String(req.params.eventId);
  const event = await prisma.event.findUnique({ where: { id: eventId }, select: { endDate: true, settlementDelayDays: true } });
  if (!event) return res.status(404).json({ message: "Evento no encontrado." });
  const currencies = await prisma.ticketSettlement.findMany({ where: { eventId, ticket: disbursableTicket }, distinct: ["currency"], select: { currency: true } });
  const data = await Promise.all(currencies.map(async ({ currency }) => {
    const [current, reviews, payment] = await Promise.all([
      settlementSnapshot(eventId, currency),
      prisma.organizerSettlementReview.findMany({ where: { eventId, currency }, orderBy: { createdAt: "desc" }, select: { id: true, amountCents: true, snapshotHash: true, createdAt: true, reviewer: { select: { name: true, username: true } } } }),
      prisma.organizerSettlementPayment.findUnique({ where: { eventId_currency: { eventId, currency } }, include: { review: { select: { snapshotHash: true } }, recordedBy: { select: { name: true, username: true } } } }),
    ]);
    const baseline = payment?.review.snapshotHash ?? reviews[0]?.snapshotHash;
    return { currency, currentAmountCents: current.ready ? current.amountCents : null, pendingFees: current.pendingFees, exposureCents: current.exposureCents, adjustmentCents: current.adjustmentCents, deficitCents: current.deficitCents, afterPaymentAdjustmentCents: current.afterPaymentAdjustmentCents, afterPaymentExposureCents: current.afterPaymentExposureCents, availability: settlementAvailability(event.endDate, event.settlementDelayDays), reviews, payment, changed: !!baseline && baseline !== current.hash, differenceCents: current.ready && (payment || reviews[0]) ? current.amountCents - (payment?.amountCents ?? reviews[0].amountCents) : null };
  }));
  return res.json(data);
});

router.post("/admin/events/:eventId/settlements/:currency/review", async (req, res) => {
  const eventId = String(req.params.eventId), currency = String(req.params.currency);
  if (!/^[A-Z]{3}$/.test(currency)) return res.status(400).json({ message: "Moneda inválida." });
  const event = await prisma.event.findUnique({ where: { id: eventId }, select: { endDate: true, settlementDelayDays: true } });
  if (!event) return res.status(404).json({ message: "Evento no encontrado." });
  if (settlementAvailability(event.endDate, event.settlementDelayDays).status !== "available") return res.status(409).json({ message: "La liquidación aún no está disponible para revisión." });
  const result = await prisma.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${JSON.stringify(["organizer-settlement", eventId, currency])}))`;
    if (await tx.organizerSettlementPayment.findUnique({ where: { eventId_currency: { eventId, currency } } })) return null;
    const current = await settlementSnapshot(eventId, currency, tx);
    if (!current.ready || current.amountCents < 0 || !Number.isSafeInteger(current.amountCents) || current.amountCents > 2147483647) return null;
    return tx.organizerSettlementReview.create({ data: { eventId, currency, reviewerId: String(req.user!.id), amountCents: current.amountCents, snapshotHash: current.hash, snapshot: current.rows } });
  });
  return result ? res.json({ id: result.id }) : res.status(409).json({ message: "La liquidación ya tiene un pago o existen costos pendientes de conciliar." });
});

router.post("/admin/events/:eventId/settlements/:currency/payment", async (req, res) => {
  const eventId = String(req.params.eventId), currency = String(req.params.currency), actor = String(req.user!.id);
  const parsed = z.object({ id: z.string().uuid(), reviewId: z.string().uuid(), paidAt: z.string().datetime({ offset: true }), reference: z.string().trim().min(1).max(120) }).safeParse(req.body);
  if (!parsed.success || new Date(parsed.success ? parsed.data.paidAt : "").getTime() > Date.now()) return res.status(400).json({ message: "Revisa la fecha y la referencia." });
  const data = parsed.data;
  const event = await prisma.event.findUnique({ where: { id: eventId }, select: { endDate: true, settlementDelayDays: true } });
  if (!event || settlementAvailability(event.endDate, event.settlementDelayDays).status !== "available") return res.status(409).json({ message: "La liquidación no está disponible para pago." });
  const result = await prisma.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${JSON.stringify(["organizer-settlement", eventId, currency])}))`;
    const existing = await tx.organizerSettlementPayment.findUnique({ where: { eventId_currency: { eventId, currency } } });
    if (existing) return existing.id === data.id && existing.recordedById === actor && existing.reviewId === data.reviewId && existing.reference === data.reference && existing.paidAt.getTime() === new Date(data.paidAt).getTime() ? { ok: true } : { ok: false, message: "Ya existe un pago registrado para este evento y moneda." };
    const current = await settlementSnapshot(eventId, currency, tx);
    if (current.pendingFees > 0) return { ok: false, message: "Hay costos de PayPhone pendientes de conciliar." };
    const review = await tx.organizerSettlementReview.findFirst({ where: { eventId, currency }, orderBy: { createdAt: "desc" } });
    if (!review || review.id !== data.reviewId || !current.ready || review.snapshotHash !== current.hash || review.amountCents <= 0) return { ok: false, message: "La revisión cambió o no tiene un importe pagable. Actualiza y revisa nuevamente." };
    await tx.organizerSettlementPayment.create({ data: { id: data.id, eventId, currency, reviewId: review.id, recordedById: actor, amountCents: review.amountCents, paidAt: new Date(data.paidAt), reference: data.reference } });
    return { ok: true };
  });
  return result.ok ? res.json({ ok: true }) : res.status(409).json({ message: result.message });
});

router.get("/admin/summary", async (req, res) => {
  const parsed = dashboardFiltersSchema.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ message: "Filtros de liquidación inválidos." });
  const { organizerId, eventId } = parsed.data;
  const date = dashboardDateFilter(parsed.data);
  try {
    const excludedEventIds = await settlementDashboardExcludedEventIds();
    const scope = { organizerId, eventId: { equals: eventId, notIn: excludedEventIds } };
    const legacyScope = organizerId || eventId
      ? { some: { eventId: scope.eventId, event: { userId: organizerId } } }
      : undefined;
    const [rows, legacyCount, smartPayEntries] = await Promise.all([
      prisma.ticketSettlement.findMany({
        where: { ...scope, ticket: { isPaid: true, paidAt: date } },
        include: { ticket: { select: { itemsInOrder: true, payment: { select: { method: true } } } } },
      }),
      prisma.ticket.count({
        where: {
          isPaid: true, settlement: null, paidAt: date, TicketItem: legacyScope,
          NOT: { TicketItem: { some: {}, every: { eventId: { in: excludedEventIds } } } },
        },
      }),
      prisma.smartPayFeeEntry.findMany({
        where: { cut: scope, confirmedAt: date },
        select: { commissionCents: true, cut: { select: { currency: true } } },
      }),
    ]);
    const organizers = await prisma.user.findMany({
      where: { id: { in: [...new Set(rows.map(row => row.organizerId))] } },
      select: { id: true, name: true, username: true },
    });
    const summary = new Map<string, {
      organizerId: string; organizerName: string; currency: string; ticketsSold: number;
      salesCents: number; commissionCents: number; commissionTaxCents: number; estimatedPayoutCents: number;
      reconciledPayoutCents: number | null; pendingFees: number; directTransferCents: number; payphoneCostCents: number;
    }>();
    const metrics = new Map<string, {
      currency: string; ticketsSold: number; salesCents: number; estimatedPayoutCents: number;
      commissionCents: number; payphoneCostCents: number; pendingPayphoneSales: number;
    }>();
    function currencyMetrics(currency: string) {
      const existing = metrics.get(currency);
      if (existing) return existing;
      const totals = { currency, ticketsSold: 0, salesCents: 0, estimatedPayoutCents: 0,
        commissionCents: 0, payphoneCostCents: 0, pendingPayphoneSales: 0 };
      metrics.set(currency, totals);
      return totals;
    }

    for (const row of rows) {
      const key = JSON.stringify([row.organizerId, row.currency]);
      let group = summary.get(key);
      if (!group) {
        const organizer = organizers.find(user => user.id === row.organizerId);
        group = {
          organizerId: row.organizerId,
          organizerName: organizer?.name || organizer?.username || row.organizerId,
          currency: row.currency,
          ticketsSold: 0, salesCents: 0, commissionCents: 0, commissionTaxCents: 0, estimatedPayoutCents: 0,
          reconciledPayoutCents: 0, pendingFees: 0, directTransferCents: 0, payphoneCostCents: 0,
        };
        summary.set(key, group);
      }
      const totals = currencyMetrics(row.currency);
      totals.ticketsSold += row.ticket.itemsInOrder;
      totals.salesCents += row.buyerTotalCents;
      group.ticketsSold += row.ticket.itemsInOrder;
      group.salesCents += row.buyerTotalCents;
      if (row.ticket.payment?.method === "SMARTPAY") {
        group.directTransferCents += row.buyerTotalCents;
        continue;
      }
      group.commissionCents += row.commissionCents;
      group.commissionTaxCents += row.commissionTaxCents;
      const processingCost = row.actualProcessingCents ?? row.estimatedProcessingCents;
      const payout = protectedPayout(row.buyerTotalCents, row.commissionCents + row.commissionTaxCents, processingCost, row.organizerMinimumCents, row.ticketTaxCents);
      group.estimatedPayoutCents += payout;
      totals.estimatedPayoutCents += payout;
      totals.commissionCents += row.commissionCents;
      if (row.ticket.payment?.method === "PAYPHONE") {
        group.payphoneCostCents += processingCost;
        totals.payphoneCostCents += processingCost;
        if (row.actualProcessingCents === null || row.pendingProcessingCents !== null) totals.pendingPayphoneSales++;
      }
      if (row.actualProcessingCents === null || row.pendingProcessingCents !== null) {
        group.pendingFees++;
        group.reconciledPayoutCents = null;
      } else if (group.reconciledPayoutCents !== null) {
        group.reconciledPayoutCents += protectedPayout(row.buyerTotalCents, row.commissionCents + row.commissionTaxCents, row.actualProcessingCents, row.organizerMinimumCents, row.ticketTaxCents);
      }
    }
    for (const entry of smartPayEntries) {
      currencyMetrics(entry.cut.currency).commissionCents += entry.commissionCents;
    }
    return res.json({ organizers: [...summary.values()], legacyCount, metrics: [...metrics.values()] });
  } catch (error) {
    console.error("Error consultando resumen:", error);
    return res.status(500).json({ message: "No se pudo calcular el resumen." });
  }
});

const saleBillingDocumentSchema = z.discriminatedUnion("documentType", [
  z.object({ documentType: z.literal("cedula"), documentNumber: z.string().trim().regex(/^\d{10}$/) }),
  z.object({ documentType: z.literal("ruc"), documentNumber: z.string().trim().regex(/^\d{13}$/) }),
  z.object({ documentType: z.literal("passport"), documentNumber: z.string().trim().regex(/^[a-zA-Z0-9-]{3,30}$/) }),
]);

router.get("/admin/sales", async (req, res) => {
  res.set("Cache-Control", "private, no-store");
  const parsed = dashboardFiltersSchema.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ message: "Filtros de liquidación inválidos." });
  const { organizerId, eventId } = parsed.data;
  const date = dashboardDateFilter(parsed.data);
  const excludedEventIds = await settlementDashboardExcludedEventIds();
  const rows = await prisma.ticketSettlement.findMany({
    where: { organizerId, eventId: { equals: eventId, notIn: excludedEventIds }, ticket: { ...disbursableTicket, paidAt: date } },
    orderBy: [{ ticket: { paidAt: { sort: "desc", nulls: "last" } } }, { createdAt: "desc" }, { id: "desc" }],
    take: 100,
    include: { ticket: { select: {
      billingData: true,
      user: { select: { name: true, lastName: true, username: true } },
      payment: { select: { id: true, method: true, providerId: true } },
    } } },
  });
  const events = await prisma.event.findMany({
    where: { id: { in: [...new Set(rows.map(row => row.eventId))] } },
    select: { id: true, title: true, user: { select: { name: true, username: true } } },
  });
  return res.json(rows.map(row => {
    const billing = row.ticket.billingData;
    const document = saleBillingDocumentSchema.safeParse(billing);
    const name = z.object({ name: z.string().trim().min(1).max(150) }).safeParse(billing);
    const accountName = [row.ticket.user.name, row.ticket.user.lastName].filter(Boolean).join(" ").trim();
    const buyer = {
      name: name.success ? name.data.name : accountName || row.ticket.user.username,
      documentType: document.success ? document.data.documentType : null,
      documentNumber: document.success ? document.data.documentNumber : null,
    };
    return {
      id: row.id, eventId: row.eventId, paymentAttemptId: row.ticket.payment?.id ?? null,
      buyer,
      payphoneTransactionId: row.ticket.payment?.method === "PAYPHONE" ? row.ticket.payment.providerId : null,
      eventTitle: events.find(event => event.id === row.eventId)?.title ?? row.eventId,
      organizer: events.find(event => event.id === row.eventId)?.user?.username ?? row.organizerId,
      buyerTotalCents: row.buyerTotalCents,
      commissionCents: row.commissionCents,
      commissionTaxCents: row.commissionTaxCents,
      estimatedProcessingCents: row.estimatedProcessingCents,
      processingRate: Number(row.processingRate),
      processingTaxRate: Number(row.processingTaxRate),
      processingReportReference: row.processingReportReference,
      processingAdjustmentReason: row.processingAdjustmentReason,
      actualProcessingCents: row.actualProcessingCents,
      processingDifferencePending: row.pendingProcessingCents !== null,
      currency: row.currency,
    };
  }));
});

router.get("/mine", authenticate, async (req, res) => {
  try {
    const user = await prisma.user.findUnique({ where: { id: String(req.user!.id) }, select: { role: true } });
    if (user?.role !== "publisher" && user?.role !== "admin") return res.status(403).json({ message: "No autorizado." });
    return res.json(await listSettlements(String(req.user!.id)));
  } catch (error) {
    console.error("Error consultando liquidaciones:", error);
    return res.status(500).json({ message: "No se pudieron consultar las liquidaciones." });
  }
});

router.get("/events/:eventId/status", authenticate, async (req, res) => {
  const eventId = String(req.params.eventId), actor = String(req.user!.id);
  const event = await prisma.event.findFirst({ where: { id: eventId, userId: actor, user: { role: { in: ["publisher", "admin"] } } }, select: { id: true } });
  if (!event) return res.status(403).json({ message: "No autorizado." });
  const [reviews, payments] = await Promise.all([
    prisma.organizerSettlementReview.findMany({ where: { eventId }, orderBy: { createdAt: "desc" }, select: { id: true, currency: true, amountCents: true, snapshotHash: true, createdAt: true } }),
    prisma.organizerSettlementPayment.findMany({ where: { eventId }, include: { review: { select: { snapshotHash: true } }, recordedBy: { select: { name: true, username: true } } } }),
  ]);
  const currencies = [...new Set([...reviews.map(item => item.currency), ...payments.map(item => item.currency)])];
  return res.json(await Promise.all(currencies.map(async currency => {
    const review = reviews.find(item => item.currency === currency), payment = payments.find(item => item.currency === currency);
    const current = await settlementSnapshot(eventId, currency);
    return { currency, review, payment, changed: !!(payment || review) && (payment?.review.snapshotHash ?? review?.snapshotHash) !== current.hash, differenceCents: current.ready && (payment || review) ? current.amountCents - (payment?.amountCents ?? review!.amountCents) : null };
  })));
});

const feeCents = z.number().int().min(0).max(2147483647);
const reportReference = z.string().trim().min(1).max(120);

const payphoneBatchInput = z.object({
  reference: reportReference,
  entries: z.array(z.object({ transactionId: z.string().trim().min(1).max(120), actualProcessingCents: feeCents })).min(1).max(500),
  previewToken: z.string().regex(/^[a-f0-9]{64}$/).optional(),
});

const handlePayphoneBatch = (previewOnly: boolean) => async (req: Request, res: Response) => {
  const currency = String(req.params.currency);
  const parsed = payphoneBatchInput.safeParse(req.body);
  if (!parsed.success || !/^[A-Z]{3}$/.test(currency) ||
    new Set(parsed.data.entries.map(entry => entry.transactionId)).size !== parsed.data.entries.length) {
    return res.status(400).json({ message: "Revisa la moneda, la referencia y los costos. Cada transacción debe aparecer una sola vez." });
  }
  try {
    const { reference, entries, previewToken } = parsed.data;
    const eventId = String(req.params.eventId);
    if (previewOnly) return res.json(await previewPayphoneBatch(eventId, currency, reference, entries));
    return res.json(await reconcilePayphoneBatch(String(req.user!.id), eventId, currency, reference, entries, previewToken));
  } catch (error) {
    if (error instanceof ProcessingReconciliationError) return res.status(409).json({ message: error.message });
    console.error("No se pudo conciliar el reporte.", error);
    return res.status(500).json({ message: "No se pudo conciliar el reporte." });
  }
};

const payphoneBatchPath = "/admin/events/:eventId/settlements/:currency/payphone-reconciliation";
router.post(payphoneBatchPath + "/preview", handlePayphoneBatch(true));
router.post(payphoneBatchPath, handlePayphoneBatch(false));

router.patch("/admin/sales/:id/processing-fee", async (req, res) => {
  const parsed = z.object({
    actualProcessingCents: feeCents, expectedProcessingCents: feeCents, reference: reportReference,
    reason: z.string().trim().min(1).max(500),
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: "Revisa los importes, la referencia y el motivo del ajuste." });
  const { actualProcessingCents, expectedProcessingCents, reference, reason } = parsed.data;
  try {
    return res.json(await recordProcessingFee(String(req.user!.id), String(req.params.id), actualProcessingCents, expectedProcessingCents, reference, reason));
  } catch (error) {
    if (error instanceof ProcessingReconciliationError) return res.status(409).json({ message: error.message });
    console.error("No se pudo registrar el ajuste.", error);
    return res.status(500).json({ message: "No se pudo registrar el ajuste." });
  }
});

// Preserve an explicit upgrade response for older admin clients.
router.patch("/:id/processing-fee", authenticate, (_req, res) => {
  return res.status(410).json({ message: "Actualiza la página para usar la conciliación por lote." });
});

export default router;
