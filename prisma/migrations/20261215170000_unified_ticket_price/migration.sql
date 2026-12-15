-- AlterTable
ALTER TABLE "Event" ADD COLUMN     "unifiedPricing" JSONB;

-- AlterTable
ALTER TABLE "EventTicketType" ADD COLUMN     "publicPriceCents" INTEGER;

-- AlterTable
ALTER TABLE "TicketSettlement" ADD COLUMN     "organizerMinimumCents" INTEGER,
ADD COLUMN     "pricingVersion" TEXT;
