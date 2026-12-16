import { createHash, randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import prisma from "../../prisma/client";
import { parseAdmissionTime } from "../admission/admission-policy.service";

export class SmartPayFeeError extends Error {}

type Entry = { sourceKey: string; settlementId: string; commissionCents: number; taxCents: number; confirmedAt: Date };
const paymentFields = {
  id: true, amountCents: true, bankReference: true, status: true,
  reportedAt: true, receivedAt: true, decidedAt: true, decidedBy: true, rejectionReason: true,
} satisfies Prisma.SmartPayFeePaymentSelect;
const cutDetails = {
  event: { select: { title: true } },
  entries: { orderBy: { confirmedAt: "asc" as const } },
  payments: { select: paymentFields, orderBy: { reportedAt: "asc" as const } },
} satisfies Prisma.SmartPayFeeCutInclude;

function calendar(date: Date, zone: string) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(date);
  const field = (type: string) => parts.find(part => part.type === type)!.value;
  return new Date(`${field("year")}-${field("month")}-${field("day")}T00:00:00Z`);
}

function lastMillisecond(day: Date, zone: string, daysToAdd: number) {
  day.setUTCDate(day.getUTCDate() + daysToAdd + 1);
  const midnight = parseAdmissionTime(day.toISOString().slice(0, 10) + "T00:00", zone)!;
  return new Date(+midnight - 1);
}

function weeklyCutoff(confirmedAt: Date, zone: string) {
  const day = calendar(confirmedAt, zone);
  return lastMillisecond(day, zone, (7 - day.getUTCDay()) % 7);
}

function collectionBank() {
  const bank = process.env.SMARTPAY_FEE_BANK?.trim();
  const account = process.env.SMARTPAY_FEE_BANK_ACCOUNT?.trim();
  const holder = process.env.SMARTPAY_FEE_BANK_HOLDER?.trim();
  if (!bank || !account || !holder) throw new SmartPayFeeError("Configura la cuenta de cobranza de TheNextTicket antes de publicar cortes con saldo.");
  return { bank, account, holder };
}

