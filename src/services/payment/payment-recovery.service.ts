import type { Prisma } from "@prisma/client";
import prisma from "../../prisma/client";

const recoverySelect = {
  id: true, method: true, status: true, abandonAfter: true, confirmationStartedAt: true,
  paymentPageUrl: true,
  smartPayCheckout: { select: { reference: true, statementCredit: { select: { document: true } }, review: { select: { decision: true } } } },
  ticket: { select: {
    id: true, isPaid: true,
    TicketItem: { take: 1, orderBy: { id: "asc" }, select: { event: { select: { slug: true, title: true } } } },
  } },
} satisfies Prisma.PaymentAttemptSelect;

function presentPurchase(attempt: Prisma.PaymentAttemptGetPayload<{ select: typeof recoverySelect }>) {
  const expired = attempt.abandonAfter !== null && attempt.abandonAfter <= new Date();
  const smartPay = attempt.smartPayCheckout;
  const underReview = Boolean(smartPay?.reference || smartPay?.statementCredit || smartPay?.review?.decision === "CREDIT_CONFIRMED");
  const paymentUrl = attempt.method === "PAYPHONE" && attempt.status === "pending" &&
    !expired && !attempt.confirmationStartedAt ? attempt.paymentPageUrl : null;
  const status = attempt.status === "approved" && attempt.ticket.isPaid ? "approved"
    : smartPay?.review?.decision === "REJECTED" || attempt.status === "rejected" ? "rejected"
    : attempt.status === "canceled" ? "canceled"
    : underReview ? "review_required"
    : attempt.status === "abandoned" || (expired && !attempt.confirmationStartedAt) ? "expired"
    : paymentUrl || (smartPay && attempt.status === "pending") ? "awaiting_payment"
    : "pending";

  return {
    id: attempt.id, method: attempt.method, status, paymentUrl,
    event: attempt.ticket.TicketItem[0]?.event ?? null,
    ticketId: status === "approved" ? attempt.ticket.id : null,
  };
}

export async function getPendingPurchases(userId: string) {
  const attempts = await prisma.paymentAttempt.findMany({
    where: {
      ticket: { userId, isPaid: false },
      OR: [
        { status: "pending" },
        { status: "abandoned", smartPayCheckout: { is: { reference: { not: null } } } },
      ],
    },
    select: recoverySelect,
    orderBy: [{ createdAt: "desc" }, { id: "asc" }],
  });
  return attempts.map(presentPurchase).filter(({ status }) =>
    status === "pending" || status === "awaiting_payment" || status === "review_required");
}

export async function getPurchaseStatus(userId: string, id: string) {
  const attempt = await prisma.paymentAttempt.findFirst({
    where: { id, ticket: { userId } },
    select: recoverySelect,
  });
  return attempt ? presentPurchase(attempt) : null;
}
