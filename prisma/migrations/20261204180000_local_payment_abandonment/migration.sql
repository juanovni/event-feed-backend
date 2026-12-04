ALTER TABLE "PaymentAttempt"
    ADD COLUMN "abandonAfter" TIMESTAMP(3),
    ADD COLUMN "confirmationStartedAt" TIMESTAMP(3);

CREATE INDEX "PaymentAttempt_status_abandonAfter_idx" ON "PaymentAttempt"("status", "abandonAfter");