export function lockSmartPayFeeScope(tx: Prisma.TransactionClient, eventId: string, currency: string) {
  return tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${JSON.stringify(["organizer-settlement", eventId, currency])}))`;
}

export async function issueSmartPayFeeCuts(eventId: string, clock = () => new Date()) {
  return prisma.$transaction(async tx => {
    // SmartPay activado solo cotiza en USD. Comparte el bloqueo con el cierre de la compra y los reversos.
    await lockSmartPayFeeScope(tx, eventId, "USD");
    const now = clock();
    const event = await tx.event.findUnique({
      where: { id: eventId },
      select: { endDate: true, userId: true, currency: true, admissionTimeZone: true, unifiedPricing: true },
    });
    if (!event?.unifiedPricing || !event.endDate || event.currency !== "USD") return [];
    const storedCuts = await tx.smartPayFeeCut.findMany({
      where: { eventId, organizerId: event.userId, currency: "USD" },
      select: { id: true, period: true, cutoffAt: true, timeZone: true },
    });
    const main = storedCuts.find(cut => cut.period === "MAIN");
    const eventEnd = main?.cutoffAt ?? event.endDate;
    const zone = main?.timeZone ?? event.admissionTimeZone ?? "America/Guayaquil";
    if (now <= eventEnd) return [];
    const saleFilter = {
      eventId, organizerId: event.userId, currency: "USD", pricingVersion: { not: null },
      ticket: { isPaid: true, paidAt: { lte: now }, payment: { method: "SMARTPAY", status: "approved" } },
    } satisfies Prisma.TicketSettlementWhereInput;
    const [sales, adjustments] = await Promise.all([
      tx.ticketSettlement.findMany({
        where: { ...saleFilter, smartPayFeeEntries: { none: { sourceKey: { startsWith: "sale:" } } } },
        select: { id: true, commissionCents: true, commissionTaxCents: true, ticket: { select: { paidAt: true } } },
      }),
      tx.paymentReversalMovement.findMany({
        where: { stage: "CONFIRMED", createdAt: { lte: now }, OR: [{ commissionCents: { gt: 0 } }, { taxCents: { gt: 0 } }],
          attempt: { ticket: { settlement: saleFilter } } },
        select: { id: true, createdAt: true, commissionCents: true, taxCents: true,
          attempt: { select: { ticket: { select: { settlement: { select: { id: true } } } } } } },
      }),
    ]);
    const existingAdjustments = new Set((await tx.smartPayFeeEntry.findMany({
      where: { sourceKey: { in: adjustments.map(row => "reversal:" + row.id) } }, select: { sourceKey: true },
    })).map(row => row.sourceKey));
    const entries: Entry[] = [
      ...sales.map(sale => ({ sourceKey: "sale:" + sale.id, settlementId: sale.id, commissionCents: sale.commissionCents,
        taxCents: sale.commissionTaxCents, confirmedAt: sale.ticket.paidAt! })),
      ...adjustments.filter(row => !existingAdjustments.has("reversal:" + row.id)).map(row => ({
        sourceKey: "reversal:" + row.id, settlementId: row.attempt.ticket.settlement!.id, commissionCents: -row.commissionCents,
        taxCents: -row.taxCents, confirmedAt: row.createdAt,
      })),
    ];
    const groups = new Map<string, { cutoff: Date; entries: Entry[] }>();
    if (!main) groups.set("MAIN", { cutoff: eventEnd, entries: [] });
    for (const entry of entries) {
      let cutoff = entry.confirmedAt <= eventEnd ? eventEnd : weeklyCutoff(entry.confirmedAt, zone);
      let period = cutoff === eventEnd ? "MAIN" : cutoff.toISOString();
      // Unassigned historical corrections cannot rewrite an issued statement.
      while (storedCuts.some(cut => cut.period === period)) {
        cutoff = weeklyCutoff(new Date(+cutoff + 1), zone);
        period = cutoff.toISOString();
      }
      if (cutoff >= now) continue;
      const group = groups.get(period) ?? { cutoff, entries: [] };
      group.entries.push(entry);
      groups.set(period, group);
    }

    const issued: { id: string; period: string; totalCents: number }[] = [];
    for (const [period, group] of groups) {
      const totalCents = group.entries.reduce((sum, entry) => sum + entry.commissionCents + entry.taxCents, 0);
      if (!Number.isSafeInteger(totalCents) || Math.abs(totalCents) > 2147483647) throw new SmartPayFeeError("El importe del corte excede el máximo permitido.");
      const bankDetails = totalCents > 0 ? collectionBank() : undefined;
      issued.push(await tx.smartPayFeeCut.create({
        data: {
          id: randomUUID(), eventId, organizerId: event.userId, currency: event.currency, period,
          cutoffAt: group.cutoff, timeZone: zone, issuedAt: now, dueAt: lastMillisecond(calendar(now, zone), zone, 7),
          totalCents, bankDetails, entries: { createMany: { data: group.entries } },
        },
        select: { id: true, period: true, totalCents: true },
      }));
    }
    return issued;
  }, { timeout: 20000 });
}

export async function listSmartPayFeeCuts(scope: { eventId: string; organizerId?: string }, at = new Date()) {
  const cuts = await prisma.smartPayFeeCut.findMany({ where: scope, include: cutDetails, orderBy: { cutoffAt: "desc" } });
  return cuts.map(cut => {
    const paidCents = cut.payments.filter(payment => payment.status === "VERIFIED").reduce((sum, payment) => sum + payment.amountCents, 0);
    const outstandingCents = Math.max(0, cut.totalCents - paidCents);
    const status = cut.totalCents < 0 ? "CREDIT" : cut.totalCents === 0 ? "CLOSED" : outstandingCents === 0 ? "PAID"
      : at > cut.dueAt ? "OVERDUE" : cut.payments.some(payment => payment.status === "PENDING") ? "VERIFYING" : "OPEN";
    return { ...cut, paidCents, outstandingCents, creditCents: Math.max(0, -cut.totalCents), status };
  });
}

export async function reportSmartPayFeePayment(scope: { cutId: string; organizerId: string }, input: {
  id: string; amountCents: number; bankReference: string; proof: Uint8Array<ArrayBuffer>; proofType: string;
}) {
  return prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT "id" FROM "SmartPayFeeCut" WHERE "id" = ${scope.cutId} AND "organizerId" = ${scope.organizerId} FOR UPDATE`;
    const cut = await tx.smartPayFeeCut.findFirst({ where: { id: scope.cutId, organizerId: scope.organizerId } });
    if (!cut) throw new SmartPayFeeError("Corte no encontrado.");
    const proofHash = createHash("sha256").update(input.proof).digest("hex");
    const previous = await tx.smartPayFeePayment.findUnique({ where: { id: input.id }, select: { ...paymentFields, cutId: true, proofHash: true } });
    if (previous) {
      if (previous.cutId !== cut.id || previous.amountCents !== input.amountCents || previous.bankReference !== input.bankReference || previous.proofHash !== proofHash) {
        throw new SmartPayFeeError("El identificador ya corresponde a otro abono.");
      }
      const { cutId, proofHash: _proofHash, ...payment } = previous;
      return payment;
    }
    if (await tx.smartPayFeePayment.findFirst({
      where: { cutId: cut.id, bankReference: input.bankReference, status: { in: ["PENDING", "VERIFIED"] } }, select: { id: true },
    })) throw new SmartPayFeeError("Esta referencia ya está registrada en el corte.");
    const paid = await tx.smartPayFeePayment.aggregate({ where: { cutId: cut.id, status: "VERIFIED" }, _sum: { amountCents: true } });
    if (input.amountCents > cut.totalCents - (paid._sum.amountCents ?? 0)) throw new SmartPayFeeError("El importe supera el saldo pendiente.");
    return tx.smartPayFeePayment.create({ data: { ...input, cutId: cut.id, proofHash }, select: paymentFields });
  });
}

