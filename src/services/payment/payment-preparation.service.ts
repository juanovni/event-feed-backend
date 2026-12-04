import { createHash } from "node:crypto";
import type { Prisma } from "@prisma/client";
import prisma from "../../prisma/client";

const preparationSelect = {
  id: true, ticketId: true, status: true, preparationFingerprint: true, paymentPageUrl: true,
} satisfies Prisma.PaymentAttemptSelect;
type Preparation = Prisma.PaymentAttemptGetPayload<{ select: typeof preparationSelect }>;

export class PaymentPreparationConflict extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
  }
}

export const preparationDigest = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");

export async function findExistingPreparation(
  tx: Prisma.TransactionClient, userId: string, eventId: string, checkoutKey: string | undefined, fingerprint: string,
) {
  // Serialize reservation decisions across keys from the same authenticated buyer.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`checkout:${userId}`}, 0))`;
  const previous = checkoutKey ? await tx.paymentAttempt.findUnique({
    where: { checkoutKey, ticket: { userId } }, select: preparationSelect,
  }) : null;
  if (previous) {
    if (previous.preparationFingerprint !== fingerprint) {
      throw new PaymentPreparationConflict("CHECKOUT_KEY_CONFLICT", "La clave de compra ya se usó con otros datos.");
    }
    return previous;
  }

  const active = await tx.paymentAttempt.findFirst({
    where: {
      status: "pending",
      preparationFingerprint: { not: null },
      ticket: { userId, TicketItem: { some: { eventId } } },
    },
    select: preparationSelect,
    orderBy: [{ createdAt: "desc" }, { id: "asc" }],
  });
  if (active && (checkoutKey || active.preparationFingerprint !== fingerprint)) {
    throw new PaymentPreparationConflict("CHECKOUT_ALREADY_PENDING", "Ya tienes un pago en curso para este evento.");
  }
  return active;
}

function preparationResult(attempt: Preparation) {
  if (attempt.status === "approved") return { status: "approved" as const, ticketId: attempt.ticketId };
  if (attempt.status !== "pending") {
    throw new PaymentPreparationConflict("CHECKOUT_CLOSED", "El intento terminó. Vuelve a iniciar la compra.");
  }
  if (attempt.paymentPageUrl) return { paymentUrl: attempt.paymentPageUrl, attemptId: attempt.id };
}

export async function reusePreparation(attempt: Preparation) {
  let current = attempt;
  for (let retry = 0; retry < 8; retry++) {
    const result = preparationResult(current);
    if (result) return result;
    await new Promise(resolve => setTimeout(resolve, 250));
    current = await prisma.paymentAttempt.findUniqueOrThrow({
      where: { id: current.id }, select: preparationSelect,
    });
  }
  const result = preparationResult(current);
  if (result) return result;
  throw new PaymentPreparationConflict(
    "CHECKOUT_PREPARING",
    "La solicitud anterior sigue en verificación. Reintenta con este mismo checkout.",
  );
}
