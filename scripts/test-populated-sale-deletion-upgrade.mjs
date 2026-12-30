import assert from "node:assert/strict";
import { Client } from "pg";
import { createRequire } from "node:module";
import process from "node:process";
import { validateDisposableDatabaseTarget } from "./database-target-safety.mjs";
import "tsx/cjs";

const databaseUrl = process.env.DATABASE_URL;
const expectedDatabase = process.env.ISDC_EXPECTED_TEST_DATABASE;
if (!databaseUrl || !expectedDatabase || process.env.TEST_DATABASE_URL) {
  throw new Error("Populated upgrade verification requires its explicit disposable DATABASE_URL without fallback.");
}
if (!/^salesupgrade53_[a-f0-9]{12}$/.test(expectedDatabase)) {
  throw new Error("Populated upgrade verification database identity is invalid.");
}
const target = validateDisposableDatabaseTarget(databaseUrl, { expectedDatabase });
const require = createRequire(import.meta.url);
const { prisma } = require("../src/lib/prisma.ts");
const { readSaleDeletionPlan, performSaleDeletionInTransaction } = require("../src/lib/sale-deletion-management.ts");
const client = new Client({ connectionString: databaseUrl, connectionTimeoutMillis: 5_000, query_timeout: 15_000 });

try {
  await client.connect();
  const identity = (await client.query("SELECT current_database() db,current_user actor,current_setting('server_version_num')::int version")).rows[0];
  assert.equal(identity.db, target.database);
  assert.equal(identity.actor, "shell_e2e");
  assert.ok(identity.version >= 160000 && identity.version < 170000);

  const plan = await prisma.$transaction(tx => readSaleDeletionPlan(tx, "upgrade53-sale"));
  assert.ok(plan, "The populated historical-53-to-current-59 sale or identity is missing.");
  assert.equal(plan.billNumber, "UPGRADE-53-TO-59");
  assert.equal(plan.postedPaymentTotal, "10.00");
  assert.equal(plan.inventoryMovementCount, 1);
  assert.equal(plan.vehicleEventCount, 1);

  await assert.rejects(
    () => client.query(`DELETE FROM "Sale" WHERE id='upgrade53-posted-only'`),
    /posted payment lacks authoritative reconciliation evidence/,
    "Direct SQL must reject a posted-payment sale without authoritative reconciliation.",
  );
  await assert.rejects(
    () => client.query(`DELETE FROM "Sale" WHERE id='upgrade53-advance-only'`),
    /advance lacks authoritative reconciliation evidence/,
    "Direct SQL must reject an advance-only sale without authoritative reconciliation.",
  );
  assert.equal((await client.query(`SELECT count(*)::int n FROM "Sale" WHERE id IN ('upgrade53-posted-only','upgrade53-advance-only')`)).rows[0].n, 2);

  await assert.rejects(() => prisma.$transaction(tx => performSaleDeletionInTransaction(tx,
    { id: "upgrade53-admin", approvedById: "upgrade53-admin" }, {
      saleId: plan.saleId,
      requestKey: "92fc2f76-432a-47f3-9fc5-9a9353c2a057",
      expectedUpdatedAt: plan.expectedUpdatedAt,
      reviewDigest: plan.reviewDigest,
      paymentEvidence: [{ paymentId: "upgrade53-payment", kind: "RECONCILED" }],
      advanceEvidence: { kind: "RECONCILED" },
    })),
    /Posted payments cannot be deleted until persisted reconciliation evidence is available for each payment\./,
  );

  const persisted = (await client.query(`SELECT
    (SELECT count(*)::int FROM "Sale" sale WHERE sale.id='upgrade53-sale') sale_count,
    (SELECT sale."saleId" FROM "SaleItem" sale WHERE sale.id='upgrade53-item') item_sale_id,
    (SELECT sale."saleId" FROM "Payment" sale WHERE sale.id='upgrade53-payment') payment_sale_id,
    (SELECT sale."saleIdentityId" FROM "Payment" sale WHERE sale.id='upgrade53-payment') payment_identity_id,
    (SELECT count(*)::int FROM "PaymentAllocation" allocation WHERE allocation.id='upgrade53-allocation') allocation_count,
    (SELECT count(*)::int FROM "EmployeeCommissionSource" source WHERE source.id='upgrade53-commission' AND source."saleItemId"='upgrade53-item') commission_count,
    (SELECT count(*)::int FROM "InventoryMovement" movement WHERE movement.id='upgrade53-inventory' AND movement."saleId"='upgrade53-sale') movement_count,
    (SELECT count(*)::int FROM "SaleVehicle" association WHERE association.id='upgrade53-association' AND association."saleId"='upgrade53-sale') association_count,
    (SELECT count(*)::int FROM "SaleVehicleEvent" event WHERE event.id='upgrade53-event') event_count,
    (SELECT count(*)::int FROM "SaleRegistrationSubmission" receipt WHERE receipt.id='upgrade53-receipt' AND receipt."saleId"='upgrade53-sale' AND receipt."originalSaleId"='upgrade53-sale') receipt_count,
    (SELECT count(*)::int FROM "SaleCustomerSnapshot" snapshot WHERE snapshot.id='upgrade53-snapshot' AND snapshot."saleId"='upgrade53-sale' AND snapshot."saleIdentityId"='upgrade53-sale') snapshot_count,
    (SELECT count(*)::int FROM "SaleDeletionTombstone" tombstone WHERE tombstone."originalSaleId"='upgrade53-sale') tombstone_count,
    (SELECT count(*)::int FROM "AuditLog" audit WHERE audit.action='SALE_PERMANENTLY_DELETED' AND audit."entityId"='upgrade53-sale') deletion_audit_count`)).rows[0];

  assert.equal(persisted.sale_count, 1, "Paid sale must remain live when authoritative reconciliation evidence is unavailable.");
  assert.equal(persisted.tombstone_count, 0);
  assert.equal(persisted.deletion_audit_count, 0);
  assert.equal(persisted.item_sale_id, "upgrade53-sale");
  assert.equal(persisted.payment_sale_id, "upgrade53-sale");
  assert.equal(persisted.payment_identity_id, "upgrade53-sale");
  assert.equal(persisted.allocation_count, 1);
  assert.equal(persisted.commission_count, 1);
  assert.equal(persisted.movement_count, 1);
  assert.equal(persisted.association_count, 1);
  assert.equal(persisted.event_count, 1);
  assert.equal(persisted.receipt_count, 1, "The original registration receipt must remain attached to the paid sale.");
  assert.equal(persisted.snapshot_count, 1, "The original customer snapshot must remain attached to the paid sale.");
  process.stdout.write("PASS populated historical-53-to-current-59 upgrade: direct SQL rejected posted-payment and advance-only sales, and service deletion stayed blocked with all sale history attached.\n");
} finally {
  await client.end();
  await prisma.$disconnect();
}
