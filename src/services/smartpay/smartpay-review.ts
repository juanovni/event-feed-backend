import { Prisma } from "@prisma/client";
import { z } from "zod";
import prisma from "../../prisma/client";
import { completeReservedPayment } from "../payment/payment-finalization";
import { reconcileSmartPayCheckout, reviewCheckout } from "./smartpay-reconciliation";

export const reviewDecisionSchema = z.discriminatedUnion("decision", [
  z.object({
    decision: z.literal("CREDIT_CONFIRMED"),
    evidence: z.object({
      source: z.literal("BANK_MOVEMENTS"),
      confirmedCredit: z.literal(true),
      reference: z.string().trim().regex(/^\d{1,32}$/),
      amountCents: z.number().int().positive().max(2147483647),
      currency: z.literal("USD"),
      beneficiaryLastFour: z.string().regex(/^\d{4}$/),
      creditedAt: z.iso.datetime({ offset: true }),
    }).strict(),
  }).strict(),
  z.object({ decision: z.literal("REJECTED"), reason: z.string().trim().min(1).max(500) }).strict(),
]);

type ReviewDecision = z.infer<typeof reviewDecisionSchema>;
type ReviewCheckout = Prisma.SmartPayCheckoutGetPayload<{ select: typeof reviewCheckout }>;

function organizerScope(organizerId: string) {
  return {
    connection: { organizerId },
    attempt: { ticket: { settlement: { organizerId } } },
  } satisfies Prisma.SmartPayCheckoutWhereInput;
}

async function presentReview(tx: Prisma.TransactionClient, checkout: ReviewCheckout, now: Date) {
  const match = await reconcileSmartPayCheckout(tx, checkout, now);
  const bankOperation = "movementId" in match
    ? await tx.smartPayMovement.findUnique({ where: { id: match.movementId }, select: { occurredAt: true } })
    : null;
  const { attempt } = checkout;
  const expiresAt = attempt.abandonAfter;
  return {
    attemptId: checkout.attemptId,
    eventId: attempt.ticket.settlement?.eventId,
    eventTitle: attempt.ticket.TicketItem[0]?.event.title,
    reference: checkout.reference,
    amountCents: checkout.amountCents,
    currency: attempt.ticket.settlement?.currency,
    beneficiaryLastFour: checkout.bankAccount.slice(-4),
    reportedAt: checkout.reportedAt,
    expiresAt,
    bankOperationAt: bankOperation?.occurredAt ?? null,
    paid: attempt.ticket.isPaid,
    statementCredit: checkout.statementCredit,
    review: checkout.review,
    ...match,
  };
}

export function getSmartPayReview(organizerId: string, attemptId: string) {
  return prisma.$transaction(async tx => {
    const checkout = await tx.smartPayCheckout.findFirst({
      where: { attemptId, ...organizerScope(organizerId) },
      select: reviewCheckout,
    });
    return checkout ? presentReview(tx, checkout, new Date()) : null;
  }, { isolationLevel: "RepeatableRead" });
}

export function listSmartPayReviews(organizerId: string, page: number) {
  return prisma.$transaction(async tx => {
    const checkouts = await tx.smartPayCheckout.findMany({
      where: { ...organizerScope(organizerId), OR: [{ reference: { not: null } }, { statementCredit: { isNot: null } }] },
      orderBy: [{ reportedAt: "desc" }, { attemptId: "asc" }],
      skip: (page - 1) * 20,
      take: 21,
      select: reviewCheckout,
    });
    const now = new Date();
    const items = await Promise.all(checkouts.slice(0, 20).map(checkout => presentReview(tx, checkout, now)));
    return { items, hasNextPage: checkouts.length > 20 };
  }, { isolationLevel: "RepeatableRead" });
}

