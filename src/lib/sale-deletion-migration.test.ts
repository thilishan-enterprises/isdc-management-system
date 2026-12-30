import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const migration = readFileSync("prisma/migrations/20261224130000_prepare_sale_deletion_reconciliation/migration.sql", "utf8");
const conditionalInventoryReferenceMigration = readFileSync("prisma/migrations/20261228100000_allow_sale_deletion_without_inventory_history/migration.sql", "utf8");
const optionalReasonMigration = readFileSync("prisma/migrations/20261228110000_allow_optional_ordinary_sale_edit_reason/migration.sql", "utf8");
const conditionalInventoryConstraintMigration = readFileSync("prisma/migrations/20261228120000_allow_sale_deletion_without_inventory_history/migration.sql", "utf8");
const persistedEvidenceMigration = readFileSync("prisma/migrations/20261228130000_allow_persisted_sale_deletion_evidence/migration.sql", "utf8");
const directSqlFinancialGuardMigration = readFileSync("prisma/migrations/20261229100000_block_paid_sale_deletion_without_authoritative_reconciliation/migration.sql", "utf8");

test("direct SQL cannot delete a sale with posted payments or an advance", () => {
  assert.match(directSqlFinancialGuardMigration, /CREATE TRIGGER "Sale_block_unreconciled_financial_delete"/);
  assert.match(directSqlFinancialGuardMigration, /OLD\."advancePayment" > 0/);
  assert.match(directSqlFinancialGuardMigration, /payment\.status = 'POSTED'::public\."PaymentStatus"/);
  assert.match(directSqlFinancialGuardMigration, /BEFORE DELETE ON public\."Sale"/);
  assert.match(directSqlFinancialGuardMigration, /REVOKE ALL ON FUNCTION public\.sale_identity_block_unreconciled_financial_delete\(\) FROM PUBLIC/);
});

test("deletion migration adds immutable request identity and a durable snapshot for new tombstones", () => {
  assert.match(migration, /ADD COLUMN "requestKey" UUID/);
  assert.match(migration, /ADD COLUMN "requestDigest" VARCHAR\(64\)/);
  assert.match(migration, /ADD COLUMN "reconciliationDigest" VARCHAR\(64\)/);
  assert.match(migration, /ADD COLUMN "deletionSnapshot" JSONB/);
  assert.match(migration, /CREATE UNIQUE INDEX "SaleDeletionTombstone_requestKey_key"/);
  assert.match(migration, /"requestDigest" ~ '\^\[0-9a-f\]\{64\}\$'/);
});

test("physical deletion trigger rechecks exact financial totals and rejects unresolved return or settlement state", () => {
  assert.match(migration, /t\."expectedUpdatedAt" = OLD\."updatedAt"/);
  assert.match(migration, /t\."originalAdvancePayment" = OLD\."advancePayment"/);
  assert.match(migration, /sum\(p\."amount"\)/);
  assert.match(migration, /cancellation\.status NOT IN/);
  assert.match(migration, /settlement\.status <> 'COMPLETED'/);
  assert.match(migration, /sale_return\.status <> 'COMPLETED'/);
  assert.match(migration, /SaleReturnReceiptItem/);
  assert.match(migration, /SaleReturnInspectionItem/);
  assert.match(migration, /SaleReturnDisposition/);
  assert.match(migration, /'RECONCILED', 'VERIFIED_REFUND'/);
});

