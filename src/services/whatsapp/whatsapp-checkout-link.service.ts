import { createHash, randomBytes } from "node:crypto";
import type { Prisma, TicketPurchaseChannel } from "@prisma/client";
import prisma from "../../prisma/client";

const checkoutLinkLifetimeMs = 60 * 60 * 1000;

export const hashWhatsAppToken = (token: string) => createHash("sha256").update(token).digest("hex");

export const isWhatsAppCheckoutToken = (token: unknown): token is string =>
  typeof token === "string" && /^[A-Za-z0-9_-]{43}$/.test(token);

export async function issueWhatsAppCheckoutLinks(eventIds: string[], inboundMessageId: string) {
  const expiresAt = new Date(Date.now() + checkoutLinkLifetimeMs);
  const tokens = eventIds.map(() => randomBytes(32).toString("base64url"));
  await prisma.whatsAppCheckoutLink.createMany({
    data: eventIds.map((eventId, index) => ({
      eventId,
      inboundMessageId,
      expiresAt,
      tokenHash: hashWhatsAppToken(tokens[index]),
    })),
  });
  return tokens;
}

export async function resolveTicketPurchaseChannel(
  tx: Prisma.TransactionClient,
  eventId: string,
  token: unknown,
): Promise<TicketPurchaseChannel> {
  if (!isWhatsAppCheckoutToken(token)) return "WEB";

  const link = await tx.whatsAppCheckoutLink.findUnique({
    where: { tokenHash: hashWhatsAppToken(token), eventId, expiresAt: { gt: new Date() } },
    select: { tokenHash: true },
  });
  return link ? "WHATSAPP" : "WEB";
}
