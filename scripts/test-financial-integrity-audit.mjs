import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { Client } from "pg";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { isolatedDatabaseEnvironment, validateDisposableDatabaseTarget } from "./database-target-safety.mjs";

const suffix = randomBytes(6).toString("hex");
const containerName = `isdc-financial-audit-${suffix}`;
const password = randomBytes(24).toString("hex");
const docker = (...args) => execFileSync("docker", ["--context", "desktop-linux", ...args], {
  encoding: "utf8", timeout: 60_000, windowsHide: true,
});
let containerId;
let client;
let configDirectory;
try {
  containerId = docker("run", "--rm", "-d", "--name", containerName, "-p", "127.0.0.1::5432",
    "-e", "POSTGRES_USER=audit_test", "-e", `POSTGRES_PASSWORD=${password}`, "postgres:16").trim();
  assert.match(containerId, /^[a-f0-9]{64}$/);
  const [container] = JSON.parse(docker("inspect", containerId));
  assert.equal(container.Config.Image, "postgres:16");
  const port = container.NetworkSettings.Ports["5432/tcp"][0];
  assert.equal(port.HostIp, "127.0.0.1");
  const url = `postgresql://audit_test:${password}@127.0.0.1:${port.HostPort}/postgres`;
  validateDisposableDatabaseTarget(url, { expectedDatabase: "postgres", expectedPort: Number(port.HostPort) });
  const deadline = Date.now() + 30_000;
  while (!client && Date.now() < deadline) {
    const candidate = new Client({ connectionString: url, connectionTimeoutMillis: 1200 });
    try { await candidate.connect(); client = candidate; }
    catch { await candidate.end().catch(() => {}); await new Promise(resolve => setTimeout(resolve, 250)); }
  }
  assert.ok(client, "Disposable PostgreSQL 16 did not start.");
  const version = Number((await client.query("SHOW server_version_num")).rows[0].server_version_num);
  assert.ok(version >= 160000 && version < 170000);

  const env = isolatedDatabaseEnvironment(url);
  configDirectory = mkdtempSync(join(tmpdir(), "isdc-prisma-test-config-"));
  const isolatedConfig = join(configDirectory, "prisma.config.mjs");
  writeFileSync(isolatedConfig, `export default { schema: ${JSON.stringify(resolve("prisma/schema.prisma"))}, migrations: { path: ${JSON.stringify(resolve("prisma/migrations"))} }, datasource: { url: process.env.DATABASE_URL } };\n`);
  const migration = spawnSync(process.execPath, ["node_modules/prisma/build/index.js", "migrate", "deploy", "--config", isolatedConfig], {
    cwd: process.cwd(), env, encoding: "utf8", timeout: 180_000, windowsHide: true,
  });
  if (migration.stdout) process.stdout.write(migration.stdout);
  if (migration.stderr) process.stderr.write(migration.stderr);
  if (migration.error) throw migration.error;
  assert.equal(migration.status, 0, migration.stderr || migration.stdout || "Disposable migration failed without Prisma output.");

  await client.query(`INSERT INTO "Employee" (id,"fullName","createdAt","updatedAt") VALUES ('audit-employee','Audit Fixture Employee',NOW(),NOW())`);
  await client.query(`INSERT INTO "User" (id,username,"passwordHash",role,"employeeId","createdAt","updatedAt") VALUES ('audit-admin','audit-admin','fixture','ADMIN','audit-employee',NOW(),NOW())`);
  await client.query(`INSERT INTO "Customer" (id,"fullName",nic,mobile,address,"createdAt","updatedAt") VALUES ('audit-customer','Audit Fixture Customer','AUDIT-NIC-1','0770000001','Fixture address',NOW(),NOW())`);
  await client.query(`INSERT INTO "Product" (id,name,price,"createdAt","updatedAt") VALUES ('audit-product','Audit Fixture Product',100,NOW(),NOW())`);
  await client.query("BEGIN");
  await client.query(`INSERT INTO "Sale" (id,"billNumber","customerId","totalAmount","advancePayment",status,"createdAt","updatedAt")
    VALUES ('audit-sale','AUDIT-OLD-42','audit-customer',200,0,'ACTIVE',NOW(),NOW())`);
  await client.query(`INSERT INTO "SaleItem" (id,"saleId","productId","productName",quantity,"unitPrice","lineTotal")
    VALUES ('audit-sale-item','audit-sale','audit-product','Audit Fixture Product',2,100,200)`);
  await client.query("COMMIT");

  await client.query("BEGIN");
  await client.query(`INSERT INTO "Sale" (id,"billNumber","customerId","totalAmount","advancePayment",status,"createdAt","updatedAt")
    VALUES ('audit-corrected-sale','AUDIT-CORRECTED-45','audit-customer',200,0,'ACTIVE',NOW(),NOW())`);
  await client.query(`INSERT INTO "SaleItem" (id,"saleId","productId","productName",quantity,"unitPrice","lineTotal",effective)
    VALUES ('audit-inactive-item','audit-corrected-sale','audit-product','Original corrected line',2,100,200,false),
      ('audit-effective-item','audit-corrected-sale','audit-product','Effective corrected line',2,100,200,true)`);
  await client.query("COMMIT");

  await client.query("BEGIN");
  await client.query(`INSERT INTO "Sale" (id,"billNumber","customerId","totalAmount","advancePayment",status,"createdAt","updatedAt")
    VALUES ('audit-terminal-sale','AUDIT-TERMINAL-42','audit-customer',10,20,'CANCELLED',NOW(),NOW())`);
  await client.query(`INSERT INTO "SaleItem" (id,"saleId","productId","productName",quantity,"unitPrice","lineTotal")
    VALUES ('audit-terminal-item','audit-terminal-sale','audit-product','Audit Fixture Product',1,10,10)`);
  await client.query("COMMIT");

  // Model the two disclosed manual Neon edits only inside this disposable DB.
  // Disabling triggers here simulates a pre-guard historical database state.
  await client.query("SET session_replication_role = replica");
  await client.query(`UPDATE "Sale" SET "billNumber"='AUDIT-NEW-42' WHERE id='audit-sale'`);
  await client.query(`UPDATE "SaleItem" SET "unitPrice"=125 WHERE id='audit-sale-item'`);
  await client.query("SET session_replication_role = origin");

  const auditEnv = isolatedDatabaseEnvironment(url);
  auditEnv.FINANCIAL_AUDIT_DATABASE_URL = url;
  delete auditEnv.DATABASE_URL;
  const audit = spawnSync(process.execPath, ["scripts/audit-financial-integrity.mjs", "--confirm-read-only"], {
    cwd: process.cwd(), env: auditEnv, encoding: "utf8", timeout: 90_000, windowsHide: true,
  });
  assert.equal(audit.status, 0, audit.stderr || audit.stdout);
  const report = JSON.parse(audit.stdout);
  assert.equal(report.database.transactionReadOnly, true);
  assert.ok(report.checksRun.length >= 10);
  assert.ok(report.findings.some(f => f.code === "SALE_LINE_ARITHMETIC" && f.record.saleId === "audit-sale"));
  assert.ok(!report.findings.some(f => f.code === "SALE_TOTAL_VS_LINES" && f.record.saleId === "audit-sale"),
    "Sale total and stored line totals can still agree even when the manually edited unit price no longer agrees with its line total.");
  assert.ok(!report.findings.some(f => f.code === "SALE_TOTAL_VS_LINES" && f.record.saleId === "audit-corrected-sale"),
    "Sale total reconciliation must sum effective lines only and exclude retained inactive correction history.");
  assert.ok(!report.findings.some(f => f.code === "BILL_NUMBER_AUDIT_DRIFT" && f.record.saleId === "audit-sale"),
    "An unaudited historical bill edit cannot be reconstructed without prior immutable evidence.");
  assert.ok(report.findings.some(f => f.code === "POSTED_RECEIPTS_EXCEED_TOTAL" &&
    f.record.saleId === "audit-terminal-sale" && f.severity === "REVIEW"),
  "Terminal lifecycle amounts are distinguished as review findings rather than active-sale errors.");

  await client.query("BEGIN READ ONLY");
  await assert.rejects(client.query(`UPDATE "Sale" SET notes='must fail' WHERE id='audit-sale'`), { code: "25006" });
  await client.query("ROLLBACK").catch(() => {});
  const unchanged = await client.query(`SELECT s."billNumber", i."unitPrice"::text, s.notes
    FROM "Sale" s JOIN "SaleItem" i ON i."saleId"=s.id WHERE s.id='audit-sale'`);
  assert.deepEqual(unchanged.rows[0], { billNumber: "AUDIT-NEW-42", unitPrice: "125.00", notes: null });
  process.stdout.write("PASS read-only audit detected manual unit-price inconsistency; confirmed bill-history evidence limitation; rejected writes\n");
} finally {
  await client?.end().catch(() => {});
  if (configDirectory) rmSync(configDirectory, { recursive: true, force: true });
  if (containerId && /^[a-f0-9]{64}$/.test(containerId)) docker("stop", containerId);
}
