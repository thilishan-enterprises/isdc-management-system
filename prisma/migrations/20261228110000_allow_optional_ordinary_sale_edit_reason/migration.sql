BEGIN;

-- Ordinary edits retain their immutable correction receipt and audit entry,
-- while an omitted optional user explanation is stored as NULL.
ALTER TABLE "SaleCorrection"
  ALTER COLUMN "reason" DROP NOT NULL;

ALTER TABLE "SaleCorrection"
  DROP CONSTRAINT "SaleCorrection_reason_check",
  ADD CONSTRAINT "SaleCorrection_reason_check"
    CHECK ("reason" IS NULL OR length(btrim("reason")) BETWEEN 1 AND 2000);

COMMIT;
