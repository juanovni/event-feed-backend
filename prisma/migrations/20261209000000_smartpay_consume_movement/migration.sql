-- AlterTable
ALTER TABLE "SmartPayCheckout" ADD COLUMN     "consumedMovementId" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "SmartPayCheckout_consumedMovementId_key" ON "SmartPayCheckout"("consumedMovementId");

-- AddForeignKey
ALTER TABLE "SmartPayCheckout" ADD CONSTRAINT "SmartPayCheckout_consumedMovementId_fkey" FOREIGN KEY ("consumedMovementId") REFERENCES "SmartPayMovement"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
