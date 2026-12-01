import assert from "node:assert/strict";
import process from "node:process";
import { Client } from "pg";
import { validateCiDatabaseConfiguration } from "./ci-database-safety.mjs";
import {
  applySaleIssueBackfill,
  buildSaleIssueBackfillPlan,
} from "./sales-inventory-backfill.mjs";
import "dotenv/config";

const evidenceDigest = "b".repeat(64);

const testUrlText = process.env.TEST_DATABASE_URL;
if (!testUrlText) {
  throw new Error("TEST_DATABASE_URL is required; DATABASE_URL is never used as a fallback.");
}
if (testUrlText === process.env.DATABASE_URL) {
  throw new Error("TEST_DATABASE_URL must not equal DATABASE_URL.");
}
const testUrl = new URL(testUrlText);
const databaseName = decodeURIComponent(testUrl.pathname.slice(1));
if (process.env.CI === "true") {
  const configuration = validateCiDatabaseConfiguration(process.env);
  assert.equal(configuration.databaseName, databaseName);
} else {
  assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(testUrl.hostname));
  const namedLocalInstance =
    /^sales-cancellation-phase[12]-test(?:-[a-z0-9-]+)?$/.test(
      process.env.TEST_DATABASE_INSTANCE_NAME ?? "",
    );
  assert.ok(
    /(phase4a|cancellation).*(test|ci|tmp)|(?:test|ci|tmp).*(phase4a|cancellation)/i.test(databaseName) ||
      (namedLocalInstance && databaseName === "template1"),
    "A verified disposable cancellation test database or instance is required.",
  );
}

const db = new Client({ connectionString: testUrlText });
const suffix = `${process.pid}-${Date.now()}`;
const key = (name) => `${name}-${suffix}`;

let savepointSequence = 0;
async function expectDatabaseError(operation, code, constraint) {
  const savepoint = `expected_error_${++savepointSequence}`;
  await db.query(`SAVEPOINT ${savepoint}`);
  try {
    await assert.rejects(operation(), (error) => {
      assert.equal(error.code, code);
      if (constraint) assert.equal(error.constraint, constraint);
      return true;
    });
  } finally {
    await db.query(`ROLLBACK TO SAVEPOINT ${savepoint}`);
    await db.query(`RELEASE SAVEPOINT ${savepoint}`);
  }
}

