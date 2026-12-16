import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { cpSync, existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import bcrypt from "bcryptjs";
import { Client } from "pg";
import { isolatedDatabaseEnvironment, validateDisposableDatabaseTarget } from "./database-target-safety.mjs";

const [bundle, bin] = process.argv.slice(2);
assert.ok(bundle && bin, "Pass the verified migration-45 bundle directory and the path to PostgreSQL 18 binaries.");
const manifestHash = "d7115aa7c4c0862ec765212582de572500cc7094987ac49f24017dd34ee2075a";
const migration46 = "20261213120000_user_security_foundation";
const manifestBytes = readFileSync(join(bundle, "manifest.json"));
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
assert.equal(hash(manifestBytes), manifestHash);
const manifest = JSON.parse(manifestBytes).migrations;
assert.equal(manifest.length, 45);
const directories = readdirSync("prisma/migrations", { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => entry.name).sort();
assert.deepEqual(directories, [...manifest.map(entry => entry.migration), migration46]);
const tempRoot = realpathSync(tmpdir());
const work = mkdtempSync(join(tempRoot, "isdc-user-foundation-"));
const cluster = join(work, "cluster");
const stage = join(work, "migrations");
const config = join(work, "prisma.config.mjs");
const serverLog = join(work, "postgres.log");
const dbUser = "isdc_phase3a";
const dbName = "isdc_phase3a_upgrade";
const freshName = "isdc_phase3a_fresh";
const extension = process.platform === "win32" ? ".exe" : "";
const tool = (command, ...args) => execFileSync(join(bin, command + extension), args, {
  stdio: command === "pg_ctl" ? "ignore" : "pipe",
  encoding: "utf8", windowsHide: true, timeout: 60_000,
});
let started = false;
let sql;
let application;
try {
  mkdirSync(stage);
  for (const entry of manifest) {
    const source = join(bundle, "migrations", entry.migration, "migration.sql");
    const bytes = readFileSync(source);
    assert.equal(hash(bytes), entry.sha256, entry.migration);
    mkdirSync(join(stage, entry.migration));
    writeFileSync(join(stage, entry.migration, "migration.sql"), bytes);
  }
  cpSync(join(bundle, "migrations", "migration_lock.toml"), join(stage, "migration_lock.toml"));
  writeFileSync(config, `export default { schema: ${JSON.stringify(resolve("prisma/schema.prisma"))}, migrations: { path: ${JSON.stringify(stage)} }, datasource: { url: process.env.DATABASE_URL } };\n`);

  const probe = createServer();
  await new Promise((done, reject) => probe.once("error", reject).listen(0, "127.0.0.1", done));
  const port = probe.address().port;
  await new Promise((done, reject) => probe.close(error => error ? reject(error) : done()));
  const localPassword = randomBytes(24).toString("hex");
  const passwordFile = join(work, "bootstrap-password");
  writeFileSync(passwordFile, localPassword + "\n", { mode: 0o600 });
  tool("initdb", "-D", cluster, "-U", dbUser, "--encoding=UTF8", "--no-locale", "--auth=scram-sha-256", "--pwfile", passwordFile);
  rmSync(passwordFile);
  tool("pg_ctl", "-D", cluster, "-l", serverLog, "-o", `-h 127.0.0.1 -p ${port}`, "-w", "start");
  started = true;
  const urlFor = name => {
    const url = `postgresql://${dbUser}:${localPassword}@127.0.0.1:${port}/${name}`;
    validateDisposableDatabaseTarget(url, { expectedDatabase: name, expectedPort: port });
    return url;
  };
  const admin = new Client({ connectionString: urlFor("postgres") });
  await admin.connect();
  try {
    const { rows: [identity] } = await admin.query("SELECT current_user AS actor, current_setting('data_directory') AS directory, current_setting('server_version_num')::int AS version");
    assert.equal(identity.actor, dbUser);
    assert.equal(resolve(identity.directory), resolve(cluster));
    assert.ok(identity.version >= 180000 && identity.version < 190000);
    await admin.query(`CREATE DATABASE ${dbName}`);
    await admin.query(`CREATE DATABASE ${freshName}`);
  } finally {
    await admin.end();
  }

  function migrate(name) {
    execFileSync(process.execPath, ["node_modules/prisma/build/index.js", "migrate", "deploy", "--config", config], {
      env: isolatedDatabaseEnvironment(urlFor(name)), encoding: "utf8", windowsHide: true, timeout: 120_000,
    });
  }
  async function ledger(client, expected) {
    const { rows } = await client.query(`SELECT migration_name AS migration, checksum AS sha256,
      finished_at IS NOT NULL AND rolled_back_at IS NULL AND applied_steps_count = 1 AS complete
      FROM public."_prisma_migrations" ORDER BY migration_name COLLATE "C"`);
    assert.deepEqual(rows, expected.map(({ migration, sha256 }) => ({ migration, sha256, complete: true })));
  }

  migrate(dbName);
  const target = urlFor(dbName);
  sql = new Client({ connectionString: target });
  await sql.connect();
  await ledger(sql, manifest);
  const oldPassword = "Legacy fixture pass";
  const legacyHash = await bcrypt.hash(oldPassword, 4);
  await sql.query(`INSERT INTO "Employee" (id, "fullName", "isActive", "resignationDate", "joiningDate", "updatedAt") VALUES
    ('linked-admin','Synthetic Admin',true,NULL,'2020-01-01',now()), ('employee-a','Synthetic A',true,NULL,'2020-01-01',now()),
    ('employee-b','Synthetic B',true,NULL,'2020-01-01',now()), ('employee-c','Synthetic C',true,NULL,'2020-01-01',now()),
    ('employee-off','Synthetic inactive',false,NULL,'2020-01-01',now()), ('future','Synthetic future',true,'2099-11-11','2020-01-01',now())`);
  await sql.query(`INSERT INTO "User" (id, username, "passwordHash", role, "employeeId", "updatedAt") VALUES
    ('admin-a','Admin', $1,'ADMIN',NULL,now()), ('admin-b','OtherAdmin',$1,'ADMIN','linked-admin',now()),
    ('legacy-staff','Legacy',$1,'STAFF',NULL,now()), ('variant','LEGACY',$1,'STAFF',NULL,now()),
    ('attributed','Attributed',$1,'STAFF',NULL,now())`, [legacyHash]);
  await sql.query(`INSERT INTO "Customer" (id,"fullName",nic,mobile,address,"updatedAt")
    VALUES ('phase3a-customer','Synthetic customer','000000001','0770000012','Fixture',now())`);
  await sql.query(`INSERT INTO "Sale" (id,"billNumber","customerId","salesEmployeeId","totalAmount","updatedAt")
    VALUES ('phase3a-sale','PHASE3A-FIXTURE','phase3a-customer','linked-admin',100,now())`);
  await sql.query(`INSERT INTO "SaleCorrection"
    (id,"saleId","actorId",sequence,"requestKey","requestDigest",reason,"beforeData","afterData",impact)
    VALUES ('phase3a-correction','phase3a-sale','attributed',1,'08bffd32-8e0e-4dae-b6ed-74c275dd11f1',repeat('a',64),'Synthetic fixture','{}','{}','{}')`);
  const historical = async () => (await sql.query(`SELECT to_jsonb(s) AS sale, to_jsonb(c) AS correction
    FROM "Sale" s JOIN "SaleCorrection" c ON c."saleId"=s.id WHERE s.id='phase3a-sale'`)).rows;
  const original = await historical();
  assert.equal(original.length, 1);
  const newSql = join("prisma/migrations", migration46, "migration.sql");
  cpSync(join("prisma/migrations", migration46), join(stage, migration46), { recursive: true });
  const expected = [...manifest, { migration: migration46, sha256: hash(readFileSync(newSql)) }];
  migrate(dbName);
  await ledger(sql, expected);
  migrate(freshName);
  const fresh = new Client({ connectionString: urlFor(freshName) });
  await fresh.connect();
  try { await ledger(fresh, expected); } finally { await fresh.end(); }
  assert.deepEqual(await historical(), original);
  assert.equal((await sql.query('SELECT count(*)::int AS n FROM "User" WHERE "sessionVersion"=0 AND NOT "mustChangePassword"')).rows[0].n, 5);
  console.log("PASS: byte-verified migration-45 baseline, 45→46 upgrade, fresh 46 migration and original attribution.");

  process.env.DATABASE_URL = target;
  process.env.AUTH_SECRET = randomBytes(32).toString("hex");
  process.env.AUTH_TRUST_HOST = "true";
  process.env.AUTH_URL = "http://localhost:3000";
  const { prisma } = await import("../src/lib/prisma.ts");
  application = prisma;
  const { authenticateAccount } = await import("../src/lib/account-credentials.ts");
  const { manageAccount, changeOwnPassword, revokeOwnSessions } = await import("../src/lib/account-management.ts");
  const { employeeAccessChanged, lockAccountLifecycle, verifyAccountActor } = await import("../src/lib/account-security.ts");
  const { handlers } = await import("../src/auth.ts");
  const { encode } = await import("@auth/core/jwt");
  const { NextRequest } = await import("next/server.js");
  const actor = account => ({ ...account, authenticatedUntil: Date.now() + 60_000 });
  let adminA = actor(await authenticateAccount(" Admin ", oldPassword));
  let adminB = actor(await authenticateAccount("OtherAdmin", oldPassword));
  const staff = actor(await authenticateAccount("Legacy", oldPassword));
  assert.equal(adminA.id, "admin-a");
  assert.equal(adminB.id, "admin-b");
  assert.equal(staff.id, "legacy-staff");
  assert.equal((await authenticateAccount("LEGACY", oldPassword)).id, "variant");
  assert.equal(await authenticateAccount("legacy", oldPassword), null);
  const password = "Synthetic temporary pass";
  const create = (username, employeeId, role = "STAFF") => ({ kind: "create", username, employeeId, role, password, confirmation: password });
  await assert.rejects(manageAccount(staff, create("Forbidden", "employee-a")), /cannot perform/);
  await assert.rejects(manageAccount(adminA, create("Unlinked")), /eligible employee/);
  await assert.rejects(manageAccount(adminA, create("Inactive", "employee-off")), /eligible employee/);
  await assert.rejects(manageAccount(adminA, create("legacy", "employee-a")), /already in use/);
  const duel = await Promise.allSettled([
    manageAccount(adminA, create("MixedCase", "employee-a")),
    manageAccount(adminA, create("mixedcase", "employee-b")),
  ]);
  assert.equal(duel.filter(result => result.status === "fulfilled").length, 1);
  const winner = duel.find(result => result.status === "fulfilled").value;
  await assert.rejects(manageAccount(adminA, create("AlreadyLinked", winner.employeeId)), /associated account/);
  await assert.rejects(manageAccount(adminA, { kind: "edit", id: "attributed", expectedVersion: 0, username: "Attributed", role: "STAFF", employeeId: "employee-c" }), /historical attribution/);
  const linked = await manageAccount(adminA, { kind: "edit", id: "legacy-staff", expectedVersion: 0, username: "Legacy", role: "STAFF", employeeId: "employee-c" });
  assert.equal(linked.employeeId, "employee-c");
  assert.equal(linked.sessionVersion, 1);
  await assert.rejects(manageAccount(adminA, { kind: "edit", id: linked.id, expectedVersion: 1, username: "Legacy", role: "STAFF", employeeId: "future" }), /reassignment/);
  console.log("PASS: existing logins and case variants, STAFF authorization, concurrent usernames, staff links and historical attribution.");

  async function authSession(account) {
    const salt = "authjs.session-token";
    const token = await encode({ token: account, secret: process.env.AUTH_SECRET, salt });
    const response = await handlers.GET(new NextRequest("http://localhost:3000/api/auth/session", {
      headers: { cookie: `${salt}=${token}` },
    }));
    assert.equal(response.status, 200);
    return response.json();
  }
  assert.equal((await authSession(adminA)).user.id, adminA.id);
  assert.equal(await authSession(staff), null);
  assert.equal(await authSession({ ...adminA, authenticatedUntil: Date.now() - 1 }), null);
  assert.equal(await authSession({ id: adminA.id }), null);
  const newActor = actor(await authenticateAccount(winner.username, password));
  assert.equal(winner.mustChangePassword, true);
  await assert.rejects(changeOwnPassword(newActor, { currentPassword: "incorrect", password: "Synthetic replacement pass", confirmation: "Synthetic replacement pass" }), /current password/);
  const replacement = "Synthetic replacement pass";
  await changeOwnPassword(newActor, { currentPassword: password, password: replacement, confirmation: replacement });
  assert.equal(await authSession(newActor), null);
  assert.equal(await authenticateAccount(winner.username, password), null);
  const replacementActor = actor(await authenticateAccount(winner.username, replacement));
  assert.equal((await authSession(replacementActor)).user.id, winner.id);
  await revokeOwnSessions(replacementActor);
  assert.equal(await authSession(replacementActor), null);
  const beforeReset = actor(await authenticateAccount(winner.username, replacement));
  const reset = await manageAccount(adminA, {
    kind: "reset", id: winner.id, expectedVersion: beforeReset.sessionVersion,
    password, confirmation: password,
  });
  assert.equal(reset.mustChangePassword, true);
  assert.equal(await authSession(beforeReset), null);
  assert.equal(await authenticateAccount(winner.username, replacement), null);

  const temporaryAdmin = await manageAccount(adminA, create("TemporaryAdmin", undefined, "ADMIN"));
  const temporaryActor = actor(await authenticateAccount("TemporaryAdmin", password));
  await assert.rejects(manageAccount(temporaryActor, create("RestrictedMustFail", "future")), /cannot perform/);
  await manageAccount(adminA, { kind: "status", id: temporaryAdmin.id, expectedVersion: 0, active: false });
  assert.equal(await authSession(temporaryActor), null);
  await assert.rejects(manageAccount(adminA, { kind: "status", id: adminA.id, expectedVersion: 0, active: false }), /own account/);
  await assert.rejects(manageAccount(adminA, { kind: "edit", id: adminA.id, expectedVersion: 0, username: adminA.username, role: "STAFF" }), /own role/);
  const competingAccounts = await Promise.allSettled([
    manageAccount(adminB, { kind: "status", id: adminA.id, expectedVersion: 0, active: false }),
    manageAccount(adminA, { kind: "edit", id: adminB.id, expectedVersion: 0, username: adminB.username, role: "STAFF" }),
  ]);
  assert.equal(competingAccounts.filter(result => result.status === "fulfilled").length, 1);
  if (competingAccounts[0].status === "fulfilled") {
    assert.equal(await authSession(adminA), null);
    await manageAccount(adminB, { kind: "status", id: adminA.id, expectedVersion: 1, active: true });
  } else {
    assert.equal(await authSession(adminB), null);
    await manageAccount(adminA, { kind: "edit", id: adminB.id, expectedVersion: 1, username: adminB.username, role: "ADMIN" });
  }
  adminA = actor(await authenticateAccount("Admin", oldPassword));
  adminB = actor(await authenticateAccount("OtherAdmin", oldPassword));

  const employeeChange = (adminActor, id, data) => prisma.$transaction(async tx => {
    await lockAccountLifecycle(tx);
    await verifyAccountActor(tx, adminActor, "ADMIN");
    await tx.employee.update({ where: { id }, data });
    await employeeAccessChanged(tx, id, adminActor.id);
  }, { isolationLevel: "ReadCommitted" });
  await employeeChange(adminA, "linked-admin", { resignationDate: new Date("2099-11-11Z") });
  const scheduledAdmin = actor(await authenticateAccount("OtherAdmin", oldPassword));
  assert.equal(await authSession(adminB), null);
  assert.equal(scheduledAdmin.id, adminB.id);
  await assert.rejects(manageAccount(scheduledAdmin, { kind: "status", id: adminA.id, expectedVersion: adminA.sessionVersion, active: false }), /without a scheduled resignation/);
  await employeeChange(adminA, "linked-admin", { resignationDate: null });
  const adminBAgain = actor(await authenticateAccount("OtherAdmin", oldPassword));
  const competing = await Promise.allSettled([
    manageAccount(adminBAgain, { kind: "status", id: adminA.id, expectedVersion: adminA.sessionVersion, active: false }),
    employeeChange(adminA, "linked-admin", { isActive: false }),
  ]);
  assert.equal(competing.filter(result => result.status === "fulfilled").length, 1);
  const surviving = (await authenticateAccount("Admin", oldPassword)) ?? (await authenticateAccount("OtherAdmin", oldPassword));
  assert.ok(surviving);
  if (surviving.id === adminB.id) {
    await assert.rejects(employeeChange(actor(surviving), "linked-admin", { isActive: false }), /without a scheduled resignation/);
  } else {
    assert.equal(await authenticateAccount("OtherAdmin", oldPassword), null);
    await employeeChange(actor(surviving), "linked-admin", { isActive: true });
    assert.ok(await authenticateAccount("OtherAdmin", oldPassword));
    assert.equal(await authSession(adminBAgain), null);
  }
  const winnerActor = actor(await authenticateAccount(winner.username, password));
  await manageAccount(actor(surviving), { kind: "status", id: winner.id, expectedVersion: winnerActor.sessionVersion, active: false });
  await employeeChange(actor(surviving), winner.employeeId, { isActive: false });
  await employeeChange(actor(surviving), winner.employeeId, { isActive: true });
  assert.equal(await authSession(winnerActor), null);
  assert.equal(await authenticateAccount(winner.username, password), null);
  assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: winner.id } })).isActive, false);
  console.log("PASS: restricted temporary accounts, reauthentication, original expiry, revocation and concurrent administrator/employee safeguards.");

  await sql.query(`CREATE FUNCTION reject_phase3a_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
    IF NEW."entityType" = 'User' THEN RAISE EXCEPTION 'Synthetic audit failure'; END IF; RETURN NEW;
  END $$; CREATE TRIGGER reject_phase3a_audit BEFORE INSERT ON "AuditLog" FOR EACH ROW EXECUTE FUNCTION reject_phase3a_audit()`);
  await assert.rejects(manageAccount(actor(surviving), create("AuditRollback", undefined, "ADMIN")));
  assert.equal(await prisma.user.findUnique({ where: { username: "AuditRollback" } }), null);
  await sql.query('DROP TRIGGER reject_phase3a_audit ON "AuditLog"');
  assert.deepEqual(await historical(), original);
  const audit = await prisma.auditLog.findMany({ where: { entityType: "User" } });
  assert.ok(audit.some(row => row.action === "USER_PASSWORD_CHANGED"));
  assert.ok(audit.some(row => row.action === "USER_EMPLOYEE_LINKED"));
  assert.ok(audit.every(row => !JSON.stringify(row).includes("passwordHash") && !JSON.stringify(row).includes(password)));
  console.log("PASS: audit failure rolls back account creation, audit evidence excludes secrets and financial references stay unchanged.");
} finally {
  if (application) await application.$disconnect();
  if (sql) await sql.end();
  if (started || existsSync(join(cluster, "postmaster.pid"))) tool("pg_ctl", "-D", cluster, "-m", "fast", "-w", "stop");
  const resolvedWork = realpathSync(work);
  assert.equal(dirname(resolvedWork), tempRoot);
  assert.match(basename(resolvedWork), /^isdc-user-foundation-[A-Za-z0-9]+$/);
  rmSync(resolvedWork, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
