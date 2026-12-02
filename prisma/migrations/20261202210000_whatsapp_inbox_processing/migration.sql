CREATE TYPE "WhatsAppInboundStatus" AS ENUM ('pending', 'processing', 'processed', 'skipped', 'failed');
ALTER TABLE "WhatsAppInboundMessage"
    ADD COLUMN "status" "WhatsAppInboundStatus" NOT NULL DEFAULT 'skipped';
ALTER TABLE "WhatsAppInboundMessage" ALTER COLUMN "status" SET DEFAULT 'pending';
CREATE INDEX "WhatsAppInboundMessage_status_receivedAt_idx" ON "WhatsAppInboundMessage"("status", "receivedAt");
