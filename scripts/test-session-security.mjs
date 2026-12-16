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

const [bundle, bin, archive, executablePath, scope] = process.argv.slice(2);
const draftScope = ["drafts", "drafts-production", "drafts-data"].includes(scope);
assert.ok(scope === undefined || scope === "drafts-data" ||
  (["users", "users-production", "login", "login-production", "drafts", "drafts-production", "restart",
    "settings", "settings-production"].includes(scope) && archive),
  "Pass a ZIP path for the selected browser verification.");
assert.ok(bundle && bin, "Pass the verified migration-45 bundle directory and the path to PostgreSQL 18 binaries.");
const manifestHash = "d7115aa7c4c0862ec765212582de572500cc7094987ac49f24017dd34ee2075a";
const migration46 = "20261213120000_user_security_foundation";
const migration47 = "20261213130000_session_security";
const migration48 = "20261213140000_user_drafts";
const local46 = join("prisma/migrations", migration46, "migration.sql");
const checksum46 = "26e7e9b12867eab606536a79a1ad4373908c9b97efb2c2e11658b49f999f8af9";
const manifestBytes = readFileSync(join(bundle, "manifest.json"));
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
assert.equal(hash(manifestBytes), manifestHash);
const manifest = JSON.parse(manifestBytes).migrations;
assert.equal(manifest.length, 45);
const directories = readdirSync("prisma/migrations", { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => entry.name).sort();
assert.deepEqual(directories, [...manifest.map(entry => entry.migration), migration46, migration47, migration48]);
const tempRoot = realpathSync(tmpdir());
const work = mkdtempSync(join(tempRoot, "isdc-session-security-"));
const cluster = join(work, "cluster");
const stage = join(work, "migrations");
const config = join(work, "prisma.config.mjs");
const serverLog = join(work, "postgres.log");
const dbUser = "isdc_phase3b";
const dbName = "isdc_phase3b_upgrade";
const freshName = "isdc_phase3b_fresh";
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
  assert.equal(hash(readFileSync(local46)), checksum46);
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
  const baseline = [...manifest, { migration: migration46, sha256: checksum46 }];
  await ledger(sql, manifest);
  const password = "Synthetic session test pass";
  const credential = await bcrypt.hash(password, 4);
  await sql.query(`INSERT INTO "Employee" (id, "fullName", "updatedAt") VALUES ('staff-employee', 'Synthetic staff', now())`);
  await sql.query(`INSERT INTO "User" (id, username, "passwordHash", role, "employeeId", "updatedAt") VALUES
    ('admin','Admin',$1,'ADMIN',NULL,now()),
    ('staff','Staff',$1,'STAFF','staff-employee',now()),
    ('restricted','Restricted',$1,'STAFF',NULL,now())`, [credential]);
  await sql.query(`INSERT INTO "AuditLog" (id,"userId",action,"entityType","entityId","createdAt")
    VALUES ('synthetic-audit','admin','SYNTHETIC','User','staff',now()-interval '100 days')`);
  if (scope === "drafts-data") {
    await sql.query(`INSERT INTO "Customer" (id,"fullName",nic,mobile,address,"updatedAt")
      VALUES ('phase3f-customer','Synthetic Historical Customer','200000000188','0771000188','Synthetic address',now());
      INSERT INTO "Product" (id,name,price,"updatedAt")
      VALUES ('phase3f-product','Synthetic Historical Product',1000,now());
      INSERT INTO "Sale" (id,"billNumber","customerId","salesEmployeeId","totalAmount","advancePayment",status,"updatedAt")
      VALUES ('phase3f-sale','9188','phase3f-customer','staff-employee',1000,1000,'PAID',now());
      INSERT INTO "SaleItem" (id,"saleId","productId","productName",quantity,"unitPrice","lineTotal","stockDeducted")
      VALUES ('phase3f-item','phase3f-sale','phase3f-product','Synthetic Historical Product',1,1000,1000,false)`);
  }
  const historicalFinance = async () => (await sql.query(`SELECT to_jsonb(s) AS sale, to_jsonb(i) AS item,
    to_jsonb(u) - 'passwordHash' - 'sessionVersion' - 'mustChangePassword' AS actor
    FROM "Sale" s JOIN "SaleItem" i ON i."saleId"=s.id JOIN "User" u ON u."employeeId"=s."salesEmployeeId"
    WHERE s.id='phase3f-sale'`)).rows;
  const financialBefore = await historicalFinance();
  cpSync(dirname(local46), join(stage, migration46), { recursive: true });
  migrate(dbName);
  await ledger(sql, baseline);
  assert.deepEqual(await historicalFinance(), financialBefore);
  const { rows: compatibility } = await sql.query('SELECT "sessionVersion", "mustChangePassword" FROM "User"');
  assert.equal(compatibility.length, 3);
  assert.ok(compatibility.every(row => row.sessionVersion === 0 && row.mustChangePassword === false));
  await sql.query(`UPDATE "User" SET "mustChangePassword" = true WHERE id='restricted'`);
  const attribution = async () => (await sql.query(`SELECT to_jsonb(a) AS audit, to_jsonb(u) - 'passwordHash' AS actor
    FROM "AuditLog" a JOIN "User" u ON u.id=a."userId" WHERE a.id='synthetic-audit'`)).rows;
  const history = await attribution();
  const migrationSource = join("prisma/migrations", migration47);
  cpSync(migrationSource, join(stage, migration47), { recursive: true });
  const final = [...baseline, { migration: migration47, sha256: hash(readFileSync(join(migrationSource, "migration.sql"))) }];
  assert.equal(final.at(-1).sha256, "f15c971d7c457388932fa0e72a5f3b420f784eb02ce68b714da4c4d762a6de8e");
  migrate(dbName);
  await ledger(sql, final);
  {
    if (draftScope) assert.equal((await sql.query("SHOW server_version_num")).rows[0].server_version_num, "180007");
    const source = join("prisma/migrations", migration48, "migration.sql");
    const bytes = readFileSync(source);
    assert.ok(!bytes.includes(13), "Migration 48 must use LF.");
    const checksum = "ff15d0d563c90624a18e48c0bdfbe36df66d7ef773da9da00a7c16d7025c321e";
    assert.equal(hash(bytes), checksum);
    cpSync(dirname(source), join(stage, migration48), { recursive: true });
    final.push({ migration: migration48, sha256: checksum });
    migrate(dbName);
    await ledger(sql, final);
  }
  migrate(freshName);
  const fresh = new Client({ connectionString: urlFor(freshName) });
  await fresh.connect();
  try { await ledger(fresh, final); } finally { await fresh.end(); }
  assert.deepEqual(await attribution(), history);
  assert.deepEqual(await historicalFinance(), financialBefore);
  console.log(`PASS verified 45 to ${final.length} upgrade, fresh installation, exact ledgers, compatible account defaults and unchanged historical attribution.`);

  process.env.DATABASE_URL = target;
  process.env.AUTH_SECRET = randomBytes(32).toString("hex");
  process.env.AUTH_TRUST_HOST = "true";
  process.env.AUTH_URL = "http://localhost:3000";
  delete process.env.VERCEL;
  application = (await import("../src/lib/prisma.ts")).prisma;
  if (draftScope) {
    const { verifyDraftPersistence } = await import("./test-draft-persistence.mjs");
    await verifyDraftPersistence({ application, password, sql, posting: scope === "drafts-data" });
    if (scope === "drafts-data") {
      const { DATABASE_URL: disposableAuditTarget, ...auditEnv } = isolatedDatabaseEnvironment(target);
      const audit = JSON.parse(execFileSync(process.execPath,
        ["scripts/audit-financial-integrity.mjs", "--confirm-read-only", "--fail-on-error"],
        { env: { ...auditEnv, FINANCIAL_AUDIT_DATABASE_URL: disposableAuditTarget }, encoding: "utf8", timeout: 60_000 }));
      assert.equal(audit.database.transactionReadOnly, true);
      assert.equal(audit.checksRun.length, 14);
      assert.deepEqual(audit.summary, { findings: 0, errors: 0, reviews: 0, contextual: 0 });
      console.log("PASS all 14 read-only financial integrity checks on the synthetic migration and posting fixtures.");
      const { manageAccount } = await import("../src/lib/account-management.ts");
      const { protectedSignIn } = await import("../src/lib/sign-in-security.ts");
      const { sessionDeadline } = await import("../src/lib/account-status.ts");
      await application.user.update({ where: { id: "admin" }, data: { isActive: false } });
      const contenders = [];
      for (const letter of ["A", "B"]) {
        const employee = await application.employee.create({ data: { fullName: `Synthetic Race ${letter}` } });
        const username = `Synthetic Race ${letter}`;
        await application.user.create({ data: { username, passwordHash: credential, role: "ADMIN", employeeId: employee.id } });
        const actor = await protectedSignIn(username, password, "ADMIN", new Headers());
        assert.ok(actor);
        contenders.push({ ...actor, authenticatedUntil: sessionDeadline() });
      }
      const outcomes = await Promise.allSettled(contenders.map((actor, index) => {
        const peer = contenders[1 - index];
        return manageAccount(actor, { kind: "edit", id: peer.id, expectedVersion: peer.sessionVersion, role: "STAFF" });
      }));
      assert.equal(outcomes.filter(result => result.status === "fulfilled").length, 1,
        outcomes.filter(result => result.status === "rejected").map(result => result.reason.message).join("; "));
      assert.equal(await application.user.count({ where: { isActive: true, role: "ADMIN" } }), 1);
      console.log("PASS competing administrator demotions preserve one eligible administrator.");
    }
    if (scope !== "drafts-data") {
      const { verifySessionBrowser } = await import("./test-session-security-browser.mjs");
      const { verifyDraftBrowser } = await import("./test-draft-browser.mjs");
      await verifySessionBrowser({ work, target, application, password, archive: resolve(archive), executablePath,
        scenario: verifyDraftBrowser, production: scope === "drafts-production", canonicalLoopback: true });
    }
  } else if (scope === "login" || scope === "login-production") {
    const { verifySessionBrowser } = await import("./test-session-security-browser.mjs");
    const { verifyLogin } = await import("./test-login-browser.mjs");
    await verifySessionBrowser({ work, target, application, password, archive: resolve(archive), executablePath,
      scenario: verifyLogin, production: scope === "login-production", canonicalLoopback: true });
  } else if (scope === "settings" || scope === "settings-production") {
    const { verifySessionBrowser } = await import("./test-session-security-browser.mjs");
    const { verifySettingsBrowser } = await import("./test-settings-browser.mjs");
    await verifySessionBrowser({ work, target, application, password, archive: resolve(archive), executablePath,
      scenario: verifySettingsBrowser, production: scope === "settings-production", canonicalLoopback: true });
  } else if (scope === "restart") {
    const { verifySessionBrowser } = await import("./test-session-security-browser.mjs");
    const { verifyBrowserRestart } = await import("./test-browser-restart.mjs");
    await verifySessionBrowser({ work, target, application, password, archive: resolve(archive), executablePath,
      canonicalLoopback: true, scenario: options => verifyBrowserRestart({ ...options, work, executablePath }) });
  } else if (scope === "users" || scope === "users-production") {
    const { verifySessionBrowser } = await import("./test-session-security-browser.mjs");
    const { verifyUsers } = await import("./test-users-browser.mjs");
    await verifySessionBrowser({ work, target, application, password, archive: resolve(archive), executablePath,
      scenario: verifyUsers, production: scope === "users-production", canonicalLoopback: true });
  } else {
  const { protectedSignIn, trustedNetwork } = await import("../src/lib/sign-in-security.ts");
  assert.equal(trustedNetwork(new Headers({ "x-forwarded-for": "192.0.2.20" }), true), "unavailable");
  assert.equal(trustedNetwork(new Headers({ "x-vercel-forwarded-for": "192.0.2.20" }), false), "unavailable");
  assert.equal(trustedNetwork(new Headers({ "x-vercel-forwarded-for": "::ffff:192.0.2.20" }), true), "192.0.2.20");
  assert.equal(trustedNetwork(new Headers({ "x-vercel-forwarded-for": "2001:0db8::f" }), true), "2001:db8:0:0::/64");
  const { observeBrowserSession, continueBrowserSession, terminateBrowserSession, createBrowserSession } = await import("../src/lib/browser-session.ts");
  const { cleanAuthenticationRecords } = await import("../src/lib/auth-security-maintenance.ts");
  const { revokeOwnSessions } = await import("../src/lib/account-management.ts");
  const { handlers } = await import("../src/auth.ts");
  const { browserSessionCookies } = await import("../src/lib/session-cookie.ts");
  const { NextRequest } = await import("next/server.js");
  const { encode } = await import("@auth/core/jwt");
  const login = (name, secret = password) => protectedSignIn(name, secret, name === "Admin" ? "ADMIN" : "STAFF",
    new Headers({ "x-forwarded-for": "192.0.2.1" }));
  const adminA = await login("Admin");
  const adminB = await login("Admin");
  const staff = await login("Staff");
  const restricted = await login("Restricted");
  assert.equal(adminA.role, "ADMIN");
  assert.equal(staff.role, "STAFF");
  assert.ok(restricted);
  assert.notEqual(adminA.sessionKey, adminB.sessionKey);
  assert.equal(await application.authSession.findUnique({ where: { id: adminA.sessionKey } }), null);
  const rowA = await observeBrowserSession(adminA);
  const rowB = await observeBrowserSession(adminB);
  await application.authSession.update({ where: { id: rowA.id }, data: {
    authenticatedAt: new Date(Date.now() - 16 * 60_000),
    lastActivityAt: new Date(Date.now() - 14 * 60_000), idleUntil: new Date(Date.now() + 60_000),
  } });
  const aged = await observeBrowserSession(adminA);
  const now = await continueBrowserSession(adminA, +aged.idleUntil, true);
  assert.ok(now.idleUntil > +aged.idleUntil);
  assert.equal((await continueBrowserSession(adminA, +aged.idleUntil, true)).idleUntil, now.idleUntil);
  assert.equal(+(await observeBrowserSession(adminB)).idleUntil, +rowB.idleUntil);
  assert.equal(+(await observeBrowserSession(adminA)).midnightAt, +rowA.midnightAt);
  assert.equal(+(await observeBrowserSession(adminA)).absoluteUntil, +rowA.absoluteUntil);
  const signOutRace = await Promise.all([
    continueBrowserSession(adminA, now.idleUntil, true), terminateBrowserSession(adminA.sessionKey),
  ]);
  assert.equal(signOutRace.length, 2);
  assert.equal(await observeBrowserSession(adminA), null);
  assert.ok(await observeBrowserSession(adminB));

  async function authResponse(account, secure = false) {
    const origin = secure ? "https://localhost:3000" : process.env.AUTH_URL;
    process.env.AUTH_URL = origin;
    const salt = secure ? "__Secure-authjs.session-token" : "authjs.session-token";
    const cookie = await encode({ token: account, secret: process.env.AUTH_SECRET, salt });
    const response = await handlers.GET(new NextRequest(origin + "/api/auth/session", {
      headers: { cookie: `${salt}=${cookie}` },
    }));
    return browserSessionCookies(response);
  }
  const refresh = await authResponse(adminB, true);
  assert.equal(refresh.status, 200);
  const refreshedCookie = refresh.headers.getSetCookie().find(line => line.startsWith("__Secure-authjs.session-token="));
  assert.match(refreshedCookie, /HttpOnly/i);
  assert.match(refreshedCookie, /SameSite=Lax/i);
  assert.match(refreshedCookie, /; Secure/i);
  assert.doesNotMatch(refreshedCookie, /Expires|Max-Age/i);
  const refreshed = await refresh.json();
  assert.equal(refreshed.user.id, "admin");
  assert.equal(refreshed.user.sessionKey, undefined);
  assert.ok(refreshed.user.timing);
  process.env.AUTH_URL = "http://localhost:3000";
  const expired = { ...staff, sessionKey: await application.$transaction(tx => createBrowserSession(tx, staff.id, staff.sessionVersion, new Date(Date.now() - 16 * 60_000))) };
  const countBefore = await application.authSecurityEvent.count({ where: { kind: "EXPIRED_IDLE" } });
  assert.deepEqual(await Promise.all([observeBrowserSession(expired), observeBrowserSession(expired)]), [null, null]);
  assert.equal(await application.authSecurityEvent.count({ where: { kind: "EXPIRED_IDLE" } }), countBefore + 1);
  assert.equal(await continueBrowserSession(expired, 0, true), null);
  assert.equal(await (await authResponse(expired)).json(), null);
  const anotherAdmin = await login("Admin");
  await revokeOwnSessions({ ...adminB, authenticatedUntil: +rowB.idleUntil });
  assert.equal(await observeBrowserSession(adminB), null);
  assert.equal(await observeBrowserSession(anotherAdmin), null);
  await application.employee.update({ where: { id: "staff-employee" }, data: { isActive: false } });
  assert.equal(await observeBrowserSession(staff), null);
  assert.equal(await login("Staff"), null);
  await application.employee.update({ where: { id: "staff-employee" }, data: { isActive: true } });
  assert.equal(await observeBrowserSession(staff), null);
  assert.ok(await login("Staff"));
  console.log("PASS session isolation, replay, expiry deduplication, secure refresh cookies, revocation and employee eligibility.");

  const failures = await Promise.all(["Unknown", "unknown", "UNKNOWN", "UnKnown", "unknown", "UNKNOWN"]
    .map(name => login(name, "Synthetic invalid password")));
  assert.ok(failures.every(value => value === null));
  const capped = await application.signInThrottle.findFirstOrThrow({ where: { blockedUntil: { not: null }, failures: 5 } });
  assert.equal(capped.escalation, 1);
  assert.equal(await application.authSecurityEvent.count({ where: { kind: "SIGN_IN_THROTTLED" } }), 1);
  await application.signInThrottle.update({ where: { key: capped.key }, data: {
    blockedUntil: new Date(Date.now() - 1), windowUntil: new Date(Date.now() - 1),
  } });
  for (let i = 0; i < 5; i++) await login("unknown", "Synthetic invalid password");
  assert.equal((await application.signInThrottle.findUniqueOrThrow({ where: { key: capped.key } })).escalation, 2);
  assert.ok(await login("Admin"));
  const network = await application.signInThrottle.findFirstOrThrow({ where: { failures: { gt: 5 }, blockedUntil: null } });
  await application.signInThrottle.update({ where: { key: network.key }, data: { failures: 29 } });
  assert.equal(await login("AlternateUnknown", "Synthetic invalid password"), null);
  const networkBlocked = await application.signInThrottle.findUniqueOrThrow({ where: { key: network.key } });
  assert.equal(networkBlocked.failures, 30);
  assert.equal(await login("Admin"), null);
  await application.signInThrottle.delete({ where: { key: network.key } });
  const beforeFailure = await application.authSession.count();
  await sql.query(`CREATE FUNCTION reject_synthetic_signin() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
    IF NEW.kind = 'SIGN_IN' THEN RAISE EXCEPTION 'Synthetic sign-in security persistence failure'; END IF; RETURN NEW;
  END $$; CREATE TRIGGER reject_synthetic_signin BEFORE INSERT ON "AuthSecurityEvent"
  FOR EACH ROW EXECUTE FUNCTION reject_synthetic_signin()`);
  await assert.rejects(login("Admin"));
  assert.equal(await application.authSession.count(), beforeFailure);
  await sql.query('DROP TRIGGER reject_synthetic_signin ON "AuthSecurityEvent"');
  const active = await login("Admin");
  await application.authSecurityEvent.create({ data: { kind: "SYNTHETIC_OLD", recordedAt: new Date(Date.now() - 91 * 86_400_000) } });
  await application.signInThrottle.create({ data: { key: "e".repeat(64), failures: 1, escalation: 0,
    windowUntil: new Date(Date.now() - 10_000), purgeAfter: new Date(Date.now() - 5_000) } });
  const cleanup = await cleanAuthenticationRecords(1);
  assert.equal(cleanup.events, 1);
  assert.equal(cleanup.counters, 1);
  assert.ok(await observeBrowserSession(active));
  assert.deepEqual(await attribution().then(rows => rows.map(row => row.audit)), history.map(row => row.audit));
  assert.ok((await application.authSecurityEvent.findMany()).every(event => !JSON.stringify(event).includes(password)));
  console.log("PASS normalized concurrency-safe throttling, office threshold, cooldown escalation, persistence rollback, bounded cleanup and permanent audit preservation.");
  if (archive) {
    const { verifySessionBrowser } = await import("./test-session-security-browser.mjs");
    await verifySessionBrowser({ work, target, application, password, archive: resolve(archive), executablePath });
  }
  }
} finally {
  if (application) await application.$disconnect();
  if (sql) await sql.end();
  if (started || existsSync(join(cluster, "postmaster.pid"))) tool("pg_ctl", "-D", cluster, "-m", "fast", "-w", "stop");
  const resolvedWork = realpathSync(work);
  assert.equal(dirname(resolvedWork), tempRoot);
  assert.match(basename(resolvedWork), /^isdc-session-security-[A-Za-z0-9]+$/);
  rmSync(resolvedWork, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
