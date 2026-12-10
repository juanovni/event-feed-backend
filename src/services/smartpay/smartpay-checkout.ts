import { Prisma } from "@prisma/client";
import prisma from "../../prisma/client";

const include = {
  attempt: { select: {
    status: true, abandonAfter: true, ticketId: true,
    ticket: { select: {
      itemsInOrder: true,
      whatsappConfirmation: { select: { status: true } },
    } },
  } },
  review: { select: { decision: true } },
  statementCredit: { select: { document: true } },
  connection: { select: { beneficiaryEmail: true } },
} satisfies Prisma.SmartPayCheckoutInclude;
type Checkout = Prisma.SmartPayCheckoutGetPayload<{ include: typeof include }>;

function presentCheckout(checkout: Checkout) {
  const { attempt } = checkout;
  let status: "awaiting_transfer" | "review_required" | "expired" | "approved" | "canceled" | "rejected";
  if (attempt.status === "approved") status = "approved";
  else if (checkout.review?.decision === "REJECTED") status = "rejected";
  else if (attempt.status === "canceled") status = "canceled";
  else if (attempt.status !== "pending" || !attempt.abandonAfter || attempt.abandonAfter <= new Date()) status = "expired";
  else status = checkout.reference ? "review_required" : "awaiting_transfer";

  return {
    method: "SMARTPAY" as const, status, attemptId: checkout.attemptId, ticketId: attempt.ticketId,
    amountCents: checkout.amountCents, currency: "USD", expiresAt: attempt.abandonAfter,
    entryCount: attempt.ticket.itemsInOrder,
    creditConfirmed: Boolean(checkout.statementCredit || checkout.review?.decision === "CREDIT_CONFIRMED"),
    whatsappNoticeSent: attempt.ticket.whatsappConfirmation?.status === "sent",
    bank: "Banco Guayaquil", bankAccount: checkout.bankAccount, beneficiaryName: checkout.beneficiaryName,
    beneficiaryEmail: checkout.connection.beneficiaryEmail,
    accountType: checkout.accountType, reference: checkout.reference, orderCode: checkout.orderCode,
  };
}

export async function getSmartPayCheckout(userId: string, scope: { attemptId: string } | { eventId: string }) {
  const checkout = await prisma.smartPayCheckout.findFirst({
    where: "attemptId" in scope
      ? { attemptId: scope.attemptId, attempt: { ticket: { userId } } }
      : { attempt: { ticket: { userId, TicketItem: { some: { eventId: scope.eventId } } } } },
    include,
    orderBy: [{ attempt: { createdAt: "desc" } }, { attemptId: "asc" }],
  });
  if (!checkout || ("eventId" in scope && ["canceled", "approved"].includes(checkout.attempt.status))) return null;
  return presentCheckout(checkout);
}

export async function reportSmartPayReference(userId: string, attemptId: string, reference: string) {
  return prisma.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${attemptId}))`;
    const checkout = await tx.smartPayCheckout.findUnique({
      where: { attemptId, attempt: { ticket: { userId } } }, include,
    });
    if (!checkout) return null;
    if (checkout.reference === reference) return presentCheckout(checkout);

    if (checkout.reference || !["pending", "abandoned"].includes(checkout.attempt.status)) return "conflict" as const;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"smartpay-email:" + checkout.connectionId}))`;
    const updated = await tx.smartPayCheckout.update({
      where: { attemptId },
      data: { reference, reportedAt: new Date() },
      include,
    });
    return presentCheckout(updated);
  });
}