export function recordSmartPayReview(organizerId: string, attemptId: string, input: ReviewDecision) {
  return prisma.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${attemptId}))`;
    const checkout = await tx.smartPayCheckout.findFirst({
      where: { attemptId, ...organizerScope(organizerId) },
      select: reviewCheckout,
    });
    if (!checkout) return { status: "missing" } as const;
    const evidence = input.decision === "CREDIT_CONFIRMED"
      ? { ...input.evidence, creditedAt: new Date(input.evidence.creditedAt).toISOString() }
      : { reason: input.reason };

    if (checkout.review) {
      const sameEvidence = Object.entries(evidence).every(([key, value]) =>
        (checkout.review?.evidence as Prisma.JsonObject)?.[key] === value);
      return checkout.review.decision === input.decision && sameEvidence
        ? { status: "ok", review: checkout.review } as const
        : { status: "conflict", reason: "ALREADY_REVIEWED" } as const;
    }
    if (checkout.statementCredit || !checkout.reference || checkout.attempt.status === "canceled" || checkout.attempt.ticket.isPaid) {
      return { status: "conflict", reason: "NOT_REVIEWABLE" } as const;
    }

    let movementId: string | undefined;
    if (input.decision === "CREDIT_CONFIRMED") {
      // Comparte el bloqueo con la recepción para leer la evidencia de esta cuenta de forma coherente.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"smartpay-email:" + checkout.connectionId}))`;
      const match = await reconcileSmartPayCheckout(tx, checkout);
      if (match.reason !== "MATCHED" && match.reason !== "ORIGIN_UNVERIFIED") {
        return { status: "conflict", reason: match.reason } as const;
      }
      const { occurredAt } = await tx.smartPayMovement.findUniqueOrThrow({
        where: { id: match.movementId }, select: { occurredAt: true },
      });
      if (input.evidence.reference !== checkout.reference || input.evidence.amountCents !== checkout.amountCents ||
          input.evidence.currency !== checkout.attempt.ticket.settlement?.currency ||
          input.evidence.beneficiaryLastFour !== checkout.bankAccount.slice(-4) ||
          new Date(input.evidence.creditedAt).getTime() !== occurredAt.getTime()) {
        return { status: "conflict", reason: "EVIDENCE_MISMATCH" } as const;
      }
      movementId = match.movementId;
    }

    const review = await tx.smartPayReview.create({
      data: { attemptId, reviewerId: organizerId, decision: input.decision, evidence, movementId },
    });
    return { status: "ok", review } as const;
  });
}

export function finalizeSmartPayReview(organizerId: string, attemptId: string) {
  return prisma.$transaction(async tx => {
    // El vencimiento y la cancelación usan el mismo bloqueo del intento.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${attemptId}))`;
    const checkout = await tx.smartPayCheckout.findFirst({
      where: { attemptId, ...organizerScope(organizerId) },
      select: reviewCheckout,
    });
    if (!checkout) return { status: "missing" } as const;
    if (checkout.attempt.status === "approved" && checkout.attempt.ticket.isPaid && (checkout.consumedMovementId || checkout.statementCredit)) {
      return { status: "approved", ticketId: checkout.attempt.ticketId } as const;
    }
    if (checkout.review?.decision !== "CREDIT_CONFIRMED" || !checkout.review.movementId) {
      return { status: "conflict", reason: "CREDIT_NOT_CONFIRMED" } as const;
    }

    // Serializa la llegada de avisos, los reportes del comprador y el consumo por cuenta.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"smartpay-email:" + checkout.connectionId}))`;
    const match = await reconcileSmartPayCheckout(tx, checkout);
    if (match.reason !== "MATCHED" && match.reason !== "ORIGIN_UNVERIFIED") {
      return { status: "conflict", reason: match.reason } as const;
    }
    if (match.movementId !== checkout.review.movementId) {
      return { status: "conflict", reason: "EVIDENCE_CHANGED" } as const;
    }

    const attempt = await tx.paymentAttempt.findUniqueOrThrow({
      where: { id: attemptId, method: "SMARTPAY" },
      select: { id: true, ticketId: true, ticket: { select: { userId: true, TicketItem: { select: { eventId: true } } } } },
    });
    await tx.smartPayCheckout.update({
      where: { attemptId },
      data: { consumedMovementId: match.movementId },
    });
    return completeReservedPayment(tx, attempt, null);
  });
}
