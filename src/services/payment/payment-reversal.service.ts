import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import prisma from "../../prisma/client";

const amount = z.number().int().min(0).max(2147483647);
const reference = z.string().trim().min(1).max(120);

export const reversalInput = z.object({
  operationReference: reference,
  evidenceReference: reference,
  kind: z.enum(["REFUND", "CHARGEBACK"]),
  stage: z.enum(["OPENED", "EXECUTING", "CONFIRMED", "FAILED", "RECOVERED"]),
  responsibility: z.enum(["ORGANIZER", "PLATFORM"]),
  principalCents: amount,
  commissionCents: amount.default(0),
  taxCents: amount.default(0),
  providerFeeCents: amount.default(0),
  affectedPassIds: z.array(z.string().uuid()).max(1000).default([]),
  occurredAt: z.string().datetime({ offset: true }),
  reason: z.string().trim().min(1).max(500),
}).strict().refine(input => new Set(input.affectedPassIds).size === input.affectedPassIds.length);

type ReversalInput = z.infer<typeof reversalInput>;
export class PaymentReversalError extends Error {}

function total<T>(rows: T[], value: (row: T) => number) {
  return rows.reduce((sum, row) => sum + value(row), 0);
}

export async function recordReversal(attemptId: string, actorId: string, input: ReversalInput) {
  const occurredAt = new Date(input.occurredAt);
  if (occurredAt.getTime() > Date.now()) throw new PaymentReversalError("La fecha del movimiento está en el futuro.");
  const affectedPassIds = [...input.affectedPassIds].sort();
  const inputHash = createHash("sha256").update(JSON.stringify({ ...input, occurredAt, affectedPassIds })).digest("hex");

  return prisma.$transaction(async tx => {
    const attempt = await tx.paymentAttempt.findUnique({
      where: { id: attemptId },
      include: { ticket: { include: { settlement: true } } },
    });
    const sale = attempt?.ticket.settlement;
    if (!attempt || !sale || !attempt.ticket.isPaid || attempt.status !== "approved") {
      throw new PaymentReversalError("El intento debe corresponder a una venta pagada con liquidación.");
    }
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${JSON.stringify(["organizer-settlement", sale.eventId, sale.currency])}))`;
    const history = await tx.paymentReversalMovement.findMany({ where: { attemptId }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
    const duplicate = history.find(row => row.evidenceReference === input.evidenceReference);
    if (duplicate) {
      if (duplicate.inputHash !== inputHash) throw new PaymentReversalError("La referencia ya identifica otro movimiento.");
      return duplicate;
    }
    const operation = history.filter(row => row.operationReference === input.operationReference);
    const opening = operation.find(row => row.stage === "OPENED");
    const terminal = operation.find(row => row.stage === "CONFIRMED" || row.stage === "FAILED");
    const confirming = input.stage === "CONFIRMED";
    const recovering = input.stage === "RECOVERED";
    const openingNow = input.stage === "OPENED";

    if (openingNow ? !!opening : !opening || opening.kind !== input.kind || opening.responsibility !== input.responsibility) {
      throw new PaymentReversalError("La etapa, el tipo o el responsable no coincide con la operación original.");
    }
    if (recovering ? terminal?.stage !== "CONFIRMED" || input.kind !== "CHARGEBACK" : !!terminal) {
      throw new PaymentReversalError("La operación ya terminó o todavía no tiene un débito recuperable.");
    }
    if (input.stage === "EXECUTING" && operation.some(row => row.stage === "EXECUTING")) {
      throw new PaymentReversalError("La ejecución ya está registrada.");
    }
    if (!confirming && (input.commissionCents || input.taxCents || input.providerFeeCents || affectedPassIds.length)) {
      throw new PaymentReversalError("Registra cargos y accesos únicamente al confirmar el débito.");
    }
    if (affectedPassIds.length && input.kind !== "REFUND") throw new PaymentReversalError("Los accesos solo se anulan al confirmar un reembolso.");
    if ((openingNow || confirming || recovering) !== (input.principalCents > 0)) {
      throw new PaymentReversalError("El importe no corresponde a la etapa.");
    }
    if (confirming && input.principalCents > (opening?.principalCents ?? 0)) {
      throw new PaymentReversalError("El débito supera el principal reservado.");
    }
    if (recovering && input.principalCents > (terminal?.principalCents ?? 0) - total(operation.filter(row => row.stage === "RECOVERED"), row => row.principalCents)) {
      throw new PaymentReversalError("El crédito supera el débito pendiente de recuperar.");
    }
    if (openingNow) {
      const completed = new Set(history.filter(row => row.stage === "CONFIRMED" || row.stage === "FAILED").map(row => row.operationReference));
      const occupied = total(history, row => row.stage === "CONFIRMED" || (row.stage === "OPENED" && !completed.has(row.operationReference))
        ? row.principalCents : row.stage === "RECOVERED" ? -row.principalCents : 0);
      if (occupied + input.principalCents > sale.buyerTotalCents) {
        throw new PaymentReversalError("El importe excede el principal disponible de la venta.");
      }
    }
    if (confirming && (
      total(history, row => row.commissionCents) + input.commissionCents > sale.commissionCents ||
      total(history, row => row.taxCents) + input.taxCents > sale.commissionTaxCents ||
      input.commissionCents + input.taxCents > input.principalCents
    )) throw new PaymentReversalError("La comisión o el IVA a reintegrar exceden los importes de la venta.");

    const paid = await tx.organizerSettlementPayment.findUnique({
      where: { eventId_currency: { eventId: sale.eventId, currency: sale.currency } },
      include: { review: { select: { snapshot: true } } },
    });
    const includedInPayment = Array.isArray(paid?.review.snapshot) &&
      paid.review.snapshot.some(row => row && typeof row === "object" && !Array.isArray(row) && row.id === sale.id);
    const organizerBearsPrincipal = attempt.method === "PAYPHONE" && input.responsibility === "ORGANIZER";
    const reserveInPaidCut = includedInPayment && organizerBearsPrincipal && opening?.settlementPaymentId === null
      ? opening.principalCents : 0;
    const releasesReserve = confirming || input.stage === "FAILED";
    const organizerDeltaCents = (confirming
      ? (organizerBearsPrincipal ? input.principalCents + input.providerFeeCents : 0) - input.commissionCents - input.taxCents
      : recovering && organizerBearsPrincipal ? -input.principalCents : 0) - (releasesReserve ? reserveInPaidCut : 0);
    const organizerExposureCents = !organizerBearsPrincipal ? 0 : openingNow ? input.principalCents
      : releasesReserve ? -(opening?.principalCents ?? 0) + reserveInPaidCut : 0;
    if (Math.abs(organizerDeltaCents) > 2147483647) throw new PaymentReversalError("El ajuste excede el límite admitido.");

    const refunded = total(history.filter(row => row.kind === "REFUND" && row.stage === "CONFIRMED"), row => row.principalCents);
    const fullRefund = confirming && input.kind === "REFUND" && refunded + input.principalCents === sale.buyerTotalCents;
    if (fullRefund) {
      const items = await tx.ticketItem.findMany({
        where: { ticketId: attempt.ticketId }, select: { id: true, eventId: true, quantity: true },
      });
      const units = items.flatMap(item => Array.from({ length: item.quantity }, (_, unitIndex) => ({
        eventId: item.eventId, userId: attempt.ticket.userId, ticketItemId: item.id, unitIndex,
      })));
      if (units.length) await tx.admissionPass.createMany({ data: units, skipDuplicates: true });
    }
    const passScope = { ticketItem: { ticketId: attempt.ticketId } } satisfies Prisma.AdmissionPassWhereInput;
    const passes = fullRefund || affectedPassIds.length
      ? await tx.admissionPass.findMany({
        where: { ...passScope, ...(fullRefund ? {} : { id: { in: affectedPassIds } }) },
        select: { id: true },
        orderBy: { id: "asc" },
      })
      : [];
    if (affectedPassIds.some(id => !passes.some(pass => pass.id === id))) throw new PaymentReversalError("Hay accesos ajenos a la venta.");
    const passIds = passes.map(pass => pass.id);
    let usedPassIds: string[] = [];
    if (passIds.length) {
      await tx.$queryRaw`SELECT "id" FROM "AdmissionPass" WHERE "id" IN (${Prisma.join(passIds)}) ORDER BY "id" FOR UPDATE`;
      const scopedPasses = await tx.admissionPass.findMany({ where: { id: { in: passIds } }, select: { id: true, redeemedAt: true, refundedAt: true } });
      if (!fullRefund && scopedPasses.some(pass => pass.refundedAt)) throw new PaymentReversalError("Uno de los accesos ya está reembolsado.");
      usedPassIds = scopedPasses.filter(pass => pass.redeemedAt && !pass.refundedAt).map(pass => pass.id);
      await tx.admissionPass.updateMany({ where: { id: { in: passIds }, refundedAt: null }, data: { refundedAt: occurredAt } });
    }

    const { affectedPassIds: requestedPassIds, ...details } = input;
    return tx.paymentReversalMovement.create({
      data: { ...details, occurredAt, attemptId, actorId, inputHash, organizerDeltaCents, organizerExposureCents,
        settlementPaymentId: includedInPayment ? paid?.id : null, affectedPassIds: passIds, usedPassIds },
    });
  });
}
