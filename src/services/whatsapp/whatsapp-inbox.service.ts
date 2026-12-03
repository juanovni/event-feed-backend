import { z } from "zod";
import prisma from "../../prisma/client";
import { isWhatsAppConfigured, sendWhatsAppText } from "../notification/whatsapp.service";
import { buildWhatsAppCatalogReply } from "./whatsapp-catalog.service";

import { verifyWhatsAppCheckoutMessage } from "./whatsapp-checkout-verification.service";
import { processWhatsAppConfirmations } from "./whatsapp-purchase-confirmation.service";

const incomingMessage = z.object({
  from: z.string().regex(/^\d{5,20}$/),
  timestamp: z.string().regex(/^\d{1,12}$/),
  type: z.literal("text"),
  text: z.object({ body: z.string().min(1) }),
});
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
    if (!parsed.success || Number(parsed.data.timestamp) * 1000 <= Date.now() - replyWindowMs) {
      await prisma.whatsAppInboundMessage.update({ where: { id: message.id }, data: { status: "skipped" } });
      continue;
    }

    try {
      const { from, text, timestamp } = parsed.data;
      const verificationMessage = await verifyWhatsAppCheckoutMessage(from, text.body, Number(timestamp) * 1000);
      if (!verificationMessage) {
        const reply = await buildWhatsAppCatalogReply(text.body, appUrl, message.id);
        await sendWhatsAppText(from, reply);
      }
      await prisma.whatsAppInboundMessage.update({ where: { id: message.id }, data: { status: "processed" } });
    } catch {
      // An interrupted request can already have been accepted by Meta.
      await prisma.whatsAppInboundMessage.update({ where: { id: message.id }, data: { status: "failed" } });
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

  const poll = async () => {
    try {
      await processWhatsAppInbox(appUrl);
      await processWhatsAppConfirmations(appUrl);
    } catch {
      console.error("No se pudo consultar la bandeja de WhatsApp.");
    } finally {
      setTimeout(poll, 3000).unref();
    }
  };
  void poll();
}
