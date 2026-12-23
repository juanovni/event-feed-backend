-- Distinguish claims interrupted before handling from potentially delivered replies.
ALTER TABLE "WhatsAppInboundMessage" ADD COLUMN "claimedAt" TIMESTAMP(3),
ADD COLUMN "handlingStartedAt" TIMESTAMP(3);

CREATE INDEX "WhatsAppInboundMessage_status_claimedAt_idx" ON "WhatsAppInboundMessage"("status", "claimedAt");
