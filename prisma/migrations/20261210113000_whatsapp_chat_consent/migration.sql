CREATE TABLE "WhatsAppChatConsent" (
  "contactHash" TEXT NOT NULL,
  "lastInboundAt" TIMESTAMP(3) NOT NULL,
  "promptedAt" TIMESTAMP(3),
  "decisionAt" TIMESTAMP(3),
  "allowed" BOOLEAN NOT NULL DEFAULT false,
  CONSTRAINT "WhatsAppChatConsent_pkey" PRIMARY KEY ("contactHash")
);

ALTER TABLE "WhatsAppPurchaseConfirmation" ADD COLUMN "usesChatConsent" BOOLEAN NOT NULL DEFAULT false;
