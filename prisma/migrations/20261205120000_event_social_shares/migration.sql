CREATE TABLE "EventSocialShare" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "eventId" TEXT NOT NULL REFERENCES "Event"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "ownerId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX "EventSocialShare_ownerId_eventId_key" ON "EventSocialShare"("ownerId", "eventId");
CREATE INDEX "EventSocialShare_eventId_idx" ON "EventSocialShare"("eventId");

CREATE TABLE "EventSocialShareVisit" (
    "shareId" TEXT NOT NULL REFERENCES "EventSocialShare"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "visitorId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EventSocialShareVisit_pkey" PRIMARY KEY ("shareId", "visitorId")
);

ALTER TABLE "Ticket" ADD COLUMN "eventSocialShareId" TEXT REFERENCES "EventSocialShare"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "Ticket_eventSocialShareId_isPaid_idx" ON "Ticket"("eventSocialShareId", "isPaid");
