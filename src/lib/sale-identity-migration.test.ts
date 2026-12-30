import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { readdirSync, statSync } from "node:fs";
import test from "node:test";

const migration = readFileSync(join(process.cwd(), "prisma/migrations/20261224120000_add_stable_sale_identity/migration.sql"), "utf8");
const inventoryMigration = readFileSync(join(process.cwd(), "prisma/migrations/20261124150000_add_sale_cancellation_foundation/migration.sql"), "utf8");

test("stable identities are backfilled for live sales, deletion tombstones, and immutable receipts", () => {
  const table = migration.indexOf('CREATE TABLE "SaleIdentity"');
  const liveBackfill = migration.indexOf('SELECT s."id", s."id", s."billNumber", s."createdAt" FROM "Sale"');
  const tombstoneBackfill = migration.indexOf('FROM "SaleDeletionTombstone" t');
  const receiptBackfill = migration.indexOf('FROM "SaleRegistrationSubmission" r');
  const receiptForeignKey = migration.indexOf('"SaleRegistrationSubmission_originalSaleId_fkey"');
  assert.ok(table >= 0 && table < liveBackfill);
  assert.ok(liveBackfill < tombstoneBackfill && tombstoneBackfill < receiptBackfill && receiptBackfill < receiptForeignKey);
  assert.match(migration, /FOREIGN KEY \("originalSaleId"\) REFERENCES "SaleIdentity"\("id"\) ON DELETE RESTRICT/);
  assert.match(migration, /SaleIdentity_originalBillNumber_key/);
});

test("sale-dependent evidence receives an identity anchor and is backfilled without changing row identities", () => {
  const tables = [
    "SaleVehicle", "CollectionRestrictionEvent", "SaleItem", "SaleCorrection",
    "SaleScheduleRevision", "SaleCancellation", "SaleCustomerSnapshot",
    "Installment", "Payment", "InventoryMovement",
  ];
  for (const table of tables) {
    assert.match(migration, new RegExp(`ALTER TABLE \\"${table}\\" ADD COLUMN \\"saleIdentityId\\"`), `${table} gets an identity field`);
    assert.match(migration, new RegExp(`UPDATE \\"${table}\\" SET \\"saleIdentityId\\" = \\"saleId\\"`), `${table} backfills from its existing Sale reference`);
    assert.match(migration, new RegExp(`\\"${table}_saleIdentityId_fkey\\"`), `${table} has a restrictive identity FK`);
  }
  assert.match(migration, /"SaleVehicle_saleIdentityId_key" UNIQUE \("saleIdentityId"\)/);
  assert.match(migration, /"SaleCorrection_saleIdentityId_sequence_key" UNIQUE \("saleIdentityId", "sequence"\)/);
  assert.match(migration, /"SaleScheduleRevision_saleIdentityId_revision_key" UNIQUE \("saleIdentityId", "revision"\)/);
  const vehicleBackfill = migration.indexOf('UPDATE "SaleVehicle" SET "saleIdentityId" = "saleId"');
  const pendingEventFlush = migration.indexOf('SET CONSTRAINTS "SaleVehicle_history_consistent" IMMEDIATE');
  const nullabilityChange = migration.indexOf('ALTER TABLE "SaleVehicle" ALTER COLUMN "saleIdentityId" SET NOT NULL');
  assert.ok(vehicleBackfill >= 0 && pendingEventFlush > vehicleBackfill && nullabilityChange > pendingEventFlush,
    "deferred SaleVehicle consistency events must be drained before ALTER COLUMN");
  assert.match(migration.slice(pendingEventFlush, nullabilityChange), /SET CONSTRAINTS "SaleVehicle_history_consistent" DEFERRED/);
});

