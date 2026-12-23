import type { Prisma, WhatsAppInboundMessage } from "@prisma/client";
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
const claimLeaseMs = 2 * 60 * 1000;
const searchWindowMs = 60_000;
const maxSearchesPerWindow = 30;

// An unstarted claim may be retried. Once handling starts, its context or a reply
// may already have been persisted/accepted; automatic replay would be ambiguous.
export async function recoverWhatsAppInboxClaims(now = new Date()) {
  const cutoff = new Date(now.getTime() - claimLeaseMs);
  const retry = await prisma.whatsAppInboundMessage.updateMany({
    where: { status: "processing", claimedAt: { lt: cutoff }, handlingStartedAt: null },
    data: { status: "pending", claimedAt: null },
  });
  // Older deployments left no claim timestamp. Treat those records as ambiguous.
  const failed = await prisma.$executeRaw`
    UPDATE "WhatsAppInboundMessage"
    SET "status" = 'failed', "payload" = jsonb_build_object(
      'id', "id", 'from', "payload"->>'from', 'timestamp', "payload"->>'timestamp', 'type', "payload"->>'type'
    )
    WHERE "status" = 'processing' AND (
      ("claimedAt" < ${cutoff} AND "handlingStartedAt" IS NOT NULL)
      OR ("claimedAt" IS NULL AND "receivedAt" < ${cutoff})
    )`;
  return { retried: retry.count, failed };
}

async function claimMessage(message: WhatsAppInboundMessage) {
  const sender = messageMetadata.pick({ from: true }).safeParse(message.payload);
  return prisma.$transaction(async tx => {
    if (sender.success) {
      // Serialize claims per sender and do not process a follow-up before the earlier turn.
      const key = "whatsapp-inbox:" + sender.data.from;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;
      const earlier = await tx.whatsAppInboundMessage.findFirst({
        where: {
          status: { in: ["pending", "processing"] }, payload: { path: ["from"], equals: sender.data.from },
          OR: [{ receivedAt: { lt: message.receivedAt } }, { receivedAt: message.receivedAt, id: { lt: message.id } }],
        },
        select: { id: true },
      });
      if (earlier) return null;
    }
    const claimedAt = new Date();
    const claimed = await tx.whatsAppInboundMessage.updateMany({
      where: { id: message.id, status: "pending" },
      data: { status: "processing", claimedAt, handlingStartedAt: null },
    });
    return claimed.count ? claimedAt : null;
  });
}

export async function processWhatsAppInbox(appUrl: URL) {
  await recoverWhatsAppInboxClaims();
  const messages = await prisma.whatsAppInboundMessage.findMany({
    where: { status: "pending" },
    orderBy: [{ receivedAt: "asc" }, { id: "asc" }],
    take: 10,
  });

  for (const message of messages) {
    const claimedAt = await claimMessage(message);
    if (!claimedAt) continue;
    const claim = { id: message.id, status: "processing" as const, claimedAt };
    const finish = (status: "skipped" | "processed" | "failed", data: Prisma.WhatsAppInboundMessageUpdateManyMutationInput = {}) =>
      prisma.whatsAppInboundMessage.updateMany({ where: claim, data: { ...data, status } });

    const parsed = incomingMessage.safeParse(message.payload);
    const metadata = messageMetadata.safeParse(message.payload);
    // Sender and timestamp are sufficient for attribution/consent after handling.
    const redactedPayload = { payload: { id: message.id,
      ...(metadata.success ? metadata.data : {}), type: parsed.data?.type ?? "unsupported" } };
    const messageAt = parsed.success ? Number(parsed.data.timestamp) * 1000 : 0;
    if (!parsed.success || messageAt > Date.now() || messageAt <= Date.now() - replyWindowMs) {
      await finish("skipped", redactedPayload);
      continue;
    }

    try {
      const started = await prisma.whatsAppInboundMessage.updateMany({
        where: { ...claim, handlingStartedAt: null }, data: { handlingStartedAt: new Date() },
      });
      if (!started.count) continue;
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
        // The sender's previous claims are persisted and serialized across workers.
        // Consent and checkout-verification commands are handled before this quota.
        const recent = await prisma.whatsAppInboundMessage.count({
          where: { status: { in: ["processing", "processed", "failed", "skipped"] },
            claimedAt: { gte: new Date(Date.now() - searchWindowMs) },
            payload: { path: ["from"], equals: from } },
        });
        if (recent > maxSearchesPerWindow) {
          if (recent === maxSearchesPerWindow + 1) {
            await sendWhatsAppText(from, `Espera un momento antes de buscar de nuevo. Puedes explorar los eventos: ${new URL("/explorar", appUrl).href}`);
          }
          await finish("skipped", redactedPayload);
          continue;
        }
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
              });
            }
            await sendWhatsAppText(from, reply.text);
          }
        }
        if (automaticWhatsAppConfirmationEnabled() && (typeof reply !== "string" || reply.includes("Ver evento y comprar:"))) {
          await promptForWhatsAppPurchaseConsent(from, new Date(Number(timestamp) * 1000));
        }
      }
      await finish("processed", redactedPayload);
    } catch {
      // An interrupted request can already have been accepted by Meta.
      await finish("failed", redactedPayload);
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
