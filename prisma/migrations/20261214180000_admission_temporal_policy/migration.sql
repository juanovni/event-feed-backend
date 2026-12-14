ALTER TABLE "Event" ADD COLUMN "admissionTimeZone" TEXT,
ADD COLUMN "admissionExpiresAt" TIMESTAMP(3),
ADD COLUMN "admissionOpensAt" TIMESTAMP(3),
ADD COLUMN "admissionClosesAt" TIMESTAMP(3);

ALTER TABLE "EventAttendance" ADD COLUMN "admissionExpiresAt" TIMESTAMP(3);
ALTER TABLE "TicketItem" ADD COLUMN "admissionExpiresAt" TIMESTAMP(3),
ADD COLUMN "admissionSessionId" TEXT;
ALTER TABLE "EventTicketType" ADD COLUMN "admissionSessionId" TEXT;
ALTER TABLE "AdmissionScan" ADD COLUMN "receipt" JSONB;

CREATE TABLE "AdmissionSession" (
    "id" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "opensAt" TIMESTAMP(3) NOT NULL,
    "closesAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "AdmissionSession_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "AdmissionPolicyChange" (
    "id" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "details" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AdmissionPolicyChange_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "AdmissionSession_eventId_idx" ON "AdmissionSession"("eventId");
CREATE INDEX "AdmissionPolicyChange_eventId_createdAt_idx" ON "AdmissionPolicyChange"("eventId", "createdAt");
ALTER TABLE "AdmissionSession" ADD CONSTRAINT "AdmissionSession_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "Event"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AdmissionPolicyChange" ADD CONSTRAINT "AdmissionPolicyChange_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "Event"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "TicketItem" ADD CONSTRAINT "TicketItem_admissionSessionId_fkey" FOREIGN KEY ("admissionSessionId") REFERENCES "AdmissionSession"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "EventTicketType" ADD CONSTRAINT "EventTicketType_admissionSessionId_fkey" FOREIGN KEY ("admissionSessionId") REFERENCES "AdmissionSession"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
