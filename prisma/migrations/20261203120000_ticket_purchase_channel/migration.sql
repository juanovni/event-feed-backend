CREATE TYPE "TicketPurchaseChannel" AS ENUM ('WEB', 'WHATSAPP');

ALTER TABLE "Ticket" ADD COLUMN "purchaseChannel" "TicketPurchaseChannel" NOT NULL DEFAULT 'WEB';

CREATE TABLE "WhatsAppCheckoutLink" (
    "tokenHash" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "inboundMessageId" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WhatsAppCheckoutLink_pkey" PRIMARY KEY ("tokenHash"),
    CONSTRAINT "WhatsAppCheckoutLink_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "Event"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "WhatsAppCheckoutLink_inboundMessageId_fkey" FOREIGN KEY ("inboundMessageId") REFERENCES "WhatsAppInboundMessage"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "WhatsAppCheckoutLink_expiresAt_idx" ON "WhatsAppCheckoutLink"("expiresAt");
