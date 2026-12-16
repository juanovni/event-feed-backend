-- CreateEnum
CREATE TYPE "SmartPayFeePaymentStatus" AS ENUM ('PENDING', 'VERIFIED', 'REJECTED');

-- CreateTable
CREATE TABLE "SmartPayFeeCut" (
    "id" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "organizerId" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "period" TEXT NOT NULL,
    "cutoffAt" TIMESTAMP(3) NOT NULL,
    "timeZone" TEXT NOT NULL,
    "issuedAt" TIMESTAMP(3) NOT NULL,
    "dueAt" TIMESTAMP(3) NOT NULL,
    "totalCents" INTEGER NOT NULL,
    "bankDetails" JSONB,
    "invoiceKey" TEXT,

    CONSTRAINT "SmartPayFeeCut_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SmartPayFeeEntry" (
    "id" TEXT NOT NULL,
    "sourceKey" TEXT NOT NULL,
    "cutId" TEXT NOT NULL,
    "settlementId" TEXT NOT NULL,
    "commissionCents" INTEGER NOT NULL,
    "taxCents" INTEGER NOT NULL,
    "confirmedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SmartPayFeeEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SmartPayFeePayment" (
    "id" TEXT NOT NULL,
    "cutId" TEXT NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "bankReference" TEXT NOT NULL,
    "verifiedReference" TEXT,
    "proof" BYTEA NOT NULL,
    "proofType" TEXT NOT NULL,
    "proofHash" TEXT NOT NULL,
    "reportedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "status" "SmartPayFeePaymentStatus" NOT NULL DEFAULT 'PENDING',
    "decidedAt" TIMESTAMP(3),
    "decidedBy" TEXT,
    "receivedAt" TIMESTAMP(3),
    "rejectionReason" TEXT,

    CONSTRAINT "SmartPayFeePayment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SmartPayFeeCut_organizerId_issuedAt_idx" ON "SmartPayFeeCut"("organizerId", "issuedAt");

-- CreateIndex
CREATE UNIQUE INDEX "SmartPayFeeCut_eventId_organizerId_currency_period_key" ON "SmartPayFeeCut"("eventId", "organizerId", "currency", "period");

-- CreateIndex
CREATE UNIQUE INDEX "SmartPayFeeEntry_sourceKey_key" ON "SmartPayFeeEntry"("sourceKey");

-- CreateIndex
CREATE INDEX "SmartPayFeeEntry_cutId_idx" ON "SmartPayFeeEntry"("cutId");

-- CreateIndex
CREATE INDEX "SmartPayFeeEntry_settlementId_idx" ON "SmartPayFeeEntry"("settlementId");

-- CreateIndex
CREATE UNIQUE INDEX "SmartPayFeePayment_verifiedReference_key" ON "SmartPayFeePayment"("verifiedReference");

-- CreateIndex
CREATE INDEX "SmartPayFeePayment_cutId_reportedAt_idx" ON "SmartPayFeePayment"("cutId", "reportedAt");

-- AddForeignKey
ALTER TABLE "SmartPayFeeCut" ADD CONSTRAINT "SmartPayFeeCut_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "Event"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SmartPayFeeEntry" ADD CONSTRAINT "SmartPayFeeEntry_cutId_fkey" FOREIGN KEY ("cutId") REFERENCES "SmartPayFeeCut"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SmartPayFeeEntry" ADD CONSTRAINT "SmartPayFeeEntry_settlementId_fkey" FOREIGN KEY ("settlementId") REFERENCES "TicketSettlement"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SmartPayFeePayment" ADD CONSTRAINT "SmartPayFeePayment_cutId_fkey" FOREIGN KEY ("cutId") REFERENCES "SmartPayFeeCut"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