test("forward migration retains deletion guards and makes inventory references conditional on actual history", () => {
  assert.match(conditionalInventoryReferenceMigration, /public\."InventoryMovement" movement/);
  assert.match(conditionalInventoryReferenceMigration, /public\."SaleReturnReceiptItem" receipt_item/);
  assert.match(conditionalInventoryReferenceMigration, /OR length\(btrim\(COALESCE\(t\."inventoryCorrectionReference"/);
  assert.match(conditionalInventoryReferenceMigration, /t\."financialEligibilityEvidence"->>'verified' = 'true'/);
  assert.match(conditionalInventoryReferenceMigration, /t\."financialEligibilityEvidence"->>'verifiedByUserId' = t\."approvedByUserId"/);
  assert.match(conditionalInventoryReferenceMigration, /sale_return\.status <> 'COMPLETED'/);
  assert.match(conditionalInventoryReferenceMigration, /REVOKE EXECUTE ON FUNCTION public\.sale_identity_require_tombstone\(\) FROM PUBLIC/);
});

test("tombstone constraint permits no-history reviews while the delete trigger checks required references", () => {
  assert.match(conditionalInventoryConstraintMigration, /DROP CONSTRAINT "SaleDeletionTombstone_inventory_check"/);
  assert.match(conditionalInventoryConstraintMigration, /CHECK \("inventoryCorrectionVerified" = TRUE\)/);
  assert.match(conditionalInventoryReferenceMigration, /NOT EXISTS \([\s\S]*?FROM public\."InventoryMovement" movement/);
  assert.match(conditionalInventoryReferenceMigration, /OR length\(btrim\(COALESCE\(t\."inventoryCorrectionReference"/);
  assert.match(conditionalInventoryConstraintMigration, /BEGIN;[\s\S]*COMMIT;/);
});

test("both inventory-history migrations compose without weakening final evidence checks", () => {
  assert.match(conditionalInventoryReferenceMigration, /NOT EXISTS \([\s\S]*?FROM public\."InventoryMovement" movement/);
  assert.match(conditionalInventoryReferenceMigration, /NOT EXISTS \([\s\S]*?FROM public\."SaleReturnReceiptItem" receipt_item/);
  assert.match(conditionalInventoryConstraintMigration, /CHECK \("inventoryCorrectionVerified" = TRUE\)/);
  assert.doesNotMatch(conditionalInventoryConstraintMigration, /DROP CONSTRAINT "SaleDeletionTombstone_(?:reason|financial|request)/);
  assert.match(persistedEvidenceMigration, /jsonb_typeof\(t\."inventoryCorrectionEvidence"->'movementIds'\) = 'array'/);
  assert.match(persistedEvidenceMigration, /NOT EXISTS \([\s\S]*?movement\.id = evidence/);
  assert.match(persistedEvidenceMigration, /receiptItems'\) evidence/);
  assert.match(persistedEvidenceMigration, /inventoryCorrectionVerified" = TRUE/);
});

test("ordinary edit audit receipts may omit an optional explanation while nonblank reasons remain constrained", () => {
  assert.match(optionalReasonMigration, /ALTER COLUMN "reason" DROP NOT NULL/);
  assert.match(optionalReasonMigration, /"reason" IS NULL OR length\(btrim\("reason"\)\) BETWEEN 1 AND 2000/);
  assert.match(optionalReasonMigration, /BEGIN;[\s\S]*COMMIT;/);
});

test("latest deletion trigger accepts persisted movement evidence without a manual inventory reference", () => {
  assert.match(persistedEvidenceMigration, /ALTER COLUMN "deletionReason" DROP NOT NULL/);
  assert.match(persistedEvidenceMigration, /"deletionReason" IS NULL OR length\(btrim\("deletionReason"\)\) BETWEEN 1 AND 2000/);
  assert.match(persistedEvidenceMigration, /jsonb_array_elements_text\(t\."inventoryCorrectionEvidence"->'movementIds'\)/);
  assert.match(persistedEvidenceMigration, /movement\.id = evidence/);
  assert.doesNotMatch(persistedEvidenceMigration, /length\(btrim\(COALESCE\(t\."inventoryCorrectionReference"/);
  assert.match(persistedEvidenceMigration, /inventoryCorrectionVerified" = TRUE/);
});

test("latest deletion trigger permits ordinary reconciliation while validating an existing paid refund", () => {
  assert.match(persistedEvidenceMigration, /evidence->>'kind' = 'RECONCILED'[\s\S]*?OR \(/);
  assert.match(persistedEvidenceMigration, /refund\.status = 'PAID'::public\."SaleRefundStatus"/);
  assert.match(persistedEvidenceMigration, /refund\."paidAt" IS NOT NULL AND refund\."confirmedByUserId" IS NOT NULL/);
  assert.match(persistedEvidenceMigration, /NOT EXISTS \(SELECT 1 FROM public\."SaleRefundReversal" reversal/);
  assert.match(persistedEvidenceMigration, /REVOKE EXECUTE ON FUNCTION public\.sale_identity_require_tombstone\(\) FROM PUBLIC/);
  assert.match(persistedEvidenceMigration, /evidence->>'kind' = 'RECONCILED'[\s\S]*?OR \(/);
});
