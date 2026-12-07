CREATE TYPE "WhatsAppConfirmationStatus" AS ENUM ('awaitingPayment', 'pending', 'sending', 'sent', 'failed', 'skipped');

CREATE TABLE "WhatsAppCheckoutVerification" (
    "codeHash" TEXT NOT NULL PRIMARY KEY,
    "linkHash" TEXT NOT NULL REFERENCES "WhatsAppCheckoutLink"("tokenHash") ON DELETE CASCADE ON UPDATE CASCADE,
    "userId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "recipient" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "verifiedAt" TIMESTAMP(3),
    "consumedAt" TIMESTAMP(3)
);

CREATE TABLE "WhatsAppPurchaseConfirmation" (
    "ticketId" TEXT NOT NULL PRIMARY KEY REFERENCES "Ticket"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "recipient" TEXT NOT NULL,
    "verifiedAt" TIMESTAMP(3) NOT NULL,
    "status" "WhatsAppConfirmationStatus" NOT NULL DEFAULT 'pending',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "providerMessageId" TEXT
);

CREATE INDEX "WhatsAppPurchaseConfirmation_status_nextAttemptAt_idx"
    ON "WhatsAppPurchaseConfirmation"("status", "nextAttemptAt");
