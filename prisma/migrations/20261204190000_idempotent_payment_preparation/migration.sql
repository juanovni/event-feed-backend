ALTER TABLE "PaymentAttempt"
    ADD COLUMN "checkoutKey" TEXT,
    ADD COLUMN "preparationFingerprint" TEXT,
    ADD COLUMN "paymentPageUrl" TEXT;

CREATE UNIQUE INDEX "PaymentAttempt_checkoutKey_key" ON "PaymentAttempt"("checkoutKey");
