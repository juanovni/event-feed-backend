import { guayaquilBankDate } from "./banco-guayaquil-statement";
import type { Prisma } from "@prisma/client";
import { maskBancoGuayaquilAccount } from "./banco-guayaquil-email";

const reviewCheckout = {
  attemptId: true,
  connectionId: true,
  bankAccount: true,
  amountCents: true,
  reference: true,
  consumedMovementId: true,
  reportedAt: true,
  statementCredit: { select: { document: true, bankDate: true, importedAt: true } },
  review: { select: { attemptId: true, decision: true, reviewerId: true, movementId: true, evidence: true, createdAt: true } },
  connection: { select: { organizerId: true } },
  attempt: {
    select: {
      ticketId: true, createdAt: true, abandonAfter: true, status: true,
      ticket: { select: {
        isPaid: true,
        settlement: { select: { organizerId: true, currency: true, eventId: true } },
        TicketItem: { take: 1, select: { event: { select: { title: true } } } },
      } },
    },
  },
} satisfies Prisma.SmartPayCheckoutSelect;

type ReviewCheckout = Prisma.SmartPayCheckoutGetPayload<{ select: typeof reviewCheckout }>;
export { reviewCheckout };

const movementEvidence = {
  id: true, occurredAt: true, amountCents: true, currency: true, beneficiaryMasked: true,
  consumedBy: { select: { attemptId: true } },
  notices: {
    orderBy: [{ receivedAt: "asc" }, { id: "asc" }],
    select: { id: true, origin: true, verifiedConnection: { select: { id: true } } },
  },
} satisfies Prisma.SmartPayMovementSelect;

export async function reconcileSmartPayCheckout(
  tx: Prisma.TransactionClient,
  checkout: ReviewCheckout,
  now: Date = new Date(),
) {
  const { attempt, connection, connectionId, reference } = checkout;
  const settlement = attempt.ticket.settlement;
  if (attempt.status !== "pending" || attempt.ticket.isPaid || !attempt.abandonAfter || attempt.abandonAfter <= now) {
    return { reason: "RESERVATION_CLOSED" } as const;
  }
  if (!reference) return { reason: "REFERENCE_MISSING" } as const;
  if (!settlement || settlement.organizerId !== connection.organizerId) return { reason: "ACCOUNT_MISMATCH" } as const;

  const movement = await tx.smartPayMovement.findUnique({
    where: { connectionId_reference: { connectionId, reference } },
    select: movementEvidence,
  });
  if (!movement) {
    const unusableNotice = await tx.smartPayNotice.findFirst({
      where: { connectionId, movementId: null, parsedFields: { path: ["reference"], equals: reference } },
      select: { id: true },
    });
    return { reason: unusableNotice ? "ACCOUNT_MISMATCH" : "NOTICE_MISSING" } as const;
  }
  const claimedStatement = await tx.smartPayStatementCredit.findFirst({
    where: {
      connectionId,
      attemptId: { not: null },
      OR: [
        { attemptId: checkout.attemptId },
        { document: reference },
        { bankDate: guayaquilBankDate(movement.occurredAt), amountCents: movement.amountCents },
      ],
    },
    select: { document: true },
  });
  if (claimedStatement) return { reason: "POSSIBLE_STATEMENT_DUPLICATE" } as const;
  if (movement.notices.some(notice => notice.verifiedConnection)) return { reason: "ACTIVATION_TRANSFER" } as const;
  if (movement.consumedBy) return { reason: "MOVEMENT_ALREADY_USED" } as const;
  if (movement.beneficiaryMasked !== maskBancoGuayaquilAccount(checkout.bankAccount)) return { reason: "ACCOUNT_MISMATCH" } as const;
  if (movement.amountCents !== checkout.amountCents) return { reason: "AMOUNT_MISMATCH" } as const;
  if (movement.currency !== settlement.currency) return { reason: "CURRENCY_MISMATCH" } as const;
  if (movement.occurredAt < attempt.createdAt || movement.occurredAt >= attempt.abandonAfter || movement.occurredAt > now) {
    return { reason: "OUTSIDE_RESERVATION" } as const;
  }

  const trusted = movement.notices.find(notice => notice.origin === "BANCO_GUAYAQUIL");
  const conflicting = await tx.smartPayNotice.findFirst({
    where: {
      connectionId, origin: "BANCO_GUAYAQUIL", movementId: null,
      parsedFields: { path: ["reference"], equals: reference },
    },
    select: { id: true },
  });
  if (conflicting) return { reason: "CONFLICTING_NOTICE" } as const;

  const competing = await tx.smartPayCheckout.findFirst({
    where: {
      attemptId: { not: checkout.attemptId },
      connectionId, reference, amountCents: movement.amountCents, bankAccount: checkout.bankAccount,
      OR: [{ review: null }, { review: { decision: "CREDIT_CONFIRMED" } }],
      attempt: {
        status: "pending", createdAt: { lte: movement.occurredAt },
        abandonAfter: { gt: now },
        ticket: {
          isPaid: false,
          settlement: { organizerId: connection.organizerId, currency: movement.currency },
        },
      },
    },
    select: { attemptId: true },
  });
  if (competing) return { reason: "MULTIPLE_CHECKOUTS" } as const;

  if (!trusted) return { reason: "ORIGIN_UNVERIFIED", movementId: movement.id } as const;

  return { reason: "MATCHED", movementId: movement.id, noticeId: trusted.id } as const;
}
