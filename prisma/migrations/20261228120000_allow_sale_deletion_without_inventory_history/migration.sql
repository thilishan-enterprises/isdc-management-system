BEGIN;

-- The immutable tombstone's own check can require the reconciliation review
-- to be marked complete. The sale deletion trigger performs the conditional
-- check for an evidence reference when movements or completed returns exist.
ALTER TABLE "SaleDeletionTombstone"
  DROP CONSTRAINT "SaleDeletionTombstone_inventory_check",
  ADD CONSTRAINT "SaleDeletionTombstone_inventory_check"
    CHECK ("inventoryCorrectionVerified" = TRUE);

COMMIT;
