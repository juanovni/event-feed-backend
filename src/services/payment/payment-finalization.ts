import type { Prisma } from "@prisma/client";
import { snapshotPurchaseAdmission } from "../admission/admission-policy.service";

import { lockSmartPayFeeScope } from "../settlement/smartpay-fee-collection.service";

type ReservedAttempt = {
  id: string;
  ticketId: string;
  ticket: { userId: string; TicketItem: { eventId: string }[] };
};

// El llamador valida el pago y mantiene bloqueado el intento durante la transacción.
export async function completeReservedPayment(
  tx: Prisma.TransactionClient, attempt: ReservedAttempt, transactionId: string | null,
) {
  const paymentId = attempt.id;
  const userId = attempt.ticket.userId;
  if (transactionId === null) {
    const sale = await tx.ticketSettlement.findFirst({
      where: { ticketId: attempt.ticketId, pricingVersion: { not: null }, ticket: { payment: { method: "SMARTPAY" } } },
      select: { eventId: true, currency: true },
    });
    if (sale) await lockSmartPayFeeScope(tx, sale.eventId, sale.currency);
  }
  const expiryByEvent = await snapshotPurchaseAdmission(tx, attempt.ticketId);
  await tx.paymentAttempt.update({ where: { id: paymentId }, data: { status: "approved", providerId: transactionId } });
  await tx.ticket.update({ where: { id: attempt.ticketId }, data: { isPaid: true, paidAt: new Date(), transactionId } });
  await tx.whatsAppPurchaseConfirmation.updateMany({
    where: { ticketId: attempt.ticketId, status: "awaitingPayment" },
    data: { status: "pending", nextAttemptAt: new Date() },
  });
  for (const eventId of new Set(attempt.ticket.TicketItem.map(item => item.eventId))) {
    const created = await tx.eventAttendance.createMany({ data: [{ eventId, userId, admissionExpiresAt: expiryByEvent.get(eventId) }], skipDuplicates: true });
    if (created.count) await tx.event.update({ where: { id: eventId }, data: { attendees: { increment: 1 } } });
  }
  return { status: "approved", ticketId: attempt.ticketId } as const;
}
