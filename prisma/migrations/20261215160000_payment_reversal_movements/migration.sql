-- CreateEnum
CREATE TYPE "PaymentReversalKind" AS ENUM ('REFUND', 'CHARGEBACK');

-- CreateEnum
CREATE TYPE "PaymentReversalStage" AS ENUM ('OPENED', 'EXECUTING', 'CONFIRMED', 'FAILED', 'RECOVERED');

-- CreateEnum
CREATE TYPE "PaymentReversalResponsibility" AS ENUM ('ORGANIZER', 'PLATFORM');

-- AlterTable
ALTER TABLE "AdmissionPass" ADD COLUMN     "refundedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "PaymentReversalMovement" (
    "id" TEXT NOT NULL,
    "attemptId" TEXT NOT NULL,
    "operationReference" TEXT NOT NULL,
    "evidenceReference" TEXT NOT NULL,
    "inputHash" TEXT NOT NULL,
    "kind" "PaymentReversalKind" NOT NULL,
    "stage" "PaymentReversalStage" NOT NULL,
    "responsibility" "PaymentReversalResponsibility" NOT NULL,
    "principalCents" INTEGER NOT NULL,
    "commissionCents" INTEGER NOT NULL,
    "taxCents" INTEGER NOT NULL,
    "providerFeeCents" INTEGER NOT NULL,
    "organizerDeltaCents" INTEGER NOT NULL,
    "organizerExposureCents" INTEGER NOT NULL,
    "settlementPaymentId" TEXT,
    "actorId" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "affectedPassIds" TEXT[],
    "usedPassIds" TEXT[],
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PaymentReversalMovement_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PaymentReversalMovement_attemptId_operationReference_create_idx" ON "PaymentReversalMovement"("attemptId", "operationReference", "createdAt");

-- CreateIndex
CREATE INDEX "PaymentReversalMovement_settlementPaymentId_idx" ON "PaymentReversalMovement"("settlementPaymentId");

-- CreateIndex
CREATE UNIQUE INDEX "PaymentReversalMovement_attemptId_evidenceReference_key" ON "PaymentReversalMovement"("attemptId", "evidenceReference");

-- AddForeignKey
ALTER TABLE "PaymentReversalMovement" ADD CONSTRAINT "PaymentReversalMovement_attemptId_fkey" FOREIGN KEY ("attemptId") REFERENCES "PaymentAttempt"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
