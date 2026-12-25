-- AlterTable
ALTER TABLE "Notification" ADD COLUMN     "adminOnly" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "href" TEXT;

-- AlterTable
ALTER TABLE "WhatsAppChatConsent" ADD COLUMN     "followAllowed" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "followDecisionAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "SupportCase" ADD COLUMN     "followUpAt" TIMESTAMP(3),
ADD COLUMN     "waitingSince" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- CreateTable
CREATE TABLE "NoticeJob" (
    "key" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "dueAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "claimedAt" TIMESTAMP(3),
    "providerId" TEXT,

    CONSTRAINT "NoticeJob_pkey" PRIMARY KEY ("key")
);

-- CreateIndex
CREATE INDEX "NoticeJob_status_dueAt_idx" ON "NoticeJob"("status", "dueAt");

-- CreateIndex
CREATE INDEX "Notification_userId_isRead_createdAt_idx" ON "Notification"("userId", "isRead", "createdAt");

-- CreateIndex
CREATE INDEX "SupportCase_followUpAt_idx" ON "SupportCase"("followUpAt");

-- Start purchase notices at activation, without replaying historical transactions.
INSERT INTO "NoticeJob" ("key","kind","source","status") VALUES ('activation','activation','','done');
UPDATE "SupportCase" c SET "waitingSince" = COALESCE(
  (SELECT MAX(e."createdAt") FROM "SupportEntry" e WHERE e."caseCode" = c.code AND e.kind IN ('customer','agent')), c."createdAt")
WHERE c.status <> 'RESOLVED';
UPDATE "SupportCase" SET "followUpAt" = "waitingSince" + CASE
  WHEN status = 'WAITING' THEN interval '12 hours'
  WHEN priority = 'URGENT' THEN interval '10 minutes'
  WHEN priority = 'HIGH' THEN interval '30 minutes'
  ELSE interval '2 hours' END WHERE status <> 'RESOLVED';
