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

type AssistantPurchaseFilter = {
  method?: "PAYPHONE" | "SMARTPAY";
  pending?: boolean;
  resourceId?: string;
  eventSlug?: string;
};

export async function getAssistantPurchases(userId: string, filter: AssistantPurchaseFilter) {
  const now = new Date();
  const underReview: Prisma.PaymentAttemptWhereInput = {
    smartPayCheckout: { is: { OR: [
      { reference: { not: null } },
      { statementCredit: { isNot: null } },
      { review: { is: { decision: "CREDIT_CONFIRMED" } } },
    ] } },
  };
  const paymentFilter: Prisma.PaymentAttemptWhereInput = {
    ...(filter.method ? { method: filter.method } : {}),
    ...(filter.pending ? {
      // Filter expired and rejected rows before applying the recent-results limit.
      OR: [
        { status: "pending", OR: [
          { abandonAfter: null }, { abandonAfter: { gt: now } },
          { confirmationStartedAt: { not: null } }, underReview,
        ] },
        { status: "abandoned", smartPayCheckout: { is: { reference: { not: null } } } },
      ],
      NOT: { smartPayCheckout: { is: { review: { is: { decision: "REJECTED" } } } } },
    } : {}),
  };
  const rows = await prisma.ticket.findMany({
    where: {
      userId,
      ...(filter.pending ? { isPaid: false } : {}),
      ...(filter.resourceId ? { OR: [{ id: filter.resourceId }, { payment: { is: { id: filter.resourceId } } }] } : {}),
      ...(filter.eventSlug ? { TicketItem: { some: { event: { slug: filter.eventSlug } } } } : {}),
      ...(filter.method || filter.pending ? { payment: { is: paymentFilter } } : {}),
    },
    select: {
      id: true, createdAt: true, total: true, isPaid: true,
      payment: { select: recoverySelect },
      TicketItem: { orderBy: { id: "asc" }, take: 1, select: { event: { select: { title: true, slug: true, currency: true } } } },
    },
    orderBy: [{ createdAt: "desc" }, { id: "asc" }],
    take: 6,
  });
  const purchases = rows.flatMap(row => {
    const recovery = row.payment ? presentPurchase(row.payment) : null;
    const status = recovery?.status ?? (row.isPaid ? "approved" : "pending");
    if (filter.pending && !["pending", "awaiting_payment", "review_required"].includes(status)) return [];
    const event = row.TicketItem[0]?.event;
    return [{
      kind: "purchase" as const,
      title: event?.title ?? "Compra",
      date: row.createdAt.toISOString(),
      amountCents: Math.round(row.total * 100),
      currency: event?.currency === "USA" ? "USD" : event?.currency ?? "USD",
      method: recovery?.method ?? null,
      status,
      action: row.isPaid && status === "approved" ? { kind: "ticket" as const, accessId: row.id, label: "Ver entrada" }
        : recovery ? { kind: "purchase" as const, attemptId: recovery.id, method: recovery.method,
          slug: recovery.event?.slug, label: "Ver estado de compra" }
        : { kind: "tickets" as const, label: "Mis entradas" },
    }];
  });
  return { items: purchases.slice(0, 5), more: rows.length > 5 };
}
