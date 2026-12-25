import { randomBytes } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import prisma from "../../prisma/client";
import { hashWhatsAppToken, isWhatsAppCheckoutToken } from "./whatsapp-checkout-link.service";

const phone = z.string().regex(/^\d{5,20}$/);
const origin = z.object({ from: phone });

export class WhatsAppCheckoutVerificationRequired extends Error {}

export async function createWhatsAppCheckoutVerification(userId: string, eventId: unknown, token: unknown) {
  const businessPhone = phone.safeParse(process.env.WHATSAPP_BUSINESS_PHONE);
  if (!businessPhone.success || typeof eventId !== "string" || !isWhatsAppCheckoutToken(token)) return null;
  const link = await prisma.whatsAppCheckoutLink.findUnique({
    where: { tokenHash: hashWhatsAppToken(token), eventId, expiresAt: { gt: new Date() } },
    include: { inboundMessage: { select: { payload: true } } },
  });
  const source = origin.safeParse(link?.inboundMessage.payload);
  if (!link || !source.success) return null;

  const code = randomBytes(16).toString("hex");
  await prisma.whatsAppCheckoutVerification.create({
    data: {
      codeHash: hashWhatsAppToken(code),
      linkHash: link.tokenHash,
      userId,
      recipient: source.data.from,
      expiresAt: new Date(Math.min(link.expiresAt.getTime(), Date.now() + 15 * 60_000)),
    },
  });
  const url = new URL(`https://wa.me/${businessPhone.data}`);
  url.searchParams.set("text", `Confirmar compra ${code}`);
  return { code, url: url.href };
}

export async function verifyWhatsAppCheckoutMessage(sender: string, text: string, timestamp: number) {
  const command = text.trim().match(/^Confirmar compra ([a-f0-9]{32})$/i);
  if (!command) return false;

  const receivedAt = new Date(timestamp);
  const result = await prisma.whatsAppCheckoutVerification.updateMany({
    where: {
      codeHash: hashWhatsAppToken(command[1].toLowerCase()),
      recipient: sender, verifiedAt: null, consumedAt: null, expiresAt: { gt: new Date() },
    },
    data: { verifiedAt: receivedAt },
  });
  return result.count ? "verified" : "unavailable";
}

export async function consumeWhatsAppCheckoutVerification(
  tx: Prisma.TransactionClient, userId: string, token: unknown, code: unknown,
) {
  if (code === undefined) return null;
  if (!isWhatsAppCheckoutToken(token) || typeof code !== "string" || !/^[a-f0-9]{32}$/.test(code)) {
    throw new WhatsAppCheckoutVerificationRequired();
  }
  const [verification] = await tx.whatsAppCheckoutVerification.updateManyAndReturn({
    where: {
      codeHash: hashWhatsAppToken(code), linkHash: hashWhatsAppToken(token), userId,
      verifiedAt: { not: null }, consumedAt: null, expiresAt: { gt: new Date() },
    },
    data: { consumedAt: new Date() },
    select: { recipient: true, verifiedAt: true },
  });
  if (!verification?.verifiedAt) throw new WhatsAppCheckoutVerificationRequired();
  return { recipient: verification.recipient, verifiedAt: verification.verifiedAt };
}
