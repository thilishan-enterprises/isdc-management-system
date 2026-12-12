import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Client } from "pg";
import Module from "node:module";
import "tsx/cjs";
import { isolatedDatabaseEnvironment, validateDisposableDatabaseTarget } from "./database-target-safety.mjs";

const suffix = randomBytes(6).toString("hex");
const containerName = `isdc-bill-3481-${suffix}`;
const password = randomBytes(24).toString("hex");
const docker = (...args) => execFileSync("docker", ["--context", "desktop-linux", ...args], { encoding: "utf8", timeout: 60_000, windowsHide: true });
let container, pg, work, prisma;
const run = (args, env, expected = 0) => {
  const result = spawnSync(process.execPath, args, { encoding: "utf8", env, timeout: 180_000, windowsHide: true });
  assert.equal(result.status, expected, result.stderr || result.stdout);
  return result;
};
try {
  container = docker("run", "--rm", "-d", "--name", containerName, "-p", "127.0.0.1::5432", "-e", "POSTGRES_USER=reconcile_test", "-e", `POSTGRES_PASSWORD=${password}`, "postgres:16").trim();
  const binding = JSON.parse(docker("inspect", container))[0].NetworkSettings.Ports["5432/tcp"][0];
  const databaseUrl = `postgresql://reconcile_test:${password}@127.0.0.1:${binding.HostPort}/postgres`;
  validateDisposableDatabaseTarget(databaseUrl, { expectedDatabase: "postgres", expectedPort: Number(binding.HostPort) });
  for (let deadline = Date.now() + 30_000; !pg && Date.now() < deadline;) {
    const candidate = new Client({ connectionString: databaseUrl, connectionTimeoutMillis: 1_000 });
    try { await candidate.connect(); pg = candidate; } catch { await candidate.end().catch(() => {}); await new Promise((done) => setTimeout(done, 250)); }
  }
  assert.ok(pg);
  work = mkdtempSync(join(tmpdir(), "isdc-bill-3481-"));
  const migrationTarget = join(work, "migrations");
  for (const entry of readdirSync(resolve("prisma/migrations"), { withFileTypes: true }).filter((item) => item.isDirectory())) cpSync(resolve("prisma/migrations", entry.name), join(migrationTarget, entry.name), { recursive: true });
  const config = join(work, "prisma.config.mjs");
  writeFileSync(config, `export default { schema: ${JSON.stringify(resolve("prisma/schema.prisma"))}, migrations: { path: ${JSON.stringify(migrationTarget)} }, datasource: { url: process.env.DATABASE_URL } };\n`);
  run(["node_modules/prisma/build/index.js", "migrate", "deploy", "--config", config], isolatedDatabaseEnvironment(databaseUrl));

  await pg.query("SET session_replication_role=replica");
  await pg.query(`
    INSERT INTO "User" (id,username,"passwordHash",role,"isActive","createdAt","updatedAt") VALUES ('reconcile-admin','reconcile-admin','x','ADMIN',true,NOW(),NOW());
    INSERT INTO "Employee" (id,"fullName","isActive","createdAt","updatedAt") VALUES ('reconcile-sales','Reconciliation Salesperson',true,NOW(),NOW());
    INSERT INTO "Customer" (id,"fullName",nic,mobile,address,"createdAt","updatedAt") VALUES ('reconcile-customer','Historical Customer','HIST-1','0770000000','Fixture',NOW(),NOW());
    INSERT INTO "Product" (id,name,price,"stockQuantity","stockInitialized","knownInventoryCost","inventoryCostKnown","salesCommission","isActive","createdAt","updatedAt") VALUES
      ('putu-product','Vintage Putu',19900,8,true,80000,true,500,true,NOW(),NOW()),('other-product','Other Product',5000,19,true,19000,true,100,true,NOW(),NOW());
    INSERT INTO "Sale" (id,"billNumber","customerId","salesEmployeeId","saleDate","totalAmount","advancePayment",status,"createdAt","updatedAt") VALUES
      ('sale-3481','3481','reconcile-customer','reconcile-sales',CURRENT_DATE,25000,5000,'ACTIVE',NOW(),NOW()),
      ('sale-4252','4252','reconcile-customer','reconcile-sales',CURRENT_DATE,1000,0,'ACTIVE',NOW(),NOW());
    INSERT INTO "SaleItem" (id,"saleId","productId","productName",quantity,"unitPrice","lineTotal","stockDeducted",effective) VALUES
      ('putu-line','sale-3481','putu-product','Vintage Putu',2,19900,20000,true,true),
      ('other-line','sale-3481','other-product','Other Product',1,5000,5000,true,true),
      ('bill-4252-line','sale-4252','other-product','Other Product',1,1000,1000,false,true);
    INSERT INTO "Installment" (id,"saleId","installmentNumber","dueDate","scheduledAmount","scheduleCurrent","createdAt","updatedAt") VALUES
      ('inst-1','sale-3481',1,CURRENT_DATE+30,10000,true,NOW(),NOW()),('inst-2','sale-3481',2,CURRENT_DATE+60,10000,true,NOW(),NOW()),
      ('inst-4252','sale-4252',1,CURRENT_DATE+30,1000,true,NOW(),NOW());
    INSERT INTO "CollectionBatch" (id,"collectionDate","enteredByUserId",kind,"requestKey","requestDigest","createdAt") VALUES ('batch-1',CURRENT_DATE,'reconcile-admin','INDIVIDUAL','00000000-0000-4000-8000-000000000001',repeat('a',64),NOW());
    INSERT INTO "Payment" (id,"saleId","collectionBatchId","collectedById",amount,"paymentDate",status,"commissionAmount","createdAt","updatedAt") VALUES ('payment-1','sale-3481','batch-1','reconcile-sales',3000,NOW(),'POSTED',0,NOW(),NOW());
    INSERT INTO "PaymentAllocation" (id,"paymentId","installmentId",amount) VALUES ('allocation-1','payment-1','inst-1',3000);
    INSERT INTO "EmployeeCommissionSource" (id,"employeeId","saleItemId","businessDate","productName",quantity,"unitCommission",amount) VALUES
      ('putu-commission','reconcile-sales','putu-line',CURRENT_DATE,'Vintage Putu',2,500,1000),('other-commission','reconcile-sales','other-line',CURRENT_DATE,'Other Product',1,100,100);
    INSERT INTO "InventoryMovement" (id,"productId","productNameSnapshot",type,direction,quantity,"previousStock","resultingStock","businessDate","costBasis","movementCost","previousKnownCost","resultingKnownCost","previousCostKnown","resultingCostKnown","saleId","saleItemId","actorUserId",reason,"originatingEventKey") VALUES
      ('putu-issue','putu-product','Vintage Putu','SALE_ISSUE','OUT',2,10,8,CURRENT_DATE,'AVERAGE',20000,100000,80000,true,true,'sale-3481','putu-line','reconcile-admin','Original issue','putu-original'),
      ('other-issue','other-product','Other Product','SALE_ISSUE','OUT',1,20,19,CURRENT_DATE,'AVERAGE',1000,20000,19000,true,true,'sale-3481','other-line','reconcile-admin','Original issue','other-original');
  `);
  await pg.query("SET session_replication_role=origin");

  const env = isolatedDatabaseEnvironment(databaseUrl);
  delete env.DATABASE_URL;
  delete env.TEST_DATABASE_URL;
  env.HISTORICAL_RECONCILIATION_DATABASE_URL = databaseUrl;
  const cli = ["--import", "./scripts/tsx-userinfo-fallback.mjs", "--import", "tsx", "scripts/reconcile-bill-3481.mjs", "--actor-user-id", "reconcile-admin", "--expected-host", "127.0.0.1", "--expected-database", "postgres"];
  const previewRun = run(cli, env);
  let preview = JSON.parse(previewRun.stdout);
  assert.equal(preview.review.financials.proposedTotal, "44800.00");
  assert.equal(preview.review.financials.proposedOutstanding, "36800.00");
  assert.equal(preview.review.inventoryImpact, "No change");
  assert.equal(preview.review.commissionImpact, "No change");
  assert.equal(preview.bill4252.count, 1);
  const previewFile = join(work, "preview.json");
  writeFileSync(previewFile, JSON.stringify(preview));
  const applyArgs = [...cli, "--apply", "--preview-file", previewFile, "--authorize-apply", "APPLY BILL 3481"];
  assert.match(run(cli.map((argument) => argument === "127.0.0.1" ? "localhost" : argument), env, 1).stderr, /exact --expected-host/);
  assert.match(run(cli.map((argument) => argument === "postgres" ? "wrong_database" : argument), env, 1).stderr, /exact --expected-host/);
  assert.match(run(applyArgs.slice(0, -2), env, 1).stderr, /Apply requires --authorize-apply/);
  await pg.query(`UPDATE "Sale" SET "updatedAt"="updatedAt"+interval '1 second' WHERE id='sale-3481'`);
  assert.match(run(applyArgs, env, 1).stderr, /changed after it was opened/);
  assert.equal((await pg.query(`SELECT count(*)::int count FROM "SaleCorrection"`)).rows[0].count, 0);
  preview = JSON.parse(run(cli, env).stdout);
  writeFileSync(previewFile, JSON.stringify(preview));
  const applied = JSON.parse(run(applyArgs, env).stdout);
  assert.equal(applied.status, "applied-and-verified");
  const state = (await pg.query(`SELECT s."totalAmount"::text,s."advancePayment"::text,i."lineTotal"::text,(SELECT amount::text FROM "Payment" WHERE id='payment-1') payment,
    (SELECT count(*)::int FROM "SaleScheduleRevision" WHERE "saleId"=s.id) revisions,(SELECT count(*)::int FROM "SaleCorrection" WHERE "saleId"=s.id) corrections,
    (SELECT count(*)::int FROM "InventoryMovement" WHERE "correctionId" IS NOT NULL) correction_inventory,(SELECT count(*)::int FROM "EmployeeCommissionAdjustment" WHERE "correctionId" IS NOT NULL) correction_commission
    FROM "Sale" s JOIN "SaleItem" i ON i.id='putu-line' WHERE s.id='sale-3481'`)).rows[0];
  assert.deepEqual(state, { totalAmount: "44800.00", advancePayment: "5000.00", lineTotal: "39800.00", payment: "3000.00", revisions: 1, corrections: 1, correction_inventory: 0, correction_commission: 0 });
  const replay = JSON.parse(run(applyArgs, env).stdout);
  assert.equal(replay.correctionId, applied.correctionId);
  assert.equal((await pg.query(`SELECT count(*)::int count FROM "SaleCorrection" WHERE "saleId"='sale-3481'`)).rows[0].count, 1);
  const audit = JSON.parse(run(["scripts/audit-financial-integrity.mjs", "--confirm-read-only", "--fail-on-error"], { ...env, FINANCIAL_AUDIT_DATABASE_URL: databaseUrl }).stdout);
  assert.deepEqual(audit.findings, []);
  process.env.DATABASE_URL = databaseUrl;
  process.env.NODE_ENV = "test";
  const resolveModule = Module._resolveFilename;
  Module._resolveFilename = function(request, ...options) {
    if (request === "server-only") return resolve("node_modules/next/dist/compiled/server-only/empty.js");
    return resolveModule.call(this, request, ...options);
  };
  const loadTs = Module.createRequire(import.meta.url);
  ({ prisma } = loadTs("../src/lib/prisma.ts"));
  const { customerFinancialSummaries, collectionOverview } = loadTs("../src/lib/collection-views.ts");
  const { findSalesForExport, salesExportCsv } = loadTs("../src/lib/sales-export.ts");
  const { reviewSaleCorrection, applySaleCorrection } = loadTs("../src/lib/sale-correction-management.ts");
  const summary = (await customerFinancialSummaries(["reconcile-customer"])).get("reconcile-customer");
  assert.equal(summary.totalSales, "45800.00");
  assert.equal(summary.totalReceived, "8000.00");
  assert.equal(summary.outstanding, "37800.00");
  assert.equal((await collectionOverview(new Date().toISOString().slice(0, 10))).outstanding.toFixed(2), "37800.00");
  const exported = salesExportCsv(await findSalesForExport({ id: "sale-3481" }));
  assert.match(exported, /"44800\.00","5000\.00","3000\.00","8000\.00","36800\.00"/);
  const sale = await prisma.sale.findUniqueOrThrow({ where: { id: "sale-3481" } });
  const subsequentDraft = {
    ...preview.draft,
    requestKey: "00000000-0000-4000-8000-000000000348",
    reason: "Fixture verifies subsequent ordinary price correction",
    expectedUpdatedAt: sale.updatedAt.toISOString(),
    lines: preview.draft.lines.map((line) => line.saleItemId === "other-line" ? { ...line, unitPrice: "5100.00" } : line),
  };
  const subsequent = await reviewSaleCorrection("reconcile-admin", subsequentDraft);
  assert.equal(subsequent.success, true, subsequent.error);
  const posted = await applySaleCorrection("reconcile-admin", subsequentDraft, subsequent.value.stateDigest, subsequent.value.payloadDigest);
  assert.equal(posted.success, true, posted.error);
  assert.equal(posted.value.sequence, 2);
  await pg.query("SET session_replication_role=replica");
  await pg.query(`
    UPDATE "Sale" SET "billNumber"='3480' WHERE id='sale-3481';
    INSERT INTO "Sale" (id,"billNumber","customerId","salesEmployeeId","saleDate","totalAmount","advancePayment",status,"createdAt","updatedAt")
    VALUES ('parent-only','3481','reconcile-customer','reconcile-sales',CURRENT_DATE,56600,10000,'ACTIVE',NOW(),NOW());
    INSERT INTO "SaleItem" (id,"saleId","productId","productName",quantity,"unitPrice","lineTotal","stockDeducted",effective) VALUES
      ('parent-putu','parent-only','putu-product','Vintage Putu',1,19900,19900,false,true),
      ('parent-other','parent-only','other-product','Steel Half Amlari',1,26800,26800,false,true);
    INSERT INTO "Installment" (id,"saleId","installmentNumber","dueDate","scheduledAmount","scheduleCurrent","createdAt","updatedAt")
      SELECT 'parent-inst-'||n,'parent-only',n,CURRENT_DATE+30*n,CASE WHEN n=1 THEN 31600 ELSE 2500 END,true,NOW(),NOW()
      FROM generate_series(1,7) n;
    INSERT INTO "Payment" (id,"saleId","collectionBatchId","collectedById",amount,"paymentDate",status,"commissionAmount","createdAt","updatedAt")
      VALUES ('parent-payment','parent-only','batch-1','reconcile-sales',31500,NOW(),'POSTED',0,NOW(),NOW());
    INSERT INTO "PaymentAllocation" (id,"paymentId","installmentId",amount) VALUES
      ('parent-allocation','parent-payment','parent-inst-1',31500);
  `);
  await pg.query("SET session_replication_role=origin");
  const parentPreview = JSON.parse(run(cli, env).stdout);
  assert.equal(parentPreview.review.financials.currentTotal, "56600.00");
  assert.equal(parentPreview.review.financials.proposedTotal, "46700.00");
  assert.equal(parentPreview.review.financials.grossReceived, "41500.00");
  assert.equal(parentPreview.review.financials.proposedOutstanding, "5200.00");
  const ordinaryParentReview = await reviewSaleCorrection("reconcile-admin", parentPreview.draft);
  assert.equal(ordinaryParentReview.success, false);
  assert.match(ordinaryParentReview.error, /does not match its effective product lines/);
  writeFileSync(previewFile, JSON.stringify(parentPreview));
  assert.equal(JSON.parse(run(applyArgs, env).stdout).totalAmount, "46700.00");
  const parentState = (await pg.query(`SELECT
    (SELECT amount::text FROM "PaymentAllocation" WHERE id='parent-allocation') AS allocation,
    (SELECT sum("scheduledAmount")::text FROM "Installment" WHERE "saleId"='parent-only' AND "scheduleCurrent") AS schedule,
    (SELECT count(*)::int FROM "Installment" WHERE "saleId"='parent-only' AND NOT "scheduleCurrent") AS historical
  `)).rows[0];
  assert.deepEqual(parentState, { allocation: "31500.00", schedule: "5200.00", historical: 7 });
  process.stdout.write("PASS parent-total-only reconciliation with exact historical totals and preserved allocations\n");
  process.stdout.write("PASS target and authorization guards, zero-finding audit, customer summary, collections report, CSV export, and subsequent ordinary correction\n");
  process.stdout.write("PASS preview, exact totals, payments, schedule revision, commission/inventory preservation, bill 4252 no-op, and idempotent replay\n");
} finally {
  await prisma?.$disconnect();
  await pg?.end().catch(() => {});
  if (container) { try { docker("rm", "-f", container); } catch {} }
  if (work) rmSync(work, { recursive: true, force: true });
}