type Decision = { status: "VERIFIED"; receivedAt: Date } | { status: "REJECTED"; reason: string };

export async function decideSmartPayFeePayment(cutId: string, paymentId: string, adminId: string, decision: Decision) {
  return prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT "id" FROM "SmartPayFeeCut" WHERE "id" = ${cutId} FOR UPDATE`;
    const payment = await tx.smartPayFeePayment.findFirst({ where: { id: paymentId, cutId }, select: { ...paymentFields, cut: { select: { totalCents: true, issuedAt: true } } } });
    if (!payment) throw new SmartPayFeeError("Abono no encontrado.");
    const { cut, ...receipt } = payment;
    if (payment.status !== "PENDING") {
      const same = decision.status === "VERIFIED" ? +decision.receivedAt === payment.receivedAt?.getTime()
        : decision.reason === payment.rejectionReason;
      if (payment.status === decision.status && same) return receipt;
      throw new SmartPayFeeError("El abono ya tiene una decisión registrada.");
    }
    const decisionDetails = { status: decision.status, decidedBy: adminId, decidedAt: new Date() };
    if (decision.status === "REJECTED") return tx.smartPayFeePayment.update({
      where: { id: payment.id }, data: { ...decisionDetails, rejectionReason: decision.reason }, select: paymentFields,
    });
    if (+decision.receivedAt > Date.now() || decision.receivedAt < cut.issuedAt) throw new SmartPayFeeError("La fecha del abono debe estar entre la emisión y hoy.");
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"smartpay-fee-bank:" + payment.bankReference}))`;
    if (await tx.smartPayFeePayment.findUnique({ where: { verifiedReference: payment.bankReference }, select: { id: true } })) {
      throw new SmartPayFeeError("La referencia ya fue aplicada a otro abono.");
    }
    const paid = await tx.smartPayFeePayment.aggregate({ where: { cutId, status: "VERIFIED" }, _sum: { amountCents: true } });
    if (payment.amountCents > cut.totalCents - (paid._sum.amountCents ?? 0)) throw new SmartPayFeeError("El abono supera el saldo vigente.");
    return tx.smartPayFeePayment.update({
      where: { id: payment.id }, data: { ...decisionDetails, verifiedReference: payment.bankReference, receivedAt: decision.receivedAt }, select: paymentFields,
    });
  });
}

export function startSmartPayFeeCollection() {
  let running = false;
  let cursor: string | undefined;
  async function tick() {
    if (running) return;
    running = true;
    try {
      const events = await prisma.event.findMany({
        where: { currency: "USD", endDate: { lt: new Date() }, unifiedPricing: { not: Prisma.DbNull }, ...(cursor ? { id: { gt: cursor } } : {}) },
        orderBy: { id: "asc" }, take: 100, select: { id: true },
      });
      for (const event of events) {
        try { await issueSmartPayFeeCuts(event.id); }
        catch (error) { console.warn("Corte SmartPay pendiente", event.id, error instanceof Error ? error.message : "Error desconocido"); }
      }
      cursor = events.length === 100 ? events[events.length - 1]?.id : undefined;
    } catch (error) { console.error("No se pudieron preparar los cortes SmartPay.", error); }
    finally { running = false; }
  }
  const timer = setInterval(() => void tick(), 60_000);
  timer.unref();
  void tick();
}
