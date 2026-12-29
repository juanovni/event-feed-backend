import type { Prisma } from "@prisma/client";
import { generateTicketNumber } from "../ticket/ticket-number";

export const supportPurchaseSelect = {
  id: true, userId: true, createdAt: true, total: true, itemsInOrder: true, isPaid: true,
  payment: { select: { status: true } },
  settlement: { select: { currency: true } },
  TicketItem: { orderBy: { id: "asc" }, select: {
    quantity: true, event: { select: { id: true, title: true, currency: true } },
  } },
} satisfies Prisma.TicketSelect;

type SupportPurchase = Prisma.TicketGetPayload<{ select: typeof supportPurchaseSelect }>;

export function presentSupportPurchase(purchase: SupportPurchase) {
  const events = Array.from(new Map(purchase.TicketItem.map(item => [item.event.id, item.event])).values());
  const event = events[0] ?? null;
  const currency = purchase.settlement?.currency ?? event?.currency ?? "USD";
  return {
    id: purchase.id,
    ticketNumber: generateTicketNumber(purchase.id, event?.title, purchase.createdAt),
    event,
    events,
    itemsInOrder: purchase.itemsInOrder,
    total: purchase.total,
    currency: currency === "USA" ? "USD" : currency,
    paymentStatus: purchase.payment?.status ?? (purchase.isPaid ? "approved" : "pending"),
    isPaid: purchase.isPaid,
    createdAt: purchase.createdAt,
  };
}
