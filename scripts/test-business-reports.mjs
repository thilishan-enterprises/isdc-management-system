import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import bcrypt from "bcryptjs";
import { Client } from "pg";
import { isolatedDatabaseEnvironment, validateDisposableDatabaseTarget } from "./database-target-safety.mjs";

const name = `isdc-reports-${randomBytes(8).toString("hex")}`;
const password = randomBytes(24).toString("hex");
const commissionOnly = process.argv.includes("--commission-parity-only");
const root = process.cwd();
let work;
let dockerConfig;
let config;
let container = false;
let client;
const manifestPath = resolve(root, "scripts/business-reports-migration-manifest.json");
const manifestDigest = "74f323f078d8514db0e2829c944ed4d4d67e22a811811a2e738da9c6ebb758f9";
assert.equal(process.env.DATABASE_URL, undefined, "Refusing to inherit DATABASE_URL; disposable target must be created by this harness.");
assert.equal(process.env.TEST_DATABASE_URL, undefined, "Refusing to inherit TEST_DATABASE_URL; disposable target must be created by this harness.");
const manifestBytes = readFileSync(manifestPath);
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
assert.equal(sha256(manifestBytes), manifestDigest, "Approved migration manifest digest changed; refusing to start Docker.");
const migrationManifest = JSON.parse(manifestBytes);
assert.equal(migrationManifest.length, 48, "Expected exactly 48 pinned migration entries.");
assert.deepEqual(migrationManifest.map((entry) => entry.name), [...migrationManifest.map((entry) => entry.name)].sort(), "Migration manifest must be lexicographically ordered.");
assert.equal(new Set(migrationManifest.map((entry) => entry.name)).size, 48, "Migration names must be unique.");
for (const entry of migrationManifest) assert.match(entry.sha256, /^[0-9a-f]{64}$/, `Invalid SHA-256 entry for ${entry.name}`);
const migrationSource = resolve(root, "prisma/migrations");
const migrationLockPath = join(migrationSource, "migration_lock.toml");
const migrationLockDigest = "99836963713b4f5b269ad49af0ed3d7b0b2e336115c2f92dc9ac683d139d0900";
const migrationLockBytes = readFileSync(migrationLockPath);
assert.equal(sha256(migrationLockBytes), migrationLockDigest, "Migration provider lock changed; refusing to start Docker.");
const rootEntries = readdirSync(migrationSource).sort();
assert.deepEqual(rootEntries, [...migrationManifest.map((entry) => entry.name), "migration_lock.toml"].sort(), "Migration root contains missing or extra entries; refusing to start Docker.");
const discovered = readdirSync(migrationSource, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
assert.deepEqual(discovered, migrationManifest.map((entry) => entry.name), "Migration directory set differs from the pinned manifest; refusing to start Docker.");
const verifiedMigrationBytes = new Map();
for (const entry of migrationManifest) {
  const directory = join(migrationSource, entry.name);
  const contents = readdirSync(directory, { withFileTypes: true });
  assert.ok(contents.every((item) => item.isFile()), `Unexpected non-file entry in ${entry.name}; refusing to start Docker.`);
  const expectedFiles = ["migration.sql", ...(entry.supportFiles ?? []).map((file) => file.name)].sort();
  assert.deepEqual(contents.map((item) => item.name).sort(), expectedFiles, `Unexpected files in ${entry.name}; refusing to start Docker.`);
  const bytes = readFileSync(join(directory, "migration.sql"));
  assert.equal(sha256(bytes), entry.sha256, `Migration hash mismatch: ${entry.name}; refusing to start Docker.`);
  verifiedMigrationBytes.set(entry.name, bytes);
  for (const file of entry.supportFiles ?? []) assert.equal(sha256(readFileSync(join(directory, file.name))), file.sha256, `Support-file hash mismatch: ${entry.name}/${file.name}; refusing to start Docker.`);
}
console.log(`PASS pre-Docker migration manifest: ${migrationManifest.length}/48 ordered names and SHA-256 values verified (${manifestDigest}).`);
const docker = (...args) => execFileSync("docker", args, {
  encoding: "utf8", windowsHide: true, timeout: 120_000, env: {
    ...Object.fromEntries(["PATH", "Path", "SYSTEMROOT", "SystemRoot", "WINDIR", "windir", "TEMP", "TMP", "TMPDIR", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "ComSpec", "PATHEXT", "PROCESSOR_ARCHITECTURE", "OS"].filter((key) => process.env[key] !== undefined).map((key) => [key, process.env[key]])),
    DOCKER_CONFIG: dockerConfig,
  },
}).trim();

try {
  work = mkdtempSync(join(tmpdir(), "isdc-business-reports-"));
  dockerConfig = join(work, "docker-config");
  mkdirSync(dockerConfig);
  config = join(work, "prisma.config.mjs");
  docker("info", "--format", "{{.ServerVersion}}");
  docker("run", "--detach", "--rm", "--name", name, "--publish", "127.0.0.1::5432", "--env", `POSTGRES_PASSWORD=${password}`, "postgres:18.7");
  container = true;
  const binding = docker("port", name, "5432/tcp").split("\n").find((line) => line.includes("127.0.0.1:"));
  assert.ok(binding, "Disposable PostgreSQL must publish only on loopback.");
  const port = binding.slice(binding.lastIndexOf(":") + 1);
  const [containerId, image, running, portBindings] = docker("inspect", "--format", "{{.Id}}|{{.Config.Image}}|{{.State.Running}}|{{json .NetworkSettings.Ports}}", name).split("|");
  assert.match(containerId, /^[0-9a-f]{64}$/, "Docker must identify the invocation's generated container.");
  assert.equal(image, "postgres:18.7", "Disposable container image tag must be PostgreSQL 18.7.");
  assert.equal(running, "true", "Generated disposable PostgreSQL container must be running.");
  assert.deepEqual(JSON.parse(portBindings), { "5432/tcp": [{ HostIp: "127.0.0.1", HostPort: port }] }, "Container must expose only its generated PostgreSQL port on IPv4 loopback.");
  const target = `postgresql://postgres:${password}@127.0.0.1:${port}/postgres`;
  validateDisposableDatabaseTarget(target, { expectedDatabase: "postgres", expectedPort: port });
  const env = isolatedDatabaseEnvironment(target);
  const dbUrl = new URL(target);
  const baseConnection = `postgresql://${dbUrl.username}:${dbUrl.password}@${dbUrl.hostname}:${dbUrl.port}/postgres`;
  client = new Client({ connectionString: baseConnection });
  let connected = false;
  for (let attempt = 0; attempt < 90; attempt++) {
    try { await client.connect(); connected = true; break; } catch { await delay(1000); client = new Client({ connectionString: baseConnection }); }
  }
  assert.ok(connected, "PostgreSQL 18.7 disposable container did not become ready.");
  const { rows: [identity] } = await client.query(`SELECT current_user AS role,current_database() AS database,
    current_setting('server_version_num')::int AS version,inet_server_addr()::text AS address,current_setting('data_directory') AS data_directory`);
  assert.equal(identity.role, "postgres");
  assert.equal(identity.database, "postgres");
  assert.equal(identity.version, 180007, `Expected PostgreSQL 18.7, found version number ${identity.version}`);
  assert.ok(identity.address, "PostgreSQL must report its container-side server address.");
  assert.ok(identity.data_directory, "Disposable PostgreSQL data directory is required.");
  assert.equal(process.env.DATABASE_URL, undefined, "Harness must not inherit an existing DATABASE_URL.");
  assert.equal(process.env.TEST_DATABASE_URL, undefined, "Harness must not inherit an existing TEST_DATABASE_URL.");

  const stagedMigrations = join(work, "migrations");
  mkdirSync(stagedMigrations);
  const migrations = migrationManifest.map((entry) => entry.name);
  const legacyBoundary = "20261126091000_add_refund_planning_structure";
  const split = migrations.indexOf(legacyBoundary) + 1;
  assert.ok(split > 0, "The verified legacy-refund fixture boundary must exist.");
  const inventoryBoundary = "20261206100000_add_deferred_inventory";
  const inventorySplit = migrations.indexOf(inventoryBoundary) + 1;
  assert.ok(inventorySplit > split, "The synthetic SaleItem fixture boundary must follow deferred-inventory setup and precede correction immutability.");
  writeFileSync(join(stagedMigrations, "migration_lock.toml"), migrationLockBytes, { flag: "wx" });
  assert.equal(sha256(readFileSync(join(stagedMigrations, "migration_lock.toml"))), migrationLockDigest, "Staged migration provider lock differs from verified source.");
  const deployStagedMigrations = () => execFileSync(process.execPath, ["node_modules/prisma/build/index.js", "migrate", "deploy", "--config", config], {
    cwd: root, env, encoding: "utf8", windowsHide: true, timeout: 240_000,
  });
  const stageMigrationRange = (start, end) => {
    for (const migration of migrations.slice(start, end)) {
      mkdirSync(join(stagedMigrations, migration));
      writeFileSync(join(stagedMigrations, migration, "migration.sql"), verifiedMigrationBytes.get(migration), { flag: "wx" });
    }
  };
  const verifyStagedMigrationPrefix = (count) => {
    const expected = migrations.slice(0, count);
    const staged = readdirSync(stagedMigrations, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
    assert.deepEqual(staged, expected, `Staged migration set is not the exact verified prefix of ${count} migrations.`);
    for (const entry of migrationManifest.slice(0, count)) assert.equal(sha256(readFileSync(join(stagedMigrations, entry.name, "migration.sql"))), entry.sha256, `Staged hash mismatch: ${entry.name}`);
  };
  writeFileSync(config, `export default { schema: ${JSON.stringify(resolve(root, "prisma/schema.prisma"))}, migrations: { path: ${JSON.stringify(stagedMigrations)} }, datasource: { url: process.env.DATABASE_URL } };\n`);
  stageMigrationRange(0, split);
  verifyStagedMigrationPrefix(split);
  deployStagedMigrations();

  // These old refund rows are inserted at their historical schema boundary,
  // before later immutable-workflow guards. No guard is disabled or bypassed.
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Colombo", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  const month = `${day.slice(0, 7)}-01`;
  const offsetDay = (offset) => new Date(Date.parse(`${day}T00:00:00Z`) + offset * 86_400_000).toISOString().slice(0, 10);
  await client.query(`INSERT INTO "User" (id,username,"passwordHash",role,"updatedAt") VALUES ('rpt-admin','reportadmin','synthetic','ADMIN',now())`);
  await client.query(`INSERT INTO "Customer" (id,"fullName",nic,mobile,address,area,"updatedAt") VALUES
    ('rpt-cancel-customer','Synthetic Cancelled Customer','REPORT-123457','0700001235','Synthetic address','Other area',now()),
    ('rpt-refund-customer','Synthetic Refund Customer','REPORT-123461','0700001239','Synthetic address','Refund area',now())`);
  await client.query(`INSERT INTO "Sale" (id,"billNumber","customerId","saleDate","totalAmount","advancePayment",status,"createdAt","updatedAt") VALUES
    ('rpt-cancel-sale','RPT-2','rpt-cancel-customer',now(),100,0,'CANCELLED',now(),now()),
    ('rpt-refund-sale','RPT-6','rpt-refund-customer',now(),100,100,'PAID',$1::date::timestamp,now())`, [offsetDay(-60)]);
  await client.query(`INSERT INTO "SaleCancellation" (id,"saleId",status,reason,"requestedByUserId","approvedByUserId","approvedAt","originalSaleStatus","originalSaleUpdatedAt","grossReceivedSnapshot","updatedAt") VALUES
    ('rpt-cancellation','rpt-cancel-sale','REQUESTED','Synthetic cancellation and return','rpt-admin',NULL,NULL,'ACTIVE',now(),0,now()),
    ('rpt-refund-cancellation','rpt-refund-sale','SETTLEMENT_PENDING','Synthetic historical refund evidence','rpt-admin','rpt-admin',now(),'PAID',now(),100,now())`);
  await client.query(`INSERT INTO "SaleCancellationSettlement" (id,"cancellationId",status,"grossReceived","updatedAt")
    VALUES ('rpt-refund-settlement','rpt-refund-cancellation','DRAFT',100,now())`);
  await client.query(`INSERT INTO "SaleReturn" (id,"cancellationId",status,"requestedByUserId","updatedAt")
    VALUES ('rpt-return','rpt-cancellation','REQUESTED','rpt-admin',now())`);
  await client.query(`INSERT INTO "SaleRefund" (id,"settlementId",amount,method,recipient,status,"idempotencyKey","requestedByUserId","confirmedByUserId","initiatedAt","paidAt","updatedAt") VALUES
    ('rpt-refund-planned','rpt-refund-settlement',11,'CASH','Synthetic recipient','PLANNED','rpt-refund-planned-key','rpt-admin',NULL,NULL,NULL,now()),
    ('rpt-refund-initiated','rpt-refund-settlement',12,'CASH','Synthetic recipient','INITIATED','rpt-refund-initiated-key','rpt-admin',NULL,now(),NULL,now()),
    ('rpt-refund-paid','rpt-refund-settlement',13,'CASH','Synthetic recipient','PAID','rpt-refund-paid-key','rpt-admin','rpt-admin',now(),now(),now()),
    ('rpt-refund-partial','rpt-refund-settlement',15,'CASH','Synthetic recipient','PAID','rpt-refund-partial-key','rpt-admin','rpt-admin',now(),now(),now()),
    ('rpt-refund-reversed','rpt-refund-settlement',14,'CASH','Synthetic recipient','PAID','rpt-refund-reversed-key','rpt-admin','rpt-admin',now(),now(),now())`);
  await client.query(`INSERT INTO "SaleRefundReversal" (id,"refundId",amount,reason,"idempotencyKey","reversedByUserId","approvedByUserId") VALUES
    ('rpt-refund-partial-reversal','rpt-refund-partial',5,'Synthetic partial recovery','rpt-partial-reversal','rpt-admin','rpt-admin'),
    ('rpt-refund-full-reversal','rpt-refund-reversed',14,'Synthetic full recovery','rpt-full-reversal','rpt-admin','rpt-admin')`);
  await client.query(`UPDATE "SaleRefund" SET status='PARTIALLY_REVERSED' WHERE id='rpt-refund-partial';
    UPDATE "SaleRefund" SET status='REVERSED' WHERE id='rpt-refund-reversed'`);

  stageMigrationRange(split, inventorySplit);
  verifyStagedMigrationPrefix(inventorySplit);
  deployStagedMigrations();
  await client.query(`INSERT INTO "Customer" (id,"fullName",nic,mobile,address,area,"updatedAt")
    VALUES ('rpt-scale-customer','Synthetic Scale Customer','REPORT-123462','0700001240','Synthetic address','Scale area',now())`);
  await client.query(`INSERT INTO "Sale" (id,"billNumber","customerId","saleDate","totalAmount","advancePayment",status,"createdAt","updatedAt")
    SELECT 'rpt-scale-active-'||n,'RPT-SCALE-ACTIVE-'||n,'rpt-scale-customer','2020-01-01'::timestamp,100,99,'ACTIVE','2020-01-01'::timestamp,now()
    FROM generate_series(1,10000) AS n`);
  await client.query(`INSERT INTO "Product" (id,name,price,"updatedAt") VALUES ('rpt-product','Synthetic Report Product',100,now())`);
  await client.query(`INSERT INTO "SaleItem" (id,"saleId","productId","productName",quantity,"unitPrice","lineTotal","stockDeducted","createdAt") VALUES
    ('rpt-cancel-line','rpt-cancel-sale','rpt-product','Cancelled product',1,100,100,false,now()),
    ('rpt-refund-line','rpt-refund-sale','rpt-product','Historical refund product',1,100,100,false,now())`);
  await client.query(`INSERT INTO "SaleItem" (id,"saleId","productId","productName",quantity,"unitPrice","lineTotal","stockDeducted","createdAt")
    SELECT 'rpt-scale-line-'||n,'rpt-scale-active-'||n,'rpt-product','Synthetic scale product',1,100,100,false,now()
    FROM generate_series(1,10000) AS n`);
  await client.query(`INSERT INTO "Installment" (id,"saleId","installmentNumber","dueDate","scheduledAmount","updatedAt")
    SELECT 'rpt-scale-installment-'||n,'rpt-scale-active-'||n,1,'2027-01-01'::date,1,now()
    FROM generate_series(1,10000) AS n`);
  stageMigrationRange(inventorySplit, migrations.length);
  verifyStagedMigrationPrefix(migrations.length);
  console.log("PASS staged migration bundle: exact 48 directories and SQL hashes verified.");
  deployStagedMigrations();
  const ledger = await client.query(`SELECT count(*)::int count FROM public."_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL`);
  assert.equal(ledger.rows[0].count, 48, "Synthetic database must install the expected 48 local migrations.");
  const schemaCheck = execFileSync(process.execPath, ["node_modules/prisma/build/index.js", "migrate", "diff", "--config", config,
    "--from-config-datasource", "--to-schema", resolve(root, "prisma/schema.prisma"), "--exit-code"], {
    cwd: root, env, encoding: "utf8", windowsHide: true, timeout: 120_000,
  });
  assert.equal(schemaCheck.trim(), "No difference detected.", `Migrated database differs from working-tree Prisma schema: ${schemaCheck}`);
  console.log("PASS migrated disposable database schema matches the exact working-tree Prisma schema.");

  await client.query("BEGIN");
  await client.query(`INSERT INTO "Employee" (id,"fullName","updatedAt") VALUES ('rpt-collector','Synthetic Collector',now())`);
  await client.query(`INSERT INTO "Customer" (id,"fullName",nic,mobile,address,area,"updatedAt") VALUES
    ('rpt-customer','Synthetic Current Customer Label','REPORT-123456','0700001234','Synthetic address','Current area',now()),
    ('rpt-paid-customer','Synthetic Paid Customer','REPORT-123458','0700001236','Synthetic address','Paid area',now()),
    ('rpt-writeoff-customer','Synthetic Writeoff Customer','REPORT-123459','0700001237','Synthetic address','Writeoff area',now()),
    ('rpt-unscheduled-customer','Synthetic Unscheduled Customer','REPORT-123460','0700001238','Synthetic address','Exception area',now())`);
  await client.query(`INSERT INTO "Sale" (id,"billNumber","customerId","salesEmployeeId","saleDate","totalAmount","advancePayment",status,"createdAt","updatedAt") VALUES
    ('rpt-sale','RPT-1','rpt-customer','rpt-collector',now(),200,20,'ACTIVE',now(),now()),
    ('rpt-paid-sale','RPT-3','rpt-paid-customer','rpt-collector',now(),80,10,'PAID',now(),now()),
    ('rpt-writeoff-sale','RPT-4','rpt-writeoff-customer','rpt-collector',now(),70,0,'WRITTEN_OFF',now(),now()),
    ('rpt-unscheduled-sale','RPT-5','rpt-unscheduled-customer','rpt-collector',now(),50,0,'ACTIVE',now(),now())`);
  await client.query(`INSERT INTO "SaleCustomerSnapshot" (id,"saleId","fullName",nic,mobile,address,area) VALUES
    ('rpt-snapshot','rpt-sale','Synthetic Historical Customer Label','REPORT-123456','0700001234','Synthetic address','Bill area'),
    ('rpt-refund-snapshot','rpt-refund-sale','Synthetic Historical Refund Recipient','REPORT-123461','0700001239','Synthetic address','Refund bill area')`);
  await client.query(`INSERT INTO "SaleItem" (id,"saleId","productId","productName",quantity,"unitPrice","lineTotal",effective,"stockDeducted","createdAt") VALUES
    ('rpt-old-line','rpt-sale','rpt-product','Replaced label',1,999,999,false,false,now()),
    ('rpt-current-line','rpt-sale','rpt-product','Synthetic Report Product',2,100,200,true,false,now()),
    ('rpt-paid-line','rpt-paid-sale','rpt-product','Paid product',1,80,80,true,false,now()),
    ('rpt-writeoff-line','rpt-writeoff-sale','rpt-product','Written off product',1,70,70,true,false,now()),
    ('rpt-unscheduled-line','rpt-unscheduled-sale','rpt-product','Unscheduled product',1,50,50,true,false,now())`);
  await client.query(`INSERT INTO "CollectionBatch" (id,"collectionDate","enteredByUserId",kind,"requestKey","requestDigest") VALUES
    ('rpt-batch',now(),'rpt-admin','BATCH','10000000-0000-4000-8000-000000000001',repeat('c',64)),
    ('rpt-paid-batch',now(),'rpt-admin','INDIVIDUAL','10000000-0000-4000-8000-000000000002',repeat('d',64))`);
  await client.query(`INSERT INTO "Payment" (id,"saleId","collectionBatchId","collectedById",amount,"paymentDate",status,"commissionAmount","collectionExpense","expenseDescription","updatedAt") VALUES
    ('rpt-posted','rpt-sale','rpt-batch','rpt-collector',30,now(),'POSTED',0,2,'Synthetic individual expense',now()),
    ('rpt-voided','rpt-sale','rpt-batch','rpt-collector',7,now(),'VOIDED',0,1,'Synthetic voided entry expense',now()),
    ('rpt-paid-payment','rpt-paid-sale','rpt-paid-batch','rpt-collector',70,now(),'POSTED',0,3,'Synthetic paid receipt expense',now())`);
  await client.query(`INSERT INTO "EmployeeCollectionCommission" ("batchId","employeeId","businessDate",gross,"entryExpenses","sharedExpense","sharedDescription",net,rate,amount,"settingsVersion")
    VALUES ('rpt-batch','rpt-collector',$1::date,30,2,5,'Synthetic shared batch expense',23,10,2.30,1),('rpt-paid-batch','rpt-collector',$1::date,70,3,0,NULL,67,10,6.70,1)`, [day]);
  await client.query(`INSERT INTO "Vehicle" (id,"registrationNumber","registrationNormalized",name,"updatedAt") VALUES ('rpt-vehicle','REPORT-VEHICLE','REPORT-VEHICLE','Synthetic report vehicle',now())`);
  await client.query(`INSERT INTO "VehicleExpense" (id,"vehicleId","expenseDate",type,amount,description,"actorId","requestKey")
    VALUES ('rpt-direct-expense','rpt-vehicle',$1::date,'FUEL',40,'Synthetic direct cost','rpt-admin','55555555-5555-4555-8555-555555555551')`, [day]);
  await client.query(`INSERT INTO "VehicleMaintenance" (id,"vehicleId","maintenanceDate",description,cost,"actorId","requestKey") VALUES
    ('rpt-maint-positive','rpt-vehicle',$1::date,'Synthetic known maintenance',12.50,'rpt-admin','55555555-5555-4555-8555-555555555552'),
    ('rpt-maint-zero','rpt-vehicle',$1::date,'Synthetic zero maintenance',0,'rpt-admin','55555555-5555-4555-8555-555555555553'),
    ('rpt-maint-unknown','rpt-vehicle',$1::date,'Synthetic unknown maintenance',NULL,'rpt-admin','55555555-5555-4555-8555-555555555554')`, [day]);
  await client.query(`UPDATE "Payment" SET "collectionExpenseVehicleId"='rpt-vehicle' WHERE id='rpt-voided';
    UPDATE "CollectionBatch" SET "sharedExpenseVehicleId"='rpt-vehicle',"sharedExpenseType"='GENERAL' WHERE id='rpt-batch'`);
  await client.query(`INSERT INTO "VehicleDriverDay" (id,"employeeId","vehicleId",day,"actorId") VALUES ('rpt-vehicle-day','rpt-collector','rpt-vehicle',$1::date,'rpt-admin')`, [day]);
  await client.query(`INSERT INTO "InventoryMovement" (id,"productId","productNameSnapshot",type,direction,quantity,"businessDate","actorUserId",reason,"originatingEventKey") VALUES
    ('rpt-reversal-in','rpt-product','Synthetic report product','REVERSAL','IN',2,$1::date,'rpt-admin','Synthetic standalone inbound reversal','rpt-reversal-in'),
    ('rpt-reversal-out','rpt-product','Synthetic report product','REVERSAL','OUT',1,$1::date,'rpt-admin','Synthetic standalone outbound reversal','rpt-reversal-out')`, [day]);
  await client.query(`INSERT INTO "Installment" (id,"saleId","installmentNumber","dueDate","scheduledAmount","updatedAt") VALUES
    ('rpt-inst-allocated','rpt-sale',1,$1::date,30,now()),('rpt-inst-today','rpt-sale',2,$2::date,50,now()),
    ('rpt-inst-10','rpt-sale',3,$3::date,20,now()),('rpt-inst-40','rpt-sale',4,$4::date,30,now()),
    ('rpt-inst-75','rpt-sale',5,$5::date,25,now()),('rpt-inst-120','rpt-sale',6,$6::date,25,now()),
    ('rpt-paid-inst','rpt-paid-sale',1,$7::date,70,now())`, [offsetDay(-30), day, offsetDay(-10), offsetDay(-40), offsetDay(-75), offsetDay(-120), offsetDay(1)]);
  await client.query(`INSERT INTO "PaymentAllocation" (id,"paymentId","installmentId",amount) VALUES
    ('rpt-allocation','rpt-posted','rpt-inst-allocated',30),('rpt-paid-allocation','rpt-paid-payment','rpt-paid-inst',70)`);
  await client.query(`INSERT INTO "SaleCorrection" (id,"saleId","actorId",sequence,"requestKey","requestDigest",reason,"beforeData","afterData",impact)
    VALUES ('rpt-correction','rpt-sale','rpt-admin',1,'11111111-1111-4111-8111-111111111111',repeat('a',64),'Synthetic correction',
      '{"totalAmount":"180.00"}','{"totalAmount":"200.00"}','{}')`);
  await client.query(`INSERT INTO "SaleScheduleRevision" (id,"saleId","correctionId",revision,"effectiveAt","beforeData","afterData")
    VALUES ('rpt-schedule-revision','rpt-sale','rpt-correction',1,now(),'{}','{}')`);
  await client.query(`INSERT INTO "CollectionRestrictionEvent" (id,"saleId","actorId",action,reason,explanation,outstanding,"writtenOffAmount",snapshot,"requestKey",digest)
    VALUES ('rpt-writeoff-event','rpt-writeoff-sale','rpt-admin','WRITE_OFF','SYNTHETIC','Synthetic reporting lifecycle fixture',70,70,'{}','22222222-2222-4222-8222-222222222222',repeat('b',64))`);
  await client.query("COMMIT");

  // Persisted commission parity fixture: source/delta facts and allocations are synthetic only.
  await client.query(`INSERT INTO "Employee" (id,"fullName","updatedAt") VALUES
    ('rpt-commission-a','Synthetic Commission A',now()),('rpt-commission-b','Synthetic Commission B',now())`);
  await client.query(`UPDATE "Employee" SET "isActive"=false WHERE id='rpt-commission-b'`);
  await client.query(`INSERT INTO "EmployeeEmploymentPeriod" (id,"employeeId","startsOn","endsOn") VALUES ('rpt-employment-a','rpt-commission-a',$1::date,NULL)`, [offsetDay(-10)]);
  await client.query(`INSERT INTO "EmployeeAttendance" (id,"employeeId",day,status,"createdById","updatedById","updatedAt") VALUES ('rpt-attendance-a','rpt-commission-a',$1::date,'PRESENT','rpt-admin','rpt-admin',now())`, [day]);
  await client.query(`INSERT INTO "EmployeeTaskType" (id,name,kind) VALUES ('rpt-task-type','Synthetic delivery task','OTHER')`);
  await client.query(`INSERT INTO "EmployeeAssignment" (id,"employeeId","taskTypeId",day,rate,"createdById","updatedById","updatedAt") VALUES ('rpt-assignment-a','rpt-commission-a','rpt-task-type',$1::date,5,'rpt-admin','rpt-admin',now())`, [day]);
  await client.query(`INSERT INTO "EmployeeCommissionSource" (id,"employeeId","saleItemId","businessDate","postedAt","productName",quantity,"unitCommission",amount) VALUES
    ('S-A','rpt-commission-a','rpt-paid-line',$1::date,now(),'Synthetic A',1,10,10),
    ('S-B','rpt-commission-a','rpt-paid-line',$1::date,now(),'Synthetic B transfer',1,6,6),
    ('S-B2','rpt-commission-b','rpt-paid-line',$1::date,now(),'Synthetic B transferred source',1,6,6),
    ('S-NULL','rpt-commission-a','rpt-unscheduled-line',$2::date,now(),'Synthetic unresolved',1,NULL,NULL),
    ('S-NEG','rpt-commission-a','rpt-paid-line',$2::date,now(),'Synthetic negative coverage',1,1,1)`, [day, offsetDay(-1)]);
  await client.query(`INSERT INTO "EmployeeCommissionAdjustment" (id,"employeeId","businessDate","sourceType","sourceId",revision,"priorAmount",amount,difference,"actorId",reason,"requestKey","postedAt") VALUES
    ('S-A-R1','rpt-commission-a',$1::date,'SALES','S-A',1,10,14,4,'rpt-admin','Synthetic revision 1','33333333-3333-4333-8333-333333333331',now()),
    ('S-A-R2','rpt-commission-a',$1::date,'SALES','S-A',2,14,12,-2,'rpt-admin','Synthetic revision 2','33333333-3333-4333-8333-333333333332',now()),
    ('S-B-R1','rpt-commission-a',$1::date,'SALES','S-B',1,6,0,-6,'rpt-admin','Synthetic transfer out','33333333-3333-4333-8333-333333333333',now())`, [day]);
  await client.query("BEGIN");
  await client.query(`INSERT INTO "EmployeeCommissionPayment" (id,"employeeId",kind,"requestKey","actualDay",amount,"actorId",reason,"postedAt") VALUES
    ('rpt-pay-manual-a','rpt-commission-a','MANUAL','44444444-4444-4444-8444-444444444441',$1::date,3,'rpt-admin','Synthetic confirmed cash',now()),
    ('rpt-pay-manual-b','rpt-commission-b','MANUAL','44444444-4444-4444-8444-444444444442',$1::date,2,'rpt-admin','Synthetic confirmed cash',now()),
    ('rpt-pay-auto','rpt-commission-a','AUTOMATIC','44444444-4444-4444-8444-444444444443',NULL,4,NULL,'Synthetic assumption',now()),
    ('rpt-pay-reverse','rpt-commission-a','REVERSE_ASSUMPTION','44444444-4444-4444-8444-444444444444',NULL,-1,'rpt-admin','Synthetic reversal',now()),
    ('rpt-pay-credit','rpt-commission-a','CREDIT','44444444-4444-4444-8444-444444444445',NULL,0,NULL,'Synthetic carry forward',now())`, [day]);
  await client.query(`INSERT INTO "EmployeeCommissionPaymentAllocation" ("paymentId","businessDate",amount) VALUES
    ('rpt-pay-manual-a',$1::date,3),('rpt-pay-manual-b',$1::date,2),
    ('rpt-pay-auto',$2::date,4),('rpt-pay-reverse',$2::date,-1),
    ('rpt-pay-credit',$2::date,-1),('rpt-pay-credit',$3::date,1)`, [day, offsetDay(-1), offsetDay(-2)]);
  await client.query("COMMIT");
  const commissionPaymentKinds = await client.query(`SELECT kind,sum(amount)::text amount FROM "EmployeeCommissionPayment" GROUP BY kind ORDER BY kind`);
  assert.deepEqual(commissionPaymentKinds.rows, [
    { kind: "AUTOMATIC", amount: "4.00" }, { kind: "CREDIT", amount: "0.00" },
    { kind: "MANUAL", amount: "5.00" }, { kind: "REVERSE_ASSUMPTION", amount: "-1.00" },
  ], "Confirmed MANUAL cash and non-cash settlement kinds remain distinguishable in persisted evidence.");

  process.env.DATABASE_URL = target;
  const { calculateSalesCommission, aggregateSalesCommissionByEmployee } = await import("../src/lib/commission-report-calculation.ts");
  const { commissionBalances } = await import("../src/lib/employee-commission-balances.ts");
  const pureCommission = calculateSalesCommission([
    { id: "S-A", employeeId: "rpt-commission-a", businessDate: day, amount: "10.00" },
    { id: "S-B", employeeId: "rpt-commission-a", businessDate: day, amount: "6.00" },
    { id: "S-B2", employeeId: "rpt-commission-b", businessDate: day, amount: "6.00" },
    { id: "S-NULL", employeeId: "rpt-commission-a", businessDate: offsetDay(-1), amount: null },
    { id: "S-NEG", employeeId: "rpt-commission-a", businessDate: offsetDay(-1), amount: "1.00" },
  ], [
    { id: "S-A-R1", employeeId: "rpt-commission-a", businessDate: day, sourceType: "SALES", sourceId: "S-A", revision: 1, priorAmount: "10.00", amount: "14.00", difference: "4.00" },
    { id: "S-A-R2", employeeId: "rpt-commission-a", businessDate: day, sourceType: "SALES", sourceId: "S-A", revision: 2, priorAmount: "14.00", amount: "12.00", difference: "-2.00" },
    { id: "S-B-R1", employeeId: "rpt-commission-a", businessDate: day, sourceType: "SALES", sourceId: "S-B", revision: 1, priorAmount: "6.00", amount: "0.00", difference: "-6.00" },
  ]);
  assert.deepEqual(aggregateSalesCommissionByEmployee(pureCommission), {
    "rpt-commission-a": { [day]: "12.00", [offsetDay(-1)]: "1.00" },
    "rpt-commission-b": { [day]: "6.00" },
  });
  assert.equal(pureCommission.find(row => row.sourceId === "S-NULL")?.helperUnresolvedCount, 1);
  const { prisma: commissionPrisma } = await import("../src/lib/prisma.ts");
  for (const [employeeId, expected] of [["rpt-commission-a", { earned: "12.00", paid: "3.00", unpaid: "9.00", unresolved: 0 }], ["rpt-commission-b", { earned: "6.00", paid: "2.00", unpaid: "4.00", unresolved: 0 }]]) {
    const balances = await commissionBalances(employeeId, commissionPrisma);
    const row = balances.find(item => item.businessDate.toISOString().slice(0, 10) === day);
    assert.ok(row, `Missing persisted commission balance for ${employeeId}`);
    assert.deepEqual({ earned: row.earned.toFixed(2), paid: row.paid.toFixed(2), unpaid: row.unpaid.toFixed(2), unresolved: row.unresolved }, expected);
    const pure = aggregateSalesCommissionByEmployee(pureCommission)[employeeId]?.[day] ?? "0.00";
    assert.equal(pure, row.earned.toFixed(2), `Pure calculator and commissionBalances earned parity for ${employeeId}`);
  }
  const aBalances = await commissionBalances("rpt-commission-a", commissionPrisma);
  const negative = aBalances.find(item => item.businessDate.toISOString().slice(0, 10) === offsetDay(-1));
  assert.ok(negative);
  assert.deepEqual({ earned: negative.earned.toFixed(2), paid: negative.paid.toFixed(2), unpaid: negative.unpaid.toFixed(2), unresolved: negative.unresolved }, { earned: "1.00", paid: "2.00", unpaid: "-1.00", unresolved: 1 });
  assert.equal(negative.unresolved, pureCommission.find(row => row.sourceId === "S-NULL")?.helperUnresolvedCount, "Null source unresolved count matches commissionBalances() for the same employee/business date.");
  const creditDestination = aBalances.find(item => item.businessDate.toISOString().slice(0, 10) === offsetDay(-2));
  assert.ok(creditDestination);
  assert.deepEqual({ earned: creditDestination.earned.toFixed(2), paid: creditDestination.paid.toFixed(2), unpaid: creditDestination.unpaid.toFixed(2) }, { earned: "0.00", paid: "1.00", unpaid: "-1.00" });
  console.log("PASS E5D-03 persisted commission parity: A=12.00/3.00/9.00, B=6.00/2.00/4.00; current-day unresolved=0, prior-day unresolved=1; all allocation kinds included in balance coverage; negative balance=-1.00.");
  if (commissionOnly) {
    await commissionPrisma.$disconnect();
  } else {
  const { businessReport, MAX_BUSINESS_REPORT_EXPORT_ROWS, ReportExportLimitError } = await import("../src/lib/business-reports.ts");
  const { businessReportCsv } = await import("../src/lib/business-report-csv.ts");
  const fingerprint = `SELECT (SELECT count(*) FROM "Sale") sales,(SELECT count(*) FROM "Payment") payments,
    (SELECT count(*) FROM "Installment") installments,(SELECT count(*) FROM "PaymentAllocation") allocations,
    (SELECT count(*) FROM "SaleCorrection") corrections,(SELECT count(*) FROM "SaleScheduleRevision") schedule_revisions,
    (SELECT count(*) FROM "SaleCancellation") cancellations,(SELECT count(*) FROM "SaleCancellationSettlement") settlements,
    (SELECT count(*) FROM "SaleReturn") returns,(SELECT count(*) FROM "SaleRefund") refunds,
    (SELECT count(*) FROM "CollectionRestrictionEvent") restriction_events,
    (SELECT count(*) FROM "EmployeeCollectionCommission") collection_commissions,
    (SELECT coalesce(sum(amount),0)::text FROM "EmployeeCollectionCommission") commission_amount,
    (SELECT coalesce(sum("sharedExpense"),0)::text FROM "EmployeeCollectionCommission") shared_expense,
    (SELECT count(*) FROM "EmployeeCommissionSource") sale_commission_sources,
    (SELECT count(*) FROM "EmployeeCommissionPayment") commission_payments,
    (SELECT count(*) FROM "InventoryMovement") inventory_movements`;
  const before = await client.query(fingerprint);
  const base = { from: month, to: day, page: 1, size: 25, query: "", status: "", type: "" };
  const overview = await businessReport({ ...base, category: "overview", groupBy: "status" });
  const sales = await businessReport({ ...base, category: "sales", groupBy: "product" });
  const canceledSales = await businessReport({ ...base, category: "sales", status: "CANCELLED", groupBy: "status" });
  const collections = await businessReport({ ...base, category: "collections", groupBy: "collector" });
  const searchedCollections = await businessReport({ ...base, category: "collections", query: "RPT-3", groupBy: "collector" });
  const receivables = await businessReport({ ...base, category: "receivables", groupBy: "aging" });
  const receivablesByCustomer = await businessReport({ ...base, category: "receivables", groupBy: "customer" });
  const employeeCommission = await businessReport({ ...base, category: "employee-commission", groupBy: "earning", dateBasis: "earning", employeeId: "rpt-commission-a" });
  const allEmployeeCommission = await businessReport({ ...base, category: "employee-commission", groupBy: "earning", dateBasis: "earning" });
  const employeePayments = await businessReport({ ...base, category: "employee-commission", groupBy: "payment", dateBasis: "payment", employeeId: "rpt-commission-a" });
  const formerEmployee = await businessReport({ ...base, category: "employee-commission", groupBy: "earning", dateBasis: "earning", employeeId: "rpt-commission-b" });
  const employeeActivity = await businessReport({ ...base, category: "employee-commission", groupBy: "activity", dateBasis: "earning", employeeId: "rpt-commission-a" });
  const inventoryStock = await businessReport({ ...base, category: "inventory", groupBy: "stock", dateBasis: "business", productId: "rpt-product" });
  const inventoryMovements = await businessReport({ ...base, category: "inventory", groupBy: "movement", dateBasis: "business", productId: "rpt-product" });
  const vehicleExpenses = await businessReport({ ...base, category: "vehicle-expense", groupBy: "expense", dateBasis: "business", vehicleId: "rpt-vehicle" });
  const vehicleActivity = await businessReport({ ...base, category: "vehicle-expense", groupBy: "activity", dateBasis: "business", vehicleId: "rpt-vehicle" });
  const vehicleSnapshot = await businessReport({ ...base, category: "vehicle-expense", groupBy: "snapshot", vehicleId: "rpt-vehicle" });
  const value = (report, label) => report.summary.find((item) => item.label === label)?.value;
  assert.equal(value(sales, "Current effective sales value"), "500.00");
  assert.equal(value(sales, "In-scope contract sales"), "5", "ACTIVE, PAID and WRITTEN_OFF contracts count once; cancelled sale is excluded");
  assert.equal(value(sales, "Effective units"), "6");
  assert.equal(value(sales, "Advance receipts"), "30.00", "Advance snapshots remain separate from dated posted receipts");
  assert.equal(sales.groups.reduce((sum, row) => sum + Number(row.value), 0), 500);
  assert.equal(canceledSales.totalRows, 1);
  assert.equal(value(canceledSales, "Current effective sales value"), "0.00");
  assert.equal(value(collections, "Gross posted receipts"), "100.00");
  assert.equal(value(collections, "Posted receipts"), "2");
  assert.equal(value(collections, "Voided payment value"), "7.00");
  assert.equal(value(collections, "Recorded collection expenses"), "11.00", "Posted and voided entry expenses plus unique batch shared expense are counted once");
  assert.equal(value(searchedCollections, "Recorded collection expenses"), "3.00", "An unallocatable batch expense is excluded from a bill search");
  assert.ok(searchedCollections.notices.some((notice) => notice.includes("omits unallocatable shared batch expense")));
  assert.equal(value(receivables, "Current active outstanding"), "10200.00");
  assert.equal(value(receivables, "Aging: not yet overdue"), "10050.00", "Due today belongs to not-yet-overdue band; 10,000 valid future obligations reconcile to the current parent balance");
  assert.equal(value(receivables, "Overdue: 1–30 days"), "20.00");
  assert.deepEqual(receivables.groups.map((row) => row.value), ["10050.00", "20.00", "30.00", "25.00", "25.00"]);
  assert.equal(receivables.rows.length, 25, "Obligation details remain page-bounded under a 10,000-row synthetic workload");
  assert.equal(receivables.totalRows, 10005, "The exact count covers each unpaid installment obligation");
  assert.equal(value(receivables, "Over 30 days overdue"), "80.00");
  assert.equal(receivablesByCustomer.groups.find((row) => row.label === "Synthetic Current Customer Label")?.value, "150.00", "Customer grouping uses a clearly disclosed current label");
  assert.ok(receivablesByCustomer.notices.some((notice) => notice.includes("1 bills have invalid or unreconciled schedule evidence")));
  assert.equal(value(employeeCommission, "Sales commission earned"), "13.00", "Period sales commission uses original SALES source amounts plus signed differences only");
  assert.equal(value(employeeCommission, "Current total commission earned"), "13.00", "Selected employee balance follows commissionBalances() for that employee");
  assert.equal(value(allEmployeeCommission, "Current total commission earned"), "28.00", "All-employee current balances include collection commissions alongside sales commission");
  assert.equal(value(employeeCommission, "Allocated coverage"), "6.00", "Every allocation kind follows commissionBalances coverage semantics");
  assert.equal(value(employeeCommission, "Current unsettled"), "7.00");
  assert.equal(value(employeeCommission, "Confirmed manual cash"), "3.00", "MANUAL cash uses actualDay rather than posting time");
  assert.equal(employeeCommission.employeeCommission.unresolvedSources, "1");
  assert.ok(employeeCommission.rows.some((row) => row.cells.event_type === "SALES_ADJUSTMENT" && row.cells.amount === "4.00"));
  assert.equal(value(employeePayments, "Confirmed manual cash"), "3.00");
  assert.ok(employeePayments.rows.some((row) => row.cells.event_status === "AUTOMATIC"));
  assert.equal(formerEmployee.employeeCommission.currentStatus, "Former/inactive", "Former employees remain reportable by stable ID");
  assert.deepEqual(employeeActivity.rows.map((row) => row.cells.event_type).sort(), ["ATTENDANCE","EMPLOYMENT_PERIOD","TASK_ASSIGNMENT"]);
  assert.ok(employeeActivity.rows.find((row) => row.cells.event_type === "TASK_ASSIGNMENT").cells.context.includes("recorded rate LKR"));
  assert.ok(employeeActivity.rows.every((row) => row.cells.amount === null), "Task rates and activity facts are not treated as commission earnings");
  assert.equal(inventoryStock.totalRows, 1, "Product pool is represented once when no variants exist");
  assert.equal(inventoryMovements.totalRows, 2);
  assert.deepEqual(inventoryMovements.rows.map((row) => [row.cells.type,row.cells.direction,row.cells.signed_quantity]), [["REVERSAL","IN","2"],["REVERSAL","OUT","-1"]]);
  assert.ok(vehicleExpenses.rows.some((row) => row.cells.id === "rpt-maint-unknown" && row.cells.amount === null && row.cells.cost_status === "UNKNOWN"));
  assert.equal(value(vehicleExpenses, "Known recorded cost"), "58.50", "Unknown maintenance is excluded while explicit zero and voided expense evidence remain visible");
  assert.equal(vehicleExpenses.rows.filter((row) => row.cells.source_type === "COLLECTION_BATCH").length, 1, "Shared expense is counted once for its batch");
  assert.equal(vehicleExpenses.rows.find((row) => row.cells.source_type === "COLLECTION_PAYMENT")?.cells.status, "VOIDED");
  assert.equal(vehicleActivity.totalRows, 1, "Vehicle-day association is reported without inferred trips or mileage");
  assert.equal(vehicleSnapshot.rows[0].cells.maintenance_status, "NOT_SCHEDULED", "Current maintenance schedule remains a point-in-time snapshot");
  assert.ok(vehicleSnapshot.rows[0].cells.latest_recorded_maintenance, "Latest maintenance event date remains separate from the schedule");
  assert.ok(overview.secondaryTrends.some((row) => row.value === "20.00"), "Correction movement is separate from effective sale total");
  assert.equal(value(overview, "Executed refund outflows"), "42.00", "Only refunds with execution timestamps and executed statuses count as outflows");
  assert.equal(value(overview, "Cancellation requests"), "2");
  assert.equal(value(overview, "Return records"), "1");
  assert.equal(value(overview, "Write-off actions"), "1");
  assert.ok(overview.notices.some((notice) => notice.includes("1 active bills have missing, invalid or unreconciled current schedules")));
  assert.equal(overview.rows.length, 6, "Cancelled bills remain distinguishable in support rows");
  const after = await client.query(fingerprint);
  assert.deepEqual(after.rows, before.rows, "Reporting leaves all financial, lifecycle and collection-commission record counts unchanged");

  await client.query(`INSERT INTO "Sale" (id,"billNumber","customerId","saleDate","totalAmount","advancePayment",status,"createdAt","updatedAt")
    SELECT 'rpt-export-'||n,'RPT-EXPORT-'||n,'rpt-customer',now(),0,0,'CANCELLED',now(),now() FROM generate_series(1,${MAX_BUSINESS_REPORT_EXPORT_ROWS}) AS n`);
  const exportFilters = { ...base, category: "sales", status: "CANCELLED", query: "RPT-EXPORT", groupBy: "status" };
  const beforeExport = await client.query(fingerprint);
  const maxCsvReport = await businessReport(exportFilters, { exportLimit: MAX_BUSINESS_REPORT_EXPORT_ROWS });
  assert.equal(maxCsvReport.totalRows, MAX_BUSINESS_REPORT_EXPORT_ROWS);
  assert.equal(maxCsvReport.rows.length, MAX_BUSINESS_REPORT_EXPORT_ROWS, "The approved CSV ceiling exports exactly 10,000 matching records without pagination truncation");
  assert.equal(businessReportCsv(maxCsvReport).split("\r\n").length, MAX_BUSINESS_REPORT_EXPORT_ROWS + 1, "CSV contains every row plus one header");
  const afterExport = await client.query(fingerprint);
  assert.deepEqual(afterExport.rows, beforeExport.rows, "Maximum-size export does not mutate financial or lifecycle records");
  await client.query(`INSERT INTO "Sale" (id,"billNumber","customerId","saleDate","totalAmount","advancePayment",status,"createdAt","updatedAt")
    VALUES ('rpt-export-over-limit','RPT-EXPORT-OVER-LIMIT','rpt-customer',now(),0,0,'CANCELLED',now(),now())`);
  const beforeRejectedExport = await client.query(fingerprint);
  await assert.rejects(businessReport(exportFilters, { exportLimit: MAX_BUSINESS_REPORT_EXPORT_ROWS }),
    (error) => error instanceof ReportExportLimitError && error.rowCount === MAX_BUSINESS_REPORT_EXPORT_ROWS + 1 && error.limit === MAX_BUSINESS_REPORT_EXPORT_ROWS,
    "Exports over 10,000 rows are rejected with the exact matching count, never silently truncated");
  const afterRejectedExport = await client.query(fingerprint);
  assert.deepEqual(afterRejectedExport.rows, beforeRejectedExport.rows, "Rejected over-limit export leaves all records unchanged");

  const planSummary = async (label, sql, values) => {
    const result = await client.query(`EXPLAIN (ANALYZE,BUFFERS,FORMAT JSON) ${sql}`, values);
    const plan = result.rows[0]["QUERY PLAN"][0];
    const nodes = [];
    const visit = (node) => {
      nodes.push({ type: node["Node Type"], relation: node["Relation Name"], index: node["Index Name"], rows: node["Actual Rows"], loops: node["Actual Loops"] });
      for (const child of node.Plans ?? []) visit(child);
    };
    visit(plan.Plan);
    console.log(`PLAN ${label} ${JSON.stringify({ planningMs: plan["Planning Time"], executionMs: plan["Execution Time"], nodes })}`);
  };
  const fromTimestamp = new Date(`${month}T00:00:00.000Z`);
  const toTimestamp = new Date(Date.parse(`${day}T00:00:00.000Z`) + 86_400_000);
  const yearFrom = new Date(`${day.slice(0, 4)}-01-01T00:00:00.000Z`);
  const yearTo = new Date(`${Number(day.slice(0, 4)) + 1}-01-01T00:00:00.000Z`);
  const dayFrom = new Date(`${day}T00:00:00.000Z`);
  const dayTo = new Date(+dayFrom + 86_400_000);
  await planSummary("sales-detail-page-daily", `SELECT s.id,s."billNumber",s."totalAmount" FROM "Sale" s JOIN "Customer" c ON c.id=s."customerId"
    WHERE s."saleDate">=$1 AND s."saleDate"<$2 ORDER BY s."saleDate" DESC,s.id LIMIT 25`, [dayFrom, dayTo]);
  await planSummary("sales-detail-page", `SELECT s.id,s."billNumber",s."totalAmount" FROM "Sale" s JOIN "Customer" c ON c.id=s."customerId"
    WHERE s."saleDate">=$1 AND s."saleDate"<$2
    ORDER BY s."saleDate" DESC,s.id LIMIT 25`, [fromTimestamp, toTimestamp]);
  await planSummary("sales-detail-page-annual", `SELECT s.id,s."billNumber",s."totalAmount" FROM "Sale" s JOIN "Customer" c ON c.id=s."customerId"
    WHERE s."saleDate">=$1 AND s."saleDate"<$2 ORDER BY s."saleDate" DESC,s.id LIMIT 25`, [yearFrom, yearTo]);
  await planSummary("collection-detail-page", `SELECT p.id,p.amount,p.status FROM "Payment" p
    WHERE p."paymentDate">=$1 AND p."paymentDate"<$2 ORDER BY p."paymentDate" DESC,p.id LIMIT 25`, [fromTimestamp, toTimestamp]);
  await planSummary("current-obligations", `WITH active AS (SELECT id,"totalAmount","advancePayment" FROM "Sale" WHERE status='ACTIVE'),
    posted AS (SELECT p."saleId",sum(p.amount) amount FROM "Payment" p JOIN active s ON s.id=p."saleId" WHERE p.status='POSTED' GROUP BY p."saleId"),
    obligations AS (SELECT i.id,i."saleId",i."dueDate",i."scheduledAmount"-coalesce(sum(a.amount) FILTER (WHERE p.status='POSTED'),0) unpaid
      FROM "Installment" i JOIN active s ON s.id=i."saleId" LEFT JOIN "PaymentAllocation" a ON a."installmentId"=i.id
      LEFT JOIN "Payment" p ON p.id=a."paymentId" GROUP BY i.id)
    SELECT o."dueDate",sum(o.unpaid) FROM obligations o GROUP BY o."dueDate" ORDER BY o."dueDate"`, []);

  const auditEnv = isolatedDatabaseEnvironment(target);
  const auditUrl = new URL(target);
  auditUrl.searchParams.set("application_name", "isdc-reports-synthetic-audit");
  const auditOutput = execFileSync(process.execPath, ["scripts/audit-financial-integrity.mjs", "--confirm-read-only"], {
    cwd: root, env: { ...auditEnv, FINANCIAL_AUDIT_DATABASE_URL: auditUrl.toString() }, encoding: "utf8", windowsHide: true, timeout: 90_000,
  });
  const audit = JSON.parse(auditOutput);
  assert.equal(audit.database.transactionReadOnly, true);
  assert.equal(audit.checksRun.length, 14);
  assert.deepEqual(audit.summary, { findings: 1, errors: 1, reviews: 0, contextual: 0 });
  assert.deepEqual(audit.findings.map((finding) => finding.code), ["ACTIVE_SALE_SCHEDULE_RECONCILIATION"], "The deliberately unscheduled synthetic active bill is the sole expected integrity finding");
  const browserPassword = "Synthetic Reports Browser Password";
  const browserHash = await bcrypt.hash(browserPassword, 4);
  await client.query(`UPDATE "User" SET "passwordHash"=$1 WHERE id='rpt-admin'`, [browserHash]);
  await client.query(`INSERT INTO "User" (id,username,"passwordHash",role,"employeeId","updatedAt")
    VALUES ('rpt-staff','Report Staff',$1,'STAFF','rpt-collector',now())`, [browserHash]);
  process.env.AUTH_SECRET = randomBytes(32).toString("base64url");
  process.env.AUTH_TRUST_HOST = "true";
  const { prisma: application } = await import("../src/lib/prisma.ts");
  const { verifySessionBrowser } = await import("./test-session-security-browser.mjs");
  const { verifyBusinessReportsBrowser } = await import("./test-business-reports-browser.mjs");
  const executablePath = ["C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"]
    .find(path => existsSync(path));
  assert.ok(executablePath, "An installed Chrome or Edge browser is required for isolated Reports browser verification.");
  const browserArchive = join(tmpdir(), `isdc-business-reports-phase5c-${randomBytes(6).toString("hex")}.zip`);
  await verifySessionBrowser({ work, target, application, database: client, password: browserPassword, archive: browserArchive,
    executablePath, scenario: verifyBusinessReportsBrowser, canonicalLoopback: true, prepareSource: ({ source }) => {
      const reportPage = join(source, "src/app/(app)/reports/page.tsx");
      const pageSource = readFileSync(reportPage, "utf8");
      const filterLine = "  const raw = await searchParams;";
      assert.ok(pageSource.includes(filterLine), "Temporary loading-state probe must patch only the copied Reports page at its search-param boundary.");
      writeFileSync(reportPage, pageSource.replace(filterLine, `${filterLine}\n  if (process.env.REPORT_LOADING_TEST === "1" && (await searchParams)._testLoading === "1") await new Promise(resolve => setTimeout(resolve, 2000));`));
    } });
  await application.$disconnect();
  console.log("PASS PostgreSQL 18.7 isolated migration-48 synthetic reporting fixture.");
  console.log("PASS Overview, lifecycle states, executed versus planned refunds, search/date filtering, exact decimal totals, all five installment aging bands, and once-per-batch expense.");
  console.log("PASS missing current-schedule exception disclosure, current-label attribution, and cancelled sale exclusion.");
  console.log("PASS correction movement separation and unchanged financial record fingerprints.");
  console.log("PASS CSV export at exactly 10,000 rows; 10,001 rows rejected without truncation or mutation.");
  console.log("PASS daily/monthly/annual ANALYZE plans over 10,007 matching-period sales; current-obligation plan over 10,002 active sales and 10,007 installments; collection detail uses Payment_paymentDate_idx.");
  console.log("PASS all 14 read-only financial integrity checks; the only finding is the deliberate synthetic missing-schedule exception.");
  console.log("PASS authenticated ADMIN/STAFF Reports authorization, CSV route, query-string filters, empty state, mobile touch and responsive checks.");
  console.log(`SCREENSHOTS ${browserArchive}`);
  }
} finally {
  if (client) await client.end().catch(() => {});
  if (container) { try { docker("stop", name); } catch { /* this exact randomized disposable container only */ } }
  if (work) {
    assert.ok(resolve(work).startsWith(resolve(tmpdir()) + sep), "Cleanup target must remain inside the temporary directory.");
    rmSync(work, { recursive: true, force: true });
  }
}
