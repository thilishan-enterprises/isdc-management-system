import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Client } from "pg";

const root = resolve("prisma/migrations");
const upgrade = "20261125230000_add_sale_settlement_revisions";
const frozen = {
  "20261124150000_add_sale_cancellation_foundation": "0a7a21e76b4e9feca44df0cb9c4c670cb56191cb119fe2f2876f82330776e8c6",
  "20261124190000_add_sale_return_evidence": "125b6e06499540ea017df4680c7203ee5be49e1ab13818532f62b2e6421de1ad",
  [upgrade]: "05ecfe29b3860bbf89e9fc25545c9d4feaa218a668611c73a74627c884479dd1",
};
function verifyHashes() {
  for (const [name, expected] of Object.entries(frozen)) {
    assert.equal(createHash("sha256").update(readFileSync(join(root, name, "migration.sql"))).digest("hex"), expected, name);
  }
}
verifyHashes();
const migrations = readdirSync(root, { withFileTypes: true }).filter((entry) => entry.isDirectory() && entry.name <= upgrade).map((entry) => entry.name).sort();
assert.equal(migrations.length, 14);
assert.equal(migrations.at(-1), upgrade);
const historical = migrations.slice(0, -1);
assert.deepEqual(historical.slice(-2), Object.keys(frozen).slice(0, 2));
const name = `isdc-settlement-upgrade-${randomBytes(6).toString("hex")}`;
const password = randomBytes(24).toString("hex");
const database = "sales_settlement_upgrade_test";
const docker = (...args) => execFileSync("docker", args, { encoding: "utf8", timeout: 60000, windowsHide: true }).trim();
const stage = mkdtempSync(join(tmpdir(), "isdc-settlement-upgrade-"));
let container;
let db;
try {
  container = docker("run", "--rm", "-d", "--name", name, "-p", "127.0.0.1::5432",
    "-e", "POSTGRES_USER=settlement_upgrade", "-e", `POSTGRES_PASSWORD=${password}`,
    "-e", `POSTGRES_DB=${database}`, "postgres:16");
  assert.match(container, /^[0-9a-f]{64}$/);
  const [identity] = JSON.parse(docker("inspect", container));
  assert.equal(identity.Name, `/${name}`);
  assert.equal(identity.Config.Image, "postgres:16");
  const bindings = identity.NetworkSettings.Ports["5432/tcp"];
  assert.equal(bindings.length, 1);
  assert.equal(bindings[0].HostIp, "127.0.0.1");
  assert.match(bindings[0].HostPort, /^\d+$/);
  const url = `postgresql://settlement_upgrade:${password}@127.0.0.1:${bindings[0].HostPort}/${database}`;
  for (let attempt = 0; attempt < 30; attempt++) {
    const candidate = new Client({ connectionString: url, connectionTimeoutMillis: 1000, query_timeout: 15000 });
    try {
      await candidate.connect();
      db = candidate;
      break;
    } catch {
      await candidate.end();
      await new Promise((done) => setTimeout(done, 250));
    }
  }
  assert.ok(db, "Disposable PostgreSQL startup timed out");
  const { rows: [server] } = await db.query("SELECT current_database() AS name, current_user AS actor, current_setting('server_version_num')::int AS version");
  assert.equal(server.name, database);
  assert.equal(server.actor, "settlement_upgrade");
  assert.ok(server.version >= 160000 && server.version < 170000);
  const stagedMigrations = join(stage, "migrations");
  mkdirSync(stagedMigrations);
  copyFileSync(join(root, "migration_lock.toml"), join(stagedMigrations, "migration_lock.toml"));
  for (const migration of historical) {
    mkdirSync(join(stagedMigrations, migration));
    copyFileSync(join(root, migration, "migration.sql"), join(stagedMigrations, migration, "migration.sql"));
  }
  copyFileSync(resolve("prisma/schema.prisma"), join(stage, "schema.prisma"));
  const config = join(stage, "prisma.config.ts");
  writeFileSync(config, 'export default { schema: "./schema.prisma", migrations: { path: "./migrations" }, datasource: { url: process.env.DATABASE_URL } };\n');
  function deploy(configPath) {
    execFileSync(process.execPath, ["node_modules/prisma/build/index.js", "migrate", "deploy", "--config", configPath], {
      env: { ...process.env, DATABASE_URL: url }, stdio: "inherit", timeout: 120000,
    });
  }
  const applied = async () => (await db.query('SELECT migration_name FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL ORDER BY migration_name')).rows.map((row) => row.migration_name);
  const tableState = async () => (await db.query(`SELECT to_regclass('"SaleSettlementRevision"') IS NOT NULL AS revisions,
    to_regclass('"SaleSettlementCommand"') IS NOT NULL AS commands`)).rows[0];
  deploy(config);
  assert.deepEqual(await applied(), historical);
  assert.deepEqual(await tableState(), { revisions: false, commands: false });
  console.log("PASS: exactly 13 historical migrations and no revision or command tables");

  await db.query(`
    INSERT INTO "User" (id,username,"passwordHash",role,"updatedAt") VALUES ('admin','synthetic','synthetic','ADMIN',NOW());
    INSERT INTO "Employee" (id,"fullName","updatedAt") VALUES ('collector','Synthetic collector',NOW());
    INSERT INTO "Customer" (id,"fullName",nic,mobile,address,"updatedAt") VALUES ('customer','Synthetic customer','299999999999','0779999999','Synthetic',NOW());
    INSERT INTO "ProductCategory" (id,name,"updatedAt") VALUES ('category','Synthetic category',NOW());
    INSERT INTO "Product" (id,name,price,"stockQuantity","categoryId","updatedAt") VALUES ('product','Synthetic product',100,10,'category',NOW());
    INSERT INTO "Brand" (id,name,"updatedAt") VALUES ('brand','Synthetic brand',NOW());
    INSERT INTO "ProductBrand" (id,"productId","brandId",price,"stockQuantity","updatedAt") VALUES ('option','product','brand',100,9,NOW());
    INSERT INTO "Sale" (id,"billNumber","customerId","totalAmount","advancePayment","updatedAt")
      SELECT 'sale-'||n,(9800+n)::text,'customer',200,20,NOW() FROM generate_series(1,7) n;
    INSERT INTO "SaleCancellation" (id,"saleId",status,reason,"requestedByUserId","approvedByUserId","approvedAt","originalSaleStatus","originalSaleUpdatedAt","grossReceivedSnapshot","updatedAt")
      SELECT 'cancel-'||n,'sale-'||n,'SETTLEMENT_PENDING','Synthetic cancellation','admin','admin',NOW(),'ACTIVE',NOW(),CASE WHEN n=2 THEN 30 ELSE 20 END,NOW() FROM generate_series(1,7) n;
    INSERT INTO "SaleCancellationSettlement" (id,"cancellationId",status,"grossReceived","approvedRetainedAmount","retentionReason","retentionApprovedByUserId","retentionApprovedAt","updatedAt")
      SELECT 'settlement-'||n,'cancel-'||n,(CASE WHEN n=7 THEN 'PENDING_REFUND' ELSE 'DRAFT' END)::"SaleSettlementStatus",
        CASE WHEN n=2 THEN 30 ELSE 20 END,CASE WHEN n IN (3,7) THEN 5 ELSE 0 END,
        CASE WHEN n IN (3,7) THEN 'Approved historical basis' END,CASE WHEN n IN (3,7) THEN 'admin' END,
        CASE WHEN n IN (3,7) THEN NOW() END,NOW() FROM generate_series(1,7) n;
    INSERT INTO "SaleRefund" (id,"settlementId",amount,method,recipient,status,"idempotencyKey","requestedByUserId","confirmedByUserId","initiatedAt","paidAt","updatedAt") VALUES
      ('refund-4','settlement-4',4,'CASH','Synthetic recipient','PLANNED','refund-4','admin',NULL,NULL,NULL,NOW()),
      ('refund-5','settlement-5',5,'CASH','Synthetic recipient','PAID','refund-5','admin','admin',NOW(),NOW(),NOW()),
      ('refund-6','settlement-6',6,'CASH','Synthetic recipient','PARTIALLY_REVERSED','refund-6','admin','admin',NOW(),NOW(),NOW());
    INSERT INTO "SaleRefundReversal" (id,"refundId",amount,reason,"idempotencyKey","reversedByUserId","approvedByUserId")
      VALUES ('reversal','refund-6',1,'Synthetic reversal','reversal','admin','admin');
    INSERT INTO "Installment" (id,"saleId","installmentNumber","dueDate","scheduledAmount","updatedAt") VALUES ('installment','sale-2',1,NOW(),180,NOW());
    INSERT INTO "CollectionBatch" (id,"collectionDate","enteredByUserId") VALUES ('batch',NOW(),'admin');
    INSERT INTO "Payment" (id,"saleId","collectionBatchId","collectedById",amount,"paymentDate","commissionAmount","updatedAt")
      VALUES ('payment','sale-2','batch','collector',10,NOW(),1,NOW());
    INSERT INTO "PaymentAllocation" (id,"paymentId","installmentId",amount) VALUES ('allocation','payment','installment',10);
    INSERT INTO "SaleItem" (id,"saleId","productId","productBrandId","productName",quantity,"unitPrice","lineTotal")
      VALUES ('item','sale-2','product','option','Synthetic product',2,100,200);
    INSERT INTO "InventoryMovement" (id,"productId","productBrandId","productNameSnapshot","productBrandIdSnapshot","brandNameSnapshot",type,direction,quantity,"saleId","saleItemId","actorUserId",reason,"originatingEventKey")
      VALUES ('issue','product','option','Synthetic product','option','Synthetic brand','SALE_ISSUE','OUT',2,'sale-2','item','admin','Synthetic issue','issue');
    INSERT INTO "SaleReturn" (id,"cancellationId","requestedByUserId","updatedAt") VALUES ('return','cancel-2','admin',NOW());
    INSERT INTO "SaleReturnPlanItem" (id,"saleReturnId","saleItemId",status,type,quantity,reason,"settlementId","approvedByUserId","approvedAt","plannedByUserId","confirmedByUserId","confirmedAt","idempotencyKey","payloadDigest","originalProductId","originalProductBrandId","originalProductName","originalBrandName","updatedAt") VALUES
      ('retained-plan','return','item','CONFIRMED','RETAINED_BY_CUSTOMER',1,'Synthetic retained goods','settlement-2','admin',NOW(),'admin','admin',NOW(),'retained-plan',repeat('a',64),'product','option','Synthetic product','Synthetic brand',NOW()),
      ('physical-plan','return','item','CONFIRMED','RETURN_EXPECTED',1,NULL,NULL,NULL,NULL,'admin','admin',NOW(),'physical-plan',repeat('b',64),'product','option','Synthetic product','Synthetic brand',NOW());
    INSERT INTO "SaleReturnDisposition" (id,"saleReturnId","saleItemId",type,quantity,reason,"settlementReference","approvedByUserId","approvedAt","planItemId","settlementId","idempotencyKey","payloadDigest","originalProductId","originalProductBrandId","originalProductName","originalBrandName","updatedAt")
      VALUES ('retained','return','item','RETAINED_BY_CUSTOMER',1,'Synthetic retained goods','synthetic-reference','admin',NOW(),'retained-plan','settlement-2','retained',repeat('a',64),'product','option','Synthetic product','Synthetic brand',NOW());
    INSERT INTO "SaleReturnReceipt" (id,"saleReturnId","receivedByUserId","receivedAt","idempotencyKey","payloadDigest") VALUES ('receipt','return','admin',NOW(),'receipt',repeat('a',64));
    INSERT INTO "SaleReturnReceiptItem" (id,"receiptId","saleItemId",quantity,"originalProductId","originalProductBrandId","originalProductName","originalBrandName","idempotencyKey","payloadDigest")
      VALUES ('receipt-item','receipt','item',1,'product','option','Synthetic product','Synthetic brand','receipt-item',repeat('a',64));
    UPDATE "SaleReturnReceipt" SET "finalizedByUserId"='admin',"finalizedAt"=NOW() WHERE id='receipt';
    INSERT INTO "SaleReturnInspection" (id,"saleReturnId","inspectedByUserId","inspectedAt","idempotencyKey","payloadDigest") VALUES ('inspection','return','admin',NOW(),'inspection',repeat('a',64));
    INSERT INTO "SaleReturnInspectionItem" (id,"inspectionId","receiptItemId",quantity,outcome,"conditionFinding","idempotencyKey","payloadDigest")
      VALUES ('inspection-item','inspection','receipt-item',1,'RESTOCKABLE','Synthetic sound item','inspection-item',repeat('a',64));
    UPDATE "SaleReturnInspection" SET "finalizedByUserId"='admin',"finalizedAt"=NOW() WHERE id='inspection';
    INSERT INTO "SaleReturnDisposition" (id,"saleReturnId","saleItemId",type,quantity,"inspectionItemId","sourceIssueMovementId","idempotencyKey","payloadDigest","originalProductId","originalProductBrandId","originalProductName","originalBrandName","updatedAt")
      VALUES ('restock','return','item','RETURNED_RESTOCKABLE',1,'inspection-item','issue','restock',repeat('a',64),'product','option','Synthetic product','Synthetic brand',NOW());
    INSERT INTO "InventoryMovement" (id,"productId","productBrandId","productNameSnapshot","productBrandIdSnapshot","brandNameSnapshot",type,direction,quantity,"saleId","saleItemId","returnDispositionId","actorUserId",reason,"originatingEventKey")
      VALUES ('stock-return','product','option','Synthetic product','option','Synthetic brand','RETURN_RESTOCK','IN',1,'sale-2','item','restock','admin','Synthetic restoration','stock-return');
  `);
  const tables = ["User", "Employee", "Customer", "CustomerPhone", "ProductCategory", "Product", "Brand", "ProductBrand", "Sale", "SaleCancellation", "SaleCancellationSettlement", "SaleRefund", "SaleRefundReversal", "Installment", "CollectionBatch", "Payment", "PaymentAllocation", "SaleItem", "InventoryMovement", "SaleReturn", "SaleReturnPlanItem", "SaleReturnDisposition", "SaleReturnReceipt", "SaleReturnReceiptItem", "SaleReturnInspection", "SaleReturnInspectionItem"];
  async function snapshot(upgraded) {
    const records = {};
    for (const table of tables) {
      const record = upgraded && table === "SaleCancellationSettlement"
        ? "to_jsonb(t) - 'currentApprovedRevisionId'" : "to_jsonb(t)";
      records[table] = (await db.query(`SELECT (${record})::text AS record FROM "${table}" t ORDER BY id`)).rows.map((row) => row.record);
    }
    return records;
  }
  const before = await snapshot(false);
  mkdirSync(join(stagedMigrations, upgrade));
  copyFileSync(join(root, upgrade, "migration.sql"), join(stagedMigrations, upgrade, "migration.sql"));
  deploy(config);
  assert.deepEqual(await applied(), migrations);
  assert.deepEqual(await tableState(), { revisions: true, commands: true });
  assert.deepEqual(await snapshot(true), before);
  const { rows: [newState] } = await db.query(`SELECT
    (SELECT count(*)::int FROM "SaleSettlementRevision") AS revisions,
    (SELECT count(*)::int FROM "SaleSettlementCommand") AS commands,
    (SELECT count(*)::int FROM "SaleCancellationSettlement" WHERE "currentApprovedRevisionId" IS NOT NULL) AS pointers`);
  assert.deepEqual(newState, { revisions: 0, commands: 0, pointers: 0 });
  console.log(`PASS: migration 14 preserved ${Object.values(before).flat().length} complete records across ${tables.length} tables; no fabricated evidence`);

  const initialize = (n) => db.query(`INSERT INTO "SaleSettlementRevision"
    (id,"settlementId","revisionNumber","advanceSnapshot","postedSnapshot","grossSnapshot","financialEvidence","financialDigest","capturedById","proposedById","updatedAt")
    VALUES ($1,$2,1,20,$3,$4,$5,$6,'admin','admin',NOW())`,
    [`revision-${n}`, `settlement-${n}`, n === 2 ? 10 : 0, n === 2 ? 30 : 20,
      JSON.stringify({ version: 1, saleId: `sale-${n}`, advance: "20.00", payments: n === 2 ? [{ id: "payment", amount: "10.00" }] : [] }), "a".repeat(64)]);
  for (const n of [1, 2]) assert.equal((await initialize(n)).rowCount, 1);
  for (const n of [3, 4, 5, 6, 7]) await assert.rejects(initialize(n), { code: "23514", message: "Invalid settlement revision initial state or predecessor" });
  assert.deepEqual(await snapshot(true), before);
  const { rows: initialized } = await db.query('SELECT "settlementId" FROM "SaleSettlementRevision" ORDER BY "settlementId"');
  assert.deepEqual(initialized.map((row) => row.settlementId), ["settlement-1", "settlement-2"]);
  console.log("PASS: both eligible drafts initialized; five unsupported historical settlements rejected");
} finally {
  try {
    await db?.end();
  } finally {
    try {
      if (container && /^[0-9a-f]{64}$/.test(container)) {
        docker("stop", container);
        assert.equal(docker("ps", "-aq", "--filter", `id=${container}`), "");
      }
    } finally {
      rmSync(stage, { recursive: true, force: true });
      verifyHashes();
    }
  }
}
