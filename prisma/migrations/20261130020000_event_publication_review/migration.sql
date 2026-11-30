CREATE TYPE "EventPublicationStatus" AS ENUM ('published', 'in_review', 'changes_requested', 'awaiting_organizer');
CREATE TYPE "EventCommissionType" AS ENUM ('percent', 'fixed');

ALTER TABLE "Event"
  ADD COLUMN "publicationStatus" "EventPublicationStatus" NOT NULL DEFAULT 'published',
  ADD COLUMN "submittedCommissionValue" INTEGER,
  ADD COLUMN "platformCommissionType" "EventCommissionType",
  ADD COLUMN "platformCommissionValue" INTEGER,
  ADD COLUMN "platformCommissionTaxRate" DECIMAL(9,6),
  ADD COLUMN "reviewNote" TEXT,
  ADD COLUMN "reviewedBy" TEXT,
  ADD COLUMN "reviewedAt" TIMESTAMP(3),
  ADD COLUMN "publishedAt" TIMESTAMP(3);

ALTER TABLE "TicketSettlement"
  ADD COLUMN "platformCommissionType" "EventCommissionType",
  ADD COLUMN "platformCommissionValue" INTEGER;
