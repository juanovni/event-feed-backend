-- CreateEnum
CREATE TYPE "PaymentMethod" AS ENUM ('PAYPHONE', 'SMARTPAY');

-- CreateEnum
CREATE TYPE "SmartPayConnectionStatus" AS ENUM ('PENDING', 'ACTIVE', 'DISABLED');

-- CreateEnum
CREATE TYPE "SmartPayNoticeStatus" AS ENUM ('UNPARSED', 'REVIEW_REQUIRED');

-- AlterTable
ALTER TABLE "PaymentAttempt" ADD COLUMN     "method" "PaymentMethod" NOT NULL DEFAULT 'PAYPHONE';

-- CreateTable
CREATE TABLE "SmartPayConnection" (
    "id" TEXT NOT NULL,
    "organizerId" TEXT NOT NULL,
    "bankAccount" TEXT NOT NULL,
    "beneficiaryName" TEXT NOT NULL,
    "accountType" TEXT NOT NULL,
    "emailAlias" TEXT NOT NULL,
    "status" "SmartPayConnectionStatus" NOT NULL DEFAULT 'PENDING',
    "verifiedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SmartPayConnection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SmartPayNotice" (
    "id" TEXT NOT NULL,
    "connectionId" TEXT NOT NULL,
    "deliveryKey" TEXT NOT NULL,
    "status" "SmartPayNoticeStatus" NOT NULL,
    "parsedFields" JSONB,
    "movementId" TEXT,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SmartPayNotice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SmartPayMovement" (
    "id" TEXT NOT NULL,
    "connectionId" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "currency" TEXT NOT NULL,
    "beneficiaryMasked" TEXT NOT NULL,
    "occurredAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SmartPayMovement_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SmartPayConnection_bankAccount_key" ON "SmartPayConnection"("bankAccount");

-- CreateIndex
CREATE UNIQUE INDEX "SmartPayConnection_emailAlias_key" ON "SmartPayConnection"("emailAlias");

-- CreateIndex
CREATE INDEX "SmartPayConnection_organizerId_idx" ON "SmartPayConnection"("organizerId");

-- CreateIndex
CREATE UNIQUE INDEX "SmartPayNotice_connectionId_deliveryKey_key" ON "SmartPayNotice"("connectionId", "deliveryKey");

-- CreateIndex
CREATE UNIQUE INDEX "SmartPayMovement_connectionId_reference_key" ON "SmartPayMovement"("connectionId", "reference");

-- AddForeignKey
ALTER TABLE "SmartPayConnection" ADD CONSTRAINT "SmartPayConnection_organizerId_fkey" FOREIGN KEY ("organizerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SmartPayNotice" ADD CONSTRAINT "SmartPayNotice_connectionId_fkey" FOREIGN KEY ("connectionId") REFERENCES "SmartPayConnection"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SmartPayNotice" ADD CONSTRAINT "SmartPayNotice_movementId_fkey" FOREIGN KEY ("movementId") REFERENCES "SmartPayMovement"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SmartPayMovement" ADD CONSTRAINT "SmartPayMovement_connectionId_fkey" FOREIGN KEY ("connectionId") REFERENCES "SmartPayConnection"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