test("live Sale pointers detach only after restrictive identity references are installed", () => {
  const lastIdentityFk = migration.lastIndexOf('FOREIGN KEY ("saleIdentityId") REFERENCES "SaleIdentity"("id") ON DELETE RESTRICT');
  const salePointerDetach = migration.indexOf('ALTER TABLE "SaleVehicle" ADD CONSTRAINT "SaleVehicle_saleId_fkey"');
  assert.ok(lastIdentityFk >= 0 && salePointerDetach > lastIdentityFk);
  assert.match(migration, /ALTER TABLE "SaleVehicle" ALTER COLUMN "saleId" DROP NOT NULL/);
  assert.match(migration, /ALTER TABLE "Payment" ALTER COLUMN "saleId" DROP NOT NULL/);
  assert.match(migration, /CREATE TRIGGER "Sale_requires_tombstone_before_delete"\s+BEFORE DELETE ON "Sale"/);
  assert.match(migration, /WHERE t\."originalSaleId" = OLD\."id" AND t\."billNumber" = OLD\."billNumber"/);
  assert.match(migration, /Sale deletion requires a matching protected tombstone/);
});

test("identity fields, bill identities, and SaleVehicle history remain protected", () => {
  assert.match(migration, /CREATE TRIGGER "Sale_identity_after_insert"[\s\S]*?sale_identity_create_for_sale/);
  assert.match(migration, /CREATE CONSTRAINT TRIGGER "Sale_identity_required_at_commit"[\s\S]*?DEFERRABLE INITIALLY DEFERRED/);
  assert.match(migration, /CREATE TRIGGER "Sale_bill_identity_guard"[\s\S]*?sale_identity_reject_bill_reuse/);
  assert.match(migration, /sale identity reference is immutable/);
  assert.match(migration, /SaleIdentity history is permanent historical evidence|SaleIdentity is permanent historical evidence/);
  assert.doesNotMatch(migration, /DROP TABLE "SaleVehicleEvent"|DELETE FROM "SaleVehicleEvent"|TRUNCATE "SaleVehicleEvent"/);
});

