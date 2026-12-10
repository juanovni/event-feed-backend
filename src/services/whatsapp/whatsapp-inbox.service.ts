import { z } from "zod";
import prisma from "../../prisma/client";
import { isWhatsAppConfigured, sendWhatsAppCarouselTemplate, sendWhatsAppImageTemplate, sendWhatsAppText, WHATSAPP_EXPLORE_EVENTS, WHATSAPP_PURCHASE_HELP, WhatsAppSendRejected } from "../notification/whatsapp.service";
import { coordinatesSchema } from "./whatsapp-catalog-filters";
import { buildWhatsAppCatalogReply } from "./whatsapp-catalog.service";

import { verifyWhatsAppCheckoutMessage } from "./whatsapp-checkout-verification.service";
import { automaticWhatsAppConfirmationEnabled, chatConsentCommand, promptForWhatsAppPurchaseConsent, whatsappChatKey } from "./whatsapp-chat-consent.service";
import { processWhatsAppConfirmations } from "./whatsapp-purchase-confirmation.service";

const messageMetadata = z.object({
  from: z.string().regex(/^\d{5,20}$/),
  timestamp: z.string().regex(/^\d{1,12}$/),
});
const incomingMessage = z.discriminatedUnion("type", [
  messageMetadata.extend({ type: z.literal("text"), text: z.object({ body: z.string().min(1) }) }),
  messageMetadata.extend({ type: z.literal("location"), location: coordinatesSchema }),
  messageMetadata.extend({ type: z.literal("button"), button: z.object({ payload: z.enum([WHATSAPP_EXPLORE_EVENTS, WHATSAPP_PURCHASE_HELP]) }) }),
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
      const consentCommand = automaticWhatsAppConfirmationEnabled() && parsed.data.type === "text"
        ? chatConsentCommand(parsed.data.text.body) : null;
      if (consentCommand) {
        const consent = await prisma.whatsAppChatConsent.findUnique({
          where: { contactHash: whatsappChatKey(from) },
          select: { allowed: true },
        });
        const reply = consent?.allowed
          ? "Recibirás avisos de tus compras en este chat mientras la ventana de atención esté abierta."
          : consentCommand === "revoke"
            ? "Dejaremos de enviarte avisos de compras por WhatsApp."
            : "Busca un evento para recibir la invitación a activar los avisos de compra.";
        await sendWhatsAppText(from, reply);
      } else if (parsed.data.type === "button" && parsed.data.button.payload === WHATSAPP_PURCHASE_HELP) {
        const ticketsUrl = new URL("/tickets", appUrl).href;
        await sendWhatsAppText(from, `Para consultar tus entradas, inicia sesión con la cuenta que usaste para comprar: ${ticketsUrl}\nSi no ves tus entradas, revisa el correo de confirmación y verifica que estés en la cuenta correcta.`);
      } else if (!verificationMessage) {
        const input = parsed.data.type === "text" ? parsed.data.text.body
          : parsed.data.type === "location" ? parsed.data.location : "Nueva búsqueda";
        const reply = await buildWhatsAppCatalogReply(input, appUrl, message.id, from);
        const templateName = typeof reply !== "string" && reply.kind === "carousel"
          ? process.env.WHATSAPP_CAROUSEL_TEMPLATE_NAME : process.env.WHATSAPP_EVENT_TEMPLATE_NAME;
        if (typeof reply !== "string" && reply.kind === "carousel" && !templateName) {
          console.warn("Carrusel de WhatsApp omitido: WHATSAPP_CAROUSEL_TEMPLATE_NAME no está configurada.");
        }
        if (typeof reply === "string" || !templateName) {
          await sendWhatsAppText(from, typeof reply === "string" ? reply : reply.text);
        } else {
          try {
            if (reply.kind === "carousel") {
              const sent = await sendWhatsAppCarouselTemplate(from, templateName, process.env.WHATSAPP_CAROUSEL_TEMPLATE_LANGUAGE ?? "es_EC", reply.place, reply.cards);
              if (!sent) {
                console.warn("No fue posible preparar las imágenes del carrusel de WhatsApp.");
                await sendWhatsAppText(from, reply.text);
              }
            } else {
              await sendWhatsAppImageTemplate(from, templateName, process.env.WHATSAPP_EVENT_TEMPLATE_LANGUAGE ?? "es_EC", { ...reply, quickReply: WHATSAPP_EXPLORE_EVENTS });
            }
          } catch (error) {
            if (!(error instanceof WhatsAppSendRejected) || error.status !== 400) throw error;
            if (reply.kind === "carousel") {
              console.warn("Meta rechazó el carrusel de WhatsApp.", {
                status: error.status, code: error.providerCode, subcode: error.providerSubcode,
                details: error.providerDetails,
              });
            }
            await sendWhatsAppText(from, reply.text);
          }
        }
        if (automaticWhatsAppConfirmationEnabled() && (typeof reply !== "string" || reply.includes("Ver evento y comprar:"))) {
          await promptForWhatsAppPurchaseConsent(from, new Date(Number(timestamp) * 1000));
        }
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
