ALTER TABLE "SmartPayCheckout" ADD COLUMN "orderCode" TEXT;
CREATE UNIQUE INDEX "SmartPayCheckout_orderCode_key" ON "SmartPayCheckout"("orderCode");

CREATE TABLE "SmartPayStatementCredit" (
    "connectionId" TEXT NOT NULL REFERENCES "SmartPayConnection"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    "document" TEXT NOT NULL,
    "orderCode" TEXT NOT NULL,
    "bankDate" TEXT NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "attemptId" TEXT REFERENCES "SmartPayCheckout"("attemptId") ON DELETE RESTRICT ON UPDATE CASCADE,
    "importedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY ("connectionId", "document")
);

CREATE UNIQUE INDEX "SmartPayStatementCredit_attemptId_key" ON "SmartPayStatementCredit"("attemptId");
CREATE INDEX "SmartPayStatementCredit_connectionId_orderCode_idx" ON "SmartPayStatementCredit"("connectionId", "orderCode");
CREATE INDEX "SmartPayStatementCredit_connectionId_bankDate_amountCents_idx" ON "SmartPayStatementCredit"("connectionId", "bankDate", "amountCents");
