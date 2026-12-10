import { Prisma } from "@prisma/client";
import prisma from "../../prisma/client";
import { completeReservedPayment } from "../payment/payment-finalization";
import { guayaquilBankDate, InvalidBankStatement, parseBancoGuayaquilStatement } from "./banco-guayaquil-statement";

async function applyStatementCredit(connectionId: string, orderCode: string, organizerId: string) {
  const key = { orderCode, connectionId, attempt: { ticket: { settlement: { organizerId, currency: "USD" } } } };
  const target = await prisma.smartPayCheckout.findFirst({ where: key, select: { attemptId: true } });
  if (!target) return { orderCode, status: "ORDER_NOT_FOUND" };

  const { attemptId } = target;
  return prisma.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${attemptId}))`;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"smartpay-email:" + connectionId}))`;
    const result = (status: string) => ({ orderCode, attemptId, status });
    const checkout = await tx.smartPayCheckout.findFirst({
      where: key,
      include: {
        review: true,
        statementCredit: true,
        attempt: { include: { ticket: { include: { TicketItem: { include: { event: true } } } } } },
      },
    });
    if (!checkout) return result("ORDER_NOT_FOUND");
    const { attempt } = checkout;
    if (attempt.ticket.isPaid) return result("ALREADY_PAID");

    const credits = await tx.smartPayStatementCredit.findMany({ where: { connectionId, orderCode }, take: 2 });
    if (credits.length !== 1) return result("MULTIPLE_CREDITS");
    const [credit] = credits;
    if (credit.attemptId && credit.attemptId !== attemptId) return result("MOVEMENT_ALREADY_USED");
    if (credit.amountCents !== checkout.amountCents) return result("AMOUNT_MISMATCH");
    const now = new Date();
    if (credit.bankDate < guayaquilBankDate(attempt.createdAt) || credit.bankDate > guayaquilBankDate(now)) {
      return result("DATE_MISMATCH");
    }
    if (checkout.review?.decision === "REJECTED" || !["pending", "abandoned"].includes(attempt.status)) {
      return result("ORDER_CLOSED");
    }

    // The statement document and the email reference can differ. Hold ambiguous
    // cross-source matches rather than let an already applied credit pay twice.
    const dayStart = new Date(credit.bankDate + "T00:00:00-05:00");
    const dayEnd = new Date(dayStart.getTime() + 86_400_000);
    const possibleReuse = await tx.smartPayMovement.findFirst({
      where: {
        connectionId,
        OR: [
          { reference: { in: [credit.document, ...(checkout.reference ? [checkout.reference] : [])] } },
          { amountCents: credit.amountCents, occurredAt: { gte: dayStart, lt: dayEnd } },
        ],
        AND: [{ OR: [{ consumedBy: { isNot: null } }, { notices: { some: { verifiedConnection: { isNot: null } } } }] }],
      },
      select: { id: true },
    });
    if (possibleReuse) return result("POSSIBLE_EMAIL_DUPLICATE");

    if (!checkout.statementCredit) {
      await tx.smartPayStatementCredit.update({
        where: { connectionId_document: { connectionId, document: credit.document } },
        data: { attemptId },
      });
    }

    const items = attempt.ticket.TicketItem;
    if (!items.length || items.some(item => item.event.publicationStatus !== "published" || item.event.eventDate <= now)) {
      return result("RECONCILED_EVENT_UNAVAILABLE");
    }
    if (attempt.status === "abandoned") {
      const ids = items.flatMap(item => item.eventTicketTypeId ? [item.eventTicketTypeId] : []);
      if (ids.length !== items.length) return result("RECONCILED_NO_STOCK");
      const stock = await tx.$queryRaw<{ id: string; quantity: number }[]>`
        SELECT "id", "quantity" FROM "EventTicketType"
        WHERE "id" IN (${Prisma.join(ids)}) ORDER BY "id" FOR UPDATE
      `;
      if (items.some(item => !stock.some(type => type.id === item.eventTicketTypeId && type.quantity >= item.quantity))) {
        return result("RECONCILED_NO_STOCK");
      }
      for (const item of items) {
        await tx.eventTicketType.update({
          where: { id: item.eventTicketTypeId! },
          data: { quantity: { decrement: item.quantity } },
        });
      }
      await tx.whatsAppPurchaseConfirmation.updateMany({
        where: { ticketId: attempt.ticketId, status: "skipped" },
        data: { status: "awaitingPayment" },
      });
    }

    const approved = await completeReservedPayment(tx, attempt, null);
    return { ...result("APPROVED"), ticketId: approved.ticketId };
  });
}

export async function importSmartPayStatement(organizerId: string, connectionId: string, content: string) {
  const { account, credits } = parseBancoGuayaquilStatement(content);
  if (credits.length > 500) throw new InvalidBankStatement("Importa un período con un máximo de 500 abonos con código.");
  const connection = await prisma.smartPayConnection.findFirst({
    where: { id: connectionId, organizerId, status: "ACTIVE" }, select: { bankAccount: true },
  });
  if (!connection) return null;
  if (connection.bankAccount !== account) throw new InvalidBankStatement("La cuenta del extracto no coincide con la cuenta vinculada.");

  if (!credits.length) return { credits: 0, results: [] };

  await prisma.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"smartpay-email:" + connectionId}))`;
    await tx.smartPayStatementCredit.createMany({
      data: credits.map(credit => ({ connectionId, ...credit })),
      skipDuplicates: true,
    });
    const stored = await tx.smartPayStatementCredit.findMany({
      where: { connectionId, document: { in: credits.map(credit => credit.document) } },
    });
    const byDocument = new Map(stored.map(credit => [credit.document, credit]));
    for (const credit of credits) {
      const previous = byDocument.get(credit.document);
      if (previous?.orderCode !== credit.orderCode || previous.bankDate !== credit.bankDate || previous.amountCents !== credit.amountCents) {
        throw new InvalidBankStatement("El extracto contradice un documento ya importado.");
      }
    }
  });

  const results: Awaited<ReturnType<typeof applyStatementCredit>>[] = [];
  for (const orderCode of new Set(credits.map(credit => credit.orderCode))) {
    results.push(await applyStatementCredit(connectionId, orderCode, organizerId));
  }
  return { credits: credits.length, results };
}

export async function retrySmartPayStatementCredit(organizerId: string, attemptId: string) {
  const credit = await prisma.smartPayStatementCredit.findFirst({
    where: { attemptId, connection: { organizerId } },
    select: { connectionId: true, orderCode: true },
  });
  return credit ? applyStatementCredit(credit.connectionId, credit.orderCode, organizerId) : null;
}
