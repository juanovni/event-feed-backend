import type { Prisma } from "@prisma/client";
import { z } from "zod";
import prisma from "../../prisma/client";
import { hashWhatsAppToken, isWhatsAppCheckoutToken } from "./whatsapp-checkout-link.service";
import { sendWhatsAppText } from "../notification/whatsapp.service";

export const whatsappServiceWindowMs = 24 * 60 * 60 * 1000;
export const automaticWhatsAppConfirmationEnabled = () => process.env.ENABLE_WHATSAPP_AUTO_CONFIRMATION === "true";

export const whatsappChatKey = (recipient: string) => hashWhatsAppToken((process.env.WHATSAPP_PHONE_NUMBER_ID ?? "") + ":" + recipient);

const phone = z.string().regex(/^\d{5,20}$/);
const sender = z.object({ from: phone });
const receivedMessage = sender.extend({
  timestamp: z.string().regex(/^\d{1,12}$/),
  type: z.string(),
  text: z.object({ body: z.string() }).optional(),
});

export function chatConsentCommand(text: string) {
  switch (text.trim().toUpperCase()) {
    case "ACEPTO AVISOS": return "allow";
    case "CANCELAR AVISOS": return "revoke";
    default: return null;
  }
}

export function followCommand(text: string) {
  const key = text.trim().toUpperCase();
  if (key === "ACTIVAR SEGUIMIENTO") return "allow";
  if (key === "CANCELAR SEGUIMIENTO") return "revoke";
  return null;
}

export async function recordWhatsAppChatActivity(tx: Prisma.TransactionClient, payload: unknown, purchases = true) {
  const parsed = receivedMessage.safeParse(payload);
  if (!parsed.success || ["reaction", "unknown", "unsupported", "system"].includes(parsed.data.type)) return;
  const { from, timestamp, text, type } = parsed.data;
  const occurredAt = new Date(Number(timestamp) * 1000);
  const now = Date.now();
  if (occurredAt.getTime() > now) return;

  const contactHash = whatsappChatKey(from);
  await tx.$executeRaw`
    INSERT INTO "WhatsAppChatConsent" ("contactHash", "lastInboundAt")
    VALUES (${contactHash}, ${occurredAt})
    ON CONFLICT ("contactHash") DO UPDATE
    SET "lastInboundAt" = GREATEST("WhatsAppChatConsent"."lastInboundAt", EXCLUDED."lastInboundAt")
  `;

  const follow = type === "text" && text ? followCommand(text.body) : null;
  if (follow) {
    const followAllowed = follow === "allow";
    await tx.whatsAppChatConsent.updateMany({
      where: { contactHash, OR: [
        { followDecisionAt: null }, { followDecisionAt: followAllowed ? { lt: occurredAt } : { lte: occurredAt } },
      ] },
      data: { followAllowed, followDecisionAt: occurredAt },
    });
  }
  const command = type === "text" && text ? chatConsentCommand(text.body) : null;
  if (!command || (!purchases && command === "allow")) return;

  const allowed = command === "allow";
  await tx.whatsAppChatConsent.updateMany({
    where: {
      contactHash,
      ...(allowed ? { promptedAt: { lte: occurredAt } } : {}),
      OR: [{ decisionAt: null }, { decisionAt: allowed ? { lt: occurredAt } : { lte: occurredAt } }],
    },
    data: { allowed, decisionAt: occurredAt },
  });
}

export async function promptForWhatsAppPurchaseConsent(recipient: string, messageAt: Date) {
  const result = await prisma.whatsAppChatConsent.updateMany({
    where: {
      contactHash: whatsappChatKey(recipient),
      decisionAt: null,
      OR: [{ promptedAt: null }, { promptedAt: { lte: new Date(messageAt.getTime() - whatsappServiceWindowMs) } }],
    },
    data: { promptedAt: messageAt },
  });
  if (result.count) {
    await sendWhatsAppText(recipient, "Si quieres que TheNextTicket te avise por este chat cuando se confirme el pago de las compras que inicies aquí, responde ACEPTO AVISOS. Es opcional. Puedes retirar el permiso escribiendo CANCELAR AVISOS.");
  }
}

export async function resolveWhatsAppPurchaseConsent(tx: Prisma.TransactionClient, eventId: string, token: unknown) {
  if (!isWhatsAppCheckoutToken(token)) return null;
  const link = await tx.whatsAppCheckoutLink.findUnique({
    where: { tokenHash: hashWhatsAppToken(token), eventId, expiresAt: { gt: new Date() } },
    select: { inboundMessage: { select: { payload: true } } },
  });
  const source = sender.safeParse(link?.inboundMessage.payload);
  if (!source.success) return null;
  const recipient = source.data.from;
  const consent = await tx.whatsAppChatConsent.findUnique({ where: { contactHash: whatsappChatKey(recipient) } });
  if (!consent?.allowed || !consent.decisionAt) return null;
  return { recipient, verifiedAt: consent.decisionAt, usesChatConsent: true };
}

export async function canSendWhatsAppPurchaseNotice(recipient: string, consentAt: Date) {
  const consent = await prisma.whatsAppChatConsent.findUnique({ where: { contactHash: whatsappChatKey(recipient) } });
  return !!consent?.allowed && consent.decisionAt?.getTime() === consentAt.getTime()
    && consent.lastInboundAt.getTime() <= Date.now() && Date.now() - consent.lastInboundAt.getTime() < whatsappServiceWindowMs;
}
