import { z } from "zod";
import prisma from "../../prisma/client";
import { isWhatsAppConfigured, sendWhatsAppText } from "../notification/whatsapp.service";
import { coordinatesSchema } from "./whatsapp-catalog-filters";
import { buildWhatsAppCatalogReply } from "./whatsapp-catalog.service";

import { verifyWhatsAppCheckoutMessage } from "./whatsapp-checkout-verification.service";
import { processWhatsAppConfirmations } from "./whatsapp-purchase-confirmation.service";

const messageMetadata = z.object({
  from: z.string().regex(/^\d{5,20}$/),
  timestamp: z.string().regex(/^\d{1,12}$/),
});
const incomingMessage = z.discriminatedUnion("type", [
  messageMetadata.extend({ type: z.literal("text"), text: z.object({ body: z.string().min(1) }) }),
  messageMetadata.extend({ type: z.literal("location"), location: coordinatesSchema }),
]);
const replyWindowMs = 24 * 60 * 60 * 1000;

export async function processWhatsAppInbox(appUrl: URL) {
  const messages = await prisma.whatsAppInboundMessage.findMany({
    where: { status: "pending" },
    orderBy: [{ receivedAt: "asc" }, { id: "asc" }],
    take: 10,
  });

  for (const message of messages) {
    const claimed = await prisma.whatsAppInboundMessage.updateMany({
      where: { id: message.id, status: "pending" },
      data: { status: "processing" },
    });
    if (!claimed.count) continue;

    const parsed = incomingMessage.safeParse(message.payload);
    const redactedLocation = parsed.data?.type === "location"
      ? { payload: { id: message.id, from: parsed.data.from, timestamp: parsed.data.timestamp, type: "location" } }
      : {};
    if (!parsed.success || Number(parsed.data.timestamp) * 1000 <= Date.now() - replyWindowMs) {
      await prisma.whatsAppInboundMessage.update({ where: { id: message.id }, data: { status: "skipped", ...redactedLocation } });
      continue;
    }

    try {
      const { from, timestamp } = parsed.data;
      const verificationMessage = parsed.data.type === "text"
        && await verifyWhatsAppCheckoutMessage(from, parsed.data.text.body, Number(timestamp) * 1000);
      if (!verificationMessage) {
        const input = parsed.data.type === "text" ? parsed.data.text.body : parsed.data.location;
        const reply = await buildWhatsAppCatalogReply(input, appUrl, message.id, from);
        await sendWhatsAppText(from, reply);
      }
      await prisma.whatsAppInboundMessage.update({ where: { id: message.id }, data: { status: "processed", ...redactedLocation } });
    } catch {
      // An interrupted request can already have been accepted by Meta.
      await prisma.whatsAppInboundMessage.update({ where: { id: message.id }, data: { status: "failed", ...redactedLocation } });
      console.error("No se pudo completar una respuesta de WhatsApp.");
    }
  }
}

export function startWhatsAppInbox() {
  if (process.env.ENABLE_WHATSAPP_CATALOG_REPLIES !== "true") return;

  const appUrl = URL.canParse(process.env.NEXT_PUBLIC_APP_URL ?? "") && new URL(process.env.NEXT_PUBLIC_APP_URL!);
  if (!isWhatsAppConfigured() || !appUrl || appUrl.protocol !== "https:") {
    console.error("Las respuestas de WhatsApp requieren credenciales y una URL web HTTPS.");
    return;
  }

  let nextContextCleanupAt = 0;
  const poll = async () => {
    try {
      await processWhatsAppInbox(appUrl);
      await processWhatsAppConfirmations(appUrl);
      if (Date.now() >= nextContextCleanupAt) {
        await prisma.whatsAppCatalogContext.deleteMany({ where: { expiresAt: { lte: new Date() } } });
        nextContextCleanupAt = Date.now() + 60_000;
      }
    } catch {
      console.error("No se pudo consultar la bandeja de WhatsApp.");
    } finally {
      setTimeout(poll, 3000).unref();
    }
  };
  void poll();
}
