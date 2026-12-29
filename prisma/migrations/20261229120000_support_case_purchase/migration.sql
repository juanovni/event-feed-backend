ALTER TABLE "SupportCase" ADD COLUMN "purchaseId" TEXT;
CREATE INDEX "SupportCase_purchaseId_idx" ON "SupportCase"("purchaseId");
ALTER TABLE "SupportCase" ADD CONSTRAINT "SupportCase_purchaseId_fkey" FOREIGN KEY ("purchaseId") REFERENCES "Ticket"("id") ON DELETE SET NULL ON UPDATE CASCADE;
