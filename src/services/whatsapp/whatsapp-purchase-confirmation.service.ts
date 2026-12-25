import prisma from "../../prisma/client";
import {
  sendWhatsAppPurchaseTemplate,
  sendWhatsAppImageTemplate,
  WHATSAPP_PURCHASE_HELP,
  sendWhatsAppText,
  WhatsAppSendRejected,
} from "../notification/whatsapp.service";

import { automaticWhatsAppConfirmationEnabled, canSendWhatsAppPurchaseNotice } from "./whatsapp-chat-consent.service";

const dateFormat = new Intl.DateTimeFormat("es-EC", { dateStyle: "full", timeZone: "America/Guayaquil" });
const timeFormat = new Intl.DateTimeFormat("es-EC", { timeStyle: "short", timeZone: "America/Guayaquil" });

const replyWindowMs = 24 * 60 * 60 * 1000;

export async function processWhatsAppConfirmations(appUrl: URL) {
  // While sending, nextAttemptAt is the lease deadline. Never replay an ambiguous attempt.
  await prisma.whatsAppPurchaseConfirmation.updateMany({
    where: { status: "sending", nextAttemptAt: { lt: new Date() } },
    data: { status: "failed" },
  });
  const deliveries = await prisma.whatsAppPurchaseConfirmation.findMany({
    where: { status: "pending", nextAttemptAt: { lte: new Date() } },
    orderBy: [{ nextAttemptAt: "asc" }, { ticketId: "asc" }],
    take: 10,
  });
  const templateName = process.env.WHATSAPP_PURCHASE_TEMPLATE_NAME;
  const templateLanguage = process.env.WHATSAPP_PURCHASE_TEMPLATE_LANGUAGE ?? "es";
  const imageUrl = process.env.WHATSAPP_PURCHASE_TEMPLATE_IMAGE_URL;
  const useRichTemplate = templateName === "purchase_confirmed";
  const hasImage = !!imageUrl && URL.canParse(imageUrl) && new URL(imageUrl).protocol === "https:";
  const ticketsUrl = new URL("/tickets", appUrl).href;

  for (const delivery of deliveries) {
    const { ticketId, recipient, verifiedAt, attempts, usesChatConsent } = delivery;
    const claimed = await prisma.whatsAppPurchaseConfirmation.updateMany({
      where: { ticketId, status: "pending", attempts, nextAttemptAt: { lte: new Date() } },
      data: { status: "sending", nextAttemptAt: new Date(Date.now() + 5 * 60_000), attempts: { increment: 1 } },
    });
    if (!claimed.count) continue;

    const withinWindow = Date.now() - verifiedAt.getTime() < replyWindowMs;
    let providerMessageId: string | undefined;
    try {
      const paid = await prisma.ticket.findUnique({ where: { id: ticketId, isPaid: true }, select: { id: true } });
      if (!paid || verifiedAt.getTime() > Date.now() || (usesChatConsent
        ? !automaticWhatsAppConfirmationEnabled() || !await canSendWhatsAppPurchaseNotice(recipient, verifiedAt)
        : !withinWindow && (!templateName || useRichTemplate))) {
        await prisma.whatsAppPurchaseConfirmation.update({ where: { ticketId }, data: { status: "skipped" } });
        continue;
      }
      const sendText = () => sendWhatsAppText(recipient, `Tu compra fue confirmada.\nVer mis entradas: ${ticketsUrl}`);
      if (usesChatConsent) {
        providerMessageId = await sendText();
      } else if (withinWindow && useRichTemplate && hasImage) {
        const ticket = await prisma.ticket.findUnique({
          where: { id: ticketId, isPaid: true },
          select: {
            id: true, total: true, itemsInOrder: true,
            user: { select: { name: true, username: true } },
            settlement: { select: { currency: true } },
            TicketItem: { take: 1, select: { event: { select: { title: true, venue: true, city: true, location: true, eventDate: true } } } },
          },
        });
        const event = ticket?.TicketItem[0]?.event;
        if (!ticket || !event) throw new Error("Compra confirmada sin datos de evento.");
        const currency = ticket.settlement?.currency ?? process.env.PAYPHONE_CURRENCY ?? "USD";
        const parameters = [
          ticket.user.name || ticket.user.username,
          event.title,
          [event.venue, event.city].filter(Boolean).join(", ") || event.location || "Consulta el detalle del evento",
          dateFormat.format(event.eventDate),
          timeFormat.format(event.eventDate),
          String(ticket.itemsInOrder),
          `${ticket.total.toFixed(2)} ${currency}`,
          ticket.id,
        ].map(value => value.replace(/\s+/g, " ").trim().slice(0, 180));
        try {
          providerMessageId = await sendWhatsAppImageTemplate(recipient, templateName, process.env.WHATSAPP_PURCHASE_TEMPLATE_LANGUAGE ?? "es_EC", {
            imageUrl: imageUrl!, parameters, quickReply: WHATSAPP_PURCHASE_HELP,
          });
        } catch (error) {
          if (!(error instanceof WhatsAppSendRejected) || error.status !== 400) throw error;
          providerMessageId = await sendText();
        }
      } else {
        providerMessageId = withinWindow
          ? await sendText()
          : await sendWhatsAppPurchaseTemplate(recipient, templateName!, templateLanguage, ticketsUrl);
      }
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
