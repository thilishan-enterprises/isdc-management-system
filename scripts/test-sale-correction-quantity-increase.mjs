import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { randomBytes, randomUUID } from "node:crypto";
import Module from "node:module";
import "tsx/cjs";
import { Client } from "pg";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { isolatedDatabaseEnvironment, validateDisposableDatabaseTarget } from "./database-target-safety.mjs";

const suffix = randomBytes(6).toString("hex");
const containerName = `isdc-correction-quantity-${suffix}`;
const password = randomBytes(24).toString("hex");
const docker = (...args) => execFileSync("docker", ["--context", "desktop-linux", ...args], { encoding: "utf8", timeout: 60_000, windowsHide: true });
let container;
let pg;
let work;

function run(command, args, env, label, timeout = 180_000) {
  const result = spawnSync(command, args, { encoding: "utf8", env, timeout, windowsHide: true });
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  if (result.error) throw result.error;
  assert.equal(result.status, 0, `${label} failed.`);
}

try {
  container = docker("run", "--rm", "-d", "--name", containerName, "-p", "127.0.0.1::5432", "-e", "POSTGRES_USER=correction_test", "-e", `POSTGRES_PASSWORD=${password}`, "postgres:16").trim();
  assert.match(container, /^[a-f0-9]{64}$/);
  const [identity] = JSON.parse(docker("inspect", container));
  assert.equal(identity.Config.Image, "postgres:16");
  const binding = identity.NetworkSettings.Ports["5432/tcp"][0];
  assert.equal(binding.HostIp, "127.0.0.1");
  const baseUrl = `postgresql://correction_test:${password}@127.0.0.1:${binding.HostPort}/postgres`;
  validateDisposableDatabaseTarget(baseUrl, { expectedDatabase: "postgres", expectedPort: Number(binding.HostPort) });
  const deadline = Date.now() + 30_000;
  while (!pg && Date.now() < deadline) {
    const candidate = new Client({ connectionString: baseUrl, connectionTimeoutMillis: 1200 });
    try { await candidate.connect(); pg = candidate; }
    catch { await candidate.end().catch(() => {}); await new Promise(resolveWait => setTimeout(resolveWait, 250)); }
  }
  assert.ok(pg, "Disposable PostgreSQL 16 did not start.");
  const dbIdentity = (await pg.query("SELECT current_user AS actor,current_database() AS db,current_setting('server_version_num')::int AS version")).rows[0];
  assert.deepEqual({ actor: dbIdentity.actor, db: dbIdentity.db }, { actor: "correction_test", db: "postgres" });
  assert.ok(dbIdentity.version >= 160000 && dbIdentity.version < 170000);

  work = mkdtempSync(join(tmpdir(), "isdc-correction-quantity-"));
  const source = resolve("prisma/migrations");
  const migrations = readdirSync(source, { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => entry.name).sort();
  const target = join(work, "migrations");
  for (const migration of migrations) cpSync(join(source, migration), join(target, migration), { recursive: true });
  const config = join(work, "prisma.config.mjs");
  writeFileSync(config, `export default { schema: ${JSON.stringify(resolve("prisma/schema.prisma"))}, migrations: { path: ${JSON.stringify(target)} }, datasource: { url: process.env.DATABASE_URL } };\n`);
  const env = isolatedDatabaseEnvironment(baseUrl);
  run(process.execPath, ["node_modules/prisma/build/index.js", "migrate", "deploy", "--config", config], env, "Fresh migration through 45");

  // Seed coherent historical rows without invoking transition triggers; all
  // correction-time guards remain enabled for the operations under test.
  await pg.query("SET session_replication_role=replica");
  await pg.query(`
    INSERT INTO "User" (id,username,"passwordHash",role,"isActive","createdAt","updatedAt") VALUES ('corr-admin','corr-admin','x','ADMIN',true,NOW(),NOW());
    INSERT INTO "Employee" (id,"fullName","isActive","createdAt","updatedAt") VALUES
      ('corr-employee','Correction Salesperson',true,NOW(),NOW()),
      ('corr-replacement-employee','Replacement Salesperson',true,NOW(),NOW()),
      ('corr-brand-employee','Brand Replacement Salesperson',true,NOW(),NOW()),
      ('corr-sales-a','Salesperson A',true,NOW(),NOW()),
      ('corr-sales-b','Salesperson B',true,NOW(),NOW()),
      ('corr-sales-c','Salesperson C',true,NOW(),NOW()),
      ('corr-paid-credit-a','Paid Commission Salesperson A',true,NOW(),NOW()),
      ('corr-partial-a','Partial Payment Salesperson',true,NOW(),NOW()),
      ('corr-assumed-a','Assumed Settlement Salesperson',true,NOW(),NOW()),
      ('corr-stale-a','Stale Review Salesperson',true,NOW(),NOW()),
      ('corr-rollback-transfer-a','Rollback Transfer Salesperson',true,NOW(),NOW());
    INSERT INTO "Customer" (id,"fullName",nic,mobile,address,"createdAt","updatedAt") VALUES ('corr-customer','Correction Customer','CORR-NIC','0779000001','Fixture',NOW(),NOW());
    INSERT INTO "Product" (id,name,price,"stockQuantity","stockInitialized","knownInventoryCost","inventoryCostKnown","salesCommission","isActive","createdAt","updatedAt") VALUES
      ('corr-product-success','Success Product',100,8,true,800,true,5,true,NOW(),NOW()),
      ('corr-product-cost-layers','Cost Layers Product',100,8,true,800,true,5,true,NOW(),NOW()),
      ('corr-product-unknown-cost','Unknown Cost Product',100,8,true,0,false,5,true,NOW(),NOW()),
      ('corr-product-collection-race','Collection Race Product',100,8,true,800,true,5,true,NOW(),NOW()),
      ('corr-product-deferred','Deferred Inventory Product',100,0,false,0,false,5,true,NOW(),NOW()),
      ('corr-product-missing-source','Missing Issue Evidence Product',100,8,true,800,true,5,true,NOW(),NOW()),
      ('corr-product-stock-race','Stock Race Product',100,8,true,800,true,5,true,NOW(),NOW()),
      ('corr-product-lifecycle-race','Product Deactivation Race Product',100,8,true,800,true,5,true,NOW(),NOW()),
      ('corr-product-transfer-qty','Transfer Quantity Product',100,8,true,800,true,5,true,NOW(),NOW()),
      ('corr-product-transfer-replace-old','Transfer Replacement Original',100,8,true,800,true,5,true,NOW(),NOW()),
      ('corr-product-transfer-replace-new','Transfer Replacement New',75,10,true,1000,true,7,true,NOW(),NOW()),
      ('corr-product-stock','Stock Product',100,0,true,0,true,5,true,NOW(),NOW()),
      ('corr-product-rollback','Rollback Product',100,8,true,800,true,5,true,NOW(),NOW()),
      ('corr-product-added','Added Product',50,5,true,500,true,2,true,NOW(),NOW()),
      ('corr-product-replace-original','Replacement Original Product',100,8,true,800,true,5,true,NOW(),NOW()),
      ('corr-product-replace-stock-original','Replacement Stock Check Original',100,8,true,800,true,5,true,NOW(),NOW()),
      ('corr-product-replace-overpay-original','Replacement Overpay Original',100,8,true,800,true,5,true,NOW(),NOW()),
      ('corr-product-replacement','Replacement Product',75,10,true,1000,true,7,true,NOW(),NOW()),
      ('corr-product-replacement-history','Replacement History Product',75,10,true,1000,true,7,true,NOW(),NOW()),
      ('corr-product-variants','Variant Product',75,0,true,0,true,7,true,NOW(),NOW());
    INSERT INTO "Brand" (id,name,"isActive","catalogManaged","createdAt","updatedAt") VALUES
      ('corr-brand-old','Old Variant',true,true,NOW(),NOW()),('corr-brand-new','New Variant',true,true,NOW(),NOW());
    INSERT INTO "ProductBrand" (id,"productId","brandId",price,"stockQuantity","stockInitialized","knownInventoryCost","inventoryCostKnown","salesCommission","isActive","createdAt","updatedAt") VALUES
      ('corr-pb-old','corr-product-variants','corr-brand-old',100,8,true,800,true,5,true,NOW(),NOW()),
      ('corr-pb-new','corr-product-variants','corr-brand-new',100,10,true,1500,true,9,true,NOW(),NOW());
  `);

  const fixtureEmployees = new Map();
  await pg.query("SET session_replication_role=replica");
  async function fixture(prefix, productId, stockBeforeIssue, stockAfterIssue, productBrandId = null, employeeId = "corr-employee") {
    const saleId = `${prefix}-sale`, itemId = `${prefix}-item`, installmentId = `${prefix}-inst`;
    const now = new Date();
    await pg.query(`INSERT INTO "Sale" (id,"billNumber","customerId","salesEmployeeId","saleDate","totalAmount","advancePayment",status,"createdAt","updatedAt") VALUES ($1,$2,'corr-customer',$3,NOW(),200,0,'ACTIVE',NOW(),NOW())`, [saleId, `${prefix}-bill`, employeeId]);
    await pg.query(`INSERT INTO "SaleItem" (id,"saleId","productId","productBrandId","productName",quantity,"unitPrice","lineTotal","stockDeducted",effective) VALUES ($1,$2,$3,$4,'Fixture Product',2,100,200,true,true)`, [itemId, saleId, productId, productBrandId]);
    await pg.query(`INSERT INTO "Installment" (id,"saleId","installmentNumber","dueDate","scheduledAmount","scheduleCurrent","createdAt","updatedAt") VALUES ($1,$2,1,$3,200,true,NOW(),NOW())`, [installmentId, saleId, new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1))]);
    await pg.query(`INSERT INTO "EmployeeCommissionSource" (id,"employeeId","saleItemId","businessDate","productName",quantity,"unitCommission",amount) VALUES ($1,$2,$3,CURRENT_DATE,'Fixture Product',2,5,10)`, [`${prefix}-commission`, employeeId, itemId]);
    const previousCost = stockBeforeIssue * 100;
    const resultingCost = stockAfterIssue * 100;
    const brandNameSnapshot = productBrandId ? (await pg.query(`SELECT b.name FROM "ProductBrand" pb JOIN "Brand" b ON b.id=pb."brandId" WHERE pb.id=$1`, [productBrandId])).rows[0]?.name : null;
    await pg.query(`INSERT INTO "InventoryMovement" (id,"productId","productBrandId","productNameSnapshot","productBrandIdSnapshot","brandNameSnapshot",type,direction,quantity,"previousStock","resultingStock","businessDate","costBasis","movementCost","previousKnownCost","resultingKnownCost","previousCostKnown","resultingCostKnown","saleId","saleItemId","actorUserId",reason,"originatingEventKey") VALUES ($1,$2,$3,'Fixture Product',$3,$4,'SALE_ISSUE','OUT',2,$5,$6,CURRENT_DATE,'AVERAGE',$9,$10,$11,true,true,$7,$8,'corr-admin','Original sale issue',$12)`, [`${prefix}-issue`, productId, productBrandId, brandNameSnapshot, stockBeforeIssue, stockAfterIssue, saleId, itemId, previousCost - resultingCost, previousCost, resultingCost, `${prefix}-original-issue`]);
    fixtureEmployees.set(saleId, employeeId);
    return { saleId, itemId, installmentId, employeeId };
  }

  const success = await fixture("corr-success", "corr-product-success", 10, 8);
  await pg.query(`INSERT INTO "CollectionBatch" (id,"collectionDate","enteredByUserId",kind,"requestKey","requestDigest","createdAt") VALUES ('corr-batch',CURRENT_DATE,'corr-admin','INDIVIDUAL','00000000-0000-4000-8000-000000000101',repeat('a',64),NOW())`);
  await pg.query(`INSERT INTO "Payment" (id,"saleId","collectionBatchId","collectedById",amount,"paymentDate",status,"commissionAmount","createdAt","updatedAt") VALUES ('corr-payment',$1,'corr-batch','corr-employee',30,NOW(),'POSTED',3,NOW(),NOW())`, [success.saleId]);
  await pg.query(`INSERT INTO "PaymentAllocation" (id,"paymentId","installmentId",amount) VALUES ('corr-payment-allocation','corr-payment',$1,30)`, [success.installmentId]);
  const stockFail = await fixture("corr-stock", "corr-product-stock", 2, 0);
  const rollback = await fixture("corr-rollback", "corr-product-rollback", 10, 8);
  const replaceProduct = await fixture("corr-replace-product", "corr-product-replace-original", 10, 8, null, "corr-replacement-employee");
  const replaceBrand = await fixture("corr-replace-brand", "corr-product-variants", 10, 8, "corr-pb-old", "corr-brand-employee");
  const replaceStockFail = await fixture("corr-replace-stock-fail", "corr-product-replace-stock-original", 10, 8, null, "corr-replacement-employee");
  const replaceOverpay = await fixture("corr-replace-overpay", "corr-product-replace-overpay-original", 10, 8, null, "corr-replacement-employee");
  const rollbackReplacement = await fixture("corr-replace-rollback", "corr-product-replace-original", 10, 8, null, "corr-replacement-employee");
  const transferUnpaid = await fixture("corr-transfer-unpaid", "corr-product-added", 10, 8, null, "corr-sales-a");
  const transferConcurrent = await fixture("corr-transfer-concurrent", "corr-product-added", 10, 8, null, "corr-sales-a");
  const transferExactReceived = await fixture("corr-transfer-exact-received", "corr-product-added", 10, 8, null, "corr-sales-a");
  const terminalCancelled = await fixture("corr-terminal-cancelled", "corr-product-added", 10, 8, null, "corr-sales-a");
  const terminalWrittenOff = await fixture("corr-terminal-written-off", "corr-product-added", 10, 8, null, "corr-sales-a");
  const inconsistentBaseline = await fixture("corr-inconsistent-baseline", "corr-product-added", 10, 8, null, "corr-sales-a");
  const transferPaid = await fixture("corr-transfer-paid", "corr-product-added", 10, 8, null, "corr-paid-credit-a");
  await fixture("corr-transfer-future", "corr-product-added", 10, 8, null, "corr-paid-credit-a");
  const transferPartial = await fixture("corr-transfer-partial", "corr-product-added", 10, 8, null, "corr-partial-a");
  const transferAssumed = await fixture("corr-transfer-assumed", "corr-product-added", 10, 8, null, "corr-assumed-a");
  const transferStale = await fixture("corr-transfer-stale", "corr-product-added", 10, 8, null, "corr-stale-a");
  const transferRollback = await fixture("corr-transfer-rollback", "corr-product-transfer-qty", 10, 8, null, "corr-rollback-transfer-a");
  const transferCombinedQty = await fixture("corr-transfer-combined-qty", "corr-product-transfer-qty", 10, 8, null, "corr-sales-c");
  const transferCombinedReplace = await fixture("corr-transfer-combined-replace", "corr-product-transfer-replace-old", 10, 8, null, "corr-sales-a");
  await pg.query(`UPDATE "EmployeeCommissionSource" SET "businessDate"=CURRENT_DATE+1 WHERE id='corr-transfer-future-commission'`);
  await pg.query(`INSERT INTO "CollectionBatch" (id,"collectionDate","enteredByUserId",kind,"requestKey","requestDigest","createdAt") VALUES
    ('corr-exact-received-batch',CURRENT_DATE,'corr-admin','INDIVIDUAL','00000000-0000-4000-8000-000000000505',repeat('5',64),NOW())`);
  await pg.query(`INSERT INTO "Payment" (id,"saleId","collectionBatchId","collectedById",amount,"paymentDate",status,"commissionAmount","createdAt","updatedAt")
    VALUES ('corr-exact-received-payment',$1,'corr-exact-received-batch','corr-employee',200,NOW(),'POSTED',0,NOW(),NOW())`, [transferExactReceived.saleId]);
  await pg.query(`INSERT INTO "PaymentAllocation" (id,"paymentId","installmentId",amount) VALUES ('corr-exact-received-allocation','corr-exact-received-payment',$1,200)`, [transferExactReceived.installmentId]);
  await pg.query(`UPDATE "Sale" SET status='CANCELLED' WHERE id=$1`, [terminalCancelled.saleId]);
  await pg.query(`UPDATE "Sale" SET status='WRITTEN_OFF' WHERE id=$1`, [terminalWrittenOff.saleId]);
  await pg.query(`UPDATE "SaleItem" SET "lineTotal"=199 WHERE id=$1`, [inconsistentBaseline.itemId]);
  await pg.query(`INSERT INTO "CollectionBatch" (id,"collectionDate","enteredByUserId",kind,"requestKey","requestDigest","createdAt") VALUES ('corr-replace-overpay-batch',CURRENT_DATE,'corr-admin','INDIVIDUAL','00000000-0000-4000-8000-000000000303',repeat('b',64),NOW())`);
  await pg.query(`INSERT INTO "Payment" (id,"saleId","collectionBatchId","collectedById",amount,"paymentDate",status,"commissionAmount","createdAt","updatedAt") VALUES ('corr-replace-overpay-payment',$1,'corr-replace-overpay-batch','corr-employee',175,NOW(),'POSTED',0,NOW(),NOW())`, [replaceOverpay.saleId]);
  await pg.query(`INSERT INTO "PaymentAllocation" (id,"paymentId","installmentId",amount) VALUES ('corr-replace-overpay-allocation','corr-replace-overpay-payment',$1,175)`, [replaceOverpay.installmentId]);
  await pg.query(`INSERT INTO "Sale" (id,"billNumber","customerId","salesEmployeeId","saleDate","totalAmount","advancePayment",status,"createdAt","updatedAt") VALUES ('corr-future-sale','corr-future-bill','corr-customer','corr-employee',NOW(),200,0,'ACTIVE',NOW(),NOW())`);
  await pg.query("SET session_replication_role=replica");
  await pg.query(`INSERT INTO "SaleItem" (id,"saleId","productId","productName",quantity,"unitPrice","lineTotal","stockDeducted",effective) VALUES ('corr-future-item','corr-future-sale','corr-product-stock','Future Product',2,100,200,false,true)`);
  await pg.query(`INSERT INTO "EmployeeCommissionSource" (id,"employeeId","saleItemId","businessDate","productName",quantity,"unitCommission",amount) VALUES ('corr-future-commission','corr-employee','corr-future-item',CURRENT_DATE+1,'Future Product',2,5,10)`);
  await pg.query("SET session_replication_role=origin");
  await pg.query(`BEGIN; INSERT INTO "EmployeeCommissionPayment" (id,"employeeId",kind,"requestKey","actualDay",amount,"actorId","postedAt") VALUES ('corr-manual-commission-payment','corr-employee','MANUAL','00000000-0000-4000-8000-000000000202',CURRENT_DATE,40,'corr-admin',NOW()); INSERT INTO "EmployeeCommissionPaymentAllocation" ("paymentId","businessDate",amount) VALUES ('corr-manual-commission-payment',CURRENT_DATE,40); COMMIT;`);
  await pg.query(`BEGIN; INSERT INTO "EmployeeCommissionPayment" (id,"employeeId",kind,"requestKey","actualDay",amount,"actorId","postedAt") VALUES ('corr-transfer-actual-payment','corr-paid-credit-a','MANUAL','00000000-0000-4000-8000-000000000404',CURRENT_DATE,10,'corr-admin',NOW()); INSERT INTO "EmployeeCommissionPaymentAllocation" ("paymentId","businessDate",amount) VALUES ('corr-transfer-actual-payment',CURRENT_DATE,10); COMMIT;`);
  await pg.query(`BEGIN; INSERT INTO "EmployeeCommissionPayment" (id,"employeeId",kind,"requestKey","actualDay",amount,"actorId","postedAt") VALUES ('corr-transfer-partial-payment','corr-partial-a','MANUAL','00000000-0000-4000-8000-000000000405',CURRENT_DATE,4,'corr-admin',NOW()); INSERT INTO "EmployeeCommissionPaymentAllocation" ("paymentId","businessDate",amount) VALUES ('corr-transfer-partial-payment',CURRENT_DATE,4); COMMIT;`);
  await pg.query(`BEGIN; INSERT INTO "EmployeeCommissionPayment" (id,"employeeId",kind,"requestKey","actualDay",amount,"actorId","reason","postedAt") VALUES ('corr-transfer-assumed-payment','corr-assumed-a','AUTOMATIC','00000000-0000-4000-8000-000000000406',NULL,10,NULL,'Assumed settlement fixture',NOW()); INSERT INTO "EmployeeCommissionPaymentAllocation" ("paymentId","businessDate",amount) VALUES ('corr-transfer-assumed-payment',CURRENT_DATE,10); INSERT INTO "EmployeeCommissionDayPolicy" ("employeeId","businessDate",state,"automaticPaymentId","updatedAt") VALUES ('corr-assumed-a',CURRENT_DATE,'ASSUMED','corr-transfer-assumed-payment',NOW()); COMMIT;`);

  process.env.DATABASE_URL = baseUrl;
  process.env.NODE_ENV = "test";
  const resolveModule = Module._resolveFilename;
  Module._resolveFilename = function(request, parent, isMain, options) {
    if (request === "server-only") return resolve("node_modules/next/dist/compiled/server-only/empty.js");
    return resolveModule.call(this, request, parent, isMain, options);
  };
  const loadTs = Module.createRequire(import.meta.url);
  const { reviewSaleCorrection, applySaleCorrection } = loadTs("../src/lib/sale-correction-management.ts");
  const { prisma } = loadTs("../src/lib/prisma.ts");
  const { changeInventory, initializeInventoryCost, runInventoryCommand, InventoryError } = loadTs("../src/lib/product-inventory.ts");
  const { lockInventoryProducts } = loadTs("../src/lib/inventory-lock.ts");
  const { postCollections, readCollectionSale } = loadTs("../src/lib/collections.ts");
  const correctionDraft = (saleId, itemId, qty, requestKey = randomUUID()) => ({
    saleId, requestKey, reason: "Verified original quantity was under-recorded", expectedUpdatedAt: new Date().toISOString(), salesEmployeeId: fixtureEmployees.get(saleId) ?? "corr-employee",
    lines: [{ saleItemId: itemId, productId: saleId === success.saleId ? "corr-product-success" : saleId === stockFail.saleId ? "corr-product-stock" : "corr-product-rollback", productBrandId: null, quantity: qty, unitPrice: "100.00" }],
    monthlyAmount: "100.00", firstDueDate: "2027-01-15",
  });
  const readUpdatedAt = async saleId => (await prisma.sale.findUnique({ where: { id: saleId }, select: { updatedAt: true } })).updatedAt.toISOString();
  async function transferSalesperson(fixtureData, employeeId, reason) {
    const draft = correctionDraft(fixtureData.saleId, fixtureData.itemId, 2);
    const item = await prisma.saleItem.findUnique({ where: { id: fixtureData.itemId }, select: { productId: true, productBrandId: true } });
    draft.lines[0].productId = item.productId;
    draft.lines[0].productBrandId = item.productBrandId;
    draft.reason = reason;
    draft.expectedUpdatedAt = await readUpdatedAt(fixtureData.saleId);
    draft.salesEmployeeId = employeeId;
    const review = await reviewSaleCorrection("corr-admin", draft);
    assert.equal(review.success, true, review.success ? "" : review.error);
    const result = await applySaleCorrection("corr-admin", draft, review.value.stateDigest, review.value.payloadDigest);
    assert.equal(result.success, true, result.success ? "" : result.error);
    return { draft, review, result };
  }
  const exactReceivedDraft = correctionDraft(transferExactReceived.saleId, transferExactReceived.itemId, 2);
  exactReceivedDraft.lines[0].productId = "corr-product-added";
  exactReceivedDraft.salesEmployeeId = "corr-sales-b";
  exactReceivedDraft.reason = "Correct salesperson when exact receipts cover the sale";
  exactReceivedDraft.expectedUpdatedAt = await readUpdatedAt(transferExactReceived.saleId);
  const exactReceivedReview = await reviewSaleCorrection("corr-admin", exactReceivedDraft);
  assert.equal(exactReceivedReview.success, true, exactReceivedReview.success ? "" : exactReceivedReview.error);
  assert.equal(exactReceivedReview.value.financials.proposedOutstanding, "0.00");
  assert.equal(exactReceivedReview.value.schedule.length, 0);
  const exactReceivedPost = await applySaleCorrection("corr-admin", exactReceivedDraft, exactReceivedReview.value.stateDigest, exactReceivedReview.value.payloadDigest);
  assert.equal(exactReceivedPost.success, true, exactReceivedPost.success ? "" : exactReceivedPost.error);
  const exactReceivedState = (await pg.query(`SELECT s.status::text,s."salesEmployeeId",s."totalAmount"::text AS total,
    (SELECT sum(p.amount)::text FROM "Payment" p WHERE p."saleId"=s.id AND p.status='POSTED') AS received,
    (SELECT count(*)::int FROM "PaymentAllocation" a JOIN "Payment" p ON p.id=a."paymentId" WHERE p."saleId"=s.id) AS allocations,
    (SELECT count(*)::int FROM "Installment" WHERE "saleId"=s.id AND "scheduleCurrent") AS current_schedule,
    (SELECT count(*)::int FROM "SaleCorrection" WHERE "saleId"=s.id) AS corrections,
    (SELECT count(*)::int FROM "EmployeeCommissionSource" WHERE "saleItemId"=$2) AS sources
    FROM "Sale" s WHERE s.id=$1`, [transferExactReceived.saleId, transferExactReceived.itemId])).rows[0];
  assert.deepEqual(exactReceivedState, { status: "PAID", salesEmployeeId: "corr-sales-b", total: "200.00", received: "200.00", allocations: 1, current_schedule: 0, corrections: 1, sources: 2 });
  const paidCorrectionDraft = { ...exactReceivedDraft, requestKey: randomUUID(), expectedUpdatedAt: await readUpdatedAt(transferExactReceived.saleId), salesEmployeeId: "corr-sales-c" };
  const paidCorrectionReview = await reviewSaleCorrection("corr-admin", paidCorrectionDraft);
  assert.equal(paidCorrectionReview.success, false);
  assert.match(paidCorrectionReview.error, /active, nonterminal sales/i);
  process.stdout.write("PASS exact-receipts correction: sale transitioned to PAID with payments/allocations intact; later PAID correction was rejected\n");

  for (const [terminalFixture, status] of [[terminalCancelled, "CANCELLED"], [terminalWrittenOff, "WRITTEN_OFF"]]) {
    const terminalDraft = correctionDraft(terminalFixture.saleId, terminalFixture.itemId, 2);
    terminalDraft.lines[0].productId = "corr-product-added";
    terminalDraft.expectedUpdatedAt = await readUpdatedAt(terminalFixture.saleId);
    const terminalReview = await reviewSaleCorrection("corr-admin", terminalDraft);
    assert.equal(terminalReview.success, false);
    assert.match(terminalReview.error, /active, nonterminal sales/i);
    assert.equal((await pg.query(`SELECT count(*)::int AS n FROM "SaleCorrection" WHERE "saleId"=$1`, [terminalFixture.saleId])).rows[0].n, 0);
    assert.equal((await pg.query(`SELECT status::text FROM "Sale" WHERE id=$1`, [terminalFixture.saleId])).rows[0].status, status);
  }
  const inconsistentDraft = correctionDraft(inconsistentBaseline.saleId, inconsistentBaseline.itemId, 2);
  inconsistentDraft.lines[0].productId = "corr-product-added";
  inconsistentDraft.expectedUpdatedAt = await readUpdatedAt(inconsistentBaseline.saleId);
  const inconsistentReview = await reviewSaleCorrection("corr-admin", inconsistentDraft);
  assert.equal(inconsistentReview.success, false);
  assert.match(inconsistentReview.error, /inconsistent product arithmetic/i);
  assert.equal((await pg.query(`SELECT count(*)::int AS n FROM "SaleCorrection" WHERE "saleId"=$1`, [inconsistentBaseline.saleId])).rows[0].n, 0);
  process.stdout.write("PASS financial protections: cancelled/written-off and paid sales rejected; inconsistent line arithmetic blocks review\n");

  const staleCommissionDraft = correctionDraft(transferStale.saleId, transferStale.itemId, 2);
  const staleCommissionItem = await prisma.saleItem.findUnique({ where: { id: transferStale.itemId }, select: { productId: true, productBrandId: true } });
  staleCommissionDraft.lines[0].productId = staleCommissionItem.productId;
  staleCommissionDraft.lines[0].productBrandId = staleCommissionItem.productBrandId;
  staleCommissionDraft.salesEmployeeId = "corr-sales-b";
  staleCommissionDraft.reason = "Reject review stale after commission payment";
  staleCommissionDraft.expectedUpdatedAt = await readUpdatedAt(transferStale.saleId);
  const staleCommissionReview = await reviewSaleCorrection("corr-admin", staleCommissionDraft);
  assert.equal(staleCommissionReview.success, true, staleCommissionReview.success ? "" : staleCommissionReview.error);
  await pg.query(`BEGIN; INSERT INTO "EmployeeCommissionPayment" (id,"employeeId",kind,"requestKey","actualDay",amount,"actorId","postedAt") VALUES ('corr-stale-commission-payment','corr-stale-a','MANUAL','00000000-0000-4000-8000-000000000407',CURRENT_DATE,1,'corr-admin',NOW()); INSERT INTO "EmployeeCommissionPaymentAllocation" ("paymentId","businessDate",amount) VALUES ('corr-stale-commission-payment',CURRENT_DATE,1); COMMIT;`);
  const staleCommissionApply = await applySaleCorrection("corr-admin", staleCommissionDraft, staleCommissionReview.value.stateDigest, staleCommissionReview.value.payloadDigest);
  assert.equal(staleCommissionApply.success, false);
  assert.match(staleCommissionApply.error, /changed after review/i);
  assert.equal((await pg.query(`SELECT count(*)::int AS count FROM "SaleCorrection" WHERE "saleId"=$1`, [transferStale.saleId])).rows[0].count, 0);
  assert.equal((await pg.query(`SELECT "salesEmployeeId" FROM "Sale" WHERE id=$1`, [transferStale.saleId])).rows[0].salesEmployeeId, "corr-stale-a");
  process.stdout.write("PASS stale review after commission payment: changed employee balance rejects posting without changing sale attribution\n");

  const rollbackTransferDraft = correctionDraft(transferRollback.saleId, transferRollback.itemId, 3);
  rollbackTransferDraft.lines[0].productId = "corr-product-transfer-qty";
  rollbackTransferDraft.salesEmployeeId = "corr-sales-b";
  rollbackTransferDraft.reason = "Inject failure after source adjustment during combined quantity and salesman correction";
  rollbackTransferDraft.expectedUpdatedAt = await readUpdatedAt(transferRollback.saleId);
  const rollbackTransferReview = await reviewSaleCorrection("corr-admin", rollbackTransferDraft);
  assert.equal(rollbackTransferReview.success, true, rollbackTransferReview.success ? "" : rollbackTransferReview.error);
  await pg.query(`CREATE FUNCTION public.test_fail_salesperson_source() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW."saleItemId"='corr-transfer-rollback-item' AND NEW."employeeId"='corr-sales-b' THEN RAISE EXCEPTION 'injected corrected source failure' USING ERRCODE='P0001'; END IF; RETURN NEW; END $$; CREATE TRIGGER zz_test_fail_salesperson_source BEFORE INSERT ON public."EmployeeCommissionSource" FOR EACH ROW EXECUTE FUNCTION public.test_fail_salesperson_source()`);
  const rollbackTransferBefore = await pg.query(`SELECT s."salesEmployeeId",s."totalAmount"::text AS total,p."stockQuantity",(SELECT count(*)::int FROM "SaleCorrection" WHERE "saleId"=s.id) AS corrections,(SELECT count(*)::int FROM "EmployeeCommissionAdjustment" a JOIN "EmployeeCommissionSource" cs ON cs.id=a."sourceId" WHERE cs."saleItemId"=$2) AS adjustments,(SELECT count(*)::int FROM "InventoryMovement" WHERE "saleId"=s.id AND type='SALE_CORRECTION') AS movements FROM "Sale" s JOIN "Product" p ON p.id='corr-product-transfer-qty' WHERE s.id=$1`, [transferRollback.saleId, transferRollback.itemId]);
  const rollbackTransferResult = await applySaleCorrection("corr-admin", rollbackTransferDraft, rollbackTransferReview.value.stateDigest, rollbackTransferReview.value.payloadDigest);
  assert.equal(rollbackTransferResult.success, false);
  await pg.query(`DROP TRIGGER zz_test_fail_salesperson_source ON public."EmployeeCommissionSource"; DROP FUNCTION public.test_fail_salesperson_source()`);
  const rollbackTransferAfter = await pg.query(`SELECT s."salesEmployeeId",s."totalAmount"::text AS total,p."stockQuantity",(SELECT count(*)::int FROM "SaleCorrection" WHERE "saleId"=s.id) AS corrections,(SELECT count(*)::int FROM "EmployeeCommissionAdjustment" a JOIN "EmployeeCommissionSource" cs ON cs.id=a."sourceId" WHERE cs."saleItemId"=$2) AS adjustments,(SELECT count(*)::int FROM "InventoryMovement" WHERE "saleId"=s.id AND type='SALE_CORRECTION') AS movements FROM "Sale" s JOIN "Product" p ON p.id='corr-product-transfer-qty' WHERE s.id=$1`, [transferRollback.saleId, transferRollback.itemId]);
  assert.deepEqual(rollbackTransferAfter.rows, rollbackTransferBefore.rows);
  assert.equal((await pg.query(`SELECT count(*)::int AS count FROM "EmployeeCommissionSource" WHERE "saleItemId"=$1`, [transferRollback.itemId])).rows[0].count, 1);
  process.stdout.write("PASS injected corrected-source failure: prior entitlement adjustment, inventory, cost, schedule and sale attribution all rolled back\n");

  const unpaidTransfer = await transferSalesperson(transferUnpaid, "corr-sales-b", "Correct original salesperson before commission payment");
  assert.match(unpaidTransfer.review.value.commissionImpact, /10\.00.*0\.00/);
  let transferState = (await pg.query(`SELECT s."salesEmployeeId",(SELECT count(*)::int FROM "EmployeeCommissionSource" WHERE "saleItemId"=$2) AS sources,(SELECT amount::text FROM "EmployeeCommissionSource" WHERE id='corr-transfer-unpaid-commission') AS original_amount,(SELECT amount::text FROM "EmployeeCommissionAdjustment" WHERE "correctionId"=$3 ORDER BY revision DESC LIMIT 1) AS original_corrected,(SELECT "amount"::text FROM "EmployeeCommissionSource" WHERE "saleItemId"=$2 AND "employeeId"='corr-sales-b') AS corrected_amount FROM "Sale" s WHERE s.id=$1`, [transferUnpaid.saleId, transferUnpaid.itemId, unpaidTransfer.result.value.correctionId])).rows[0];
  assert.deepEqual(transferState, { salesEmployeeId: "corr-sales-b", sources: 2, original_amount: "10.00", original_corrected: "0.00", corrected_amount: "10.00" });
  process.stdout.write("PASS salesperson correction before commission payment: immutable original source adjusted to zero and corrected employee entitlement persisted\n");

  const concurrentDraftA = correctionDraft(transferConcurrent.saleId, transferConcurrent.itemId, 2);
  concurrentDraftA.reason = "Concurrent correction candidate A";
  concurrentDraftA.lines[0].productId = "corr-product-added";
  concurrentDraftA.salesEmployeeId = "corr-sales-b";
  concurrentDraftA.expectedUpdatedAt = await readUpdatedAt(transferConcurrent.saleId);
  const concurrentDraftB = { ...concurrentDraftA, requestKey: randomUUID(), reason: "Concurrent correction candidate B", salesEmployeeId: "corr-sales-c" };
  const [concurrentReviewA, concurrentReviewB] = await Promise.all([
    reviewSaleCorrection("corr-admin", concurrentDraftA), reviewSaleCorrection("corr-admin", concurrentDraftB),
  ]);
  assert.equal(concurrentReviewA.success, true, concurrentReviewA.success ? "" : concurrentReviewA.error);
  assert.equal(concurrentReviewB.success, true, concurrentReviewB.success ? "" : concurrentReviewB.error);
  const concurrentPosts = await Promise.all([
    applySaleCorrection("corr-admin", concurrentDraftA, concurrentReviewA.value.stateDigest, concurrentReviewA.value.payloadDigest),
    applySaleCorrection("corr-admin", concurrentDraftB, concurrentReviewB.value.stateDigest, concurrentReviewB.value.payloadDigest),
  ]);
  assert.equal(concurrentPosts.filter((result) => result.success).length, 1);
  assert.equal(concurrentPosts.filter((result) => !result.success).length, 1);
  const concurrentPersisted = (await pg.query(`SELECT s."salesEmployeeId",
    (SELECT count(*)::int FROM "SaleCorrection" WHERE "saleId"=s.id) AS corrections,
    (SELECT count(*)::int FROM "EmployeeCommissionSource" WHERE "saleItemId"=$2) AS sources,
    (SELECT count(*)::int FROM "EmployeeCommissionAdjustment" a JOIN "EmployeeCommissionSource" cs ON cs.id=a."sourceId" WHERE cs."saleItemId"=$2 AND a."correctionId" IN (SELECT id FROM "SaleCorrection" WHERE "saleId"=s.id)) AS adjustments
    FROM "Sale" s WHERE s.id=$1`, [transferConcurrent.saleId, transferConcurrent.itemId])).rows[0];
  assert.ok(["corr-sales-b", "corr-sales-c"].includes(concurrentPersisted.salesEmployeeId));
  assert.deepEqual({ corrections: concurrentPersisted.corrections, sources: concurrentPersisted.sources, adjustments: concurrentPersisted.adjustments },
    { corrections: 1, sources: 2, adjustments: 1 });
  process.stdout.write("PASS concurrent reviewed corrections: exactly one committed; stale competitor created no duplicate sources, adjustments or correction history\n");

  const paidTransfer = await transferSalesperson(transferPaid, "corr-sales-b", "Correct salesperson after actual commission payment");
  assert.match(paidTransfer.review.value.commissionImpact, /confirmed commission paid 10\.00/);
  assert.match(paidTransfer.review.value.commissionImpact, /assumed settlement 0\.00/);
  transferState = (await pg.query(`SELECT s."salesEmployeeId",(SELECT amount::text FROM "EmployeeCommissionPayment" WHERE id='corr-transfer-actual-payment') AS actual_payment,(SELECT count(*)::int FROM "EmployeeCommissionPayment" WHERE "employeeId"='corr-paid-credit-a' AND kind='CREDIT') AS credits,(SELECT count(*)::int FROM "EmployeeCommissionPaymentAllocation" a JOIN "EmployeeCommissionPayment" p ON p.id=a."paymentId" WHERE p."employeeId"='corr-paid-credit-a' AND p.kind='CREDIT' AND a.amount<0) AS credit_from_allocations,(SELECT amount::text FROM "EmployeeCommissionSource" WHERE "saleItemId"=$2 AND "employeeId"='corr-sales-b') AS corrected_entitlement FROM "Sale" s WHERE s.id=$1`, [transferPaid.saleId, transferPaid.itemId])).rows[0];
  assert.deepEqual(transferState, { salesEmployeeId: "corr-sales-b", actual_payment: "10.00", credits: 1, credit_from_allocations: 1, corrected_entitlement: "10.00" });
  await transferSalesperson(transferPaid, "corr-sales-c", "Successive salesperson correction to employee C");
  await transferSalesperson(transferPaid, "corr-paid-credit-a", "Return salesperson attribution to employee A");
  transferState = (await pg.query(`SELECT s."salesEmployeeId",(SELECT count(*)::int FROM "EmployeeCommissionSource" WHERE "saleItemId"=$2) AS sources,(SELECT count(*)::int FROM "EmployeeCommissionAdjustment" a JOIN "EmployeeCommissionSource" cs ON cs.id=a."sourceId" WHERE a."correctionId" IN (SELECT id FROM "SaleCorrection" WHERE "saleId"=s.id) AND a.amount=0) AS zeroed_sources,(SELECT amount::text FROM "EmployeeCommissionPayment" WHERE id='corr-transfer-actual-payment') AS actual_payment,(SELECT count(*)::int FROM "SaleCorrection" WHERE "saleId"=s.id) AS corrections FROM "Sale" s WHERE s.id=$1`, [transferPaid.saleId, transferPaid.itemId])).rows[0];
  assert.deepEqual(transferState, { salesEmployeeId: "corr-paid-credit-a", sources: 4, zeroed_sources: 3, actual_payment: "10.00", corrections: 3 });
  process.stdout.write("PASS successive salesperson corrections A→B→C→A: source history, incremental adjustments, forward credit and actual payment preserved\n");

  const partialTransfer = await transferSalesperson(transferPartial, "corr-sales-b", "Correct salesperson after partial actual commission payment");
  assert.match(partialTransfer.review.value.commissionImpact, /confirmed commission paid 4\.00/);
  transferState = (await pg.query(`SELECT s."salesEmployeeId",(SELECT amount::text FROM "EmployeeCommissionPayment" WHERE id='corr-transfer-partial-payment') AS actual_payment,(SELECT count(*)::int FROM "EmployeeCommissionPayment" WHERE "employeeId"='corr-partial-a' AND kind='CREDIT') AS credits,(SELECT amount::text FROM "EmployeeCommissionSource" WHERE "saleItemId"=$2 AND "employeeId"='corr-sales-b') AS corrected_entitlement FROM "Sale" s WHERE s.id=$1`, [transferPartial.saleId, transferPartial.itemId])).rows[0];
  assert.deepEqual(transferState, { salesEmployeeId: "corr-sales-b", actual_payment: "4.00", credits: 0, corrected_entitlement: "10.00" });
  process.stdout.write("PASS salesperson correction after partial actual commission payment: original payment preserved and no fabricated recovery recorded\n");

  const assumedTransfer = await transferSalesperson(transferAssumed, "corr-sales-c", "Correct salesperson after assumed commission settlement");
  assert.match(assumedTransfer.review.value.commissionImpact, /assumed settlement 10\.00/);
  transferState = (await pg.query(`SELECT s."salesEmployeeId",(SELECT amount::text FROM "EmployeeCommissionPayment" WHERE id='corr-transfer-assumed-payment') AS assumed_payment,(SELECT count(*)::int FROM "EmployeeCommissionPayment" WHERE "employeeId"='corr-assumed-a' AND kind='REVERSE_ASSUMPTION') AS reversals,(SELECT amount::text FROM "EmployeeCommissionPayment" WHERE "employeeId"='corr-assumed-a' AND kind='REVERSE_ASSUMPTION' ORDER BY "postedAt" DESC LIMIT 1) AS reversal_amount,(SELECT count(*)::int FROM "EmployeeCommissionPayment" WHERE "employeeId"='corr-assumed-a' AND kind='MANUAL') AS actual_payments FROM "Sale" s WHERE s.id=$1`, [transferAssumed.saleId])).rows[0];
  assert.deepEqual(transferState, { salesEmployeeId: "corr-sales-c", assumed_payment: "10.00", reversals: 1, reversal_amount: "-10.00", actual_payments: 0 });
  process.stdout.write("PASS salesperson correction after assumed settlement: assumed payment retained and reversed separately from confirmed cash payment\n");

  const combinedQuantityDraft = correctionDraft(transferCombinedQty.saleId, transferCombinedQty.itemId, 3);
  combinedQuantityDraft.lines[0].productId = "corr-product-transfer-qty";
  combinedQuantityDraft.salesEmployeeId = "corr-sales-b";
  combinedQuantityDraft.reason = "Correct salesperson and under-recorded quantity and price";
  combinedQuantityDraft.expectedUpdatedAt = await readUpdatedAt(transferCombinedQty.saleId);
  combinedQuantityDraft.lines[0].unitPrice = "110.00";
  combinedQuantityDraft.monthlyAmount = "100.00";
  combinedQuantityDraft.firstDueDate = "2027-02-15";
  const combinedQuantityReview = await reviewSaleCorrection("corr-admin", combinedQuantityDraft);
  assert.equal(combinedQuantityReview.success, true, combinedQuantityReview.success ? "" : combinedQuantityReview.error);
  const combinedQuantityResult = await applySaleCorrection("corr-admin", combinedQuantityDraft, combinedQuantityReview.value.stateDigest, combinedQuantityReview.value.payloadDigest);
  assert.equal(combinedQuantityResult.success, true, combinedQuantityResult.success ? "" : combinedQuantityResult.error);
  transferState = (await pg.query(`SELECT s."salesEmployeeId",s."totalAmount"::text AS total,i.quantity,i."unitPrice"::text AS price,(SELECT amount::text FROM "EmployeeCommissionSource" WHERE "saleItemId"=i.id AND "employeeId"='corr-sales-b') AS entitlement,(SELECT sum("scheduledAmount")::text FROM "Installment" WHERE "saleId"=s.id AND "scheduleCurrent") AS schedule_total,(SELECT count(*)::int FROM "InventoryMovement" WHERE "saleId"=s.id AND "correctionId"=$2 AND direction='OUT') AS issues FROM "Sale" s JOIN "SaleItem" i ON i."saleId"=s.id AND i.effective WHERE s.id=$1`, [transferCombinedQty.saleId, combinedQuantityResult.value.correctionId])).rows[0];
  assert.deepEqual(transferState, { salesEmployeeId: "corr-sales-b", total: "330.00", quantity: 3, price: "110.00", entitlement: "15.00", schedule_total: "330.00", issues: 1 });
  process.stdout.write("PASS combined salesperson, quantity increase, selling price and installment schedule correction: inventory and corrected historical commission basis persisted atomically\n");

  const combinedReplacementDraft = correctionDraft(transferCombinedReplace.saleId, transferCombinedReplace.itemId, 2);
  combinedReplacementDraft.lines[0] = { ...combinedReplacementDraft.lines[0], productId: "corr-product-transfer-replace-new", productBrandId: null, unitPrice: "75.00" };
  combinedReplacementDraft.salesEmployeeId = "corr-sales-b";
  combinedReplacementDraft.reason = "Correct salesperson and replace incorrectly recorded product";
  combinedReplacementDraft.expectedUpdatedAt = await readUpdatedAt(transferCombinedReplace.saleId);
  combinedReplacementDraft.inventoryRecordingErrorConfirmed = true;
  const combinedReplacementReview = await reviewSaleCorrection("corr-admin", combinedReplacementDraft);
  assert.equal(combinedReplacementReview.success, true, combinedReplacementReview.success ? "" : combinedReplacementReview.error);
  const combinedReplacementResult = await applySaleCorrection("corr-admin", combinedReplacementDraft, combinedReplacementReview.value.stateDigest, combinedReplacementReview.value.payloadDigest);
  assert.equal(combinedReplacementResult.success, true, combinedReplacementResult.success ? "" : combinedReplacementResult.error);
  transferState = (await pg.query(`SELECT s."salesEmployeeId",s."totalAmount"::text AS total,old.effective AS old_effective,new."productId" AS new_product,(SELECT count(*)::int FROM "EmployeeCommissionAdjustment" WHERE "correctionId"=$2 AND amount=0) AS entitlement_zeros,(SELECT count(*)::int FROM "InventoryMovement" WHERE "correctionId"=$2 AND direction='IN') AS restores,(SELECT count(*)::int FROM "InventoryMovement" WHERE "correctionId"=$2 AND direction='OUT') AS issues,(SELECT "stockQuantity" FROM "Product" WHERE id='corr-product-transfer-replace-old') AS original_stock,(SELECT "stockQuantity" FROM "Product" WHERE id='corr-product-transfer-replace-new') AS replacement_stock FROM "Sale" s JOIN "SaleItem" old ON old.id=$3 JOIN "SaleItem" new ON new."saleId"=s.id AND new.effective WHERE s.id=$1`, [transferCombinedReplace.saleId, combinedReplacementResult.value.correctionId, transferCombinedReplace.itemId])).rows[0];
  assert.deepEqual(transferState, { salesEmployeeId: "corr-sales-b", total: "150.00", old_effective: false, new_product: "corr-product-transfer-replace-new", entitlement_zeros: 1, restores: 1, issues: 1, original_stock: 10, replacement_stock: 8 });
  assert.equal((await pg.query(`SELECT amount::text FROM "EmployeeCommissionSource" WHERE "saleItemId"=(SELECT id FROM "SaleItem" WHERE "saleId"=$1 AND effective)`, [transferCombinedReplace.saleId])).rows[0].amount, "14.00");
  process.stdout.write("PASS combined salesperson and product replacement: original entitlement, replacement commission, inventory restoration/issue and sale attribution persisted atomically\n");

  const successDraft = correctionDraft(success.saleId, success.itemId, 3);
  successDraft.expectedUpdatedAt = await readUpdatedAt(success.saleId);
  const reviewed = await reviewSaleCorrection("corr-admin", successDraft);
  assert.equal(reviewed.success, true, reviewed.success ? "" : reviewed.error);
  assert.match(reviewed.value.inventoryImpact, /issue 1/);
  assert.match(reviewed.value.commissionImpact, /10\.00 → 15\.00/);
  const posted = await applySaleCorrection("corr-admin", successDraft, reviewed.value.stateDigest, reviewed.value.payloadDigest);
  assert.equal(posted.success, true, posted.success ? "" : posted.error);
  const replay = await applySaleCorrection("corr-admin", successDraft, reviewed.value.stateDigest, reviewed.value.payloadDigest);
  assert.deepEqual(replay, posted, "An exact correction replay must return the recorded result.");
  const changedReplayDraft = { ...successDraft, lines: [{ ...successDraft.lines[0], quantity: 4 }] };
  const changedReplay = await applySaleCorrection("corr-admin", changedReplayDraft, reviewed.value.stateDigest, reviewed.value.payloadDigest);
  assert.equal(changedReplay.success, false);
  assert.match(changedReplay.error, /payload changed/i);
  process.stdout.write("PASS correction idempotency: exact replay returned original result and changed-payload replay was rejected\n");

  const successState = (await pg.query(`SELECT s."totalAmount"::text AS total,s.status,i.quantity,i."lineTotal"::text AS line,p."stockQuantity",p."knownInventoryCost"::text AS cost,(SELECT count(*)::int FROM "InventoryMovement" m WHERE m."correctionId"=c.id AND m.type='SALE_CORRECTION') AS movements,(SELECT count(*)::int FROM "EmployeeCommissionAdjustment" a WHERE a."correctionId"=c.id AND a."sourceType"='SALES') AS adjustments,(SELECT count(*)::int FROM "PaymentAllocation" WHERE "paymentId"='corr-payment') AS allocations,(SELECT amount::text FROM "Payment" WHERE id='corr-payment') AS payment FROM "Sale" s JOIN "SaleItem" i ON i."saleId"=s.id JOIN "Product" p ON p.id=i."productId" JOIN "SaleCorrection" c ON c."saleId"=s.id WHERE s.id=$1`, [success.saleId])).rows[0];
  assert.deepEqual(successState, { total: "300.00", status: "ACTIVE", quantity: 3, line: "300.00", stockQuantity: 7, cost: "700.00", movements: 1, adjustments: 1, allocations: 1, payment: "30.00" });
  const schedule = await pg.query(`SELECT "installmentNumber","scheduledAmount"::text AS amount FROM "Installment" WHERE "saleId"=$1 AND "scheduleCurrent" ORDER BY "installmentNumber"`, [success.saleId]);
  assert.deepEqual(schedule.rows, [{ installmentNumber: 2, amount: "100.00" }, { installmentNumber: 3, amount: "100.00" }, { installmentNumber: 4, amount: "70.00" }]);
  process.stdout.write("PASS quantity increase: sale total, effective quantity, moving-average stock cost, linked issue, commission delta, schedule, and historical payment allocation preserved\n");

  const successiveDraft = correctionDraft(success.saleId, success.itemId, 4);
  successiveDraft.expectedUpdatedAt = await readUpdatedAt(success.saleId);
  const successiveReview = await reviewSaleCorrection("corr-admin", successiveDraft);
  assert.equal(successiveReview.success, true, successiveReview.success ? "" : successiveReview.error);
  const successivePost = await applySaleCorrection("corr-admin", successiveDraft, successiveReview.value.stateDigest, successiveReview.value.payloadDigest);
  assert.equal(successivePost.success, true, successivePost.success ? "" : successivePost.error);
  const successiveState = (await pg.query(`SELECT s."totalAmount"::text AS total,i.quantity,p."stockQuantity",p."knownInventoryCost"::text AS cost,(SELECT count(*)::int FROM "InventoryMovement" WHERE "saleId"=s.id AND type='SALE_CORRECTION') AS movements,(SELECT count(*)::int FROM "EmployeeCommissionAdjustment" WHERE "correctionId" IN (SELECT id FROM "SaleCorrection" WHERE "saleId"=s.id)) AS adjustments,(SELECT a.amount::text FROM "EmployeeCommissionAdjustment" a JOIN "EmployeeCommissionSource" cs ON cs.id=a."sourceId" WHERE cs."saleItemId"=i.id ORDER BY a.revision DESC LIMIT 1) AS entitlement FROM "Sale" s JOIN "SaleItem" i ON i."saleId"=s.id JOIN "Product" p ON p.id=i."productId" WHERE s.id=$1`, [success.saleId])).rows[0];
  assert.deepEqual(successiveState, { total: "400.00", quantity: 4, stockQuantity: 6, cost: "600.00", movements: 2, adjustments: 2, entitlement: "20.00" });
  assert.equal((await pg.query(`SELECT count(*)::int AS count FROM "PaymentAllocation" WHERE "paymentId"='corr-payment'`)).rows[0].count, 1);
  process.stdout.write("PASS successive quantity increase: latest stock and commission state used; source entitlement was not duplicated\n");

  const priceOnlyDraft = correctionDraft(success.saleId, success.itemId, 4);
  priceOnlyDraft.lines[0].unitPrice = "110.00";
  priceOnlyDraft.expectedUpdatedAt = await readUpdatedAt(success.saleId);
  const priceReview = await reviewSaleCorrection("corr-admin", priceOnlyDraft);
  assert.equal(priceReview.success, true, priceReview.success ? "" : priceReview.error);
  const pricePost = await applySaleCorrection("corr-admin", priceOnlyDraft, priceReview.value.stateDigest, priceReview.value.payloadDigest);
  assert.equal(pricePost.success, true, pricePost.success ? "" : pricePost.error);
  const priceState = (await pg.query(`SELECT s."totalAmount"::text AS total,i.quantity,i."unitPrice"::text AS price,p."stockQuantity",p."knownInventoryCost"::text AS cost,(SELECT count(*)::int FROM "InventoryMovement" WHERE "saleId"=s.id AND type='SALE_CORRECTION') AS movements,(SELECT count(*)::int FROM "EmployeeCommissionAdjustment" WHERE "correctionId" IN (SELECT id FROM "SaleCorrection" WHERE "saleId"=s.id)) AS adjustments FROM "Sale" s JOIN "SaleItem" i ON i."saleId"=s.id JOIN "Product" p ON p.id=i."productId" WHERE s.id=$1`, [success.saleId])).rows[0];
  assert.deepEqual(priceState, { total: "440.00", quantity: 4, price: "110.00", stockQuantity: 6, cost: "600.00", movements: 2, adjustments: 2 });
  process.stdout.write("PASS price-only correction: selling price changed without inventory or commission mutations\n");

  const decreaseDraft = correctionDraft(success.saleId, success.itemId, 3);
  decreaseDraft.lines[0].unitPrice = "110.00";
  decreaseDraft.expectedUpdatedAt = await readUpdatedAt(success.saleId);
  const unconfirmedDecrease = await reviewSaleCorrection("corr-admin", decreaseDraft);
  assert.equal(unconfirmedDecrease.success, false);
  assert.match(unconfirmedDecrease.error, /original sale quantity was recorded incorrectly/);
  decreaseDraft.inventoryRecordingErrorConfirmed = true;
  const decreaseReview = await reviewSaleCorrection("corr-admin", decreaseDraft);
  assert.equal(decreaseReview.success, true, decreaseReview.success ? "" : decreaseReview.error);
  assert.match(decreaseReview.value.inventoryImpact, /restore 1/);
  assert.match(decreaseReview.value.commissionImpact, /20\.00 .* 15\.00/);
  const decreasePost = await applySaleCorrection("corr-admin", decreaseDraft, decreaseReview.value.stateDigest, decreaseReview.value.payloadDigest);
  assert.equal(decreasePost.success, true, decreasePost.success ? "" : decreasePost.error);
  const decreaseState = (await pg.query(`SELECT s."totalAmount"::text AS total,i.quantity,i."lineTotal"::text AS line,p."stockQuantity",p."knownInventoryCost"::text AS cost,(SELECT count(*)::int FROM "InventoryMovement" WHERE "saleId"=s.id AND type='SALE_CORRECTION') AS movements,(SELECT count(*)::int FROM "EmployeeCommissionAdjustment" WHERE "correctionId" IN (SELECT id FROM "SaleCorrection" WHERE "saleId"=s.id)) AS adjustments,(SELECT count(*)::int FROM "EmployeeCommissionPayment" WHERE "employeeId"='corr-employee' AND kind='CREDIT') AS credits,(SELECT count(*)::int FROM "PaymentAllocation" WHERE "paymentId"='corr-payment') AS customer_allocations,(SELECT amount::text FROM "Payment" WHERE id='corr-payment') AS customer_payment,(SELECT amount::text FROM "EmployeeCommissionPayment" WHERE id='corr-manual-commission-payment') AS commission_payment FROM "Sale" s JOIN "SaleItem" i ON i."saleId"=s.id JOIN "Product" p ON p.id=i."productId" WHERE s.id=$1`, [success.saleId])).rows[0];
  assert.deepEqual(decreaseState, { total: "330.00", quantity: 3, line: "330.00", stockQuantity: 7, cost: "700.00", movements: 3, adjustments: 3, credits: 1, customer_allocations: 1, customer_payment: "30.00", commission_payment: "40.00" });
  const restoration = (await pg.query(`SELECT m."sourceMovementId",src.type AS "sourceType",m.quantity,m."movementCost"::text AS cost,m."previousStock",m."resultingStock" FROM "InventoryMovement" m JOIN "InventoryMovement" src ON src.id=m."sourceMovementId" WHERE m."saleId"=$1 AND m.direction='IN' AND m.type='SALE_CORRECTION'`, [success.saleId])).rows[0];
  assert.deepEqual({ quantity: restoration.quantity, cost: restoration.cost, previousStock: restoration.previousStock, resultingStock: restoration.resultingStock }, { quantity: 1, cost: "100.00", previousStock: 6, resultingStock: 7 });
  assert.equal(restoration.sourceType, 'SALE_CORRECTION');
  assert.ok(restoration.sourceMovementId);
  const employeeCredits = await pg.query(`SELECT a."businessDate"::text AS day,a.amount::text AS amount FROM "EmployeeCommissionPaymentAllocation" a WHERE a."paymentId" IN (SELECT id FROM "EmployeeCommissionPayment" WHERE kind='CREDIT' AND "employeeId"='corr-employee') ORDER BY a."businessDate",a.amount`);
  assert.deepEqual(employeeCredits.rows.map((row) => row.amount), ["-5.00", "5.00"]);
  assert.equal((await pg.query(`SELECT count(*)::int AS count FROM "EmployeeCommissionPayment" WHERE kind='CREDIT' AND "employeeId"='corr-employee'`)).rows[0].count, 1);
  process.stdout.write("PASS verified quantity decrease: exact source cost restored; paid commission retained and overpayment credited forward\n");

  // Coherent weighted-cost history: synthetic setup is limited to the original
  // issue. Receipt, correction issues and restorations use their real services.
  await pg.query("SET session_replication_role=replica");
  const costLayers = await fixture("corr-cost-layers", "corr-product-cost-layers", 10, 8);
  await pg.query("SET session_replication_role=origin");
  async function postCostCorrection(quantity, confirmed = false) {
    const draft = correctionDraft(costLayers.saleId, costLayers.itemId, quantity);
    draft.lines[0].productId = "corr-product-cost-layers";
    draft.expectedUpdatedAt = await readUpdatedAt(costLayers.saleId);
    draft.inventoryRecordingErrorConfirmed = confirmed;
    draft.reason = "Correct recorded sale quantity against verified stock and cost evidence";
    const reviewed = await reviewSaleCorrection("corr-admin", draft);
    assert.equal(reviewed.success, true, reviewed.success ? "" : reviewed.error);
    const posted = await applySaleCorrection("corr-admin", draft, reviewed.value.stateDigest, reviewed.value.payloadDigest);
    assert.equal(posted.success, true, posted.success ? "" : posted.error);
    return posted.value;
  }
  await postCostCorrection(3);
  assert.deepEqual((await pg.query(`SELECT "stockQuantity", "knownInventoryCost"::text AS value FROM "Product" WHERE id='corr-product-cost-layers'`)).rows[0],
    { stockQuantity: 7, value: "700.00" });
  const receiptItem = await prisma.product.findUniqueOrThrow({ where: { id: "corr-product-cost-layers" }, select: { stockQuantity: true, updatedAt: true } });
  const receiptCommand = { key: randomUUID(), kind: "RECEIPT", day: new Date().toISOString().slice(0, 10),
    reason: "Approved cost-layer acceptance receipt", notes: "Genuine receipt for sale correction costing verification",
    entries: [{ productId: "corr-product-cost-layers", variantId: null, stock: receiptItem.stockQuantity,
      version: receiptItem.updatedAt.toISOString(), quantity: "2", buyingPrice: "300.00" }] };
  const receipt = await runInventoryCommand("corr-admin", receiptCommand,
    (tx, commandId) => changeInventory(tx, commandId, "corr-admin", receiptCommand));
  assert.equal(receipt.replayed, false);
  assert.deepEqual((await pg.query(`SELECT "stockQuantity", "knownInventoryCost"::text AS value FROM "Product" WHERE id='corr-product-cost-layers'`)).rows[0],
    { stockQuantity: 9, value: "1300.00" });
  await postCostCorrection(4);
  assert.deepEqual((await pg.query(`SELECT "stockQuantity", "knownInventoryCost"::text AS value FROM "Product" WHERE id='corr-product-cost-layers'`)).rows[0],
    { stockQuantity: 8, value: "1155.56" });
  const sourceIssues = (await pg.query(`SELECT id,type,quantity,"movementCost"::text AS cost FROM "InventoryMovement" WHERE "saleId"=$1 AND direction='OUT' AND type IN ('SALE_ISSUE','SALE_CORRECTION') ORDER BY "postingOrder" ASC`, [costLayers.saleId])).rows;
  assert.deepEqual(sourceIssues.map(({ type, quantity, cost }) => ({ type, quantity, cost })), [
    { type: "SALE_ISSUE", quantity: 2, cost: "200.00" },
    { type: "SALE_CORRECTION", quantity: 1, cost: "100.00" },
    { type: "SALE_CORRECTION", quantity: 1, cost: "144.44" },
  ]);
  const decreaseToTwo = correctionDraft(costLayers.saleId, costLayers.itemId, 2);
  decreaseToTwo.lines[0].productId = "corr-product-cost-layers";
  decreaseToTwo.expectedUpdatedAt = await readUpdatedAt(costLayers.saleId);
  decreaseToTwo.inventoryRecordingErrorConfirmed = true;
  decreaseToTwo.reason = "Correct recorded sale quantity using historical movement costs";
  const decreaseTwoReview = await reviewSaleCorrection("corr-admin", decreaseToTwo);
  assert.equal(decreaseTwoReview.success, true, decreaseTwoReview.success ? "" : decreaseTwoReview.error);
  const decreaseTwoPost = await applySaleCorrection("corr-admin", decreaseToTwo, decreaseTwoReview.value.stateDigest, decreaseTwoReview.value.payloadDigest);
  assert.equal(decreaseTwoPost.success, true, decreaseTwoPost.success ? "" : decreaseTwoPost.error);
  const firstLayerRestores = (await pg.query(`SELECT id,"sourceMovementId",quantity,"movementCost"::text AS cost,"previousStock","resultingStock" FROM "InventoryMovement" WHERE "correctionId"=$1 AND direction='IN' ORDER BY "postingOrder" ASC`, [decreaseTwoPost.value.correctionId])).rows;
  assert.deepEqual(firstLayerRestores.map(({ sourceMovementId, quantity, cost, previousStock, resultingStock }) => ({
    sourceMovementId, quantity, cost, previousStock, resultingStock,
  })), [
    { sourceMovementId: sourceIssues[2].id, quantity: 1, cost: "144.44", previousStock: 8, resultingStock: 9 },
    { sourceMovementId: sourceIssues[1].id, quantity: 1, cost: "100.00", previousStock: 9, resultingStock: 10 },
  ]);
  const poolBeforeOverRestore = (await pg.query(`SELECT "stockQuantity","knownInventoryCost"::text AS value FROM "Product" WHERE id='corr-product-cost-layers'`)).rows[0];
  const movementCountBeforeOverRestore = (await pg.query(`SELECT count(*)::int AS count FROM "InventoryMovement" WHERE "saleId"=$1`, [costLayers.saleId])).rows[0].count;
  await pg.query("BEGIN");
  let overRestoreError;
  try {
    await pg.query(`INSERT INTO "SaleCorrection" (id,"saleId","actorId",sequence,"requestKey","requestDigest",reason,"beforeData","afterData",impact) VALUES ('corr-overrestore-guard-correction',$1,'corr-admin',4,'00000000-0000-4000-8000-000000000909',repeat('c',64),'Database guard over-restoration acceptance','{}','{}','{}')`, [costLayers.saleId]);
    await pg.query(`INSERT INTO "InventoryMovement" (id,"productId","productBrandId","productNameSnapshot","productBrandIdSnapshot","brandNameSnapshot",type,direction,quantity,"previousStock","resultingStock","businessDate","costBasis","movementCost","previousKnownCost","resultingKnownCost","previousCostKnown","resultingCostKnown","saleId","saleItemId","correctionId","sourceMovementId","actorUserId",reason,"originatingEventKey") SELECT 'corr-cost-overrestore-attempt',"productId","productBrandId","productNameSnapshot","productBrandIdSnapshot","brandNameSnapshot",type,direction,quantity,"previousStock","resultingStock","businessDate","costBasis","movementCost","previousKnownCost","resultingKnownCost","previousCostKnown","resultingCostKnown","saleId","saleItemId",'corr-overrestore-guard-correction',"sourceMovementId","actorUserId",'Attempt to restore more than eligible outbound evidence','corr-cost-overrestore-attempt' FROM "InventoryMovement" WHERE id=$1`, [firstLayerRestores[0].id]);
    assert.fail("Database guard accepted an excessive source restoration.");
  } catch (error) {
    overRestoreError = error;
    await pg.query("ROLLBACK");
  }
  assert.equal(overRestoreError?.code, "23514");
  assert.match(overRestoreError?.message ?? "", /cannot restore more units than its source/i);
  assert.deepEqual((await pg.query(`SELECT "stockQuantity","knownInventoryCost"::text AS value FROM "Product" WHERE id='corr-product-cost-layers'`)).rows[0], poolBeforeOverRestore);
  assert.equal((await pg.query(`SELECT count(*)::int AS count FROM "InventoryMovement" WHERE "saleId"=$1`, [costLayers.saleId])).rows[0].count, movementCountBeforeOverRestore);
  assert.deepEqual((await pg.query(`SELECT s."totalAmount"::text AS total,i.quantity,cs.amount::text AS entitlement,p."stockQuantity",p."knownInventoryCost"::text AS value FROM "Sale" s JOIN "SaleItem" i ON i.id=$2 JOIN "EmployeeCommissionSource" cs ON cs."saleItemId"=i.id AND cs."employeeId"=s."salesEmployeeId" JOIN "Product" p ON p.id=i."productId" WHERE s.id=$1`, [costLayers.saleId, costLayers.itemId])).rows[0],
    { total: "200.00", quantity: 2, entitlement: "10.00", stockQuantity: 10, value: "1400.00" });
  const decreaseToOne = correctionDraft(costLayers.saleId, costLayers.itemId, 1);
  decreaseToOne.lines[0].productId = "corr-product-cost-layers";
  decreaseToOne.expectedUpdatedAt = await readUpdatedAt(costLayers.saleId);
  decreaseToOne.inventoryRecordingErrorConfirmed = true;
  decreaseToOne.reason = "Correct remaining recorded quantity using original sale cost";
  const decreaseOneReview = await reviewSaleCorrection("corr-admin", decreaseToOne);
  assert.equal(decreaseOneReview.success, true, decreaseOneReview.success ? "" : decreaseOneReview.error);
  const decreaseOnePost = await applySaleCorrection("corr-admin", decreaseToOne, decreaseOneReview.value.stateDigest, decreaseOneReview.value.payloadDigest);
  assert.equal(decreaseOnePost.success, true, decreaseOnePost.success ? "" : decreaseOnePost.error);
  assert.deepEqual((await pg.query(`SELECT m."sourceMovementId",m.quantity,m."movementCost"::text AS cost,m."previousStock",m."resultingStock",src.quantity AS source_quantity,src."movementCost"::text AS source_cost,(src.quantity-COALESCE((SELECT sum(r.quantity) FROM "InventoryMovement" r WHERE r."sourceMovementId"=src.id AND r.direction='IN'),0))::int AS remaining_quantity FROM "InventoryMovement" m JOIN "InventoryMovement" src ON src.id=m."sourceMovementId" WHERE m."correctionId"=$1 AND m.direction='IN'`, [decreaseOnePost.value.correctionId])).rows[0],
    { sourceMovementId: sourceIssues[0].id, quantity: 1, cost: "100.00", previousStock: 10, resultingStock: 11,
      source_quantity: 2, source_cost: "200.00", remaining_quantity: 1 });
  assert.deepEqual((await pg.query(`SELECT s."totalAmount"::text AS total,i.quantity,COALESCE((SELECT a.amount::text FROM "EmployeeCommissionAdjustment" a WHERE a."sourceId"=cs.id ORDER BY a."revision" DESC LIMIT 1),cs.amount::text) AS entitlement,p."stockQuantity",p."knownInventoryCost"::text AS value,(SELECT count(*)::int FROM "InventoryMovement" m WHERE m."saleId"=s.id AND m.direction='OUT' AND m.type IN ('SALE_ISSUE','SALE_CORRECTION')) AS outbound_sources,(SELECT count(*)::int FROM "InventoryMovement" m WHERE m."saleId"=s.id AND m.direction='IN' AND m.type='SALE_CORRECTION') AS restorations FROM "Sale" s JOIN "SaleItem" i ON i.id=$2 JOIN "EmployeeCommissionSource" cs ON cs."saleItemId"=i.id AND cs."employeeId"=s."salesEmployeeId" JOIN "Product" p ON p.id=i."productId" WHERE s.id=$1`, [costLayers.saleId, costLayers.itemId])).rows[0],
    { total: "100.00", quantity: 1, entitlement: "5.00", stockQuantity: 11, value: "1500.00", outbound_sources: 3, restorations: 3 });
  process.stdout.write("PASS genuine weighted-cost layers: multiple historical outbound sources restored newest-first at exact recorded costs with successive partial restoration and reconciled inventory/commission\n");
  process.stdout.write("PASS excessive source restoration rejected by database guard without changing inventory pool or movement history\n");

  // An unresolved historical cost must remain unknown through correction and
  // restoration, even after a later attested pool initialization.
  const unknownCostSale = { saleId: "corr-unknown-cost-sale", itemId: "corr-unknown-cost-item" };
  await pg.query("SET session_replication_role=replica");
  await pg.query(`INSERT INTO "Sale" (id,"billNumber","customerId","salesEmployeeId","saleDate","totalAmount","advancePayment",status,"createdAt","updatedAt") VALUES ($1,'corr-unknown-cost-bill','corr-customer','corr-employee',CURRENT_DATE,200,0,'ACTIVE',NOW(),NOW())`, [unknownCostSale.saleId]);
  await pg.query(`INSERT INTO "SaleItem" (id,"saleId","productId","productName",quantity,"unitPrice","lineTotal","stockDeducted",effective) VALUES ($1,$2,'corr-product-unknown-cost','Unknown Cost Product',2,100,200,true,true)`, [unknownCostSale.itemId, unknownCostSale.saleId]);
  await pg.query(`INSERT INTO "Installment" (id,"saleId","installmentNumber","dueDate","scheduledAmount","scheduleCurrent","createdAt","updatedAt") VALUES ('corr-unknown-cost-inst',$1,1,CURRENT_DATE+30,200,true,NOW(),NOW())`, [unknownCostSale.saleId]);
  await pg.query(`INSERT INTO "EmployeeCommissionSource" (id,"employeeId","saleItemId","businessDate","productName",quantity,"unitCommission",amount) VALUES ('corr-unknown-cost-commission','corr-employee',$1,CURRENT_DATE,'Unknown Cost Product',2,5,10)`, [unknownCostSale.itemId]);
  await pg.query(`INSERT INTO "InventoryMovement" (id,"productId","productNameSnapshot",type,direction,quantity,"previousStock","resultingStock","businessDate","costBasis","movementCost","previousKnownCost","resultingKnownCost","previousCostKnown","resultingCostKnown","saleId","saleItemId","actorUserId",reason,"originatingEventKey") VALUES ('corr-unknown-cost-issue','corr-product-unknown-cost','Unknown Cost Product','SALE_ISSUE','OUT',2,10,8,CURRENT_DATE,'UNKNOWN',NULL,0,0,false,false,$1,$2,'corr-admin','Coherent historical unknown-cost sale issue','corr-unknown-cost-original-issue')`, [unknownCostSale.saleId, unknownCostSale.itemId]);
  await pg.query("SET session_replication_role=origin");
  async function postUnknownCorrection(quantity, confirmed = false) {
    const draft = correctionDraft(unknownCostSale.saleId, unknownCostSale.itemId, quantity);
    draft.lines[0].productId = "corr-product-unknown-cost";
    draft.expectedUpdatedAt = await readUpdatedAt(unknownCostSale.saleId);
    draft.inventoryRecordingErrorConfirmed = confirmed;
    draft.reason = "Correct recorded sale quantity while preserving unresolved historical cost";
    const reviewed = await reviewSaleCorrection("corr-admin", draft);
    assert.equal(reviewed.success, true, reviewed.success ? "" : reviewed.error);
    const posted = await applySaleCorrection("corr-admin", draft, reviewed.value.stateDigest, reviewed.value.payloadDigest);
    assert.equal(posted.success, true, posted.success ? "" : posted.error);
    return posted.value;
  }
  await postUnknownCorrection(3);
  const unknownIssue = (await pg.query(`SELECT id,"movementCost"::text AS cost,"costBasis", "resultingCostKnown" FROM "InventoryMovement" WHERE "saleId"=$1 AND direction='OUT' AND type='SALE_CORRECTION'`, [unknownCostSale.saleId])).rows[0];
  assert.deepEqual(unknownIssue, { id: (await pg.query(`SELECT id FROM "InventoryMovement" WHERE "saleId"=$1 AND direction='OUT' AND type='SALE_CORRECTION'`, [unknownCostSale.saleId])).rows[0].id,
    cost: null, costBasis: "UNKNOWN", resultingCostKnown: false });
  const unknownPool = await prisma.product.findUniqueOrThrow({ where: { id: "corr-product-unknown-cost" }, select: { stockQuantity: true, updatedAt: true } });
  const initialization = { key: randomUUID(), kind: "COST_INITIALIZATION", productId: "corr-product-unknown-cost", variantId: null,
    stock: unknownPool.stockQuantity, version: unknownPool.updatedAt.toISOString(), declaredCost: "250.00",
    reason: "Verified current stock and attested declared unit cost", attested: true };
  const initialized = await runInventoryCommand("corr-admin", initialization,
    (tx) => initializeInventoryCost(tx, initialization));
  assert.equal(initialized.replayed, false);
  assert.equal(initialized.result.initialization?.resultingKnownCost, "1750.00");
  await postUnknownCorrection(4);
  const knownAfterInitialization = (await pg.query(`SELECT id,"movementCost"::text AS cost,"costBasis","resultingCostKnown" FROM "InventoryMovement" WHERE "saleId"=$1 AND direction='OUT' AND type='SALE_CORRECTION' ORDER BY "postingOrder" DESC LIMIT 1`, [unknownCostSale.saleId])).rows[0];
  assert.deepEqual({ cost: knownAfterInitialization.cost, costBasis: knownAfterInitialization.costBasis, resultingCostKnown: knownAfterInitialization.resultingCostKnown },
    { cost: "250.00", costBasis: "AVERAGE", resultingCostKnown: true });
  const unknownRestoreDraft = correctionDraft(unknownCostSale.saleId, unknownCostSale.itemId, 2);
  unknownRestoreDraft.lines[0].productId = "corr-product-unknown-cost";
  unknownRestoreDraft.expectedUpdatedAt = await readUpdatedAt(unknownCostSale.saleId);
  unknownRestoreDraft.inventoryRecordingErrorConfirmed = true;
  unknownRestoreDraft.reason = "Correct recorded quantity with mixed known and unresolved source costs";
  const unknownRestoreReview = await reviewSaleCorrection("corr-admin", unknownRestoreDraft);
  assert.equal(unknownRestoreReview.success, true, unknownRestoreReview.success ? "" : unknownRestoreReview.error);
  const unknownRestorePost = await applySaleCorrection("corr-admin", unknownRestoreDraft, unknownRestoreReview.value.stateDigest, unknownRestoreReview.value.payloadDigest);
  assert.equal(unknownRestorePost.success, true, unknownRestorePost.success ? "" : unknownRestorePost.error);
  const mixedRestores = (await pg.query(`SELECT "sourceMovementId",quantity,"movementCost"::text AS cost,"costBasis","resultingCostKnown" FROM "InventoryMovement" WHERE "correctionId"=$1 AND direction='IN' ORDER BY "postingOrder"`, [unknownRestorePost.value.correctionId])).rows;
  assert.deepEqual(mixedRestores.map(({ sourceMovementId, quantity, cost, costBasis, resultingCostKnown }) => ({ sourceMovementId, quantity, cost, costBasis, resultingCostKnown })), [
    { sourceMovementId: knownAfterInitialization.id, quantity: 1, cost: "250.00", costBasis: "ORIGINAL_SALE", resultingCostKnown: true },
    { sourceMovementId: unknownIssue.id, quantity: 1, cost: null, costBasis: "UNKNOWN", resultingCostKnown: false },
  ]);
  assert.deepEqual((await pg.query(`SELECT s."totalAmount"::text AS total,i.quantity,cs.amount::text AS original_entitlement,p."stockQuantity",p."knownInventoryCost"::text AS known_value,p."inventoryCostKnown" AS cost_known FROM "Sale" s JOIN "SaleItem" i ON i.id=$2 JOIN "EmployeeCommissionSource" cs ON cs."saleItemId"=i.id JOIN "Product" p ON p.id=i."productId" WHERE s.id=$1`, [unknownCostSale.saleId, unknownCostSale.itemId])).rows[0],
    { total: "200.00", quantity: 2, original_entitlement: "10.00", stockQuantity: 8, known_value: "1750.00", cost_known: false });
  process.stdout.write("PASS mixed known/unknown restoration: unknown movement cost remained NULL and inventory cost remained unknown after a later attested initialization\n");

  await pg.query("SET session_replication_role=replica");
  const deferredSale = { saleId: "corr-deferred-cost-sale", itemId: "corr-deferred-cost-item" };
  await pg.query(`INSERT INTO "Sale" (id,"billNumber","customerId","salesEmployeeId","saleDate","totalAmount","advancePayment",status,"createdAt","updatedAt") VALUES ($1,'corr-deferred-cost-bill','corr-customer','corr-employee',CURRENT_DATE,200,0,'ACTIVE',NOW(),NOW())`, [deferredSale.saleId]);
  await pg.query(`INSERT INTO "SaleItem" (id,"saleId","productId","productName",quantity,"unitPrice","lineTotal","stockDeducted",effective) VALUES ($1,$2,'corr-product-deferred','Deferred Inventory Product',2,100,200,false,true)`, [deferredSale.itemId, deferredSale.saleId]);
  await pg.query(`INSERT INTO "Installment" (id,"saleId","installmentNumber","dueDate","scheduledAmount","scheduleCurrent","createdAt","updatedAt") VALUES ('corr-deferred-cost-inst',$1,1,CURRENT_DATE+30,200,true,NOW(),NOW())`, [deferredSale.saleId]);
  await pg.query(`INSERT INTO "EmployeeCommissionSource" (id,"employeeId","saleItemId","businessDate","productName",quantity,"unitCommission",amount) VALUES ('corr-deferred-cost-commission','corr-employee',$1,CURRENT_DATE,'Deferred Inventory Product',2,5,10)`, [deferredSale.itemId]);
  const missingSourceSale = await fixture("corr-missing-source", "corr-product-missing-source", 10, 8);
  await pg.query(`DELETE FROM "InventoryMovement" WHERE "saleId"=$1`, [missingSourceSale.saleId]);
  await pg.query("SET session_replication_role=origin");
  const deferredDraft = correctionDraft(deferredSale.saleId, deferredSale.itemId, 3);
  deferredDraft.lines[0].productId = "corr-product-deferred";
  deferredDraft.expectedUpdatedAt = await readUpdatedAt(deferredSale.saleId);
  deferredDraft.reason = "Check deferred inventory remains blocked until its physical state is verified";
  const deferredReview = await reviewSaleCorrection("corr-admin", deferredDraft);
  assert.equal(deferredReview.success, false);
  assert.match(deferredReview.error, /deferred inventory|original inventory state is verified/i);
  assert.equal((await pg.query(`SELECT count(*)::int AS count FROM "SaleCorrection" WHERE "saleId"=$1`, [deferredSale.saleId])).rows[0].count, 0);
  const missingSourceDraft = correctionDraft(missingSourceSale.saleId, missingSourceSale.itemId, 1);
  missingSourceDraft.lines[0].productId = "corr-product-missing-source";
  missingSourceDraft.expectedUpdatedAt = await readUpdatedAt(missingSourceSale.saleId);
  missingSourceDraft.inventoryRecordingErrorConfirmed = true;
  missingSourceDraft.reason = "Attempt to correct quantity without verified outbound movement evidence";
  const missingSourceReview = await reviewSaleCorrection("corr-admin", missingSourceDraft);
  assert.equal(missingSourceReview.success, false);
  assert.match(missingSourceReview.error, /do not contain enough unrestored units/i);
  assert.equal((await pg.query(`SELECT count(*)::int AS count FROM "SaleCorrection" WHERE "saleId"=$1`, [missingSourceSale.saleId])).rows[0].count, 0);
  assert.deepEqual((await pg.query(`SELECT i.quantity,p."stockQuantity",p."knownInventoryCost"::text AS value FROM "SaleItem" i JOIN "Product" p ON p.id=i."productId" WHERE i.id=$1`, [missingSourceSale.itemId])).rows[0],
    { quantity: 2, stockQuantity: 8, value: "800.00" });
  process.stdout.write("PASS deferred inventory quantity increase and missing restoration-source evidence rejected before any correction write\n");

  const collectionRace = (await (async () => {
    await pg.query("SET session_replication_role=replica");
    const row = await fixture("corr-collection-race", "corr-product-collection-race", 10, 8);
    await pg.query("SET session_replication_role=origin");
    return row;
  })());
  await pg.query(`INSERT INTO "EmployeeCommissionSettings" (id,"collectionRate","driverDailyAmount","automaticSettlement",version,"updatedAt") VALUES (1,1,0,false,0,NOW()) ON CONFLICT (id) DO NOTHING`);
  const raceDay = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Colombo", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  const collectionCommandSnapshot = await readCollectionSale(collectionRace.saleId, raceDay);
  assert.ok(collectionCommandSnapshot?.eligible, "The race sale must be eligible before either operation starts.");
  const raceCorrection = correctionDraft(collectionRace.saleId, collectionRace.itemId, 2);
  raceCorrection.lines[0].productId = "corr-product-collection-race";
  raceCorrection.lines[0].unitPrice = "110.00";
  raceCorrection.expectedUpdatedAt = await readUpdatedAt(collectionRace.saleId);
  raceCorrection.reason = "Correct the recorded selling price before the concurrent collection";
  const raceCorrectionReview = await reviewSaleCorrection("corr-admin", raceCorrection);
  assert.equal(raceCorrectionReview.success, true, raceCorrectionReview.success ? "" : raceCorrectionReview.error);
  const raceOperations = await Promise.all([
    applySaleCorrection("corr-admin", raceCorrection, raceCorrectionReview.value.stateDigest, raceCorrectionReview.value.payloadDigest),
    postCollections("corr-admin", { requestKey: randomUUID(), kind: "INDIVIDUAL", day: raceDay, employeeId: "corr-employee", entries: [
      { saleId: collectionRace.saleId, amount: "20.00", method: "CASH", notes: "Concurrent collection acceptance", revision: collectionCommandSnapshot.revision },
    ] }),
  ]);
  const correctionWon = raceOperations[0].success;
  const collectionWon = raceOperations[1].success;
  assert.notEqual(correctionWon, collectionWon, "Exactly one stale-reviewed financial operation must commit.");
  const raceState = (await pg.query(`SELECT s."totalAmount"::text AS total,s.status,(SELECT count(*)::int FROM "SaleCorrection" c WHERE c."saleId"=s.id) AS corrections,(SELECT COALESCE(sum(p.amount),0)::text FROM "Payment" p WHERE p."saleId"=s.id AND p.status='POSTED') AS received,(SELECT count(*)::int FROM "PaymentAllocation" a JOIN "Payment" p ON p.id=a."paymentId" WHERE p."saleId"=s.id AND p.status='POSTED') AS allocations,(SELECT COALESCE(sum(i."scheduledAmount"),0)::text FROM "Installment" i WHERE i."saleId"=s.id AND i."scheduleCurrent") AS current_schedule FROM "Sale" s WHERE s.id=$1`, [collectionRace.saleId])).rows[0];
  if (correctionWon) assert.deepEqual(raceState, { total: "220.00", status: "ACTIVE", corrections: 1, received: "0", allocations: 0, current_schedule: "220.00" });
  else assert.deepEqual(raceState, { total: "200.00", status: "ACTIVE", corrections: 0, received: "20.00", allocations: 1, current_schedule: "200.00" });
  process.stdout.write(`PASS correction-versus-collection race: ${correctionWon ? "stale collection rejected" : "stale correction rejected"}; persisted payment/allocation and corrected schedule invariants remained atomic\n`);

  await pg.query("SET session_replication_role=replica");
  const stockRaceSale = await fixture("corr-stock-race", "corr-product-stock-race", 10, 8);
  await pg.query("SET session_replication_role=origin");
  const stockRaceDraft = correctionDraft(stockRaceSale.saleId, stockRaceSale.itemId, 3);
  stockRaceDraft.lines[0].productId = "corr-product-stock-race";
  stockRaceDraft.expectedUpdatedAt = await readUpdatedAt(stockRaceSale.saleId);
  stockRaceDraft.reason = "Correct recorded sale quantity alongside concurrent inventory receipt";
  const stockRaceReview = await reviewSaleCorrection("corr-admin", stockRaceDraft);
  assert.equal(stockRaceReview.success, true, stockRaceReview.success ? "" : stockRaceReview.error);
  const stockRaceBefore = await prisma.product.findUniqueOrThrow({ where: { id: "corr-product-stock-race" }, select: { stockQuantity: true, updatedAt: true } });
  const stockReceiptCommand = { key: randomUUID(), kind: "RECEIPT", day: new Date().toISOString().slice(0, 10),
    reason: "Approved concurrent stock receipt acceptance", notes: "Concurrent with reviewed sale correction",
    entries: [{ productId: "corr-product-stock-race", variantId: null, stock: stockRaceBefore.stockQuantity,
      version: stockRaceBefore.updatedAt.toISOString(), quantity: "1", buyingPrice: "300.00" }] };
  const stockRaceResults = await Promise.allSettled([
    applySaleCorrection("corr-admin", stockRaceDraft, stockRaceReview.value.stateDigest, stockRaceReview.value.payloadDigest),
    runInventoryCommand("corr-admin", stockReceiptCommand, (tx, commandId) => changeInventory(tx, commandId, "corr-admin", stockReceiptCommand)),
  ]);
  const stockCorrectionWon = stockRaceResults[0].status === "fulfilled" && stockRaceResults[0].value.success;
  const stockReceiptWon = stockRaceResults[1].status === "fulfilled" && !stockRaceResults[1].value.replayed;
  assert.notEqual(stockCorrectionWon, stockReceiptWon, "Exactly one stock-sensitive reviewed operation must commit.");
  const stockRaceState = (await pg.query(`SELECT s."totalAmount"::text AS total,i.quantity,p."stockQuantity",p."knownInventoryCost"::text AS cost,(SELECT count(*)::int FROM "SaleCorrection" c WHERE c."saleId"=s.id) AS corrections,(SELECT count(*)::int FROM "InventoryMovement" m JOIN "InventoryCommand" ic ON ic.id=m."inventoryCommandId" WHERE m."productId"=p.id AND m.type='STOCK_IN' AND ic.kind='RECEIPT') AS receipts FROM "Sale" s JOIN "SaleItem" i ON i.id=$2 JOIN "Product" p ON p.id=i."productId" WHERE s.id=$1`, [stockRaceSale.saleId, stockRaceSale.itemId])).rows[0];
  if (stockCorrectionWon) assert.deepEqual(stockRaceState, { total: "300.00", quantity: 3, stockQuantity: 7, cost: "700.00", corrections: 1, receipts: 0 });
  else assert.deepEqual(stockRaceState, { total: "200.00", quantity: 2, stockQuantity: 9, cost: "1100.00", corrections: 0, receipts: 1 });
  process.stdout.write(`PASS correction-versus-stock receipt race: ${stockCorrectionWon ? "stale receipt rejected" : "stale correction rejected"}; persisted sale quantity and weighted pool remained atomic\n`);

  await pg.query("SET session_replication_role=replica");
  await pg.query(`INSERT INTO "Product" (id,name,price,"stockQuantity","stockInitialized","knownInventoryCost","inventoryCostKnown","salesCommission","isActive","createdAt","updatedAt")
    VALUES ('corr-product-lifecycle-race','Product Deactivation Race Product',100,8,true,800,true,5,true,NOW(),NOW()) ON CONFLICT (id) DO NOTHING`);
  const productLifecycleSale = await fixture("corr-product-lifecycle-race", "corr-product-lifecycle-race", 10, 8);
  await pg.query("SET session_replication_role=origin");
  const productLifecycleDraft = correctionDraft(productLifecycleSale.saleId, productLifecycleSale.itemId, 3);
  productLifecycleDraft.lines[0].productId = "corr-product-lifecycle-race";
  productLifecycleDraft.expectedUpdatedAt = await readUpdatedAt(productLifecycleSale.saleId);
  productLifecycleDraft.reason = "Correct original quantity while product deactivation is requested";
  const lifecycleFixtureCheck = (await pg.query(`SELECT i."productId" AS item_product,p.id AS product_id,p."stockInitialized"
    FROM "SaleItem" i LEFT JOIN "Product" p ON p.id=i."productId" WHERE i.id=$1`, [productLifecycleSale.itemId])).rows[0];
  assert.deepEqual(lifecycleFixtureCheck, { item_product: "corr-product-lifecycle-race", product_id: "corr-product-lifecycle-race", stockInitialized: true });
  const productLifecycleReview = await reviewSaleCorrection("corr-admin", productLifecycleDraft);
  assert.equal(productLifecycleReview.success, true, productLifecycleReview.success ? "" : productLifecycleReview.error);
  const productBeforeLifecycleRace = await prisma.product.findUniqueOrThrow({ where: { id: "corr-product-lifecycle-race" }, select: { updatedAt: true } });
  const deactivationCommand = { key: randomUUID(), kind: "PRODUCT_STATUS", productId: "corr-product-lifecycle-race",
    active: false, reason: "Concurrent catalog deactivation acceptance", version: productBeforeLifecycleRace.updatedAt.toISOString() };
  const deactivateProduct = () => runInventoryCommand("corr-admin", deactivationCommand, async (tx, commandId) => {
    await lockInventoryProducts(tx, [deactivationCommand.productId]);
    const current = await tx.product.findUniqueOrThrow({ where: { id: deactivationCommand.productId } });
    if (current.updatedAt.toISOString() !== deactivationCommand.version) throw new InventoryError("Product changed. Refresh before updating its status.");
    await tx.product.update({ where: { id: current.id }, data: { isActive: false } });
    await tx.auditLog.create({ data: { userId: "corr-admin", action: "PRODUCT_LIFECYCLE", entityType: "Product",
      entityId: current.id, reason: deactivationCommand.reason, beforeData: { active: current.isActive }, afterData: { active: false } } });
    return { productId: current.id };
  });
  const lifecycleRace = await Promise.allSettled([
    applySaleCorrection("corr-admin", productLifecycleDraft, productLifecycleReview.value.stateDigest, productLifecycleReview.value.payloadDigest),
    deactivateProduct(),
  ]);
  const lifecycleCorrectionWon = lifecycleRace[0].status === "fulfilled" && lifecycleRace[0].value.success;
  const lifecycleDeactivationWon = lifecycleRace[1].status === "fulfilled" && !lifecycleRace[1].value.replayed;
  assert.notEqual(lifecycleCorrectionWon, lifecycleDeactivationWon, "Product deactivation and reviewed sale correction must serialize to one coherent winner.");
  const productLifecycleState = (await pg.query(`SELECT s."totalAmount"::text AS total,i.quantity,p."stockQuantity",p."isActive",
    (SELECT count(*)::int FROM "SaleCorrection" c WHERE c."saleId"=s.id) AS corrections
    FROM "Sale" s JOIN "SaleItem" i ON i.id=$2 JOIN "Product" p ON p.id=i."productId" WHERE s.id=$1`,
  [productLifecycleSale.saleId, productLifecycleSale.itemId])).rows[0];
  if (lifecycleCorrectionWon) assert.deepEqual(productLifecycleState, { total: "300.00", quantity: 3, stockQuantity: 7, isActive: true, corrections: 1 });
  else assert.deepEqual(productLifecycleState, { total: "200.00", quantity: 2, stockQuantity: 8, isActive: false, corrections: 0 });
  process.stdout.write(`PASS correction-versus-product-deactivation race: ${lifecycleCorrectionWon ? "stale deactivation rejected" : "correction rejected after deactivation"}; stock, sale and lifecycle state remained coherent\n`);

  const additionDraft = correctionDraft(success.saleId, success.itemId, 3);
  additionDraft.lines[0].unitPrice = "110.00";
  additionDraft.lines.push({ productId: "corr-product-added", productBrandId: null, quantity: 2, unitPrice: "50.00" });
  additionDraft.inventoryRecordingErrorConfirmed = true;
  additionDraft.expectedUpdatedAt = await readUpdatedAt(success.saleId);
  const additionReview = await reviewSaleCorrection("corr-admin", additionDraft);
  assert.equal(additionReview.success, true, additionReview.success ? "" : additionReview.error);
  assert.match(additionReview.value.inventoryImpact, /Added Product.*add 2/);
  assert.match(additionReview.value.commissionImpact, /new entitlement 4\.00/);
  const additionPost = await applySaleCorrection("corr-admin", additionDraft, additionReview.value.stateDigest, additionReview.value.payloadDigest);
  assert.equal(additionPost.success, true, additionPost.success ? "" : additionPost.error);
  const addedState = (await pg.query(`SELECT s."totalAmount"::text AS total,p."stockQuantity",p."knownInventoryCost"::text AS cost,i.id,i.quantity,i."lineTotal"::text AS line,cs.amount::text AS commission,(SELECT count(*)::int FROM "InventoryMovement" m WHERE m."saleId"=s.id AND m."saleItemId"=i.id AND m.type='SALE_CORRECTION' AND m.direction='OUT') AS movements FROM "Sale" s JOIN "SaleItem" i ON i."saleId"=s.id AND i."productId"='corr-product-added' AND i.effective JOIN "Product" p ON p.id=i."productId" JOIN "EmployeeCommissionSource" cs ON cs."saleItemId"=i.id WHERE s.id=$1`, [success.saleId])).rows[0];
  assert.deepEqual(addedState, { total: "430.00", stockQuantity: 3, cost: "300.00", id: addedState.id, quantity: 2, line: "100.00", commission: "4.00", movements: 1 });
  process.stdout.write("PASS omitted product addition: SaleItem, stock cost, correction issue and immutable commission source posted atomically\n");

  const addedReplacementDraft = correctionDraft(success.saleId, success.itemId, 3);
  addedReplacementDraft.lines[0].unitPrice = "110.00";
  addedReplacementDraft.lines.push({ saleItemId: addedState.id, productId: "corr-product-replacement", productBrandId: null, quantity: 2, unitPrice: "50.00" });
  addedReplacementDraft.inventoryRecordingErrorConfirmed = true;
  addedReplacementDraft.expectedUpdatedAt = await readUpdatedAt(success.saleId);
  const addedReplacementReview = await reviewSaleCorrection("corr-admin", addedReplacementDraft);
  assert.equal(addedReplacementReview.success, true, addedReplacementReview.success ? "" : addedReplacementReview.error);
  const addedReplacementPost = await applySaleCorrection("corr-admin", addedReplacementDraft, addedReplacementReview.value.stateDigest, addedReplacementReview.value.payloadDigest);
  assert.equal(addedReplacementPost.success, true, addedReplacementPost.success ? "" : addedReplacementPost.error);
  assert.equal((await pg.query(`SELECT effective FROM "SaleItem" WHERE id=$1`, [addedState.id])).rows[0].effective, false);
  assert.equal((await pg.query(`SELECT count(*)::int AS count FROM "InventoryMovement" WHERE "correctionId"=$1 AND direction='IN' AND "saleItemId"=$2`, [addedReplacementPost.value.correctionId, addedState.id])).rows[0].count, 1);
  assert.equal((await pg.query(`SELECT count(*)::int AS count FROM "InventoryMovement" WHERE "correctionId"=$1 AND direction='OUT' AND "productId"='corr-product-replacement'`, [addedReplacementPost.value.correctionId])).rows[0].count, 1);
  assert.equal((await pg.query(`SELECT amount::text FROM "EmployeeCommissionAdjustment" WHERE "sourceId"=(SELECT id FROM "EmployeeCommissionSource" WHERE "saleItemId"=$1) ORDER BY revision DESC LIMIT 1`, [addedState.id])).rows[0].amount, "0.00");
  process.stdout.write("PASS replacement of previously added effective line: source item and entitlement retained as history; new product issue posted atomically\n");

  const removalDraft = correctionDraft(success.saleId, success.itemId, 3);
  removalDraft.lines[0].unitPrice = "110.00";
  removalDraft.inventoryRecordingErrorConfirmed = true;
  removalDraft.expectedUpdatedAt = await readUpdatedAt(success.saleId);
  const removalReview = await reviewSaleCorrection("corr-admin", removalDraft);
  assert.equal(removalReview.success, true, removalReview.success ? "" : removalReview.error);
  const removalPost = await applySaleCorrection("corr-admin", removalDraft, removalReview.value.stateDigest, removalReview.value.payloadDigest);
  assert.equal(removalPost.success, true, removalPost.success ? "" : removalPost.error);
  const removedState = (await pg.query(`SELECT s."totalAmount"::text AS total,p."stockQuantity",p."knownInventoryCost"::text AS cost,i.effective,cs.amount::text AS commission,(SELECT count(*)::int FROM "InventoryMovement" m WHERE m."saleItemId"=i.id AND m.type='SALE_CORRECTION' AND m.direction='IN') AS restorations FROM "Sale" s JOIN "SaleItem" i ON i."saleId"=s.id AND i."productId"='corr-product-added' JOIN "Product" p ON p.id=i."productId" JOIN "EmployeeCommissionSource" cs ON cs."saleItemId"=i.id WHERE s.id=$1`, [success.saleId])).rows[0];
  assert.deepEqual(removedState, { total: "330.00", stockQuantity: 5, cost: "500.00", effective: false, commission: "4.00", restorations: 1 });
  assert.equal((await pg.query(`SELECT amount::text FROM "EmployeeCommissionAdjustment" WHERE "sourceId"=(SELECT id FROM "EmployeeCommissionSource" WHERE "saleItemId"=(SELECT id FROM "SaleItem" WHERE "saleId"=$1 AND "productId"='corr-product-added')) ORDER BY revision DESC LIMIT 1`, [success.saleId])).rows[0].amount, "0.00");
  process.stdout.write("PASS omitted product removal: original SaleItem and commission source retained; stock/cost restored and entitlement reduced to zero\n");

  const correctedHistoryReplacementDraft = correctionDraft(success.saleId, success.itemId, 3);
  correctedHistoryReplacementDraft.lines[0] = { saleItemId: success.itemId, productId: "corr-product-replacement-history", productBrandId: null, quantity: 3, unitPrice: "110.00" };
  correctedHistoryReplacementDraft.inventoryRecordingErrorConfirmed = true;
  correctedHistoryReplacementDraft.expectedUpdatedAt = await readUpdatedAt(success.saleId);
  const correctedHistoryReplacementReview = await reviewSaleCorrection("corr-admin", correctedHistoryReplacementDraft);
  assert.equal(correctedHistoryReplacementReview.success, true, correctedHistoryReplacementReview.success ? "" : correctedHistoryReplacementReview.error);
  const correctedHistoryReplacementPost = await applySaleCorrection("corr-admin", correctedHistoryReplacementDraft, correctedHistoryReplacementReview.value.stateDigest, correctedHistoryReplacementReview.value.payloadDigest);
  assert.equal(correctedHistoryReplacementPost.success, true, correctedHistoryReplacementPost.success ? "" : correctedHistoryReplacementPost.error);
  const correctedHistoryReplacementState = (await pg.query(`SELECT s."totalAmount"::text AS total,old.effective AS old_effective,new.quantity,new."lineTotal"::text AS line,newcs.amount::text AS new_commission,oldp."stockQuantity" AS old_stock,oldp."knownInventoryCost"::text AS old_cost,newp."stockQuantity" AS new_stock,newp."knownInventoryCost"::text AS new_cost,(SELECT count(*)::int FROM "PaymentAllocation" WHERE "paymentId"='corr-payment') AS payment_allocations,(SELECT amount::text FROM "Payment" WHERE id='corr-payment') AS customer_payment,(SELECT amount::text FROM "EmployeeCommissionPayment" WHERE id='corr-manual-commission-payment') AS employee_payment,(SELECT sum("scheduledAmount")::text FROM "Installment" WHERE "saleId"=s.id AND "scheduleCurrent") AS current_schedule FROM "Sale" s JOIN "SaleItem" old ON old.id=$2 JOIN "SaleItem" new ON new."saleId"=s.id AND new.effective AND new.id<>old.id JOIN "EmployeeCommissionSource" newcs ON newcs."saleItemId"=new.id JOIN "Product" oldp ON oldp.id=old."productId" JOIN "Product" newp ON newp.id=new."productId" WHERE s.id=$1`, [success.saleId, success.itemId])).rows[0];
  assert.deepEqual(correctedHistoryReplacementState, { total: "330.00", old_effective: false, quantity: 3, line: "330.00", new_commission: "21.00", old_stock: 10, old_cost: "1000.00", new_stock: 7, new_cost: "700.00", payment_allocations: 1, customer_payment: "30.00", employee_payment: "40.00", current_schedule: "300.00" });
  assert.equal((await pg.query(`SELECT amount::text FROM "EmployeeCommissionAdjustment" WHERE "sourceId"=(SELECT "commissionSourceId" FROM (SELECT "sourceId" AS "commissionSourceId" FROM "EmployeeCommissionAdjustment" WHERE "correctionId"=$1 AND "sourceType"='SALES' LIMIT 1) x) ORDER BY revision DESC LIMIT 1`, [correctedHistoryReplacementPost.value.correctionId])).rows[0].amount, "0.00");
  process.stdout.write("PASS replacement after successive quantity corrections and actual commission payment: original costs restored, new entitlement recorded, customer and employee payment evidence preserved\n");

  async function verifyReplacement(fixtureData, replacementProductId, replacementBrandId, replacementPoolId, originalPoolId, replacementTable, originalTable, expectedReplacementCost, label) {
    const draft = {
      saleId: fixtureData.saleId, requestKey: randomUUID(), reason: `Correct originally recorded ${label}`,
      expectedUpdatedAt: await readUpdatedAt(fixtureData.saleId), salesEmployeeId: fixtureData.employeeId, inventoryRecordingErrorConfirmed: true,
      lines: [{ saleItemId: fixtureData.itemId, productId: replacementProductId, productBrandId: replacementBrandId, quantity: 2, unitPrice: "75.00" }],
      monthlyAmount: "100.00", firstDueDate: "2027-01-15",
    };
    const review = await reviewSaleCorrection("corr-admin", draft);
    assert.equal(review.success, true, review.success ? "" : review.error);
    assert.match(review.value.inventoryImpact, /replace original 2/);
    const result = await applySaleCorrection("corr-admin", draft, review.value.stateDigest, review.value.payloadDigest);
    assert.equal(result.success, true, result.success ? "" : result.error);
    const evidence = await pg.query(`SELECT old.effective AS old_effective,old.quantity AS old_quantity,new.id AS new_id,new.effective AS new_effective,new.quantity AS new_quantity,new."productId" AS new_product,new."productBrandId" AS new_brand,s."totalAmount"::text AS total,(SELECT count(*)::int FROM "InventoryMovement" m WHERE m."correctionId"=c.id AND m.direction='IN' AND m."saleItemId"=old.id) AS restores,(SELECT count(*)::int FROM "InventoryMovement" m WHERE m."correctionId"=c.id AND m.direction='OUT' AND m."saleItemId"=new.id) AS issues,(SELECT count(*)::int FROM "EmployeeCommissionAdjustment" a WHERE a."correctionId"=c.id AND a.amount=0) AS zero_entitlement,(SELECT jsonb_array_length(c."afterData"->'replacements')) AS replacement_evidence FROM "Sale" s JOIN "SaleItem" old ON old.id=$2 JOIN "SaleItem" new ON new."saleId"=s.id AND new.effective AND new.id<>old.id JOIN "SaleCorrection" c ON c.id=$3 WHERE s.id=$1`, [fixtureData.saleId, fixtureData.itemId, result.value.correctionId]);
    assert.equal(evidence.rowCount, 1);
    assert.deepEqual(evidence.rows[0], { old_effective: false, old_quantity: 2, new_id: evidence.rows[0].new_id, new_effective: true, new_quantity: 2, new_product: replacementProductId, new_brand: replacementBrandId, total: "150.00", restores: 1, issues: 1, zero_entitlement: 1, replacement_evidence: 1 });
    const originalPool = (await pg.query(`SELECT "stockQuantity","knownInventoryCost"::text AS cost FROM "${originalTable}" WHERE id=$1`, [originalPoolId])).rows[0];
    const replacementPool = (await pg.query(`SELECT "stockQuantity","knownInventoryCost"::text AS cost FROM "${replacementTable}" WHERE id=$1`, [replacementPoolId])).rows[0];
    assert.deepEqual(originalPool, { stockQuantity: 10, cost: "1000.00" });
    assert.deepEqual(replacementPool, { stockQuantity: 8, cost: expectedReplacementCost });
    assert.equal((await pg.query(`SELECT count(*)::int AS count FROM "EmployeeCommissionSource" WHERE "saleItemId"=$1`, [fixtureData.itemId])).rows[0].count, 1, "Original commission source remains historical evidence.");
    assert.equal((await pg.query(`SELECT count(*)::int AS count FROM "PaymentAllocation" WHERE "paymentId"='corr-payment'`)).rows[0].count, 1, "Existing customer allocation remains unchanged.");
    process.stdout.write(`PASS atomic ${label} replacement: original evidence retained, replacement item/inventory/commission/schedule evidence linked\n`);
  }
  await verifyReplacement(replaceProduct, "corr-product-replacement", null, "corr-product-replacement", "corr-product-replace-original", "Product", "Product", "800.00", "different-product");
  await verifyReplacement(replaceBrand, "corr-product-variants", "corr-pb-new", "corr-pb-new", "corr-pb-old", "ProductBrand", "ProductBrand", "1200.00", "same-product-brand");

  const invalidBrandDraft = { saleId: replaceStockFail.saleId, requestKey: randomUUID(), reason: "Correct invalid variant association", expectedUpdatedAt: await readUpdatedAt(replaceStockFail.saleId), salesEmployeeId: replaceStockFail.employeeId, inventoryRecordingErrorConfirmed: true,
    lines: [{ saleItemId: replaceStockFail.itemId, productId: "corr-product-replacement", productBrandId: "corr-pb-new", quantity: 2, unitPrice: "75.00" }], monthlyAmount: "100.00", firstDueDate: "2027-01-15" };
  const invalidBrandReview = await reviewSaleCorrection("corr-admin", invalidBrandDraft);
  assert.equal(invalidBrandReview.success, false);
  assert.match(invalidBrandReview.error, /does not belong/);
  const stockReplacementDraft = { ...invalidBrandDraft, requestKey: randomUUID(), reason: "Correct to unavailable product", expectedUpdatedAt: await readUpdatedAt(replaceStockFail.saleId), lines: [{ ...invalidBrandDraft.lines[0], productId: "corr-product-stock", productBrandId: null }] };
  const stockReplacementReview = await reviewSaleCorrection("corr-admin", stockReplacementDraft);
  assert.equal(stockReplacementReview.success, false);
  assert.match(stockReplacementReview.error, /Insufficient stock/);
  assert.equal((await pg.query(`SELECT count(*)::int AS count FROM "SaleCorrection" WHERE "saleId"=$1`, [replaceStockFail.saleId])).rows[0].count, 0);
  assert.equal((await pg.query(`SELECT effective FROM "SaleItem" WHERE id=$1`, [replaceStockFail.itemId])).rows[0].effective, true);
  process.stdout.write("PASS replacement rejection: invalid brand ownership and insufficient replacement stock leave original sale unchanged\n");

  const overpayDraft = { saleId: replaceOverpay.saleId, requestKey: randomUUID(), reason: "Correct sale below collected amount", expectedUpdatedAt: await readUpdatedAt(replaceOverpay.saleId), salesEmployeeId: replaceOverpay.employeeId, inventoryRecordingErrorConfirmed: true,
    lines: [{ saleItemId: replaceOverpay.itemId, productId: "corr-product-replacement", productBrandId: null, quantity: 2, unitPrice: "75.00" }], monthlyAmount: "100.00", firstDueDate: "2027-01-15" };
  const overpayReview = await reviewSaleCorrection("corr-admin", overpayDraft);
  assert.equal(overpayReview.success, false);
  assert.match(overpayReview.error, /posted receipts exceed/);
  assert.equal((await pg.query(`SELECT count(*)::int AS count FROM "PaymentAllocation" WHERE "paymentId"='corr-replace-overpay-payment'`)).rows[0].count, 1);
  assert.equal((await pg.query(`SELECT count(*)::int AS count FROM "SaleCorrection" WHERE "saleId"=$1`, [replaceOverpay.saleId])).rows[0].count, 0);
  process.stdout.write("PASS replacement overpayment guard: corrected total below received amount rejected without changing customer payment allocation\n");

  const stockDraft = correctionDraft(stockFail.saleId, stockFail.itemId, 3);
  stockDraft.expectedUpdatedAt = await readUpdatedAt(stockFail.saleId);
  const stockReview = await reviewSaleCorrection("corr-admin", stockDraft);
  assert.equal(stockReview.success, false);
  assert.match(stockReview.error, /Insufficient stock/);
  assert.equal((await pg.query(`SELECT count(*)::int AS count FROM "SaleCorrection" WHERE "saleId"=$1`, [stockFail.saleId])).rows[0].count, 0);
  process.stdout.write("PASS insufficient stock: correction rejected before financial writes\n");

  const rollbackReplacementDraft = { saleId: rollbackReplacement.saleId, requestKey: randomUUID(), reason: "Correct replacement with injected failure", expectedUpdatedAt: await readUpdatedAt(rollbackReplacement.saleId), salesEmployeeId: rollbackReplacement.employeeId, inventoryRecordingErrorConfirmed: true,
    lines: [{ saleItemId: rollbackReplacement.itemId, productId: "corr-product-replacement", productBrandId: null, quantity: 2, unitPrice: "75.00" }], monthlyAmount: "100.00", firstDueDate: "2027-01-15" };
  await pg.query(`CREATE FUNCTION public.test_fail_sale_correction_commission() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW."correctionId" IS NOT NULL THEN RAISE EXCEPTION 'injected commission failure' USING ERRCODE='P0001'; END IF; RETURN NEW; END $$; CREATE TRIGGER zz_test_fail_sale_correction_commission BEFORE INSERT ON public."EmployeeCommissionAdjustment" FOR EACH ROW EXECUTE FUNCTION public.test_fail_sale_correction_commission()`);
  const rollbackReplacementReview = await reviewSaleCorrection("corr-admin", rollbackReplacementDraft);
  assert.equal(rollbackReplacementReview.success, true, rollbackReplacementReview.success ? "" : rollbackReplacementReview.error);
  const originalRollbackState = await pg.query(`SELECT p."stockQuantity",p."knownInventoryCost"::text AS cost,i.effective,s."totalAmount"::text AS total,(SELECT count(*)::int FROM "SaleCorrection" WHERE "saleId"=s.id) AS corrections,(SELECT count(*)::int FROM "SaleItem" WHERE "saleId"=s.id AND effective) AS active_items FROM "Sale" s JOIN "SaleItem" i ON i.id=$2 JOIN "Product" p ON p.id=i."productId" WHERE s.id=$1`, [rollbackReplacement.saleId, rollbackReplacement.itemId]);
  const rollbackReplacementResult = await applySaleCorrection("corr-admin", rollbackReplacementDraft, rollbackReplacementReview.value.stateDigest, rollbackReplacementReview.value.payloadDigest);
  assert.equal(rollbackReplacementResult.success, false);
  const finalRollbackState = await pg.query(`SELECT p."stockQuantity",p."knownInventoryCost"::text AS cost,i.effective,s."totalAmount"::text AS total,(SELECT count(*)::int FROM "SaleCorrection" WHERE "saleId"=s.id) AS corrections,(SELECT count(*)::int FROM "SaleItem" WHERE "saleId"=s.id AND effective) AS active_items FROM "Sale" s JOIN "SaleItem" i ON i.id=$2 JOIN "Product" p ON p.id=i."productId" WHERE s.id=$1`, [rollbackReplacement.saleId, rollbackReplacement.itemId]);
  assert.deepEqual(finalRollbackState.rows, originalRollbackState.rows, "Replacement failure after inventory staging must roll back every stage.");
  assert.equal((await pg.query(`SELECT count(*)::int AS count FROM "InventoryMovement" WHERE "saleId"=$1 AND type='SALE_CORRECTION'`, [rollbackReplacement.saleId])).rows[0].count, 0);
  process.stdout.write("PASS injected replacement commission failure: original restoration, replacement issue, costing, item states and correction history fully rolled back\n");
  const rollbackDraft = correctionDraft(rollback.saleId, rollback.itemId, 3);
  rollbackDraft.expectedUpdatedAt = await readUpdatedAt(rollback.saleId);
  const rollbackReview = await reviewSaleCorrection("corr-admin", rollbackDraft);
  assert.equal(rollbackReview.success, true, rollbackReview.success ? "" : rollbackReview.error);
  const rollbackResult = await applySaleCorrection("corr-admin", rollbackDraft, rollbackReview.value.stateDigest, rollbackReview.value.payloadDigest);
  assert.equal(rollbackResult.success, false);
  const rollbackState = (await pg.query(`SELECT p."stockQuantity",p."knownInventoryCost"::text AS cost,i.quantity,s."totalAmount"::text AS total,(SELECT count(*)::int FROM "SaleCorrection" WHERE "saleId"=s.id) AS corrections,(SELECT count(*)::int FROM "InventoryMovement" WHERE "saleId"=s.id AND type='SALE_CORRECTION') AS movements,(SELECT count(*)::int FROM "Installment" WHERE "saleId"=s.id AND "scheduleCurrent") AS current_schedules FROM "Sale" s JOIN "SaleItem" i ON i."saleId"=s.id JOIN "Product" p ON p.id=i."productId" WHERE s.id=$1`, [rollback.saleId])).rows[0];
  assert.deepEqual(rollbackState, { stockQuantity: 8, cost: "800.00", quantity: 2, total: "200.00", corrections: 0, movements: 0, current_schedules: 1 });
  process.stdout.write("PASS injected commission persistence failure: inventory, correction, item, sale and schedule writes fully rolled back\n");
  await pg.query(`DROP TRIGGER zz_test_fail_sale_correction_commission ON public."EmployeeCommissionAdjustment"; DROP FUNCTION public.test_fail_sale_correction_commission()`);
  const rollbackSnapshot = async () => (await pg.query(`SELECT p."stockQuantity",p."knownInventoryCost"::text AS cost,i.quantity,i.effective,
    s."totalAmount"::text AS total,s.status,s."salesEmployeeId",
    (SELECT count(*)::int FROM "SaleCorrection" WHERE "saleId"=s.id) AS corrections,
    (SELECT count(*)::int FROM "InventoryMovement" WHERE "saleId"=s.id AND type='SALE_CORRECTION') AS movements,
    (SELECT count(*)::int FROM "Installment" WHERE "saleId"=s.id AND "scheduleCurrent") AS current_schedules,
    (SELECT count(*)::int FROM "SaleScheduleRevision" WHERE "saleId"=s.id) AS schedule_revisions,
    (SELECT count(*)::int FROM "EmployeeCommissionAdjustment" a JOIN "EmployeeCommissionSource" c ON c.id=a."sourceId" JOIN "SaleItem" si ON si.id=c."saleItemId" WHERE si."saleId"=s.id) AS adjustments
    FROM "Sale" s JOIN "SaleItem" i ON i."saleId"=s.id JOIN "Product" p ON p.id=i."productId" WHERE s.id=$1`, [rollback.saleId])).rows[0];
  const stageFailures = [
    { name: "inventory and cost", table: "Product", trigger: "BEFORE UPDATE ON public.\"Product\"", fn: `IF OLD.id='corr-product-rollback' AND NEW."stockQuantity"<>OLD."stockQuantity" THEN RAISE EXCEPTION 'injected inventory cost failure' USING ERRCODE='P0001'; END IF;` },
    { name: "movement evidence", table: "InventoryMovement", trigger: "BEFORE INSERT ON public.\"InventoryMovement\"", fn: `IF NEW."saleId"='${rollback.saleId}' AND NEW.type='SALE_CORRECTION' THEN RAISE EXCEPTION 'injected movement persistence failure' USING ERRCODE='P0001'; END IF;` },
    { name: "sale update", table: "Sale", trigger: "BEFORE UPDATE ON public.\"Sale\"", fn: `IF OLD.id='${rollback.saleId}' AND NEW."totalAmount"<>OLD."totalAmount" THEN RAISE EXCEPTION 'injected sale update failure' USING ERRCODE='P0001'; END IF;` },
    { name: "schedule revision", table: "Installment", trigger: "BEFORE UPDATE ON public.\"Installment\"", fn: `IF OLD."saleId"='${rollback.saleId}' AND OLD."scheduleCurrent" AND NOT NEW."scheduleCurrent" THEN RAISE EXCEPTION 'injected schedule revision failure' USING ERRCODE='P0001'; END IF;` },
  ];
  for (const [index, stage] of stageFailures.entries()) {
    const draft = correctionDraft(rollback.saleId, rollback.itemId, 3);
    draft.expectedUpdatedAt = await readUpdatedAt(rollback.saleId);
    draft.reason = `Verify full rollback after injected ${stage.name} write failure`;
    const review = await reviewSaleCorrection("corr-admin", draft);
    assert.equal(review.success, true, review.success ? "" : review.error);
    const before = await rollbackSnapshot();
    const fnName = `test_sale_correction_stage_${index}`;
    const triggerName = `zz_sale_correction_stage_${index}`;
    await pg.query(`CREATE FUNCTION public.${fnName}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN ${stage.fn} RETURN NEW; END $$; CREATE TRIGGER ${triggerName} ${stage.trigger} FOR EACH ROW EXECUTE FUNCTION public.${fnName}()`);
    try {
      const result = await applySaleCorrection("corr-admin", draft, review.value.stateDigest, review.value.payloadDigest);
      assert.equal(result.success, false, `${stage.name} failure must reject the correction.`);
    } finally {
      await pg.query(`DROP TRIGGER ${triggerName} ON public."${stage.table}"; DROP FUNCTION public.${fnName}()`);
    }
    assert.deepEqual(await rollbackSnapshot(), before, `${stage.name} failure left partial correction state.`);
    process.stdout.write(`PASS injected ${stage.name} write failure: complete sale, stock, cost, commission, schedule and audit state rolled back\n`);
  }
} finally {
  await pg?.end().catch(() => {});
  if (work) rmSync(work, { recursive: true, force: true });
  if (container && /^[a-f0-9]{64}$/.test(container)) docker("stop", container);
}
