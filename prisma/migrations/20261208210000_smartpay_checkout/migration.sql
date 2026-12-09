-- AlterTable
ALTER TABLE "Event" ADD COLUMN     "smartPayConnectionId" TEXT;

-- CreateTable
CREATE TABLE "SmartPayCheckout" (
    "attemptId" TEXT NOT NULL,
    "connectionId" TEXT NOT NULL,
    "bankAccount" TEXT NOT NULL,
    "beneficiaryName" TEXT NOT NULL,
    "accountType" TEXT NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "reference" TEXT,
    "reportedAt" TIMESTAMP(3),

    CONSTRAINT "SmartPayCheckout_pkey" PRIMARY KEY ("attemptId")
);

-- AddForeignKey
ALTER TABLE "Event" ADD CONSTRAINT "Event_smartPayConnectionId_fkey" FOREIGN KEY ("smartPayConnectionId") REFERENCES "SmartPayConnection"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SmartPayCheckout" ADD CONSTRAINT "SmartPayCheckout_attemptId_fkey" FOREIGN KEY ("attemptId") REFERENCES "PaymentAttempt"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SmartPayCheckout" ADD CONSTRAINT "SmartPayCheckout_connectionId_fkey" FOREIGN KEY ("connectionId") REFERENCES "SmartPayConnection"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