await db.connect();
try {
  assert.equal((await db.query("SELECT current_database() AS name")).rows[0].name, databaseName);
  const tables = await db.query(
    `SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename = ANY($1::text[])`,
    [[
      "SaleCancellation",
      "SaleCancellationSettlement",
      "SaleRefund",
      "SaleRefundReversal",
      "SaleReturn",
      "SaleReturnDisposition",
      "InventoryMovement",
      "SaleDeletionTombstone",
    ]],
  );
  assert.equal(tables.rowCount, 8);

  await db.query("BEGIN");
  const userId = key("user");
  const customerId = key("customer");
  const saleId = key("sale");
  const cancellationId = key("cancellation");
  const settlementId = key("settlement");
  const categoryId = key("category");
  const productId = key("product");
  const saleItemId = key("sale-item");

  await db.query(
    `INSERT INTO "User" (id,username,"passwordHash",role,"isActive","updatedAt") VALUES ($1,$2,'hash','ADMIN',true,NOW())`,
    [userId, key("username")],
  );
  await db.query(
    `INSERT INTO "Customer" (id,"fullName",nic,mobile,address,"updatedAt") VALUES ($1,'Cancellation Test Customer',$2,$3,'Test Address',NOW())`,
    [customerId, `9${String(Date.now()).slice(-11)}`, `077${String(Date.now()).slice(-7)}`],
  );
  await db.query(
    `INSERT INTO "Sale" (id,"billNumber","customerId","totalAmount","advancePayment",status,"updatedAt") VALUES ($1,$2,$3,100.01,20.00,'ACTIVE',NOW())`,
    [saleId, key("bill"), customerId],
  );
  await db.query(
    `INSERT INTO "SaleCancellation" (id,"saleId",status,reason,"requestedByUserId","originalSaleStatus","originalSaleUpdatedAt","grossReceivedSnapshot","updatedAt") VALUES ($1,$2,'REQUESTED','Customer request',$3,'ACTIVE',NOW(),20.00,NOW())`,
    [cancellationId, saleId, userId],
  );

  await expectDatabaseError(
    () => db.query(
      `INSERT INTO "SaleCancellation" (id,"saleId",status,reason,"requestedByUserId","approvedByUserId","approvedAt","originalSaleStatus","originalSaleUpdatedAt","grossReceivedSnapshot","updatedAt") VALUES ($1,$2,'APPROVED','Duplicate active request',$3,$3,NOW(),'ACTIVE',NOW(),20.00,NOW())`,
      [key("duplicate-cancellation"), saleId, userId],
    ),
    "23505",
    "SaleCancellation_one_active_per_sale_key",
  );
  await db.query(
    `UPDATE "SaleCancellation" SET status='REJECTED',"rejectedByUserId"=$2,"rejectedAt"=NOW(),"rejectionReason"='Rejected for test',"updatedAt"=NOW() WHERE id=$1`,
    [cancellationId, userId],
  );
  const approvedCancellationId = key("approved-cancellation");
  await db.query(
    `INSERT INTO "SaleCancellation" (id,"saleId",status,reason,"requestedByUserId","approvedByUserId","approvedAt","originalSaleStatus","originalSaleUpdatedAt","grossReceivedSnapshot","updatedAt") VALUES ($1,$2,'APPROVED','Approved cancellation',$3,$3,NOW(),'ACTIVE',NOW(),20.00,NOW())`,
    [approvedCancellationId, saleId, userId],
  );

  await db.query(
    `INSERT INTO "SaleCancellationSettlement" (id,"cancellationId",status,"grossReceived","approvedRetainedAmount","updatedAt") VALUES ($1,$2,'DRAFT',20.00,0,NOW())`,
    [settlementId, approvedCancellationId],
  );
  await expectDatabaseError(
    () => db.query(
      `INSERT INTO "SaleCancellationSettlement" (id,"cancellationId",status,"grossReceived","approvedRetainedAmount","updatedAt") VALUES ($1,$2,'DRAFT',20.00,-0.01,NOW())`,
      [key("negative-settlement"), cancellationId],
    ),
    "23514",
    "SaleSettlement_amounts_check",
  );

  const permanentRefundGuard = (await db.query("SELECT to_regnamespace('settlement_guard') IS NOT NULL AS installed")).rows[0].installed;
  if (permanentRefundGuard) {
    await expectDatabaseError(
      () => db.query(
        `INSERT INTO "SaleRefund" (id,"settlementId",amount,method,recipient,status,"idempotencyKey","requestedByUserId","updatedAt")
          VALUES ($1,$2,0.01,'CASH','Test Recipient','PLANNED',$3,$4,NOW())`,
        [key("legacy-refund"), settlementId, key("refund-key"), userId],
      ),
      "55000",
    );
  } else {
    const refundId = key("refund");
    await db.query(
      `INSERT INTO "SaleRefund" (id,"settlementId",amount,method,recipient,status,"idempotencyKey","requestedByUserId","updatedAt") VALUES ($1,$2,0.01,'CASH','Test Recipient','PLANNED',$3,$4,NOW())`,
      [refundId, settlementId, key("refund-key"), userId],
    );
    assert.equal(
      (await db.query(`SELECT amount::text AS amount FROM "SaleRefund" WHERE id=$1`, [refundId])).rows[0].amount,
      "0.01",
    );
    await expectDatabaseError(
      () => db.query(
        `INSERT INTO "SaleRefund" (id,"settlementId",amount,method,recipient,status,"idempotencyKey","requestedByUserId","updatedAt") VALUES ($1,$2,1,'CASH','Test Recipient','PLANNED',$3,$4,NOW())`,
        [key("duplicate-refund"), settlementId, key("refund-key"), userId],
      ),
      "23505",
      "SaleRefund_idempotencyKey_key",
    );
    await expectDatabaseError(
      () => db.query(
        `INSERT INTO "SaleRefund" (id,"settlementId",amount,method,recipient,status,"idempotencyKey","requestedByUserId","updatedAt") VALUES ($1,$2,-1,'CASH','Test Recipient','PLANNED',$3,$4,NOW())`,
        [key("negative-refund"), settlementId, key("negative-refund-key"), userId],
      ),
      "23514",
      "SaleRefund_amount_check",
    );
    await expectDatabaseError(
      () => db.query(
        `INSERT INTO "SaleRefund" (id,"settlementId",amount,method,recipient,status,"idempotencyKey","requestedByUserId","confirmedByUserId","initiatedAt","paidAt","updatedAt") VALUES ($1,$2,20.01,'CASH','Test Recipient','PAID',$3,$4,$4,NOW(),NOW(),NOW())`,
        [key("over-refund"), settlementId, key("over-refund-key"), userId],
      ),
      "23514",
      "SaleRefund_settlement_limit_check",
    );
  }

  await db.query(`INSERT INTO "ProductCategory" (id,name,"updatedAt") VALUES ($1,$2,NOW())`, [categoryId, key("category-name")]);
  await db.query(`INSERT INTO "Product" (id,name,price,"stockQuantity","categoryId","updatedAt") VALUES ($1,'Return Test Product',100,0,$2,NOW())`, [productId, categoryId]);
  await db.query(
    `INSERT INTO "SaleItem" (id,"saleId","productId","productName",quantity,"unitPrice","lineTotal") VALUES ($1,$2,$3,'Return Test Product',2,50,100)`,
    [saleItemId, saleId, productId],
  );
  const saleIssueId = key("sale-issue");
  await db.query(`INSERT INTO "InventoryMovement" (id,"productId","productNameSnapshot",type,direction,quantity,"saleId","saleItemId","actorUserId",reason,"originatingEventKey") VALUES ($1,$2,'Return Test Product','SALE_ISSUE','OUT',2,$3,$4,$5,'Original sale issue',$6)`, [saleIssueId, productId, saleId, saleItemId, userId, key("sale-issue-event")]);
  const saleReturnId = key("sale-return");
  await db.query(
    `INSERT INTO "SaleReturn" (id,"cancellationId",status,"requestedByUserId","updatedAt") VALUES ($1,$2,'REQUESTED',$3,NOW())`,
    [saleReturnId, approvedCancellationId, userId],
  );
  const retainedPlanId = key("retained-plan");
  await db.query(
    `INSERT INTO "SaleReturnPlanItem" (id,"saleReturnId","saleItemId",status,type,quantity,reason,"settlementId","approvedByUserId","approvedAt","plannedByUserId","confirmedByUserId","confirmedAt","idempotencyKey","payloadDigest","originalProductId","originalProductName","updatedAt") VALUES ($1,$2,$3,'CONFIRMED','RETAINED_BY_CUSTOMER',1,'Customer retention agreement',$4,$5,NOW(),$5,$5,NOW(),$6,'${evidenceDigest}',$7,'Return Test Product',NOW())`,
    [retainedPlanId, saleReturnId, saleItemId, settlementId, userId, key("retained-plan-key"), productId],
  );
  const retainedDispositionId = key("retained-disposition");
  await db.query(
    `INSERT INTO "SaleReturnDisposition" (id,"saleReturnId","saleItemId",type,quantity,reason,"settlementReference","approvedByUserId","approvedAt","planItemId","settlementId","idempotencyKey","payloadDigest","originalProductId","originalProductName","updatedAt") VALUES ($1,$2,$3,'RETAINED_BY_CUSTOMER',1,'Customer retention agreement','RET-001',$4,NOW(),$5,$6,$7,'${evidenceDigest}',$8,'Return Test Product',NOW())`,
    [retainedDispositionId, saleReturnId, saleItemId, userId, retainedPlanId, settlementId, key("retained-disposition-key"), productId],
  );
  await expectDatabaseError(
    () => db.query(
      `INSERT INTO "SaleReturnPlanItem" (id,"saleReturnId","saleItemId",status,type,quantity,"plannedByUserId","confirmedByUserId","confirmedAt","idempotencyKey","payloadDigest","originalProductId","originalProductName","updatedAt") VALUES ($1,$2,$3,'CONFIRMED','RETURN_EXPECTED',2,$4,$4,NOW(),$5,'${evidenceDigest}',$6,'Return Test Product',NOW())`,
      [key("excess-plan"), saleReturnId, saleItemId, userId, key("excess-plan-key"), productId],
    ),
    "23514",
    "SaleReturnPlanItem_sold_quantity_check",
  );
  const returnPlanId = key("return-plan");
  await db.query(`INSERT INTO "SaleReturnPlanItem" (id,"saleReturnId","saleItemId",status,type,quantity,"plannedByUserId","confirmedByUserId","confirmedAt","idempotencyKey","payloadDigest","originalProductId","originalProductName","updatedAt") VALUES ($1,$2,$3,'CONFIRMED','RETURN_EXPECTED',1,$4,$4,NOW(),$5,'${evidenceDigest}',$6,'Return Test Product',NOW())`, [returnPlanId, saleReturnId, saleItemId, userId, key("return-plan-key"), productId]);
  const receiptId = key("return-receipt");
  const receiptItemId = key("return-receipt-item");
  const inspectionId = key("return-inspection");
  const inspectionItemId = key("return-inspection-item");
  await db.query(`INSERT INTO "SaleReturnReceipt" (id,"saleReturnId","receivedByUserId","receivedAt","idempotencyKey","payloadDigest") VALUES ($1,$2,$3,NOW(),$4,'${evidenceDigest}')`, [receiptId, saleReturnId, userId, key("receipt-key")]);
  await db.query(`INSERT INTO "SaleReturnReceiptItem" (id,"receiptId","saleItemId",quantity,"originalProductId","originalProductName","idempotencyKey","payloadDigest") VALUES ($1,$2,$3,1,$4,'Return Test Product',$5,'${evidenceDigest}')`, [receiptItemId, receiptId, saleItemId, productId, key("receipt-item-key")]);
  await db.query(`UPDATE "SaleReturnReceipt" SET "finalizedByUserId"=$2,"finalizedAt"=NOW() WHERE id=$1`, [receiptId, userId]);
  await db.query(`INSERT INTO "SaleReturnInspection" (id,"saleReturnId","inspectedByUserId","inspectedAt","idempotencyKey","payloadDigest") VALUES ($1,$2,$3,NOW(),$4,'${evidenceDigest}')`, [inspectionId, saleReturnId, userId, key("inspection-key")]);
  await db.query(`INSERT INTO "SaleReturnInspectionItem" (id,"inspectionId","receiptItemId",quantity,outcome,"conditionFinding","idempotencyKey","payloadDigest") VALUES ($1,$2,$3,1,'RESTOCKABLE','Verified restockable',$4,'${evidenceDigest}')`, [inspectionItemId, inspectionId, receiptItemId, key("inspection-item-key")]);
  await db.query(`UPDATE "SaleReturnInspection" SET "finalizedByUserId"=$2,"finalizedAt"=NOW() WHERE id=$1`, [inspectionId, userId]);
  const restockDispositionId = key("restock-disposition");
  await db.query(
    `INSERT INTO "SaleReturnDisposition" (id,"saleReturnId","saleItemId",type,quantity,"inspectionItemId","idempotencyKey","payloadDigest","sourceIssueMovementId","originalProductId","originalProductName","updatedAt") VALUES ($1,$2,$3,'RETURNED_RESTOCKABLE',1,$4,$5,'${evidenceDigest}',$6,$7,'Return Test Product',NOW())`,
    [restockDispositionId, saleReturnId, saleItemId, inspectionItemId, key("restock-disposition-key"), saleIssueId, productId],
  );
  await expectDatabaseError(
    () => db.query(
      `INSERT INTO "InventoryMovement" (id,"productId","productNameSnapshot",type,direction,quantity,"saleId","saleItemId","returnDispositionId","actorUserId",reason,"originatingEventKey") VALUES ($1,$2,'Return Test Product','RETURN_RESTOCK','IN',1,$3,$4,$5,$6,'Invalid retained movement',$7)`,
      [key("retained-movement"), productId, saleId, saleItemId, retainedDispositionId, userId, key("retained-event")],
    ),
    "23514",
    "InventoryMovement_restockable_return_check",
  );
  await db.query(
    `INSERT INTO "InventoryMovement" (id,"productId","productNameSnapshot",type,direction,quantity,"saleId","saleItemId","returnDispositionId","actorUserId",reason,"originatingEventKey") VALUES ($1,$2,'Return Test Product','RETURN_RESTOCK','IN',1,$3,$4,$5,$6,'Inspected restockable return',$7)`,
    [key("movement"), productId, saleId, saleItemId, restockDispositionId, userId, key("movement-event")],
  );
  await expectDatabaseError(
    () => db.query(
      `INSERT INTO "InventoryMovement" (id,"productId","productNameSnapshot",type,direction,quantity,"saleId","saleItemId","returnDispositionId","actorUserId",reason,"originatingEventKey") VALUES ($1,$2,'Return Test Product','RETURN_RESTOCK','IN',1,$3,$4,$5,$6,'Duplicate return movement',$7)`,
      [key("duplicate-movement"), productId, saleId, saleItemId, restockDispositionId, userId, key("duplicate-event")],
    ),
    "23505",
    "InventoryMovement_returnDispositionId_key",
  );
  await expectDatabaseError(
    () => db.query(
      `UPDATE "InventoryMovement" SET quantity=2 WHERE "returnDispositionId"=$1`,
      [restockDispositionId],
    ),
    "55000",
  );

  const historicalSaleId = key("historical-sale");
  const historicalItemId = key("historical-item");
  const ambiguousProductId = key("ambiguous-product");
  const ambiguousItemId = key("ambiguous-item");
  const brandId = key("brand");
  await db.query(
    `INSERT INTO "Sale" (id,"billNumber","customerId","totalAmount","advancePayment",status,"updatedAt") VALUES ($1,$2,$3,100,0,'ACTIVE',NOW())`,
    [historicalSaleId, key("historical-bill"), customerId],
  );
  await db.query(
    `INSERT INTO "SaleItem" (id,"saleId","productId","productName",quantity,"unitPrice","lineTotal") VALUES ($1,$2,$3,'Return Test Product',1,50,50)`,
    [historicalItemId, historicalSaleId, productId],
  );
  await db.query(`INSERT INTO "Brand" (id,name,"updatedAt") VALUES ($1,$2,NOW())`, [brandId, key("brand-name")]);
  await db.query(`INSERT INTO "Product" (id,name,price,"stockQuantity","categoryId","updatedAt") VALUES ($1,'Ambiguous Historical Product',100,7,$2,NOW())`, [ambiguousProductId, categoryId]);
  await db.query(`INSERT INTO "ProductBrand" (id,"productId","brandId",price,"stockQuantity","isActive","updatedAt") VALUES ($1,$2,$3,100,4,true,NOW())`, [key("product-brand"), ambiguousProductId, brandId]);
  await db.query(
    `INSERT INTO "SaleItem" (id,"saleId","productId","productName",quantity,"unitPrice","lineTotal") VALUES ($1,$2,$3,'Ambiguous Historical Product',1,50,50)`,
    [ambiguousItemId, historicalSaleId, ambiguousProductId],
  );
  const stockBeforeBackfill = await db.query(
    `SELECT id,"stockQuantity" FROM "Product" WHERE id=ANY($1::text[]) ORDER BY id`,
    [[productId, ambiguousProductId]],
  );
  console.log("START Sales inventory backfill integration checks");
  const backfillPlan = await buildSaleIssueBackfillPlan(db);
  assert.ok(backfillPlan.candidates.some((entry) => entry.saleItemId === historicalItemId));
  assert.ok(
    backfillPlan.unresolved.some(
      (entry) =>
        entry.saleItemId === ambiguousItemId &&
        entry.reason === "AMBIGUOUS_NULL_PRODUCT_BRAND",
    ),
  );
  const insertedBackfill = await applySaleIssueBackfill(db, backfillPlan, userId);
  assert.ok(insertedBackfill >= 1);
  assert.equal(await applySaleIssueBackfill(db, backfillPlan, userId), 0);
  assert.deepEqual(
    (await db.query(`SELECT id,"stockQuantity" FROM "Product" WHERE id=ANY($1::text[]) ORDER BY id`, [[productId, ambiguousProductId]])).rows,
    stockBeforeBackfill.rows,
  );
  assert.equal(
    (await db.query(`SELECT count(*)::int AS count FROM "InventoryMovement" WHERE "saleItemId"=$1 AND type='SALE_ISSUE'`, [ambiguousItemId])).rows[0].count,
    0,
  );
  console.log("PASS Sales inventory backfill integration checks");

  const tombstoneSaleId = key("deleted-sale");
  const tombstoneBill = key("deleted-bill");
  console.log("START Sale deletion tombstone integration checks");
  await db.query(
    `INSERT INTO "Sale" (id,"billNumber","customerId","totalAmount","advancePayment",status,"updatedAt") VALUES ($1,$2,$3,100,0,'ACTIVE',NOW())`,
    [tombstoneSaleId, tombstoneBill, customerId],
  );
  await db.query(
    `INSERT INTO "SaleDeletionTombstone" (id,"originalSaleId","billNumber","deletedByUserId","approvedByUserId","deletionReason","originalStatus","originalTotalAmount","originalAdvancePayment","paymentCount","postedPaymentTotal","refundCount","settlementCount","writeOffHistoryPresent","inventoryCorrectionVerified","inventoryCorrectionReference","financialEligibilityEvidence","inventoryCorrectionEvidence") VALUES ($1,$2,$3,$4,$4,'Erroneous registration','ACTIVE',100,0,0,0,0,0,false,true,'INV-001','{}'::jsonb,'{}'::jsonb)`,
    [key("tombstone"), tombstoneSaleId, tombstoneBill, userId],
  );
  await db.query(`DELETE FROM "Sale" WHERE id=$1`, [tombstoneSaleId]);
  assert.equal(
    (await db.query(`SELECT count(*)::int AS count FROM "SaleDeletionTombstone" WHERE "originalSaleId"=$1`, [tombstoneSaleId])).rows[0].count,
    1,
  );
  await expectDatabaseError(
    () => db.query(`DELETE FROM "SaleDeletionTombstone" WHERE "originalSaleId"=$1`, [tombstoneSaleId]),
    "55000",
  );
  console.log("PASS Sale deletion tombstone integration checks");

  // Finish the fixture transaction before testing lock ownership with two
  // dedicated sessions. This keeps the lock test independent from all fixture
  // locks and guarantees each advisory lock is released by its owning session.
  await db.query("ROLLBACK");
  console.log("START Sale lifecycle advisory lock integration check");
  const lifecycleLockId = key("lifecycle-lock");
  const lockOwnerDb = new Client({
    connectionString: testUrlText,
    query_timeout: 5_000,
  });
  const competingDb = new Client({
    connectionString: testUrlText,
    query_timeout: 5_000,
  });
  await lockOwnerDb.connect();
  console.log("  lifecycle lock owner connected");
  await competingDb.connect();
  console.log("  lifecycle lock contender connected");
  try {
    await lockOwnerDb.query("BEGIN");
    await lockOwnerDb.query("SET LOCAL statement_timeout = '5s'");
    await lockOwnerDb.query(
      `SELECT 1 FROM pg_advisory_xact_lock(hashtext('sale-lifecycle'), hashtext($1))`,
      [lifecycleLockId],
    );
    console.log("  lifecycle lock acquired by owner");
    await competingDb.query("BEGIN");
    await competingDb.query("SET LOCAL statement_timeout = '5s'");
    assert.equal(
      (await competingDb.query(
        `SELECT pg_try_advisory_xact_lock(hashtext('sale-lifecycle'), hashtext($1)) AS acquired`,
        [lifecycleLockId],
      )).rows[0].acquired,
      false,
    );
    console.log("  lifecycle lock contention verified");
    await lockOwnerDb.query("ROLLBACK");
    assert.equal(
      (await competingDb.query(
        `SELECT pg_try_advisory_xact_lock(hashtext('sale-lifecycle'), hashtext($1)) AS acquired`,
        [lifecycleLockId],
      )).rows[0].acquired,
      true,
    );
    console.log("  lifecycle lock release verified");
    await competingDb.query("ROLLBACK");
  } finally {
    await lockOwnerDb.query("ROLLBACK").catch(() => undefined);
    await competingDb.query("ROLLBACK").catch(() => undefined);
    await lockOwnerDb.end();
    await competingDb.end();
  }
  console.log("PASS Sale lifecycle advisory lock integration check");
  console.log("PASS Sales cancellation foundation PostgreSQL constraints");
} catch (error) {
  await db.query("ROLLBACK").catch(() => undefined);
  throw error;
} finally {
  await db.end();
}
