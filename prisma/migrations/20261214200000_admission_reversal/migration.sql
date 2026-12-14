ALTER TABLE "AdmissionPass" ADD COLUMN "activeScanId" TEXT;
ALTER TABLE "AdmissionScan" ADD COLUMN "originalScanId" TEXT, ADD COLUMN "reason" TEXT;
CREATE UNIQUE INDEX "AdmissionScan_originalScanId_key" ON "AdmissionScan"("originalScanId");
CREATE INDEX "AdmissionScan_passId_result_createdAt_idx" ON "AdmissionScan"("passId", "result", "createdAt");
ALTER TABLE "AdmissionScan" ADD CONSTRAINT "AdmissionScan_originalScanId_fkey"
  FOREIGN KEY ("originalScanId") REFERENCES "AdmissionScan"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Before reversals, a redeemed pass has one effective successful scan. Leave imported state without a scan untouched.
UPDATE "AdmissionPass" AS pass SET "activeScanId" = (
  SELECT scan."id" FROM "AdmissionScan" AS scan
  WHERE scan."passId" = pass."id" AND scan."eventId" = pass."eventId" AND scan."result" = 'redeemed'
  ORDER BY scan."createdAt" DESC, scan."id" DESC LIMIT 1
) WHERE pass."redeemedAt" IS NOT NULL;

-- Preserve the original timestamp for already-issued receipts before any reversal can clear the pass state.
UPDATE "AdmissionScan" AS scan
SET "receipt" = jsonb_build_object(
  'status', scan."result",
  'redeemedAt', to_char(pass."redeemedAt", 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
  'ticketName', COALESCE(kind."name", 'Entrada')
)
FROM "AdmissionPass" AS pass
LEFT JOIN "TicketItem" AS item ON item."id" = pass."ticketItemId"
LEFT JOIN "EventTicketType" AS kind ON kind."id" = item."eventTicketTypeId"
WHERE scan."passId" = pass."id" AND scan."eventId" = pass."eventId"
  AND scan."result" IN ('redeemed', 'already_redeemed')
  AND scan."receipt" IS NULL AND pass."redeemedAt" IS NOT NULL;

CREATE INDEX "EventAttendance_eventId_idx" ON "EventAttendance"("eventId");
CREATE INDEX "TicketItem_eventId_idx" ON "TicketItem"("eventId");
CREATE INDEX "AdmissionPass_eventId_redeemedAt_idx" ON "AdmissionPass"("eventId", "redeemedAt");
