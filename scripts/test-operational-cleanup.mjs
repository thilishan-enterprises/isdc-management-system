import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { Client } from "pg";
import bcrypt from "bcryptjs";
import { prepareCollections } from "./verify-collections.mjs";

const tag = randomBytes(6).toString("hex");
const name = "isdc-operational-cleanup-test-" + tag;
const database = "operational_cleanup_test_" + tag;
const password = randomBytes(24).toString("hex");
const docker = (...args) => execFileSync("docker", args, { encoding: "utf8", timeout: 60_000, windowsHide: true });
let container, db;
try {
  container = docker("run", "--rm", "-d", "--name", name, "-p", "127.0.0.1::5432",
    "-e", "POSTGRES_USER=cleanup_test", "-e", "POSTGRES_DB=" + database,
    "-e", "POSTGRES_PASSWORD=" + password, "postgres:16").trim();
  assert.match(container, /^[a-f0-9]{64}$/);
  const [identity] = JSON.parse(docker("inspect", container));
  assert.equal(identity.Name, "/" + name);
  assert.equal(identity.Config.Image, "postgres:16");
  const [binding] = identity.NetworkSettings.Ports["5432/tcp"];
  assert.equal(binding.HostIp, "127.0.0.1");
  assert.match(binding.HostPort, /^\d+$/);
  const target = "127.0.0.1:" + binding.HostPort + "/" + database;
  const connectionString = "postgresql://cleanup_test:" + password + "@" + target;
  for (let attempt = 0; attempt < 25; attempt++) {
    const candidate = new Client({ connectionString, connectionTimeoutMillis: 1000 });
    try {
      await candidate.connect();
    } catch {
      await candidate.end();
      await delay(500);
      continue;
    }
    db = candidate;
    break;
  }
  assert.ok(db, "Disposable PostgreSQL did not start.");
  assert.deepEqual((await db.query(`SELECT current_database() AS db, current_user AS actor,
    current_setting('server_version_num')::int BETWEEN 160000 AND 169999 AS pg16`)).rows[0],
  { db: database, actor: "cleanup_test", pg16: true });
  const migrated = spawnSync(process.execPath, ["node_modules/prisma/build/index.js", "migrate", "deploy", "--config", "prisma7.config.ts"],
    { env: { ...process.env, DATABASE_URL: connectionString }, encoding: "utf8", timeout: 120_000 });
  assert.equal(migrated.status, 0, "Disposable migration deploy failed.");
  await db.query(`INSERT INTO "Employee" (id,"fullName","updatedAt") VALUES ('linked','Synthetic linked employee',now())`);
  const hash = await bcrypt.hash("Phase4B-Password-Only", 8);
  await db.query(`INSERT INTO "User" (id,username,"passwordHash",role,"employeeId","updatedAt") VALUES
      ('admin','synthetic_admin',$1,'ADMIN',null,now()),
      ('staff','synthetic_staff','never-used','STAFF','linked',now())`, [hash]);
  await db.query(`INSERT INTO "AuditLog" (id,"userId","entityType","entityId",action) VALUES
      ('security','admin','Security','admin','SYNTHETIC_SECURITY'), ('operational','admin','Employee','linked','EMPLOYEE_CREATED');
    INSERT INTO "EmployeeAssignment" (id,"employeeId","taskTypeId",day,rate,"updatedAt","createdById","updatedById")
      VALUES ('assignment','linked','employee-task-sales','2024-01-01',0,now(),'admin','admin');`);
  await prepareCollections(db, "admin");
  await db.query(`INSERT INTO "Product"(id,name,price,"stockQuantity","updatedAt")
    VALUES ('synthetic-product','Synthetic product',1000,4,now())`);
  const run = (...args) => spawnSync(process.execPath, ["scripts/clear-operational-data.mjs", ...args], {
    env: { ...process.env, OPERATIONAL_CLEANUP_DATABASE_URL: connectionString }, encoding: "utf8", timeout: 45_000,
  });
  const snapshot = async () => (await db.query(`SELECT
    (SELECT count(*) FROM "Customer") customers, (SELECT count(*) FROM "Product") products,
    (SELECT count(*) FROM "Sale") sales, (SELECT count(*) FROM "Installment") installments,
    (SELECT count(*) FROM "Employee") employees, (SELECT count(*) FROM "EmployeeAssignment") assignments,
    (SELECT count(*) FROM "EmployeeTaskType") tasks, (SELECT count(*) FROM "_prisma_migrations") migrations,
    (SELECT count(*) FROM "AuditLog") audit,
    (SELECT "passwordHash" FROM "User" WHERE id='admin') admin,
    (SELECT count(*) FROM pg_trigger WHERE (tgtype & 32) <> 0 AND tgenabled='O') enabled_guards,
    (SELECT count(*) FROM pg_constraint WHERE contype='f' AND convalidated) foreign_keys`)).rows[0];
  const before = await snapshot();
  assert.ok(Number(before.customers) && Number(before.sales) && Number(before.installments) && Number(before.products));
  assert.match(run().stdout, /Retained linked accounts prevent employee cleanup/);
  assert.equal(run("--execute").status, 1);
  const staff = "--delete-staff=synthetic_staff";
  await db.query(`INSERT INTO "AuditLog" (id,"userId","entityType","entityId",action)
    VALUES ('retained-staff-audit','staff','Security','staff','SYNTHETIC_SECURITY')`);
  assert.match(run(staff).stdout, /account referenced by retained audit records/);
  await db.query(`DELETE FROM "AuditLog" WHERE id='retained-staff-audit'`);
  const dry = run(staff);
  assert.equal(dry.status, 0, dry.stdout + dry.stderr);
  assert.match(dry.stdout, /Dry run finished without changes/);
  const { plan, deletions } = JSON.parse(dry.stdout.slice(dry.stdout.indexOf("\n") + 1, dry.stdout.lastIndexOf("}") + 1));
  const execute = ["--execute", "--plan=" + plan, "--backup=disposable-fixture", "--writes-stopped", "--all-scoped-data-is-disposable", staff];
  assert.equal(run(...execute, "--target=127.0.0.1/wrong").status, 1);
  await db.query('CREATE TABLE public."UnexpectedCleanupTable"(id int)');
  assert.match(run(staff).stderr, /Unexpected or missing tables/);
  await db.query('DROP TABLE public."UnexpectedCleanupTable"');
  assert.match(run(...execute.filter(arg => !arg.startsWith("--plan=")), "--plan=" + "0".repeat(64),
    "--target=" + target).stderr, /reviewed plan has changed/i);
  assert.deepEqual(await snapshot(), before);
  await db.query(`CREATE FUNCTION public.cleanup_test_abort() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'Synthetic rollback verification' USING ERRCODE='55000'; END $$;
    CREATE TRIGGER cleanup_test_abort BEFORE DELETE ON "Employee"
      FOR EACH STATEMENT EXECUTE FUNCTION public.cleanup_test_abort();`);
  const failed = run(...execute, "--target=" + target);
  assert.equal(failed.status, 1);
  assert.match(failed.stderr, /transactional cleanup \(SQLSTATE 55000\)/);
  assert.deepEqual(await snapshot(), before);
  await db.query('DROP TRIGGER cleanup_test_abort ON "Employee"; DROP FUNCTION public.cleanup_test_abort()');
  const cleared = run(...execute, "--target=" + target);
  assert.equal(cleared.status, 0, cleared.stdout + cleared.stderr);
  assert.deepEqual(await snapshot(), { ...before, customers: "0", products: "0", sales: "0", installments: "0",
    employees: "0", assignments: "0", audit: "1" });
  assert.equal((await db.query('SELECT count(*) FROM "User"')).rows[0].count, "1");
  const guardedTables = Object.keys(deletions).filter(table => !["public.Employee", "public.AuditLog", "public.User"].includes(table))
    .map(table => table.split(".").map(part => '"' + part + '"').join("."));
  await assert.rejects(db.query("TRUNCATE TABLE " + guardedTables.join(", ") + " RESTRICT"), { code: "55000" });
  console.log("PASS disposable PostgreSQL cleanup: target checks, linked STAFF, read-only dry run, unexpected table, rollback, cleared records, ADMIN and integrity preservation.");
  if (process.argv.includes("--with-application")) {
    const application = spawnSync(process.execPath, ["scripts/test-customers-application-integration.mjs", "--verified-cleanup-cutover"],
      { env: { ...process.env, CI: "false", TEST_DATABASE_URL: connectionString,
        TEST_DATABASE_INSTANCE_NAME: "customers-phase4b-test-cleanup-" + tag,
        DATABASE_URL: connectionString.replace(database, "postgres"), PHASE4B_TEST_PORT: "3448",
      }, stdio: "inherit", timeout: 180_000, windowsHide: true });
    assert.equal(application.status, 0, "Authenticated post-cleanup checks failed.");
  }
} finally {
  await db?.end();
  if (container && /^[a-f0-9]{64}$/.test(container)) docker("stop", container);
}
