import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync, writeFileSync, cpSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { Client } from "pg";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { isolatedDatabaseEnvironment, validateDisposableDatabaseTarget } from "./database-target-safety.mjs";

const suffix = randomBytes(6).toString("hex");
const name = `isdc-sale-correction-upgrades-${suffix}`;
const password = randomBytes(24).toString("hex");
const docker = (...args) => execFileSync("docker", ["--context", "desktop-linux", ...args], { encoding: "utf8", timeout: 60_000, windowsHide: true });
let container;
let admin;
let work;
const assertSuccess = (result, label) => {
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  if (result.error) throw result.error;
  assert.equal(result.status, 0, `${label} failed.`);
};
try {
  container = docker("run", "--rm", "-d", "--name", name, "-p", "127.0.0.1::5432", "-e", "POSTGRES_USER=upgrade_test", "-e", `POSTGRES_PASSWORD=${password}`, "postgres:16").trim();
  assert.match(container, /^[a-f0-9]{64}$/);
  const [identity] = JSON.parse(docker("inspect", container));
  assert.equal(identity.Config.Image, "postgres:16");
  const binding = identity.NetworkSettings.Ports["5432/tcp"][0];
  assert.equal(binding.HostIp, "127.0.0.1");
  const baseUrl = `postgresql://upgrade_test:${password}@127.0.0.1:${binding.HostPort}/postgres`;
  validateDisposableDatabaseTarget(baseUrl, { expectedDatabase: "postgres", expectedPort: Number(binding.HostPort) });
  const deadline = Date.now() + 30_000;
  while (!admin && Date.now() < deadline) {
    const candidate = new Client({ connectionString: baseUrl, connectionTimeoutMillis: 1200 });
    try { await candidate.connect(); admin = candidate; }
    catch { await candidate.end().catch(() => {}); await new Promise(resolveWait => setTimeout(resolveWait, 250)); }
  }
  assert.ok(admin, "Loopback disposable PostgreSQL did not start.");
  const identityRow = (await admin.query("SELECT current_user AS actor, current_database() AS db, current_setting('server_version_num')::int AS version")).rows[0];
  assert.deepEqual({ actor: identityRow.actor, db: identityRow.db }, { actor: "upgrade_test", db: "postgres" });
  assert.ok(identityRow.version >= 160000 && identityRow.version < 170000);
  await admin.query('CREATE DATABASE audit_pre_correction');
  await admin.query('CREATE DATABASE upgrade_from_42');

  work = mkdtempSync(join(tmpdir(), "isdc-sale-correction-upgrade-"));
  const source = resolve("prisma/migrations");
  const names = readdirSync(source, { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => entry.name).sort();
  const index39 = names.indexOf("20261207100000_vehicle_management");
  const index42 = names.indexOf("20261208140000_collection_submission");
  const index43 = names.indexOf("20261208160000_sale_correction_inventory_enum");
  const index44 = names.indexOf("20261208170000_sale_correction_inventory_evidence");
  const index45 = names.indexOf("20261209100000_sales_commission_source_history");
  assert.deepEqual([index39, index42, index43, index44, index45], [38, 41, 42, 43, 44]);
  const stage = (label, migrationNames) => {
    const root = join(work, label);
    const migrationPath = join(root, "migrations");
    for (const migration of migrationNames) cpSync(join(source, migration), join(migrationPath, migration), { recursive: true });
    const config = join(root, "prisma.config.mjs");
    writeFileSync(config, `export default { schema: ${JSON.stringify(resolve("prisma/schema.prisma"))}, migrations: { path: ${JSON.stringify(migrationPath)} }, datasource: { url: process.env.DATABASE_URL } };\n`);
    return config;
  };
  const migrationDirs = names.filter(entry => entry !== "migration_lock.toml");
  const preConfig = stage("pre", migrationDirs.slice(0, index39 + 1));
  const upgradeConfig = stage("upgrade", migrationDirs.slice(0, index42 + 1));
  const envFor = database => isolatedDatabaseEnvironment(baseUrl.replace(/\/postgres$/, `/${database}`));
  assertSuccess(spawnSync(process.execPath, ["node_modules/prisma/build/index.js", "migrate", "deploy", "--config", preConfig], { encoding: "utf8", env: envFor("audit_pre_correction"), timeout: 180_000, windowsHide: true }), "Migration 39 fixture");
  const pre = new Client({ connectionString: baseUrl.replace(/\/postgres$/, "/audit_pre_correction") });
  await pre.connect();
  try {
    await pre.query(`INSERT INTO "Customer" (id,"fullName",nic,mobile,address,"createdAt","updatedAt") VALUES ('audit-pre-customer','Synthetic pre-correction','AUDIT-PRE-NIC','0770000001','Fixture',NOW(),NOW())`);
    await pre.query(`INSERT INTO "Product" (id,name,price,"createdAt","updatedAt") VALUES ('audit-pre-product','Audit fixture product',100,NOW(),NOW())`);
    await pre.query(`INSERT INTO "Sale" (id,"billNumber","customerId","totalAmount","advancePayment",status,"createdAt","updatedAt") VALUES ('audit-pre-sale','PRE-OLD','audit-pre-customer',200,0,'ACTIVE',NOW(),NOW())`);
    await pre.query(`INSERT INTO "SaleItem" (id,"saleId","productId","productName",quantity,"unitPrice","lineTotal") VALUES ('audit-pre-item','audit-pre-sale','audit-pre-product','Audit fixture product',2,100,200)`);
    await pre.query("SET session_replication_role=replica");
    await pre.query(`UPDATE "Sale" SET "billNumber"='PRE-NEW' WHERE id='audit-pre-sale'`);
    await pre.query(`UPDATE "SaleItem" SET "unitPrice"=125 WHERE id='audit-pre-item'`);
    await pre.query("SET session_replication_role=origin");
  } finally { await pre.end(); }
  const auditEnv = isolatedDatabaseEnvironment(baseUrl.replace(/\/postgres$/, "/audit_pre_correction"));
  auditEnv.FINANCIAL_AUDIT_DATABASE_URL = auditEnv.DATABASE_URL;
  delete auditEnv.DATABASE_URL;
  const audit = spawnSync(process.execPath, ["scripts/audit-financial-integrity.mjs", "--confirm-read-only", "--pre-correction-schema"], { encoding: "utf8", env: auditEnv, timeout: 90_000, windowsHide: true });
  assert.equal(audit.status, 0, audit.stderr || audit.stdout);
  const report = JSON.parse(audit.stdout);
  assert.equal(report.schemaMode, "pre-correction compatible subset");
  assert.equal(report.checksRun.length, 6);
  assert.ok(report.findings.some(row => row.code === "SALE_LINE_ARITHMETIC" && row.record.saleId === "audit-pre-sale"));
  assert.ok(!report.findings.some(row => row.code === "BILL_NUMBER_AUDIT_DRIFT" && row.record.saleId === "audit-pre-sale"));
  const preCheck = new Client({ connectionString: baseUrl.replace(/\/postgres$/, "/audit_pre_correction") });
  await preCheck.connect();
  try {
    assert.equal((await preCheck.query(`SELECT to_regclass('public."SaleCorrection"') AS relation`)).rows[0].relation, null);
    await preCheck.query("BEGIN READ ONLY");
    await assert.rejects(preCheck.query(`UPDATE "Sale" SET notes='nope' WHERE id='audit-pre-sale'`), { code: "25006" });
    await preCheck.query("ROLLBACK");
    assert.deepEqual((await preCheck.query(`SELECT s."billNumber",i."unitPrice"::text FROM "Sale" s JOIN "SaleItem" i ON i."saleId"=s.id WHERE s.id='audit-pre-sale'`)).rows[0], { billNumber: "PRE-NEW", unitPrice: "125.00" });
  } finally { await preCheck.end(); }
  process.stdout.write("PASS migration 39 pre-correction audit: 6 checks, manual unit-price edit detected, bill history limitation retained, no correction schema required, and no writes performed\n");

  assertSuccess(spawnSync(process.execPath, ["node_modules/prisma/build/index.js", "migrate", "deploy", "--config", upgradeConfig], { encoding: "utf8", env: envFor("upgrade_from_42"), timeout: 180_000, windowsHide: true }), "Migration 42 baseline");
  const upgraded = new Client({ connectionString: baseUrl.replace(/\/postgres$/, "/upgrade_from_42") });
  await upgraded.connect();
  try {
    await upgraded.query(`INSERT INTO "Employee" (id,"fullName","createdAt","updatedAt") VALUES ('upgrade-employee','Upgrade fixture employee',NOW(),NOW())`);
    await upgraded.query(`INSERT INTO "User" (id,username,"passwordHash",role,"employeeId","createdAt","updatedAt") VALUES ('upgrade-admin','upgrade-admin','fixture','ADMIN','upgrade-employee',NOW(),NOW())`);
    await upgraded.query(`INSERT INTO "Customer" (id,"fullName",nic,mobile,address,"createdAt","updatedAt") VALUES ('upgrade-customer','Upgrade fixture','UPGRADE-NIC','0770000002','Fixture',NOW(),NOW())`);
    await upgraded.query(`INSERT INTO "Product" (id,name,price,"createdAt","updatedAt") VALUES ('upgrade-product','Upgrade product',100,NOW(),NOW())`);
    await upgraded.query("BEGIN");
    await upgraded.query(`INSERT INTO "Sale" (id,"billNumber","customerId","totalAmount","advancePayment",status,"createdAt","updatedAt") VALUES ('upgrade-sale','UP-42','upgrade-customer',200,20,'ACTIVE',NOW(),NOW())`);
    await upgraded.query(`INSERT INTO "SaleItem" (id,"saleId","productId","productName",quantity,"unitPrice","lineTotal","stockDeducted") VALUES ('upgrade-item','upgrade-sale','upgrade-product','Upgrade product',2,100,200,true)`);
    await upgraded.query(`INSERT INTO "Installment" (id,"saleId","installmentNumber","dueDate","scheduledAmount","createdAt","updatedAt") VALUES ('upgrade-installment','upgrade-sale',1,CURRENT_DATE,180,NOW(),NOW())`);
    await upgraded.query("COMMIT");
    await upgraded.query("BEGIN");
    await upgraded.query(`INSERT INTO "InventoryCommand" (id,"actorId",key,digest,kind,result,"createdAt") VALUES ('upgrade-inventory-command','upgrade-admin','00000000-0000-4000-8000-000000000043',repeat('a',64),'OPENING_STOCK','{}'::jsonb,NOW())`);
    await upgraded.query(`UPDATE "Product" SET "stockQuantity"=8,"knownInventoryCost"=800,"inventoryCostKnown"=true WHERE id='upgrade-product'`);
    await upgraded.query(`INSERT INTO "InventoryMovement" (id,"productId","productNameSnapshot",type,direction,quantity,"previousStock","resultingStock","businessDate","inventoryCommandId","costBasis","movementCost","previousKnownCost","resultingKnownCost","previousCostKnown","resultingCostKnown","actorUserId",reason,"originatingEventKey") VALUES ('upgrade-opening','upgrade-product','Upgrade product','OPENING_STOCK','IN',8,0,8,CURRENT_DATE,'upgrade-inventory-command','OPENING',800,0,800,true,true,'upgrade-admin','Fixture opening stock','upgrade-opening')`);
    await upgraded.query(`UPDATE "Product" SET "stockQuantity"=6,"knownInventoryCost"=600 WHERE id='upgrade-product'`);
    await upgraded.query(`INSERT INTO "InventoryMovement" (id,"productId","productNameSnapshot",type,direction,quantity,"previousStock","resultingStock","costBasis","movementCost","previousKnownCost","resultingKnownCost","previousCostKnown","resultingCostKnown","saleId","saleItemId","actorUserId",reason,"originatingEventKey") VALUES ('upgrade-sale-issue','upgrade-product','Upgrade product','SALE_ISSUE','OUT',2,8,6,'AVERAGE',200,800,600,true,true,'upgrade-sale','upgrade-item','upgrade-admin','Fixture sale issue','upgrade-sale-issue')`);
    await upgraded.query("COMMIT");
    await upgraded.query(`INSERT INTO "CollectionBatch" (id,"collectionDate","enteredByUserId") VALUES ('upgrade-batch',NOW(),'upgrade-admin')`);
    await upgraded.query(`INSERT INTO "Payment" (id,"saleId","collectionBatchId","collectedById",amount,"paymentDate","commissionRate","commissionAmount","createdAt","updatedAt") VALUES ('upgrade-payment','upgrade-sale','upgrade-batch','upgrade-employee',20,NOW(),0,0,NOW(),NOW())`);
    await upgraded.query(`INSERT INTO "PaymentAllocation" (id,"paymentId","installmentId",amount) VALUES ('upgrade-allocation','upgrade-payment','upgrade-installment',20)`);
    // A previously paid commission is part of the legacy evidence preservation fixture.
    await upgraded.query(`INSERT INTO "EmployeeCommissionSource" (id,"employeeId","saleItemId","businessDate","postedAt","productName",quantity,"unitCommission",amount) VALUES ('upgrade-commission','upgrade-employee','upgrade-item',CURRENT_DATE,NOW(),'Upgrade product',2,5,10)`);
    await upgraded.query("BEGIN");
    await upgraded.query(`INSERT INTO "EmployeeCommissionPayment" (id,"employeeId",kind,"requestKey","actualDay",amount,"actorId",reason) VALUES ('upgrade-commission-paid','upgrade-employee','MANUAL','00000000-0000-4000-8000-000000000042',CURRENT_DATE,10,'upgrade-admin','Historical employee commission payment')`);
    await upgraded.query(`INSERT INTO "EmployeeCommissionPaymentAllocation" ("paymentId","businessDate",amount) VALUES ('upgrade-commission-paid',CURRENT_DATE,10)`);
    await upgraded.query("COMMIT");
  } catch (error) {
    // This fixture intentionally stops before financial operations if a required
    // pre-existing core row cannot be seeded; surface exact database error.
    process.stderr.write(`Upgrade preservation fixture seed failed: ${error.code ?? ""} ${error.message}\n`);
    throw error;
  } finally { await upgraded.end(); }

  const fullConfig = stage("upgrade", migrationDirs);
  assertSuccess(spawnSync(process.execPath, ["node_modules/prisma/build/index.js", "migrate", "deploy", "--config", fullConfig], { encoding: "utf8", env: envFor("upgrade_from_42"), timeout: 180_000, windowsHide: true }), "Migration 42-to-45 upgrade");
  const verify = new Client({ connectionString: baseUrl.replace(/\/postgres$/, "/upgrade_from_42") });
  await verify.connect();
  try {
    const preserved = (await verify.query(`SELECT s."billNumber",s."totalAmount"::text,i."unitPrice"::text,i."lineTotal"::text,i.effective,p.amount::text,pa.amount::text AS allocation,ecs.amount::text AS commission,ecp.amount::text AS "commissionPayment",ecpa.amount::text AS "commissionAllocation",ins."scheduleCurrent" FROM "Sale" s JOIN "SaleItem" i ON i."saleId"=s.id JOIN "Payment" p ON p."saleId"=s.id JOIN "PaymentAllocation" pa ON pa."paymentId"=p.id JOIN "EmployeeCommissionSource" ecs ON ecs."saleItemId"=i.id JOIN "EmployeeCommissionPayment" ecp ON ecp."employeeId"=ecs."employeeId" JOIN "EmployeeCommissionPaymentAllocation" ecpa ON ecpa."paymentId"=ecp.id JOIN "Installment" ins ON ins."saleId"=s.id WHERE s.id='upgrade-sale'`)).rows[0];
    assert.deepEqual(preserved, { billNumber: "UP-42", totalAmount: "200.00", unitPrice: "100.00", lineTotal: "200.00", effective: true, amount: "20.00", allocation: "20.00", commission: "10.00", commissionPayment: "10.00", commissionAllocation: "10.00", scheduleCurrent: true });
    const inventory = (await verify.query(`SELECT p."stockQuantity",p."knownInventoryCost"::text,p."inventoryCostKnown",m.quantity AS issue_quantity,m."movementCost"::text AS issue_cost FROM "Product" p JOIN "InventoryMovement" m ON m."productId"=p.id WHERE p.id='upgrade-product' AND m.id='upgrade-sale-issue'`)).rows[0];
    assert.deepEqual(inventory, { stockQuantity: 6, knownInventoryCost: "600.00", inventoryCostKnown: true, issue_quantity: 2, issue_cost: "200.00" });
    assert.equal((await verify.query(`SELECT count(*)::int AS n FROM "SaleCorrection" WHERE "saleId"='upgrade-sale'`)).rows[0].n, 0);
    assert.equal((await verify.query(`SELECT count(*)::int AS n FROM "_prisma_migrations" WHERE finished_at IS NOT NULL`)).rows[0].n, 45);
    assert.equal((await verify.query(`SELECT count(*)::int AS n FROM pg_indexes WHERE schemaname='public' AND indexname='EmployeeCommissionSource_saleItemId_key'`)).rows[0].n, 0);
  } finally { await verify.end(); }
  process.stdout.write("PASS migration 42-to-45 historical upgrade: legacy sale, item, schedule, payment and commission source preserved; no correction fabricated; commission-source history is additive; 45 migrations applied\n");
} finally {
  await admin?.end().catch(() => {});
  if (work) rmSync(work, { recursive: true, force: true });
  if (container && /^[a-f0-9]{64}$/.test(container)) docker("stop", container);
}
