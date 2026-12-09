-- CreateEnum
CREATE TYPE "SmartPayReviewDecision" AS ENUM ('CREDIT_CONFIRMED', 'REJECTED');

-- CreateTable
CREATE TABLE "SmartPayReview" (
    "attemptId" TEXT NOT NULL,
    "reviewerId" TEXT NOT NULL,
    "decision" "SmartPayReviewDecision" NOT NULL,
    "movementId" TEXT,
    "evidence" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SmartPayReview_pkey" PRIMARY KEY ("attemptId")
);

-- AddForeignKey
ALTER TABLE "SmartPayReview" ADD CONSTRAINT "SmartPayReview_attemptId_fkey" FOREIGN KEY ("attemptId") REFERENCES "SmartPayCheckout"("attemptId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SmartPayReview" ADD CONSTRAINT "SmartPayReview_reviewerId_fkey" FOREIGN KEY ("reviewerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SmartPayReview" ADD CONSTRAINT "SmartPayReview_movementId_fkey" FOREIGN KEY ("movementId") REFERENCES "SmartPayMovement"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
