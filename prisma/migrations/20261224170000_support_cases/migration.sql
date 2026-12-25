-- CreateEnum
CREATE TYPE "SupportStatus" AS ENUM ('OPEN', 'IN_PROGRESS', 'WAITING', 'RESOLVED');

-- CreateEnum
CREATE TYPE "SupportPriority" AS ENUM ('NORMAL', 'HIGH', 'URGENT');

-- CreateTable
CREATE TABLE "SupportCase" (
    "code" TEXT NOT NULL,
    "ownerId" TEXT,
    "chatKey" TEXT,
    "recipient" TEXT,
    "lastInboundAt" TIMESTAMP(3),
    "assigneeId" TEXT,
    "category" TEXT NOT NULL,
    "priority" "SupportPriority" NOT NULL,
    "status" "SupportStatus" NOT NULL DEFAULT 'OPEN',
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SupportCase_pkey" PRIMARY KEY ("code")
);

-- CreateTable
CREATE TABLE "SupportEntry" (
    "id" SERIAL NOT NULL,
    "caseCode" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "actorId" TEXT,
    "delivery" TEXT,
    "inboundId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SupportEntry_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SupportCase_ownerId_updatedAt_idx" ON "SupportCase"("ownerId", "updatedAt");

-- CreateIndex
CREATE INDEX "SupportCase_chatKey_updatedAt_idx" ON "SupportCase"("chatKey", "updatedAt");

-- CreateIndex
CREATE INDEX "SupportCase_status_priority_updatedAt_idx" ON "SupportCase"("status", "priority", "updatedAt");

-- CreateIndex
CREATE UNIQUE INDEX "SupportEntry_inboundId_key" ON "SupportEntry"("inboundId");

-- CreateIndex
CREATE INDEX "SupportEntry_caseCode_id_idx" ON "SupportEntry"("caseCode", "id");

-- AddForeignKey
ALTER TABLE "SupportCase" ADD CONSTRAINT "SupportCase_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupportCase" ADD CONSTRAINT "SupportCase_assigneeId_fkey" FOREIGN KEY ("assigneeId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupportEntry" ADD CONSTRAINT "SupportEntry_caseCode_fkey" FOREIGN KEY ("caseCode") REFERENCES "SupportCase"("code") ON DELETE CASCADE ON UPDATE CASCADE;

-- A chat can only have one active thread. Web cases are scoped to the signed-in account.
CREATE UNIQUE INDEX "SupportCase_active_chat" ON "SupportCase"("chatKey")
WHERE "chatKey" IS NOT NULL AND "status" <> 'RESOLVED';

ALTER TABLE "SupportCase" ADD CONSTRAINT "SupportCase_channel_check" CHECK (
  ("ownerId" IS NOT NULL AND "chatKey" IS NULL AND "recipient" IS NULL AND "lastInboundAt" IS NULL)
  OR ("ownerId" IS NULL AND "chatKey" IS NOT NULL AND "recipient" IS NOT NULL AND "lastInboundAt" IS NOT NULL)
);