test("stable sale identity uses a distinct InventoryMovement trigger and preserves the existing inventory trigger", () => {
  assert.match(inventoryMigration, /CREATE TRIGGER "InventoryMovement_identity_guard"[\s\S]*?EXECUTE FUNCTION validate_inventory_movement_identity\(\)/);
  assert.match(inventoryMigration, /ProductBrand does not belong to Product/);
  assert.match(inventoryMigration, /Only restockable returns can create return inventory movements/);
  assert.match(inventoryMigration, /Inventory movement destination differs from the preserved identity/);

  assert.match(migration, /CREATE TRIGGER "InventoryMovement_sale_identity_guard"[\s\S]*?EXECUTE FUNCTION public\.sale_identity_guard_reference\(\)/);
  assert.doesNotMatch(migration, /CREATE TRIGGER "InventoryMovement_identity_guard"/);
  assert.match(migration, /CREATE OR REPLACE FUNCTION public\.prevent_immutable_sale_evidence_change\([\s\S]*?TG_TABLE_NAME = 'InventoryMovement'[\s\S]*?sale_identity_is_deletion_detach/);
  assert.match(inventoryMigration, /CREATE TRIGGER "InventoryMovement_immutable_guard"[\s\S]*?EXECUTE FUNCTION prevent_immutable_sale_evidence_change\(\)/);
});

test("foreign-key detachment preserves immutable evidence and never permits other field changes", () => {
  assert.match(migration, /CREATE OR REPLACE FUNCTION public\.sale_identity_is_deletion_detach\([\s\S]*?new_row - 'saleId'[\s\S]*?old_row - 'saleId'[\s\S]*?NOT EXISTS \(SELECT 1 FROM public\."Sale"/);
  for (const guard of [
    "settlement_guard.protect_collection_restriction_history",
    "settlement_guard.protect_sale_correction_evidence",
    "settlement_guard.protect_corrected_sale_item",
    "settlement_guard.protect_corrected_installment",
    "settlement_guard.guard_cancellation_terminal",
    "settlement_guard.protect_completion_payment_evidence",
  ]) {
    const escaped = guard.replaceAll(".", "\\.");
    assert.match(migration, new RegExp(`CREATE OR REPLACE FUNCTION ${escaped}\\([\\s\\S]*?sale_identity_is_deletion_detach`), `${guard} must admit only exact FK detachment`);
  }
  const terminalGuardStart = migration.indexOf("CREATE OR REPLACE FUNCTION settlement_guard.guard_cancellation_terminal()");
  const terminalGuardEnd = migration.indexOf("CREATE OR REPLACE FUNCTION settlement_guard.protect_completion_payment_evidence()", terminalGuardStart);
  const terminalGuard = migration.slice(terminalGuardStart, terminalGuardEnd);
  assert.match(terminalGuard, /IF TG_TABLE_NAME = 'SaleCancellation' AND TG_OP = 'UPDATE' THEN\s+IF public\.sale_identity_is_deletion_detach[\s\S]*?OLD\."saleId"/,
    "the SaleCancellation-only saleId field must be accessed only inside its table-specific PL/pgSQL branch");
  assert.match(migration, /old_row->>'saleId' = sale_id/);
  assert.match(migration, /new_row->>'saleId' IS NULL/);
  assert.match(migration, /\(new_row - 'saleId'\) IS NOT DISTINCT FROM \(old_row - 'saleId'\)/);
});

test("immutable inventory evidence permits only the migration's provenance-verified identity backfill", () => {
  const backfillGuardStart = migration.indexOf("CREATE OR REPLACE FUNCTION public.prevent_immutable_sale_evidence_change()");
  const inventoryBackfill = migration.indexOf('UPDATE "InventoryMovement" SET "saleIdentityId" = "saleId"');
  assert.ok(backfillGuardStart >= 0 && inventoryBackfill > backfillGuardStart, "the temporary backfill guard must be installed before immutable inventory rows are updated");
  const guardStart = migration.lastIndexOf("CREATE OR REPLACE FUNCTION public.prevent_immutable_sale_evidence_change()");
  const guardEnd = migration.indexOf("-- The older SaleVehicle identity trigger", guardStart);
  const guard = migration.slice(guardStart, guardEnd);
  assert.match(guard, /OLD\."saleIdentityId" IS NULL AND NEW\."saleIdentityId" IS NOT NULL/);
  assert.match(guard, /to_jsonb\(NEW\) - 'saleIdentityId'[\s\S]*?to_jsonb\(OLD\) - 'saleIdentityId'/);
  assert.match(guard, /FROM public\."SaleIdentity" i WHERE i\.id = NEW\."saleIdentityId"/);
  assert.match(guard, /FROM public\."SaleItem" i WHERE i\.id = NEW\."saleItemId" AND i\."saleIdentityId" = NEW\."saleIdentityId"/);
  assert.match(guard, /FROM public\."SaleCorrection" c WHERE c\.id = NEW\."correctionId" AND c\."saleIdentityId" = NEW\."saleIdentityId"/);
  assert.match(guard, /sale_identity_is_deletion_detach/);
});

test("new identity trigger names do not collide with existing relation-local triggers", () => {
  const migrationRoot = join(process.cwd(), "prisma/migrations");
  const earlierSql = readdirSync(migrationRoot)
    .filter(entry => statSync(join(migrationRoot, entry)).isDirectory() && entry < "20261224120000_add_stable_sale_identity")
    .map(entry => readFileSync(join(migrationRoot, entry, "migration.sql"), "utf8"))
    .join("\n");
  const triggers = (sql: string) => Array.from(sql.matchAll(/CREATE(?: CONSTRAINT)? TRIGGER\s+"([^"]+)"\s+([\s\S]*?)\bON\s+"([^"]+)"/g), match => ({ name: match[1], table: match[3] }));
  const oldTriggers = new Set(triggers(earlierSql).map(trigger => `${trigger.table}:${trigger.name}`));
  for (const trigger of triggers(migration)) {
    assert.ok(!oldTriggers.has(`${trigger.table}:${trigger.name}`), `New trigger ${trigger.name} on ${trigger.table} collides with a prior migration.`);
  }
});
