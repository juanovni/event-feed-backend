CREATE TABLE "WhatsAppCatalogContext" (
    "contactHash" TEXT NOT NULL PRIMARY KEY,
    "filters" JSONB NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL
);

CREATE INDEX "WhatsAppCatalogContext_expiresAt_idx" ON "WhatsAppCatalogContext"("expiresAt");
