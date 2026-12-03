import prisma from "../../prisma/client";
import {
  sendWhatsAppPurchaseTemplate,
  sendWhatsAppText,
  WhatsAppSendRejected,
} from "../notification/whatsapp.service";

const replyWindowMs = 24 * 60 * 60 * 1000;

export async function processWhatsAppConfirmations(appUrl: URL) {
  const deliveries = await prisma.whatsAppPurchaseConfirmation.findMany({
    where: { status: "pending", nextAttemptAt: { lte: new Date() } },
    orderBy: [{ nextAttemptAt: "asc" }, { ticketId: "asc" }],
    take: 10,
  });
  const templateName = process.env.WHATSAPP_PURCHASE_TEMPLATE_NAME;
  const templateLanguage = process.env.WHATSAPP_PURCHASE_TEMPLATE_LANGUAGE ?? "es";
  const ticketsUrl = new URL("/tickets", appUrl).href;

  for (const delivery of deliveries) {
    const { ticketId, recipient, verifiedAt, attempts } = delivery;
    const claimed = await prisma.whatsAppPurchaseConfirmation.updateMany({
      where: { ticketId, status: "pending", nextAttemptAt: { lte: new Date() } },
      data: { status: "sending", attempts: { increment: 1 } },
    });
    if (!claimed.count) continue;

    const withinWindow = Date.now() - verifiedAt.getTime() < replyWindowMs;
    if (!withinWindow && !templateName) {
      await prisma.whatsAppPurchaseConfirmation.update({ where: { ticketId }, data: { status: "skipped" } });
      continue;
    }
    let providerMessageId: string | undefined;
    try {
      providerMessageId = withinWindow
        ? await sendWhatsAppText(recipient, `Tu compra fue confirmada.\nVer mis entradas: ${ticketsUrl}`)
        : await sendWhatsAppPurchaseTemplate(recipient, templateName!, templateLanguage, ticketsUrl);
    } catch (error) {
      // Retry explicit rate-limit responses. Timeouts and server errors can be ambiguous.
      const retry = error instanceof WhatsAppSendRejected && error.status === 429 && attempts < 2;
      await prisma.whatsAppPurchaseConfirmation.update({
        where: { ticketId },
        data: retry
          ? { status: "pending", nextAttemptAt: new Date(Date.now() + (attempts + 1) * 60_000) }
          : { status: "failed" },
      });
      continue;
    }
    await prisma.whatsAppPurchaseConfirmation.update({
      where: { ticketId }, data: { status: "sent", providerMessageId },
    });
  }
}
