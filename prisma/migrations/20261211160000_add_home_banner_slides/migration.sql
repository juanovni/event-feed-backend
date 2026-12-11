-- CreateTable
CREATE TABLE "HomeBannerSlide" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "subtitle" TEXT NOT NULL,
    "buttonLabel" TEXT NOT NULL,
    "spanText" TEXT NOT NULL,
    "mobileImageUrl" TEXT NOT NULL,
    "tabletImageUrl" TEXT NOT NULL,
    "desktopImageUrl" TEXT NOT NULL,
    "eventUrl" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "HomeBannerSlide_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "HomeBannerSlide_isActive_createdAt_idx" ON "HomeBannerSlide"("isActive", "createdAt");
