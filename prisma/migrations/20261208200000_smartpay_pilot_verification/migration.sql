-- CreateEnum
CREATE TYPE "SmartPayEmailOrigin" AS ENUM ('UNVERIFIED', 'BANCO_GUAYAQUIL');

-- AlterTable
ALTER TABLE "SmartPayConnection" ADD COLUMN     "verificationNoticeId" TEXT;

-- AlterTable
ALTER TABLE "SmartPayNotice" ADD COLUMN     "origin" "SmartPayEmailOrigin" NOT NULL DEFAULT 'UNVERIFIED';

-- CreateIndex
CREATE UNIQUE INDEX "SmartPayConnection_verificationNoticeId_key" ON "SmartPayConnection"("verificationNoticeId");

-- AddForeignKey
ALTER TABLE "SmartPayConnection" ADD CONSTRAINT "SmartPayConnection_verificationNoticeId_fkey" FOREIGN KEY ("verificationNoticeId") REFERENCES "SmartPayNotice"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
