import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { execFile, execFileSync, spawn, spawnSync } from "node:child_process";
import { promisify } from "node:util";
import { readFile, unlink, writeFile } from "node:fs/promises";
import process from "node:process";
import { createInterface } from "node:readline";
import bcrypt from "bcryptjs";
import ExcelJS from "exceljs";
import { Client } from "pg";
import {
  encodeReply,
} from "next/dist/compiled/react-server-dom-webpack/cjs/react-server-dom-webpack-client.node.production.js";
import "dotenv/config";
import { verifySettlementInitialization } from "./verify-settlement-initialization.mjs";
import { migrateWithHistoricalSettlementFixture } from "./settlement-read-historical-fixture.mjs";
import { prepareFinancialBrowserFixtures, snapshotFinancialBrowserFixtures, verifyFinancialMutationBrowserRows, verifyRefundBrowserRows } from "./financial-settlement-browser-fixture.mjs";
import { prepareCollections, verifyCollections } from "./verify-collections.mjs";
import { seedEmployeeCollections, verifyEmployees } from "./verify-employees.mjs";
import { verifySaleRestrictions } from "./verify-sale-restrictions.mjs";
import { verifyProductInventory } from "./verify-product-inventory.mjs";
import { verifyDeferredInventory } from "./verify-deferred-inventory.mjs";

// PostgreSQL timestamp columns are timezone-less. Keep pg and Prisma version
// comparisons deterministic on Windows as well as Ubuntu CI.
process.env.TZ ??= "UTC";

const testUrlText = process.env.TEST_DATABASE_URL;
const instanceName = process.env.TEST_DATABASE_INSTANCE_NAME ?? "";
if (!testUrlText) throw new Error("TEST_DATABASE_URL is required and has no fallback.");
if (testUrlText === process.env.DATABASE_URL) throw new Error("TEST_DATABASE_URL must not equal DATABASE_URL.");
const testUrl = new URL(testUrlText);
const ciMode = process.env.CI === "true";
const databaseName = testUrl.pathname.slice(1);
const cleanupCutover = process.argv.includes("--verified-cleanup-cutover");
if (cleanupCutover && (ciMode || testUrl.hostname !== "127.0.0.1" || !/^operational_cleanup_test_[a-f0-9]{12}$/.test(databaseName) ||
  testUrl.username !== "cleanup_test" || !testUrl.port || testUrl.search ||
  instanceName !== "customers-phase4b-test-cleanup-" + databaseName.slice(-12))) {
  throw new Error("The cutover check requires the isolated cleanup test container.");
}
const validCiDatabase = /^customers_phase4b_[a-z0-9_]*test$/i.test(databaseName);
if (
  !ciMode &&
  !/^customers-phase4b-(?:test|ci|tmp|diagnostic)[a-z0-9-]*$/i.test(instanceName)
) {
  throw new Error("A verified Phase 4B local instance name is required.");
}
if (!["localhost", "127.0.0.1", "::1"].includes(testUrl.hostname)) throw new Error("Phase 4B requires a loopback disposable PostgreSQL host.");
if (!cleanupCutover && (ciMode ? !validCiDatabase : testUrl.pathname !== "/template1")) throw new Error("Phase 4B database identity is not an approved disposable target.");

const port = Number.parseInt(process.env.PHASE4B_TEST_PORT ?? "3419", 10);
if (!Number.isInteger(port) || port < 1024 || port > 65535) {
  throw new Error("PHASE4B_TEST_PORT must be a valid non-privileged port.");
}
const origin = `http://127.0.0.1:${port}`;
const authSecret = "phase4b-auth-secret-isolated-tests-only-2026";
const importSecret = "phase4b-import-secret-isolated-tests-only-2026";
const db = new Client({
  connectionString: testUrl.toString(),
  connectionTimeoutMillis: 10_000,
  query_timeout: 15_000,
});
let server;
let shutdownPromise;
let activeStage;
let stageTimer;
let testTsconfig;
const safeServerDiagnostics = [];
let sequence = 0;
const unique = (prefix) => `${prefix}-${process.pid}-${++sequence}`;

const delay = (milliseconds) =>
  new Promise((resolve) => setTimeout(resolve, milliseconds));

async function withTimeout(promise, milliseconds, message) {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(message)), milliseconds);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function stopServer() {
  if (!server?.pid) return;

  const closed = new Promise((resolve) => {
    if (server.exitCode !== null) resolve();
    else server.once("close", resolve);
  });

  if (process.platform === "win32") {
    try {
      execFileSync(
        "taskkill.exe",
        ["/pid", String(server.pid), "/t", "/f"],
        { stdio: "ignore", timeout: 10_000, windowsHide: true },
      );
    } catch {}
    try {
      await withTimeout(closed, 5_000, "Next.js test server did not close after taskkill.");
    } catch {
      try { server.kill("SIGKILL"); } catch {}
      await withTimeout(closed, 2_000, "Next.js test server shutdown timed out.");
    }
  } else {
    try {
      process.kill(-server.pid, "SIGTERM");
    } catch {}
    await Promise.race([closed, delay(5_000)]);
    try {
      process.kill(-server.pid, "SIGKILL");
    } catch {}
    await Promise.race([closed, delay(2_000)]);
  }

  server.stdout?.destroy();
  server.stderr?.destroy();
  server.removeAllListeners();
  server = undefined;
}

function shutdownResources() {
  shutdownPromise ??= (async () => {
    try {
      await stopServer();
    } finally {
      if (testTsconfig) await unlink(testTsconfig);
      if (db._connected) {
        await withTimeout(db.end(), 5_000, "PostgreSQL test client shutdown timed out.");
      }
    }
  })();
  return shutdownPromise;
}

function clearStageTimer() {
  if (stageTimer) clearTimeout(stageTimer);
  stageTimer = undefined;
}

function startStage(name, timeoutMilliseconds = 120_000) {
  if (activeStage) console.log(`PASS Phase 4B stage: ${activeStage}`);
  clearStageTimer();
  activeStage = name;
  console.log(`START Phase 4B stage: ${name}`);
  stageTimer = setTimeout(() => {
    console.error(`TIMEOUT Phase 4B stage: ${name}`);
    if (safeServerDiagnostics.length) {
      console.error(JSON.stringify({ serverDiagnostics: safeServerDiagnostics }));
    }
    process.exitCode = 1;
    void Promise.race([shutdownResources(), delay(10_000)]).finally(() => {
      process.exit(1);
    });
  }, timeoutMilliseconds);
}

function finishStages() {
  if (activeStage) console.log(`PASS Phase 4B stage: ${activeStage}`);
  activeStage = undefined;
  clearStageTimer();
}

function migrationCommand() {
  if (process.platform === "win32") return [process.env.ComSpec, ["/d", "/s", "/c", "npm.cmd exec prisma -- migrate deploy --config prisma7.config.ts"]];
  return ["npm", ["exec", "prisma", "--", "migrate", "deploy", "--config", "prisma7.config.ts"]];
}

class CookieJar {
  values = new Map();
  absorb(response) {
    for (const value of response.headers.getSetCookie()) {
      const pair = value.split(";", 1)[0];
      const separator = pair.indexOf("=");
      if (separator > 0) this.values.set(pair.slice(0, separator), pair.slice(separator + 1));
    }
  }
  header() { return [...this.values].map(([name, value]) => `${name}=${value}`).join("; "); }
}

async function request(path, options = {}, jar) {
  const headers = new Headers(options.headers);
  if (jar?.header()) headers.set("cookie", jar.header());
  const response = await fetch(`${origin}${path}`, { ...options, headers, redirect: options.redirect ?? "manual", signal: options.signal ?? AbortSignal.timeout(15_000) });
  jar?.absorb(response);
  return response;
}

async function signIn(username, password, role = "ADMIN") {
  const jar = new CookieJar();
  const csrfResponse = await request("/api/auth/csrf", {}, jar);
  assert.equal(csrfResponse.status, 200);
  const { csrfToken } = await csrfResponse.json();
  const response = await request("/api/auth/callback/credentials", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ csrfToken, username, password, role, callbackUrl: `${origin}/dashboard` }),
  }, jar);
  return { jar, response };
}

async function session(jar) {
  const response = await request("/api/auth/session", {}, jar);
  assert.equal(response.status, 200);
  return response.json();
}

async function waitForServer() {
  for (let attempt = 0; attempt < 240; attempt += 1) {
    try {
      const response = await fetch(`${origin}/login`, {
        signal: AbortSignal.timeout(2_000),
      });
      if (response.status === 200) return;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error("Next.js test server did not become ready.");
}

async function actionManifest() {
  return JSON.parse(await readFile(".next/server/server-reference-manifest.json", "utf8")).node;
}

function actionId(manifest, filename, exportedName) {
  const entry = Object.entries(manifest).find(([, value]) => value.filename === filename && value.exportedName === exportedName);
  if (!entry) throw new Error(`Server action not found: ${exportedName}`);
  const route = Object.keys(entry[1].workers)[0];
  const pathname = route
    .replace(/^app\//, "")
    .replace(/\/page$/, "")
    .replace(/(^|\/)\([^/]+\)/g, "")
    .replace(/^\/+/, "");
  return { id: entry[0], path: `/${pathname}` };
}

async function callAction(manifest, filename, exportedName, args, jar) {
  const action = actionId(manifest, filename, exportedName);
  const body = await encodeReply(args);
  const headers = new Headers({ Accept: "text/x-component", "Next-Action": action.id });
  if (typeof body === "string") headers.set("content-type", "text/plain;charset=UTF-8");
  const response = await request(action.path, { method: "POST", headers, body }, jar);
  const text = await response.clone().text();
  const chunks = new Map();
  for (const line of text.split("\n")) {
    const match = /^([0-9a-f]+):(.*)$/.exec(line);
    if (!match) continue;
    try { chunks.set(match[1], JSON.parse(match[2])); } catch {}
  }
  const root = chunks.get("0");
  const reference = typeof root?.a === "string" ? /^\$@?([0-9a-f]+)$/.exec(root.a) : null;
  const result = reference ? chunks.get(reference[1]) : root;
  // Settlement DTO views share object identities with history. Flight serializes those as outlined model references.
  function decodeSettlementModel(value) {
    if (typeof value === "string") {
      if (value.startsWith("$$")) return value.slice(1);
      const outline = /^\$([0-9a-f]+)(?::(.+))?$/.exec(value);
      if (!outline || !chunks.has(outline[1])) return value;
      let target = chunks.get(outline[1]);
      for (const key of outline[2]?.split(":") ?? []) {
        if (target === null || typeof target !== "object" || !Object.hasOwn(target, key)) return value;
        target = target[key];
      }
      return decodeSettlementModel(target);
    }
    if (Array.isArray(value)) return value.map(decodeSettlementModel);
    if (value && typeof value === "object") {
      return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, decodeSettlementModel(item)]));
    }
    return value;
  }
  const value = exportedName === "readSaleSettlement" ? decodeSettlementModel(result) : result;
  const digests = [...text.matchAll(/(?:"digest"\s*:\s*"|digest[:=]\s*)([A-Za-z0-9_-]+)/g)].map((match) => match[1]);
  return { response, value, digests };
}

function customerForm(input = {}) {
  const form = new FormData();
  form.set("fullName", input.fullName ?? "Phase Test Customer");
  form.set("nic", input.nic ?? "200000000001");
  form.set("mobile", input.mobile ?? "0771000001");
  form.set("additionalMobile", input.additionalMobile ?? "");
  form.set("address", input.address ?? unique("address"));
  form.set("area", "Test Area");
  form.set("guarantorDetails", "");
  form.set("notes", "");
  return form;
}

let saleIdentitySequence = 100;
const registrationEmployees = ["registration-employee-a", "registration-employee-b", "registration-employee-c"];

async function verifiedSaleForm(
  manifest,
  jar,
  {
    billNumber,
    items,
    advancePayment = "0",
    monthlyInstallmentAmount = "1000",
    saleDate = "2026-01-15",
    firstInstallmentDate = "2026-02-15",
    salesEmployeeId = registrationEmployees[0],
  },
) {
  saleIdentitySequence += 1;
  billNumber ??= String(saleIdentitySequence).padStart(4, "0");
  const suffix = String(saleIdentitySequence).padStart(7, "0");
  const entered = {
    billNumber,
    fullName: `Sale Test Customer ${saleIdentitySequence}`,
    address: `Sale Test Address ${saleIdentitySequence}`,
    nic: String(300_000_000_000 + saleIdentitySequence),
    mobile: `071${suffix}`,
    additionalMobile: "",
    area: "Sales Test Area",
    guarantorDetails: "Snapshot guarantor",
  };
  const confirmation = await callAction(
    manifest,
    "src/app/(app)/sales/actions.ts",
    "confirmSaleCustomerRecord",
    [
      {
        entered,
        selectedCustomerId: null,
        details: null,
        updateCustomerProfile: false,
      },
    ],
    jar,
  );
  assert.equal(confirmation.response.status, 200);
  assert.equal(confirmation.value?.success, true, JSON.stringify(confirmation.value));
  assert.ok(confirmation.value?.token);

  const form = new FormData();
  form.set("billNumber", billNumber);
  form.set("fullName", entered.fullName);
  form.set("address", entered.address);
  form.set("nic", entered.nic);
  form.set("mobile", entered.mobile);
  form.set("additionalMobile", "");
  form.set("area", entered.area);
  form.set("guarantorDetails", entered.guarantorDetails);
  form.set("salesEmployeeId", salesEmployeeId);
  form.set("notes", "Sales integration test");
  form.set("items", JSON.stringify(items));
  form.set("advancePayment", advancePayment);
  form.set("monthlyInstallmentAmount", monthlyInstallmentAmount);
  form.set("saleDate", saleDate);
  form.set("firstInstallmentDate", firstInstallmentDate);
  form.set("verificationToken", confirmation.value.token);
  form.set("registrationRequestKey", randomUUID());
  form.set("selectedCustomerId", "");
  form.set("updateCustomerProfile", "0");

  return { billNumber, entered, form };
}

function resignImportToken(token, mutate) {
  const [body] = token.split(".");
  const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
  mutate(payload);
  const nextBody = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const signature = createHmac("sha256", importSecret).update(nextBody).digest("hex");
  return `${nextBody}.${signature}`;
}

function importInput(sessionKey, rows) {
  return {
    originalFilename: "phase4b.csv",
    sessionKey,
    headers: ["Full Name", "NIC", "Phone", "Address"],
    rows: rows.map((values, index) => ({ rowNumber: index + 2, values, formulaColumns: [], numericColumns: [] })),
    mapping: { 0: "fullName", 1: "nic", 2: "mobile", 3: "address" },
  };
}

async function main() {
  startStage("database migration and test fixtures");
  await db.connect();
  assert.equal((await db.query("SELECT current_database() AS name")).rows[0].name, ciMode || cleanupCutover ? databaseName : "template1");
  const dirty = await db.query(`SELECT 1 FROM pg_tables WHERE schemaname='public' AND tablename IN ('Customer','_prisma_migrations') LIMIT 1`);
  if (dirty.rowCount && !cleanupCutover) throw new Error("Disposable Phase 4B database is not empty.");

  const freshMigrationCheck = process.argv.includes("--verify-fresh-migrations");
  const currentMigrationSuite = process.argv.includes("--current-migrations");
  const saleMetadataReview = process.argv.includes("--sale-metadata-review");
  const registrationReview = process.argv.includes("--sale-registration-review");
  const employeeReview = process.argv.includes("--employees-review");
  const usesCurrentMigrations = freshMigrationCheck || currentMigrationSuite || saleMetadataReview || registrationReview || employeeReview || process.argv.includes("--vehicle-review") ||
    process.argv.includes("--vehicle-dev") || process.env.PHASE4B_FOCUSED === "1";
  if (cleanupCutover) {
    for (const table of ["Customer", "Sale", "Installment", "Payment", "Product", "Employee"]) {
      assert.equal((await db.query(`SELECT count(*) FROM "${table}"`)).rows[0].count, "0");
    }
  } else if (usesCurrentMigrations) {
    if (currentMigrationSuite) await migrateWithHistoricalSettlementFixture(db, testUrl.toString());
    const [program, args] = migrationCommand();
    execFileSync(program, args, {
      cwd: process.cwd(),
      env: { ...process.env, DATABASE_URL: testUrl.toString() },
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 120_000,
    });
  } else {
    await migrateWithHistoricalSettlementFixture(db, testUrl.toString());
  }
  const expectedMigrationCount = usesCurrentMigrations ? 59 : 42;
  assert.equal((await db.query(`SELECT count(*)::int AS count FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL`)).rows[0].count, expectedMigrationCount);
  if (freshMigrationCheck) {
    const { rows: [identity] } = await db.query(`
      SELECT to_regclass('public."RefundMovementAttempt"') IS NOT NULL AS attempts,
        to_regclass('public."RefundRecoveryClearance"') IS NOT NULL AS clearance,
        to_regclass('public."RefundMovementIncident"') IS NOT NULL AS incidents,
        to_regclass('public."EmployeeAssignment"') IS NOT NULL AS assignments,
        to_regclass('public."EmployeeAttendance"') IS NOT NULL AS attendance
    `);
    assert.deepEqual(identity, { attempts: true, clearance: true, incidents: true, assignments: true, attendance: true });
    console.log(`PASS fresh PostgreSQL installation of all ${expectedMigrationCount} migrations`);
    return;
  }

  const password = "Phase4B-Password-Only";
  const passwordHash = await bcrypt.hash(password, 8);
  const adminId = unique("admin");
  const staffId = unique("staff");
  const disabledId = unique("disabled");
  const disabledEmployeeId = unique("employee");
  const disabledEmployeeUserId = unique("disabled-employee-user");
  const adminName = unique("admin-user");
  const staffName = unique("staff-user");
  const disabledName = unique("disabled-user");
  const disabledEmployeeName = unique("disabled-employee-user");
  await db.query(`INSERT INTO "Employee" (id,"fullName","isActive","updatedAt") VALUES ($1,'Disabled Employee',false,NOW())`, [disabledEmployeeId]);
  if (!process.argv.includes("--collections-review") && !process.argv.includes("--restrictions-review")) {
    await db.query(`INSERT INTO "Employee" (id,"fullName","isActive","updatedAt") VALUES
      ($1,'Registration Employee A',true,NOW()),($2,'Registration Employee B',true,NOW()),($3,'Registration Employee C',true,NOW())`, registrationEmployees);
  }
  await db.query(`INSERT INTO "User" (id,username,"passwordHash",role,"isActive","employeeId","updatedAt") VALUES ($1,$2,$3,'ADMIN',true,NULL,NOW()),($4,$5,$3,'STAFF',true,NULL,NOW()),($6,$7,$3,'STAFF',false,NULL,NOW()),($8,$9,$3,'STAFF',true,$10,NOW())`, [adminId,adminName,passwordHash,staffId,staffName,disabledId,disabledName,disabledEmployeeUserId,disabledEmployeeName,disabledEmployeeId]);

  startStage("Next.js test server startup", 90_000);
  const registrationDev = registrationReview && process.argv.includes("--sale-registration-dev");
  const saleCorrectionDev = saleMetadataReview && process.argv.includes("--sale-correction-dev");
  const collectionsReview = process.argv.includes("--collections-review");
  const collectionsDev = collectionsReview && process.argv.includes("--collections-dev");
  const deferredInventory = process.argv.includes("--deferred-inventory-review");
  const tableReview = process.argv.includes("--shared-table-review");
  const inventoryReview = process.argv.includes("--inventory-review") || deferredInventory || tableReview;
  const inventorySafety = process.argv.includes("--inventory-safety");
  const returnInventorySafety = process.argv.includes("--return-inventory-safety");
  const inventoryDev = inventoryReview && process.argv.includes("--inventory-dev");
  const employeeDev = employeeReview && process.argv.includes("--employees-dev");
  const vehicleDevReview = process.argv.includes("--vehicle-dev");
  const devReview = registrationDev || collectionsDev || inventoryDev || employeeDev || vehicleDevReview || saleCorrectionDev;
  const startProgram = process.execPath;
  function startNext(mode) {
    const args = ["node_modules/next/dist/bin/next", mode, "-H", "127.0.0.1", "-p", String(port)];
    return spawn(startProgram, args, {
      cwd: process.cwd(),
      env: {
        ...process.env,
        DATABASE_URL: testUrl.toString(),
        AUTH_SECRET: authSecret,
        IMPORT_SIGNING_SECRET: importSecret,
        COMMISSION_SETTLEMENT_SECRET: process.argv.includes("--employee-commission-foundation") ? importSecret : "",
        AUTH_TRUST_HOST: "true",
        NODE_ENV: mode === "dev" ? "development" : "production",
        REFUND_CASH_COMMANDS_ENABLED: cleanupCutover || employeeReview || registrationReview || collectionsReview || inventoryReview ||
          returnInventorySafety || process.argv.includes("--employee-commission-foundation") ? "false" : "true",
        ...(mode === "dev" ? { ISDC_ISOLATED_RETURNS_REVIEW: "1" } : {}),
      },
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
      detached: process.platform !== "win32",
    });
  }
  let pgOverlapWarnings = 0;
  let cryptoPrerenderWarnings = 0;
  const pgOverlapWarning = "Calling client.query() when the client is already executing a query";
  let reactKeyWarnings = 0;
  let employeeRenderingWarnings = 0;
  function captureServerWarnings(child) {
    for (const stream of [child.stdout, child.stderr]) {
      if (!stream) continue;
      createInterface({ input: stream }).on("line", line => {
        if (employeeReview && /uncached data|blocking route|outside of.*suspense|hydration failed/i.test(line)) {
          employeeRenderingWarnings++;
          console.log("Rendering warning in the isolated Employees run:", line);
        }
        if (line.includes(pgOverlapWarning)) pgOverlapWarnings++;
        if (/unstable value.*crypto\..*while prerendering/i.test(line)) {
          const route = line.match(/Route ["'](\/[a-z/-]+)["']/i)?.[1];
          if (!route || route === "/sales/new" || (employeeReview && route.startsWith("/employees"))) cryptoPrerenderWarnings++;
          console.log(`Next.js reported unstable crypto during prerendering${route ? ` on ${route}` : ""}.`);
        }
        if (/Each child in a list should have a unique .*key.* prop/i.test(line)) {
          reactKeyWarnings++;
          console.log("React missing-key warning in the isolated Next.js server");
        }
        if (/Customer administrator approval infrastructure failed\.|\bP20\d{2}\b|SQLSTATE|digest/i.test(line)) {
          safeServerDiagnostics.push(line.replace(/postgres(?:ql)?:\/\/\S+/gi, "[redacted-connection]").slice(0, 500));
        }
      });
    }
  }
  if (devReview) {
    const configPath = `tsconfig.isolated-returns-review-${randomUUID()}.json`;
    await writeFile(configPath, await readFile("tsconfig.json"), { flag: "wx" });
    testTsconfig = configPath;
  }
  server = startNext(devReview ? "dev" : "start");
  captureServerWarnings(server);
  await waitForServer();

  startStage("authentication and anonymous authorization");
  const anonymousSelected = await request("/customers/exports/selected", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ids: ["missing"] }) });
  assert.equal(anonymousSelected.status, 401);
  assert.deepEqual(await anonymousSelected.json(), { error: "Authentication is required to export selected customers." });
  assert.equal((await request("/customers/import/template")).status, 401);
  const anonymousDirectory = await request("/customers");
  if ([302, 303, 307, 308].includes(anonymousDirectory.status)) {
    assert.match(anonymousDirectory.headers.get("location") ?? "", /\/login/);
  } else {
    assert.equal(anonymousDirectory.status, 200);
    assert.match(await anonymousDirectory.text(), /\/login|NEXT_REDIRECT/);
  }

  const adminLogin = await signIn(adminName, password);
  assert.ok([302, 303].includes(adminLogin.response.status));
  const adminSession = await session(adminLogin.jar);
  const manifest = devReview ? null : await actionManifest();
  assert.equal(adminSession.user.id, adminId);
  assert.equal(adminSession.user.role, "ADMIN");
  const staffLogin = await signIn(staffName, password, "STAFF");
  assert.ok([302, 303].includes(staffLogin.response.status));
  assert.equal((await session(staffLogin.jar)).user.role, "STAFF");
  assert.equal((await signIn(disabledName, password, "STAFF")).jar.values.has("authjs.session-token"), false);
  assert.equal((await signIn(disabledEmployeeName, password, "STAFF")).jar.values.has("authjs.session-token"), false);

  if (saleMetadataReview) {
    startStage("Sale metadata correction, audit evidence, authorization, stale state and concurrent bill uniqueness", 240_000);
    const fixtureProduct = unique("metadata-product");
    const replacementFixtureProduct = unique("metadata-replacement-product");
    await db.query(`INSERT INTO "Product" (id,name,price,"salesCommission","stockQuantity","stockInitialized","knownInventoryCost","inventoryCostKnown","isActive","createdAt","updatedAt")
      VALUES ($1,'Metadata fixture product',100,5,0,true,0,true,true,NOW(),NOW())`, [fixtureProduct]);
    await db.query(`INSERT INTO "Product" (id,name,price,"salesCommission","stockQuantity","stockInitialized","knownInventoryCost","inventoryCostKnown","isActive","createdAt","updatedAt")
      VALUES ($1,'Metadata replacement product',110,5,0,false,0,false,true,NOW(),NOW())`, [replacementFixtureProduct]);
    if (saleCorrectionDev) {
      const commandId = unique("replacement-opening-command");
      const eventKey = unique("replacement-opening-event");
      await db.query("SET session_replication_role=replica");
      try {
        await db.query(`INSERT INTO "InventoryCommand"(id,"actorId",key,digest,kind,result)
          VALUES ($1,$2,$3,repeat('a',64),'STOCK_INITIALIZATION',$4::jsonb)`,
        [commandId, adminId, randomUUID(), JSON.stringify({ fixture: "attested opening stock for browser acceptance" })]);
        await db.query(`UPDATE "Product" SET "stockQuantity"=5,"stockInitialized"=true,"knownInventoryCost"=500,
          "inventoryCostKnown"=true,"updatedAt"=NOW() WHERE id=$1`, [replacementFixtureProduct]);
        await db.query(`INSERT INTO "InventoryMovement"(id,"productId","productNameSnapshot",type,direction,quantity,
          "previousStock","resultingStock","businessDate","inventoryCommandId","costBasis","movementCost",
          "previousKnownCost","resultingKnownCost","previousCostKnown","resultingCostKnown","actorUserId",reason,"originatingEventKey")
          VALUES ($1,$2,'Metadata replacement product','OPENING_STOCK','IN',5,0,5,'2026-10-15',$3,'OPENING',500,0,500,true,true,$4,
          'Attested fixture opening stock for browser acceptance',$5)`, [unique("replacement-opening-movement"), replacementFixtureProduct,
          commandId, adminId, eventKey]);
      } finally {
        await db.query("SET session_replication_role=origin");
      }
    } else {
      const replacementVersion = (await db.query(`SELECT "updatedAt" FROM "Product" WHERE id=$1`, [replacementFixtureProduct])).rows[0].updatedAt;
      const replacementStock = await callAction(manifest, "src/app/(app)/products/actions.ts", "saveInventory", [{
        kind: "STOCK_INITIALIZATION", key: randomUUID(), productId: replacementFixtureProduct, variantId: null,
        quantity: "5", unitCost: "100.00", version: replacementVersion.toISOString(), day: "2026-10-15",
        reason: "Attested opening stock and cost for replacement browser acceptance",
      }], adminLogin.jar);
      assert.equal(replacementStock.value.success, true, replacementStock.value.error);
    }
    async function createMetadataSale(billNumber, withPayment = false, options = {}) {
      const quantity = options.quantity ?? 2;
      const unitPrice = options.unitPrice ?? 100;
      const amount = options.amount ?? quantity * unitPrice;
      const saleId = unique("metadata-sale");
      const customerId = unique("metadata-customer");
      const itemId = unique("metadata-item");
      const snapshotId = unique("metadata-snapshot");
      const installmentId = unique("metadata-installment");
      const mobile = `077${String(process.pid).slice(-3)}${String(sequence).padStart(4, "0")}`;
      const customerName = `Metadata Test Customer ${billNumber}`;
      await db.query(`INSERT INTO "Customer" (id,"fullName",nic,mobile,address,area,"guarantorDetails","createdAt","updatedAt")
        VALUES ($1,$2,$3,$4,'Current customer address','Current profile area','Current profile guarantor',NOW(),NOW())`,
        [customerId, customerName, unique("metadata-nic"), mobile]);
      await db.query("BEGIN");
      await db.query(`INSERT INTO "Sale" (id,"billNumber","customerId","salesEmployeeId","totalAmount","advancePayment",notes,status,"createdAt","updatedAt")
        VALUES ($1,$2,$3,$4,$5,0,'Original sale note','ACTIVE','2026-01-01T00:00:00Z','2026-01-01T00:00:00Z')`,
        [saleId, billNumber, customerId, registrationEmployees[0], amount]);
      await db.query(`INSERT INTO "SaleItem" (id,"saleId","productId","productName",quantity,"unitPrice","lineTotal","stockDeducted")
        VALUES ($1,$2,$3,'Metadata fixture product',$4,$5,$6,false)`, [itemId, saleId, fixtureProduct, quantity, unitPrice, amount]);
      await db.query(`INSERT INTO "EmployeeCommissionSource" (id,"employeeId","saleItemId","businessDate","productName",quantity,"unitCommission",amount)
        VALUES ($1,$2,$3,CURRENT_DATE,'Metadata fixture product',$4,5,$5)`, [`${saleId}-commission`, registrationEmployees[0], itemId, quantity, quantity * 5]);
      await db.query(`INSERT INTO "SaleCustomerSnapshot" (id,"saleId","fullName",nic,mobile,address,area,"guarantorDetails")
        VALUES ($1,$2,'Sale-time customer','META-SNAPSHOT-NIC','0771111000','Sale-time address','Original sale area','Original sale guarantor')`, [snapshotId, saleId]);
      await db.query(`INSERT INTO "Installment" (id,"saleId","installmentNumber","dueDate","scheduledAmount","createdAt","updatedAt")
        VALUES ($1,$2,1,'2026-02-01',$3,NOW(),NOW())`, [installmentId, saleId, amount]);
      await db.query("COMMIT");
      let paymentId = null;
      let allocationId = null;
      if (withPayment) {
        const batchId = unique("metadata-batch");
        paymentId = unique("metadata-payment");
        allocationId = unique("metadata-allocation");
        await db.query(`INSERT INTO "CollectionBatch" (id,"collectionDate","enteredByUserId",kind,"requestKey","requestDigest")
          VALUES ($1,'2026-01-15',$2,'INDIVIDUAL',$3,repeat('0',64))`, [batchId, adminId, randomUUID()]);
        await db.query(`INSERT INTO "Payment" (id,"saleId","collectionBatchId","collectedById",amount,"paymentDate","commissionAmount","createdAt","updatedAt")
          VALUES ($1,$2,$3,$4,5,'2026-01-15',0.50,NOW(),NOW())`, [paymentId, saleId, batchId, registrationEmployees[0]]);
        await db.query(`INSERT INTO "PaymentAllocation" (id,"paymentId","installmentId",amount) VALUES ($1,$2,$3,5)`, [allocationId, paymentId, installmentId]);
      }
      if (saleCorrectionDev) await db.query(`UPDATE "SaleCustomerSnapshot" SET area='South route',"guarantorDetails"='Updated sale-time guarantor' WHERE "saleId"=$1`, [saleId]);
      return { saleId, customerId, customerName, itemId, installmentId, paymentId, allocationId };
    }
    const primary = await createMetadataSale(saleCorrectionDev ? "7123" : "7101", true);
    const customerSummarySales = [
      { status: "ACTIVE", total: "500.00", advance: "50.00" },
      { status: "PAID", total: "400.00", advance: "100.00" },
      { status: "CANCELLED", total: "300.00", advance: "50.00" },
      { status: "WRITTEN_OFF", total: "200.00", advance: "25.00" },
    ];
    const protectedSales = {};
    for (const summarySale of customerSummarySales) {
      const protectedSaleId = unique("customer-summary-sale");
      await db.query(`INSERT INTO "Sale" (id,"billNumber","customerId","totalAmount","advancePayment",status,"createdAt","updatedAt")
        VALUES ($1,$2,$3,$4,$5,$6,NOW(),NOW())`, [protectedSaleId, unique("customer-summary-bill"),
        primary.customerId, summarySale.total, summarySale.advance, summarySale.status]);
      if (summarySale.status === "PAID") {
        await db.query(`INSERT INTO "SaleCustomerSnapshot" (id,"saleId","fullName",nic,mobile,"additionalMobile",address,area,"guarantorDetails")
          SELECT $1,$2,"fullName",nic,mobile,"additionalMobile",address,area,"guarantorDetails" FROM "Customer" WHERE id=$3`,
        [unique("paid-edit-snapshot"), protectedSaleId, primary.customerId]);
      }
      protectedSales[summarySale.status] = protectedSaleId;
    }
    const exportSaleId = unique("replacement-export-sale");
    const exportSaleBill = unique("replacement-export-bill");
    const exportReplacementProduct = unique("replacement-export-product");
    const exportBrandProduct = unique("replacement-export-brand-product");
    const exportAddedProduct = unique("replacement-export-added-product");
    const exportOldBrand = unique("replacement-export-old-brand");
    const exportNewBrand = unique("replacement-export-new-brand");
    const exportNewBrandName = unique("CSV Corrected Brand");
    const exportOldVariant = unique("replacement-export-old-variant");
    const exportNewVariant = unique("replacement-export-new-variant");
    await db.query(`INSERT INTO "Brand" (id,name,"updatedAt") VALUES ($1,$2,NOW()),($3,$4,NOW())`,
      [exportOldBrand, unique("CSV Previous Brand"), exportNewBrand, exportNewBrandName]);
    await db.query(`INSERT INTO "Product" (id,name,price,"stockQuantity","updatedAt") VALUES
      ($1,'CSV Replacement Product',110,0,NOW()),($2,'CSV Brand Replacement Product',100,0,NOW()),($3,'CSV Added Product',100,0,NOW())`,
    [exportReplacementProduct, exportBrandProduct, exportAddedProduct]);
    await db.query(`INSERT INTO "ProductBrand" (id,"productId","brandId",price,"stockQuantity","updatedAt") VALUES
      ($1,$3,$2,50,0,NOW()),($4,$3,$5,100,0,NOW())`,
    [exportOldVariant, exportOldBrand, exportBrandProduct, exportNewVariant, exportNewBrand]);
    await db.query(`INSERT INTO "Sale" (id,"billNumber","customerId","saleDate","totalAmount","advancePayment",status,"createdAt","updatedAt")
      VALUES ($1,$2,$3,'2026-10-15',420,50,'ACTIVE',NOW(),NOW())`, [exportSaleId, exportSaleBill, primary.customerId]);
    await db.query("SET session_replication_role=replica");
    try {
      await db.query(`INSERT INTO "SaleItem" (id,"saleId","productId","productBrandId","productName",quantity,"unitPrice","lineTotal",effective)
        VALUES ($1,$2,$3,NULL,'Original Product',1,50,50,false),($4,$2,$5,$6,'CSV Brand Replacement Product',2,50,100,false),
          ($7,$2,$3,NULL,'Removed Product',3,100,300,false),($8,$2,$9,NULL,'CSV Replacement Product',2,110,220,true),
          ($10,$2,$5,$11,'CSV Brand Replacement Product',1,100,100,true),($12,$2,$13,NULL,'CSV Added Product',1,100,100,true)`,
      [unique("replacement-export-inactive-original"), exportSaleId, fixtureProduct, unique("replacement-export-inactive-brand"),
        exportBrandProduct, exportOldVariant, unique("replacement-export-inactive-removed"), unique("replacement-export-effective-replacement"),
        exportReplacementProduct, unique("replacement-export-effective-brand"), exportNewVariant, unique("replacement-export-effective-added"),
        exportAddedProduct]);
      await db.query(`INSERT INTO "Installment" (id,"saleId","installmentNumber","dueDate","scheduledAmount","createdAt","updatedAt")
        VALUES ($1,$2,1,'2027-01-15',370,NOW(),NOW())`, [unique("replacement-export-installment"), exportSaleId]);
    } finally {
      await db.query("SET session_replication_role=origin");
    }
    let mobileSale;
    let mobileBill;
    let mobileProductId;
    if (saleCorrectionDev) {
      mobileSale = await createMetadataSale("7125", false, { quantity: 1, unitPrice: 1000 });
      mobileBill = "7125";
    } else {
      mobileProductId = unique("metadata-mobile-product");
      await db.query(`INSERT INTO "Product" (id,name,price,"salesCommission","stockQuantity","stockInitialized","knownInventoryCost","inventoryCostKnown","isActive","createdAt","updatedAt")
        VALUES ($1,'Mobile correction fixture product',1000,5,0,false,0,false,true,NOW(),NOW())`, [mobileProductId]);
      const { rows: [mobileProductVersion] } = await db.query(`SELECT "updatedAt" FROM "Product" WHERE id=$1`, [mobileProductId]);
      const mobileStock = await callAction(manifest, "src/app/(app)/products/actions.ts", "saveInventory", [{
        kind: "STOCK_INITIALIZATION", key: randomUUID(), productId: mobileProductId, variantId: null, quantity: "2", unitCost: "100.00",
        version: mobileProductVersion.updatedAt.toISOString(), day: "2026-10-15", reason: "Attested opening stock and cost for mobile correction acceptance",
      }], adminLogin.jar);
      assert.equal(mobileStock.value.success, true, mobileStock.value.error);
      const mobileSaleForm = await verifiedSaleForm(manifest, staffLogin.jar, {
        saleDate: "2026-10-15", firstInstallmentDate: "2027-01-15", monthlyInstallmentAmount: "1000.00",
        salesEmployeeId: registrationEmployees[0], items: [{ productId: mobileProductId, productBrandId: null, quantity: 1, unitPrice: "1000.00" }],
      });
      const mobileSaleRegistration = await callAction(manifest, "src/app/(app)/sales/actions.ts", "createSaleRegistration",
        [{}, mobileSaleForm.form], staffLogin.jar);
      assert.ok(mobileSaleRegistration.response.headers.get("x-action-redirect"), mobileSaleRegistration.value?.error);
      const { rows: [registeredMobileSale] } = await db.query(`SELECT id FROM "Sale" WHERE "billNumber"=$1`, [mobileSaleForm.billNumber]);
      assert.ok(registeredMobileSale);
      mobileSale = registeredMobileSale;
      mobileBill = mobileSaleForm.billNumber;
    }
    if (!saleCorrectionDev) {
      const denialDraft = { saleId: primary.saleId, requestKey: randomUUID(), reason: "STAFF authorization denial test",
        expectedUpdatedAt: (await db.query(`SELECT "updatedAt" FROM "Sale" WHERE id=$1`, [primary.saleId])).rows[0].updatedAt.toISOString(),
        salesEmployeeId: registrationEmployees[1], inventoryRecordingErrorConfirmed: false,
        lines: [{ saleItemId: primary.itemId, productId: fixtureProduct, productBrandId: null, quantity: 2, unitPrice: "100.00" }],
        monthlyAmount: "100.00", firstDueDate: "2026-02-01" };
      const reviewDenied = await callAction(manifest, "src/app/(app)/sales/management-actions.ts", "reviewSaleFinancialCorrection", [denialDraft], staffLogin.jar);
      const applyDenied = await callAction(manifest, "src/app/(app)/sales/management-actions.ts", "applySaleFinancialCorrection", [denialDraft, "0".repeat(64), "1".repeat(64)], staffLogin.jar);
      assert.deepEqual(reviewDenied.value, { success: false, error: "Active administrator access is required." });
      assert.deepEqual(applyDenied.value, { success: false, error: "Active administrator access is required." });
      assert.equal((await db.query(`SELECT count(*)::int AS n FROM "SaleCorrection" WHERE "saleId"=$1`, [primary.saleId])).rows[0].n, 0);
      process.stdout.write("PASS direct STAFF financial correction review/apply requests denied; no correction persisted\n");
    }
    if (!saleCorrectionDev) {
    await createMetadataSale("7102");
    const concurrentA = await createMetadataSale("7103");
    const concurrentB = await createMetadataSale("7104");
    const readVersion = async saleId => (await db.query(`SELECT "updatedAt" FROM "Sale" WHERE id=$1`, [saleId])).rows[0].updatedAt.toISOString();
    const updateMetadata = async (saleId, data, jar = adminLogin.jar) => callAction(manifest,
      "src/app/(app)/sales/management-actions.ts", "updateSaleMetadata", [{
        id: saleId, originalUpdatedAt: await readVersion(saleId), notes: "Original sale note",
        salesEmployeeId: registrationEmployees[0], ...data,
      }], jar);
    const initialVersion = await readVersion(primary.saleId);
    const corrected = await callAction(manifest, "src/app/(app)/sales/management-actions.ts", "updateSaleMetadata", [{
      id: primary.saleId, originalUpdatedAt: initialVersion, notes: "Updated sale note", salesEmployeeId: registrationEmployees[0],
      billNumber: "7123", collectionArea: "  South   route  ", guarantorDetails: "  Updated sale-time guarantor  ",
      correctionReason: "Corrected from the signed sale document",
    }], adminLogin.jar);
    assert.deepEqual(corrected.value, { success: true, changed: true });
    const persisted = await db.query(`SELECT s.id,s."billNumber",s."customerId",s.notes,cs.area,cs."guarantorDetails",
      c.area AS "profileArea",c."guarantorDetails" AS "profileGuarantor",
      (SELECT count(*)::int FROM "Payment" p WHERE p."saleId"=s.id) AS "paymentCount",
      (SELECT count(*)::int FROM "PaymentAllocation" a JOIN "Payment" p ON p.id=a."paymentId" WHERE p."saleId"=s.id) AS "allocationCount",
      (SELECT count(*)::int FROM "SaleItem" i WHERE i."saleId"=s.id) AS "itemCount",
      (SELECT count(*)::int FROM "Installment" i WHERE i."saleId"=s.id) AS "installmentCount"
      FROM "Sale" s JOIN "SaleCustomerSnapshot" cs ON cs."saleId"=s.id JOIN "Customer" c ON c.id=s."customerId" WHERE s.id=$1`, [primary.saleId]);
    assert.deepEqual(persisted.rows[0], { id: primary.saleId, billNumber: "7123", customerId: primary.customerId,
      notes: "Updated sale note", area: "South route", guarantorDetails: "Updated sale-time guarantor",
      profileArea: "Current profile area", profileGuarantor: "Current profile guarantor",
      paymentCount: 1, allocationCount: 1, itemCount: 1, installmentCount: 1 });
    assert.equal((await db.query(`SELECT count(*)::int AS n FROM "CollectionArea" WHERE "normalizedName"='south route'`)).rows[0].n, 1);
    const beforeAfter = (await db.query(`SELECT reason,"beforeData","afterData" FROM "AuditLog" WHERE action='SALE_UPDATED' AND "entityId"=$1 ORDER BY "createdAt" DESC LIMIT 1`, [primary.saleId])).rows[0];
    assert.equal(beforeAfter.reason, "Corrected from the signed sale document");
    assert.equal(beforeAfter.beforeData.billNumber, "7101");
    assert.equal(beforeAfter.afterData.billNumber, "7123");
    assert.equal(beforeAfter.beforeData.collectionArea, "Original sale area");
    assert.equal(beforeAfter.afterData.collectionArea, "South route");

    const missingReason = await updateMetadata(primary.saleId, { billNumber: "7124", collectionArea: "South route", guarantorDetails: "Updated sale-time guarantor" });
    assert.equal(missingReason.value.success, false);
    assert.match(missingReason.value.error, /reason/i);
    const duplicateBill = await updateMetadata(primary.saleId, { billNumber: "7102", collectionArea: "South route", guarantorDetails: "Updated sale-time guarantor", correctionReason: "Duplicate test correction" });
    assert.equal(duplicateBill.value.success, false);
    assert.match(duplicateBill.value.error, /already registered/i);
    const unauthorizedStaff = await updateMetadata(primary.saleId, { billNumber: "7124", collectionArea: "South route", guarantorDetails: "Updated sale-time guarantor", correctionReason: "STAFF must not change this" }, staffLogin.jar);
    assert.equal(unauthorizedStaff.value.success, false);
    assert.match(unauthorizedStaff.value.error, /administrator authorization/i);
    const stale = await callAction(manifest, "src/app/(app)/sales/management-actions.ts", "updateSaleMetadata", [{
      id: primary.saleId, originalUpdatedAt: initialVersion, notes: "Stale note", salesEmployeeId: registrationEmployees[0],
      billNumber: "7124", collectionArea: "South route", guarantorDetails: "Updated sale-time guarantor", correctionReason: "Stale bill correction",
    }], adminLogin.jar);
    assert.equal(stale.value.success, false);
    assert.match(stale.value.error, /modified by another user/i);
    const concurrentResults = await Promise.all([
      updateMetadata(concurrentA.saleId, { billNumber: "7299", collectionArea: "Original sale area", guarantorDetails: "Original sale guarantor", correctionReason: "Concurrent bill test A" }),
      updateMetadata(concurrentB.saleId, { billNumber: "7299", collectionArea: "Original sale area", guarantorDetails: "Original sale guarantor", correctionReason: "Concurrent bill test B" }),
    ]);
    assert.equal(concurrentResults.filter(result => result.value.success).length, 1);
    assert.equal(concurrentResults.filter(result => !result.value.success && /already registered/i.test(result.value.error ?? "")).length, 1);
    assert.equal((await db.query(`SELECT count(*)::int AS n FROM "Sale" WHERE "billNumber"='7299'`)).rows[0].n, 1);
    assert.equal((await db.query(`SELECT id,"customerId" FROM "Sale" WHERE id=$1`, [primary.saleId])).rows[0].customerId, primary.customerId);
    process.stdout.write("PASS audited Sale bill/area/guarantor metadata, snapshot isolation, payment/allocation preservation, duplicate/stale/authorization and concurrent uniqueness checks\n");
    }

    const { rows: [dashboardBase] } = await db.query(`SELECT COALESCE(sum(s."totalAmount"-s."advancePayment"-COALESCE(p.total,0)),0)::text AS outstanding
      FROM "Sale" s LEFT JOIN (SELECT "saleId",sum(amount) AS total FROM "Payment" WHERE status='POSTED' GROUP BY "saleId") p ON p."saleId"=s.id
      WHERE s.status='ACTIVE'`);
    const dashboardCurrency = value => `LKR ${new Intl.NumberFormat("en-LK", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value)}`;
    const browserFixture = { saleId: primary.saleId, mobileSaleId: mobileSale.saleId ?? mobileSale.id, mobileBill,
      customerFinancialSummary: { customerId: primary.customerId, customerName: primary.customerName,
        totalSales: "1850.00", activeSales: "1250.00", totalReceived: "280.00", outstanding: "1145.00",
        exportBill: exportSaleBill, exportedBrand: exportNewBrandName },
      currentBill: "7124", correctedSalesperson: "Registration Employee B", mobileSalesperson: "Registration Employee A",
      replacementProduct: "Metadata replacement product",
      protectedSales,
      evidenceEnvironment: saleCorrectionDev ? "development" : "production",
      dashboardOutstanding: {
        desktop: dashboardCurrency(Number(dashboardBase.outstanding) + 130),
        // Playwright reuses the same disposable database for both projects, so mobile follows the desktop correction.
        mobile: dashboardCurrency(Number(dashboardBase.outstanding) + 230),
      }, mobileProductId };
    execFileSync(process.execPath, ["node_modules/@playwright/test/cli.js", "test", "sale-metadata.spec.ts", "--output", `test-results/sale-correction-acceptance/${saleCorrectionDev ? "development" : "production"}`], {
      env: { ...process.env, RETURNS_E2E_ORIGIN: origin, RETURNS_E2E_ADMIN: adminName, RETURNS_E2E_STAFF: staffName,
        RETURNS_E2E_PASSWORD: password, SALE_METADATA_E2E: JSON.stringify(browserFixture),
        PLAYWRIGHT_HTML_OUTPUT_DIR: `playwright-report/sale-correction-acceptance/${saleCorrectionDev ? "development" : "production"}` },
      stdio: "inherit", timeout: 175_000,
    });
    const customerSummaryPersisted = (await db.query(`WITH posted AS (
        SELECT "saleId",sum(amount) AS amount FROM "Payment" WHERE status='POSTED' GROUP BY "saleId"
      ) SELECT count(*)::int AS "totalSalesCount",
        coalesce(sum(s."totalAmount") FILTER (WHERE s.status<>'CANCELLED'),0)::text AS "totalSales",
        count(*) FILTER (WHERE s.status='ACTIVE')::int AS "activeSalesCount",
        coalesce(sum(s."totalAmount") FILTER (WHERE s.status='ACTIVE'),0)::text AS "activeSales",
        coalesce(sum(s."advancePayment"+coalesce(p.amount,0)),0)::text AS "totalReceived",
        coalesce(sum(s."totalAmount"-s."advancePayment"-coalesce(p.amount,0)) FILTER (WHERE s.status='ACTIVE'),0)::text AS outstanding
      FROM "Sale" s LEFT JOIN posted p ON p."saleId"=s.id WHERE s."customerId"=$1`, [primary.customerId])).rows[0];
    assert.deepEqual(customerSummaryPersisted, { totalSalesCount: 6, totalSales: "1850.00", activeSalesCount: 3,
      activeSales: "1250.00", totalReceived: "280.00", outstanding: "1145.00" });
    const browserAfter = (await db.query(`SELECT s."billNumber",cs.area,cs."guarantorDetails" FROM "Sale" s JOIN "SaleCustomerSnapshot" cs ON cs."saleId"=s.id WHERE s.id=$1`, [primary.saleId])).rows[0];
    assert.deepEqual(browserAfter, { billNumber: "7124", area: "Browser route", guarantorDetails: "Updated sale-time guarantor" });
    const browserCorrection = (await db.query(`SELECT s."salesEmployeeId",s."totalAmount"::text AS total,s.status,
      (SELECT sum("scheduledAmount")::text FROM "Installment" WHERE "saleId"=s.id AND "scheduleCurrent") AS schedule_total,
      (SELECT min("dueDate")::date::text FROM "Installment" WHERE "saleId"=s.id AND "scheduleCurrent") AS first_due,
      (SELECT count(*)::int FROM "EmployeeCommissionSource" WHERE "saleItemId"=$2) AS sources,
      (SELECT amount::text FROM "EmployeeCommissionSource" WHERE "saleItemId"=$2 AND "employeeId"=$3) AS corrected_entitlement,
      (SELECT count(*)::int FROM "SaleCorrection" WHERE "saleId"=s.id) AS corrections FROM "Sale" s WHERE s.id=$1`,
    [primary.saleId, primary.itemId, registrationEmployees[1]])).rows[0];
    assert.deepEqual(browserCorrection, { salesEmployeeId: registrationEmployees[1], total: "330.00", status: "ACTIVE",
      schedule_total: "325.00", first_due: "2027-01-15", sources: 2, corrected_entitlement: "10.00", corrections: 2 });
    const replacementPersisted = (await db.query(`SELECT i."productId",i."productName",i.quantity,i."unitPrice"::text AS "unitPrice",
      i."lineTotal"::text AS "lineTotal",i.effective,i."stockDeducted",p."stockQuantity",
      (SELECT count(*)::int FROM "InventoryMovement" m WHERE m."saleId"=i."saleId" AND m."saleItemId"=i.id
        AND m."correctionId" IS NOT NULL AND m.type='SALE_CORRECTION' AND m.direction='OUT') AS correction_issues,
      (SELECT count(*)::int FROM "SaleItem" old WHERE old."saleId"=i."saleId" AND NOT old.effective) AS inactive_lines
      FROM "SaleItem" i JOIN "Product" p ON p.id=i."productId"
      WHERE i."saleId"=$1 AND i.effective`, [primary.saleId])).rows;
    assert.deepEqual(replacementPersisted, [{ productId: replacementFixtureProduct, productName: "Metadata replacement product",
      quantity: 3, unitPrice: "110.00", lineTotal: "330.00", effective: true, stockDeducted: true,
      stockQuantity: 2, correction_issues: 1, inactive_lines: 1 }]);
    const mobileSaleCorrection = (await db.query(`SELECT s."totalAmount"::text AS total,s.status,s."salesEmployeeId",
      (SELECT sum("scheduledAmount")::text FROM "Installment" WHERE "saleId"=s.id AND "scheduleCurrent") AS schedule_total,
      (SELECT min("dueDate")::date::text FROM "Installment" WHERE "saleId"=s.id AND "scheduleCurrent") AS first_due,
      (SELECT count(*)::int FROM "SaleCorrection" WHERE "saleId"=s.id) AS corrections,
      (SELECT count(*)::int FROM "InventoryMovement" WHERE "saleId"=s.id) AS movements,
      (SELECT count(*)::int FROM "EmployeeCommissionSource" WHERE "saleItemId" IN (SELECT id FROM "SaleItem" WHERE "saleId"=s.id)) AS sources,
      (SELECT sum(amount)::text FROM "EmployeeCommissionSource" WHERE "saleItemId" IN (SELECT id FROM "SaleItem" WHERE "saleId"=s.id)) AS entitlement
      FROM "Sale" s WHERE s.id=$1`, [mobileSale.saleId ?? mobileSale.id])).rows[0];
    assert.deepEqual(mobileSaleCorrection, { total: "1100.00", status: "ACTIVE", salesEmployeeId: registrationEmployees[0],
      schedule_total: "1100.00", first_due: "2027-01-15", corrections: 1,
      movements: saleCorrectionDev ? 0 : 1, sources: 1, entitlement: "5.00" });
    process.stdout.write("PASS mobile browser correction posted price and schedule changes with persisted total and unchanged inventory history\n");
    if (!saleCorrectionDev) {
      const staffSaleDetails = await callAction(manifest, "src/app/(app)/sales/actions.ts", "getRecentSaleDetails", [primary.saleId], staffLogin.jar);
      assert.equal(staffSaleDetails.value.success, true);
      assert.equal(staffSaleDetails.value.sale.corrections.length, 0);
      assert.equal(staffSaleDetails.value.sale.items.some(item => Object.hasOwn(item, "recordedCost") || Object.hasOwn(item, "originalGrossProfit")), false);
      process.stdout.write("PASS direct STAFF sale-details request omits correction history and restricted cost evidence\n");
    }
    process.stdout.write("PASS authenticated browser Financial Sale Correction changed salesperson with persisted source history and entitlement\n");
    assert.equal(pgOverlapWarnings, 0);
    assert.equal(reactKeyWarnings, 0);
    finishStages();
    return;
  }

  if (vehicleDevReview) {
    const vehicleId = unique("vehicle-dev-ui");
    const registration = `DEV-${unique("plate")}`;
    await db.query('INSERT INTO "Vehicle" (id,name,"registrationNumber","registrationNormalized","vehicleType","isActive",version,"createdAt","updatedAt") VALUES ($1,$2,$3,$4,\'Van\',true,0,NOW(),NOW())', [vehicleId, "Vehicle Development Review", registration, registration.replace(/\s/g, "").toUpperCase()]);
    const secondVehicleId = unique("vehicle-dev-selection");
    const secondRegistration = `DEV-${unique("plate")}`;
    await db.query('INSERT INTO "Vehicle" (id,name,"registrationNumber","registrationNormalized","vehicleType","isActive",version,"createdAt","updatedAt") VALUES ($1,$2,$3,$4,\'Car\',true,0,NOW(),NOW())', [secondVehicleId, "Vehicle Development Selection", secondRegistration, secondRegistration.replace(/\s/g, "").toUpperCase()]);
    const browserEnv = {
      ...process.env,
      RETURNS_E2E_ORIGIN: origin,
      VEHICLE_EVIDENCE_DIR: ".accepted-evidence-backup/vehicle-final-ui-consistency/development-build-verified",
      PLAYWRIGHT_HTML_OUTPUT_DIR: "playwright-report/vehicle-final-ui-consistency/development-build-verified",
      RETURNS_E2E_VEHICLE_ADMIN: adminName,
      RETURNS_E2E_VEHICLE_STAFF: staffName,
      RETURNS_E2E_VEHICLE_PASSWORD: password,
      RETURNS_E2E_VEHICLE_DEV_ID: vehicleId,
      TEST_DATABASE_URL: testUrl.toString(),
    };
    const browser = spawnSync(process.execPath, ["node_modules/@playwright/test/cli.js", "test", "tests/e2e/vehicle-management-dev.spec.ts", "--output", ".vehicle-final-ui-consistency-test-output/development-build-verified"], {
      cwd: process.cwd(), env: browserEnv, stdio: "inherit", timeout: 240_000, windowsHide: true,
    });
    if (browser.error) throw browser.error;
    assert.equal(browser.status, 0, "Vehicle Turbopack development browser workflows failed.");
    console.log("PASS isolated Turbopack Vehicle browser workflows against disposable PostgreSQL");
    finishStages();
    return;
  }

  if (process.argv.includes("--vehicle-review")) {
    startStage("Vehicle authenticated database integration and concurrency acceptance");
    assert.ok(manifest, "Vehicle action acceptance requires the production server action manifest.");
    const vehicleAction = async (name, form, jar = adminLogin.jar) =>
      (await callAction(manifest, "src/app/(app)/vehicles/actions.ts", name, [form], jar)).value;
    const vehicleForm = (values) => {
      const form = new FormData();
      for (const [key, value] of Object.entries(values)) form.set(key, String(value));
      return form;
    };
    const registration = (name, registrationNumber, extras = {}) => vehicleForm({
      name, registrationNumber, vehicleType: "", notes: "", lastMaintenanceDate: "", nextMaintenanceDate: "", ...extras,
    });
    const created = await vehicleAction("registerVehicle", registration("Vehicle Acceptance A", `VHA-${unique("plate")}`));
    assert.equal(created.success, true, JSON.stringify(created));
    const vehicleId = created.id;
    const initial = (await db.query('SELECT id,name,"registrationNumber","registrationNormalized","lastMaintenanceDate","nextMaintenanceDate",version FROM "Vehicle" WHERE id=$1', [vehicleId])).rows[0];
    assert.equal(initial.id, vehicleId);
    assert.equal(initial.lastMaintenanceDate, null);
    assert.equal(initial.nextMaintenanceDate, null);
    const registrationCollision = await vehicleAction("registerVehicle", registration("Collision", initial.registrationNumber.toLowerCase().replace(/-/g, " - ")), staffLogin.jar);
    assert.equal(registrationCollision.success, false);
    assert.match(registrationCollision.error, /registration number is already in use/i);
    assert.equal((await db.query('SELECT count(*)::int AS n FROM "Vehicle" WHERE "registrationNormalized"=$1', [initial.registrationNormalized])).rows[0].n, 1);
    const racingRegistration = `VHR-${unique("race")}`;
    const registrationRace = await Promise.all([
      vehicleAction("registerVehicle", registration("Concurrent Vehicle A", racingRegistration)),
      vehicleAction("registerVehicle", registration("Concurrent Vehicle B", racingRegistration), staffLogin.jar),
    ]);
    assert.equal(registrationRace.filter(result => result.success).length, 1, JSON.stringify(registrationRace.map(({ success, error }) => ({ success, error }))));
    assert.equal((await db.query('SELECT count(*)::int AS n FROM "Vehicle" WHERE "registrationNormalized"=$1', [racingRegistration.toUpperCase().replace(/\s/g, "")])).rows[0].n, 1);

    const opening = await vehicleAction("registerVehicle", registration("Vehicle Acceptance Opening", `VHB-${unique("plate")}`, {
      lastMaintenanceDate: "2026-10-15", nextMaintenanceDate: "2027-01-15",
    }), staffLogin.jar);
    assert.equal(opening.success, true, JSON.stringify(opening));
    const openingRow = (await db.query('SELECT "lastMaintenanceDate","nextMaintenanceDate" FROM "Vehicle" WHERE id=$1', [opening.id])).rows[0];
    assert.equal(openingRow.lastMaintenanceDate.toISOString().slice(0, 10), "2026-10-15");
    assert.equal(openingRow.nextMaintenanceDate.toISOString().slice(0, 10), "2027-01-15");
    assert.equal((await db.query('SELECT count(*)::int AS n FROM "VehicleMaintenance" WHERE "vehicleId"=$1', [opening.id])).rows[0].n, 0);

    const edited = await vehicleAction("updateVehicle", vehicleForm({ id: vehicleId, name: "Vehicle Acceptance A Edited", registrationNumber: initial.registrationNumber, vehicleType: "Van", notes: "identity test", version: initial.version }));
    assert.equal(edited.success, true, JSON.stringify(edited));
    assert.equal((await db.query('SELECT id,name,"registrationNumber",version FROM "Vehicle" WHERE id=$1', [vehicleId])).rows[0].id, vehicleId);
    const afterEdit = (await db.query('SELECT version FROM "Vehicle" WHERE id=$1', [vehicleId])).rows[0].version;

    const driverEmployeeId = registrationEmployees[0];
    await db.query('INSERT INTO "EmployeeEmploymentPeriod" (id,"employeeId","startsOn") VALUES ($1,$2,\'2020-01-01\') ON CONFLICT ("employeeId","startsOn") DO NOTHING', [unique("employment"), driverEmployeeId]);
    await db.query(`INSERT INTO "EmployeeCommissionSettings" (id,"collectionRate","driverDailyAmount","automaticSettlement",version,"updatedAt")
      VALUES (1,10.00,2050.00,false,0,NOW()) ON CONFLICT (id) DO UPDATE SET "driverDailyAmount"=EXCLUDED."driverDailyAmount"`);

    const maintenanceKey = randomUUID();
    const maintenance = vehicleForm({ vehicleId: opening.id, maintenanceDate: "2026-11-15", description: "Three month service", cost: "18500.00", scheduleMode: "interval", intervalMonths: "3", manualNextDate: "", requestKey: maintenanceKey });
    const maintenanceResult = await vehicleAction("recordMaintenance", maintenance);
    assert.equal(maintenanceResult.success, true, JSON.stringify(maintenanceResult));
    assert.equal((await vehicleAction("recordMaintenance", maintenance)).replayed, true);
    const changedReplay = vehicleForm({ vehicleId: opening.id, maintenanceDate: "2026-11-15", description: "Three month service", cost: "18501.00", scheduleMode: "interval", intervalMonths: "3", manualNextDate: "", requestKey: maintenanceKey });
    assert.equal((await vehicleAction("recordMaintenance", changedReplay)).success, false);
    const maintenanceRows = await db.query('SELECT id,cost::text,"scheduledNextDate"::text FROM "VehicleMaintenance" WHERE "vehicleId"=$1', [opening.id]);
    assert.equal(maintenanceRows.rows.length, 1);
    assert.deepEqual(maintenanceRows.rows[0], { id: maintenanceRows.rows[0].id, cost: "18500.00", scheduledNextDate: "2027-02-15" });
    assert.equal((await db.query('SELECT "nextMaintenanceDate"::text FROM "Vehicle" WHERE id=$1', [opening.id])).rows[0].nextMaintenanceDate, "2027-02-15");

    const unknownKey = randomUUID();
    assert.equal((await vehicleAction("recordMaintenance", vehicleForm({ vehicleId: opening.id, maintenanceDate: "2026-11-20", description: "Unknown invoice", cost: "", scheduleMode: "none", intervalMonths: "", manualNextDate: "", requestKey: unknownKey }))).success, true);
    const zeroKey = randomUUID();
    assert.equal((await vehicleAction("recordMaintenance", vehicleForm({ vehicleId: opening.id, maintenanceDate: "2026-11-21", description: "Known zero", cost: "0.00", scheduleMode: "manual", intervalMonths: "", manualNextDate: "2027-04-30", requestKey: zeroKey }))).success, true);
    for (const [key, cost, date] of [[randomUUID(), "-1.00", "2026-11-22"], [randomUUID(), "20.00", "2027-01-01"]]) {
      const rejected = await vehicleAction("recordMaintenance", vehicleForm({ vehicleId: opening.id, maintenanceDate: date, description: "Rejected", cost, scheduleMode: "none", intervalMonths: "", manualNextDate: "", requestKey: key }));
      assert.equal(rejected.success, false);
    }
    const olderKey = randomUUID();
    assert.equal((await vehicleAction("recordMaintenance", vehicleForm({ vehicleId: opening.id, maintenanceDate: "2026-10-31", description: "Older correction", cost: "", scheduleMode: "none", intervalMonths: "", manualNextDate: "", requestKey: olderKey }))).success, true);
    assert.equal((await db.query(`SELECT to_char("lastMaintenanceDate",'YYYY-MM-DD') AS "lastMaintenanceDate", "nextMaintenanceDate"::text FROM "Vehicle" WHERE id=$1`, [opening.id])).rows[0].lastMaintenanceDate, "2026-11-21");
    const scheduleCountBefore = (await db.query('SELECT count(*)::int AS n FROM "VehicleMaintenanceSchedule" WHERE "vehicleId"=$1', [opening.id])).rows[0].n;
    const currentVersion = (await db.query('SELECT version FROM "Vehicle" WHERE id=$1', [opening.id])).rows[0].version;
    assert.equal((await vehicleAction("rescheduleMaintenance", vehicleForm({ vehicleId: opening.id, nextDate: "2027-05-31", reason: "Reviewed manual schedule", version: currentVersion }))).success, true);
    const staleSchedule = await vehicleAction("rescheduleMaintenance", vehicleForm({ vehicleId: opening.id, nextDate: "2027-06-30", reason: "Stale schedule attempt", version: currentVersion }));
    assert.equal(staleSchedule.success, false);
    assert.equal((await db.query('SELECT count(*)::int AS n FROM "VehicleMaintenanceSchedule" WHERE "vehicleId"=$1', [opening.id])).rows[0].n, scheduleCountBefore + 1);
    const racedVersion = (await db.query('SELECT version FROM "Vehicle" WHERE id=$1', [opening.id])).rows[0].version;
    const raceScheduleCount = (await db.query('SELECT count(*)::int AS n FROM "VehicleMaintenanceSchedule" WHERE "vehicleId"=$1', [opening.id])).rows[0].n;
    const scheduleRace = await Promise.all([
      vehicleAction("rescheduleMaintenance", vehicleForm({ vehicleId: opening.id, nextDate: "2027-06-30", reason: "Concurrent schedule A", version: racedVersion })),
      vehicleAction("rescheduleMaintenance", vehicleForm({ vehicleId: opening.id, nextDate: "2027-07-31", reason: "Concurrent schedule B", version: racedVersion }), staffLogin.jar),
    ]);
    assert.equal(scheduleRace.filter(result => result.success).length, 1);
    assert.equal((await db.query('SELECT count(*)::int AS n FROM "VehicleMaintenanceSchedule" WHERE "vehicleId"=$1', [opening.id])).rows[0].n, raceScheduleCount + 1);
    assert.equal((await db.query('SELECT count(*)::int AS n FROM "VehicleMaintenance" WHERE "vehicleId"=$1', [opening.id])).rows[0].n, 4);

    const openingStateBeforeInjectedFailure = (await db.query(`SELECT "lastMaintenanceDate"::text,"nextMaintenanceDate"::text,version FROM "Vehicle" WHERE id=$1`, [opening.id])).rows[0];
    const openingMaintenanceBeforeInjectedFailure = (await db.query('SELECT count(*)::int AS n FROM "VehicleMaintenance" WHERE "vehicleId"=$1', [opening.id])).rows[0].n;
    await db.query(`CREATE FUNCTION vehicle_acceptance_reject_schedule() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'Vehicle acceptance injected schedule failure'; END $$;
      CREATE TRIGGER vehicle_acceptance_reject_schedule BEFORE INSERT ON "VehicleMaintenanceSchedule"
      FOR EACH ROW EXECUTE FUNCTION vehicle_acceptance_reject_schedule()`);
    const failedMaintenanceKey = randomUUID();
    try {
      const failedMaintenance = await vehicleAction("recordMaintenance", vehicleForm({ vehicleId: opening.id, maintenanceDate: "2026-11-23", description: "Injected rollback service",
        cost: "900.00", scheduleMode: "interval", intervalMonths: "3", manualNextDate: "", requestKey: failedMaintenanceKey }));
      assert.equal(failedMaintenance.success, false);
      assert.equal((await db.query('SELECT count(*)::int AS n FROM "VehicleMaintenance" WHERE "vehicleId"=$1', [opening.id])).rows[0].n, openingMaintenanceBeforeInjectedFailure);
      assert.deepEqual((await db.query(`SELECT "lastMaintenanceDate"::text,"nextMaintenanceDate"::text,version FROM "Vehicle" WHERE id=$1`, [opening.id])).rows[0], openingStateBeforeInjectedFailure);
    } finally {
      await db.query('DROP TRIGGER vehicle_acceptance_reject_schedule ON "VehicleMaintenanceSchedule"; DROP FUNCTION vehicle_acceptance_reject_schedule()');
    }
    assert.equal((await db.query('SELECT count(*)::int AS n FROM "VehicleMaintenance" WHERE "vehicleId"=$1 AND cost IS NULL', [opening.id])).rows[0].n, 2);
    assert.equal((await db.query('SELECT count(*)::int AS n FROM "VehicleMaintenance" WHERE "vehicleId"=$1 AND cost=0', [opening.id])).rows[0].n, 1);

    const fuelKey = randomUUID();
    const fuelForm = vehicleForm({ vehicleId, expenseDate: "2026-11-30", type: "FUEL", amount: "5000.00", description: "Integration fuel", notes: "", requestKey: fuelKey });
    assert.equal((await vehicleAction("recordVehicleExpense", fuelForm)).success, true);
    const expenseCountBeforeInjectedFailure = (await db.query('SELECT count(*)::int AS n FROM "VehicleExpense" WHERE "vehicleId"=$1', [vehicleId])).rows[0].n;
    await db.query(`CREATE FUNCTION vehicle_acceptance_reject_expense() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'Vehicle acceptance injected expense failure'; END $$;
      CREATE TRIGGER vehicle_acceptance_reject_expense BEFORE INSERT ON "VehicleExpense"
      FOR EACH ROW EXECUTE FUNCTION vehicle_acceptance_reject_expense()`);
    try {
      const failedExpense = await vehicleAction("recordVehicleExpense", vehicleForm({ vehicleId, expenseDate: "2026-11-30", type: "OTHER", amount: "75.00",
        description: "Injected rollback expense", notes: "", requestKey: randomUUID() }));
      assert.equal(failedExpense.success, false);
      assert.equal((await db.query('SELECT count(*)::int AS n FROM "VehicleExpense" WHERE "vehicleId"=$1', [vehicleId])).rows[0].n, expenseCountBeforeInjectedFailure);
    } finally {
      await db.query('DROP TRIGGER vehicle_acceptance_reject_expense ON "VehicleExpense"; DROP FUNCTION vehicle_acceptance_reject_expense()');
    }
    const duplicateExpense = await vehicleAction("recordVehicleExpense", fuelForm);
    assert.equal(duplicateExpense.success, false);
    assert.equal((await db.query('SELECT count(*)::int AS n FROM "VehicleExpense" WHERE "vehicleId"=$1', [vehicleId])).rows[0].n, 1);

    const associationDate = "2026-11-15";
    const assignments = await Promise.all([
      vehicleAction("assignVehicleDriver", { vehicleId, employeeId: driverEmployeeId, day: associationDate }),
      vehicleAction("assignVehicleDriver", { vehicleId, employeeId: driverEmployeeId, day: associationDate }, staffLogin.jar),
    ]);
    assert.ok(assignments.some(result => result.success), JSON.stringify(assignments));
    assert.equal((await db.query('SELECT count(*)::int AS n FROM "VehicleDriverDay" WHERE "vehicleId"=$1 AND "employeeId"=$2 AND day=$3', [vehicleId, driverEmployeeId, associationDate])).rows[0].n, 1);
    assert.equal((await db.query('SELECT count(*)::int AS n FROM "EmployeeDriverDay" WHERE "employeeId"=$1 AND day=$2 AND assigned', [driverEmployeeId, associationDate])).rows[0].n, 1);
    const inactive = await vehicleAction("changeVehicleStatus", vehicleForm({ id: vehicleId, version: afterEdit, active: false, reason: "Vehicle acceptance deactivation" }));
    assert.equal(inactive.success, true, JSON.stringify(inactive));
    assert.equal((await db.query('SELECT count(*)::int AS n FROM "VehicleDriverDay" WHERE "vehicleId"=$1 AND "employeeId"=$2 AND day=$3 AND "isActive"', [vehicleId, driverEmployeeId, associationDate])).rows[0].n, 1, "Deactivation must retain committed historical assignment evidence");
    const deactivationDayEligible = await callAction(manifest, "src/app/(app)/vehicles/actions.ts", "searchVehicleOptions", ["", "2026-12-08", driverEmployeeId], staffLogin.jar);
    assert.equal(deactivationDayEligible.value.some(option => option.value === vehicleId), true, "Historical records through the deactivation date remain eligible");
    const excluded = await callAction(manifest, "src/app/(app)/vehicles/actions.ts", "searchVehicleOptions", ["", "2026-12-09", driverEmployeeId], staffLogin.jar);
    assert.equal(excluded.value.some(option => option.value === vehicleId), false);
    const historyEligible = await callAction(manifest, "src/app/(app)/vehicles/actions.ts", "searchVehicleOptions", ["", "2026-11-30", driverEmployeeId], staffLogin.jar);
    assert.equal(historyEligible.value.some(option => option.value === vehicleId), true);
    const reactivated = await vehicleAction("changeVehicleStatus", vehicleForm({ id: vehicleId, version: afterEdit + 1, active: true, reason: "Vehicle acceptance reactivation" }), staffLogin.jar);
    assert.equal(reactivated.success, true, JSON.stringify(reactivated));
    const inactiveVehicle = await vehicleAction("registerVehicle", registration("Vehicle Acceptance Inactive", `VHI-${unique("plate")}`));
    assert.equal(inactiveVehicle.success, true, JSON.stringify(inactiveVehicle));
    const inactiveState = (await db.query('SELECT version FROM "Vehicle" WHERE id=$1', [inactiveVehicle.id])).rows[0];
    assert.equal((await vehicleAction("changeVehicleStatus", vehicleForm({ id: inactiveVehicle.id, version: inactiveState.version, active: false, reason: "Inactive assignment ordering" }))).success, true);
    const inactiveAssignment = await vehicleAction("assignVehicleDriver", { vehicleId: inactiveVehicle.id, employeeId: driverEmployeeId, day: "2026-12-09" });
    assert.equal(inactiveAssignment.success, false, "A new assignment after deactivation must be rejected");
    assert.equal((await db.query('SELECT count(*)::int AS n FROM "VehicleDriverDay" WHERE "vehicleId"=$1 AND day=\'2026-12-09\'', [inactiveVehicle.id])).rows[0].n, 0);
    const raceVehicle = await vehicleAction("registerVehicle", registration("Vehicle Acceptance Deactivation Race", `VHR-${unique("plate")}`));
    assert.equal(raceVehicle.success, true, JSON.stringify(raceVehicle));
    const todayForRace = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Colombo" }).format(new Date());
    const nextRaceDayDate = new Date(`${todayForRace}T00:00:00.000Z`); nextRaceDayDate.setUTCDate(nextRaceDayDate.getUTCDate() + 1);
    const nextRaceDay = nextRaceDayDate.toISOString().slice(0, 10);
    const raceVersion = (await db.query('SELECT version FROM "Vehicle" WHERE id=$1', [raceVehicle.id])).rows[0].version;
    const [raceAssignment, raceDeactivation] = await Promise.all([
      vehicleAction("assignVehicleDriver", { vehicleId: raceVehicle.id, employeeId: driverEmployeeId, day: nextRaceDay }),
      vehicleAction("changeVehicleStatus", vehicleForm({ id: raceVehicle.id, version: raceVersion, active: false, reason: "Concurrent deactivation ordering" })),
    ]);
    if (!raceDeactivation.success) {
      const retryVersion = (await db.query('SELECT version FROM "Vehicle" WHERE id=$1', [raceVehicle.id])).rows[0].version;
      const retried = await vehicleAction("changeVehicleStatus", vehicleForm({ id: raceVehicle.id, version: retryVersion, active: false, reason: "Complete concurrent deactivation ordering" }));
      assert.equal(retried.success, true, JSON.stringify(retried));
    }
    const racePersisted = await db.query('SELECT v."isActive",(SELECT count(*)::int FROM "VehicleDriverDay" d WHERE d."vehicleId"=v.id AND d."employeeId"=$2 AND d.day=$3 AND d."isActive") AS associations FROM "Vehicle" v WHERE v.id=$1', [raceVehicle.id, driverEmployeeId, nextRaceDay]);
    assert.equal(racePersisted.rows[0].isActive, false);
    assert.equal(racePersisted.rows[0].associations, raceAssignment.success ? 1 : 0, "Concurrent ordering must commit the assignment entirely before deactivation or reject it without partial evidence");
    console.log(`PASS concurrent Vehicle deactivation versus new assignment resolved as ${raceAssignment.success ? "assignment-first with preserved evidence" : "deactivation-first with assignment rejected"}`);
    const anonymousVehicle = await callAction(manifest, "src/app/(app)/vehicles/actions.ts", "registerVehicle", [registration("Anonymous", `VH-${unique("anon")}`)], new CookieJar());
    assert.notEqual(anonymousVehicle.value?.success, true);

    await db.query('INSERT INTO "EmployeeEmploymentPeriod" (id,"employeeId","startsOn") VALUES ($1,$2,\'2020-01-01\') ON CONFLICT ("employeeId","startsOn") DO NOTHING', [unique("employment"), registrationEmployees[1]]);
    const secondVehicle = await vehicleAction("registerVehicle", registration("Vehicle Acceptance B", `VHC-${unique("plate")}`));
    assert.equal(secondVehicle.success, true, JSON.stringify(secondVehicle));
    const otherVehicles = [];
    for (let index = 0; index < 4; index += 1) {
      const result = await vehicleAction("registerVehicle", registration(`Vehicle Acceptance Extra ${index + 1}`, `VHX-${unique("plate")}`), staffLogin.jar);
      assert.equal(result.success, true, JSON.stringify(result));
      otherVehicles.push(result.id);
    }
    const manualAndPosting = await Promise.all([
      vehicleAction("assignVehicleDriver", { vehicleId: secondVehicle.id, employeeId: driverEmployeeId, day: associationDate }),
      vehicleAction("assignVehicleDriver", { vehicleId, employeeId: registrationEmployees[1], day: associationDate }, staffLogin.jar),
    ]);
    assert.ok(manualAndPosting.every(result => result.success), JSON.stringify(manualAndPosting));
    const driverEvidence = await db.query(`SELECT count(*)::int AS associations,
      count(DISTINCT "employeeId")::int AS employees, count(DISTINCT "vehicleId")::int AS vehicles
      FROM "VehicleDriverDay" WHERE day=$1 AND "isActive"`, [associationDate]);
    assert.deepEqual(driverEvidence.rows[0], { associations: 3, employees: 2, vehicles: 2 });
    assert.equal((await db.query('SELECT count(*)::int AS n FROM "EmployeeDriverDay" WHERE day=$1 AND assigned', [associationDate])).rows[0].n, 2);
    assert.deepEqual((await db.query('SELECT "employeeId",amount::text FROM "EmployeeDriverDay" WHERE day=$1 AND assigned ORDER BY "employeeId"', [associationDate])).rows,
      [{ employeeId: registrationEmployees[0], amount: "2050.00" }, { employeeId: registrationEmployees[1], amount: "2050.00" }]);

    const financeProductId = unique("vehicle-finance-product");
    const financeProductName = "Vehicle Acceptance Financial Product";
    await db.query(`INSERT INTO "Product" (id,name,price,"stockQuantity","stockInitialized","salesCommission","updatedAt")
      VALUES ($1,$2,1000,100,true,20,NOW())`, [financeProductId, financeProductName]);
    const priorStock = (await db.query('SELECT "stockQuantity" FROM "Product" WHERE id=$1', [financeProductId])).rows[0].stockQuantity;
    const saleIds = [];
    async function postVehicleSale(billNumber, quantity, saleDay = associationDate) {
      const fixture = await verifiedSaleForm(manifest, staffLogin.jar, {
        billNumber, saleDate: saleDay, firstInstallmentDate: "2026-12-15",
        monthlyInstallmentAmount: String(quantity * 1000),
        items: [{ productId: financeProductId, productBrandId: null, quantity, unitPrice: "1000" }],
      });
      fixture.form.set("driverDecision", "assign");
      fixture.form.set("vehicleId", vehicleId);
      const posted = await callAction(manifest, "src/app/(app)/sales/actions.ts", "createSaleRegistration", [{}, fixture.form], staffLogin.jar);
      assert.ok(posted.response.headers.get("x-action-redirect"), posted.value?.error);
      const { rows: [sale] } = await db.query('SELECT id,"totalAmount"::text FROM "Sale" WHERE "billNumber"=$1', [billNumber]);
      assert.ok(sale, `Sale ${billNumber} was not persisted.`);
      saleIds.push(sale.id);
      return sale.id;
    }
    for (let index = 0; index < 5; index += 1) await postVehicleSale(String(9700 + index), index === 0 ? 20 : 1);
    const fiveSaleEvidence = await db.query(`SELECT count(DISTINCT s.id)::int AS sales,
      count(DISTINCT vdd.id)::int AS "vehicleDays", count(DISTINCT edd."employeeId")::int AS "driverDuties",
      count(DISTINCT ecs.id)::int AS "salesCommissionSources", sum(ecs.amount)::text AS "salesCommission"
      FROM "Sale" s JOIN "VehicleDriverSource" vds ON vds."sourceType"='SALES' AND vds."sourceId"=s.id
      JOIN "VehicleDriverDay" vdd ON vdd.id=vds."vehicleDayId"
      JOIN "EmployeeDriverDay" edd ON edd."employeeId"=vdd."employeeId" AND edd.day=vdd.day
      LEFT JOIN "SaleItem" si ON si."saleId"=s.id LEFT JOIN "EmployeeCommissionSource" ecs ON ecs."saleItemId"=si.id
      WHERE s.id=ANY($1::text[]) AND vdd."vehicleId"=$2 AND vdd.day=$3 AND edd.assigned`, [saleIds, vehicleId, associationDate]);
    assert.deepEqual(fiveSaleEvidence.rows[0], { sales: 5, vehicleDays: 1, driverDuties: 1, salesCommissionSources: 5, salesCommission: "480.00" });
    assert.equal((await db.query('SELECT "stockQuantity" FROM "Product" WHERE id=$1', [financeProductId])).rows[0].stockQuantity, priorStock - 24);

    const collectionsAction = async (name, args, jar = staffLogin.jar) => (await callAction(manifest, "src/app/(app)/collections/actions.ts", name, args, jar)).value;
    await db.query('INSERT INTO "EmployeeEmploymentPeriod" (id,"employeeId","startsOn") VALUES ($1,$2,\'2020-01-01\') ON CONFLICT ("employeeId","startsOn") DO NOTHING', [unique("employment"), registrationEmployees[2]]);
    async function collectionRollback(kind, saleId, day, marker) {
      const requestKey = randomUUID();
      const review = await collectionsAction("reviewCollectionBill", [saleId, day]);
      const command = { requestKey, kind, day, employeeId: registrationEmployees[2], vehicleId,
        driverDecision: "assign", reviewedSettingsVersion: 0,
        entries: [{ saleId, amount: "500.00", method: "CASH", notes: marker, revision: review.revision,
          expense: { amount: "100.00", description: `${marker} fuel`, type: "FUEL", vehicleId } }],
        ...(kind === "BATCH" ? { sharedExpense: { amount: "50.00", description: `${marker} shared fuel`, type: "FUEL", vehicleId } } : {}) };
      const before = await db.query(`SELECT s.status,
        (SELECT count(*)::int FROM "Payment" WHERE "saleId"=$1) AS payments,
        (SELECT count(*)::int FROM "PaymentAllocation" pa JOIN "Payment" p ON p.id=pa."paymentId" WHERE p."saleId"=$1) AS allocations,
        (SELECT count(*)::int FROM "CollectionBatch" WHERE "requestKey"=$2) AS batches,
        (SELECT count(*)::int FROM "EmployeeDriverDay" WHERE "employeeId"=$3 AND day=$4) AS driverDays,
        (SELECT count(*)::int FROM "VehicleDriverDay" WHERE "employeeId"=$3 AND day=$4) AS vehicleDays
        FROM "Sale" s WHERE s.id=$1`, [saleId, requestKey, registrationEmployees[2], day]);
      await db.query(`CREATE FUNCTION vehicle_acceptance_reject_payment() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN IF NEW.notes=${"'"}${marker}${"'"} THEN RAISE EXCEPTION 'Vehicle collection rollback acceptance'; END IF; RETURN NEW; END $$;
        CREATE TRIGGER vehicle_acceptance_reject_payment BEFORE INSERT ON "Payment"
        FOR EACH ROW EXECUTE FUNCTION vehicle_acceptance_reject_payment()`);
      try {
        const result = await collectionsAction("saveCollections", [command]);
        assert.equal(result.success, false, JSON.stringify(result));
      } finally {
        await db.query('DROP TRIGGER vehicle_acceptance_reject_payment ON "Payment"; DROP FUNCTION vehicle_acceptance_reject_payment()');
      }
      const after = await db.query(`SELECT s.status,
        (SELECT count(*)::int FROM "Payment" WHERE "saleId"=$1) AS payments,
        (SELECT count(*)::int FROM "PaymentAllocation" pa JOIN "Payment" p ON p.id=pa."paymentId" WHERE p."saleId"=$1) AS allocations,
        (SELECT count(*)::int FROM "CollectionBatch" WHERE "requestKey"=$2) AS batches,
        (SELECT count(*)::int FROM "EmployeeDriverDay" WHERE "employeeId"=$3 AND day=$4) AS driverDays,
        (SELECT count(*)::int FROM "VehicleDriverDay" WHERE "employeeId"=$3 AND day=$4) AS vehicleDays
        FROM "Sale" s WHERE s.id=$1`, [saleId, requestKey, registrationEmployees[2], day]);
      assert.deepEqual(after.rows, before.rows, `${kind} Collection rollback left partial posting state`);
      assert.equal((await db.query('SELECT count(*)::int AS n FROM "EmployeeAssignment" WHERE "employeeId"=$1 AND day=$2 AND "taskTypeId"=\'employee-task-driver\' AND "cancelledAt" IS NULL', [registrationEmployees[2], day])).rows[0].n, 0);
      assert.equal((await db.query('SELECT count(*)::int AS n FROM "VehicleDriverSource" vds JOIN "VehicleDriverDay" vdd ON vdd.id=vds."vehicleDayId" WHERE vdd."employeeId"=$1 AND vdd.day=$2', [registrationEmployees[2], day])).rows[0].n, 0);
    }
    await collectionRollback("INDIVIDUAL", saleIds[2], "2026-11-20", "vehicle-rollback-individual");
    await collectionRollback("BATCH", saleIds[3], "2026-11-21", "vehicle-rollback-batch");
    console.log("PASS Individual and Batch Collection injected payment failures rolled back all financial, Driver and Vehicle writes");

    const crossReview = await collectionsAction("reviewCollectionBill", [saleIds[1], associationDate]);
    const crossCollectionCommand = { requestKey: randomUUID(), kind: "INDIVIDUAL", day: associationDate, employeeId: driverEmployeeId,
      vehicleId, driverDecision: "assign", reviewedSettingsVersion: 0,
      entries: [{ saleId: saleIds[1], amount: "500.00", method: "CASH", notes: "Concurrent Sale Collection acceptance", revision: crossReview.revision }] };
    const crossSaleFixture = await verifiedSaleForm(manifest, staffLogin.jar, { billNumber: "9785", saleDate: associationDate,
      firstInstallmentDate: "2026-12-15", monthlyInstallmentAmount: "1000", items: [{ productId: financeProductId, productBrandId: null, quantity: 1, unitPrice: "1000" }] });
    crossSaleFixture.form.set("driverDecision", "assign"); crossSaleFixture.form.set("vehicleId", vehicleId);
    const [crossSalePost, crossCollectionPost] = await Promise.all([
      callAction(manifest, "src/app/(app)/sales/actions.ts", "createSaleRegistration", [{}, crossSaleFixture.form], staffLogin.jar),
      collectionsAction("saveCollections", [crossCollectionCommand]),
    ]);
    assert.ok(crossSalePost.response.headers.get("x-action-redirect"), crossSalePost.value?.error);
    assert.equal(crossCollectionPost.success, true, crossCollectionPost.error);
    const crossSource = await db.query(`SELECT count(DISTINCT vdd.id)::int AS associations,
      count(*) FILTER (WHERE vds."sourceType"='SALES')::int AS sales,
      count(*) FILTER (WHERE vds."sourceType"='COLLECTION')::int AS collections
      FROM "VehicleDriverDay" vdd LEFT JOIN "VehicleDriverSource" vds ON vds."vehicleDayId"=vdd.id AND vds."isActive"
      WHERE vdd."employeeId"=$1 AND vdd."vehicleId"=$2 AND vdd.day=$3 AND vdd."isActive"`, [driverEmployeeId, vehicleId, associationDate]);
    assert.deepEqual(crossSource.rows[0], { associations: 1, sales: 6, collections: 1 });
    assert.equal((await db.query('SELECT count(*)::int AS n FROM "EmployeeDriverDay" WHERE "employeeId"=$1 AND day=$2 AND assigned AND amount=2050', [driverEmployeeId, associationDate])).rows[0].n, 1);
    assert.equal((await db.query('SELECT count(*)::int AS n FROM "PaymentAllocation" pa JOIN "Payment" p ON p.id=pa."paymentId" WHERE p."saleId"=$1', [saleIds[1]])).rows[0].n, 1);
    console.log("PASS concurrent Sale versus Individual Collection posting shared one Driver duty and canonical vehicle association");

    const manualRaceDate = "2026-11-16";
    const manualRaceFixture = await verifiedSaleForm(manifest, staffLogin.jar, { billNumber: "9786", saleDate: manualRaceDate,
      firstInstallmentDate: "2026-12-16", salesEmployeeId: registrationEmployees[1], monthlyInstallmentAmount: "1000",
      items: [{ productId: financeProductId, productBrandId: null, quantity: 1, unitPrice: "1000" }] });
    manualRaceFixture.form.set("driverDecision", "assign"); manualRaceFixture.form.set("vehicleId", vehicleId);
    const [manualRaceSale, manualRaceAssignment] = await Promise.all([
      callAction(manifest, "src/app/(app)/sales/actions.ts", "createSaleRegistration", [{}, manualRaceFixture.form], staffLogin.jar),
      vehicleAction("assignVehicleDriver", { vehicleId, employeeId: registrationEmployees[1], day: manualRaceDate }, adminLogin.jar),
    ]);
    assert.ok(manualRaceSale.response.headers.get("x-action-redirect"), manualRaceSale.value?.error);
    assert.equal(manualRaceAssignment.success, true, manualRaceAssignment.error);
    const manualRaceEvidence = await db.query(`SELECT count(DISTINCT vdd.id)::int AS associations,
      count(*) FILTER (WHERE vds."sourceType"='SALES')::int AS sales,
      count(*) FILTER (WHERE vds."sourceType"='MANUAL')::int AS manual
      FROM "VehicleDriverDay" vdd LEFT JOIN "VehicleDriverSource" vds ON vds."vehicleDayId"=vdd.id AND vds."isActive"
      WHERE vdd."employeeId"=$1 AND vdd."vehicleId"=$2 AND vdd.day=$3 AND vdd."isActive"`, [registrationEmployees[1], vehicleId, manualRaceDate]);
    assert.deepEqual(manualRaceEvidence.rows[0], { associations: 1, sales: 1, manual: 1 });
    assert.equal((await db.query('SELECT count(*)::int AS n FROM "EmployeeDriverDay" WHERE "employeeId"=$1 AND day=$2 AND assigned AND amount=2050', [registrationEmployees[1], manualRaceDate])).rows[0].n, 1);
    console.log("PASS concurrent manual Driver assignment versus Sale posting shared one commission and association");

    const declineDate = "2026-11-17";
    const declineFixture = await verifiedSaleForm(manifest, staffLogin.jar, { billNumber: "9787", saleDate: declineDate,
      firstInstallmentDate: "2026-12-17", salesEmployeeId: registrationEmployees[2], monthlyInstallmentAmount: "1000",
      items: [{ productId: financeProductId, productBrandId: null, quantity: 1, unitPrice: "1000" }] });
    declineFixture.form.set("driverDecision", "decline"); declineFixture.form.set("vehicleId", vehicleId);
    const declinedSale = await callAction(manifest, "src/app/(app)/sales/actions.ts", "createSaleRegistration", [{}, declineFixture.form], staffLogin.jar);
    assert.equal(declinedSale.response.headers.get("x-action-redirect"), null);
    assert.equal((await db.query('SELECT count(*)::int AS n FROM "Sale" WHERE "billNumber"=\'9787\'')).rows[0].n, 0);
    assert.equal((await db.query('SELECT count(*)::int AS n FROM "VehicleDriverDay" WHERE "employeeId"=$1 AND "vehicleId"=$2 AND day=$3 AND "isActive"', [registrationEmployees[2], vehicleId, declineDate])).rows[0].n, 0);

    const beforeFailedSaleSources = (await db.query('SELECT count(*)::int AS n FROM "VehicleDriverSource" WHERE "vehicleDayId" IN (SELECT id FROM "VehicleDriverDay" WHERE "vehicleId"=$1 AND "employeeId"=$2 AND day=$3)', [vehicleId, driverEmployeeId, associationDate])).rows[0].n;
    const failedFixture = await verifiedSaleForm(manifest, staffLogin.jar, { billNumber: "9799", saleDate: associationDate, firstInstallmentDate: "2026-12-15", items: [{ productId: "missing-vehicle-product", productBrandId: null, quantity: 1, unitPrice: "1000" }] });
    failedFixture.form.set("driverDecision", "assign"); failedFixture.form.set("vehicleId", vehicleId);
    const failedSale = await callAction(manifest, "src/app/(app)/sales/actions.ts", "createSaleRegistration", [{}, failedFixture.form], staffLogin.jar);
    assert.equal(failedSale.response.headers.get("x-action-redirect"), null);
    assert.equal((await db.query('SELECT count(*)::int AS n FROM "Sale" WHERE "billNumber"=\'9799\'')).rows[0].n, 0);
    assert.equal((await db.query('SELECT count(*)::int AS n FROM "VehicleDriverSource" WHERE "vehicleDayId" IN (SELECT id FROM "VehicleDriverDay" WHERE "vehicleId"=$1 AND "employeeId"=$2 AND day=$3)', [vehicleId, driverEmployeeId, associationDate])).rows[0].n, beforeFailedSaleSources);

    const individualSale = saleIds[0];
    const individualReview = await collectionsAction("reviewCollectionBill", [individualSale, associationDate]);
    const individualCommand = { requestKey: randomUUID(), kind: "INDIVIDUAL", day: associationDate, employeeId: driverEmployeeId,
      vehicleId, driverDecision: "assign", reviewedSettingsVersion: 0,
      entries: [{ saleId: individualSale, amount: "5000.00", method: "CASH", notes: "Vehicle finance acceptance", revision: individualReview.revision,
        expense: { amount: "1000.00", description: "Individual fuel expense", type: "FUEL" } }] };
    const individualResult = await collectionsAction("saveCollections", [individualCommand]);
    assert.equal(individualResult.success, true, individualResult.error);
    assert.deepEqual(await collectionsAction("saveCollections", [individualCommand]), individualResult);
    const individualRows = await db.query(`SELECT p.id AS "paymentId",p.amount::text,p."collectionExpense"::text,p."collectionExpenseVehicleId",
      p."commissionAmount"::text,p."commissionRate"::text,b.id AS "batchId"
      FROM "Payment" p JOIN "CollectionBatch" b ON b.id=p."collectionBatchId" WHERE p."saleId"=$1`, [individualSale]);
    assert.equal(individualRows.rows.length, 1);
    assert.deepEqual(Object.fromEntries(Object.entries(individualRows.rows[0]).filter(([key]) => key !== "paymentId")), {
      amount: "5000.00", collectionExpense: "1000.00", collectionExpenseVehicleId: null,
      commissionAmount: "400.00", commissionRate: "10.00", batchId: individualResult.id,
    });
    assert.equal((await collectionsAction("reviewCollectionBill", [individualSale, associationDate])).outstanding, 1500000);

    const attribution = (source, id, version, type, attributedVehicleId, reason, jar = adminLogin.jar) => {
      const form = vehicleForm({ source, id, version, type, vehicleId: attributedVehicleId, reason });
      return collectionsAction("correctCollectionExpenseAttribution", [form], jar);
    };
    assert.ok(individualRows.rows[0].paymentId);
    assert.equal((await attribution("PAYMENT", individualRows.rows[0].paymentId, 0, "FUEL", vehicleId, "" )).success, false);
    assert.equal((await attribution("PAYMENT", individualRows.rows[0].paymentId, 0, "FUEL", vehicleId, "Historical fuel attribution", new CookieJar())).success, false);
    assert.equal((await attribution("PAYMENT", individualRows.rows[0].paymentId, 0, "FUEL", vehicleId, "Historical fuel attribution", staffLogin.jar)).success, true);
    assert.equal((await attribution("PAYMENT", individualRows.rows[0].paymentId, 0, "FUEL", vehicleId, "Stale correction")).success, false);
    assert.equal((await attribution("PAYMENT", individualRows.rows[0].paymentId, 1, "FUEL", "", "Remove erroneous vehicle link")).success, true);
    const reattached = await attribution("PAYMENT", individualRows.rows[0].paymentId, 2, "FUEL", vehicleId, "Reconcile original fuel source");
    assert.equal(reattached.success, true);
    const concurrentAttributions = await Promise.all([
      attribution("PAYMENT", individualRows.rows[0].paymentId, 3, "FUEL", vehicleId, "Concurrent correction A"),
      attribution("PAYMENT", individualRows.rows[0].paymentId, 3, "FUEL", vehicleId, "Concurrent correction B", staffLogin.jar),
    ]);
    assert.equal(concurrentAttributions.filter(result => result.success).length, 1);
    const unchangedPayment = await db.query(`SELECT p.amount::text,p."collectionExpense"::text,p."commissionAmount"::text,
      p."collectionExpenseVehicleId",p."expenseAttributionVersion" FROM "Payment" p WHERE p."collectionBatchId"=$1`, [individualRows.rows[0].batchId]);
    assert.deepEqual(unchangedPayment.rows, [{ amount: "5000.00", collectionExpense: "1000.00", commissionAmount: "400.00",
      collectionExpenseVehicleId: vehicleId, expenseAttributionVersion: 4 }]);
    assert.equal((await db.query('SELECT count(*)::int AS n FROM "AuditLog" WHERE "entityId"=$1 AND action=\'COLLECTION_EXPENSE_ATTRIBUTION_CORRECTED\'', [individualRows.rows[0].paymentId])).rows[0].n, 4);

    const multiPaymentSale = await postVehicleSale("9783", 40, "2026-11-14");
    const multiPaymentReview = await collectionsAction("reviewCollectionBill", [multiPaymentSale, associationDate]);
    const multiPaymentCommand = { requestKey: randomUUID(), kind: "MULTI_PAYMENT", day: associationDate,
      employeeId: driverEmployeeId, reviewedSettingsVersion: 0, entries: [
        { saleId: multiPaymentSale, amount: "12000.00", method: "CASH", notes: "First grouped payment", revision: multiPaymentReview.revision,
          day: "2026-11-14", employeeId: driverEmployeeId, driverDecision: "assign", vehicleId,
          expense: { amount: "1000.00", description: "First payment fuel", type: "FUEL" } },
        { saleId: multiPaymentSale, amount: "18000.00", method: "BANK_TRANSFER", notes: "Second grouped payment", revision: multiPaymentReview.revision,
          day: associationDate, employeeId: registrationEmployees[1], driverDecision: "assign", vehicleId: secondVehicle.id,
          expense: { amount: "2000.00", description: "Second payment fuel", type: "FUEL" } },
      ] };
    const multiPaymentResult = await collectionsAction("saveCollections", [multiPaymentCommand]);
    assert.equal(multiPaymentResult.success, true, multiPaymentResult.error);
    assert.deepEqual(await collectionsAction("saveCollections", [multiPaymentCommand]), multiPaymentResult);
    const changedMultiPayment = structuredClone(multiPaymentCommand);
    changedMultiPayment.entries[0].amount = "12001.00";
    assert.equal((await collectionsAction("saveCollections", [changedMultiPayment])).success, false);
    const multiPaymentRows = await db.query(`SELECT p.amount::text,to_char(b."collectionDate" + interval '5 hours 30 minutes','YYYY-MM-DD') AS day,p.method,p."collectedById",p."collectionExpense"::text,
      p."commissionAmount"::text,p."collectionExpenseType",p."collectionExpenseVehicleId",b."submissionId",b.id AS "batchId"
      FROM "Payment" p JOIN "CollectionBatch" b ON b.id=p."collectionBatchId" WHERE b."submissionId"=$1 ORDER BY p."amount"`, [multiPaymentResult.id]);
    assert.deepEqual(multiPaymentRows.rows.map(({ batchId, ...row }) => { assert.ok(batchId); return row; }), [
      { amount: "12000.00", day: "2026-11-14", method: "CASH", collectedById: driverEmployeeId, collectionExpense: "1000.00",
        commissionAmount: "1100.00", collectionExpenseType: "FUEL", collectionExpenseVehicleId: null, submissionId: multiPaymentResult.id },
      { amount: "18000.00", day: associationDate, method: "BANK_TRANSFER", collectedById: registrationEmployees[1], collectionExpense: "2000.00",
        commissionAmount: "1600.00", collectionExpenseType: "FUEL", collectionExpenseVehicleId: null, submissionId: multiPaymentResult.id },
    ]);
    assert.equal(new Set(multiPaymentRows.rows.map(row => row.batchId)).size, 2);
    assert.equal((await db.query('SELECT count(*)::int AS n FROM "EmployeeCollectionCommission" cc JOIN "CollectionBatch" b ON b.id=cc."batchId" WHERE b."submissionId"=$1', [multiPaymentResult.id])).rows[0].n, 2);
    assert.deepEqual((await db.query(`SELECT count(*)::int AS payments, sum("collectionExpense")::text AS expenses,
      (SELECT "status" FROM "Sale" WHERE id=$2) AS status FROM "Payment" WHERE "saleId"=$2 AND "collectionBatchId" IN
      (SELECT id FROM "CollectionBatch" WHERE "submissionId"=$1)`, [multiPaymentResult.id, multiPaymentSale])).rows[0],
      { payments: 2, expenses: "3000.00", status: "ACTIVE" });
    const multiAllocations = await db.query(`SELECT i."installmentNumber",sum(a.amount)::text AS applied FROM "PaymentAllocation" a
      JOIN "Installment" i ON i.id=a."installmentId" JOIN "Payment" p ON p.id=a."paymentId"
      WHERE p."collectionBatchId" IN (SELECT id FROM "CollectionBatch" WHERE "submissionId"=$1)
      GROUP BY i."installmentNumber" ORDER BY i."installmentNumber"`, [multiPaymentResult.id]);
    assert.deepEqual(multiAllocations.rows, [{ installmentNumber: 1, applied: "30000.00" }]);
    console.log("PASS multiple payments for one bill: independent dates, collectors, methods, expenses, commissions, sequential allocation, immutable replay, and grouped receipt");

    const batchSaleA = await postVehicleSale("9781", 20);
    const batchSaleB = await postVehicleSale("9782", 10);
    const batchReviewA = await collectionsAction("reviewCollectionBill", [batchSaleA, associationDate]);
    const batchReviewB = await collectionsAction("reviewCollectionBill", [batchSaleB, associationDate]);
    const batchCommand = { requestKey: randomUUID(), kind: "BATCH", day: associationDate, employeeId: driverEmployeeId,
      vehicleId: secondVehicle.id, driverDecision: "assign", reviewedSettingsVersion: 0,
      entries: [
        { saleId: batchSaleA, amount: "20000.00", method: "CASH", notes: "Batch vehicle finance", revision: batchReviewA.revision,
          expense: { amount: "1000.00", description: "Individual batch fuel", type: "FUEL", vehicleId: secondVehicle.id } },
        { saleId: batchSaleB, amount: "10000.00", method: "CASH", notes: "Batch vehicle finance", revision: batchReviewB.revision },
      ],
      sharedExpense: { amount: "1000.00", description: "Shared batch fuel", type: "FUEL", vehicleId: secondVehicle.id } };
    const staleBatch = structuredClone(batchCommand);
    staleBatch.entries[0].revision = "0".repeat(64);
    assert.equal((await collectionsAction("saveCollections", [staleBatch])).success, false);
    assert.equal((await db.query('SELECT count(*)::int AS n FROM "CollectionBatch" WHERE "requestKey"=$1', [staleBatch.requestKey])).rows[0].n, 0);
    const batchResult = await collectionsAction("saveCollections", [batchCommand]);
    assert.equal(batchResult.success, true, batchResult.error);
    assert.deepEqual(await collectionsAction("saveCollections", [batchCommand]), batchResult);
    const batchFinance = await db.query(`SELECT cc.gross::text,cc."entryExpenses"::text,cc."sharedExpense"::text,cc.net::text,cc.amount::text,
      (SELECT sum(p."collectionExpense") FROM "Payment" p WHERE p."collectionBatchId"=cc."batchId")::text AS "entryExpenseRows",
      b."sharedExpenseVehicleId" FROM "EmployeeCollectionCommission" cc JOIN "CollectionBatch" b ON b.id=cc."batchId" WHERE cc."batchId"=$1`, [batchResult.id]);
    assert.deepEqual(batchFinance.rows, [{ gross: "30000.00", entryExpenses: "1000.00", sharedExpense: "1000.00", net: "28000.00",
      amount: "2800.00", entryExpenseRows: "1000.00", sharedExpenseVehicleId: secondVehicle.id }]);
    const batchAttribution = await attribution("BATCH", batchResult.id, 0, "FUEL", "", "Remove and reassign shared fuel");
    assert.equal(batchAttribution.success, true);
    assert.equal((await attribution("BATCH", batchResult.id, 1, "FUEL", secondVehicle.id, "Restore shared fuel source")).success, true);
    const commissionPreserved = (await db.query('SELECT gross::text,"entryExpenses"::text,"sharedExpense"::text,net::text,amount::text FROM "EmployeeCollectionCommission" WHERE "batchId"=$1', [batchResult.id])).rows[0];
    assert.deepEqual(commissionPreserved, { gross: "30000.00", entryExpenses: "1000.00", sharedExpense: "1000.00", net: "28000.00", amount: "2800.00" });
    assert.equal((await db.query('SELECT count(*)::int AS n FROM "Payment" WHERE "collectionBatchId"=$1', [batchResult.id])).rows[0].n, 2);
    assert.equal((await db.query('SELECT count(*)::int AS n FROM "VehicleExpense" WHERE "vehicleId"=$1', [vehicleId])).rows[0].n, 1);

    const multiRollbackKey = randomUUID();
    const multiRollbackSale = saleIds[4];
    const multiRollbackReview = await collectionsAction("reviewCollectionBill", [multiRollbackSale, associationDate]);
    const multiRollbackCommand = { requestKey: multiRollbackKey, kind: "MULTI_PAYMENT", day: associationDate,
      employeeId: registrationEmployees[2], reviewedSettingsVersion: 0, entries: [
        { saleId: multiRollbackSale, amount: "500.00", method: "CASH", notes: "multi-payment rollback first", revision: multiRollbackReview.revision,
          day: "2026-11-22", employeeId: registrationEmployees[2], driverDecision: "assign", vehicleId,
          expense: { amount: "50.00", description: "rollback first expense" } },
        { saleId: multiRollbackSale, amount: "500.00", method: "CASH", notes: "multi-payment rollback second", revision: multiRollbackReview.revision,
          day: "2026-11-23", employeeId: registrationEmployees[1], driverDecision: "assign", vehicleId: secondVehicle.id,
          expense: { amount: "50.00", description: "rollback second expense" } },
      ] };
    const multiRollbackBefore = await db.query(`SELECT s.status,
      (SELECT count(*)::int FROM "Payment" WHERE "saleId"=$1) AS payments,
      (SELECT count(*)::int FROM "PaymentAllocation" a JOIN "Payment" p ON p.id=a."paymentId" WHERE p."saleId"=$1) AS allocations,
      (SELECT count(*)::int FROM "CollectionSubmission" WHERE "enteredByUserId"=$2 AND "requestKey"=$3) AS submissions,
      (SELECT count(*)::int FROM "AuditLog" WHERE "entityId" IN (SELECT id FROM "Payment" WHERE "saleId"=$1)) AS paymentAudits
      FROM "Sale" s WHERE s.id=$1`, [multiRollbackSale, staffId, multiRollbackKey]);
    await db.query(`CREATE FUNCTION vehicle_acceptance_reject_multi_payment() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF NEW.notes='multi-payment rollback second' THEN RAISE EXCEPTION 'Multi-payment rollback acceptance'; END IF; RETURN NEW; END $$;
      CREATE TRIGGER vehicle_acceptance_reject_multi_payment BEFORE INSERT ON "Payment"
      FOR EACH ROW EXECUTE FUNCTION vehicle_acceptance_reject_multi_payment()`);
    try {
      const failedMultiPayment = await collectionsAction("saveCollections", [multiRollbackCommand]);
      assert.equal(failedMultiPayment.success, false);
    } finally {
      await db.query('DROP TRIGGER vehicle_acceptance_reject_multi_payment ON "Payment"; DROP FUNCTION vehicle_acceptance_reject_multi_payment()');
    }
    const multiRollbackAfter = await db.query(`SELECT s.status,
      (SELECT count(*)::int FROM "Payment" WHERE "saleId"=$1) AS payments,
      (SELECT count(*)::int FROM "PaymentAllocation" a JOIN "Payment" p ON p.id=a."paymentId" WHERE p."saleId"=$1) AS allocations,
      (SELECT count(*)::int FROM "CollectionSubmission" WHERE "enteredByUserId"=$2 AND "requestKey"=$3) AS submissions,
      (SELECT count(*)::int FROM "AuditLog" WHERE "entityId" IN (SELECT id FROM "Payment" WHERE "saleId"=$1)) AS paymentAudits
      FROM "Sale" s WHERE s.id=$1`, [multiRollbackSale, staffId, multiRollbackKey]);
    assert.deepEqual(multiRollbackAfter.rows, multiRollbackBefore.rows, "Multi-payment rollback left partial financial, receipt, or audit state");
    assert.equal((await db.query('SELECT count(*)::int AS n FROM "EmployeeCollectionCommission" cc JOIN "CollectionBatch" b ON b.id=cc."batchId" WHERE b."submissionId" IN (SELECT id FROM "CollectionSubmission" WHERE "requestKey"=$1)', [multiRollbackKey])).rows[0].n, 0);

    const reconciliationMaintenance = vehicleForm({ vehicleId, maintenanceDate: "2026-11-15", description: "Monthly vehicle cost reconciliation",
      cost: "18500.00", scheduleMode: "interval", intervalMonths: "3", manualNextDate: "", requestKey: randomUUID() });
    assert.equal((await vehicleAction("recordMaintenance", reconciliationMaintenance)).success, true);
    assert.equal((await vehicleAction("recordVehicleExpense", vehicleForm({ vehicleId, expenseDate: associationDate, type: "OTHER", amount: "500.00",
      description: "Monthly vehicle other expense", notes: "", requestKey: randomUUID() }))).success, true);
    const totals = await db.query(`SELECT
      (SELECT coalesce(sum(amount),0) FROM "VehicleExpense" WHERE "vehicleId"=$1 AND type='FUEL' AND "expenseDate">='2026-11-01' AND "expenseDate"<'2026-12-01') +
      (SELECT coalesce(sum("collectionExpense"),0) FROM "Payment" WHERE "collectionExpenseVehicleId"=$1 AND "collectionExpenseType"='FUEL' AND "paymentDate">='2026-11-01' AND "paymentDate"<'2026-12-01') AS fuel,
      (SELECT coalesce(sum(cost),0) FROM "VehicleMaintenance" WHERE "vehicleId"=$1 AND "maintenanceDate">='2026-11-01' AND "maintenanceDate"<'2026-12-01') AS maintenance,
      (SELECT coalesce(sum(amount),0) FROM "VehicleExpense" WHERE "vehicleId"=$1 AND type='OTHER' AND "expenseDate">='2026-11-01' AND "expenseDate"<'2026-12-01') AS other`, [vehicleId]);
    assert.deepEqual(totals.rows[0], { fuel: "6000.00", maintenance: "18500.00", other: "500.00" });
    assert.equal((await db.query('SELECT count(*)::int AS n FROM "VehicleMaintenance" WHERE "vehicleId"=$1 AND cost=18500', [vehicleId])).rows[0].n, 1);
    assert.equal((await db.query('SELECT count(*)::int AS n FROM "VehicleDriverDay" WHERE "employeeId"=$1 AND day=$2 AND "isActive"', [driverEmployeeId, associationDate])).rows[0].n, 2);
    assert.equal((await db.query('SELECT count(*)::int AS n FROM "EmployeeDriverDay" WHERE "employeeId"=$1 AND day=$2 AND assigned', [driverEmployeeId, associationDate])).rows[0].n, 1);
    console.log("PASS Vehicle financial acceptance: five Sales reused one configured daily Driver commission; Individual Collection LKR 5,000/LKR 1,000 expense/LKR 400 commission; Batch LKR 30,000/LKR 2,000 expenses/LKR 2,800 commission; historical attribution, replay, stale context, and LKR 25,000 source reconciliation");

    if (process.argv.includes("--browser")) {
      startStage("Vehicle authenticated Chromium workflows");
      const reconciledVehicle = (await db.query('SELECT id,name FROM "Vehicle" WHERE id=$1', [vehicleId])).rows[0];
      const browserCollectionDay = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Colombo" }).format(new Date());
      const browserIndividualSaleId = await postVehicleSale("9791", 1, browserCollectionDay);
      const browserBatchSaleAId = await postVehicleSale("9792", 1, browserCollectionDay);
      const browserBatchSaleBId = await postVehicleSale("9793", 1, browserCollectionDay);
      const browserEnv = {
        ...process.env,
        VEHICLE_EVIDENCE_DIR: process.env.RETURNS_E2E_VEHICLE_EVIDENCE_DIR ?? ".accepted-evidence-backup/vehicle-final-ui-consistency/production",
        PLAYWRIGHT_HTML_OUTPUT_DIR: process.env.RETURNS_E2E_VEHICLE_REPORT_DIR ?? "playwright-report/vehicle-final-ui-consistency/production",
        RETURNS_E2E_ORIGIN: origin,
        RETURNS_E2E_VEHICLE_ADMIN: adminName,
        RETURNS_E2E_VEHICLE_STAFF: staffName,
        RETURNS_E2E_VEHICLE_PASSWORD: password,
        RETURNS_E2E_VEHICLE_ID: opening.id,
        RETURNS_E2E_VEHICLE_ASSIGNMENT_ID: secondVehicle.id,
        RETURNS_E2E_VEHICLE_ASSIGNMENT_NAME: "Vehicle Acceptance B",
        RETURNS_E2E_VEHICLE_EMPLOYEE_ID: registrationEmployees[0],
        RETURNS_E2E_VEHICLE_EMPLOYEE_NAME: "Registration Employee A",
        RETURNS_E2E_VEHICLE_RECONCILIATION_ID: reconciledVehicle.id,
        RETURNS_E2E_VEHICLE_RECONCILIATION_NAME: reconciledVehicle.name,
        RETURNS_E2E_VEHICLE_FINANCE_PRODUCT_ID: financeProductId,
        RETURNS_E2E_VEHICLE_FINANCE_PRODUCT_NAME: financeProductName,
        RETURNS_E2E_VEHICLE_COLLECTION_DAY: browserCollectionDay,
        RETURNS_E2E_VEHICLE_INDIVIDUAL_SALE_ID: browserIndividualSaleId,
        RETURNS_E2E_VEHICLE_INDIVIDUAL_BILL: "9791",
        RETURNS_E2E_VEHICLE_BATCH_SALE_A_ID: browserBatchSaleAId,
        RETURNS_E2E_VEHICLE_BATCH_BILL_A: "9792",
        RETURNS_E2E_VEHICLE_BATCH_SALE_B_ID: browserBatchSaleBId,
        RETURNS_E2E_VEHICLE_BATCH_BILL_B: "9793",
        TEST_DATABASE_URL: testUrl.toString(),
      };
      const browser = spawnSync(process.execPath, ["node_modules/@playwright/test/cli.js", "test", "tests/e2e/vehicle-management.spec.ts", "--output", process.env.RETURNS_E2E_VEHICLE_TEST_OUTPUT_DIR ?? ".vehicle-final-ui-consistency-test-output/production"], {
        cwd: process.cwd(), env: browserEnv, stdio: "inherit", timeout: 360_000, windowsHide: true,
      });
      if (browser.error) throw browser.error;
      assert.equal(browser.status, 0, "Vehicle authenticated Chromium workflows failed.");
    }
    console.log("PASS Vehicle integration: registration, normalization, lifecycle, maintenance replay/scheduling, cost semantics, expenses, concurrent Driver association, multiple vehicles/drivers, eligibility and ADMIN/STAFF authorization");

    finishStages();
    return;
  }
  if (process.argv.includes("--employee-commission-foundation")) {
    startStage("Authenticated sales commission sources");
    await db.query(`INSERT INTO "Product"(id,name,price,"stockInitialized","updatedAt")
      VALUES ('commission-known','Commission known',1000,false,NOW()),
        ('commission-zero','Commission zero',1000,false,NOW()),
        ('commission-unknown','Commission unknown',1000,false,NOW())`);
    async function configure(id, commission, jar) {
      const { rows: [product] } = await db.query('SELECT "updatedAt" FROM "Product" WHERE id=$1', [id]);
      const form = new FormData();
      for (const [key, value] of Object.entries({
        productId: id, variantId: "", commission, version: product.updatedAt.toISOString(), reason: "Synthetic commission configuration",
      })) form.set(key, value);
      return (await callAction(manifest, "src/app/(app)/employees/commissions/product-actions.ts", "updateProductCommission", [form], jar)).value;
    }
    assert.equal((await configure("commission-known", "250.01", staffLogin.jar)).success, true);
    assert.equal((await configure("commission-zero", "0", adminLogin.jar)).success, true);
    const fixture = await verifiedSaleForm(manifest, staffLogin.jar, {
      billNumber: "9245", saleDate: "2026-01-15", firstInstallmentDate: "2026-02-15", monthlyInstallmentAmount: "100",
      items: ["known", "zero", "unknown"].map(name => ({
        productId: "commission-" + name, productBrandId: null, quantity: 2, unitPrice: "1000",
      })),
    });
    const saved = await callAction(manifest, "src/app/(app)/sales/actions.ts", "createSaleRegistration", [{}, fixture.form], staffLogin.jar);
    assert.ok(saved.response.headers.get("x-action-redirect"), saved.value?.error);
    const sources = async () => (await db.query(`SELECT c."productName", c."unitCommission"::text, c.amount::text,
      c."businessDate"::text,c."employeeId" FROM "EmployeeCommissionSource" c JOIN "SaleItem" i ON i.id=c."saleItemId"
      JOIN "Sale" s ON s.id=i."saleId" WHERE s."billNumber"=$1 ORDER BY c."productName"`, [fixture.billNumber])).rows;
    const expected = [
      ["Commission known", "250.01", "500.02"], ["Commission unknown", null, null], ["Commission zero", "0.00", "0.00"],
    ].map(([productName, unitCommission, amount]) => ({
      productName, unitCommission, amount, businessDate: "2026-01-15", employeeId: registrationEmployees[0],
    }));
    assert.deepEqual(await sources(), expected);
    const settings = new FormData();
    for (const [key, value] of Object.entries({
      version: "0", collectionRate: "12.50", driverDailyAmount: "2050.00", settlementActivation: "", reason: "Synthetic configuration review",
    })) settings.set(key, value);
    const updateSettings = async jar => (await callAction(manifest,
      "src/app/(app)/employees/commissions/settings/actions.ts", "saveCommissionSettings", [settings], jar)).value;
    assert.equal((await updateSettings(staffLogin.jar)).ok, false);
    assert.equal((await updateSettings(adminLogin.jar)).ok, true);
    assert.equal((await updateSettings(adminLogin.jar)).ok, false);
    assert.equal((await db.query(`SELECT count(*)::int AS count FROM "AuditLog"
      WHERE action='EMPLOYEE_COMMISSION_SETTINGS_UPDATED'`)).rows[0].count, 1);
    await assert.rejects(db.query(`UPDATE "EmployeeCommissionSource" SET amount=0
      WHERE "productName"='Commission known'`), { code: "23514" });
    assert.equal((await configure("commission-unknown", "100", adminLogin.jar)).success, true);
    assert.deepEqual(await sources(), expected);
    await callAction(manifest, "src/app/(app)/sales/actions.ts", "createSaleRegistration", [{}, fixture.form], staffLogin.jar);
    assert.deepEqual(await sources(), expected);
    assert.equal((await request("/sales/product-commissions", {}, staffLogin.jar)).status, 200);
    const foundationBrowser = promisify(execFile)(process.execPath, ["node_modules/@playwright/test/cli.js", "test", "employee-commission-foundation.spec.ts",
      "--output", "test-results/employee-commission-foundation"], {
      timeout: 65_000,
      env: { ...process.env, EMPLOYEE_COMMISSION_E2E: "1", RETURNS_E2E_ORIGIN: origin,
        RETURNS_E2E_ADMIN: adminName, RETURNS_E2E_STAFF: staffName, RETURNS_E2E_PASSWORD: password,
        PLAYWRIGHT_HTML_OUTPUT_DIR: "playwright-report/employee-commission-foundation" },
    });
    foundationBrowser.child.stdout.pipe(process.stdout);
    foundationBrowser.child.stderr.pipe(process.stderr);
    await foundationBrowser;
    assert.equal((await db.query(`SELECT "salesCommission"::text AS amount FROM "Product"
      WHERE id='commission-unknown'`)).rows[0].amount, "175.25");
    assert.deepEqual(await sources(), expected);
    const commissionAction = async (module, action, fields, jar = staffLogin.jar) => {
      const form = new FormData();
      for (const [key, value] of Object.entries(fields)) form.set(key, String(value));
      return (await callAction(manifest, `src/app/(app)/employees/commissions/${module}-actions.ts`, action, [form], jar)).value;
    };
    const employeeId = registrationEmployees[0];
    const { rows: [known] } = await db.query(`SELECT id FROM "EmployeeCommissionSource"
      WHERE "employeeId"=$1 AND "productName"='Commission known'`, [employeeId]);
    const { rows: [unknown] } = await db.query(`SELECT id FROM "EmployeeCommissionSource"
      WHERE "employeeId"=$1 AND "productName"='Commission unknown'`, [employeeId]);
    const resolution = { sourceId: unknown.id, sourceType: "SALES", revision: 0,
      amount: "0.00", reason: "Synthetic unknown resolution", requestKey: randomUUID() };
    const resolved = await commissionAction("adjustment", "correctCommission", resolution);
    assert.equal(resolved.ok, true, resolved.error);
    assert.deepEqual(await commissionAction("adjustment", "correctCommission", resolution), resolved);
    assert.deepEqual((await db.query('SELECT amount::text FROM "EmployeeCommissionSource" WHERE id=$1', [unknown.id])).rows, [{ amount: null }]);
    const correct = (revision, amount) => commissionAction("adjustment", "correctCommission", {
      sourceId: known.id, sourceType: "SALES", revision, amount, reason: "Synthetic correction", requestKey: randomUUID(),
    });
    assert.equal((await correct(0, "5000.00")).ok, true);
    const pay = (amount, day) => ({ employeeId, actualDay: day, amount, requestKey: randomUUID() });
    const payment = pay("5000.00", "2026-01-15");
    const record = fields => commissionAction("payment", "recordCommissionPayment", fields);
    const paid = await record(payment);
    assert.ok(paid.ok, paid.error);
    assert.deepEqual(await record(payment), paid);
    assert.equal((await correct(1, "4000.00")).ok, true);
    await db.query(`INSERT INTO "EmployeeDriverDay"("employeeId",day,assigned,amount,source,"postedAt") VALUES
      ($1,'2026-01-16',true,3000,'SALES','2026-01-16 12:00:00'),
      ($2,'2026-01-20',true,5000,'SALES','2026-01-20 12:00:00'),
      ($2,'2026-01-21',true,2000,'SALES','2026-01-22 12:00:00'),
      ($3,'2026-01-16',true,1000,'SALES','2026-01-16 12:00:00'),
      ($3,'2026-01-17',true,2000,'SALES','2026-01-17 12:00:00')`, [employeeId, registrationEmployees[1], registrationEmployees[2]]);
    const combined = await record({ ...pay("1500.00", "2026-01-17"), employeeId: registrationEmployees[2] });
    assert.equal(combined.ok, true, combined.error);
    assert.deepEqual((await db.query(`SELECT "businessDate"::text AS day,amount::text FROM "EmployeeCommissionPaymentAllocation"
      WHERE "paymentId"=$1 ORDER BY "businessDate"`, [combined.id])).rows,
      [{ day: "2026-01-16", amount: "1000.00" }, { day: "2026-01-17", amount: "500.00" }]);
    assert.equal((await record(pay("2000.01", "2026-01-16"))).ok, false);
    assert.equal((await record(pay("2000.00", "2026-01-16"))).ok, true);
    assert.deepEqual((await db.query(`SELECT kind,amount::text FROM "EmployeeCommissionPayment"
      WHERE "employeeId"=$1 ORDER BY "postedAt",kind`, [employeeId])).rows.map(row => [row.kind, row.amount]),
      [["MANUAL", "5000.00"], ["CREDIT", "0.00"], ["MANUAL", "2000.00"]]);
    await db.query(`UPDATE "EmployeeCommissionSettings" SET "automaticSettlement"=true,
      "settlementActivation"='2026-01-17' WHERE id=1`);
    const scheduler = (authorization) => request("/api/jobs/commission-settlement", { method: "POST", headers: { authorization } });
    const collectionsAction = async (name, args) => (await callAction(manifest, "src/app/(app)/collections/actions.ts", name, args, staffLogin.jar)).value;
    const postSale = async ({ billNumber, employee, day, quantity = 1, driverDecision }) => {
      const saleFixture = await verifiedSaleForm(manifest, staffLogin.jar, { billNumber, saleDate: day,
        firstInstallmentDate: "2026-02-15", items: [{ productId: "commission-known", productBrandId: null, quantity, unitPrice: "1000" }] });
      saleFixture.form.set("salesEmployeeId", employee);
      if (driverDecision) saleFixture.form.set("driverDecision", driverDecision);
      const result = await callAction(manifest, "src/app/(app)/sales/actions.ts", "createSaleRegistration", [{}, saleFixture.form], staffLogin.jar);
      assert.ok(result.response.headers.get("x-action-redirect"), result.value?.error);
      return (await db.query('SELECT id FROM "Sale" WHERE "billNumber"=$1', [billNumber])).rows[0].id;
    };
    assert.equal((await scheduler("Bearer incorrect")).status, 401);
    const concurrent = await Promise.all([scheduler("Bearer " + importSecret), scheduler("Bearer " + importSecret)]);
    assert.deepEqual(concurrent.map(response => response.status), [200, 200]);
    assert.equal((await Promise.all(concurrent.map(response => response.json()))).reduce((sum, item) => sum + item.settled, 0), 1);
    await db.query(`INSERT INTO "EmployeeDriverDay"("employeeId",day,assigned,amount,source,"postedAt")
      VALUES ($1,'2026-01-27',true,5000,'SALES','2026-01-27 12:00:00')`, [registrationEmployees[2]]);
    await scheduler("Bearer " + importSecret);
    assert.deepEqual((await db.query(`SELECT p.amount::text,a.amount::text AS allocation
      FROM "EmployeeCommissionPayment" p JOIN "EmployeeCommissionPaymentAllocation" a ON a."paymentId"=p.id
      WHERE p."employeeId"=$1 AND p.kind='AUTOMATIC' AND a."businessDate"='2026-01-27'`,
      [registrationEmployees[2]])).rows, [{ amount: "5000.00", allocation: "5000.00" }]);
    const lateSaleAfterSettlement = await postSale({ billNumber: "9258", employee: registrationEmployees[2], day: "2026-01-27", quantity: 8 });
    assert.deepEqual((await db.query(`SELECT quantity,"unitCommission"::text,amount::text FROM "EmployeeCommissionSource"
      WHERE "saleItemId" IN (SELECT id FROM "SaleItem" WHERE "saleId"=$1)`, [lateSaleAfterSettlement])).rows,
      [{ quantity: 8, unitCommission: "250.01", amount: "2000.08" }]);
    const untouchedSettlementBalance = await db.query(`SELECT
      (SELECT sum(value) FROM (SELECT amount AS value FROM "EmployeeDriverDay" WHERE "employeeId"=$1 AND day='2026-01-27'
        UNION ALL SELECT amount FROM "EmployeeCommissionSource" WHERE "employeeId"=$1 AND "businessDate"='2026-01-27') AS sources) AS earned,
      (SELECT sum(a.amount) FROM "EmployeeCommissionPaymentAllocation" a JOIN "EmployeeCommissionPayment" p ON p.id=a."paymentId"
        WHERE p."employeeId"=$1 AND a."businessDate"='2026-01-27') paid`, [registrationEmployees[2]]);
    assert.deepEqual(untouchedSettlementBalance.rows, [{ earned: "7000.08", paid: "5000.00" }]);
    await scheduler("Bearer " + importSecret);
    assert.equal((await db.query(`SELECT count(*)::int FROM "EmployeeCommissionPaymentAllocation" a
      JOIN "EmployeeCommissionPayment" p ON p.id=a."paymentId"
      WHERE p."employeeId"=$1 AND a."businessDate"='2026-01-27' AND p.kind='AUTOMATIC'`,
      [registrationEmployees[2]])).rows[0].count, 1);
    const reduceAssumed = await commissionAction("adjustment", "correctCommission", {
      sourceType: "DRIVER", sourceId: registrationEmployees[1] + ":2026-01-20", revision: 0,
      amount: "1500.00", reason: "Synthetic reduction of assumed earnings", requestKey: randomUUID(),
    });
    assert.equal(reduceAssumed.ok, true, reduceAssumed.error);
    const { rows: [assumedAfterReduction] } = await db.query(`SELECT sum(amount)::text AS balance FROM "EmployeeCommissionPayment"
      WHERE "employeeId"=$1`, [registrationEmployees[1]]);
    assert.equal(assumedAfterReduction.balance, "1500.00");
    assert.equal((await db.query(`SELECT count(*)::int FROM "EmployeeCommissionPayment" WHERE "employeeId"=$1 AND kind='CREDIT'`,
      [registrationEmployees[1]])).rows[0].count, 0);
    const increased = await commissionAction("adjustment", "correctCommission", {
      sourceType: "DRIVER", sourceId: registrationEmployees[1] + ":2026-01-20", revision: 1,
      amount: "2500.00", reason: "Synthetic upward adjustment after settlement", requestKey: randomUUID(),
    });
    assert.equal(increased.ok, true, increased.error);
    const lateBackdatedSale = await postSale({ billNumber: "9256", employee: registrationEmployees[1], day: "2026-01-20", quantity: 8 });
    assert.deepEqual((await db.query(`SELECT "businessDate"::text,quantity,"unitCommission"::text,amount::text
      FROM "EmployeeCommissionSource" WHERE "saleItemId" IN (SELECT id FROM "SaleItem" WHERE "saleId"=$1)`, [lateBackdatedSale])).rows,
      [{ businessDate: "2026-01-20", quantity: 8, unitCommission: "250.01", amount: "2000.08" }]);
    const lateSaleCatchUp = await (await scheduler("Bearer " + importSecret)).json();
    assert.equal(lateSaleCatchUp.settled, 0);
    const lateSaleBalance = await db.query(`WITH earnings AS (
      SELECT "businessDate",amount AS value FROM "EmployeeCommissionSource" WHERE "employeeId"=$1
      UNION ALL SELECT "businessDate",amount FROM "EmployeeCollectionCommission" WHERE "employeeId"=$1
      UNION ALL SELECT day,amount FROM "EmployeeDriverDay" WHERE "employeeId"=$1 AND assigned
      UNION ALL SELECT "businessDate",difference FROM "EmployeeCommissionAdjustment" WHERE "employeeId"=$1
    ), payments AS (SELECT a.amount FROM "EmployeeCommissionPaymentAllocation" a JOIN "EmployeeCommissionPayment" p ON p.id=a."paymentId"
      WHERE p."employeeId"=$1 AND a."businessDate"='2026-01-20')
      SELECT (SELECT sum(value) FROM earnings WHERE "businessDate"='2026-01-20')::text AS earned,
        (SELECT sum(amount) FROM payments)::text AS paid`, [registrationEmployees[1]]);
    assert.deepEqual(lateSaleBalance.rows, [{ earned: "4500.08", paid: "1500.00" }]);
    assert.equal((await db.query(`SELECT count(*)::int FROM "EmployeeCommissionPaymentAllocation" a JOIN "EmployeeCommissionPayment" p
      ON p.id=a."paymentId" WHERE p."employeeId"=$1 AND a."businessDate"='2026-01-20' AND p.kind='AUTOMATIC'`,
      [registrationEmployees[1]])).rows[0].count, 1);
    assert.deepEqual((await db.query(`SELECT p.amount::text AS amount,a.amount::text AS allocation FROM "EmployeeCommissionPayment" p
      JOIN "EmployeeCommissionPaymentAllocation" a ON a."paymentId"=p.id
      WHERE p."employeeId"=$1 AND p.kind='AUTOMATIC' AND a."businessDate"='2026-01-20'`,
      [registrationEmployees[1]])).rows, [{ amount: "5000.00", allocation: "5000.00" }]);
    assert.equal((await db.query(`SELECT count(*)::int FROM "EmployeeCommissionPaymentAllocation" a JOIN "EmployeeCommissionPayment" p
      ON p.id=a."paymentId" WHERE p."employeeId"=$1 AND a."businessDate"='2026-01-16' AND p.kind='AUTOMATIC'`,
      [registrationEmployees[0]])).rows[0].count, 0);
    const unwind = await commissionAction("payment", "changeSettlementPolicy", {
      employeeId: registrationEmployees[1], day: "2026-01-20", reason: "Synthetic unpaid exception",
    });
    assert.equal(unwind.ok, true, unwind.error);
    assert.equal((await (await scheduler("Bearer " + importSecret)).json()).settled, 0);
    await db.query('UPDATE "Employee" SET "drivesForCollections"=true WHERE id=$1', [registrationEmployees[2]]);
    const lateCollectionSale = await postSale({ billNumber: "9257", employee: registrationEmployees[2], day: "2026-01-18" });
    const lateCollectionReview = await collectionsAction("reviewCollectionBill", [lateCollectionSale, "2026-01-18"]);
    const lateCollection = await collectionsAction("saveCollections", [{ requestKey: randomUUID(), kind: "INDIVIDUAL", day: "2026-01-18",
      employeeId: registrationEmployees[2], driverDecision: "suggested",
      entries: [{ saleId: lateCollectionSale, amount: "100.00", method: "CASH", notes: "Synthetic late historical receipt",
        revision: lateCollectionReview.revision }] }]);
    assert.equal(lateCollection.success, true, lateCollection.error);
    const historicalDriver = await db.query(`SELECT assigned,amount::text,"postedAt" FROM "EmployeeDriverDay"
      WHERE "employeeId"=$1 AND day='2026-01-18'`, [registrationEmployees[2]]);
    assert.equal(historicalDriver.rows.length, 1);
    assert.deepEqual(historicalDriver.rows.map(row => [row.assigned, row.amount]), [[true, "2050.00"]]);
    const lateCollectionCatchUp = await (await scheduler("Bearer " + importSecret)).json();
    assert.equal(lateCollectionCatchUp.settled, 0);
    assert.deepEqual((await db.query(`SELECT state FROM "EmployeeCommissionDayPolicy" WHERE "employeeId"=$1 AND "businessDate"='2026-01-18'`,
      [registrationEmployees[2]])).rows, [{ state: "REVIEWED" }]);
    assert.equal((await db.query(`SELECT count(*)::int FROM "EmployeeCommissionPaymentAllocation" a JOIN "EmployeeCommissionPayment" p
      ON p.id=a."paymentId" WHERE p."employeeId"=$1 AND a."businessDate"='2026-01-18' AND p.kind='AUTOMATIC'`,
      [registrationEmployees[2]])).rows[0].count, 0);
    assert.equal((await db.query(`SELECT count(*)::int FROM "EmployeeCommissionSource" c JOIN "SaleItem" i ON i.id=c."saleItemId"
      JOIN "Sale" s ON s.id=i."saleId" WHERE s.id=$1 AND c."businessDate"='2026-01-18' AND c."postedAt">'2026-01-19'`,
      [lateCollectionSale])).rows[0].count, 1);
    assert.equal((await db.query(`SELECT count(*)::int FROM "EmployeeCollectionCommission" WHERE "batchId"=$1 AND "postedAt">'2026-01-19'`,
      [lateCollection.id])).rows[0].count, 1);
    assert.ok(historicalDriver.rows[0].postedAt > new Date("2026-01-19T00:00:00Z"));
    console.log("PASS deterministic backdated sale/collection cutoff, upward correction, assumption reversal, activation boundary and catch-up");
    assert.deepEqual((await db.query(`SELECT kind,amount::text,"actualDay" FROM "EmployeeCommissionPayment" p
      WHERE "employeeId"=$1 ORDER BY p.amount DESC`, [registrationEmployees[1]])).rows,
      [{ kind: "AUTOMATIC", amount: "5000.00", actualDay: null }, { kind: "REVERSE_ASSUMPTION", amount: "-1500.00", actualDay: null },
        { kind: "REVERSE_ASSUMPTION", amount: "-3500.00", actualDay: null }]);
    const { rows: [commissionSale] } = await db.query('SELECT id FROM "Sale" WHERE "billNumber"=$1', [fixture.billNumber]);
    const bill = await collectionsAction("reviewCollectionBill", [commissionSale.id, "2026-01-15"]);
    const combinedEvidence = await collectionsAction("saveCollections", [{
      requestKey: randomUUID(), kind: "INDIVIDUAL", day: "2026-01-15", employeeId, driverDecision: "assign",
      entries: [{ saleId: commissionSale.id, amount: "500.00", method: "CASH", notes: "", revision: bill.revision,
        expense: { amount: "100.00", description: "Synthetic report expense" } }],
    }]);
    assert.equal(combinedEvidence.success, true, combinedEvidence.error);
    await db.query(`UPDATE "Employee" SET "drivesForSales"=true,"drivesForCollections"=true WHERE id=ANY($1::text[])`,
      [[registrationEmployees[0], registrationEmployees[1]]]);
    const saleFirstA = await postSale({ billNumber: "9250", employee: registrationEmployees[0], day: "2026-01-25", driverDecision: "suggested" });
    const saleFirstB = await postSale({ billNumber: "9251", employee: registrationEmployees[0], day: "2026-01-25" });
    const saleFirstEntries = await Promise.all([saleFirstA, saleFirstB].map(async saleId => {
      const review = await collectionsAction("reviewCollectionBill", [saleId, "2026-01-25"]);
      return { saleId, amount: "500.00", method: "CASH", notes: "Synthetic Driver acceptance", revision: review.revision };
    }));
    const saleThenBatch = await collectionsAction("saveCollections", [{ requestKey: randomUUID(), kind: "BATCH", day: "2026-01-25",
      employeeId: registrationEmployees[0], driverDecision: "suggested", entries: saleFirstEntries }]);
    assert.equal(saleThenBatch.success, true, saleThenBatch.error);
    const batchFirstA = await postSale({ billNumber: "9252", employee: registrationEmployees[1], day: "2026-01-26" });
    const batchFirstB = await postSale({ billNumber: "9253", employee: registrationEmployees[1], day: "2026-01-26" });
    const batchFirstEntries = await Promise.all([batchFirstA, batchFirstB].map(async saleId => {
      const review = await collectionsAction("reviewCollectionBill", [saleId, "2026-01-26"]);
      return { saleId, amount: "500.00", method: "CASH", notes: "Synthetic Driver acceptance", revision: review.revision };
    }));
    const batchBeforeSale = await collectionsAction("saveCollections", [{ requestKey: randomUUID(), kind: "BATCH", day: "2026-01-26",
      employeeId: registrationEmployees[1], driverDecision: "suggested", entries: batchFirstEntries }]);
    assert.equal(batchBeforeSale.success, true, batchBeforeSale.error);
    await postSale({ billNumber: "9254", employee: registrationEmployees[1], day: "2026-01-26", driverDecision: "suggested" });
    for (const [driverEmployee, driverDay] of [[registrationEmployees[0], "2026-01-25"], [registrationEmployees[1], "2026-01-26"]]) {
      assert.deepEqual((await db.query(`SELECT count(*)::int AS count,sum(amount)::text AS amount FROM "EmployeeDriverDay"
        WHERE "employeeId"=$1 AND day=$2 AND assigned`, [driverEmployee, driverDay])).rows,
        [{ count: 1, amount: "2050.00" }]);
    }
    console.log("PASS Sales/Batch Collections ordering and exactly one Driver earning per employee/day");
    await db.query(`INSERT INTO "EmployeeDriverDay"("employeeId",day,assigned,amount,source,"postedAt") VALUES
      ($1,'2026-01-24',true,1000,'ASSIGNMENT','2026-01-25 12:00:00'),
      ($2,'2026-01-22',true,1000,'ASSIGNMENT','2026-01-22 12:00:00'),
      ($2,'2026-01-23',true,800,'ASSIGNMENT','2026-01-23 12:00:00')`, [employeeId, registrationEmployees[1]]);
    assert.equal((await commissionAction("payment", "changeSettlementPolicy", {
      employeeId: registrationEmployees[1], day: "2026-01-22", reason: "Synthetic confirmed unpaid exception",
    })).ok, true);
    assert.equal((await (await scheduler("Bearer " + importSecret)).json()).settled, 1);
    const settlementBrowser = promisify(execFile)(process.execPath, ["node_modules/@playwright/test/cli.js", "test", "employee-commission-settlement.spec.ts",
      "--output", "test-results/employee-commission-settlement"], {
      timeout: 65_000,
      env: { ...process.env, EMPLOYEE_COMMISSION_E2E: "1", RETURNS_E2E_ORIGIN: origin,
        RETURNS_E2E_STAFF: staffName, RETURNS_E2E_PASSWORD: password,
        PLAYWRIGHT_HTML_OUTPUT_DIR: "playwright-report/employee-commission-settlement" },
    });
    settlementBrowser.child.stdout.pipe(process.stdout);
    settlementBrowser.child.stderr.pipe(process.stderr);
    await settlementBrowser;
    console.log("PASS audited corrections, LKR 1,000 carry-forward, replay, concurrent settlement and reversal");
    const workbookFile = "commission-updates.xlsx";
    const workbookRows = [
      { row: 2, values: ["Commission unknown", "", ""], formula: false },
      { row: 3, values: ["Commission known", "", "0"], formula: false },
    ];
    const workbook = async (name, args, jar = staffLogin.jar) =>
      (await callAction(manifest, "src/app/(app)/sales/product-commissions/workbook-actions.ts", name, args, jar)).value;
    assert.equal((await workbook("previewCommissionWorkbook", [workbookRows, workbookFile], null)).error, "Commission access is required.");
    const duplicate = await workbook("previewCommissionWorkbook", [[...workbookRows, { ...workbookRows[1], row: 4 }], workbookFile]);
    assert.match(duplicate.errors[0].message, /already appears/);
    const preview = await workbook("previewCommissionWorkbook", [workbookRows, workbookFile]);
    assert.equal(preview.errors.length, 0);
    assert.deepEqual(preview.previews.map(row => [row.current, row.proposed]), [["175.25", null], ["250.01", "0.00"]]);
    const args = [workbookRows, workbookFile, preview.token, randomUUID()];
    assert.match((await workbook("confirmCommissionWorkbook", args, adminLogin.jar)).error, /preview expired or the catalogue changed/);
    const committed = await workbook("confirmCommissionWorkbook", args);
    assert.deepEqual(committed, { success: true, changed: 2 });
    assert.deepEqual(await workbook("confirmCommissionWorkbook", args), committed);
    assert.equal((await db.query(`SELECT count(*)::int AS count FROM "InventoryCommand"
      WHERE kind='SALES_COMMISSION_IMPORT'`)).rows[0].count, 1);
    assert.deepEqual(await sources(), expected);
    assert.match(await (await request("/sales/product-commissions/workbook/history", {}, staffLogin.jar)).text(), /commission-updates\.xlsx/);
    console.log("PASS STAFF catalogue corrections, tamper binding, duplicate rejection, replay and historical-rate preservation");
    const targetEmployee = registrationEmployees[2];
    const currentBusinessDay = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Colombo",
      year: "numeric", month: "2-digit", day: "2-digit" }).format();
    await db.query(`INSERT INTO "EmployeeDriverDay"("employeeId",day,assigned,amount,source,"postedAt") VALUES
      ($1,'2026-01-25',true,800,'SALES','2026-01-25 12:00:00'),
      ($1,$2::date,true,20,'SALES',CURRENT_TIMESTAMP)`, [targetEmployee, currentBusinessDay]);
    const manualRace = { ...pay("800.00", "2026-01-25"), employeeId: targetEmployee, targetDay: "2026-01-25" };
    const [scheduledRace, manualResult] = await Promise.all([scheduler("Bearer " + importSecret), record(manualRace)]);
    assert.equal(scheduledRace.status, 200);
    const { rows: [raced] } = await db.query(`SELECT count(*)::int AS count,sum(a.amount)::text AS amount
      FROM "EmployeeCommissionPayment" p JOIN "EmployeeCommissionPaymentAllocation" a ON a."paymentId"=p.id
      WHERE p."employeeId"=$1 AND a."businessDate"='2026-01-25'`, [targetEmployee]);
    assert.deepEqual(raced, { count: 1, amount: "800.00" });
    assert.equal((await db.query(`SELECT count(*)::int AS count
      FROM "EmployeeCommissionDayPolicy" WHERE "businessDate"=$1::date`, [currentBusinessDay])).rows[0].count, 0);
    assert.equal((await scheduledRace.json()).settled + Number(manualResult.ok), 1);
    console.log("PASS scheduler versus manual payment concurrency and no settlement before current day ends");

    const previousBusinessDate = (() => {
      const value = new Date(`${currentBusinessDay}T00:00:00.000Z`);
      value.setUTCDate(value.getUTCDate() - 1);
      return value.toISOString().slice(0, 10);
    })();
    async function correctionRaceFixture(label) {
      const safeLabel = label.toLowerCase().replace(/\s+/g, "-");
      const employeeId = unique(`sale-correction-${safeLabel}-employee`);
      const productId = unique(`sale-correction-${safeLabel}-product`);
      await db.query(`INSERT INTO "Employee" (id,"fullName","isActive","updatedAt") VALUES ($1,$2,true,NOW())`,
        [employeeId, `Correction ${label} Employee`]);
      await db.query(`INSERT INTO "Product" (id,name,price,"stockQuantity","stockInitialized","knownInventoryCost","inventoryCostKnown","isActive","updatedAt")
        VALUES ($1,$2,100,0,false,0,false,true,NOW())`, [productId, `Correction ${label} Product`]);
      const { rows: [uninitializedProduct] } = await db.query(`SELECT "updatedAt" FROM "Product" WHERE id=$1`, [productId]);
      const inventoryInitialization = await callAction(manifest, "src/app/(app)/products/actions.ts", "saveInventory", [{
        kind: "STOCK_INITIALIZATION", key: randomUUID(), productId, variantId: null, quantity: "8", unitCost: "100.00",
        version: uninitializedProduct.updatedAt.toISOString(), day: previousBusinessDate,
        reason: `Attested opening stock and cost for ${label.toLowerCase()} concurrency fixture`,
      }], adminLogin.jar);
      assert.equal(inventoryInitialization.value.success, true, inventoryInitialization.value.error);
      const commissionConfigured = await configure(productId, "5.00", adminLogin.jar);
      assert.equal(commissionConfigured.success, true, commissionConfigured.error);
      const saleForm = await verifiedSaleForm(manifest, staffLogin.jar, { saleDate: previousBusinessDate,
        firstInstallmentDate: "2027-01-15", salesEmployeeId: employeeId, items: [{ productId, productBrandId: null, quantity: 2, unitPrice: "100.00" }] });
      const registered = await callAction(manifest, "src/app/(app)/sales/actions.ts", "createSaleRegistration", [{}, saleForm.form], staffLogin.jar);
      assert.ok(registered.response.headers.get("x-action-redirect"), registered.value?.error);
      const { rows: [sale] } = await db.query(`SELECT s.id,s."updatedAt",i.id AS "itemId" FROM "Sale" s
        JOIN "SaleItem" i ON i."saleId"=s.id AND i."productId"=$2 WHERE s."billNumber"=$1`, [saleForm.billNumber, productId]);
      assert.ok(sale);
      if (label === "Settlement Race") {
        await db.query("SET session_replication_role=replica");
        try {
          await db.query(`UPDATE "EmployeeCommissionSource" SET "postedAt"=$1::date + interval '12 hours' WHERE "saleItemId"=$2`,
            [previousBusinessDate, sale.itemId]);
        } finally {
          await db.query("SET session_replication_role=origin");
        }
      }
      const draft = { saleId: sale.id, requestKey: randomUUID(), reason: `Correct ${label.toLowerCase()} sale quantity from the signed order`,
        expectedUpdatedAt: sale.updatedAt.toISOString(), salesEmployeeId: employeeId, inventoryRecordingErrorConfirmed: false,
        lines: [{ saleItemId: sale.itemId, productId, productBrandId: null, quantity: 3, unitPrice: "100.00" }],
        monthlyAmount: "100.00", firstDueDate: "2027-01-15" };
      const review = await callAction(manifest, "src/app/(app)/sales/management-actions.ts", "reviewSaleFinancialCorrection", [draft], adminLogin.jar);
      assert.equal(review.value.success, true, review.value.error);
      return { employeeId, productId, saleId: sale.id, itemId: sale.itemId, draft, review: review.value.value };
    }

    const paymentRace = await correctionRaceFixture("Payment Race");
    const paymentPlan = (await callAction(manifest, "src/app/(app)/employees/commissions/payment-actions.ts", "previewCommissionPayment",
      [paymentRace.employeeId, currentBusinessDay, "10.00", previousBusinessDate], adminLogin.jar)).value;
    assert.equal(paymentPlan.ok, true, paymentPlan.error);
    const paymentRaceRequest = { employeeId: paymentRace.employeeId, actualDay: currentBusinessDay, targetDay: previousBusinessDate,
      amount: "10.00", requestKey: randomUUID(), reviewedPlan: paymentPlan.key };
    const [paymentCorrection, commissionPayment] = await Promise.all([
      callAction(manifest, "src/app/(app)/sales/management-actions.ts", "applySaleFinancialCorrection",
        [paymentRace.draft, paymentRace.review.stateDigest, paymentRace.review.payloadDigest], adminLogin.jar),
      record(paymentRaceRequest),
    ]);
    assert.equal(paymentCorrection.value.success, true, paymentCorrection.value.error);
    assert.ok(commissionPayment.ok || /Balances changed after review/.test(commissionPayment.error ?? ""));
    const paymentRaceState = (await db.query(`SELECT s."totalAmount"::text AS total,i.quantity,
      (SELECT sum(c.amount)::text FROM "EmployeeCommissionSource" c WHERE c."employeeId"=$3) AS base_entitlement,
      (SELECT COALESCE(sum(a.difference),0)::text FROM "EmployeeCommissionAdjustment" a WHERE a."employeeId"=$3) AS adjustment,
      (SELECT COALESCE(sum(a.amount),0)::text FROM "EmployeeCommissionPaymentAllocation" a JOIN "EmployeeCommissionPayment" p ON p.id=a."paymentId" WHERE p."employeeId"=$3) AS paid,
      (SELECT count(*)::int FROM "SaleCorrection" c WHERE c."saleId"=s.id) AS corrections
      FROM "Sale" s JOIN "SaleItem" i ON i.id=$2 WHERE s.id=$1`, [paymentRace.saleId, paymentRace.itemId, paymentRace.employeeId])).rows[0];
    assert.deepEqual(paymentRaceState, { total: "300.00", quantity: 3, base_entitlement: "10.00", adjustment: "5.00",
      paid: commissionPayment.ok ? "10.00" : "0.00", corrections: 1 });
    console.log(`PASS Financial Sale Correction versus actual commission payment race: ${commissionPayment.ok ? "payment committed first and remained allocated" : "stale payment plan rejected"}; corrected entitlement and paid balance reconciled`);

    const settlementRace = await correctionRaceFixture("Settlement Race");
    await db.query(`UPDATE "EmployeeCommissionSettings" SET "automaticSettlement"=true,"settlementActivation"=$1::date WHERE id=1`, [previousBusinessDate]);
    const [settlementCorrection, settlementResponse] = await Promise.all([
      callAction(manifest, "src/app/(app)/sales/management-actions.ts", "applySaleFinancialCorrection",
        [settlementRace.draft, settlementRace.review.stateDigest, settlementRace.review.payloadDigest], adminLogin.jar),
      scheduler("Bearer " + importSecret),
    ]);
    assert.equal(settlementCorrection.value.success, true, settlementCorrection.value.error);
    assert.equal(settlementResponse.status, 200);
    const settlementRaceJob = await settlementResponse.json();
    assert.ok(Number.isInteger(settlementRaceJob.settled));
    const settlementRaceState = (await db.query(`SELECT s."totalAmount"::text AS total,i.quantity,
      (SELECT sum(c.amount)::text FROM "EmployeeCommissionSource" c WHERE c."employeeId"=$3) AS base_entitlement,
      (SELECT COALESCE(sum(a.difference),0)::text FROM "EmployeeCommissionAdjustment" a WHERE a."employeeId"=$3) AS adjustment,
      (SELECT COALESCE(sum(a.amount),0)::text FROM "EmployeeCommissionPaymentAllocation" a JOIN "EmployeeCommissionPayment" p ON p.id=a."paymentId" WHERE p."employeeId"=$3) AS settled,
      (SELECT count(*)::int FROM "SaleCorrection" c WHERE c."saleId"=s.id) AS corrections
      FROM "Sale" s JOIN "SaleItem" i ON i.id=$2 WHERE s.id=$1`, [settlementRace.saleId, settlementRace.itemId, settlementRace.employeeId])).rows[0];
    assert.equal(settlementRaceState.total, "300.00");
    assert.equal(settlementRaceState.quantity, 3);
    assert.equal(settlementRaceState.base_entitlement, "10.00");
    assert.equal(settlementRaceState.adjustment, "5.00");
    assert.equal(settlementRaceState.corrections, 1);
    assert.equal(settlementRaceState.settled, "10.00");
    assert.equal((await db.query(`SELECT count(*)::int FROM "EmployeeCommissionPayment" WHERE "employeeId"=$1 AND kind='AUTOMATIC'`,
      [settlementRace.employeeId])).rows[0].count, 1);
    console.log(`PASS Financial Sale Correction versus automatic commission settlement race: settled ${settlementRaceState.settled}; adjusted entitlement and unique settlement persisted`);
    console.log("PASS exact posting-time sales commissions, unknown and zero distinction, staff configuration, and replay invariants");
    finishStages();
    return;
  }
  if (tableReview) {
    startStage("Shared table and brand regression", 210_000);
    await prepareCollections(db, adminId);
    await seedEmployeeCollections({ db, staff: staffLogin.jar, invoke: (name, args, jar) =>
      callAction(manifest, "src/app/(app)/collections/actions.ts", name, args, jar) });
    const inventory = async (command, jar = adminLogin.jar) => (await callAction(manifest, "src/app/(app)/products/actions.ts",
      "saveInventory", [{ key: randomUUID(), ...command }], jar)).value;
    await db.query(`INSERT INTO "Brand" (id,name,"updatedAt") VALUES ('table-brand-existing','Table Existing',NOW()),
      ('table-brand-choice','Table Replacement',NOW()),('table-brand-other','Table Stocked',NOW()),
      ('table-brand-future','Table Future',NOW());
      INSERT INTO "ProductCategory" (id,name,"updatedAt") VALUES ('table-category','Catalogue fixtures',NOW());
      INSERT INTO "Product" (id,name,price,"categoryId","updatedAt")
      SELECT 'table-fixture-'||n,'Fixture catalogue '||lpad(n::text,3,'0'),1200,
        CASE WHEN n <= 5 THEN 'table-category' END,NOW() FROM generate_series(1,123) n ORDER BY n;`);
    await db.query(`INSERT INTO "InventoryCommand"(id,"actorId",key,digest,kind,filename,result)
      VALUES ('table-import',$1,$2,repeat('0',64),'PRODUCT_IMPORT','synthetic-catalogue.xlsx',
        '{"products":123,"variants":0,"units":0,"rows":123}')`, [adminId, randomUUID()]);
    const registered = await inventory({ kind:"REGISTER",product:{ name:"Editable variant example", categoryId:"",variants:[
      {brandId:"table-brand-existing",price:"7500",buyingPrice:"3000",quantity:"0",threshold:"2"},
      {brandId:"table-brand-other",price:"7000",buyingPrice:"3000",quantity:"5",threshold:"3"},
    ]}});
    assert.equal(registered?.success, true, registered?.error);
    const productId = registered.result.productId;
    const variants = async () => (await db.query(`SELECT id,"brandId","stockQuantity","knownInventoryCost"::text AS cost,
      price::text,"updatedAt" FROM "ProductBrand" WHERE "productId"=$1 ORDER BY "stockQuantity"`, [productId])).rows;
    const [unused, stocked] = await variants();
    const input = { kind:"ITEM",productId,variantId:unused.id,version:unused.updatedAt.toISOString(),
      price:"7500",threshold:"2",active:true,reason:"Synthetic verified label correction",brandId:"table-brand-choice" };
    assert.equal((await inventory(input, staffLogin.jar)).success, false);
    assert.match((await inventory({ ...input, brandId:"table-brand-other" })).error, /already has/);
    assert.match((await inventory({ ...input, variantId:stocked.id, version:stocked.updatedAt.toISOString() })).error, /stock or operational history/);
    const amended = await inventory(input);
    assert.equal(amended?.success,true,amended?.error);
    const [corrected, unchanged] = await variants();
    assert.equal(corrected.brandId, "table-brand-choice");
    assert.equal(corrected.stockQuantity, unused.stockQuantity);
    assert.equal(corrected.cost, unused.cost);
    assert.equal(corrected.price, unused.price);
    assert.deepEqual(unchanged, stocked);
    assert.match((await inventory(input)).error,/changed/);
    assert.equal((await db.query(`SELECT count(*)::int AS n FROM "AuditLog" WHERE "entityId"=$1 AND action='PRODUCT_BRAND_CORRECTED'
      AND "beforeData"->>'brandId'='table-brand-existing' AND "afterData"->>'brandId'='table-brand-choice'`,[productId])).rows[0].n,1);
    await db.query(`INSERT INTO "SaleItem"(id,"saleId","productId","productBrandId","productName",quantity,"unitPrice","lineTotal")
      VALUES ('table-historical-sale-item','collection-sale-1',$1,$2,'Historical synthetic identity',1,7500,7500)`,[productId,corrected.id]);
    assert.match((await inventory({...input,version:corrected.updatedAt.toISOString(),brandId:"table-brand-future"})).error,/stock or operational history/);
    assert.equal((await variants())[0].brandId,"table-brand-choice");
    assert.equal((await db.query('SELECT "productName" FROM "SaleItem" WHERE id=$1',["table-historical-sale-item"])).rows[0].productName,"Historical synthetic identity");
    const browserFixture = await inventory({ kind:"REGISTER",product:{name:"Browser variant example",categoryId:"",variants:[
      {brandId:"table-brand-existing",price:"4500",quantity:"0",threshold:"0"},
      {brandId:"table-brand-other",price:"5000",quantity:"5",threshold:"0"},
    ]}});
    assert.equal(browserFixture.success,true);
    console.log("PASS authorized correction, duplicate/stale/stocked/historical rejection, preserved valuation and sale evidence");
    const browser = promisify(execFile)(process.execPath, ["node_modules/@playwright/test/cli.js", "test", "shared-table.spec.ts",
      "--output", ".vehicle-final-ui-consistency-test-output/shared-component-regression"], {
      env:{...process.env, RETURNS_E2E_ORIGIN:origin, RETURNS_E2E_ADMIN:adminName, RETURNS_E2E_PASSWORD:password,
        SHARED_TABLE_E2E:"1", SHARED_TABLE_PRODUCT:browserFixture.result.productId,
        PLAYWRIGHT_HTML_OUTPUT_DIR:"playwright-report/shared-table" }, timeout:195_000,
    });
    browser.child.stdout.pipe(process.stdout);
    browser.child.stderr.pipe(process.stderr);
    await browser;
    finishStages();
    return;
  }
  if (cleanupCutover) {
    startStage("authenticated post-cleanup operations", 90_000);
    const preserved = await signIn("synthetic_admin", password);
    assert.equal((await session(preserved.jar)).user.role, "ADMIN");
    const dashboard = await request("/dashboard", {}, adminLogin.jar);
    assert.equal(dashboard.status, 200);
    assert.match(await dashboard.text(), /No collections yet/);
    const sales = (name, args, jar = staffLogin.jar) => callAction(manifest, "src/app/(app)/sales/actions.ts", name, args, jar);
    const products = (name, args) => callAction(manifest, "src/app/(app)/products/actions.ts", name, args, adminLogin.jar);
    const collections = (name, args) => callAction(manifest, "src/app/(app)/collections/actions.ts", name, args, staffLogin.jar);
    const template = await request("/products/export?scope=template", {}, adminLogin.jar);
    assert.equal(template.status, 200);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(Buffer.from(await template.arrayBuffer()));
    const sheet = workbook.worksheets[0];
    sheet.getRow(2).values = ["Cutover product", "", "Cutover category", "500", "1000", "3", "1"];
    const uploaded = new ExcelJS.Workbook();
    await uploaded.xlsx.load(await workbook.xlsx.writeBuffer());
    const values = Array.from({ length: 7 }, (_, i) => uploaded.worksheets[0].getRow(2).getCell(i + 1).text);
    const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Colombo", dateStyle: "short" }).format(new Date());
    assert.match(day, /^\d{4}-\d{2}-\d{2}$/);
    const input = { kind: "PRODUCT_IMPORT", filename: "disposable-cutover.xlsx", day, rows: [{ row: 2, values, formula: false }] };
    const preview = (await products("previewProductImport", [input])).value;
    assert.equal(preview?.success, true);
    assert.equal((await products("confirmProductImport", [input, preview.token, randomUUID()])).value?.success, true);
    const { rows: [product] } = await db.query('SELECT id,"stockQuantity","knownInventoryCost"::text AS cost FROM "Product"');
    assert.equal(product.stockQuantity, 3);
    assert.equal(product.cost, "1500.00");
    const profile = new FormData();
    profile.set("fullName", "Cutover employee");
    profile.set("nic", "199956789012");
    profile.set("mobile", "0715567004");
    profile.set("address", "Synthetic cutover address");
    profile.set("joiningDate", "2024-01-01");
    const employee = (await callAction(manifest, "src/app/(app)/employees/actions.ts", "saveEmployee", [profile], adminLogin.jar)).value;
    assert.equal(employee?.ok, true);
    const salePage = await request("/sales/new", {}, staffLogin.jar);
    assert.match(await salePage.text(), /Cutover employee/);
    for (const route of ["/collections?mode=record", "/collections/batch"]) {
      const collectionPage = await request(route, {}, staffLogin.jar);
      assert.match(await collectionPage.text(), /Cutover employee/);
    }
    const fixture = await verifiedSaleForm(manifest, staffLogin.jar, {
      billNumber: "9201", saleDate: "2026-01-15", firstInstallmentDate: "2026-02-15",
      monthlyInstallmentAmount: "100", items: [{ productId: product.id, productBrandId: null, quantity: 1, unitPrice: "1000" }],
    });
    fixture.form.set("salesEmployeeId", employee.id);
    const registered = await sales("createSaleRegistration", [{}, fixture.form]);
    assert.ok(registered.response.headers.get("x-action-redirect"), registered.value?.error);
    const { rows: [sale] } = await db.query('SELECT id,"salesEmployeeId" FROM "Sale" WHERE "billNumber"=$1', [fixture.billNumber]);
    assert.equal(sale.salesEmployeeId, employee.id);
    for (const kind of ["INDIVIDUAL", "BATCH"]) {
      const review = (await collections("reviewCollectionBill", [sale.id, day])).value;
      const saved = (await collections("saveCollections", [{ kind, requestKey: randomUUID(), day,
        employeeId: employee.id, entries: [{ saleId: sale.id, amount: "25.00", notes: "", method: "CASH", revision: review.revision }],
      }])).value;
      assert.equal(saved?.success, true);
    }
    assert.deepEqual((await db.query('SELECT count(*) AS n, sum(amount)::text AS total FROM "Payment" WHERE "collectedById"=$1', [employee.id])).rows,
      [{ n: "2", total: "50.00" }]);
    await assert.rejects(db.query('UPDATE "Product" SET "stockQuantity"=999 WHERE id=$1', [product.id]), { code: "23514" });
    finishStages();
    return;
  }
  if (employeeReview) {
    startStage("Authenticated employee management", 210_000);
    const artifacts = "employees-navigation/" + (employeeDev ? "development" : "production");
    await prepareCollections(db, adminId);
    if (!employeeDev) {
      await seedEmployeeCollections({ db, staff: staffLogin.jar,
        invoke: (name, args, jar) => callAction(manifest, "src/app/(app)/collections/actions.ts", name, args, jar) });
      await verifyEmployees({ db, request, admin: adminLogin.jar, adminId, staff: staffLogin.jar,
        invoke: (name, args, jar) => callAction(manifest, "src/app/(app)/employees/actions.ts", name, args, jar),
        invokeCommission: (name, args, jar) => callAction(manifest,
          "src/app/(app)/employees/commissions/adjustment-actions.ts", name, args, jar) });
    }
    const browser = promisify(execFile)(process.execPath, ["node_modules/@playwright/test/cli.js", "test", "employees.spec.ts",
      ...(process.argv.includes("--scroll-review") ? ["--grep", "extended authenticated navigation|scroll ownership survives overlay close"] : []), "--output", "test-results/" + artifacts], {
      env: { ...process.env, RETURNS_E2E_ORIGIN: origin, RETURNS_E2E_ADMIN: adminName, RETURNS_E2E_STAFF: staffName,
        RETURNS_E2E_PASSWORD: password, EMPLOYEE_E2E: "1", EMPLOYEE_POSTED_FIXTURE: employeeDev ? "" : "1",
        PLAYWRIGHT_HTML_OUTPUT_DIR: "playwright-report/" + artifacts }, timeout: 195_000,
    });
    browser.child.stdout.pipe(process.stdout);
    browser.child.stderr.pipe(process.stderr);
    await browser;
    assert.equal(employeeRenderingWarnings, 0);
    assert.equal(cryptoPrerenderWarnings, 0);
    assert.equal(reactKeyWarnings, 0);
    assert.equal(pgOverlapWarnings, 0);
    finishStages();
    return;
  }
  async function overlapInventoryWrites({ triggerTable, field, target, first, second }) {
    const blocker = new Client({ connectionString: testUrl.toString() });
    await blocker.connect();
    const pending = [];
    const waitFor = async (sql) => {
      const deadline = Date.now() + 4_000;
      do {
        if ((await db.query(sql)).rows[0].ready) return;
        await new Promise(resolve => setTimeout(resolve, 25));
      } while (Date.now() < deadline);
      throw new Error("The expected PostgreSQL transaction did not reach its lock.");
    };
    try {
      await db.query(`CREATE FUNCTION inventory_test_gate() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
          IF NEW.id=TG_ARGV[0] THEN PERFORM pg_advisory_xact_lock(7112,333); END IF;
          RETURN NEW;
        END $$;
        CREATE TRIGGER inventory_test_gate AFTER UPDATE OF "${field}" ON "${triggerTable}"
          FOR EACH ROW EXECUTE FUNCTION inventory_test_gate('${target.replaceAll("'", "''")}')`);
      await blocker.query("BEGIN; SELECT pg_advisory_xact_lock(7112,333)");
      pending.push(first());
      await waitFor(`SELECT EXISTS(SELECT 1 FROM pg_locks WHERE locktype='advisory'
        AND classid=7112 AND objid=333 AND NOT granted) ready`);
      pending.push(second());
      await waitFor(`SELECT EXISTS(SELECT 1 FROM pg_locks waiting
        JOIN pg_stat_activity activity ON waiting.pid=ANY(pg_blocking_pids(activity.pid))
        WHERE waiting.locktype='advisory' AND waiting.classid=7112 AND waiting.objid=333
        AND NOT waiting.granted) ready`);
      await blocker.query("COMMIT");
      return await Promise.all(pending);
    } finally {
      await blocker.end();
      await Promise.allSettled(pending);
      await db.query(`DROP TRIGGER IF EXISTS inventory_test_gate ON "${triggerTable}"; DROP FUNCTION IF EXISTS inventory_test_gate();`);
    }
  }
  if (inventoryReview) {
    async function lifecycleSafety({ table, target, stockTable, stockId, firstSale, sale, deactivate }) {
      const results = await overlapInventoryWrites({
        triggerTable: firstSale ? stockTable : table, field: firstSale ? "stockQuantity" : "isActive",
        target: firstSale ? stockId : target, first: firstSale ? sale : deactivate, second: firstSale ? deactivate : sale,
      });
      if (!firstSale) return results.reverse();
      if (results[1].value.success) return results;
      // The sale may change the stock row version while deactivation is waiting.
      assert.match(results[1].value.error, /changed|refresh/i);
      return [results[0], await deactivate()];
    }
    startStage("Authenticated Products and Inventory workflows", 235_000);
    async function restoreCostExample(bill, deferred = false) {
      const action = async (name, input, jar = adminLogin.jar) => {
        const { response, value } = await callAction(manifest, "src/app/(app)/sales/management-actions.ts", name, [input], jar);
        assert.equal(response.status, 200, name);
        assert.equal(value.success, true, `${name}: ${JSON.stringify(value)}`);
        return value;
      };
      const { rows: [sale] } = await db.query(`SELECT s.id,s."updatedAt",i.id AS "saleItemId"
        FROM "Sale" s JOIN "SaleItem" i ON i."saleId"=s.id WHERE s."billNumber"=$1`, [bill]);
      const cancellation = await action("requestSaleCancellation", {saleId:sale.id, reason:"Synthetic valuation verification",
        originalUpdatedAt:sale.updatedAt.toISOString()});
      const scope = {saleId:sale.id,cancellationId:cancellation.cancellationId};
      const version = async () => (await db.query(`SELECT "updatedAt" FROM "SaleCancellation" WHERE id=$1`,
        [scope.cancellationId])).rows[0].updatedAt.toISOString();
      for (const name of ["approveSaleCancellation","beginSaleCancellationSettlement"]) {
        await action(name, {...scope, originalUpdatedAt: await version()});
      }
      const state = {...scope,expectedCancellationUpdatedAt:await version()};
      const draft = await action("createDraftSaleReturnPlan",{...state,saleItemId:sale.saleItemId,type:"RETURN_EXPECTED",quantity:3,idempotencyKey:randomUUID()});
      const { rows: [review] } = await db.query(`SELECT "updatedAt" FROM "SaleReturnPlanItem" WHERE id=$1`,[draft.planId]);
      await action("confirmSaleReturnPlan",{...state,planId:draft.planId,expectedPlanUpdatedAt:review.updatedAt.toISOString()});
      const receipt = await action("recordSaleReturnReceipt",{...state,items:[{saleItemId:sale.saleItemId,quantity:3}],idempotencyKey:randomUUID()});
      const { rows: [received] } = await db.query(`SELECT id FROM "SaleReturnReceiptItem" WHERE "receiptId"=$1`,[receipt.receiptId]);
      const inspection = await action("recordSaleReturnInspection",{...state,idempotencyKey:randomUUID(),
        items:[1,2].map(quantity => ({receiptItemId:received.id,quantity,outcome:"RESTOCKABLE",conditionFinding:"Synthetic undamaged goods"}))});
      const { rows: inspected } = await db.query(`SELECT id,quantity FROM "SaleReturnInspectionItem" WHERE "inspectionId"=$1 ORDER BY quantity`,[inspection.inspectionId]);
      if (deferred) {
        const args = [{ ...state, inspectionItemId: inspected[0].id, idempotencyKey: randomUUID() }];
        const result = await callAction(manifest, "src/app/(app)/sales/management-actions.ts", "confirmInspectedSaleReturnDisposition", args, adminLogin.jar);
        assert.equal(result.value.success, false);
        assert.equal(result.value.code, "NO_ORIGINAL_STOCK_DEDUCTION");
        assert.equal((await db.query('SELECT count(*) FROM "InventoryMovement" WHERE "saleItemId"=$1', [sale.saleItemId])).rows[0].count, "0");
        return;
      }
      for (const item of inspected) {
        const disposition = await action("confirmInspectedSaleReturnDisposition",{...state,inspectionItemId:item.id,idempotencyKey:randomUUID()});
        const staffApproval = item.quantity === 1;
        const restored = await action("restoreSaleReturnStock",{...state,dispositionIds:[disposition.dispositionId],idempotencyKey:randomUUID(),
          reason:"Synthetic original-cost restoration", ...(staffApproval ? {adminPassword:password} : {})},
        staffApproval ? staffLogin.jar : adminLogin.jar);
        assert.equal(Object.hasOwn(restored, "movementCost"), false);
        const { rows: [movement] } = await db.query(`SELECT "movementCost"::text AS cost FROM "InventoryMovement" WHERE id=$1`,[restored.movementIds[0]]);
        assert.equal(movement.cost, item.quantity === 1 ? "88333.33" : "176666.67");
      }
      const staffReturns = await request(`/sales/${sale.id}/cancel`, {}, staffLogin.jar);
      assert.equal(staffReturns.status, 200);
      assert.equal(/\b(?:movementCost|purchaseUnitCost|knownInventoryCost|originalGrossProfit)\b/.test(await staffReturns.text()), false);
      console.log("PASS authenticated original-cost restoration in two commits (88333.33 and 176666.67)");
    }
    if (deferredInventory) {
      if (!inventoryDev) await verifyDeferredInventory({ db, admin: adminLogin.jar, staff: staffLogin.jar,
        inventory: (name, args, jar) => callAction(manifest, "src/app/(app)/products/actions.ts", name, args, jar),
        catalogue: (name, args, jar) => callAction(manifest, "src/app/(app)/sales/catalogue-actions.ts", name, args, jar),
        prepareSale: async (productId, quantity) => {
          const fixture = await verifiedSaleForm(manifest, staffLogin.jar, { items: [{ productId, productBrandId: null, quantity, unitPrice: "10500" }], advancePayment: String(10500 * quantity) });
          return { bill: fixture.billNumber, post: () => callAction(manifest, "src/app/(app)/sales/actions.ts", "createSaleRegistration", [{}, fixture.form], staffLogin.jar) };
        },
        readSale: (id, jar) => callAction(manifest, "src/app/(app)/sales/actions.ts", "getRecentSaleDetails", [id], jar),
        request: (path, jar) => request(path, {}, jar), restoreExample: restoreCostExample, overlapWrites: overlapInventoryWrites,
      });
      if (!process.argv.includes("--inventory-backend-only")) {
        const mode = inventoryDev ? "development" : "production";
        const browser = promisify(execFile)(process.execPath, ["node_modules/@playwright/test/cli.js", "test", "deferred-inventory.spec.ts",
          "--output", "test-results/deferred-inventory/" + mode], {
          env: {...process.env, RETURNS_E2E_ORIGIN: origin, RETURNS_E2E_ADMIN: adminName,
            RETURNS_E2E_STAFF: staffName, RETURNS_E2E_PASSWORD: password, DEFERRED_INVENTORY_E2E: "1",
            PLAYWRIGHT_HTML_OUTPUT_DIR: "playwright-report/deferred-inventory/" + mode }, timeout: 195_000,
        });
        browser.child.stdout.pipe(process.stdout);
        browser.child.stderr.pipe(process.stderr);
        await browser;
      }
      assert.equal(pgOverlapWarnings, 0);
      assert.equal(reactKeyWarnings, 0);
      finishStages();
      return;
    }
    if (!inventoryDev) await verifyProductInventory({ db, admin: adminLogin.jar, staff: staffLogin.jar,
      actions: (name, args, jar) => callAction(manifest, "src/app/(app)/products/actions.ts", name, args, jar),
      prepareSale: async (productId, productBrandId, quantity, unitPrice = "800") => {
        const fixture = await verifiedSaleForm(manifest, staffLogin.jar, { items: [{ productId, productBrandId, quantity, unitPrice }],
          advancePayment: String(Number(unitPrice) * quantity), monthlyInstallmentAmount: "0" });
        return { bill: fixture.billNumber, post: () => callAction(manifest, "src/app/(app)/sales/actions.ts",
          "createSaleRegistration", [{}, fixture.form], staffLogin.jar) };
      },
      fetchExport: (path, jar) => request(path, {}, jar), day: "2024-02-01",
      restoreCostExample,
      readSale: id => callAction(manifest, "src/app/(app)/sales/actions.ts", "getRecentSaleDetails", [id], staffLogin.jar),
      lifecycleSafety: inventorySafety ? lifecycleSafety : undefined });
    if (!inventoryDev && process.argv.includes("--inventory-backend-only")) {
      assert.equal(pgOverlapWarnings, 0);
      finishStages();
      return;
    }
    await db.query(`INSERT INTO "Brand"(id,name,"updatedAt") VALUES
      ('visual-inventory-brand-a','Visual Brand A',NOW()),('visual-inventory-brand-b','Visual Brand B',NOW());
      INSERT INTO "ProductCategory"(id,name,"updatedAt") VALUES ('visual-inventory-category','Visual Category',NOW());
      INSERT INTO "Product"(id,name,"categoryId",price,"stockQuantity","lowStockThreshold","updatedAt")
      SELECT 'visual-inventory-'||n,'Visual Item '||lpad(n::text,2,'0'),'visual-inventory-category',1000,
        CASE WHEN n=22 THEN 0 ELSE 4 END, CASE WHEN n=21 THEN 4 ELSE 0 END,NOW() FROM generate_series(1,22) n;`);
    if (inventoryDev) {
      await db.query(`
        WITH reviewed AS (
          INSERT INTO "InventoryCommand"(id,"actorId",key,digest,kind,result)
          SELECT 'dev-cost-'||p.id,$1,gen_random_uuid(),'synthetic','COST_INITIALIZATION',
            jsonb_build_object('productId',p.id,'initialization',
              jsonb_build_object('stock',p."stockQuantity",'previousKnownCost',0,'resultingKnownCost',p."stockQuantity"*650))
          FROM "Product" p WHERE p.id LIKE 'visual-inventory-%' AND p."stockQuantity">0
          RETURNING result
        )
        UPDATE "Product" p SET "knownInventoryCost"=p."stockQuantity"*650, "inventoryCostKnown"=true
        FROM reviewed WHERE p.id=reviewed.result->>'productId'
      `, [adminId]);
    } else if (!inventorySafety) {
      const fixtures = await db.query(`SELECT id,"updatedAt" FROM "Product" WHERE id LIKE 'visual-inventory-%' AND "stockQuantity" > 0 ORDER BY id`);
      for (const { id, updatedAt } of fixtures.rows) {
        const initialized = await callAction(manifest, "src/app/(app)/products/actions.ts", "saveInventory", [{
          kind: "COST_INITIALIZATION", key: randomUUID(), productId: id, variantId: null, stock: 4,
          version: updatedAt.toISOString(), declaredCost: "650", reason: "Synthetic opening cost evidence", attested: true,
        }], adminLogin.jar);
        assert.equal(initialized.value.success, true, JSON.stringify(initialized.value));
      }
    }
    if (inventorySafety) await db.query(`UPDATE "Product" SET "isActive"=false WHERE id='visual-inventory-22'`);
    const inventorySnapshot = async () => (await db.query(`SELECT
      (SELECT jsonb_agg(to_jsonb(p) ORDER BY id) FROM "Product" p) products,
      (SELECT jsonb_agg(to_jsonb(v) ORDER BY id) FROM "ProductBrand" v) variants,
      (SELECT jsonb_agg(to_jsonb(m) ORDER BY id) FROM "InventoryMovement" m) movements,
      (SELECT jsonb_agg(to_jsonb(c) ORDER BY id) FROM "InventoryCommand" c) commands,
      (SELECT jsonb_agg(to_jsonb(b) ORDER BY id) FROM "Brand" b) brands,
      (SELECT jsonb_agg(to_jsonb(c) ORDER BY id) FROM "ProductCategory" c) categories`)).rows[0];
    const beforeUploads = inventorySafety ? await inventorySnapshot() : null;
    const inventoryConsistency = process.argv.includes("--inventory-consistency");
    const inventoryPolish = process.argv.includes("--inventory-final-polish");
    if (inventoryPolish) await db.query(`
      INSERT INTO "Product"(id,name,price,"stockQuantity","categoryId","updatedAt")
      VALUES ('polish-washer','Visual Washer',700,99,'visual-inventory-category',NOW());
      INSERT INTO "ProductBrand"(id,"productId","brandId",price,"stockQuantity","lowStockThreshold","isActive","updatedAt")
      VALUES ('polish-variant-a','polish-washer','visual-inventory-brand-a',750,3,3,true,NOW()),
        ('polish-variant-b','polish-washer','visual-inventory-brand-b',950,7,0,false,NOW());
    `);
    const costReview = process.argv.includes("--inventory-cost-review");
    const contextualReview = process.argv.includes("--inventory-contextual-review");
    if (costReview) await db.query(`INSERT INTO "Product"(id,name,price,"stockQuantity","updatedAt")
      VALUES ('visual-inventory-legacy','Visual Unknown Cost',75000,12,now())`);
    const costReviewBill = costReview && !inventoryDev ? (await db.query(`
      SELECT s."billNumber" FROM "Sale" s JOIN "SaleItem" i ON i."saleId"=s.id
      WHERE i."productName"='Competing Sales Item' ORDER BY s.id LIMIT 1
    `)).rows[0]?.billNumber : undefined;
    const inventoryRegression = process.argv.includes("--inventory-core-regression");
    const inventoryArtifacts = contextualReview ? "products-cost-ui-consistency" : costReview ? "products-cost-pricing" : inventoryPolish ? "products-final-polish" : inventoryConsistency ? "products-ui-consistency" : inventoryRegression ? "products-core-regression" :
      process.argv.includes("--inventory-visual") ? "products-visual-refinement" : "products-inventory-management";
    const artifacts = inventorySafety ? "inventory-targeted-safety" : inventoryArtifacts + "/" + (inventoryDev ? "development" : "production");
    const inventorySpec = contextualReview ? "products-contextual-actions.spec.ts" : inventoryPolish ? "products-final-polish.spec.ts" : inventoryConsistency ? "products-ui-consistency.spec.ts" : inventorySafety ? "inventory-malformed.spec.ts" : "product-inventory.spec.ts";
    const inventoryOutput = contextualReview ? ".vehicle-final-ui-consistency-test-output/inventory-contextual-regression" : `test-results/${artifacts}`;
    const inventoryReport = contextualReview ? "playwright-report/vehicle-final-ui-consistency/inventory-contextual-regression" : `playwright-report/${artifacts}`;
    execFileSync(process.execPath, ["node_modules/@playwright/test/cli.js", "test", inventorySpec, "--output", inventoryOutput], {
      env: { ...process.env, RETURNS_E2E_ORIGIN: origin, RETURNS_E2E_ADMIN: adminName, RETURNS_E2E_STAFF: staffName,
        RETURNS_E2E_PASSWORD: password, INVENTORY_E2E: "1", INVENTORY_DEV_MODE: String(inventoryDev),
        INVENTORY_REGRESSION: inventoryRegression ? "1" : "", INVENTORY_COST_REVIEW: costReview ? "1" : "",
        INVENTORY_COST_REVIEW_BILL: costReviewBill ?? "", PLAYWRIGHT_HTML_OUTPUT_DIR: inventoryReport },
      stdio: "inherit", timeout: 195_000,
    });
    if (beforeUploads) assert.deepEqual(await inventorySnapshot(), beforeUploads);
    assert.equal(pgOverlapWarnings, 0);
    assert.equal(reactKeyWarnings, 0);
    finishStages();
    return;
  }
  if (registrationReview) {
    if (process.argv.includes("--driver-browser-review")) {
      await db.query(`UPDATE "Employee" SET "drivesForSales"=true WHERE id=$1`, [registrationEmployees[0]]);
      await db.query(`INSERT INTO "EmployeeDriverDay" ("employeeId",day,assigned,amount,source)
        VALUES ($1,'2026-01-16',true,2000,'ASSIGNMENT')`, [registrationEmployees[0]]);
      await db.query(`INSERT INTO "EmployeeAssignment" (id,"employeeId","taskTypeId",day,rate,"createdById","updatedById","updatedAt")
        VALUES ('driver-browser-existing',$1,'employee-task-driver','2026-01-16',0,$2,$2,NOW())`, [registrationEmployees[0], adminId]);
    }
    const visibilityReview = process.argv.includes("--sale-visibility-review");
    const selectionReview = visibilityReview || process.argv.includes("--sale-selection-review");
    const selectionBefore = process.argv.includes("--sale-selection-before");
    startStage("Authenticated sale registration browser and validation", 310_000);
    await db.query(`INSERT INTO "ProductCategory" (id,name,"updatedAt") VALUES ('registration-category','Registration category',NOW());
      INSERT INTO "Product" (id,name,price,"stockQuantity","isActive","categoryId","updatedAt") VALUES
        ('registration-product','Registration Product',1000,10,true,'registration-category',NOW());
      INSERT INTO "Brand" (id,name,"updatedAt") VALUES ('registration-brand','Registration Brand',NOW()),
        ('registration-brand-alt','Other Registration Brand',NOW());
      INSERT INTO "ProductBrand" (id,"productId","brandId",price,"stockQuantity","isActive","updatedAt") VALUES
        ('registration-product-brand','registration-product','registration-brand',1000,10,true,NOW()),
        ('registration-product-brand-alt','registration-product','registration-brand-alt',1100,10,true,NOW());`);
    if (selectionReview) {
      await db.query(`WITH initialization AS (
        INSERT INTO "InventoryCommand" (id,"actorId",key,digest,kind,result)
        VALUES ('selection-cost-fixture',$1,gen_random_uuid(),repeat('0',64),'COST_INITIALIZATION',
          '{"productId":"registration-product","initialization":{"variantId":"registration-product-brand","stock":10,"previousKnownCost":"0.00","resultingKnownCost":"13000.00","basis":"UNIT_COST","declaredCost":"1300.00","reason":"Synthetic selector test cost"}}'::jsonb)
        RETURNING id
      )
      UPDATE "ProductBrand" SET "knownInventoryCost"=13000,"inventoryCostKnown"=true
      FROM initialization WHERE "ProductBrand".id='registration-product-brand'`, [adminId]);
      await db.query(`
      INSERT INTO "ProductCategory" (id,name,"isActive","updatedAt") VALUES
        ('selection-category-old','Selection archived category',false,NOW()), ('selection-category-other','Selection other category',true,NOW());
      INSERT INTO "Brand" (id,name,"isActive","updatedAt") VALUES
        ('selection-brand-inactive','Selection inactive brand',false,NOW()), ('selection-brand-disabled-variant','Selection disabled variant brand',true,NOW());
      INSERT INTO "Product" (id,name,price,"stockQuantity","isActive","categoryId","updatedAt") VALUES
        ('selection-single','Selection Single',7500,99,true,'selection-category-old',NOW()),
        ('selection-uncategorized','Selection Uncategorized',500,4,true,NULL,NOW()),
        ('selection-unbranded','Selection Unbranded',600,3,true,'registration-category',NOW()),
        ('selection-inactive','Selection Inactive Product',500,10,false,'selection-category-other',NOW()),
        ('selection-out','Selection Out of Stock',500,0,true,'selection-category-other',NOW()),
        ('selection-legacy','Selection Ineligible Parent',500,15,true,'selection-category-other',NOW());
      INSERT INTO "ProductBrand" (id,"productId","brandId",price,"stockQuantity","isActive","updatedAt") VALUES
        ('selection-single-variant','selection-single','registration-brand',1500,5,true,NOW()),
        ('selection-single-no-stock','selection-single','registration-brand-alt',1900,0,true,NOW()),
        ('selection-legacy-inactive-brand','selection-legacy','selection-brand-inactive',600,5,true,NOW()),
        ('selection-legacy-inactive-variant','selection-legacy','selection-brand-disabled-variant',700,5,false,NOW());`);
    }
    if (!registrationDev) {
      const items = [{ productId: "registration-product", productBrandId: "registration-product-brand", quantity: 1, unitPrice: "1000" }];
      const fixture = await verifiedSaleForm(manifest, staffLogin.jar, { items });
      const adminFixture = await verifiedSaleForm(manifest, adminLogin.jar, { items });
      assert.ok(fixture.form.get("verificationToken") !== adminFixture.form.get("verificationToken"));
      const register = (form) => callAction(manifest, "src/app/(app)/sales/actions.ts", "createSaleRegistration", [{}, form], staffLogin.jar);
      for (const [employee, error] of [[null, "employee-required"], ["bad id!", "employee"], ["missing-employee", "employee"], [disabledEmployeeId, "employee"]]) {
        if (employee === null) fixture.form.delete("salesEmployeeId");
        else fixture.form.set("salesEmployeeId", employee);
        const result = await register(fixture.form);
        assert.equal(result.response.status, 200);
        assert.equal(result.value.error, error);
      }
      fixture.form.set("salesEmployeeId", registrationEmployees[0]);
      fixture.form.set("verificationToken", adminFixture.form.get("verificationToken"));
      assert.equal((await register(fixture.form)).value.error, "verification");
      assert.equal((await db.query('SELECT id FROM "Sale" WHERE "billNumber"=$1', [fixture.billNumber])).rowCount, 0);
      if (selectionReview) {
        const catalogue = (name, args, jar) => callAction(manifest, "src/app/(app)/sales/catalogue-actions.ts", name, args, jar);
        const item = ["registration-product", "registration-brand"];
        const staffStock = await catalogue("resolveSaleProduct", item, staffLogin.jar);
        assert.equal(staffStock.value.stock.price, "1000.00");
        assert.equal(staffStock.value.stock.variantId, "registration-product-brand");
        assert.doesNotMatch(JSON.stringify(staffStock.value), /averageCost|knownInventoryCost|buyingPrice|buyingReference|grossProfit/);
        const adminStock = await catalogue("resolveSaleProduct", item, adminLogin.jar);
        assert.equal(adminStock.value.stock.averageCost, "1300.000000");
        assert.equal((await catalogue("resolveSaleProduct", item)).value, null);
        const brands = await catalogue("searchSaleCatalogue", ["brand", "Selection"], staffLogin.jar);
        assert.deepEqual(brands.value, []);
        const stale = await verifiedSaleForm(manifest, staffLogin.jar, {
          items: [{ productId: "registration-product", productBrandId: "registration-product-brand", quantity: 11, unitPrice: "1000" }],
        });
        stale.form.set("salesEmployeeId", registrationEmployees[0]);
        assert.equal((await register(stale.form)).value.error, "stock");
        assert.equal((await db.query('SELECT id FROM "Sale" WHERE "billNumber"=$1', [stale.billNumber])).rowCount, 0);
      }
    }
    const artifacts = visibilityReview ? "sale-product-visibility/" + (registrationDev ? "development" : "production")
      : selectionBefore ? "sales-product-selection/before"
      : selectionReview ? "sales-product-selection/" + (registrationDev ? "development" : "production")
      : registrationDev ? "new-sale-registration-dev" : "new-sale-registration-fixes";
    const saleTestOutput = process.env.RETURNS_E2E_SALE_TEST_OUTPUT_DIR ?? `test-results/${artifacts}`;
    const saleReportOutput = process.env.RETURNS_E2E_SALE_REPORT_DIR ?? `playwright-report/${artifacts}`;
    execFileSync(process.execPath, ["node_modules/@playwright/test/cli.js", "test", "new-sale-registration.spec.ts", "--output", saleTestOutput], {
      env: { ...process.env, RETURNS_E2E_ORIGIN: origin, RETURNS_E2E_ADMIN: adminName, RETURNS_E2E_STAFF: staffName,
        RETURNS_E2E_PASSWORD: password, SALE_REGISTRATION_E2E: "1", SALE_SELECTION_BEFORE: selectionBefore ? "1" : "",
        SALE_SELECTION_E2E: selectionReview ? "1" : "", SALE_VISIBILITY_E2E: visibilityReview ? "1" : "",
        SALE_DRIVER_E2E: process.argv.includes("--driver-browser-review") ? "1" : "",
        PLAYWRIGHT_HTML_OUTPUT_DIR: saleReportOutput },
      stdio: "inherit", timeout: 270_000,
    });
    if (selectionBefore) {
      finishStages();
      return;
    }
    const { rows } = await db.query(`SELECT s."billNumber",s."salesEmployeeId",s.status,count(i.id)::int AS installments
      FROM "Sale" s LEFT JOIN "Installment" i ON i."saleId"=s.id WHERE s."billNumber" IN ('9191','9192') GROUP BY s.id ORDER BY s."billNumber"`);
    assert.deepEqual(rows, [
      { billNumber: "9191", salesEmployeeId: registrationEmployees[1], status: "ACTIVE", installments: 3 },
      { billNumber: "9192", salesEmployeeId: registrationEmployees[2], status: "PAID", installments: 0 },
    ]);
    const recorded = await db.query(`SELECT m."actorUserId",cs.area,cs."guarantorDetails"
      FROM "Sale" s JOIN "InventoryMovement" m ON m."saleId"=s.id
      JOIN "SaleCustomerSnapshot" cs ON cs."saleId"=s.id
      WHERE s."billNumber" IN ('9191','9192') ORDER BY s."billNumber"`);
    assert.deepEqual(recorded.rows, [adminId, staffId].map(actorUserId => ({
      actorUserId, area: "South route", guarantorDetails: "Synthetic guarantor",
    })));
    assert.equal((await db.query('SELECT count(*)::int AS count FROM "CollectionArea" WHERE "normalizedName"=$1', ["south route"])).rows[0].count, 1);
    if (selectionReview) {
      const items = await db.query(`SELECT i."productId", i."productBrandId", i."unitPrice"::text, i.quantity
        FROM "SaleItem" i JOIN "Sale" s ON s.id=i."saleId" WHERE s."billNumber" IN ('9191','9192') ORDER BY s."billNumber"`);
      assert.deepEqual(items.rows, [0, 1].map(() => ({
        productId: "registration-product", productBrandId: "registration-product-brand", unitPrice: "1200.00", quantity: 1,
      })));
      const pools = await db.query(`SELECT id,"stockQuantity","knownInventoryCost"::text
        FROM "ProductBrand" WHERE id IN ('registration-product-brand','registration-product-brand-alt') ORDER BY id`);
      assert.deepEqual(pools.rows, [
        { id: "registration-product-brand", stockQuantity: 8, knownInventoryCost: "10400.00" },
        { id: "registration-product-brand-alt", stockQuantity: 10, knownInventoryCost: "0.00" },
      ]);
      console.log("PASS pooled cost, negotiated selling price, exact variant identity and untouched alternate variant");
    }
    assert.equal(pgOverlapWarnings, 0);
    assert.equal(reactKeyWarnings, 0);
    assert.equal(cryptoPrerenderWarnings, 0);
    finishStages();
    return;
  }
  if (process.argv.includes("--restrictions-review")) {
    startStage("Authenticated sale collection restrictions", 240_000);
    const fixture = await prepareCollections(db, adminId);
    await verifySaleRestrictions({ db, fixture, admin: adminLogin.jar, staff: staffLogin.jar, adminId, staffId,
      actions: (name, args, jar) => callAction(manifest, "src/app/(app)/sales/restriction-actions.ts", name, args, jar),
      collections: (name, args, jar) => callAction(manifest, "src/app/(app)/collections/actions.ts", name, args, jar),
      cancel: async saleId => {
        const { rows: [sale] } = await db.query('SELECT "updatedAt" FROM "Sale" WHERE id=$1', [saleId]);
        return callAction(manifest, "src/app/(app)/sales/management-actions.ts", "requestSaleCancellation", [{
          saleId, reason: "Synthetic restriction lifecycle race", originalUpdatedAt: sale.updatedAt.toISOString(),
        }], adminLogin.jar);
      },
    });
    execFileSync(process.execPath, ["node_modules/@playwright/test/cli.js", "test", "sale-restrictions.spec.ts", "--output", "test-results/sale-collection-restrictions"], {
      env: { ...process.env, RETURNS_E2E_ORIGIN: origin, RETURNS_E2E_ADMIN: adminName, RETURNS_E2E_STAFF: staffName,
        RETURNS_E2E_PASSWORD: password, RESTRICTIONS_E2E: JSON.stringify(fixture),
        PLAYWRIGHT_HTML_OUTPUT_DIR: "playwright-report/sale-collection-restrictions" },
      stdio: "inherit", timeout: 175_000,
    });
    assert.equal(pgOverlapWarnings, 0);
    assert.equal(reactKeyWarnings, 0);
    finishStages();
    return;
  }
  if (collectionsReview) {
    startStage("Collections authenticated database and browser verification", 360_000);
    const fixture = await prepareCollections(db, adminId);
    if (!collectionsDev) await verifyCollections({ db, fixture, admin: adminLogin.jar, staff: staffLogin.jar, adminId, staffId, disabledEmployeeId,
      actions: (name, args, jar) => callAction(manifest, "src/app/(app)/collections/actions.ts", name, args, jar),
      customerDetails: id => callAction(manifest, "src/app/(app)/customers/management-actions.ts", "getCustomerDetails", [id], adminLogin.jar),
      cancel: async saleId => {
        const { rows: [sale] } = await db.query('SELECT "updatedAt" FROM "Sale" WHERE id=$1', [saleId]);
        return callAction(manifest, "src/app/(app)/sales/management-actions.ts", "requestSaleCancellation", [{
          saleId, reason: "Synthetic collection lifecycle race", originalUpdatedAt: sale.updatedAt.toISOString(),
        }], adminLogin.jar);
      },
    });
    await db.query(`UPDATE "Sale" SET "salesEmployeeId"=NULL WHERE id='collection-sale-37';
      UPDATE "Sale" SET status='PAID' WHERE id='collection-sale-36';
      UPDATE "Sale" SET "collectionSuspendedAt"=NOW() WHERE id='collection-sale-34';`);
    const finalCollectionsPolish = process.argv.includes("--collections-final-polish");
    const expensesEvidence = process.argv.includes("--collection-expense-evidence");
    const multiplePaymentEvidence = process.argv.includes("--collections-multiple-payment-review");
    const collectionFormRegression = process.argv.includes("--collections-form-regression");
    const collectionBatchFlow = process.argv.includes("--collections-batch-flow-review");
    const premiumCollections = finalCollectionsPolish || process.argv.includes("--collections-premium-review");
    const collectionArtifacts = collectionFormRegression ? "consolidated-20261208/collections-form-regression"
      : multiplePaymentEvidence ? "consolidated-20261208/multiple-payment-ui"
      : collectionBatchFlow ? "consolidated-20261208/collections-batch-flow"
      : expensesEvidence ? "employee-commission-collection-expenses"
      : finalCollectionsPolish ? "collections-final-ui-polish/" + (collectionsDev ? "development" : "production")
      : premiumCollections ? "collections-visual-refinement/current/" + (collectionsDev ? "development" : "production")
      : collectionsDev ? "batch-sales-filter-dev" : process.argv.includes("--batch-sales-filter") ? "batch-sales-filter-production" : process.argv.includes("--restrictions-collections-regression") ? "restrictions-collections-regression" : process.argv.includes("--collections-visual-refinement")
      ? "collections-visual-refinement/after" : "collections-management";
    execFileSync(process.execPath, ["node_modules/@playwright/test/cli.js", "test", "collections.spec.ts", "--output", `test-results/${collectionArtifacts}`,
      ...(expensesEvidence ? ["--grep", "reviews a gross payment|reviews shared expenses"] :
        multiplePaymentEvidence ? ["--grep", "records and reviews multiple payments"] :
        collectionFormRegression ? ["--grep", "restores a collection draft after reload|records a backdated collection|reviews a gross payment|STAFF can choose collectors"] :
        collectionBatchFlow ? ["--grep", "records a backdated collection"] :
        collectionsDev ? ["--grep", "filters eligible batch bills|scrolls from the Collections page body" + (premiumCollections ? "|STAFF can choose collectors|uses Products navigation" : "")] : [])], {
      env: { ...process.env, RETURNS_E2E_ORIGIN: origin, RETURNS_E2E_ADMIN: adminName, RETURNS_E2E_STAFF: staffName,
        RETURNS_E2E_PASSWORD: password, COLLECTIONS_E2E: JSON.stringify(fixture), PLAYWRIGHT_HTML_OUTPUT_DIR: `playwright-report/${collectionArtifacts}` },
      stdio: "inherit", timeout: 330_000,
    });
    if (expensesEvidence || multiplePaymentEvidence || collectionFormRegression || collectionBatchFlow) {
      finishStages();
      return;
    }
    const attribution = await db.query(`SELECT s."salesEmployeeId", p."collectedById", b."enteredByUserId"
      FROM "Payment" p JOIN "CollectionBatch" b ON b.id=p."collectionBatchId" JOIN "Sale" s ON s.id=p."saleId"
      WHERE s."billNumber"='8801' AND b.kind='BATCH' ORDER BY b."enteredByUserId"`);
    assert.deepEqual(attribution.rows, [adminId, staffId].sort().map(user => ({
      salesEmployeeId: "collection-salesperson", collectedById: fixture.collector, enteredByUserId: user,
    })));
    if (premiumCollections) {
      const settlement = await db.query(`SELECT s.status, p.amount::text, p."collectedById", b."enteredByUserId",
        (SELECT array_agg(a.amount::text ORDER BY i."installmentNumber")
          FROM "PaymentAllocation" a JOIN "Installment" i ON i.id=a."installmentId" WHERE a."paymentId"=p.id) AS allocations
        FROM "Sale" s JOIN "Payment" p ON p."saleId"=s.id JOIN "CollectionBatch" b ON b.id=p."collectionBatchId"
        WHERE s.id='collection-sale-33' AND p.status='POSTED'`);
      assert.deepEqual(settlement.rows,[{status:"PAID",amount:"70000.00",collectedById:fixture.collector,enteredByUserId:staffId,
        allocations:["20000.00","20000.00","20000.00","10000.00"]}]);
    }
    if (!collectionsDev) {
      const grouped = await db.query(`
        SELECT b.kind, count(*)::int AS count, sum(p.amount)::text AS amount,
          count(*) FILTER (WHERE p.method='BANK_TRANSFER')::int AS bank
        FROM "Payment" p JOIN "CollectionBatch" b ON b.id=p."collectionBatchId"
        WHERE b."collectionDate"=$1 AND p."saleId" IN (
          SELECT id FROM "Sale" WHERE "billNumber" BETWEEN '8802' AND '8821'
        )
        GROUP BY b.id HAVING count(*)=20
      `, ["2024-01-31T18:30:00.000Z"]);
      assert.deepEqual(grouped.rows, [{ kind: "BATCH", count: 20, amount: "200.00", bank: 10 }]);
    }
    assert.equal(pgOverlapWarnings, 0);
    assert.equal(reactKeyWarnings, 0);
    finishStages();
    return;
  }
  if (
    process.env.PHASE4B_DIAGNOSTIC === "1" ||
    process.env.PHASE4B_FOCUSED === "1"
  ) {
    startStage("focused administrator approval concurrency");
    const diagnosticStaffId = unique("diagnostic-staff");
    const diagnosticStaffName = unique("diagnostic-staff-user");
    await db.query(`INSERT INTO "User" (id,username,"passwordHash",role,"isActive","updatedAt") VALUES ($1,$2,$3,'STAFF',true,NOW())`, [diagnosticStaffId, diagnosticStaffName, passwordHash]);
    const diagnosticLogin = await signIn(diagnosticStaffName, password, "STAFF");
    const diagnosticApprovals = await Promise.all(Array.from({ length: 8 }, () =>
      callAction(manifest, "src/app/(app)/customers/management-actions.ts", "deleteCustomers", [{ customerIds: ["missing"], adminPassword: "wrong" }], diagnosticLogin.jar),
    ));
    await new Promise((resolve) => setTimeout(resolve, 100));
    const diagnosticAudit = await db.query(`SELECT action,count(*)::int AS count FROM "AuditLog" WHERE "userId"=$1 GROUP BY action ORDER BY action`, [diagnosticStaffId]);
    const diagnosticDeletes = await db.query(`SELECT count(*)::int AS count FROM "AuditLog" WHERE "userId"=$1 AND action='CUSTOMER_DELETED'`, [diagnosticStaffId]);
    const connectionStates = await db.query(`SELECT state,count(*)::int AS count FROM pg_stat_activity WHERE datname=current_database() GROUP BY state ORDER BY state`);
    const report = {
      requests: diagnosticApprovals.map(({ response, value, digests }, index) => ({
        index,
        status: response.status,
        result: value && typeof value === "object" ? { success: value.success, error: value.error, deletedCount: value.deletedCount } : null,
        digests,
      })),
      audit: diagnosticAudit.rows,
      customerDeleteAuditCount: diagnosticDeletes.rows[0].count,
      connectionStates: connectionStates.rows,
      serverDiagnostics: safeServerDiagnostics,
    };
    console.log(JSON.stringify(report));
    if (process.env.PHASE4B_FOCUSED === "1") {
      assert.ok(
        report.requests.every((request) => request.status === 200),
        "Every focused approval request must return a controlled HTTP 200 response.",
      );
      assert.ok(
        report.requests.every(
          (request) =>
            request.result?.success === false &&
            request.result?.error === "Administrator authorization failed." &&
            request.result?.deletedCount === 0 &&
            request.digests.length === 0,
        ),
        "Every focused approval must be rejected without a server-action error digest.",
      );
      assert.deepEqual(report.audit, [
        { action: "CUSTOMER_ADMIN_APPROVAL_FAILED", count: 5 },
      ]);
      assert.equal(report.customerDeleteAuditCount, 0);
      console.log("PASS focused authenticated administrator approval concurrency tests");
    }
    finishStages();
    return;
  }
  startStage("customer registration, editing, and approval throttling");
  const invalid = await callAction(manifest, "src/app/(app)/customers/actions.ts", "createCustomer", [{}, customerForm({ nic: "invalid" })], staffLogin.jar);
  assert.equal(invalid.response.status, 200);
  assert.match(JSON.stringify(invalid.value), /NIC|9 or 12/i);

  const created = await callAction(manifest, "src/app/(app)/customers/actions.ts", "createCustomer", [{}, customerForm()], staffLogin.jar);
  assert.ok([200, 303].includes(created.response.status));
  const customer = (await db.query(`SELECT id,nic,mobile FROM "Customer" WHERE nic='200000000001'`)).rows[0];
  assert.ok(customer);
  const duplicate = await callAction(manifest, "src/app/(app)/customers/actions.ts", "createCustomer", [{}, customerForm({ address: unique("address") })], staffLogin.jar);
  assert.match(JSON.stringify(duplicate.value), /already registered/i);

  const concurrentForms = [
    customerForm({ nic: "200000000002", mobile: "0771000002", address: unique("address") }),
    customerForm({ nic: "200000000003", mobile: "0771000002", address: unique("address") }),
  ];
  await Promise.all(concurrentForms.map((form) => callAction(manifest, "src/app/(app)/customers/actions.ts", "createCustomer", [{}, form], staffLogin.jar)));
  assert.equal((await db.query(`SELECT count(*)::int AS count FROM "CustomerPhone" WHERE "normalizedPhone"='0771000002'`)).rows[0].count, 1);

  const financialFixture = [
    { status: "ACTIVE", total: "1000.00", advance: "100.00" },
    { status: "ACTIVE", total: "500.00", advance: "50.00" },
    { status: "PAID", total: "400.00", advance: "100.00" },
    { status: "CANCELLED", total: "300.00", advance: "100.00" },
    { status: "WRITTEN_OFF", total: "200.00", advance: "20.00" },
  ];
  const financialSaleIds = financialFixture.map(() => unique("customer-financial-sale"));
  for (const [index, sale] of financialFixture.entries()) {
    await db.query(`INSERT INTO "Sale" (id,"billNumber","customerId","totalAmount","advancePayment",status,"createdAt","updatedAt")
      VALUES ($1,$2,$3,$4,$5,$6,NOW(),NOW())`, [financialSaleIds[index], unique("customer-financial-bill"), customer.id,
      sale.total, sale.advance, sale.status]);
  }
  const details = await callAction(manifest, "src/app/(app)/customers/management-actions.ts", "getCustomerDetails", [customer.id], adminLogin.jar);
  assert.equal(details.value.id, customer.id);
  assert.deepEqual({ totalSalesCount: details.value.totalSalesCount, totalSalesAmount: details.value.totalSalesAmount,
    activeSalesCount: details.value.activeSalesCount, activeSalesAmount: details.value.activeSalesAmount,
    totalReceived: details.value.totalReceived, outstandingBalance: details.value.outstandingBalance },
  { totalSalesCount: 5, totalSalesAmount: "2100.00", activeSalesCount: 2, activeSalesAmount: "1500.00",
    totalReceived: "370.00", outstandingBalance: "1350.00" });
  await db.query(`DELETE FROM "Sale" WHERE id=ANY($1::text[])`, [financialSaleIds]);
  const update = await callAction(manifest, "src/app/(app)/customers/management-actions.ts", "updateCustomer", [{ id: customer.id, fullName: "Updated Customer", nic: customer.nic, mobile: "0771000004", additionalMobile: "", address: "Updated Address", area: "", guarantorDetails: "", notes: "" }], adminLogin.jar);
  assert.equal(update.value.success, true);
  assert.equal((await db.query(`SELECT "normalizedPhone" FROM "CustomerPhone" WHERE "customerId"=$1`, [customer.id])).rows[0].normalizedPhone, "0771000004");

  const staffDeleteInvalid = await callAction(manifest, "src/app/(app)/customers/management-actions.ts", "deleteCustomers", [{ customerIds: [customer.id], adminPassword: "wrong" }], staffLogin.jar);
  assert.equal(staffDeleteInvalid.value.success, false);
  const staffDelete = await callAction(manifest, "src/app/(app)/customers/management-actions.ts", "deleteCustomers", [{ customerIds: [customer.id], adminPassword: password }], staffLogin.jar);
  assert.equal(staffDelete.value.success, true, JSON.stringify(staffDelete.value));

  for (let attempt = 0; attempt < 4; attempt += 1) {
    const denied = await callAction(manifest, "src/app/(app)/customers/management-actions.ts", "deleteCustomers", [{ customerIds: ["missing"], adminPassword: "wrong" }], staffLogin.jar);
    assert.equal(denied.value.success, false);
  }
  const throttled = await callAction(manifest, "src/app/(app)/customers/management-actions.ts", "deleteCustomers", [{ customerIds: ["missing"], adminPassword: password }], staffLogin.jar);
  assert.equal(throttled.value.error, "Administrator authorization failed.");
  await db.query(`UPDATE "AuditLog" SET "createdAt"=CURRENT_TIMESTAMP-interval '16 minutes' WHERE "userId"=$1 AND action='CUSTOMER_ADMIN_APPROVAL_FAILED'`, [staffId]);
  const afterWindow = await callAction(manifest, "src/app/(app)/customers/management-actions.ts", "deleteCustomers", [{ customerIds: ["missing"], adminPassword: password }], staffLogin.jar);
  assert.equal(afterWindow.value.success, true);

  startStage("concurrent invalid and valid administrator approvals");
  const concurrentStaffId = unique("concurrent-staff");
  const concurrentStaffName = unique("concurrent-staff-user");
  await db.query(`INSERT INTO "User" (id,username,"passwordHash",role,"isActive","updatedAt") VALUES ($1,$2,$3,'STAFF',true,NOW())`, [concurrentStaffId, concurrentStaffName, passwordHash]);
  const concurrentLogin = await signIn(concurrentStaffName, password, "STAFF");
  const concurrentApprovals = await Promise.all(Array.from({ length: 8 }, () =>
    callAction(manifest, "src/app/(app)/customers/management-actions.ts", "deleteCustomers", [{ customerIds: ["missing"], adminPassword: "wrong" }], concurrentLogin.jar),
  ));
  const concurrentStatuses = concurrentApprovals.map(({ response }) => response.status);
  const concurrentAudit = await db.query(`SELECT action,count(*)::int AS count FROM "AuditLog" WHERE "userId"=$1 GROUP BY action ORDER BY action`, [concurrentStaffId]);
  const concurrentCustomerDeletes = await db.query(`SELECT count(*)::int AS count FROM "AuditLog" WHERE "userId"=$1 AND action='CUSTOMER_DELETED'`, [concurrentStaffId]);
  if (process.env.PHASE4B_FULL_DIAGNOSTIC === "1") {
    await new Promise((resolve) => setTimeout(resolve, 100));
    const connectionStates = await db.query(`SELECT state,count(*)::int AS count FROM pg_stat_activity WHERE datname=current_database() GROUP BY state ORDER BY state`);
    console.log(JSON.stringify({
      requests: concurrentApprovals.map(({ response, value, digests }, index) => ({
        index,
        status: response.status,
        result: value && typeof value === "object" ? { success: value.success, error: value.error, deletedCount: value.deletedCount } : null,
        digests,
      })),
      audit: concurrentAudit.rows,
      customerDeleteAuditCount: concurrentCustomerDeletes.rows[0].count,
      connectionStates: connectionStates.rows,
      serverDiagnostics: safeServerDiagnostics,
    }));
    finishStages();
    return;
  }
  assert.ok(concurrentStatuses.every((status) => status === 200), JSON.stringify(concurrentStatuses));
  assert.ok(
    concurrentApprovals.every(
      ({ value, digests }) =>
        value?.success === false &&
        value?.error === "Administrator authorization failed." &&
        value?.deletedCount === 0 &&
        digests.length === 0,
    ),
    "Concurrent invalid approvals must all return controlled authorization failures.",
  );
  assert.equal(concurrentAudit.rows.reduce((sum, row) => sum + row.count, 0), 5);
  assert.equal(concurrentCustomerDeletes.rows[0].count, 0);

  const validConcurrentStaffId = unique("valid-concurrent-staff");
  const validConcurrentStaffName = unique("valid-concurrent-staff-user");
  await db.query(`INSERT INTO "User" (id,username,"passwordHash",role,"isActive","updatedAt") VALUES ($1,$2,$3,'STAFF',true,NOW())`, [validConcurrentStaffId, validConcurrentStaffName, passwordHash]);
  const validConcurrentLogin = await signIn(validConcurrentStaffName, password, "STAFF");
  const validConcurrentApprovals = await Promise.all(Array.from({ length: 8 }, () =>
    callAction(manifest, "src/app/(app)/customers/management-actions.ts", "deleteCustomers", [{ customerIds: ["missing"], adminPassword: password }], validConcurrentLogin.jar),
  ));
  assert.ok(validConcurrentApprovals.every(({ response, value }) => response.status === 200 && value?.success === true));
  const validConcurrentAudit = await db.query(`SELECT action,count(*)::int AS count FROM "AuditLog" WHERE "userId"=$1 GROUP BY action ORDER BY action`, [validConcurrentStaffId]);
  assert.deepEqual(validConcurrentAudit.rows, [{ action: "CUSTOMER_ADMIN_APPROVAL_SUCCEEDED", count: 8 }]);

  startStage("sale registration stock, rollback, snapshots, and authorization");
  const categoryId = unique("sale-category");
  const brandId = unique("sale-brand");
  const standardProductId = unique("sale-product");
  const rollbackProductId = unique("rollback-product");
  const limitedProductId = unique("limited-product");
  const brandedProductId = unique("branded-product");
  const productBrandId = unique("product-brand");
  await db.query(
    `INSERT INTO "ProductCategory" (id,name,"updatedAt") VALUES ($1,$2,NOW())`,
    [categoryId, unique("Sale Category")],
  );
  await db.query(
    `INSERT INTO "Brand" (id,name,"updatedAt") VALUES ($1,$2,NOW())`,
    [brandId, unique("Sale Brand")],
  );
  await db.query(
    `INSERT INTO "Product" (id,name,price,"stockQuantity","isActive","categoryId","updatedAt") VALUES
      ($1,'Standard Product',1000,5,true,$5,NOW()),
      ($2,'Rollback Product',500,2,true,$5,NOW()),
      ($3,'Limited Product',750,1,true,$5,NOW()),
      ($4,'Branded Product',900,0,true,$5,NOW())`,
    [standardProductId, rollbackProductId, limitedProductId, brandedProductId, categoryId],
  );
  await db.query(
    `INSERT INTO "ProductBrand" (id,"productId","brandId",price,"stockQuantity","isActive","updatedAt") VALUES ($1,$2,$3,900,1,true,NOW())`,
    [productBrandId, brandedProductId, brandId],
  );

  const [costFixture] = (await db.query(`SELECT "updatedAt" FROM "Product" WHERE id=$1`, [standardProductId])).rows;
  const costInitialization = await callAction(manifest, "src/app/(app)/products/actions.ts", "saveInventory", [{
    kind: "COST_INITIALIZATION", key: randomUUID(), productId: standardProductId, variantId: null,
    stock: 5, version: costFixture.updatedAt.toISOString(), declaredCost: "700.01",
    reason: "Reviewed synthetic return cost fixture", attested: true,
  }], adminLogin.jar);
  assert.equal(costInitialization.value.success, true);
  const staffSale = await verifiedSaleForm(manifest, staffLogin.jar, {
    items: [
      { productId: standardProductId, productBrandId: null, quantity: 2, unitPrice: "1250.25" },
      { productId: rollbackProductId, productBrandId: null, quantity: 1, unitPrice: "500.50" },
    ],
    advancePayment: "500.50",
    monthlyInstallmentAmount: "1000.25",
  });
  const staffSaleResult = await callAction(
    manifest,
    "src/app/(app)/sales/actions.ts",
    "createSaleRegistration",
    [{}, staffSale.form],
    staffLogin.jar,
  );
  assert.ok([200, 303].includes(staffSaleResult.response.status));
  const persistedSale = (
    await db.query(
      `SELECT s.id,s."totalAmount",s."advancePayment",s.status,s."customerId",cs."fullName" AS snapshot_name
       FROM "Sale" s JOIN "SaleCustomerSnapshot" cs ON cs."saleId"=s.id
       WHERE s."billNumber"=$1`,
      [staffSale.billNumber],
    )
  ).rows[0];
  assert.ok(persistedSale, `Sale registration action reported success but no sale was persisted: ${JSON.stringify(staffSaleResult.value)}`);
  for (const [role, jar] of [["ADMIN", adminLogin.jar], ["STAFF", staffLogin.jar]]) {
    const details = await callAction(manifest, "src/app/(app)/sales/actions.ts", "getRecentSaleDetails", [persistedSale.id], jar);
    assert.equal(details.value.success, true);
    const line = details.value.sale.items.find(item => item.productName === "Standard Product");
    assert.ok(line);
    if (role === "ADMIN") {
      assert.equal(line.recordedCost, "1400.02");
      assert.equal(line.originalGrossProfit, "1100.48");
    } else {
      assert.equal(Object.hasOwn(line, "recordedCost"), false);
      assert.equal(Object.hasOwn(line, "originalGrossProfit"), false);
    }
  }
  assert.equal(String(persistedSale.totalAmount), "3001.00");
  assert.equal(String(persistedSale.advancePayment), "500.50");
  assert.equal(persistedSale.snapshot_name, staffSale.entered.fullName);
  const duplicateBillCheck = await callAction(
    manifest,
    "src/app/(app)/sales/actions.ts",
    "checkSaleCustomerRecords",
    [staffSale.entered],
    staffLogin.jar,
  );
  assert.equal(duplicateBillCheck.response.status, 200);
  assert.equal(duplicateBillCheck.value?.success, true);
  assert.equal(duplicateBillCheck.value?.billNumberTaken, true);
  assert.equal(
    (await db.query(`SELECT "stockQuantity" FROM "Product" WHERE id=$1`, [standardProductId])).rows[0].stockQuantity,
    3,
  );
  const staffSaleMovements = await db.query(
    `SELECT im.type,im.direction,im.quantity,im."productId",im."productBrandId",im."productNameSnapshot",im."brandNameSnapshot",im."saleItemId"
     FROM "InventoryMovement" im WHERE im."saleId"=$1 ORDER BY im."saleItemId"`,
    [persistedSale.id],
  );
  assert.equal(staffSaleMovements.rowCount, 2);
  assert.ok(staffSaleMovements.rows.every((movement) => movement.type === "SALE_ISSUE" && movement.direction === "OUT"));
  assert.deepEqual(
    staffSaleMovements.rows.map((movement) => ({
      productId: movement.productId,
      productBrandId: movement.productBrandId,
      quantity: movement.quantity,
      productName: movement.productNameSnapshot,
      brandName: movement.brandNameSnapshot,
    })).sort((left, right) => left.productId.localeCompare(right.productId)),
    [
      { productId: rollbackProductId, productBrandId: null, quantity: 1, productName: "Rollback Product", brandName: null },
      { productId: standardProductId, productBrandId: null, quantity: 2, productName: "Standard Product", brandName: null },
    ].sort((left, right) => left.productId.localeCompare(right.productId)),
  );

  const movementFailureSale = await verifiedSaleForm(manifest, staffLogin.jar, {
    items: [{ productId: standardProductId, productBrandId: null, quantity: 1, unitPrice: "1000" }],
  });
  const stockBeforeMovementFailure = (
    await db.query(`SELECT "stockQuantity" FROM "Product" WHERE id=$1`, [standardProductId])
  ).rows[0].stockQuantity;
  await db.query(`
    CREATE FUNCTION phase2_reject_sale_issue() RETURNS trigger AS $$
    BEGIN
      RAISE EXCEPTION 'Injected movement failure for transaction rollback test';
    END;
    $$ LANGUAGE plpgsql;
    CREATE TRIGGER phase2_reject_sale_issue_trigger
    BEFORE INSERT ON "InventoryMovement"
    FOR EACH ROW WHEN (NEW.type = 'SALE_ISSUE')
    EXECUTE FUNCTION phase2_reject_sale_issue();
  `);
  let movementFailureResult;
  try {
    movementFailureResult = await callAction(
      manifest,
      "src/app/(app)/sales/actions.ts",
      "createSaleRegistration",
      [{}, movementFailureSale.form],
      staffLogin.jar,
    );
  } finally {
    await db.query(`DROP TRIGGER phase2_reject_sale_issue_trigger ON "InventoryMovement"`);
    await db.query(`DROP FUNCTION phase2_reject_sale_issue()`);
  }
  assert.deepEqual(movementFailureResult.value, { error: "failed" });
  assert.equal(
    (await db.query(`SELECT count(*)::int AS count FROM "Sale" WHERE "billNumber"=$1`, [movementFailureSale.billNumber])).rows[0].count,
    0,
  );
  assert.equal(
    (await db.query(`SELECT "stockQuantity" FROM "Product" WHERE id=$1`, [standardProductId])).rows[0].stockQuantity,
    stockBeforeMovementFailure,
  );

  const cancellationRaceFixture = await verifiedSaleForm(manifest, staffLogin.jar, {
    saleDate: "2026-10-15", firstInstallmentDate: "2027-01-15", monthlyInstallmentAmount: "1000.00",
    items: [{ productId: standardProductId, productBrandId: null, quantity: 1, unitPrice: "1000.00" }],
  });
  const cancellationRaceRegistration = await callAction(manifest, "src/app/(app)/sales/actions.ts", "createSaleRegistration",
    [{}, cancellationRaceFixture.form], staffLogin.jar);
  assert.ok(cancellationRaceRegistration.response.headers.get("x-action-redirect"), cancellationRaceRegistration.value?.error);
  const { rows: [cancellationRaceSale] } = await db.query(`SELECT s.id,s."updatedAt",i.id AS "itemId",i."productId",i."productBrandId",i.quantity,i."unitPrice"::text AS price
    FROM "Sale" s JOIN "SaleItem" i ON i."saleId"=s.id WHERE s."billNumber"=$1`, [cancellationRaceFixture.billNumber]);
  assert.ok(cancellationRaceSale);
  const cancellationRaceDraft = { saleId: cancellationRaceSale.id, requestKey: randomUUID(),
    reason: "Correct the signed sale price before cancellation processing", expectedUpdatedAt: cancellationRaceSale.updatedAt.toISOString(),
    salesEmployeeId: registrationEmployees[0], inventoryRecordingErrorConfirmed: false,
    lines: [{ saleItemId: cancellationRaceSale.itemId, productId: cancellationRaceSale.productId,
      productBrandId: cancellationRaceSale.productBrandId, quantity: cancellationRaceSale.quantity, unitPrice: "1100.00" }],
    monthlyAmount: "1000.00", firstDueDate: "2027-01-15" };
  const cancellationRaceReview = await callAction(manifest, "src/app/(app)/sales/management-actions.ts",
    "reviewSaleFinancialCorrection", [cancellationRaceDraft], adminLogin.jar);
  assert.equal(cancellationRaceReview.value.success, true, cancellationRaceReview.value.error);
  const [cancellationCorrectionResult, cancellationRequestResult] = await Promise.all([
    callAction(manifest, "src/app/(app)/sales/management-actions.ts", "applySaleFinancialCorrection",
      [cancellationRaceDraft, cancellationRaceReview.value.value.stateDigest, cancellationRaceReview.value.value.payloadDigest], adminLogin.jar),
    callAction(manifest, "src/app/(app)/sales/management-actions.ts", "requestSaleCancellation", [{
      saleId: cancellationRaceSale.id, reason: "Concurrent customer cancellation request",
      originalUpdatedAt: cancellationRaceSale.updatedAt.toISOString(),
    }], adminLogin.jar),
  ]);
  const cancellationCorrectionWon = cancellationCorrectionResult.value.success;
  const cancellationRequestWon = cancellationRequestResult.value.success;
  assert.notEqual(cancellationCorrectionWon, cancellationRequestWon, "Exactly one stale-reviewed sale operation must commit.");
  const cancellationRaceState = (await db.query(`SELECT s."totalAmount"::text AS total,s.status,
    (SELECT count(*)::int FROM "SaleCorrection" c WHERE c."saleId"=s.id) AS corrections,
    (SELECT count(*)::int FROM "SaleCancellation" c WHERE c."saleId"=s.id) AS cancellations,
    (SELECT count(*)::int FROM "Payment" p WHERE p."saleId"=s.id AND p.status='POSTED') AS payments,
    (SELECT count(*)::int FROM "PaymentAllocation" a JOIN "Payment" p ON p.id=a."paymentId" WHERE p."saleId"=s.id AND p.status='POSTED') AS allocations
    FROM "Sale" s WHERE s.id=$1`, [cancellationRaceSale.id])).rows[0];
  if (cancellationCorrectionWon) assert.deepEqual(cancellationRaceState,
    { total: "1100.00", status: "ACTIVE", corrections: 1, cancellations: 0, payments: 0, allocations: 0 });
  else assert.deepEqual(cancellationRaceState,
    { total: "1000.00", status: "ACTIVE", corrections: 0, cancellations: 1, payments: 0, allocations: 0 });
  console.log(`PASS Financial Sale Correction versus cancellation request race: ${cancellationCorrectionWon ? "stale cancellation rejected" : "correction rejected after cancellation request"}; no mixed or partial sale state`);

  const writeOffRaceFixture = await verifiedSaleForm(manifest, staffLogin.jar, {
    saleDate: "2026-10-15", firstInstallmentDate: "2027-01-15", monthlyInstallmentAmount: "1000.00",
    items: [{ productId: standardProductId, productBrandId: null, quantity: 1, unitPrice: "1000.00" }],
  });
  const writeOffRaceRegistration = await callAction(manifest, "src/app/(app)/sales/actions.ts", "createSaleRegistration",
    [{}, writeOffRaceFixture.form], staffLogin.jar);
  assert.ok(writeOffRaceRegistration.response.headers.get("x-action-redirect"), writeOffRaceRegistration.value?.error);
  const { rows: [writeOffRaceSale] } = await db.query(`SELECT s.id,s."updatedAt",i.id AS "itemId",i."productId",i."productBrandId",i.quantity
    FROM "Sale" s JOIN "SaleItem" i ON i."saleId"=s.id WHERE s."billNumber"=$1`, [writeOffRaceFixture.billNumber]);
  assert.ok(writeOffRaceSale);
  const writeOffCorrectionDraft = { saleId: writeOffRaceSale.id, requestKey: randomUUID(),
    reason: "Correct the signed sale price before the reviewed write-off", expectedUpdatedAt: writeOffRaceSale.updatedAt.toISOString(),
    salesEmployeeId: registrationEmployees[0], inventoryRecordingErrorConfirmed: false,
    lines: [{ saleItemId: writeOffRaceSale.itemId, productId: writeOffRaceSale.productId,
      productBrandId: writeOffRaceSale.productBrandId, quantity: writeOffRaceSale.quantity, unitPrice: "1100.00" }],
    monthlyAmount: "1000.00", firstDueDate: "2027-01-15" };
  const writeOffCorrectionReview = await callAction(manifest, "src/app/(app)/sales/management-actions.ts",
    "reviewSaleFinancialCorrection", [writeOffCorrectionDraft], adminLogin.jar);
  assert.equal(writeOffCorrectionReview.value.success, true, writeOffCorrectionReview.value.error);
  const restrictionReview = await callAction(manifest, "src/app/(app)/sales/restriction-actions.ts", "getSaleRestrictions",
    [writeOffRaceSale.id], adminLogin.jar);
  assert.ok(restrictionReview.value?.sale?.manageable);
  const writeOffCommand = { saleId: writeOffRaceSale.id, action: "WRITE_OFF", revision: restrictionReview.value.sale.revision,
    reviewedAmount: restrictionReview.value.sale.outstanding, requestKey: randomUUID(), reason: "Management decision",
    explanation: "Concurrent reviewed write-off and financial correction acceptance." };
  const [writeOffCorrectionResult, writeOffResult] = await Promise.all([
    callAction(manifest, "src/app/(app)/sales/management-actions.ts", "applySaleFinancialCorrection",
      [writeOffCorrectionDraft, writeOffCorrectionReview.value.value.stateDigest, writeOffCorrectionReview.value.value.payloadDigest], adminLogin.jar),
    callAction(manifest, "src/app/(app)/sales/restriction-actions.ts", "saveSaleRestriction", [writeOffCommand], adminLogin.jar),
  ]);
  const writeOffCorrectionWon = writeOffCorrectionResult.value.success;
  const writeOffWon = writeOffResult.value.success;
  assert.notEqual(writeOffCorrectionWon, writeOffWon, "Exactly one reviewed financial mutation must win the sale lifecycle lock.");
  const writeOffRaceState = (await db.query(`SELECT s."totalAmount"::text AS total,s.status,
    (SELECT count(*)::int FROM "SaleCorrection" c WHERE c."saleId"=s.id) AS corrections,
    (SELECT count(*)::int FROM "CollectionRestrictionEvent" e WHERE e."saleId"=s.id AND e.action='WRITE_OFF') AS write_offs,
    (SELECT count(*)::int FROM "Payment" p WHERE p."saleId"=s.id AND p.status='POSTED') AS payments,
    (SELECT count(*)::int FROM "PaymentAllocation" a JOIN "Payment" p ON p.id=a."paymentId" WHERE p."saleId"=s.id AND p.status='POSTED') AS allocations
    FROM "Sale" s WHERE s.id=$1`, [writeOffRaceSale.id])).rows[0];
  if (writeOffCorrectionWon) assert.deepEqual(writeOffRaceState,
    { total: "1100.00", status: "ACTIVE", corrections: 1, write_offs: 0, payments: 0, allocations: 0 });
  else assert.deepEqual(writeOffRaceState,
    { total: "1000.00", status: "WRITTEN_OFF", corrections: 0, write_offs: 1, payments: 0, allocations: 0 });
  console.log(`PASS Financial Sale Correction versus write-off race: ${writeOffCorrectionWon ? "stale write-off rejected" : "correction rejected after write-off"}; terminal and financial records reconcile`);

  startStage("sale metadata editing, authorization, concurrency, and audit");
  const salespersonId = unique("salesperson");
  await db.query(
    `INSERT INTO "Employee" (id,"fullName","isActive","updatedAt") VALUES ($1,'Active Salesperson',true,NOW())`,
    [salespersonId],
  );
  const saleBeforeEdit = (
    await db.query(
      `SELECT "updatedAt","totalAmount","advancePayment",status,"customerId"
       FROM "Sale" WHERE id=$1`,
      [persistedSale.id],
    )
  ).rows[0];
  const blockedAdminSalespersonEdit = await callAction(
    manifest,
    "src/app/(app)/sales/management-actions.ts",
    "updateSaleMetadata",
    [{
      id: persistedSale.id,
      notes: "Must not save without financial correction",
      salesEmployeeId: salespersonId,
      originalUpdatedAt: saleBeforeEdit.updatedAt.toISOString(),
    }],
    adminLogin.jar,
  );
  assert.equal(blockedAdminSalespersonEdit.response.status, 200);
  assert.equal(blockedAdminSalespersonEdit.value.success, false);
  assert.match(blockedAdminSalespersonEdit.value.error, /financial correction.*commission entitlement/i);
  assert.deepEqual((await db.query(`SELECT notes,"salesEmployeeId" FROM "Sale" WHERE id=$1`, [persistedSale.id])).rows[0], {
    notes: "Sales integration test", salesEmployeeId: registrationEmployees[0],
  });
  const adminEdit = await callAction(
    manifest,
    "src/app/(app)/sales/management-actions.ts",
    "updateSaleMetadata",
    [{
      id: persistedSale.id,
      notes: "Updated by administrator",
      salesEmployeeId: registrationEmployees[0],
      originalUpdatedAt: saleBeforeEdit.updatedAt.toISOString(),
    }],
    adminLogin.jar,
  );
  assert.equal(adminEdit.response.status, 200);
  assert.deepEqual(adminEdit.value, { success: true, changed: true });
  const saleAfterAdminEdit = (
    await db.query(
      `SELECT notes,"salesEmployeeId","updatedAt","totalAmount","advancePayment",status,"customerId"
       FROM "Sale" WHERE id=$1`,
      [persistedSale.id],
    )
  ).rows[0];
  assert.equal(saleAfterAdminEdit.notes, "Updated by administrator");
  assert.equal(saleAfterAdminEdit.salesEmployeeId, registrationEmployees[0]);
  assert.deepEqual(
    {
      totalAmount: String(saleAfterAdminEdit.totalAmount),
      advancePayment: String(saleAfterAdminEdit.advancePayment),
      status: saleAfterAdminEdit.status,
      customerId: saleAfterAdminEdit.customerId,
    },
    {
      totalAmount: String(saleBeforeEdit.totalAmount),
      advancePayment: String(saleBeforeEdit.advancePayment),
      status: saleBeforeEdit.status,
      customerId: saleBeforeEdit.customerId,
    },
  );
  const adminAudit = await db.query(
    `SELECT "userId","beforeData","afterData" FROM "AuditLog"
     WHERE action='SALE_UPDATED' AND "entityId"=$1 ORDER BY "createdAt" DESC LIMIT 1`,
    [persistedSale.id],
  );
  assert.equal(adminAudit.rowCount, 1);
  assert.equal(adminAudit.rows[0].userId, adminId);
  assert.equal(adminAudit.rows[0].beforeData.salesEmployeeId, registrationEmployees[0]);
  assert.equal(adminAudit.rows[0].afterData.salesEmployeeId, registrationEmployees[0]);
  assert.equal(adminAudit.rows[0].afterData.approvedByUserId, adminId);

  const auditCountBeforeNoOp = (
    await db.query(`SELECT count(*)::int AS count FROM "AuditLog" WHERE action='SALE_UPDATED' AND "entityId"=$1`, [persistedSale.id])
  ).rows[0].count;
  const noOpEdit = await callAction(
    manifest,
    "src/app/(app)/sales/management-actions.ts",
    "updateSaleMetadata",
    [{
      id: persistedSale.id,
      notes: saleAfterAdminEdit.notes,
      salesEmployeeId: saleAfterAdminEdit.salesEmployeeId,
      originalUpdatedAt: saleAfterAdminEdit.updatedAt.toISOString(),
    }],
    adminLogin.jar,
  );
  assert.deepEqual(noOpEdit.value, { success: true, changed: false });
  assert.equal(
    (await db.query(`SELECT count(*)::int AS count FROM "AuditLog" WHERE action='SALE_UPDATED' AND "entityId"=$1`, [persistedSale.id])).rows[0].count,
    auditCountBeforeNoOp,
  );

  const inactiveSalesperson = await callAction(
    manifest,
    "src/app/(app)/sales/management-actions.ts",
    "updateSaleMetadata",
    [{
      id: persistedSale.id,
      notes: "Must not save",
      salesEmployeeId: disabledEmployeeId,
      originalUpdatedAt: saleAfterAdminEdit.updatedAt.toISOString(),
    }],
    adminLogin.jar,
  );
  assert.equal(inactiveSalesperson.value.success, false);
  assert.match(inactiveSalesperson.value.error, /financial correction.*commission entitlement/i);

  const excessiveNotes = await callAction(
    manifest,
    "src/app/(app)/sales/management-actions.ts",
    "updateSaleMetadata",
    [{
      id: persistedSale.id,
      notes: "x".repeat(2001),
      salesEmployeeId: registrationEmployees[0],
      originalUpdatedAt: saleAfterAdminEdit.updatedAt.toISOString(),
    }],
    adminLogin.jar,
  );
  assert.equal(excessiveNotes.value.success, false);

  const invalidStaffApproval = await callAction(
    manifest,
    "src/app/(app)/sales/management-actions.ts",
    "updateSaleMetadata",
    [{
      id: persistedSale.id,
      notes: "Must not save",
      salesEmployeeId: registrationEmployees[0],
      originalUpdatedAt: saleAfterAdminEdit.updatedAt.toISOString(),
      adminPassword: "wrong",
    }],
    staffLogin.jar,
  );
  assert.deepEqual(invalidStaffApproval.value, {
    success: false,
    error: "Administrator authorization failed.",
  });

  const staffEdit = await callAction(
    manifest,
    "src/app/(app)/sales/management-actions.ts",
    "updateSaleMetadata",
    [{
      id: persistedSale.id,
      notes: "Updated by staff with approval",
      salesEmployeeId: registrationEmployees[0],
      originalUpdatedAt: saleAfterAdminEdit.updatedAt.toISOString(),
      adminPassword: password,
    }],
    staffLogin.jar,
  );
  assert.deepEqual(staffEdit.value, { success: true, changed: true });
  const saleAfterStaffEdit = (
    await db.query(`SELECT notes,"salesEmployeeId","updatedAt" FROM "Sale" WHERE id=$1`, [persistedSale.id])
  ).rows[0];
  assert.equal(saleAfterStaffEdit.notes, "Updated by staff with approval");
  assert.equal(saleAfterStaffEdit.salesEmployeeId, registrationEmployees[0]);
  const staffAudit = await db.query(
    `SELECT "userId","afterData" FROM "AuditLog" WHERE action='SALE_UPDATED' AND "entityId"=$1 ORDER BY "createdAt" DESC LIMIT 1`,
    [persistedSale.id],
  );
  assert.equal(staffAudit.rows[0].userId, staffId);
  assert.equal(staffAudit.rows[0].afterData.approvedByUserId, adminId);

  const staleEdit = await callAction(
    manifest,
    "src/app/(app)/sales/management-actions.ts",
    "updateSaleMetadata",
    [{
      id: persistedSale.id,
      notes: "Stale overwrite",
      salesEmployeeId: registrationEmployees[0],
      originalUpdatedAt: saleAfterAdminEdit.updatedAt.toISOString(),
    }],
    adminLogin.jar,
  );
  assert.equal(staleEdit.value.success, false);
  assert.match(staleEdit.value.error, /modified by another user/i);
  assert.equal(
    (await db.query(`SELECT notes FROM "Sale" WHERE id=$1`, [persistedSale.id])).rows[0].notes,
    "Updated by staff with approval",
  );

  startStage("sale cancellation request, authorization, lifecycle, and isolation");
  const saleBeforeCancellation = (
    await db.query(`SELECT "updatedAt",status FROM "Sale" WHERE id=$1`, [persistedSale.id])
  ).rows[0];
  const paymentCountBeforeCancellation = (
    await db.query(`SELECT count(*)::int AS count FROM "Payment" WHERE "saleId"=$1`, [persistedSale.id])
  ).rows[0].count;
  const movementCountBeforeCancellation = (
    await db.query(`SELECT count(*)::int AS count FROM "InventoryMovement" WHERE "saleId"=$1`, [persistedSale.id])
  ).rows[0].count;
  const originalIssueEvidenceBefore = (await db.query(`SELECT id,"saleItemId","productId","productBrandId",quantity,type,direction,
    "movementCost"::text AS cost,"costBasis" FROM "InventoryMovement" WHERE "saleId"=$1 AND type='SALE_ISSUE' ORDER BY id`, [persistedSale.id])).rows;
  const physicalRaceBaseline = (await db.query(`SELECT s."updatedAt",s."salesEmployeeId",
    to_char((SELECT min(i."dueDate") FROM "Installment" i WHERE i."saleId"=s.id AND i."scheduleCurrent"),'YYYY-MM-DD') AS first_due,
    (SELECT COALESCE(sum(i."scheduledAmount"),0)::text FROM "Installment" i WHERE i."saleId"=s.id AND i."scheduleCurrent") AS monthly
    FROM "Sale" s WHERE s.id=$1`, [persistedSale.id])).rows[0];
  const physicalRaceItems = (await db.query(`SELECT id,"productId","productBrandId",quantity,"unitPrice"::text AS price
    FROM "SaleItem" WHERE "saleId"=$1 AND effective ORDER BY id`, [persistedSale.id])).rows;
  const physicalCorrectionDrafts = ["receipt", "inspection"].map((operation, index) => ({
    saleId: persistedSale.id, requestKey: randomUUID(), reason: `Price review prepared before physical return ${operation}`,
    expectedUpdatedAt: physicalRaceBaseline.updatedAt.toISOString(), salesEmployeeId: physicalRaceBaseline.salesEmployeeId ?? "",
    inventoryRecordingErrorConfirmed: false,
    lines: physicalRaceItems.map((item, itemIndex) => ({ saleItemId: item.id, productId: item.productId,
      productBrandId: item.productBrandId, quantity: item.quantity,
      unitPrice: itemIndex === 0 ? (Number(item.price) + index + 1).toFixed(2) : item.price })),
    monthlyAmount: physicalRaceBaseline.monthly === "0" ? "1000.00" : physicalRaceBaseline.monthly,
    firstDueDate: physicalRaceBaseline.first_due ?? "2027-01-15",
  }));
  const physicalCorrectionReviews = [];
  for (const draft of physicalCorrectionDrafts) {
    const reviewed = await callAction(manifest, "src/app/(app)/sales/management-actions.ts", "reviewSaleFinancialCorrection", [draft], adminLogin.jar);
    assert.equal(reviewed.value.success, true, reviewed.value.error);
    physicalCorrectionReviews.push(reviewed.value.value);
  }
  const applyPhysicalCorrection = (index) => callAction(manifest, "src/app/(app)/sales/management-actions.ts", "applySaleFinancialCorrection",
    [physicalCorrectionDrafts[index], physicalCorrectionReviews[index].stateDigest, physicalCorrectionReviews[index].payloadDigest], adminLogin.jar);
  const requestedCancellation = await callAction(
    manifest,
    "src/app/(app)/sales/management-actions.ts",
    "requestSaleCancellation",
    [{ saleId: persistedSale.id, reason: "Customer requested cancellation", originalUpdatedAt: saleBeforeCancellation.updatedAt.toISOString() }],
    adminLogin.jar,
  );
  assert.equal(requestedCancellation.response.status, 200);
  assert.equal(requestedCancellation.value.success, true);
  assert.equal(requestedCancellation.value.status, "REQUESTED");
  const cancellationId = requestedCancellation.value.cancellationId;
  const cancellationRequestedRow = (
    await db.query(`SELECT status,"updatedAt","grossReceivedSnapshot" FROM "SaleCancellation" WHERE id=$1`, [cancellationId])
  ).rows[0];
  assert.equal(cancellationRequestedRow.status, "REQUESTED");
  assert.equal(
    (await db.query(`SELECT status FROM "Sale" WHERE id=$1`, [persistedSale.id])).rows[0].status,
    saleBeforeCancellation.status,
  );
  const blockedEdit = await callAction(
    manifest,
    "src/app/(app)/sales/management-actions.ts",
    "updateSaleMetadata",
    [{ id: persistedSale.id, notes: "Must remain blocked", salesEmployeeId: "", originalUpdatedAt: saleBeforeCancellation.updatedAt.toISOString() }],
    adminLogin.jar,
  );
  assert.equal(blockedEdit.value.success, false);
  assert.match(blockedEdit.value.error, /cancellation is in progress/i);
  const duplicateCancellation = await callAction(
    manifest,
    "src/app/(app)/sales/management-actions.ts",
    "requestSaleCancellation",
    [{ saleId: persistedSale.id, reason: "Duplicate", originalUpdatedAt: saleBeforeCancellation.updatedAt.toISOString() }],
    adminLogin.jar,
  );
  assert.equal(duplicateCancellation.value.success, false);
  assert.match(duplicateCancellation.value.error, /already exists/i);
  const approvedCancellation = await callAction(
    manifest,
    "src/app/(app)/sales/management-actions.ts",
    "approveSaleCancellation",
    [{ saleId: persistedSale.id, cancellationId, originalUpdatedAt: cancellationRequestedRow.updatedAt.toISOString() }],
    adminLogin.jar,
  );
  assert.deepEqual(approvedCancellation.value, { success: true, cancellationId, status: "APPROVED" });
  const cancellationApprovedRow = (
    await db.query(`SELECT "updatedAt" FROM "SaleCancellation" WHERE id=$1`, [cancellationId])
  ).rows[0];
  const settlementPending = await callAction(
    manifest,
    "src/app/(app)/sales/management-actions.ts",
    "beginSaleCancellationSettlement",
    [{ saleId: persistedSale.id, cancellationId, originalUpdatedAt: cancellationApprovedRow.updatedAt.toISOString() }],
    adminLogin.jar,
  );
  assert.deepEqual(settlementPending.value, { success: true, cancellationId, status: "SETTLEMENT_PENDING" });
  assert.equal((await db.query(`SELECT count(*)::int AS count FROM "SaleCancellationSettlement" WHERE "cancellationId"=$1`, [cancellationId])).rows[0].count, 1);
  assert.equal((await db.query(`SELECT count(*)::int AS count FROM "SaleRefund" sr JOIN "SaleCancellationSettlement" ss ON ss.id=sr."settlementId" WHERE ss."cancellationId"=$1`, [cancellationId])).rows[0].count, 0);
  assert.equal((await db.query(`SELECT count(*)::int AS count FROM "Payment" WHERE "saleId"=$1`, [persistedSale.id])).rows[0].count, paymentCountBeforeCancellation);
  assert.equal((await db.query(`SELECT count(*)::int AS count FROM "InventoryMovement" WHERE "saleId"=$1`, [persistedSale.id])).rows[0].count, movementCountBeforeCancellation);
  assert.deepEqual(
    (await db.query(`SELECT action FROM "AuditLog" WHERE "entityId"=$1 ORDER BY "createdAt"`, [cancellationId])).rows.map((row) => row.action),
    ["SALE_CANCELLATION_REQUESTED", "SALE_CANCELLATION_APPROVED", "SALE_CANCELLATION_SETTLEMENT_PENDING"],
  );

  startStage("authenticated settlement initialization, proposal, approval and rollback");
  const { rows: [openedParent] } = await db.query(
    'SELECT id FROM "SaleCancellationSettlement" WHERE "cancellationId"=$1', [cancellationId],
  );
  const openedScope = { saleId: persistedSale.id, cancellationId, settlementId: openedParent.id };
  const settlementAction = (action, input, jar) =>
    callAction(manifest, "src/app/(app)/sales/settlement-actions.ts", action, [input], jar);
  const initializedOpenedParent = await settlementAction("initializeSaleSettlement", {
    ...openedScope, expectedVersion: null, idempotencyKey: unique("opened-settlement"),
  }, adminLogin.jar);
  assert.equal(initializedOpenedParent.value.version, 1);
  const openedDetails = await settlementAction("readSaleSettlement", openedScope, adminLogin.jar);
  assert.equal(openedDetails.value.details.identity.approvalState, "INITIALIZED");
  assert.equal(openedDetails.value.details.identity.draftRevisionId, initializedOpenedParent.value.revisionId);
  await verifySettlementInitialization({
    db, adminJar: adminLogin.jar, staffJar: staffLogin.jar, password, adminId,
    customerId: persistedSale.customerId, collectorId: disabledEmployeeId, unique,
    nextBill: () => String(++saleIdentitySequence).padStart(4, "0"),
    call: (input, jar) => settlementAction("initializeSaleSettlement", input, jar),
    callRevision: settlementAction,
    callRefund: (action, input, jar) => callAction(manifest, "src/app/(app)/sales/refund-actions.ts", action, [input], jar),
    signInAnotherAdmin: async () => {
      const username = unique("settlement-other-admin");
      const alternatePassword = crypto.randomUUID();
      const alternateHash = await bcrypt.hash(alternatePassword, 8);
      await db.query(`INSERT INTO "User" (id,username,"passwordHash",role,"updatedAt")
        VALUES ($1,$2,$3,'ADMIN',NOW())`, [unique("settlement-admin"), username, alternateHash]);
      return (await signIn(username, alternatePassword)).jar;
    },
  });

  startStage("sale return planning, receipt, inspection, disposition, and retained approval");
  const returnActionFile = "src/app/(app)/sales/management-actions.ts";
  const cancellationWorkflow = (await db.query(`SELECT "updatedAt" FROM "SaleCancellation" WHERE id=$1`, [cancellationId])).rows[0];
  const returnSaleItems = (await db.query(`SELECT id,quantity FROM "SaleItem" WHERE "saleId"=$1 ORDER BY quantity DESC,id`, [persistedSale.id])).rows;
  assert.ok(returnSaleItems.length >= 2);
  const stockBeforeReturns = (await db.query(`SELECT id,"stockQuantity" FROM "Product" WHERE id=ANY(SELECT "productId" FROM "SaleItem" WHERE "saleId"=$1) ORDER BY id`, [persistedSale.id])).rows;
  const expectedPlanKey = unique("return-plan-expected");
  const expectedDraft = await callAction(manifest, returnActionFile, "createDraftSaleReturnPlan", [{
    saleId: persistedSale.id, cancellationId, expectedCancellationUpdatedAt: cancellationWorkflow.updatedAt.toISOString(),
    saleItemId: returnSaleItems[0].id, type: "RETURN_EXPECTED", quantity: returnSaleItems[0].quantity,
    idempotencyKey: expectedPlanKey,
  }], adminLogin.jar);
  assert.equal(expectedDraft.value.success, true);
  const expectedPlan = (await db.query(`SELECT id,status,"updatedAt" FROM "SaleReturnPlanItem" WHERE id=$1`, [expectedDraft.value.planId])).rows[0];
  const confirmedPlan = await callAction(manifest, returnActionFile, "confirmSaleReturnPlan", [{
    saleId: persistedSale.id, cancellationId, expectedCancellationUpdatedAt: cancellationWorkflow.updatedAt.toISOString(),
    planId: expectedPlan.id, expectedPlanUpdatedAt: expectedPlan.updatedAt.toISOString(),
  }], adminLogin.jar);
  assert.equal(confirmedPlan.value.success, true);
  assert.equal((await db.query(`SELECT status FROM "SaleReturnPlanItem" WHERE id=$1`, [expectedPlan.id])).rows[0].status, "CONFIRMED");
  const confirmedPlanReplay = await callAction(manifest, returnActionFile, "confirmSaleReturnPlan", [{
    saleId: persistedSale.id, cancellationId, expectedCancellationUpdatedAt: cancellationWorkflow.updatedAt.toISOString(),
    planId: expectedPlan.id, expectedPlanUpdatedAt: expectedPlan.updatedAt.toISOString(),
  }], adminLogin.jar);
  assert.equal(confirmedPlanReplay.value.success, true);
  assert.equal(confirmedPlanReplay.value.replayed, true);
  const unauthorizedConfirmation = await callAction(manifest, returnActionFile, "confirmSaleReturnPlan", [{
    saleId: persistedSale.id, cancellationId, expectedCancellationUpdatedAt: cancellationWorkflow.updatedAt.toISOString(),
    planId: expectedPlan.id, expectedPlanUpdatedAt: expectedPlan.updatedAt.toISOString(), adminPassword: "wrong",
  }], staffLogin.jar);
  assert.equal(unauthorizedConfirmation.value.success, false);
  assert.equal(unauthorizedConfirmation.value.code, "AUTHORIZATION");
  const overPlan = await callAction(manifest, returnActionFile, "createDraftSaleReturnPlan", [{
    saleId: persistedSale.id, cancellationId, expectedCancellationUpdatedAt: cancellationWorkflow.updatedAt.toISOString(),
    saleItemId: returnSaleItems[0].id, type: "MISSING_UNRESOLVED", quantity: 1,
    reason: "Would exceed sold quantity", idempotencyKey: unique("return-plan-over"),
  }], adminLogin.jar);
  assert.equal(overPlan.value.success, false);

  const retainedDraft = await callAction(manifest, returnActionFile, "createDraftSaleReturnPlan", [{
    saleId: persistedSale.id, cancellationId, expectedCancellationUpdatedAt: cancellationWorkflow.updatedAt.toISOString(),
    saleItemId: returnSaleItems[1].id, type: "RETAINED_BY_CUSTOMER", quantity: 1,
    reason: "Customer will retain this product", idempotencyKey: unique("return-plan-retained"),
  }], staffLogin.jar);
  assert.equal(retainedDraft.value.success, true);
  const retainedPlanOriginal = (await db.query(`SELECT id,"updatedAt" FROM "SaleReturnPlanItem" WHERE id=$1`, [retainedDraft.value.planId])).rows[0];
  const retainedUpdate = await callAction(manifest, returnActionFile, "updateDraftSaleReturnPlan", [{
    saleId: persistedSale.id, cancellationId, expectedCancellationUpdatedAt: cancellationWorkflow.updatedAt.toISOString(),
    planId: retainedPlanOriginal.id, expectedPlanUpdatedAt: retainedPlanOriginal.updatedAt.toISOString(),
    type: "RETAINED_BY_CUSTOMER", quantity: 1, reason: "Updated documented customer arrangement",
  }], staffLogin.jar);
  assert.equal(retainedUpdate.value.success, true);
  const staleRetainedUpdate = await callAction(manifest, returnActionFile, "updateDraftSaleReturnPlan", [{
    saleId: persistedSale.id, cancellationId, expectedCancellationUpdatedAt: cancellationWorkflow.updatedAt.toISOString(),
    planId: retainedPlanOriginal.id, expectedPlanUpdatedAt: retainedPlanOriginal.updatedAt.toISOString(),
    type: "RETAINED_BY_CUSTOMER", quantity: 1, reason: "Stale update",
  }], staffLogin.jar);
  assert.equal(staleRetainedUpdate.value.success, false);
  assert.equal(staleRetainedUpdate.value.code, "STALE_PLAN");
  const retainedPlan = (await db.query(`SELECT id,"updatedAt" FROM "SaleReturnPlanItem" WHERE id=$1`, [retainedDraft.value.planId])).rows[0];
  const staffRetained = await callAction(manifest, returnActionFile, "approveCustomerRetainedGoods", [{
    saleId: persistedSale.id, cancellationId, expectedCancellationUpdatedAt: cancellationWorkflow.updatedAt.toISOString(),
    planId: retainedPlan.id, expectedPlanUpdatedAt: retainedPlan.updatedAt.toISOString(),
    idempotencyKey: unique("retained-staff-denied"), arrangement: "Customer retains product", settlementReference: "RET-STAFF",
  }], staffLogin.jar);
  assert.equal(staffRetained.value.success, false);
  assert.equal(staffRetained.value.code, "AUTHORIZATION");
  const retainedKey = unique("retained-approved");
  const retainedApproval = await callAction(manifest, returnActionFile, "approveCustomerRetainedGoods", [{
    saleId: persistedSale.id, cancellationId, expectedCancellationUpdatedAt: cancellationWorkflow.updatedAt.toISOString(),
    planId: retainedPlan.id, expectedPlanUpdatedAt: retainedPlan.updatedAt.toISOString(),
    idempotencyKey: retainedKey, arrangement: "Customer retains product under documented arrangement", settlementReference: "RET-ADMIN",
  }], adminLogin.jar);
  assert.equal(retainedApproval.value.success, true);

  const receiptKey = unique("return-receipt");
  const receiptInput = {
    saleId: persistedSale.id, cancellationId, expectedCancellationUpdatedAt: cancellationWorkflow.updatedAt.toISOString(),
    idempotencyKey: receiptKey, reference: "PHYSICAL-001", notes: "Received for inspection",
    items: [{ saleItemId: returnSaleItems[0].id, quantity: returnSaleItems[0].quantity }],
  };
  await db.query(`
    CREATE FUNCTION reject_return_receipt_audit() RETURNS trigger AS $$
    BEGIN
      IF NEW.action = 'SALE_RETURN_RECEIPT_RECORDED' THEN RAISE EXCEPTION 'Injected return audit failure'; END IF;
      RETURN NEW;
    END;
    $$ LANGUAGE plpgsql;
    CREATE TRIGGER reject_return_receipt_audit_trigger BEFORE INSERT ON "AuditLog"
    FOR EACH ROW EXECUTE FUNCTION reject_return_receipt_audit();
  `);
  let receiptAuditFailure;
  try {
    receiptAuditFailure = await callAction(manifest, returnActionFile, "recordSaleReturnReceipt", [{ ...receiptInput, idempotencyKey: unique("return-receipt-audit-failure") }], staffLogin.jar);
  } finally {
    await db.query(`DROP TRIGGER reject_return_receipt_audit_trigger ON "AuditLog"`);
    await db.query(`DROP FUNCTION reject_return_receipt_audit()`);
  }
  assert.equal(receiptAuditFailure.value.success, false);
  assert.equal((await db.query(`SELECT count(*)::int AS count FROM "SaleReturnReceipt" WHERE reference='PHYSICAL-001'`)).rows[0].count, 0);
  const [correctionDuringReceipt, ...concurrentReceipts] = await Promise.all([
    applyPhysicalCorrection(0),
    callAction(manifest, returnActionFile, "recordSaleReturnReceipt", [receiptInput], staffLogin.jar),
    callAction(manifest, returnActionFile, "recordSaleReturnReceipt", [receiptInput], staffLogin.jar),
  ]);
  assert.equal(correctionDuringReceipt.value.success, false);
  assert.match(correctionDuringReceipt.value.error, /active cancellation|unable to confirm the correction/i);
  assert.ok(concurrentReceipts.every((entry) => entry.value.success));
  assert.equal(new Set(concurrentReceipts.map((entry) => entry.value.receiptId)).size, 1);
  const receipt = concurrentReceipts[0];
  const receiptReplay = await callAction(manifest, returnActionFile, "recordSaleReturnReceipt", [receiptInput], staffLogin.jar);
  assert.equal(receiptReplay.value.success, true);
  assert.equal(receiptReplay.value.replayed, true);
  assert.equal(receiptReplay.value.receiptId, receipt.value.receiptId);
  process.stdout.write("PASS Financial Sale Correction versus physical Product Returns receipt: pre-cancellation review rejected; concurrent authenticated receipts remained one idempotent record\n");
  const conflictingReceiptReplay = await callAction(manifest, returnActionFile, "recordSaleReturnReceipt", [{ ...receiptInput, notes: "Conflicting replay" }], staffLogin.jar);
  assert.equal(conflictingReceiptReplay.value.success, false);
  assert.equal(conflictingReceiptReplay.value.code, "IDEMPOTENCY_CONFLICT");
  const overReceipt = await callAction(manifest, returnActionFile, "recordSaleReturnReceipt", [{ ...receiptInput, idempotencyKey: unique("return-receipt-over") }], staffLogin.jar);
  assert.equal(overReceipt.value.success, false);
  const receiptRow = (await db.query(`SELECT "finalizedAt" FROM "SaleReturnReceipt" WHERE id=$1`, [receipt.value.receiptId])).rows[0];
  assert.ok(receiptRow.finalizedAt);
  const receiptItems = (await db.query(`SELECT id,quantity FROM "SaleReturnReceiptItem" WHERE "receiptId"=$1 ORDER BY id`, [receipt.value.receiptId])).rows;
  assert.equal(receiptItems.length, 1);

  const inspectionInput = {
    saleId: persistedSale.id, cancellationId, expectedCancellationUpdatedAt: cancellationWorkflow.updatedAt.toISOString(),
    idempotencyKey: unique("return-inspection"), notes: "Inspected after receipt",
    items: Array.from({ length: receiptItems[0].quantity }, (_, index) => ({ receiptItemId: receiptItems[0].id, quantity: 1, outcome: "RESTOCKABLE", conditionFinding: `Complete and undamaged unit ${index + 1}` })),
  };
  const [correctionDuringInspection, inspection] = await Promise.all([
    applyPhysicalCorrection(1),
    callAction(manifest, returnActionFile, "recordSaleReturnInspection", [inspectionInput], staffLogin.jar),
  ]);
  assert.equal(correctionDuringInspection.value.success, false);
  assert.match(correctionDuringInspection.value.error, /active cancellation|unable to confirm the correction/i);
  assert.equal(inspection.value.success, true);
  const physicalConflictState = (await db.query(`SELECT s."totalAmount"::text AS total,s.status,
    (SELECT count(*)::int FROM "SaleCorrection" c WHERE c."saleId"=s.id) AS corrections,
    (SELECT count(*)::int FROM "SaleItem" i WHERE i."saleId"=s.id AND i.effective) AS effective_items,
    (SELECT count(*)::int FROM "SaleItem" i WHERE i."saleId"=s.id AND NOT i.effective) AS inactive_items,
    (SELECT count(*)::int FROM "Payment" p WHERE p."saleId"=s.id AND p.status='POSTED') AS payments,
    (SELECT count(*)::int FROM "PaymentAllocation" a JOIN "Payment" p ON p.id=a."paymentId" WHERE p."saleId"=s.id AND p.status='POSTED') AS allocations,
    (SELECT count(*)::int FROM "SaleRefund" r JOIN "SaleCancellationSettlement" ss ON ss.id=r."settlementId" JOIN "SaleCancellation" c ON c.id=ss."cancellationId" WHERE c."saleId"=s.id) AS refunds,
    (SELECT count(*)::int FROM "EmployeeCommissionSource" x JOIN "SaleItem" i ON i.id=x."saleItemId" WHERE i."saleId"=s.id) AS commission_sources,
    (SELECT count(*)::int FROM "EmployeeCommissionAdjustment" a WHERE a."sourceType"='SALES' AND a."sourceId" IN
      (SELECT x.id FROM "EmployeeCommissionSource" x JOIN "SaleItem" i ON i.id=x."saleItemId" WHERE i."saleId"=s.id)) AS commission_adjustments
    FROM "Sale" s WHERE s.id=$1`, [persistedSale.id])).rows[0];
  const financialCounts = (await db.query(`SELECT
    (SELECT count(*)::int FROM "PaymentAllocation" a JOIN "Payment" p ON p.id=a."paymentId" WHERE p."saleId"=$1 AND p.status='POSTED') AS allocations,
    (SELECT count(*)::int FROM "EmployeeCommissionSource" x JOIN "SaleItem" i ON i.id=x."saleItemId" WHERE i."saleId"=$1) AS commission_sources`, [persistedSale.id])).rows[0];
  assert.deepEqual(physicalConflictState, { total: String(persistedSale.totalAmount), status: persistedSale.status,
    corrections: 0, effective_items: physicalRaceItems.length, inactive_items: 0, payments: paymentCountBeforeCancellation,
    allocations: financialCounts.allocations, refunds: 0, commission_sources: financialCounts.commission_sources, commission_adjustments: 0 });
  assert.deepEqual((await db.query(`SELECT id,"saleItemId","productId","productBrandId",quantity,type,direction,
    "movementCost"::text AS cost,"costBasis" FROM "InventoryMovement" WHERE "saleId"=$1 AND type='SALE_ISSUE' ORDER BY id`, [persistedSale.id])).rows, originalIssueEvidenceBefore);
  process.stdout.write("PASS Financial Sale Correction versus physical Product Returns inspection: stale review rejected; financial, effective-item, commission and original-issue evidence unchanged\n");
  const inspectionItemsForDisposition = (await db.query(`SELECT i.id FROM "SaleReturnInspectionItem" i WHERE i."inspectionId"=$1 ORDER BY i.id`, [inspection.value.inspectionId])).rows;
  const dispositions = [];
  for (const inspectionItem of inspectionItemsForDisposition) {
    const disposition = await callAction(manifest, returnActionFile, "confirmInspectedSaleReturnDisposition", [{
      saleId: persistedSale.id, cancellationId, expectedCancellationUpdatedAt: cancellationWorkflow.updatedAt.toISOString(),
      inspectionItemId: inspectionItem.id, idempotencyKey: unique("return-disposition"), reason: "Verified physical condition",
    }], adminLogin.jar);
    assert.equal(disposition.value.success, true);
    assert.ok(disposition.value.dispositionId);
    dispositions.push(disposition.value.dispositionId);
  }
  const duplicateDisposition = await callAction(manifest, returnActionFile, "confirmInspectedSaleReturnDisposition", [{
    saleId: persistedSale.id, cancellationId, expectedCancellationUpdatedAt: cancellationWorkflow.updatedAt.toISOString(),
    inspectionItemId: inspectionItemsForDisposition[0].id, idempotencyKey: unique("return-disposition-duplicate"), reason: "Duplicate source",
  }], adminLogin.jar);
  assert.equal(duplicateDisposition.value.success, false);
  assert.equal((await db.query(`SELECT count(*)::int AS count FROM "InventoryMovement" WHERE type='RETURN_RESTOCK' AND "saleId"=$1`, [persistedSale.id])).rows[0].count, 0);
  assert.deepEqual((await db.query(`SELECT id,"stockQuantity" FROM "Product" WHERE id=ANY(SELECT "productId" FROM "SaleItem" WHERE "saleId"=$1) ORDER BY id`, [persistedSale.id])).rows, stockBeforeReturns);
  startStage("verified inventory restoration, replay, authorization, and rollback");
  const dispositionRows = (await db.query(`SELECT d.id,d.quantity,d."originalProductId" FROM "SaleReturnDisposition" d WHERE d.id=ANY($1::text[]) ORDER BY d.id`, [dispositions])).rows;
  const dispositionRow = dispositionRows[0];
  const stockBeforeRestoration = (await db.query(`SELECT "stockQuantity" FROM "Product" WHERE id=$1`, [dispositionRow.originalProductId])).rows[0].stockQuantity;
  const restorationInput = {
    saleId: persistedSale.id, cancellationId, expectedCancellationUpdatedAt: cancellationWorkflow.updatedAt.toISOString(),
    dispositionIds: dispositionRows.map((row) => row.id), idempotencyKey: unique("return-restoration"), reason: "Verified physical return restored to original inventory",
  };
  const unauthorizedRestoration = await callAction(manifest, returnActionFile, "restoreSaleReturnStock", [{ ...restorationInput, adminPassword: "wrong" }], staffLogin.jar);
  assert.equal(unauthorizedRestoration.value.success, false);
  assert.equal(unauthorizedRestoration.value.code, "AUTHORIZATION");
  await db.query(`
    CREATE FUNCTION reject_return_restoration_audit() RETURNS trigger AS $$
    BEGIN
      IF NEW.action = 'SALE_RETURN_STOCK_RESTORED' THEN RAISE EXCEPTION 'Injected restoration audit failure'; END IF;
      RETURN NEW;
    END;
    $$ LANGUAGE plpgsql;
    CREATE TRIGGER reject_return_restoration_audit_trigger BEFORE INSERT ON "AuditLog"
    FOR EACH ROW EXECUTE FUNCTION reject_return_restoration_audit();
  `);
  let restorationAuditFailure;
  try {
    restorationAuditFailure = await callAction(manifest, returnActionFile, "restoreSaleReturnStock", [{ ...restorationInput, idempotencyKey: unique("return-restoration-audit-failure") }], adminLogin.jar);
  } finally {
    await db.query(`DROP TRIGGER reject_return_restoration_audit_trigger ON "AuditLog"`);
    await db.query(`DROP FUNCTION reject_return_restoration_audit()`);
  }
  assert.equal(restorationAuditFailure.value.success, false);
  assert.equal((await db.query(`SELECT "stockQuantity" FROM "Product" WHERE id=$1`, [dispositionRow.originalProductId])).rows[0].stockQuantity, stockBeforeRestoration);
  assert.equal((await db.query(`SELECT count(*)::int AS count FROM "InventoryMovement" WHERE "returnDispositionId"=ANY($1::text[])`, [dispositions])).rows[0].count, 0);
  const concurrentRestorations = await Promise.all([
    callAction(manifest, returnActionFile, "restoreSaleReturnStock", [restorationInput], adminLogin.jar),
    callAction(manifest, returnActionFile, "restoreSaleReturnStock", [restorationInput], adminLogin.jar),
  ]);
  assert.ok(concurrentRestorations.every((entry) => entry.response.status === 200 && entry.value.success));
  assert.equal((await db.query(`SELECT "stockQuantity" FROM "Product" WHERE id=$1`, [dispositionRow.originalProductId])).rows[0].stockQuantity, stockBeforeRestoration + dispositionRows.reduce((sum, row) => sum + row.quantity, 0));
  assert.equal((await db.query(`SELECT count(*)::int AS count FROM "InventoryMovement" WHERE "returnDispositionId"=ANY($1::text[]) AND type='RETURN_RESTOCK'`, [dispositions])).rows[0].count, dispositions.length);
  assert.equal((await db.query(`SELECT count(*)::int AS count FROM "AuditLog" WHERE action='SALE_RETURN_STOCK_RESTORED' AND "entityId"=$1`, [restorationInput.idempotencyKey])).rows[0].count, 1);
  const restorationReplay = await callAction(manifest, returnActionFile, "restoreSaleReturnStock", [restorationInput], adminLogin.jar);
  assert.equal(restorationReplay.value.success, true);
  assert.equal(restorationReplay.value.replayed, true);
  const conflictingRestoration = await callAction(manifest, returnActionFile, "restoreSaleReturnStock", [{ ...restorationInput, reason: "Conflicting restoration reason" }], adminLogin.jar);
  assert.equal(conflictingRestoration.value.success, false);
  assert.equal(conflictingRestoration.value.code, "IDEMPOTENCY_CONFLICT");
  const authorizedStaffConflict = await callAction(manifest, returnActionFile, "restoreSaleReturnStock", [{ ...restorationInput, idempotencyKey: unique("staff-restoration-overlap"), adminPassword: password }], staffLogin.jar);
  assert.equal(authorizedStaffConflict.value.success, false);
  assert.equal(authorizedStaffConflict.value.code, "RESTORATION_CONFLICT");
  assert.equal((await db.query(`SELECT count(*)::int AS count FROM "InventoryMovement" WHERE type='RETURN_RESTOCK' AND "saleId"=$1`, [persistedSale.id])).rows[0].count, dispositions.length);
  assert.equal((await db.query(`SELECT status FROM "Sale" WHERE id=$1`, [persistedSale.id])).rows[0].status, persistedSale.status);
  assert.equal((await db.query(`SELECT status FROM "SaleCancellation" WHERE id=$1`, [cancellationId])).rows[0].status, "SETTLEMENT_PENDING");
  assert.equal((await db.query(`SELECT "approvedRetainedAmount"::text AS amount FROM "SaleCancellationSettlement" WHERE "cancellationId"=$1`, [cancellationId])).rows[0].amount, "0.00");
  assert.equal((await db.query(`SELECT "approvedRetainedAmount"::text AS amount FROM "SaleCancellationSettlement" WHERE "cancellationId"=$1`, [cancellationId])).rows[0].amount, "0.00");
  assert.equal((await db.query(`SELECT count(*)::int AS count FROM "SaleReturnReceipt" WHERE "saleReturnId"=(SELECT id FROM "SaleReturn" WHERE "cancellationId"=$1)`, [cancellationId])).rows[0].count, 1);
  assert.equal((await db.query(`SELECT count(*)::int AS count FROM "AuditLog" WHERE action='SALE_RETURN_RECEIPT_RECORDED' AND "entityId"=$1`, [receipt.value.receiptId])).rows[0].count, 1);

  async function insertCancellationTestSale(label, itemCount = 0) {
    const id = unique(`cancel-${label}`);
    const billNumber = String(++saleIdentitySequence).padStart(4, "0");
    const itemIds = Array.from({ length: itemCount }, (_, index) => unique(index ? "historical-exception-item" : "historical-item"));
    await db.query("BEGIN");
    try {
      await db.query(`INSERT INTO "Sale" (id,"billNumber","customerId","totalAmount","advancePayment",status,"updatedAt") VALUES ($1,$2,$3,1000,100,'ACTIVE',NOW())`, [id, billNumber, persistedSale.customerId]);
      for (const [index, itemId] of itemIds.entries()) {
        const unitPrice = 1000 / itemCount;
        await db.query(`INSERT INTO "SaleItem" (id,"saleId","productId","productBrandId","productName",quantity,"unitPrice","lineTotal")
          VALUES ($1,$2,$3,$4,$5,1,$6,$6)`,
        [itemId, id, brandedProductId, productBrandId, index ? "Historical exception item" : "Historical branded item", unitPrice]);
      }
      await db.query(`INSERT INTO "Installment" (id,"saleId","installmentNumber","dueDate","scheduledAmount","createdAt","updatedAt")
        VALUES ($1,$2,1,'2027-01-15',900,NOW(),NOW())`, [unique("cancellation-fixture-installment"), id]);
      await db.query("COMMIT");
    } catch (error) {
      await db.query("ROLLBACK");
      throw error;
    }
    return { ...(await db.query(`SELECT id,"updatedAt" FROM "Sale" WHERE id=$1`, [id])).rows[0], itemId: itemIds[0], exceptionItemId: itemIds[1] };
  }
  const restoredCostEvidence = (await db.query(`SELECT "costBasis","movementCost"::text,quantity FROM "InventoryMovement"
    WHERE "returnDispositionId"=ANY($1::text[]) AND "productId"=$2`, [dispositions,standardProductId])).rows;
  assert.ok(restoredCostEvidence.length > 0);
  for (const row of restoredCostEvidence) {
    assert.equal(row.costBasis, "ORIGINAL_SALE");
    assert.equal(row.movementCost, row.quantity === 1 ? "700.01" : "1400.02");
  }
  assert.deepEqual((await db.query(`SELECT id,"saleItemId","productId","productBrandId",quantity,type,direction,
    "movementCost"::text AS cost,"costBasis" FROM "InventoryMovement" WHERE "saleId"=$1 AND type='SALE_ISSUE' ORDER BY id`, [persistedSale.id])).rows,
    originalIssueEvidenceBefore);
  const physicalRestorationProvenance = (await db.query(`SELECT restored.id AS movement_id,restored.quantity AS restored_quantity,
    restored."movementCost"::text AS restored_cost,restored."costBasis" AS restored_basis,d.quantity AS disposition_quantity,
    d."sourceIssueMovementId",d."saleItemId" AS disposition_item_id,source.type AS source_type,source."saleId" AS source_sale_id,source."saleItemId" AS source_item_id,
    source."productId" AS source_product_id,source."productBrandId" AS source_brand_id,source.quantity AS source_quantity,
    source."movementCost"::text AS source_cost
    FROM "InventoryMovement" restored JOIN "SaleReturnDisposition" d ON d.id=restored."returnDispositionId"
    JOIN "InventoryMovement" source ON source.id=d."sourceIssueMovementId"
    WHERE restored."returnDispositionId"=ANY($1::text[]) ORDER BY restored.id`, [dispositions])).rows;
  assert.equal(physicalRestorationProvenance.length, dispositions.length);
  for (const row of physicalRestorationProvenance) {
    assert.equal(row.source_type, "SALE_ISSUE");
    assert.equal(row.source_sale_id, persistedSale.id);
    assert.equal(row.source_item_id, row.disposition_item_id);
    assert.equal(row.source_product_id, standardProductId);
    assert.equal(row.source_brand_id, null);
    assert.equal(row.restored_quantity, row.disposition_quantity);
    assert.equal(row.restored_basis, "ORIGINAL_SALE");
    assert.equal(row.restored_cost, row.restored_quantity === row.source_quantity ? row.source_cost : "700.01");
  }
  assert.equal((await db.query(`SELECT source.quantity-COALESCE(sum(restored.quantity),0) AS remaining
    FROM "InventoryMovement" source LEFT JOIN "SaleReturnDisposition" d ON d."sourceIssueMovementId"=source.id
    LEFT JOIN "InventoryMovement" restored ON restored."returnDispositionId"=d.id AND restored.type='RETURN_RESTOCK'
    WHERE source."saleId"=$1 AND source.type='SALE_ISSUE' AND source."productId"=$2
    GROUP BY source.id,source.quantity ORDER BY source.id LIMIT 1`, [persistedSale.id,standardProductId])).rows[0].remaining, "0");
  process.stdout.write("PASS physical Product Returns provenance and costing: original issue rows immutable; each restock links to its sale-item source at ORIGINAL_SALE cost with no duplicate restored quantity\n");
  const historical = await insertCancellationTestSale("historical-no-issue", 2);
  const historicalItem = historical.itemId;
  const historicalStock = async () => (await db.query(`SELECT p."stockQuantity" AS base,b."stockQuantity" AS brand FROM "Product" p JOIN "ProductBrand" b ON b."productId"=p.id WHERE b.id=$1`, [productBrandId])).rows[0];
  const historicalBefore = await historicalStock();
  async function historicalAction(name, input) {
    const { response, value } = await callAction(manifest, returnActionFile, name, [input], adminLogin.jar);
    assert.equal(response.status, 200);
    return value;
  }
  const historicalRequest = await historicalAction("requestSaleCancellation", { saleId: historical.id, reason: "Historical inventory verification", originalUpdatedAt: historical.updatedAt.toISOString() });
  assert.equal(historicalRequest.success, true);
  const historicalScope = { saleId: historical.id, cancellationId: historicalRequest.cancellationId };
  const historicalVersion = async () => (await db.query(`SELECT "updatedAt" FROM "SaleCancellation" WHERE id=$1`, [historicalScope.cancellationId])).rows[0].updatedAt.toISOString();
  for (const action of ["approveSaleCancellation", "beginSaleCancellationSettlement"]) {
    assert.equal((await historicalAction(action, { ...historicalScope, originalUpdatedAt: await historicalVersion() })).success, true);
  }
  const historicalWorkflow = { ...historicalScope, expectedCancellationUpdatedAt: await historicalVersion() };
  const draft = await historicalAction("createDraftSaleReturnPlan", { ...historicalWorkflow, saleItemId: historicalItem, type: "RETURN_EXPECTED", quantity: 1, idempotencyKey: unique("historical-plan") });
  assert.equal(draft.success, true);
  const { rows: [historicalPlan] } = await db.query(`SELECT "updatedAt" FROM "SaleReturnPlanItem" WHERE id=$1`, [draft.planId]);
  assert.equal((await historicalAction("confirmSaleReturnPlan", { ...historicalWorkflow, planId: draft.planId, expectedPlanUpdatedAt: historicalPlan.updatedAt.toISOString() })).success, true);
  const receiptResult = await historicalAction("recordSaleReturnReceipt", { ...historicalWorkflow, idempotencyKey: unique("historical-receipt"), items: [{ saleItemId: historicalItem, quantity: 1 }] });
  assert.equal(receiptResult.success, true);
  const { rows: [historicalReceiptItem] } = await db.query(`SELECT id FROM "SaleReturnReceiptItem" WHERE "receiptId"=$1`, [receiptResult.receiptId]);
  const inspectionResult = await historicalAction("recordSaleReturnInspection", { ...historicalWorkflow, idempotencyKey: unique("historical-inspection"), items: [{ receiptItemId: historicalReceiptItem.id, quantity: 1, outcome: "RESTOCKABLE", conditionFinding: "Physically sound, original destination unverified" }] });
  assert.equal(inspectionResult.success, true);
  const { rows: [historicalInspectionItem] } = await db.query(`SELECT id,outcome FROM "SaleReturnInspectionItem" WHERE "inspectionId"=$1`, [inspectionResult.inspectionId]);
  assert.equal(historicalInspectionItem.outcome, "RESTOCKABLE");
  assert.deepEqual(await historicalAction("confirmInspectedSaleReturnDisposition", { ...historicalWorkflow, inspectionItemId: historicalInspectionItem.id, idempotencyKey: unique("historical-disposition") }), { success: true, unresolvedProvenance: true });
  assert.equal((await db.query(`SELECT count(*)::int AS count FROM "SaleReturnDisposition" WHERE "saleItemId"=$1`, [historicalItem])).rows[0].count, 0);
  assert.equal((await db.query(`SELECT count(*)::int AS count FROM "InventoryMovement" WHERE "saleId"=$1`, [historical.id])).rows[0].count, 0);
  assert.deepEqual(await historicalStock(), historicalBefore);
  const rejectedSale = await insertCancellationTestSale("reject");
  const staffRequest = await callAction(manifest, "src/app/(app)/sales/management-actions.ts", "requestSaleCancellation", [{ saleId: rejectedSale.id, reason: "Staff request", originalUpdatedAt: rejectedSale.updatedAt.toISOString(), adminPassword: password }], staffLogin.jar);
  assert.equal(staffRequest.value.success, true);
  const staffCancellation = (await db.query(`SELECT id,"updatedAt","requestedByUserId" FROM "SaleCancellation" WHERE "saleId"=$1`, [rejectedSale.id])).rows[0];
  assert.equal(staffCancellation.requestedByUserId, staffId);
  const rejected = await callAction(manifest, "src/app/(app)/sales/management-actions.ts", "rejectSaleCancellation", [{ saleId: rejectedSale.id, cancellationId: staffCancellation.id, reason: "Request not accepted", originalUpdatedAt: staffCancellation.updatedAt.toISOString() }], adminLogin.jar);
  assert.equal(rejected.value.status, "REJECTED");

  const abandonedSale = await insertCancellationTestSale("abandon");
  const abandonRequest = await callAction(manifest, "src/app/(app)/sales/management-actions.ts", "requestSaleCancellation", [{ saleId: abandonedSale.id, reason: "Temporary request", originalUpdatedAt: abandonedSale.updatedAt.toISOString() }], adminLogin.jar);
  const abandonRow = (await db.query(`SELECT "updatedAt" FROM "SaleCancellation" WHERE id=$1`, [abandonRequest.value.cancellationId])).rows[0];
  const abandonedCancellation = await callAction(manifest, "src/app/(app)/sales/management-actions.ts", "abandonSaleCancellation", [{ saleId: abandonedSale.id, cancellationId: abandonRequest.value.cancellationId, reason: "Customer withdrew request", originalUpdatedAt: abandonRow.updatedAt.toISOString() }], adminLogin.jar);
  assert.equal(abandonedCancellation.value.status, "ABANDONED");

  const concurrentSale = await insertCancellationTestSale("concurrent");
  const concurrentRequests = await Promise.all(Array.from({ length: 2 }, () => callAction(manifest, "src/app/(app)/sales/management-actions.ts", "requestSaleCancellation", [{ saleId: concurrentSale.id, reason: "Concurrent request", originalUpdatedAt: concurrentSale.updatedAt.toISOString() }], adminLogin.jar)));
  assert.equal(concurrentRequests.filter((entry) => entry.value.success).length, 1);
  assert.equal((await db.query(`SELECT count(*)::int AS count FROM "SaleCancellation" WHERE "saleId"=$1 AND status IN ('REQUESTED','APPROVED','SETTLEMENT_PENDING')`, [concurrentSale.id])).rows[0].count, 1);

  const cancellationRollbackSale = await insertCancellationTestSale("rollback");
  await db.query(`
    CREATE FUNCTION reject_cancellation_audit() RETURNS trigger AS $$
    BEGIN
      IF NEW.action = 'SALE_CANCELLATION_REQUESTED' THEN
        RAISE EXCEPTION 'Injected cancellation audit failure';
      END IF;
      RETURN NEW;
    END;
    $$ LANGUAGE plpgsql;
    CREATE TRIGGER reject_cancellation_audit_trigger
    BEFORE INSERT ON "AuditLog"
    FOR EACH ROW EXECUTE FUNCTION reject_cancellation_audit();
  `);
  let auditFailure;
  try {
    auditFailure = await callAction(manifest, "src/app/(app)/sales/management-actions.ts", "requestSaleCancellation", [{ saleId: cancellationRollbackSale.id, reason: "Must roll back", originalUpdatedAt: cancellationRollbackSale.updatedAt.toISOString() }], adminLogin.jar);
  } finally {
    await db.query(`DROP TRIGGER reject_cancellation_audit_trigger ON "AuditLog"`);
    await db.query(`DROP FUNCTION reject_cancellation_audit()`);
  }
  assert.equal(auditFailure.value.success, false);
  assert.equal((await db.query(`SELECT count(*)::int AS count FROM "SaleCancellation" WHERE "saleId"=$1`, [cancellationRollbackSale.id])).rows[0].count, 0);

  await db.query(`UPDATE "Customer" SET "fullName"='Changed after sale',"updatedAt"=NOW() WHERE id=$1`, [persistedSale.customerId]);
  assert.equal(
    (await db.query(`SELECT "fullName" FROM "SaleCustomerSnapshot" WHERE "saleId"=$1`, [persistedSale.id])).rows[0].fullName,
    staffSale.entered.fullName,
  );

  startStage("existing-customer matching and authorized profile updates");
  const existingCustomer = (
    await db.query(
      `SELECT id,"fullName",nic,mobile,"additionalMobile",address,area,"guarantorDetails"
       FROM "Customer" WHERE id=$1`,
      [persistedSale.customerId],
    )
  ).rows[0];
  const profileBill = String(++saleIdentitySequence).padStart(4, "0");
  const enteredProfile = {
    billNumber: profileBill,
    fullName: "Authorized Profile Update",
    address: "Authorized profile address",
    nic: existingCustomer.nic,
    mobile: existingCustomer.mobile,
    additionalMobile: existingCustomer.additionalMobile ?? "",
    area: "Authorized Area",
    guarantorDetails: "Authorized guarantor",
  };
  const lookup = await callAction(
    manifest,
    "src/app/(app)/sales/actions.ts",
    "checkSaleCustomerRecords",
    [enteredProfile],
    staffLogin.jar,
  );
  assert.equal(lookup.value?.success, true);
  assert.equal(lookup.value?.matches?.[0]?.customerId, existingCustomer.id);
  assert.equal(lookup.value?.newCustomerAllowed, false);

  await db.query(
    `DELETE FROM "AuditLog" WHERE "userId"=$1 AND "entityType"='Security'`,
    [staffId],
  );
  const deniedProfileUpdate = await callAction(
    manifest,
    "src/app/(app)/sales/actions.ts",
    "confirmSaleCustomerRecord",
    [{ entered: enteredProfile, selectedCustomerId: existingCustomer.id, details: null, updateCustomerProfile: true, adminPassword: "wrong" }],
    staffLogin.jar,
  );
  assert.equal(deniedProfileUpdate.value?.success, false);
  assert.equal(
    (await db.query(`SELECT "fullName" FROM "Customer" WHERE id=$1`, [existingCustomer.id])).rows[0].fullName,
    existingCustomer.fullName,
  );

  const approvedProfileUpdate = await callAction(
    manifest,
    "src/app/(app)/sales/actions.ts",
    "confirmSaleCustomerRecord",
    [{ entered: enteredProfile, selectedCustomerId: existingCustomer.id, details: null, updateCustomerProfile: true, adminPassword: password }],
    staffLogin.jar,
  );
  assert.equal(approvedProfileUpdate.value?.success, true, JSON.stringify(approvedProfileUpdate.value));
  const profileForm = new FormData();
  for (const [key, value] of Object.entries(enteredProfile)) profileForm.set(key, value);
  profileForm.set("salesEmployeeId", registrationEmployees[0]);
  profileForm.set("notes", "Authorized profile integration test");
  profileForm.set("items", JSON.stringify([{ productId: standardProductId, productBrandId: null, quantity: 1, unitPrice: "1000" }]));
  profileForm.set("advancePayment", "0");
  profileForm.set("monthlyInstallmentAmount", "1000");
  profileForm.set("saleDate", "2026-01-15");
  profileForm.set("firstInstallmentDate", "2026-02-15");
  profileForm.set("verificationToken", approvedProfileUpdate.value.token);
  profileForm.set("selectedCustomerId", existingCustomer.id);
  profileForm.set("updateCustomerProfile", "0");
  const tamperedProfileDecision = await callAction(
    manifest,
    "src/app/(app)/sales/actions.ts",
    "createSaleRegistration",
    [{}, profileForm],
    staffLogin.jar,
  );
  assert.deepEqual(tamperedProfileDecision.value, { error: "verification" });
  profileForm.set("updateCustomerProfile", "1");
  const profileSaleResult = await callAction(
    manifest,
    "src/app/(app)/sales/actions.ts",
    "createSaleRegistration",
    [{}, profileForm],
    staffLogin.jar,
  );
  assert.ok([200, 303].includes(profileSaleResult.response.status));
  assert.equal(
    (await db.query(`SELECT "fullName" FROM "Customer" WHERE id=$1`, [existingCustomer.id])).rows[0].fullName,
    enteredProfile.fullName,
  );
  assert.equal(
    (await db.query(`SELECT count(*)::int AS count FROM "Customer" WHERE id=$1`, [existingCustomer.id])).rows[0].count,
    1,
  );
  assert.equal(
    (await db.query(`SELECT "fullName" FROM "SaleCustomerSnapshot" WHERE "saleId"=$1`, [persistedSale.id])).rows[0].fullName,
    staffSale.entered.fullName,
  );
  assert.equal(
    (await db.query(`SELECT count(*)::int AS count FROM "AuditLog" WHERE action='CUSTOMER_UPDATED_DURING_SALE' AND "entityId"=$1`, [existingCustomer.id])).rows[0].count,
    1,
  );

  const rollbackProfileBill = String(++saleIdentitySequence).padStart(4, "0");
  const rollbackProfile = {
    ...enteredProfile,
    billNumber: rollbackProfileBill,
    fullName: "Profile Update Must Roll Back",
  };
  const rollbackProfileConfirmation = await callAction(
    manifest,
    "src/app/(app)/sales/actions.ts",
    "confirmSaleCustomerRecord",
    [{ entered: rollbackProfile, selectedCustomerId: existingCustomer.id, details: null, updateCustomerProfile: true }],
    adminLogin.jar,
  );
  assert.equal(rollbackProfileConfirmation.value?.success, true);
  const rollbackProfileForm = new FormData();
  for (const [key, value] of Object.entries(rollbackProfile)) rollbackProfileForm.set(key, value);
  rollbackProfileForm.set("salesEmployeeId", registrationEmployees[0]);
  rollbackProfileForm.set("notes", "Rollback profile integration test");
  rollbackProfileForm.set("items", JSON.stringify([{ productId: limitedProductId, productBrandId: null, quantity: 1, unitPrice: "750" }]));
  rollbackProfileForm.set("advancePayment", "0");
  rollbackProfileForm.set("monthlyInstallmentAmount", "750");
  rollbackProfileForm.set("saleDate", "2026-01-15");
  rollbackProfileForm.set("firstInstallmentDate", "2026-02-15");
  rollbackProfileForm.set("verificationToken", rollbackProfileConfirmation.value.token);
  rollbackProfileForm.set("selectedCustomerId", existingCustomer.id);
  rollbackProfileForm.set("updateCustomerProfile", "1");
  await db.query(`UPDATE "Sale" SET "billNumber"=$1 WHERE id=$2`, [rollbackProfileBill, persistedSale.id]);
  const rolledBackProfileSale = await callAction(
    manifest,
    "src/app/(app)/sales/actions.ts",
    "createSaleRegistration",
    [{}, rollbackProfileForm],
    adminLogin.jar,
  );
  assert.deepEqual(rolledBackProfileSale.value, { error: "duplicate" });
  await db.query(`UPDATE "Sale" SET "billNumber"=$1 WHERE id=$2`, [staffSale.billNumber, persistedSale.id]);
  assert.equal(
    (await db.query(`SELECT "fullName" FROM "Customer" WHERE id=$1`, [existingCustomer.id])).rows[0].fullName,
    enteredProfile.fullName,
  );
  assert.equal(
    (await db.query(`SELECT count(*)::int AS count FROM "AuditLog" WHERE action='CUSTOMER_UPDATED_DURING_SALE' AND "entityId"=$1`, [existingCustomer.id])).rows[0].count,
    1,
  );
  assert.equal(
    (await db.query(`SELECT "stockQuantity" FROM "Product" WHERE id=$1`, [limitedProductId])).rows[0].stockQuantity,
    1,
  );

  const anonymousSale = await verifiedSaleForm(manifest, staffLogin.jar, {
    items: [{ productId: standardProductId, productBrandId: null, quantity: 1, unitPrice: "1000" }],
  });
  const anonymousResult = await callAction(
    manifest,
    "src/app/(app)/sales/actions.ts",
    "createSaleRegistration",
    [{}, anonymousSale.form],
  );
  assert.ok([200, 302, 303, 307, 308].includes(anonymousResult.response.status));
  assert.equal((await db.query(`SELECT count(*)::int AS count FROM "Sale" WHERE "billNumber"=$1`, [anonymousSale.billNumber])).rows[0].count, 0);

  const adminSale = await verifiedSaleForm(manifest, adminLogin.jar, {
    items: [{ productId: standardProductId, productBrandId: null, quantity: 1, unitPrice: "1000" }],
    advancePayment: "1000",
    monthlyInstallmentAmount: "0",
  });
  await callAction(manifest, "src/app/(app)/sales/actions.ts", "createSaleRegistration", [{}, adminSale.form], adminLogin.jar);
  assert.deepEqual(
    (await db.query(`SELECT status FROM "Sale" WHERE "billNumber"=$1`, [adminSale.billNumber])).rows[0],
    { status: "PAID" },
  );

  const insufficientProduct = await verifiedSaleForm(manifest, staffLogin.jar, {
    items: [{ productId: limitedProductId, productBrandId: null, quantity: 2, unitPrice: "750" }],
  });
  const insufficientProductResult = await callAction(manifest, "src/app/(app)/sales/actions.ts", "createSaleRegistration", [{}, insufficientProduct.form], staffLogin.jar);
  assert.deepEqual(insufficientProductResult.value, { error: "stock" });

  const insufficientBrand = await verifiedSaleForm(manifest, staffLogin.jar, {
    items: [{ productId: brandedProductId, productBrandId, quantity: 2, unitPrice: "900" }],
  });
  const insufficientBrandResult = await callAction(manifest, "src/app/(app)/sales/actions.ts", "createSaleRegistration", [{}, insufficientBrand.form], staffLogin.jar);
  assert.deepEqual(insufficientBrandResult.value, { error: "stock" });
  const wrongOwner = await verifiedSaleForm(manifest, adminLogin.jar, {
    items: [{ productId: standardProductId, productBrandId, quantity: 1, unitPrice: "1000" }],
  });
  const wrongOwnerResult = await callAction(manifest, "src/app/(app)/sales/actions.ts", "createSaleRegistration", [{}, wrongOwner.form], adminLogin.jar);
  assert.equal(wrongOwnerResult.response.status, 200);
  assert.deepEqual(wrongOwnerResult.value, { error: "product-brand" });
  assert.equal((await db.query(`SELECT count(*)::int AS count FROM "Sale" WHERE "billNumber"=$1`, [wrongOwner.billNumber])).rows[0].count, 0);
  assert.equal(
    (await db.query(`SELECT count(*)::int AS count FROM "InventoryMovement" im JOIN "Sale" s ON s.id=im."saleId" WHERE s."billNumber"=$1`, [insufficientBrand.billNumber])).rows[0].count,
    0,
  );

  const brandedSale = await verifiedSaleForm(manifest, adminLogin.jar, {
    items: [{ productId: brandedProductId, productBrandId, quantity: 1, unitPrice: "900" }],
  });
  const brandedSaleResult = await callAction(manifest, "src/app/(app)/sales/actions.ts", "createSaleRegistration", [{}, brandedSale.form], adminLogin.jar);
  assert.ok([200, 303].includes(brandedSaleResult.response.status));
  const brandedMovement = (
    await db.query(
      `SELECT im."productId",im."productBrandId",im."productBrandIdSnapshot",im."brandNameSnapshot",im.quantity,im.direction
       FROM "InventoryMovement" im JOIN "Sale" s ON s.id=im."saleId" WHERE s."billNumber"=$1`,
      [brandedSale.billNumber],
    )
  ).rows[0];
  assert.deepEqual(brandedMovement, {
    productId: brandedProductId,
    productBrandId,
    productBrandIdSnapshot: productBrandId,
    brandNameSnapshot: (await db.query(`SELECT name FROM "Brand" WHERE id=$1`, [brandId])).rows[0].name,
    quantity: 1,
    direction: "OUT",
  });

  startStage("authenticated mixed ProductBrand restoration and concurrent stock mutation");
  const returnParentProductId = unique("return-parent-product");
  const returnBaseProductId = unique("return-base-product");
  const returnBrandAId = unique("return-brand-a");
  const returnBrandBId = unique("return-brand-b");
  const returnProductBrandAId = unique("return-product-brand-a");
  const returnProductBrandBId = unique("return-product-brand-b");
  await db.query(`INSERT INTO "Product" (id,name,price,"stockQuantity","isActive","categoryId","updatedAt") VALUES ($1,'Return Parent Product',1000,10,true,$2,NOW())`, [returnParentProductId, categoryId]);
  await db.query(`INSERT INTO "Product" (id,name,price,"stockQuantity","isActive","categoryId","updatedAt") VALUES ($1,'Return Base Product',1000,4,true,$2,NOW())`, [returnBaseProductId, categoryId]);
  await db.query(`INSERT INTO "Brand" (id,name,"updatedAt") VALUES ($1,$2,NOW()),($3,$4,NOW())`, [returnBrandAId, unique("Return Brand A"), returnBrandBId, unique("Return Brand B")]);
  await db.query(`INSERT INTO "ProductBrand" (id,"productId","brandId",price,"stockQuantity","isActive","updatedAt") VALUES ($1,$2,$3,1100,8,true,NOW()),($4,$2,$5,1200,6,true,NOW())`, [returnProductBrandAId, returnParentProductId, returnBrandAId, returnProductBrandBId, returnBrandBId]);
  const mixedReturnSale = await verifiedSaleForm(manifest, adminLogin.jar, {
    advancePayment: "500",
    items: [
      { productId: returnBaseProductId, productBrandId: null, quantity: 1, unitPrice: "1000" },
      { productId: returnParentProductId, productBrandId: returnProductBrandAId, quantity: 2, unitPrice: "1100" },
      { productId: returnParentProductId, productBrandId: returnProductBrandBId, quantity: 1, unitPrice: "1200" },
    ],
  });
  const mixedSaleResult = await callAction(manifest, "src/app/(app)/sales/actions.ts", "createSaleRegistration", [{}, mixedReturnSale.form], adminLogin.jar);
  assert.ok([200, 303].includes(mixedSaleResult.response.status));
  const mixedSale = (await db.query(`SELECT id,"updatedAt","totalAmount"::text AS total,"advancePayment"::text AS advance,status FROM "Sale" WHERE "billNumber"=$1`, [mixedReturnSale.billNumber])).rows[0];
  assert.ok(mixedSale, "The mixed inventory sale must be persisted.");
  const untouchedBrand = unique("untouched-brand");
  const untouchedOption = unique("untouched-option");
  await db.query(`INSERT INTO "Brand" (id,name,"updatedAt") VALUES ($1,$1,NOW())`, [untouchedBrand]);
  await db.query(`INSERT INTO "ProductBrand" (id,"productId","brandId",price,"stockQuantity","updatedAt") VALUES ($1,$2,$3,1300,17,NOW())`, [untouchedOption, returnParentProductId, untouchedBrand]);
  const mixedItems = (await db.query(`SELECT id,"productBrandId",quantity FROM "SaleItem" WHERE "saleId"=$1 ORDER BY "productBrandId" NULLS FIRST,id`, [mixedSale.id])).rows;
  const batchId = unique("return-collection");
  const paymentId = unique("return-payment");
  await db.query(`INSERT INTO "CollectionBatch" (id,"collectionDate","enteredByUserId") VALUES ($1,NOW(),$2)`, [batchId, adminId]);
  await db.query(`INSERT INTO "Payment" (id,"saleId","collectionBatchId","collectedById",amount,"paymentDate","commissionAmount","updatedAt") VALUES ($1,$2,$3,$4,100,NOW(),10,NOW())`, [paymentId, mixedSale.id, batchId, disabledEmployeeId]);
  await db.query(`INSERT INTO "PaymentAllocation" (id,"paymentId","installmentId",amount) SELECT $1,$2,id,100 FROM "Installment" WHERE "saleId"=$3 ORDER BY "installmentNumber" LIMIT 1`, [unique("return-allocation"), paymentId, mixedSale.id]);
  const mixedCancellationRequest = await callAction(manifest, returnActionFile, "requestSaleCancellation", [{ saleId: mixedSale.id, reason: "Authenticated branded restoration verification", originalUpdatedAt: mixedSale.updatedAt.toISOString() }], adminLogin.jar);
  assert.equal(mixedCancellationRequest.value.success, true);
  const mixedCancellationId = mixedCancellationRequest.value.cancellationId;
  let mixedCancellation = (await db.query(`SELECT "updatedAt" FROM "SaleCancellation" WHERE id=$1`, [mixedCancellationId])).rows[0];
  assert.equal((await callAction(manifest, returnActionFile, "approveSaleCancellation", [{ saleId: mixedSale.id, cancellationId: mixedCancellationId, originalUpdatedAt: mixedCancellation.updatedAt.toISOString() }], adminLogin.jar)).value.success, true);
  mixedCancellation = (await db.query(`SELECT "updatedAt" FROM "SaleCancellation" WHERE id=$1`, [mixedCancellationId])).rows[0];
  async function snapshotReturnFinances() {
    const queries = [
      ['SELECT * FROM "Sale" WHERE id=$1', mixedSale.id],
      ['SELECT * FROM "Payment" WHERE "saleId"=$1 ORDER BY id', mixedSale.id],
      ['SELECT * FROM "Installment" WHERE "saleId"=$1 ORDER BY id', mixedSale.id],
      ['SELECT a.* FROM "PaymentAllocation" a JOIN "Payment" p ON p.id=a."paymentId" WHERE p."saleId"=$1 ORDER BY a.id', mixedSale.id],
      ['SELECT * FROM "SaleCancellationSettlement" WHERE "cancellationId"=$1', mixedCancellationId],
      ['SELECT r.* FROM "SaleRefund" r JOIN "SaleCancellationSettlement" s ON s.id=r."settlementId" WHERE s."cancellationId"=$1 ORDER BY r.id', mixedCancellationId],
      ['SELECT c.* FROM "EmployeeCommissionSource" c JOIN "SaleItem" i ON i.id=c."saleItemId" WHERE i."saleId"=$1 ORDER BY c.id', mixedSale.id],
    ];
    const records = [];
    for (const [sql, id] of queries) records.push((await db.query(sql, [id])).rows);
    return records;
  }
  assert.equal((await callAction(manifest, returnActionFile, "beginSaleCancellationSettlement", [{ saleId: mixedSale.id, cancellationId: mixedCancellationId, originalUpdatedAt: mixedCancellation.updatedAt.toISOString() }], adminLogin.jar)).value.success, true);
  const financesBefore = await snapshotReturnFinances();
  assert.equal(financesBefore[1][0].status, "POSTED");
  assert.ok(financesBefore[2].length > 0 && financesBefore[3].length === 1 && financesBefore[4].length === 1);
  assert.equal(financesBefore[6].length, mixedItems.length);
  mixedCancellation = (await db.query(`SELECT "updatedAt" FROM "SaleCancellation" WHERE id=$1`, [mixedCancellationId])).rows[0];
  for (const item of mixedItems) {
    const draft = await callAction(manifest, returnActionFile, "createDraftSaleReturnPlan", [{ saleId: mixedSale.id, cancellationId: mixedCancellationId, expectedCancellationUpdatedAt: mixedCancellation.updatedAt.toISOString(), saleItemId: item.id, type: "RETURN_EXPECTED", quantity: item.quantity, idempotencyKey: unique("mixed-plan") }], adminLogin.jar);
    assert.equal(draft.value.success, true);
    const plan = (await db.query(`SELECT "updatedAt" FROM "SaleReturnPlanItem" WHERE id=$1`, [draft.value.planId])).rows[0];
    assert.equal((await callAction(manifest, returnActionFile, "confirmSaleReturnPlan", [{ saleId: mixedSale.id, cancellationId: mixedCancellationId, expectedCancellationUpdatedAt: mixedCancellation.updatedAt.toISOString(), planId: draft.value.planId, expectedPlanUpdatedAt: plan.updatedAt.toISOString() }], adminLogin.jar)).value.success, true);
  }
  const mixedReceipt = await callAction(manifest, returnActionFile, "recordSaleReturnReceipt", [{ saleId: mixedSale.id, cancellationId: mixedCancellationId, expectedCancellationUpdatedAt: mixedCancellation.updatedAt.toISOString(), idempotencyKey: unique("mixed-receipt"), reference: "BRANDED-RETURN", items: mixedItems.map((item) => ({ saleItemId: item.id, quantity: item.quantity })) }], adminLogin.jar);
  assert.equal(mixedReceipt.value.success, true);
  const mixedReceiptItems = (await db.query(`SELECT id,"saleItemId",quantity FROM "SaleReturnReceiptItem" WHERE "receiptId"=$1 ORDER BY id`, [mixedReceipt.value.receiptId])).rows;
  const mixedInspectionEntries = mixedReceiptItems.flatMap((item) => Array.from({ length: item.quantity }, (_, index) => ({ receiptItemId: item.id, quantity: 1, outcome: "RESTOCKABLE", conditionFinding: `Verified restockable unit ${index + 1}` })));
  const mixedInspection = await callAction(manifest, returnActionFile, "recordSaleReturnInspection", [{ saleId: mixedSale.id, cancellationId: mixedCancellationId, expectedCancellationUpdatedAt: mixedCancellation.updatedAt.toISOString(), idempotencyKey: unique("mixed-inspection"), items: mixedInspectionEntries }], adminLogin.jar);
  assert.equal(mixedInspection.value.success, true);
  const mixedInspectionItems = (await db.query(`SELECT id FROM "SaleReturnInspectionItem" WHERE "inspectionId"=$1 ORDER BY id`, [mixedInspection.value.inspectionId])).rows;
  const mixedDispositionIds = [];
  for (const inspectionItem of mixedInspectionItems) {
    const confirmed = await callAction(manifest, returnActionFile, "confirmInspectedSaleReturnDisposition", [{ saleId: mixedSale.id, cancellationId: mixedCancellationId, expectedCancellationUpdatedAt: mixedCancellation.updatedAt.toISOString(), inspectionItemId: inspectionItem.id, idempotencyKey: unique("mixed-disposition"), reason: "Verified original inventory provenance" }], adminLogin.jar);
    assert.equal(confirmed.value.success, true);
    mixedDispositionIds.push(confirmed.value.dispositionId);
  }
  const issueEvidenceBefore = (await db.query(`SELECT id,"productId","productBrandId",quantity,type,direction FROM "InventoryMovement" WHERE "saleId"=$1 AND type='SALE_ISSUE' ORDER BY id`, [mixedSale.id])).rows;
  const concurrentBrandSale = await verifiedSaleForm(manifest, adminLogin.jar, { items: [{ productId: returnParentProductId, productBrandId: returnProductBrandAId, quantity: 1, unitPrice: "1100" }] });
  const mixedRestoreInput = { saleId: mixedSale.id, cancellationId: mixedCancellationId, expectedCancellationUpdatedAt: mixedCancellation.updatedAt.toISOString(), dispositionIds: mixedDispositionIds, idempotencyKey: unique("mixed-restoration"), reason: "Restore verified mixed branded and unbranded goods" };
  const disposition = (await db.query(`SELECT id FROM "SaleReturnDisposition" WHERE id=ANY($1::text[]) AND "originalProductBrandId"=$2 ORDER BY id LIMIT 1`, [mixedDispositionIds, returnProductBrandAId])).rows[0].id;
  const restore = (input) => callAction(manifest, returnActionFile, "restoreSaleReturnStock", [input], adminLogin.jar);
  const stockSnapshot = async () => (await db.query(`SELECT id,"stockQuantity" FROM "Product" WHERE id=ANY($1::text[]) UNION ALL SELECT id,"stockQuantity" FROM "ProductBrand" WHERE id=ANY($2::text[]) ORDER BY id`, [[returnParentProductId, returnBaseProductId], [returnProductBrandAId, returnProductBrandBId, untouchedOption]])).rows;
  const untouchedBefore = (await db.query(`SELECT * FROM "ProductBrand" WHERE id=$1`, [untouchedOption])).rows;
  const stockBefore = await stockSnapshot();
  async function assertNoRestoration() {
    assert.deepEqual(await stockSnapshot(), stockBefore);
    assert.equal((await db.query(`SELECT count(*)::int AS n FROM "InventoryMovement" WHERE "saleId"=$1 AND type='RETURN_RESTOCK'`, [mixedSale.id])).rows[0].n, 0);
    assert.equal((await db.query(`SELECT count(*)::int AS n FROM "AuditLog" WHERE action='SALE_RETURN_STOCK_RESTORED' AND "afterData"->>'saleId'=$1`, [mixedSale.id])).rows[0].n, 0);
  }
  await assert.rejects(
    db.query(`DELETE FROM "ProductBrand" WHERE id=$1`, [returnProductBrandAId]),
    { code: "23514" },
  );
  const unavailable = await restore({
    ...mixedRestoreInput,
    dispositionIds: [disposition, unique("unavailable-disposition")],
  });
  assert.equal(unavailable.value.code, "CROSS_SALE_REFERENCE");
  await assertNoRestoration();
  await db.query(`
    CREATE FUNCTION reject_branded_return_movement() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF NEW.type = 'RETURN_RESTOCK' THEN
        RAISE EXCEPTION 'Injected return movement failure';
      END IF;
      RETURN NEW;
    END $$;
    CREATE TRIGGER reject_branded_return_movement BEFORE INSERT ON "InventoryMovement"
    FOR EACH ROW EXECUTE FUNCTION reject_branded_return_movement();
  `);
  try {
    assert.equal((await restore(mixedRestoreInput)).value.success, false);
    await assertNoRestoration();
  } finally {
    await db.query(`DROP TRIGGER reject_branded_return_movement ON "InventoryMovement"; DROP FUNCTION reject_branded_return_movement();`);
  }
  await db.query(`UPDATE "ProductBrand" SET "isActive"=false WHERE id=$1`, [returnProductBrandBId]);
  await db.query(`UPDATE "Product" SET "isActive"=false WHERE id=$1`, [returnBaseProductId]);
  assert.equal(mixedDispositionIds.length, 4);
  const batchA = { ...mixedRestoreInput, dispositionIds: mixedDispositionIds.slice(0, 3) };
  const batchB = { ...mixedRestoreInput, dispositionIds: mixedDispositionIds.slice(1), idempotencyKey: unique("overlapping-restoration") };
  if (returnInventorySafety) {
    const dispositions = (await db.query(`SELECT id,quantity,"originalProductId" AS "productId","originalProductBrandId" AS "variantId"
      FROM "SaleReturnDisposition" WHERE id=ANY($1::text[]) ORDER BY id`, [mixedDispositionIds])).rows;
    const targets = [
      [dispositions.find(row => row.variantId === returnProductBrandAId), "IN", false],
      [dispositions.filter(row => row.variantId === returnProductBrandAId)[1], "OUT", false],
      [dispositions.find(row => row.variantId === returnProductBrandBId), "OUT", false],
      [dispositions.find(row => !row.variantId), "IN", true],
    ];
    const stock = async (table, id) => (await db.query(`SELECT "stockQuantity","isActive" FROM "${table}" WHERE id=$1`, [id])).rows[0];
    const adjust = async (row, direction, reviewed) => {
      const table = row.variantId ? "ProductBrand" : "Product";
      const [current] = (await db.query(`SELECT "updatedAt" FROM "${table}" WHERE id=$1`, [row.variantId ?? row.productId])).rows;
      return callAction(manifest, "src/app/(app)/products/actions.ts", "saveInventory", [{
      kind: "ADJUSTMENT", key: randomUUID(), direction, reason: "Physical count correction", notes: "Synthetic concurrent adjustment",
      day: "2024-02-01", entries: [{ productId: row.productId, variantId: row.variantId, stock: reviewed, version:current.updatedAt.toISOString(), correctionBasis:"UNKNOWN", quantity: "1" }],
    }], adminLogin.jar);
    };
    for (const [row, direction, restoreFirst] of targets) {
      assert.ok(row);
      const table = row.variantId ? "ProductBrand" : "Product";
      const id = row.variantId ?? row.productId;
      const before = await stock(table, id);
      const input = { ...mixedRestoreInput, dispositionIds: [row.id], idempotencyKey: randomUUID() };
      const arrangement = () => restore(input);
      const correction = () => adjust(row, direction, before.stockQuantity);
      const results = await overlapInventoryWrites({ triggerTable: table, field: "stockQuantity", target: id,
        first: restoreFirst ? arrangement : correction, second: restoreFirst ? correction : arrangement });
      const [restored, adjusted] = restoreFirst ? results : results.reverse();
      assert.equal(restored.response.status, 200);
      assert.equal(adjusted.response.status, 200);
      assert.equal(restored.value.success, true, JSON.stringify(restored.value));
      assert.equal(restored.value.restoredQuantity, row.quantity);
      const offset = restoreFirst ? 0 : direction === "IN" ? 1 : -1;
      if (restoreFirst) {
        assert.equal(adjusted.value.success, false);
        assert.match(adjusted.value.error, /Stock changed since review/);
      } else assert.equal(adjusted.value.success, true, JSON.stringify(adjusted.value));
      const after = await stock(table, id);
      assert.deepEqual(after, { stockQuantity: before.stockQuantity + offset + row.quantity, isActive:before.isActive });
      assert.ok(after.stockQuantity >= 0);
      const [movement] = (await db.query(`SELECT "productId","productBrandId","previousStock","resultingStock",quantity
        FROM "InventoryMovement" WHERE "returnDispositionId"=$1`, [row.id])).rows;
      assert.deepEqual(movement, { productId:row.productId, productBrandId:row.variantId,
        previousStock:before.stockQuantity + offset, resultingStock:after.stockQuantity, quantity:row.quantity });
      const [fresh, duplicate] = await Promise.all([adjust(row, "IN", after.stockQuantity),
        restore({ ...input, idempotencyKey: randomUUID() })]);
      assert.ok([fresh, duplicate].every(result => result.response.status === 200));
      assert.equal(fresh.value.success, true, JSON.stringify(fresh.value));
      assert.equal(duplicate.value.code, "RESTORATION_CONFLICT");
      assert.equal((await restore(input)).value.replayed, true);
      assert.deepEqual(await stock(table, id), { ...after, stockQuantity:after.stockQuantity + 1 });
      const ledger = (await db.query(`SELECT id, "previousStock","resultingStock",direction,quantity FROM "InventoryMovement"
        WHERE "productId"=$1 AND "productBrandId" IS NOT DISTINCT FROM $2 AND "postingOrder" IS NOT NULL
        ORDER BY "postingOrder"`, [row.productId, row.variantId])).rows;
      for (const [index, entry] of ledger.entries()) {
        assert.equal(entry.resultingStock, entry.previousStock + (entry.direction === "IN" ? 1 : -1) * entry.quantity);
        assert.ok(entry.resultingStock >= 0);
        if (index) assert.equal(entry.previousStock, ledger[index - 1].resultingStock);
      }
      assert.equal(ledger.at(-1).resultingStock, after.stockQuantity + 1);
      await assert.rejects(db.query(`UPDATE "InventoryMovement" SET quantity=quantity+1 WHERE id=$1`, [ledger.at(-1).id]), { code:"55000" });
      console.log("PASS return restoration versus inventory adjustment", { direction, active:before.isActive, restoreFirst });
    }
    assert.deepEqual(await snapshotReturnFinances(), financesBefore);
    assert.deepEqual((await db.query(`SELECT * FROM "ProductBrand" WHERE id=$1`, [untouchedOption])).rows, untouchedBefore);
    assert.equal(pgOverlapWarnings, 0);
    if (process.argv.includes("--capture-inventory-return-cost")) {
      execFileSync(process.execPath, ["node_modules/@playwright/test/cli.js", "test", "product-inventory.spec.ts",
        "--project", "desktop", "--grep", "restored original cost", "--output", "test-results/products-cost-pricing/returns"], {
        stdio: "inherit", timeout: 60_000,
        env: { ...process.env, RETURNS_E2E_ORIGIN: origin, RETURNS_E2E_ADMIN: adminName,
          RETURNS_E2E_PASSWORD: password, INVENTORY_RETURN_COST_PRODUCT: standardProductId,
          PLAYWRIGHT_HTML_OUTPUT_DIR: "playwright-report/products-cost-pricing/returns" },
      });
    }
    finishStages();
    return;
  }
  const [mixedRestoration, concurrentBrandRegistration, identical, conflicting, overlap] = await Promise.all([
    restore(batchA),
    callAction(manifest, "src/app/(app)/sales/actions.ts", "createSaleRegistration", [{}, concurrentBrandSale.form], adminLogin.jar),
    restore(batchA),
    restore({ ...batchA, reason: "Competing restoration request" }),
    restore(batchB),
  ]);
  const outcomes = [mixedRestoration, identical, conflicting, overlap];
  assert.ok(outcomes.every(({ response }) => response.status === 200));
  const committed = outcomes.filter(({ value }) => value.success && !value.replayed);
  assert.equal(committed.length, 1);
  assert.ok(outcomes.some(({ value }) => value.code === "RESTORATION_CONFLICT"));
  if (!overlap.value.success) assert.ok(outcomes.some(({ value }) => value.code === "IDEMPOTENCY_CONFLICT"));
  const winner = overlap.value.success ? batchB : batchA;
  const committedIds = (await db.query(`SELECT "returnDispositionId" AS id FROM "InventoryMovement" WHERE "saleId"=$1 AND type='RETURN_RESTOCK'`, [mixedSale.id])).rows.map(({ id }) => id);
  assert.deepEqual(new Set(committedIds), new Set(winner.dispositionIds));
  assert.equal(committedIds.length, 3);
  const remainder = mixedDispositionIds.filter((id) => !committedIds.includes(id));
  assert.equal((await restore({ ...mixedRestoreInput, dispositionIds: remainder, idempotencyKey: unique("independent-restoration") })).value.success, true);
  assert.equal((await restore({ ...mixedRestoreInput, dispositionIds: [disposition], idempotencyKey: unique("branded-overlap") })).value.code, "RESTORATION_CONFLICT");
  assert.deepEqual((await db.query(`SELECT * FROM "ProductBrand" WHERE id=$1`, [untouchedOption])).rows, untouchedBefore);
  assert.equal((await db.query(`SELECT count(*)::int AS n FROM "AuditLog" WHERE action='SALE_RETURN_STOCK_RESTORED' AND "afterData"->>'saleId'=$1`, [mixedSale.id])).rows[0].n, 2);
  assert.ok([200, 303].includes(concurrentBrandRegistration.response.status));
  assert.equal((await db.query(`SELECT "stockQuantity" FROM "Product" WHERE id=$1`, [returnParentProductId])).rows[0].stockQuantity, 10);
  assert.equal((await db.query(`SELECT "stockQuantity" FROM "ProductBrand" WHERE id=$1`, [returnProductBrandAId])).rows[0].stockQuantity, 7);
  assert.equal((await db.query(`SELECT "stockQuantity" FROM "ProductBrand" WHERE id=$1`, [returnProductBrandBId])).rows[0].stockQuantity, 6);
  const mixedMovements = (await db.query(`SELECT "returnDispositionId","saleItemId","productId","productBrandId",quantity FROM "InventoryMovement" WHERE "saleId"=$1 AND type='RETURN_RESTOCK' ORDER BY "returnDispositionId"`, [mixedSale.id])).rows;
  assert.equal(mixedMovements.length, mixedDispositionIds.length);
  assert.deepEqual(new Set(mixedMovements.map((entry) => entry.returnDispositionId)), new Set(mixedDispositionIds));
  assert.equal((await db.query(`SELECT "stockQuantity" FROM "Product" WHERE id=$1`, [returnBaseProductId])).rows[0].stockQuantity, 4);
  assert.equal((await db.query(`SELECT "isActive" FROM "Product" WHERE id=$1`, [returnBaseProductId])).rows[0].isActive, false);
  assert.equal((await db.query(`SELECT "isActive" FROM "ProductBrand" WHERE id=$1`, [returnProductBrandBId])).rows[0].isActive, false);
  assert.equal(mixedMovements.filter((entry) => entry.productId === returnBaseProductId && entry.productBrandId === null).length, 1);
  assert.equal(mixedMovements.filter((entry) => entry.productId === returnParentProductId && entry.productBrandId === returnProductBrandAId).length, 2);
  assert.equal(mixedMovements.filter((entry) => entry.productId === returnParentProductId && entry.productBrandId === returnProductBrandBId).length, 1);
  assert.deepEqual((await db.query(`SELECT id,"productId","productBrandId",quantity,type,direction FROM "InventoryMovement" WHERE "saleId"=$1 AND type='SALE_ISSUE' ORDER BY id`, [mixedSale.id])).rows, issueEvidenceBefore);
  const mixedAudit = (await db.query(`SELECT "userId","afterData" FROM "AuditLog" WHERE action='SALE_RETURN_STOCK_RESTORED' AND "entityId"=$1`, [winner.idempotencyKey])).rows[0];
  assert.equal(mixedAudit.userId, adminId);
  assert.equal(mixedAudit.afterData.actorUserId, adminId);
  assert.equal(mixedAudit.afterData.approvedByUserId, adminId);
  assert.equal(mixedAudit.afterData.restoredQuantity, 3);
  assert.deepEqual(await snapshotReturnFinances(), financesBefore);
  if (process.argv.includes("--browser")) {
    const returnPlanningReview = process.argv.includes("--return-planning-review");
    startStage("Financial Settlement and Product Returns browser verification", returnPlanningReview ? 390_000 : 240_000);
    async function browserSale(role) {
      const base = unique("browser-base");
      const parent = unique("browser-parent");
      const option = unique("browser-option");
      const other = unique("browser-other");
      const third = unique("browser-third");
      const baseName = role === "ADMIN" ? "Browser Base" : `Browser Base STAFF ${unique("catalog")}`;
      const brandedName = role === "ADMIN" ? "Browser Branded" : `Browser Branded STAFF ${unique("catalog")}`;
      await db.query(`INSERT INTO "Product" (id,name,price,"stockQuantity","categoryId","updatedAt") VALUES ($1,$4,1000,20,$3,NOW()),($2,$5,1000,30,$3,NOW())`, [base, parent, categoryId, baseName, brandedName]);
      await db.query(`INSERT INTO "ProductBrand" (id,"productId","brandId",price,"stockQuantity","updatedAt") VALUES ($1,$2,$3,1000,20,NOW()),($4,$2,$5,1000,40,NOW()),($6,$2,$7,1000,50,NOW())`, [option, parent, returnBrandAId, other, returnBrandBId, third, untouchedBrand]);
      const fixture = await verifiedSaleForm(manifest, adminLogin.jar, {
        billNumber: role === "ADMIN" ? "9980" : undefined,
        advancePayment: "500",
        items: [
          { productId: base, productBrandId: null, quantity: 6, unitPrice: "1000" },
          { productId: parent, productBrandId: option, quantity: 4, unitPrice: "1000" },
        ],
      });
      await callAction(manifest, "src/app/(app)/sales/actions.ts", "createSaleRegistration", [{}, fixture.form], adminLogin.jar);
      const { rows: [sale] } = await db.query(`SELECT * FROM "Sale" WHERE "billNumber"=$1`, [fixture.billNumber]);
      assert.ok(sale);
      const collection = unique("browser-collection");
      const payment = unique("browser-payment");
      await db.query(`INSERT INTO "CollectionBatch" (id,"collectionDate","enteredByUserId") VALUES ($1,NOW(),$2)`, [collection, adminId]);
      await db.query(`INSERT INTO "Payment" (id,"saleId","collectionBatchId","collectedById",amount,"paymentDate","commissionAmount","updatedAt") VALUES ($1,$2,$3,$4,100,NOW(),10,NOW())`, [payment, sale.id, collection, disabledEmployeeId]);
      await db.query(`INSERT INTO "PaymentAllocation" (id,"paymentId","installmentId",amount) SELECT $1,$2,id,100 FROM "Installment" WHERE "saleId"=$3 ORDER BY "installmentNumber" LIMIT 1`, [unique("browser-allocation"), payment, sale.id]);
      if (role === "STAFF") {
        const requested = await callAction(manifest, returnActionFile, "requestSaleCancellation", [{ saleId: sale.id, reason: "Prepare STAFF browser fixture", originalUpdatedAt: sale.updatedAt.toISOString() }], adminLogin.jar);
        const cancellationId = requested.value.cancellationId;
        for (const action of ["approveSaleCancellation", "beginSaleCancellationSettlement"]) {
          const { rows: [current] } = await db.query(`SELECT "updatedAt" FROM "SaleCancellation" WHERE id=$1`, [cancellationId]);
          assert.equal((await callAction(manifest, returnActionFile, action, [{ saleId: sale.id, cancellationId, originalUpdatedAt: current.updatedAt.toISOString() }], adminLogin.jar)).value.success, true);
        }
      }
      return { sale, base, parent, option, other, third, bill: fixture.billNumber, customer: fixture.entered.fullName };
    }
    const adminBrowser = await browserSale("ADMIN");
    const staffBrowser = await browserSale("STAFF");
    await db.query(`INSERT INTO "Sale" (id,"billNumber","customerId","totalAmount","advancePayment",status,"updatedAt")
      SELECT $1 || n, n::text, $2, 1000, 0, 'ACTIVE', NOW()
      FROM generate_series(9981,9999) AS n
      WHERE NOT EXISTS (SELECT 1 FROM "Sale" WHERE "billNumber"=n::text)
      ORDER BY n
      LIMIT (SELECT GREATEST(0,10-count(*)) FROM "Sale" WHERE status='ACTIVE' AND "billNumber">$3)`,
    [unique("browser-page-fixture"), adminBrowser.sale.customerId, adminBrowser.bill]);
    const { rows: [pageLocation] } = await db.query(
      `SELECT count(*)::int AS ahead FROM "Sale" WHERE status='ACTIVE' AND "billNumber">$1`, [adminBrowser.bill],
    );
    assert.ok(pageLocation.ahead >= 10 && pageLocation.ahead < 20, "Expected the ADMIN browser fixture on Sales page two");
    async function browserFinancialRows(saleId) {
      return (await db.query(`SELECT
        (SELECT jsonb_agg(p ORDER BY p.id) FROM "Payment" p WHERE p."saleId"=$1) AS payments,
        (SELECT jsonb_agg(i ORDER BY i.id) FROM "Installment" i WHERE i."saleId"=$1) AS installments,
        (SELECT jsonb_agg(a ORDER BY a.id) FROM "PaymentAllocation" a JOIN "Payment" p ON p.id=a."paymentId" WHERE p."saleId"=$1) AS allocations,
        (SELECT jsonb_agg(m ORDER BY m.id) FROM "InventoryMovement" m WHERE m."saleId"=$1 AND m.type='SALE_ISSUE') AS issues
      `, [saleId])).rows[0];
    }
    const initialBrowserFinances = await browserFinancialRows(adminBrowser.sale.id);
    assert.equal(initialBrowserFinances.allocations.length, 1);
    const financialBrowser = await prepareFinancialBrowserFixtures({
      db, browserSale, unique,
      settlementAction: (operation, input) => settlementAction(operation, input, adminLogin.jar),
      refundAction: (operation, input) => callAction(manifest, "src/app/(app)/sales/refund-actions.ts", operation, [input], adminLogin.jar),
      returnAction: (operation, input) => callAction(manifest, returnActionFile, operation, [input], adminLogin.jar),
    });
    const financialBrowserBefore = await snapshotFinancialBrowserFixtures(db, financialBrowser);
    for (const values of [
      ["PHYSICAL_CASH", "browser-receipts", "CP3", null, null, true],
      ["BANK", "browser-bank", "CP3", "acct_browser_synthetic", "****0016", true],
    ]) {
      await db.query("SELECT settlement_guard.configure_refund_namespace($1,$2,$3,$4,$5,$6)", values);
    }
    assert.equal(financialBrowserBefore.length, Object.keys(financialBrowser).length);
    const returnPlanningProduction = process.argv.includes("--return-planning-production");
    const visualReview = process.argv.includes("--cancellation-visual-review") || returnPlanningReview || returnPlanningProduction;
    if (returnPlanningReview) {
      await stopServer();
      const configPath = `tsconfig.isolated-returns-review-${randomUUID()}.json`;
      await writeFile(configPath, await readFile("tsconfig.json"), { flag: "wx" });
      testTsconfig = configPath;
      server = startNext("dev");
      captureServerWarnings(server);
      await waitForServer();
    }
    const artifactSubdirectory = returnPlanningReview ? "arrange-returns-after" :
      returnPlanningProduction ? (process.argv.includes("--restrictions-cancellation-regression") ? "restrictions-cancellation-regression" : "sale-cancellation-regression") :
      visualReview ? "cancellation-visual-refinement" :
      process.argv.includes("--guided-ux-artifacts") ? "cancellation-ux-improved" :
      process.argv.includes("--pg-warning-artifacts") ? "pg-warning-regression" :
      process.argv.includes("--completion-artifacts") ? "cancellation-completion" : null;
    execFileSync(process.execPath, ["node_modules/@playwright/test/cli.js", "test",
      ...(artifactSubdirectory ? ["--output", `test-results/${artifactSubdirectory}`] : []),
      ...(returnPlanningReview ? ["product-returns-workflow.spec.ts", "guided-cancellation-ux.spec.ts"] : []),
      ...(process.argv.includes("--headed") ? ["--headed"] : [])], {
      env: {
        SystemRoot: process.env.SystemRoot,
        PATH: process.env.PATH,
        TEMP: process.env.TEMP,
        TMP: process.env.TMP,
        LOCALAPPDATA: process.env.LOCALAPPDATA,
        USERPROFILE: process.env.USERPROFILE,
        ...(artifactSubdirectory ? {
          PLAYWRIGHT_HTML_OUTPUT_DIR: `playwright-report/${artifactSubdirectory}`,
        } : {}),
        RETURNS_E2E_ORIGIN: origin,
        ...(returnPlanningReview ? { RETURNS_E2E_FOCUS_PLANNING: "1" } : {}),
        RETURNS_E2E_ADMIN: adminName,
        RETURNS_E2E_STAFF: staffName,
        RETURNS_E2E_PASSWORD: password,
        RETURNS_E2E_SALE_ID: mixedSale.id,
        RETURNS_E2E_WORKFLOW_ADMIN: JSON.stringify({ id: adminBrowser.sale.id, bill: adminBrowser.bill, customer: adminBrowser.customer }),
        RETURNS_E2E_WORKFLOW_STAFF: JSON.stringify({ id: staffBrowser.sale.id }),
        RETURNS_E2E_FINANCIAL: JSON.stringify({ ...financialBrowser, missing: adminBrowser.sale.id,
          unsupported: "read-history-sale-approved-ambiguous" }),
      },
      stdio: "inherit",
      timeout: returnPlanningReview ? 330_000 : 210_000,
    });
    if (returnPlanningReview) {
      const plans = await db.query(`
        SELECT p.status::text AS status, p.quantity, i."productName"
        FROM "SaleReturnPlanItem" p JOIN "SaleItem" i ON i.id=p."saleItemId"
        WHERE i."saleId"=$1
      `, [adminBrowser.sale.id]);
      assert.deepEqual(plans.rows, [{ status: "DRAFT", quantity: 5, productName: "Browser Base" }]);
      assert.equal(reactKeyWarnings, 0, "Next.js emitted React list-key warnings.");
      assert.equal(pgOverlapWarnings, 0, "Next.js emitted pg warnings for overlapping queries on one client.");
      console.log("PASS one persisted five-unit draft and zero React list-key warnings");
      finishStages();
      return;
    }
    const financialBrowserAfter = await snapshotFinancialBrowserFixtures(db, financialBrowser);
    const mutationSaleIds = new Set(Object.entries(financialBrowser).filter(([name]) => /^(d[23]|execution|cancellationCompletion)/.test(name)).map(([, id]) => id));
    assert.deepEqual(financialBrowserAfter.filter(row => !mutationSaleIds.has(row.saleId)),
      financialBrowserBefore.filter(row => !mutationSaleIds.has(row.saleId)));
    verifyFinancialMutationBrowserRows(financialBrowser, financialBrowserBefore, financialBrowserAfter, adminId);
    verifyRefundBrowserRows(financialBrowser, financialBrowserBefore, financialBrowserAfter, adminId, staffId);
    const { rows: [executionProjection] } = await db.query(`
      SELECT count(*) FILTER (WHERE a.direction='FORWARD' AND a.status='CONFIRMED')::int AS paid,
        count(*) FILTER (WHERE a.direction='RECOVERY' AND a.status='CONFIRMED')::int AS recovered
      FROM "RefundMovementAttempt" a JOIN "SaleCancellationSettlement" s ON s.id=a."settlementId"
      JOIN "SaleCancellation" c ON c.id=s."cancellationId" WHERE c."saleId"=$1
    `, [financialBrowser.execution]);
    assert.deepEqual(executionProjection, { paid: 3, recovered: 2 });
    const completionBefore = financialBrowserBefore.find(row => row.saleId === financialBrowser.cancellationCompletion);
    const completionAfter = financialBrowserAfter.find(row => row.saleId === financialBrowser.cancellationCompletion);
    assert.equal(completionAfter.sale.status, "CANCELLED");
    assert.equal(completionAfter.cancellationStatus, "COMPLETED");
    for (const key of ["payments", "inventory", "originalEvidence", "revisions", "recipients", "refunds"]) {
      assert.deepEqual(completionAfter[key], completionBefore[key], `Browser completion changed ${key}`);
    }
    const { rows: [browserResult] } = await db.query(`
      SELECT s.status, c.status AS cancellation,
        (SELECT sum(quantity)::int FROM "InventoryMovement" WHERE "saleId"=s.id AND type='RETURN_RESTOCK') AS restored,
        (SELECT count(*)::int FROM "InventoryMovement" WHERE "saleId"=s.id AND type='RETURN_RESTOCK') AS movements
      FROM "Sale" s JOIN "SaleCancellation" c ON c."saleId"=s.id WHERE s.id=$1
    `, [adminBrowser.sale.id]);
    assert.deepEqual(browserResult, { status: "ACTIVE", cancellation: "SETTLEMENT_PENDING", restored: 6, movements: 4 });
    for (const [table, id, expected] of [
      ["Product", adminBrowser.base, 18], ["Product", adminBrowser.parent, 30],
      ["ProductBrand", adminBrowser.option, 18], ["ProductBrand", adminBrowser.other, 40],
      ["ProductBrand", adminBrowser.third, 50],
    ]) assert.equal((await db.query(`SELECT "stockQuantity" FROM "${table}" WHERE id=$1`, [id])).rows[0].stockQuantity, expected);
    assert.deepEqual((await db.query(`SELECT * FROM "Sale" WHERE id=$1`, [adminBrowser.sale.id])).rows[0], adminBrowser.sale);
    assert.deepEqual(await browserFinancialRows(adminBrowser.sale.id), initialBrowserFinances);
    const partialPlan = await db.query(`
      SELECT (a."afterData"->>'quantity')::int AS quantity, i."productName"
      FROM "AuditLog" a
      JOIN "SaleReturnPlanItem" p ON p.id=a."entityId"
      JOIN "SaleItem" i ON i.id=p."saleItemId"
      WHERE i."saleId"=$1 AND a.action='SALE_RETURN_PLAN_CREATED' AND a.reason=$2
    `, [adminBrowser.sale.id, "First partial return browser verification"]);
    assert.deepEqual(partialPlan.rows, [{ quantity: 5, productName: "Browser Base" }]);
    const { rows: [evidence] } = await db.query(`SELECT
      (SELECT sum(ri.quantity)::int FROM "SaleReturnReceiptItem" ri JOIN "SaleReturnReceipt" r ON r.id=ri."receiptId" WHERE r."saleReturnId"=sr.id AND r."finalizedAt" IS NOT NULL) AS received,
      (SELECT sum(ii.quantity)::int FROM "SaleReturnInspectionItem" ii JOIN "SaleReturnInspection" i ON i.id=ii."inspectionId" WHERE i."saleReturnId"=sr.id AND i."finalizedAt" IS NOT NULL) AS inspected,
      (SELECT sum(d.quantity)::int FROM "SaleReturnDisposition" d WHERE d."saleReturnId"=sr.id AND d.type='RETAINED_BY_CUSTOMER' AND d."approvedByUserId"=$2) AS retained,
      (SELECT sum(d.quantity)::int FROM "SaleReturnDisposition" d WHERE d."saleReturnId"=sr.id AND d.type='RETURNED_NOT_RESTOCKABLE') AS damaged,
      ss."approvedRetainedAmount"::text AS "financialRetention",
      (SELECT count(*)::int FROM "SaleRefund" r WHERE r."settlementId"=ss.id) AS refunds
      FROM "SaleCancellation" c JOIN "SaleReturn" sr ON sr."cancellationId"=c.id
      JOIN "SaleCancellationSettlement" ss ON ss."cancellationId"=c.id WHERE c."saleId"=$1`,
    [adminBrowser.sale.id, adminId]);
    assert.deepEqual(evidence, { received: 8, inspected: 8, retained: 2, damaged: 2, financialRetention: "0.00", refunds: 0 });
    const restorationAudit = await db.query(`SELECT "userId", "afterData"->>'approvedByUserId' AS "approver" FROM "AuditLog" WHERE action='SALE_RETURN_STOCK_RESTORED' AND "afterData"->>'saleId'=$1`, [adminBrowser.sale.id]);
    assert.deepEqual(restorationAudit.rows, [{ userId: adminId, approver: adminId }]);
    const voidAudit = await db.query(`SELECT a."userId", p.status, p."voidReason"
      FROM "AuditLog" a JOIN "SaleReturnPlanItem" p ON p.id=a."entityId" JOIN "SaleItem" si ON si.id=p."saleItemId"
      WHERE a.action='SALE_RETURN_PLAN_VOIDED' AND si."saleId"=$1`, [adminBrowser.sale.id]);
    assert.deepEqual(voidAudit.rows, [{ userId: adminId, status: "VOIDED", voidReason: "Correct the original return plan" }]);
    const staffAudit = await db.query(`SELECT a."userId", a."afterData"->>'approvedByUserId' AS "approver"
      FROM "AuditLog" a JOIN "SaleReturnPlanItem" p ON p.id=a."entityId" JOIN "SaleItem" si ON si.id=p."saleItemId"
      WHERE a.action='SALE_RETURN_PLAN_CONFIRMED' AND si."saleId"=$1`, [staffBrowser.sale.id]);
    assert.deepEqual(staffAudit.rows, [{ userId: staffId, approver: adminId }]);
    const { rows: [staffRetention] } = await db.query(`SELECT ss."approvedRetainedAmount"::text AS amount,
      (SELECT count(*)::int FROM "SaleReturnDisposition" d JOIN "SaleReturn" r ON r.id=d."saleReturnId"
       WHERE r."cancellationId"=c.id AND d.type='RETAINED_BY_CUSTOMER') AS dispositions
      FROM "SaleCancellation" c JOIN "SaleCancellationSettlement" ss ON ss."cancellationId"=c.id WHERE c."saleId"=$1`, [staffBrowser.sale.id]);
    assert.deepEqual(staffRetention, { amount: "0.00", dispositions: 0 });
    if (visualReview) {
      assert.equal(pgOverlapWarnings, 0, "Next.js emitted pg warnings for overlapping queries on one client.");
      console.log("PASS cancellation browser workflows, database assertions, and pg overlap warning check");
      finishStages();
      return;
    }
  }
  assert.equal((await db.query(`SELECT "totalAmount"::text AS total,"advancePayment"::text AS advance,status FROM "Sale" WHERE id=$1`, [mixedSale.id])).rows[0].total, mixedSale.total);
  assert.equal((await db.query(`SELECT "approvedRetainedAmount"::text AS amount FROM "SaleCancellationSettlement" WHERE "cancellationId"=$1`, [mixedCancellationId])).rows[0].amount, "0.00");
  assert.equal((await db.query(`SELECT count(*)::int AS count FROM "SaleRefund" r JOIN "SaleCancellationSettlement" s ON s.id=r."settlementId" WHERE s."cancellationId"=$1`, [mixedCancellationId])).rows[0].count, 0);
  assert.equal((await db.query(`SELECT status FROM "SaleCancellation" WHERE id=$1`, [mixedCancellationId])).rows[0].status, "SETTLEMENT_PENDING");

  startStage("authenticated generated-reference cash execution");
  const cashScope = { saleId: mixedSale.id, cancellationId: mixedCancellationId, settlementId: financesBefore[4][0].id };
  async function cashRevision(operation, input) {
    const { value } = await settlementAction(operation, { ...cashScope, ...input, idempotencyKey: unique(operation) }, adminLogin.jar);
    assert.equal(value.success, true, operation);
    return value;
  }
  const cashDraft = await cashRevision("initializeSaleSettlement", { expectedVersion: null });
  const cashProposed = await cashRevision("proposeSaleSettlement", {
    revisionId: cashDraft.revisionId, expectedVersion: cashDraft.version, proposedRetainedAmount: "0.00",
  });
  const cashApproved = await cashRevision("approveSaleSettlement", {
    revisionId: cashDraft.revisionId, expectedVersion: cashProposed.version,
  });
  async function cashPlan(amount, method = "CASH") {
    const { value } = await callAction(manifest, "src/app/(app)/sales/refund-actions.ts", "createSaleRefundPlan", [{
      ...cashScope, approvedRevisionId: cashDraft.revisionId, expectedRevisionVersion: cashApproved.version,
      amount, method, purpose: "Synthetic verified refund", recipient: { mode: "ORIGINAL_CUSTOMER" },
      idempotencyKey: unique("cash-plan"),
    }], adminLogin.jar);
    assert.equal(value.success, true);
    return value.refundId;
  }
  const cashRefundId = await cashPlan("12.34");
  const failedRefundId = await cashPlan("3.21");
  async function cashCommand(input, jar = adminLogin.jar) {
    const response = await request("/sales/refund-execution", {
      method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify(input),
    }, jar);
    return { status: response.status, value: await response.json() };
  }
  const claim = {
    ...cashScope, approvedRevisionId: cashDraft.revisionId, expectedRevisionVersion: cashApproved.version,
    refundId: cashRefundId, expectedRefundVersion: 1, attemptId: null, expectedAttemptVersion: null,
    idempotencyKey: unique("cash-claim"), command: { operation: "CLAIM_REFUND_EXECUTION", evidence: {} },
  };
  assert.equal((await cashCommand(claim, staffLogin.jar)).status, 403);
  assert.equal((await cashCommand(claim, new CookieJar())).status, 401);
  await db.query('UPDATE "User" SET "isActive"=false WHERE id=$1', [adminId]);
  try {
    assert.equal((await cashCommand(claim)).status, 401);
  } finally {
    await db.query('UPDATE "User" SET "isActive"=true WHERE id=$1', [adminId]);
  }
  await assert.rejects(db.query('UPDATE "SaleRefund" SET status=\'INITIATED\' WHERE id=$1', [cashRefundId]), { code: "55000" });
  const competingClaim = { ...claim, idempotencyKey: unique("concurrent-cash-claim") };
  const claims = await Promise.all([cashCommand(claim), cashCommand(competingClaim)]);
  const cashClaimWinner = claims.findIndex(entry => entry.status === 200);
  const claimed = claims[cashClaimWinner] ?? claims[0];
  if (claimed.status !== 200) {
    await db.query("BEGIN");
    try {
      await db.query(`SELECT settlement_guard.apply_cash_refund($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
        [adminId, claim.saleId, claim.cancellationId, claim.settlementId, claim.approvedRevisionId, claim.refundId,
          claim.idempotencyKey, claim.command.operation, claim.expectedRevisionVersion, claim.expectedRefundVersion,
          null, null, "{}"]);
      await db.query("SET CONSTRAINTS ALL IMMEDIATE");
    } catch (error) {
      console.log("Cash guard diagnostic", { code: error.code, constraint: error.constraint,
        message: /^(Refund|Cash|An |Stale|Invalid|Amendment|Settlement) [A-Za-z -]+$/.test(error.message) ? error.message : null });
    } finally {
      await db.query("ROLLBACK");
    }
  }
  assert.equal(claimed.status, 200);
  assert.deepEqual(claims.map(entry => entry.status).sort(), [200, 409]);
  assert.equal(claimed.value.movement.status, "INITIATED");
  assert.equal(claimed.value.details.refunds.reserved, "15.55");
  assert.equal((await cashCommand(cashClaimWinner === 0 ? claim : competingClaim)).value.movement.replayed, true);
  assert.equal((await cashCommand({ ...claim, idempotencyKey: unique("duplicate-claim") })).status, 409);
  const { rows: [cashTerms] } = await db.query('SELECT recipient FROM "SaleRefund" WHERE id=$1', [cashRefundId]);
  const confirmation = {
    ...claim, expectedRefundVersion: 2, attemptId: claimed.value.movement.attemptId, expectedAttemptVersion: 1,
    idempotencyKey: unique("cash-confirm"),
    command: { operation: "CONFIRM_REFUND_DISBURSEMENT", evidence: {
      amount: "12.34", recipient: cashTerms.recipient, movedAt: new Date().toISOString(), handoverActorId: adminId,
      evidenceLocator: "synthetic-receipt-record", reason: "Signed synthetic recipient acknowledgement",
    } },
  };
  const incorrectAmount = await cashCommand({
    ...confirmation, idempotencyKey: unique("wrong-cash-amount"),
    command: { ...confirmation.command, evidence: { ...confirmation.command.evidence, amount: "12.35" } },
  });
  assert.equal(incorrectAmount.status, 409);
  await db.query(`
    CREATE FUNCTION reject_fixture_cash_audit() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF NEW.action = 'CONFIRM_REFUND_DISBURSEMENT' THEN
        RAISE EXCEPTION 'Synthetic cash audit failure';
      END IF;
      RETURN NEW;
    END $$;
    CREATE TRIGGER reject_fixture_cash_audit BEFORE INSERT ON "AuditLog"
      FOR EACH ROW EXECUTE FUNCTION reject_fixture_cash_audit();
  `);
  try {
    assert.equal((await cashCommand(confirmation)).status, 503);
    const afterFailure = (await db.query('SELECT status,reference FROM "SaleRefund" WHERE id=$1', [cashRefundId])).rows[0];
    assert.deepEqual(afterFailure, { status: "INITIATED", reference: null });
    assert.equal((await db.query('SELECT count(*)::int AS n FROM "RefundMovementReference" WHERE "attemptId"=$1',
      [confirmation.attemptId])).rows[0].n, 0);
    assert.equal((await db.query('SELECT count(*)::int AS n FROM "SaleSettlementCommand" WHERE "idempotencyKey"=$1',
      [confirmation.idempotencyKey])).rows[0].n, 0);
  } finally {
    await db.query('DROP TRIGGER reject_fixture_cash_audit ON "AuditLog"');
    await db.query('DROP FUNCTION reject_fixture_cash_audit()');
  }
  const confirmedCash = await cashCommand(confirmation);
  assert.equal(confirmedCash.status, 200);
  assert.equal(confirmedCash.value.details.refunds.disbursed, "12.34");
  assert.equal(confirmedCash.value.details.refunds.reserved, "3.21");
  assert.equal(JSON.stringify(confirmedCash.value).includes("synthetic-receipt-record"), false);
  assert.equal((await cashCommand(confirmation)).value.movement.replayed, true);
  const noMovementClaim = { ...claim, refundId: failedRefundId, idempotencyKey: unique("failed-claim") };
  const startedFailed = await cashCommand(noMovementClaim);
  assert.equal(startedFailed.status, 200);
  const movementInput = { ...noMovementClaim, expectedRefundVersion: 2, attemptId: startedFailed.value.movement.attemptId };
  async function noMovement(operation, expectedAttemptVersion, overrides = {}) {
    return cashCommand({ ...movementInput, expectedAttemptVersion, idempotencyKey: unique(operation), command: {
      operation, evidence: { evidenceLocator: "synthetic-cash-reconciliation", reason: "Reviewed synthetic handover records" },
    }, ...overrides });
  }
  assert.equal((await noMovement("MARK_REFUND_MOVEMENT_UNCERTAIN", 1)).value.details.refunds.reserved, "3.21");
  assert.equal((await noMovement("CLOSE_FAILED_REFUND", 2)).status, 409);
  assert.equal((await noMovement("VERIFY_REFUND_NO_MOVEMENT", 2)).value.details.refunds.reserved, "3.21");
  const retried = await noMovement("CLAIM_REFUND_EXECUTION", 3, { command: { operation: "CLAIM_REFUND_EXECUTION", evidence: {} } });
  assert.equal(retried.status, 200);
  assert.notEqual(retried.value.movement.attemptId, movementInput.attemptId);
  const retryScope = { attemptId: retried.value.movement.attemptId };
  assert.equal((await noMovement("VERIFY_REFUND_NO_MOVEMENT", 1, retryScope)).status, 200);
  assert.equal((await noMovement("CLOSE_FAILED_REFUND", 2, retryScope)).value.details.refunds.reserved, "0.00");

  async function configureNamespace(kind, issuer, series, account, active) {
    const { rows: [configuration] } = await db.query(
      "SELECT settlement_guard.configure_refund_namespace($1,$2,$3,$4,$5,$6) AS id",
      [kind, issuer, series, account, account === null ? null : "****0001", active],
    );
    return configuration.id;
  }
  const receiptBook = await configureNamespace("PHYSICAL_CASH", "synthetic-branch", "receipt-book", null, true);
  const bankNamespace = await configureNamespace("BANK", "synthetic-bank", "transfers", "acct_synthetic_origin_01", true);
  const otherBankNamespace = await configureNamespace("BANK", "synthetic-bank", "transfers", "acct_synthetic_origin_02", true);
  assert.notEqual(bankNamespace, otherBankNamespace);
  async function claimAndConfirmReference(method, amount, namespaceId, reference, { disableBank = false } = {}) {
    const refundId = await cashPlan(amount, method);
    const nextClaim = { ...claim, refundId, idempotencyKey: unique("movement-claim") };
    const { rows: [terms] } = await db.query('SELECT recipient FROM "SaleRefund" WHERE id=$1', [refundId]);
    let verificationId;
    if (method === "BANK_TRANSFER") {
      assert.equal((await cashCommand(nextClaim)).status, 409);
      const bankVerification = { ...nextClaim, idempotencyKey: unique("bank-destination"), command: {
        operation: "VERIFY_REFUND_DESTINATION", evidence: {
          namespaceId, destinationIdentityToken: "dest_synthetic_verified_destination",
          beneficiaryDisplay: terms.recipient, maskedDestination: "****0012",
          verificationMethod: "Synthetic bank ownership evidence", evidenceLocator: "synthetic-verified-destination",
        },
      } };
      const verified = await cashCommand(bankVerification);
      assert.equal(verified.status, 200);
      verificationId = verified.value.movement.destinationVerificationId;
      assert.ok(verificationId);
      assert.equal(JSON.stringify(verified.value).includes("dest_synthetic_verified_destination"), false);
      const permissions = verified.value.details.executionActions.plans.find(row => row.refundId === refundId);
      assert.equal(permissions.claim.allowed, true);
      assert.equal(permissions.destinationVerificationId, verificationId);
      assert.equal((await cashCommand(bankVerification)).value.movement.replayed, true);
      assert.equal((await cashCommand({
        ...bankVerification, command: { ...bankVerification.command,
          evidence: { ...bankVerification.command.evidence, evidenceLocator: "changed-verification-evidence" } },
      })).status, 409);
    }
    const started = await cashCommand({ ...nextClaim, command: {
      operation: "CLAIM_REFUND_EXECUTION", evidence: verificationId ? { destinationVerificationId: verificationId } : {},
    } });
    assert.equal(started.status, 200);
    if (disableBank) assert.equal(await configureNamespace("BANK", "synthetic-bank", "transfers", "acct_synthetic_origin_01", false), namespaceId);
    return cashCommand({ ...nextClaim, attemptId: started.value.movement.attemptId, expectedAttemptVersion: 1,
      expectedRefundVersion: 2, idempotencyKey: unique("movement-confirm"), command: {
        operation: "CONFIRM_REFUND_DISBURSEMENT", evidence: {
          amount, recipient: terms.recipient, movedAt: new Date().toISOString(), handoverActorId: adminId,
          reason: "Authoritative synthetic movement evidence", evidenceLocator: "synthetic-movement-record", namespaceId, reference,
        },
      },
    });
  }
  assert.equal((await claimAndConfirmReference("CASH", "1.23", receiptBook, "0017")).status, 200);
  assert.equal((await claimAndConfirmReference("CASH", "1.23", receiptBook, "0017")).status, 409);
  assert.equal((await claimAndConfirmReference("BANK_TRANSFER", "5.67", bankNamespace, "REF-001", { disableBank: true })).status, 200);
  assert.equal((await claimAndConfirmReference("BANK_TRANSFER", "5.67", otherBankNamespace, "REF-001")).status, 200);
  console.log("PASS authenticated physical receipt and bank confirmation, namespace uniqueness and disabled-channel reconciliation");

  const { value: beforeRecoveryRead } = await settlementAction("readSaleSettlement", cashScope, adminLogin.jar);
  const fundsBeforeRecovery = beforeRecoveryRead.details.refunds;
  const recoveryProof = { reason: "Synthetic verified recovery evidence", evidenceLocator: "synthetic-recovery-record" };
  const recoveryBase = { ...claim, expectedRefundVersion: 3 };
  const recoveryCommand = (operation, scope, evidence = {}, key = unique(operation)) => cashCommand({
    ...scope, idempotencyKey: key, command: { operation, evidence: { ...recoveryProof, ...evidence } },
  });
  assert.equal((await recoveryCommand("CLAIM_REFUND_RECOVERY", recoveryBase, { amount: "12.35", method: "CASH" })).status, 409);
  const recoveryAttempts = await Promise.all([1, 2].map(() =>
    recoveryCommand("CLAIM_REFUND_RECOVERY", recoveryBase, { amount: "4.11", method: "CASH" })));
  assert.deepEqual(recoveryAttempts.map(entry => entry.status).sort(), [200, 409]);
  const firstRecoveryAttempt = recoveryAttempts.find(entry => entry.status === 200).value.movement;
  const firstRecoveryScope = { ...recoveryBase, attemptId: firstRecoveryAttempt.attemptId, expectedAttemptVersion: 1 };
  const recoveryUncertain = await recoveryCommand("MARK_REFUND_RECOVERY_UNCERTAIN", firstRecoveryScope);
  assert.equal(recoveryUncertain.status, 200);
  assert.deepEqual(recoveryUncertain.value.details.refunds, fundsBeforeRecovery);
  const recoveryFailed = await recoveryCommand("VERIFY_REFUND_RECOVERY_FAILED", { ...firstRecoveryScope, expectedAttemptVersion: 2 });
  assert.equal(recoveryFailed.status, 200);
  assert.deepEqual(recoveryFailed.value.details.refunds, fundsBeforeRecovery);
  const recoveryRetry = await recoveryCommand("CLAIM_REFUND_RECOVERY", { ...firstRecoveryScope, expectedAttemptVersion: 3 },
    { amount: "4.11", method: "CASH" });
  assert.equal(recoveryRetry.status, 200);
  const recoveryConfirmed = await recoveryCommand("CONFIRM_REFUND_RECOVERY", {
    ...recoveryBase, attemptId: recoveryRetry.value.movement.attemptId, expectedAttemptVersion: 1,
  }, { amount: "4.11", receivingActorId: adminId, movedAt: new Date().toISOString() });
  assert.equal(recoveryConfirmed.status, 200);
  assert.equal(recoveryConfirmed.value.movement.status, "PARTIALLY_REVERSED");
  assert.equal(recoveryConfirmed.value.details.refunds.unclearedRecovery, "4.11");
  assert.ok(recoveryConfirmed.value.details.completion.blocks.includes("RECOVERY_CLEARANCE"));
  assert.equal(recoveryConfirmed.value.details.refunds.operationalAvailable, fundsBeforeRecovery.operationalAvailable);
  const heldProjection = recoveryConfirmed.value.details.executionActions.plans.find(row => row.refundId === cashRefundId);
  assert.equal(heldProjection.recoveries[0].clear.allowed, true);
  const unrestricted = recoveryConfirmed.value.details.refunds.operationalAvailable;
  const unrestrictedCents = BigInt(unrestricted.replace(".", ""));
  const aboveUnrestricted = (unrestrictedCents + 1n).toString().padStart(3, "0").replace(/(..)$/, ".$1");
  await assert.rejects(db.query(`INSERT INTO "SaleRefund"
    (id,"settlementId","approvedRevisionId",amount,method,recipient,"recipientBasis",purpose,version,
      "idempotencyKey","requestedByUserId","updatedAt")
    SELECT $1,"settlementId","approvedRevisionId",$2,'CASH',recipient,"recipientBasis",'Synthetic hold bypass',1,$3,$4,NOW()
    FROM "SaleRefund" WHERE id=$5`,
  [unique("hold-bypass"), aboveUnrestricted, unique("hold-bypass-key"), adminId, cashRefundId]),
  { code: "23514", constraint: "Settlement_refund_capacity" });
  const unrestrictedPlan = await cashPlan(unrestricted);
  assert.equal((await callAction(manifest, "src/app/(app)/sales/refund-actions.ts", "withdrawSaleRefundPlan", [{
    ...cashScope, approvedRevisionId: cashDraft.revisionId, expectedRevisionVersion: cashApproved.version,
    refundId: unrestrictedPlan, expectedRefundVersion: 1, idempotencyKey: unique("withdraw-unrestricted-plan"),
    withdrawalReason: "Synthetic unrestricted-capacity verification",
  }], adminLogin.jar)).value.success, true);
  const clearanceScope = { ...recoveryBase, expectedRefundVersion: 4, attemptId: recoveryConfirmed.value.movement.attemptId,
    expectedAttemptVersion: 2 };
  const clearanceTerms = { reversalId: recoveryConfirmed.value.movement.reversalId };
  const clearanceKey = unique("whole-recovery-clearance");
  const clearances = await Promise.all([1, 2].map(() =>
    recoveryCommand("CLEAR_REFUND_RECOVERY", clearanceScope, clearanceTerms, clearanceKey)));
  assert.deepEqual(clearances.map(entry => entry.status), [200, 200]);
  assert.equal(clearances.filter(entry => entry.value.movement.replayed).length, 1);
  const clearance = clearances[0];
  assert.equal(clearance.status, 200);
  assert.equal(clearance.value.details.refunds.unclearedRecovery, "0.00");
  assert.equal(clearance.value.details.executionActions.plans.find(row => row.refundId === cashRefundId).recoveries[0].clear.allowed, false);
  assert.equal(clearance.value.details.refunds.operationalAvailable, recoveryConfirmed.value.details.refunds.unreserved);
  assert.equal((await recoveryCommand("CLEAR_REFUND_RECOVERY", clearanceScope, clearanceTerms, clearanceKey)).value.movement.replayed, true);
  assert.equal((await recoveryCommand("CLEAR_REFUND_RECOVERY", clearanceScope, clearanceTerms)).status, 409);
  const remainingRecovery = await recoveryCommand("CLAIM_REFUND_RECOVERY", clearanceScope,
    { amount: "8.23", method: "BANK_TRANSFER", namespaceId: otherBankNamespace });
  assert.equal(remainingRecovery.status, 200);
  const remainingScope = { ...clearanceScope, attemptId: remainingRecovery.value.movement.attemptId, expectedAttemptVersion: 1 };
  const remainingProof = { amount: "8.23", receivingActorId: adminId, movedAt: new Date().toISOString(), namespaceId: otherBankNamespace };
  const recoveryIncident = await cashCommand({ ...remainingScope, idempotencyKey: unique("recovery-dispute"), command: {
    operation: "OPEN_REFUND_INCIDENT", evidence: {
      kind: "DISPUTED_MOVEMENT", blockScope: "REFUND", facts: "Synthetic recovery evidence requires review",
      evidenceLocator: "synthetic-recovery-dispute",
    },
  } });
  assert.equal(recoveryIncident.status, 200);
  const recoveryIncidentId = recoveryIncident.value.movement.incidentId;
  const reviewedRecovery = await cashCommand({ ...remainingScope, idempotencyKey: unique("recovery-dispute-review"), command: {
    operation: "REVIEW_REFUND_INCIDENT", evidence: {
      incidentId: recoveryIncidentId, incidentVersion: 1, reason: "Synthetic verified posted recovery evidence",
      evidenceLocator: "synthetic-recovery-review",
    },
  } });
  assert.equal(reviewedRecovery.status, 200);
  assert.equal((await recoveryCommand("CONFIRM_REFUND_RECOVERY", remainingScope, { ...remainingProof, reference: "RECOVERY-002" })).status, 409);
  const reconciledRecovery = { ...remainingProof, incidentId: recoveryIncidentId, incidentVersion: 2 };
  assert.equal((await recoveryCommand("CONFIRM_REFUND_RECOVERY", remainingScope, { ...reconciledRecovery, reference: "REF-001" })).status, 409);
  const recoveredFully = await recoveryCommand("CONFIRM_REFUND_RECOVERY", remainingScope, { ...reconciledRecovery, reference: "RECOVERY-002" });
  assert.equal(recoveredFully.status, 200);
  assert.equal(recoveredFully.value.movement.status, "REVERSED");
  assert.equal(recoveredFully.value.details.refunds.reversed, "12.34");
  assert.equal(recoveredFully.value.details.refunds.unclearedRecovery, "8.23");
  assert.equal(recoveredFully.value.details.refunds.operationalAvailable, clearance.value.details.refunds.operationalAvailable);
  assert.equal(recoveredFully.value.details.refunds.disbursed, fundsBeforeRecovery.disbursed);
  assert.equal(recoveredFully.value.details.executionHistory.incidents.find(row => row.id === recoveryIncidentId).status, "RESOLVED");
  console.log("PASS authenticated partial and full recovery, uncertain recovery, whole clearance and shared reference uniqueness");

  const disputedRefundId = await cashPlan("2.00");
  const disputedClaim = { ...claim, refundId: disputedRefundId, idempotencyKey: unique("disputed-cash-claim") };
  const disputed = await cashCommand({
    ...disputedClaim, idempotencyKey: unique("cash-incident"), command: {
      operation: "OPEN_REFUND_INCIDENT", evidence: {
        kind: "DISPUTED_MOVEMENT", facts: "Synthetic disputed cash handover", evidenceLocator: "synthetic-incident-record",
      },
    },
  });
  assert.equal(disputed.status, 200);
  assert.equal(disputed.value.details.executionHistory.incidents.find(row => row.id === disputed.value.movement.incidentId).blockScope, "SETTLEMENT");
  assert.equal(disputed.value.details.refunds.reserved, "3.23");
  assert.ok(disputed.value.details.capabilities.operations.createRefundPlan.reasons.includes("REFUND_INCIDENT"));
  assert.equal((await cashCommand(disputedClaim)).status, 409);
  const confirmedIncident = disputed.value.movement.incidentId;
  const incidentCommand = (operation, incidentId, incidentVersion, extra = {}) => cashCommand({
    ...disputedClaim, idempotencyKey: unique("incident-movement-command"), command: {
      operation, evidence: { incidentId, incidentVersion, reason: "Synthetic independently reviewed transaction evidence",
        evidenceLocator: "synthetic-incident-reconciliation", ...extra },
    },
  });
  assert.equal((await incidentCommand("RESOLVE_REFUND_INCIDENT", confirmedIncident, 1, {
    resolution: "VERIFIED_NO_MOVEMENT",
  })).status, 409);
  assert.equal((await incidentCommand("REVIEW_REFUND_INCIDENT", confirmedIncident, 1)).status, 200);
  assert.equal((await cashCommand(disputedClaim)).status, 409);
  const clearedIncident = await incidentCommand("RESOLVE_REFUND_INCIDENT", confirmedIncident, 2, {
    resolution: "VERIFIED_NO_MOVEMENT",
  });
  assert.equal(clearedIncident.status, 200);
  assert.equal(clearedIncident.value.details.executionHistory.incidents.find(row => row.id === confirmedIncident).status, "RESOLVED");
  assert.equal(clearedIncident.value.details.refunds.reserved, "3.23");
  const postDisputeClaim = await cashCommand(disputedClaim);
  assert.equal(postDisputeClaim.status, 200);
  assert.equal(postDisputeClaim.value.details.executionActions.plans.find(row => row.refundId === disputedRefundId).openIncident.allowed, true);
  const forwardDisputeScope = { ...disputedClaim, expectedRefundVersion: 2,
    attemptId: postDisputeClaim.value.movement.attemptId, expectedAttemptVersion: 1 };
  const forwardDispute = await cashCommand({ ...forwardDisputeScope, idempotencyKey: unique("forward-movement-dispute"), command: {
    operation: "OPEN_REFUND_INCIDENT", evidence: {
      kind: "DISPUTED_MOVEMENT", facts: "Synthetic observed handover under review", evidenceLocator: "synthetic-observed-handover",
    },
  } });
  assert.equal(forwardDispute.status, 200);
  const forwardIncidentId = forwardDispute.value.movement.incidentId;
  assert.ok(forwardDispute.value.details.completion.blocks.includes("INCIDENT"));
  const reviewedForward = await cashCommand({ ...forwardDisputeScope, idempotencyKey: unique("forward-movement-review"), command: {
    operation: "REVIEW_REFUND_INCIDENT", evidence: {
      incidentId: forwardIncidentId, incidentVersion: 1, reason: "Synthetic exact handover independently of the prior no-movement case",
      evidenceLocator: "synthetic-verified-forward-recovery",
    },
  } });
  assert.equal(reviewedForward.status, 200);
  assert.equal(reviewedForward.value.details.executionActions.plans.find(row => row.refundId === disputedRefundId).confirm.allowed, false);
  assert.equal(reviewedForward.value.details.executionActions.incidents.find(row => row.id === forwardIncidentId).reconcileOrdinaryMovement, true);
  const reconciledForward = await cashCommand({ ...forwardDisputeScope, idempotencyKey: unique("forward-movement-reconcile"), command: {
    operation: "CONFIRM_REFUND_DISBURSEMENT", evidence: {
      incidentId: forwardIncidentId, incidentVersion: 2, amount: "2.00", recipient: cashTerms.recipient, handoverActorId: adminId,
      movedAt: new Date().toISOString(), reason: "Verified exact synthetic handover", evidenceLocator: "synthetic-confirmed-handover",
    },
  } });
  assert.equal(reconciledForward.status, 200);
  assert.equal(reconciledForward.value.movement.status, "PAID");
  assert.equal(reconciledForward.value.details.executionHistory.incidents.find(row => row.id === forwardIncidentId).status, "RESOLVED");
  console.log("PASS authenticated incident review, evidence-backed no-movement resolution and resumed claim");
  assert.deepEqual((await snapshotReturnFinances()).slice(0, 4), financesBefore.slice(0, 4));
  console.log("PASS authenticated cash claim, evidence confirmation, retry, terminal closure and isolation");

  startStage("authenticated one-attempt refund Returns exceptions");
  const exceptionStockBefore = await historicalStock();
   const reviewItemId = historical.exceptionItemId;
  const { rows: [exceptionParent] } = await db.query('SELECT id FROM "SaleCancellationSettlement" WHERE "cancellationId"=$1',
    [historicalScope.cancellationId]);
  const exceptionScope = { ...historicalScope, settlementId: exceptionParent.id };
  const exceptionRevision = async (action, fields) => {
    const { value } = await settlementAction(action, {
      ...exceptionScope, ...fields, idempotencyKey: unique("return-exception-revision"),
    }, adminLogin.jar);
    assert.equal(value.success, true);
    return value;
  };
  const exceptionDraft = await exceptionRevision("initializeSaleSettlement", { expectedVersion: null });
  const exceptionProposal = await exceptionRevision("proposeSaleSettlement", {
    revisionId: exceptionDraft.revisionId, expectedVersion: exceptionDraft.version, proposedRetainedAmount: "0.00",
  });
  const exceptionApproved = await exceptionRevision("approveSaleSettlement", {
    revisionId: exceptionDraft.revisionId, expectedVersion: exceptionProposal.version,
  });
  const exceptionBase = { ...exceptionScope, approvedRevisionId: exceptionDraft.revisionId,
    expectedRevisionVersion: exceptionApproved.version };
  const { value: exceptionPlan } = await callAction(manifest, "src/app/(app)/sales/refund-actions.ts", "createSaleRefundPlan", [{
    ...exceptionBase, amount: "1.00", method: "CASH", purpose: "Synthetic unresolved return cash refund",
    recipient: { mode: "ORIGINAL_CUSTOMER" }, idempotencyKey: unique("return-exception-plan"),
  }], adminLogin.jar);
  assert.equal(exceptionPlan.success, true);
  const { value: exceptionRead } = await settlementAction("readSaleSettlement", exceptionScope, adminLogin.jar);
  assert.equal(exceptionRead.details.executionReturnEvidence.resolved, false);
  const reviewedDigest = exceptionRead.details.executionReturnEvidence.reviewDigest;
  const pendingClaim = { ...exceptionBase, refundId: exceptionPlan.refundId, expectedRefundVersion: 1,
    attemptId: null, expectedAttemptVersion: null };
  const approveException = (reviewDigest, jar) => cashCommand({ ...pendingClaim, idempotencyKey: unique("return-exception"),
    command: { operation: "APPROVE_REFUND_RETURN_EXCEPTION", evidence: {
      reviewDigest, reason: "Synthetic ADMIN exception for unverified inventory provenance",
      evidenceLocator: "synthetic-return-review",
    } },
  }, jar);
  const claimWithException = (returnExceptionId, scope = pendingClaim) => cashCommand({ ...scope,
    idempotencyKey: unique("return-exception-claim"),
    command: { operation: "CLAIM_REFUND_EXECUTION", evidence: returnExceptionId ? { returnExceptionId } : {} },
  });
  assert.equal((await claimWithException()).status, 409);
  assert.equal((await approveException(reviewedDigest, staffLogin.jar)).status, 403);
  assert.equal((await approveException("a".repeat(64))).status, 409);
  const firstException = await approveException(reviewedDigest);
  assert.equal(firstException.status, 200);
  const evidenceChange = await historicalAction("createDraftSaleReturnPlan", {
    ...historicalWorkflow, saleItemId: reviewItemId, type: "RETAINED_BY_CUSTOMER", quantity: 1,
    reason: "Synthetic newly reviewed retained-goods evidence",
    idempotencyKey: unique("return-exception-material-change"),
  });
  assert.equal(evidenceChange.success, true, evidenceChange.code);
  assert.equal((await claimWithException(firstException.value.movement.returnExceptionId)).status, 409);
  const changedReview = (await settlementAction("readSaleSettlement", exceptionScope, adminLogin.jar)).value.details.executionReturnEvidence.reviewDigest;
  assert.notEqual(changedReview, reviewedDigest);
  const supersededException = await approveException(changedReview);
  const latestException = await approveException(changedReview);
  assert.equal(supersededException.status, 200);
  assert.equal(latestException.status, 200);
  assert.equal((await claimWithException(supersededException.value.movement.returnExceptionId)).status, 409);
  const exceptionId = latestException.value.movement.returnExceptionId;
  const exceptionClaims = await Promise.all([claimWithException(exceptionId), claimWithException(exceptionId)]);
  assert.deepEqual(exceptionClaims.map(entry => entry.status).sort(), [200, 409]);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM "RefundMovementAttempt" WHERE "returnExceptionId"=$1',
    [exceptionId])).rows[0].n, 1);
  const successfulException = exceptionClaims.find(entry => entry.status === 200).value;
  const noMovementException = await cashCommand({ ...pendingClaim, expectedRefundVersion: 2,
    attemptId: successfulException.movement.attemptId, expectedAttemptVersion: 1, idempotencyKey: unique("return-exception-failed"),
    command: { operation: "VERIFY_REFUND_NO_MOVEMENT", evidence: {
      reason: "Synthetic reconciliation verified no handover", evidenceLocator: "synthetic-no-handover",
    } },
  });
  assert.equal(noMovementException.status, 200);
  assert.equal((await claimWithException(exceptionId, { ...pendingClaim, expectedRefundVersion: 2,
    attemptId: successfulException.movement.attemptId, expectedAttemptVersion: 2 })).status, 409);
  const openAfterFailure = async () => settlementAction("openSaleSettlementAmendment", {
    ...exceptionScope, currentApprovedRevisionId: exceptionDraft.revisionId,
    expectedApprovedRevisionVersion: exceptionApproved.version, amendmentReason: "Synthetic no-movement amendment",
    idempotencyKey: unique("verified-failure-amendment"),
  }, adminLogin.jar);
  assert.equal((await openAfterFailure()).value.code, "REFUND_EXECUTION");
  const terminalException = await cashCommand({ ...pendingClaim, expectedRefundVersion: 2,
    attemptId: successfulException.movement.attemptId, expectedAttemptVersion: 2, idempotencyKey: unique("return-exception-closure"),
    command: { operation: "CLOSE_FAILED_REFUND", evidence: {
      reason: "Terminal closure after verified no movement", evidenceLocator: "synthetic-no-movement-closure",
    } },
  });
  assert.equal(terminalException.status, 200);
  assert.equal(terminalException.value.details.capabilities.operations.openAmendment.allowed, true);
  assert.equal((await openAfterFailure()).value.success, true);
  assert.deepEqual(await historicalStock(), exceptionStockBefore);
  console.log("PASS authenticated Returns exception approval, supersession, one-use consumption and retry rejection");
  console.log("PASS amendment remains frozen until verified terminal no-movement closure");

  const rollbackSale = await verifiedSaleForm(manifest, staffLogin.jar, {
    items: [
      { productId: rollbackProductId, productBrandId: null, quantity: 1, unitPrice: "500" },
      { productId: limitedProductId, productBrandId: null, quantity: 2, unitPrice: "750" },
    ],
  });
  const rollbackResult = await callAction(manifest, "src/app/(app)/sales/actions.ts", "createSaleRegistration", [{}, rollbackSale.form], staffLogin.jar);
  assert.deepEqual(rollbackResult.value, { error: "stock" });
  assert.equal((await db.query(`SELECT "stockQuantity" FROM "Product" WHERE id=$1`, [rollbackProductId])).rows[0].stockQuantity, 1);
  assert.equal((await db.query(`SELECT count(*)::int AS count FROM "Sale" WHERE "billNumber"=$1`, [rollbackSale.billNumber])).rows[0].count, 0);

  const concurrentA = await verifiedSaleForm(manifest, staffLogin.jar, {
    items: [{ productId: limitedProductId, productBrandId: null, quantity: 1, unitPrice: "750" }],
  });
  const concurrentB = await verifiedSaleForm(manifest, adminLogin.jar, {
    items: [{ productId: limitedProductId, productBrandId: null, quantity: 1, unitPrice: "750" }],
  });
  const concurrentSales = await Promise.all([
    callAction(manifest, "src/app/(app)/sales/actions.ts", "createSaleRegistration", [{}, concurrentA.form], staffLogin.jar),
    callAction(manifest, "src/app/(app)/sales/actions.ts", "createSaleRegistration", [{}, concurrentB.form], adminLogin.jar),
  ]);
  assert.equal(concurrentSales.filter(({ value }) => value?.error === "stock").length, 1);
  assert.equal(
    (await db.query(`SELECT count(*)::int AS count FROM "Sale" WHERE "billNumber"=ANY($1::text[])`, [[concurrentA.billNumber, concurrentB.billNumber]])).rows[0].count,
    1,
  );
  assert.equal((await db.query(`SELECT "stockQuantity" FROM "Product" WHERE id=$1`, [limitedProductId])).rows[0].stockQuantity, 0);
  assert.equal(
    (await db.query(`SELECT count(*)::int AS count FROM "InventoryMovement" im JOIN "Sale" s ON s.id=im."saleId" WHERE s."billNumber"=ANY($1::text[])`, [[concurrentA.billNumber, concurrentB.billNumber]])).rows[0].count,
    1,
  );

  startStage("authenticated terminal cancellation completion");
  const terminalSale = await insertCancellationTestSale("terminal-completion", 1);
  const terminalItem = terminalSale.itemId;
  await db.query(`UPDATE "Sale" SET "salesEmployeeId"=$2 WHERE id=$1`, [terminalSale.id, registrationEmployees[0]]);
  await db.query(`INSERT INTO "EmployeeCommissionSource" (id,"employeeId","saleItemId","businessDate","productName",quantity,"unitCommission",amount)
    SELECT $1,$2,i.id,CURRENT_DATE,i."productName",i.quantity,5,5 FROM "SaleItem" i WHERE i.id=$3`,
    [unique("terminal-commission-source"), registrationEmployees[0], terminalItem]);
  const terminalCorrectionState = (await db.query(`SELECT s."updatedAt",i."productId",i."productBrandId",i.quantity,i."unitPrice"::text AS price
    FROM "Sale" s JOIN "SaleItem" i ON i."saleId"=s.id AND i.id=$2 WHERE s.id=$1`, [terminalSale.id, terminalItem])).rows[0];
  const terminalCorrectionDraft = { saleId: terminalSale.id, requestKey: randomUUID(), reason: "Correct the signed terminal sale price before cancellation processing",
    expectedUpdatedAt: terminalCorrectionState.updatedAt.toISOString(), salesEmployeeId: registrationEmployees[0], inventoryRecordingErrorConfirmed: false,
    lines: [{ saleItemId: terminalItem, productId: terminalCorrectionState.productId, productBrandId: terminalCorrectionState.productBrandId,
      quantity: terminalCorrectionState.quantity, unitPrice: "1100.00" }], monthlyAmount: "100.00", firstDueDate: "2027-01-15" };
  const terminalCorrectionReview = await callAction(manifest, "src/app/(app)/sales/management-actions.ts", "reviewSaleFinancialCorrection",
    [terminalCorrectionDraft], adminLogin.jar);
  assert.equal(terminalCorrectionReview.value.success, true, terminalCorrectionReview.value.error);
  const applyReviewedTerminalCorrection = () => callAction(manifest, "src/app/(app)/sales/management-actions.ts", "applySaleFinancialCorrection",
    [terminalCorrectionDraft, terminalCorrectionReview.value.value.stateDigest, terminalCorrectionReview.value.value.payloadDigest], adminLogin.jar);
  const terminalReturnAction = async (name, input) =>
    (await callAction(manifest, returnActionFile, name, [input], adminLogin.jar)).value;
  const requestedTerminal = await terminalReturnAction("requestSaleCancellation", {
    saleId: terminalSale.id, reason: "Synthetic terminal fixture", originalUpdatedAt: terminalSale.updatedAt.toISOString(),
  });
  assert.equal(requestedTerminal.success, true);
  const terminalCancel = { saleId: terminalSale.id, cancellationId: requestedTerminal.cancellationId };
  async function terminalVersion() {
    return (await db.query(`SELECT "updatedAt" FROM "SaleCancellation" WHERE id=$1`, [terminalCancel.cancellationId])).rows[0].updatedAt.toISOString();
  }
  for (const name of ["approveSaleCancellation", "beginSaleCancellationSettlement"]) {
    assert.equal((await terminalReturnAction(name, { ...terminalCancel, originalUpdatedAt: await terminalVersion() })).success, true);
  }
  const terminalParent = (await db.query(`SELECT id FROM "SaleCancellationSettlement" WHERE "cancellationId"=$1`, [terminalCancel.cancellationId])).rows[0].id;
  const terminalScope = { ...terminalCancel, settlementId: terminalParent };
  const terminalAction = async (name, input, jar = adminLogin.jar) => {
    const result = await settlementAction(name, { ...terminalScope, ...input }, jar);
    assert.equal(result.response.status, 200);
    return result.value;
  };
  const beforeApproval = await terminalAction("readSaleSettlement", {});
  assert.ok(beforeApproval.details.completion.blocks.includes("APPROVAL"));
  assert.ok(beforeApproval.details.completion.blocks.includes("RETURNS"));
  assert.equal((await terminalAction("completeSaleCancellation", { digest: "0".repeat(64), requestKey: randomUUID() })).code, "BLOCKED");
  const terminalDraft = await terminalAction("initializeSaleSettlement", { expectedVersion: null, idempotencyKey: unique("terminal-draft") });
  assert.equal(terminalDraft.success, true);
  const terminalProposal = await terminalAction("proposeSaleSettlement", { revisionId: terminalDraft.revisionId,
    expectedVersion: terminalDraft.version, proposedRetainedAmount: "0.00", idempotencyKey: unique("terminal-proposal") });
  assert.equal(terminalProposal.success, true);
  const terminalApproval = await terminalAction("approveSaleSettlement", { revisionId: terminalDraft.revisionId,
    expectedVersion: terminalProposal.version, idempotencyKey: unique("terminal-approve") });
  assert.equal(terminalApproval.success, true);
  const returnScope = { ...terminalCancel, expectedCancellationUpdatedAt: await terminalVersion() };
  const kept = await terminalReturnAction("createDraftSaleReturnPlan", { ...returnScope, saleItemId: terminalItem,
    type: "RETAINED_BY_CUSTOMER", quantity: 1, reason: "Synthetic retained unit", idempotencyKey: unique("terminal-return") });
  assert.equal(kept.success, true);
  const keptAt = (await db.query(`SELECT "updatedAt" FROM "SaleReturnPlanItem" WHERE id=$1`, [kept.planId])).rows[0].updatedAt.toISOString();
  const [correctionDuringReturns, keptApproved] = await Promise.all([
    applyReviewedTerminalCorrection(),
    terminalReturnAction("approveCustomerRetainedGoods", { ...returnScope, planId: kept.planId,
      expectedPlanUpdatedAt: keptAt, arrangement: "Reviewed retained unit", settlementReference: "TERMINAL-RETURN",
      idempotencyKey: unique("terminal-return-approve") }),
  ]);
  assert.equal(correctionDuringReturns.value.success, false);
  assert.match(correctionDuringReturns.value.error, /active cancellation|unable to confirm the correction/i);
  assert.equal(keptApproved.success, true);
  const returnsRaceState = (await db.query(`SELECT s."totalAmount"::text AS total,s.status,
    (SELECT count(*)::int FROM "SaleCorrection" c WHERE c."saleId"=s.id) AS corrections,
    (SELECT count(*)::int FROM "SaleReturnDisposition" d JOIN "SaleReturn" r ON r.id=d."saleReturnId" JOIN "SaleCancellation" c ON c.id=r."cancellationId" WHERE c."saleId"=s.id AND d.type='RETAINED_BY_CUSTOMER') AS retained,
    (SELECT count(*)::int FROM "EmployeeCommissionSource" x JOIN "SaleItem" i ON i.id=x."saleItemId" WHERE i."saleId"=s.id) AS sources
    FROM "Sale" s WHERE s.id=$1`, [terminalSale.id])).rows[0];
  assert.deepEqual(returnsRaceState, { total: "1000.00", status: "ACTIVE", corrections: 0, retained: 1, sources: 1 });
  process.stdout.write("PASS Financial Sale Correction versus Product Returns retained-goods approval race: cancellation guard rejected the stale correction and retained disposition committed once\n");
  const { response: payoutResponse, value: payoutPlan } = await callAction(manifest, "src/app/(app)/sales/refund-actions.ts", "createSaleRefundPlan", [{
    ...terminalScope, approvedRevisionId: terminalApproval.revisionId, expectedRevisionVersion: terminalApproval.version,
    amount: "100.00", method: "CASH", purpose: "Synthetic terminal payout", recipient: { mode: "ORIGINAL_CUSTOMER" },
    idempotencyKey: unique("terminal-payout"),
  }], adminLogin.jar);
  assert.equal(payoutResponse.status, 200);
  assert.equal(payoutPlan.success, true);
  const pendingCompletion = await terminalAction("readSaleSettlement", {});
  assert.ok(pendingCompletion.details.completion.blocks.includes("REFUND_DUE"));
  assert.ok(pendingCompletion.details.completion.blocks.includes("RESERVATIONS"));
  const movementScope = { ...terminalScope, approvedRevisionId: terminalApproval.revisionId,
    expectedRevisionVersion: terminalApproval.version, refundId: payoutPlan.refundId };
  const terminalClaim = await cashCommand({ ...movementScope, expectedRefundVersion: 1, attemptId: null,
    expectedAttemptVersion: null, idempotencyKey: unique("terminal-cash-claim"),
    command: { operation: "CLAIM_REFUND_EXECUTION", evidence: {} } });
  assert.equal(terminalClaim.status, 200);
  assert.ok((await terminalAction("readSaleSettlement", {})).details.completion.blocks.includes("MOVEMENT"));
  const terminalRecipient = terminalClaim.value.details.refundPlans.find(row => row.id === payoutPlan.refundId).recipientDisplay;
  const [correctionDuringRefund, terminalPaid] = await Promise.all([
    applyReviewedTerminalCorrection(),
    cashCommand({ ...movementScope, expectedRefundVersion: 2, attemptId: terminalClaim.value.movement.attemptId,
      expectedAttemptVersion: 1, idempotencyKey: unique("terminal-cash-confirm"), command: { operation: "CONFIRM_REFUND_DISBURSEMENT",
        evidence: { amount: "100.00", recipient: terminalRecipient, movedAt: new Date().toISOString(),
          handoverActorId: adminId, reason: "Synthetic reviewed payout", evidenceLocator: "terminal-payout-copy" } } }),
  ]);
  assert.equal(correctionDuringRefund.value.success, false);
  assert.match(correctionDuringRefund.value.error, /active cancellation|unable to confirm the correction/i);
  assert.equal(terminalPaid.status, 200);
  const refundRaceState = (await db.query(`SELECT s."totalAmount"::text AS total,s.status,
    (SELECT count(*)::int FROM "SaleCorrection" c WHERE c."saleId"=s.id) AS corrections,
    (SELECT count(*)::int FROM "SaleRefund" r WHERE r.id=$2 AND r.status='PAID') AS paid_refunds,
    (SELECT count(*)::int FROM "RefundMovementAttempt" a WHERE a."refundId"=$2 AND a.status='CONFIRMED') AS confirmed_movements,
    (SELECT count(*)::int FROM "Payment" p WHERE p."saleId"=s.id AND p.status='POSTED') AS payments,
    (SELECT count(*)::int FROM "PaymentAllocation" a JOIN "Payment" p ON p.id=a."paymentId" WHERE p."saleId"=s.id AND p.status='POSTED') AS allocations
    FROM "Sale" s WHERE s.id=$1`, [terminalSale.id, payoutPlan.refundId])).rows[0];
  assert.deepEqual(refundRaceState, { total: "1000.00", status: "ACTIVE", corrections: 0, paid_refunds: 1,
    confirmed_movements: 1, payments: 0, allocations: 0 });
  process.stdout.write("PASS Financial Sale Correction versus confirmed refund execution race: cancellation guard rejected the stale correction and one evidenced refund committed\n");
  let originalDigest = terminalPaid.value.details.completion.digest;
  assert.match(originalDigest, /^[0-9a-f]{64}$/);
  const staffReview = await terminalAction("readSaleSettlement", {}, staffLogin.jar);
  assert.equal(staffReview.details.completion.digest, null);
  assert.equal(staffReview.details.capabilities.canFinalizeCancellation, false);
  assert.equal((await terminalAction("completeSaleCancellation", { digest: originalDigest, requestKey: randomUUID() }, staffLogin.jar)).code, "FORBIDDEN");
  assert.equal((await terminalAction("completeSaleCancellation", { digest: originalDigest, requestKey: randomUUID() }, new CookieJar())).code, "FORBIDDEN");
  await db.query(`UPDATE "Sale" SET "updatedAt"="updatedAt"+interval '1 second' WHERE id=$1`, [terminalSale.id]);
  assert.equal((await terminalAction("completeSaleCancellation", { digest: originalDigest, requestKey: randomUUID() })).code, "CONFLICT");
  originalDigest = (await terminalAction("readSaleSettlement", {})).details.completion.digest;
  const preservation = async () => (await db.query(`
    SELECT (SELECT jsonb_agg(to_jsonb(x) ORDER BY x.id) FROM "SaleRefund" x WHERE x."settlementId"=$1) AS refunds,
      (SELECT jsonb_agg(to_jsonb(x) ORDER BY x.id) FROM "SaleSettlementRevision" x WHERE x."settlementId"=$1) AS revisions,
      (SELECT jsonb_agg(to_jsonb(x) ORDER BY x.id) FROM "SaleReturnDisposition" x WHERE x."settlementId"=$1) AS dispositions,
      (SELECT jsonb_agg(to_jsonb(x) ORDER BY x.id) FROM "InventoryMovement" x WHERE x."saleId"=$2) AS inventory,
      (SELECT jsonb_agg(to_jsonb(x) ORDER BY x.id) FROM "Payment" x WHERE x."saleId"=$2) AS payments,
      (SELECT jsonb_agg(to_jsonb(x) ORDER BY x.id) FROM "Installment" x WHERE x."saleId"=$2) AS installments`,
    [terminalParent, terminalSale.id])).rows[0];
  const terminalBefore = await preservation();
  const blockedStatusUpdate = db.query(`UPDATE "Sale" SET status='CANCELLED' WHERE id=$1`, [terminalSale.id]);
  await assert.rejects(blockedStatusUpdate, { code: "55000" });
  await db.query("BEGIN");
  try {
    const { rows: [row] } = await db.query("SELECT settlement_guard.complete_sale_cancellation($1,$2,$3,$4,$5,$6) AS result",
      [adminId, terminalSale.id, terminalScope.cancellationId, terminalParent, randomUUID(), originalDigest]);
    assert.equal(row.result.success, true);
  } finally {
    await db.query("ROLLBACK");
  }
  assert.deepEqual(await preservation(), terminalBefore);
  assert.equal((await db.query(`SELECT count(*)::int AS count FROM "AuditLog" WHERE action='SALE_CANCELLATION_COMPLETED' AND "entityId"=$1`, [terminalScope.cancellationId])).rows[0].count, 0);
  assert.equal((await terminalAction("completeSaleCancellation", { digest: "0".repeat(64), requestKey: randomUUID() })).code, "CONFLICT");
  const recoveryClaim = { ...movementScope, expectedRefundVersion: terminalPaid.value.movement.refundVersion,
    attemptId: null, expectedAttemptVersion: null, idempotencyKey: unique("terminal-concurrent-recovery"),
    command: { operation: "CLAIM_REFUND_RECOVERY", evidence: { method: "CASH", amount: "10.00",
      reason: "Synthetic competing recovery", evidenceLocator: "terminal-recovery-evidence" } } };
  const completeRequest = { digest: originalDigest, requestKey: randomUUID() };
  const [completeRace, recoveryRace] = await Promise.all([
    terminalAction("completeSaleCancellation", completeRequest), cashCommand(recoveryClaim),
  ]);
  assert.equal(Number(completeRace.success) + Number(recoveryRace.status === 200), 1);
  assert.ok([200, 409].includes(recoveryRace.status), JSON.stringify({
    completion: completeRace.success ? "completed" : completeRace.code,
    recoveryStatus: recoveryRace.status, recoveryCode: recoveryRace.value?.code,
    diagnostics: safeServerDiagnostics.slice(-5),
  }));
  let successfulRequest = completeRequest;
  if (!completeRace.success) {
    assert.equal(completeRace.code, "BLOCKED");
    const recoveryFailure = await cashCommand({ ...recoveryClaim, attemptId: recoveryRace.value.movement.attemptId,
      expectedAttemptVersion: recoveryRace.value.movement.attemptVersion,
      expectedRefundVersion: recoveryRace.value.movement.refundVersion, idempotencyKey: unique("terminal-recovery-failed"),
      command: { operation: "VERIFY_REFUND_RECOVERY_FAILED", evidence: {
        reason: "Verified synthetic recovery did not occur", evidenceLocator: "terminal-recovery-verified" } } });
    assert.equal(recoveryFailure.status, 200);
    successfulRequest = { digest: recoveryFailure.value.details.completion.digest, requestKey: randomUUID() };
    assert.equal((await terminalAction("completeSaleCancellation", successfulRequest)).success, true);
  }
  const replay = await Promise.all(Array.from({ length: 2 }, () => terminalAction("completeSaleCancellation", successfulRequest)));
  assert.deepEqual(replay, [{ success: true, replayed: true }, { success: true, replayed: true }]);
  assert.equal((await cashCommand({ ...recoveryClaim, idempotencyKey: unique("post-completion-recovery") })).status, 409);
  const newPlan = await callAction(manifest, "src/app/(app)/sales/refund-actions.ts", "createSaleRefundPlan", [{
    ...terminalScope, approvedRevisionId: terminalApproval.revisionId, expectedRevisionVersion: terminalApproval.version,
    amount: "1.00", method: "CASH", purpose: "Rejected terminal plan", recipient: { mode: "ORIGINAL_CUSTOMER" },
    idempotencyKey: unique("post-completion-plan"),
  }], adminLogin.jar);
  assert.equal(newPlan.value.success, false);
  assert.equal((await terminalAction("openSaleSettlementAmendment", {
    currentApprovedRevisionId: terminalApproval.revisionId, expectedApprovedRevisionVersion: terminalApproval.version,
    amendmentReason: "Rejected terminal amendment", idempotencyKey: unique("post-completion-amendment"),
  })).success, false);
  const beforeObservation = await preservation();
  const observation = { requestKey: randomUUID(), observation: { movement: "RECOVERY", amount: "10.00",
    observedAt: new Date().toISOString(), facts: "Later recovery reported for investigation",
    evidenceLocator: "synthetic-private-reference" } };
  assert.equal((await terminalAction("recordCompletedSaleIncident", observation, staffLogin.jar)).code, "FORBIDDEN");
  assert.deepEqual(await terminalAction("recordCompletedSaleIncident", observation), { success: true, replayed: false });
  assert.deepEqual(await terminalAction("recordCompletedSaleIncident", observation), { success: true, replayed: true });
  assert.deepEqual(await preservation(), beforeObservation);
  const terminalRead = await terminalAction("readSaleSettlement", {});
  assert.equal(terminalRead.details.identity.saleStatus, "CANCELLED");
  assert.equal(terminalRead.details.identity.cancellationStatus, "COMPLETED");
  assert.equal(terminalRead.details.identity.settlementStatus, "COMPLETED");
  assert.equal(terminalRead.details.completion.observations[0].amount, "10.00");
  assert.equal(terminalRead.details.executionActions.plans.find(row => row.refundId === payoutPlan.refundId).claimRecovery.allowed, false);
  assert.equal(terminalRead.details.refunds.netRefunded, "100.00");
  assert.ok(!JSON.stringify(terminalRead).includes("synthetic-private-reference"));
  assert.equal((await db.query(`SELECT count(*)::int AS count FROM "AuditLog" WHERE action='SALE_CANCELLATION_COMPLETED' AND "entityId"=$1`, [terminalScope.cancellationId])).rows[0].count, 1);
  await assert.rejects(db.query(`UPDATE "AuditLog" SET reason='rewrite' WHERE id=$1`,
    [terminalRead.details.completion.completed.auditId]), { code: "55000" });
  await assert.rejects(db.query(`UPDATE "Sale" SET status='ACTIVE' WHERE id=$1`, [terminalSale.id]), { code: "55000" });
  console.log("PASS terminal cancellation authorization, accounting, rollback, concurrency, observation and replay");

  startStage("import security, concurrency, and recovery");
  const preview = await callAction(manifest, "src/app/(app)/customers/import/actions.ts", "validateCustomerImport", [importInput("phase4b_session_00000001", [["Import Customer","200000000010","0771000010","Import Address"]])], staffLogin.jar);
  assert.equal(preview.value.success, true);
  assert.ok(preview.value.token);
  const token = preview.value.token;
  const tampered = `${token.slice(0, -1)}${token.endsWith("a") ? "b" : "a"}`;
  assert.equal((await callAction(manifest, "src/app/(app)/customers/import/actions.ts", "commitCustomerImport", [tampered], staffLogin.jar)).value.success, false);
  const expired = resignImportToken(token, (payload) => { payload.expiresAt = Date.now() - 1; });
  assert.equal((await callAction(manifest, "src/app/(app)/customers/import/actions.ts", "commitCustomerImport", [expired], staffLogin.jar)).value.success, false);
  assert.equal((await callAction(manifest, "src/app/(app)/customers/import/actions.ts", "commitCustomerImport", [token], adminLogin.jar)).value.success, false);
  const wrongJob = resignImportToken(token, (payload) => { payload.jobId = "missing-job"; });
  assert.equal((await callAction(manifest, "src/app/(app)/customers/import/actions.ts", "commitCustomerImport", [wrongJob], staffLogin.jar)).value.success, false);
  const confirmations = await Promise.all([
    callAction(manifest, "src/app/(app)/customers/import/actions.ts", "commitCustomerImport", [token], staffLogin.jar),
    callAction(manifest, "src/app/(app)/customers/import/actions.ts", "commitCustomerImport", [token], staffLogin.jar),
  ]);
  assert.equal((await db.query(`SELECT count(*)::int AS count FROM "Customer" WHERE nic='200000000010'`)).rows[0].count, 1);
  assert.ok(confirmations.every(({ value }) => value.imported === 1 || value.inProgress || value.status === "COMPLETED"));
  const repeated = await callAction(manifest, "src/app/(app)/customers/import/actions.ts", "commitCustomerImport", [token], staffLogin.jar);
  assert.equal(repeated.value.imported, 1);

  const partialPreview = await callAction(manifest, "src/app/(app)/customers/import/actions.ts", "validateCustomerImport", [importInput("phase4b_session_00000002", [["Duplicate","200000000010","0771000011","Duplicate Address"],["Valid","200000000011","0771000012","Valid Address"]])], staffLogin.jar);
  const partialResult = await callAction(manifest, "src/app/(app)/customers/import/actions.ts", "commitCustomerImport", [partialPreview.value.token], staffLogin.jar);
  assert.equal(partialResult.value.imported, 1);
  assert.equal(partialResult.value.duplicate, 1);
  assert.equal(partialResult.value.status, "PARTIAL");

  const recoveryPreview = await callAction(manifest, "src/app/(app)/customers/import/actions.ts", "validateCustomerImport", [importInput("phase4b_session_00000003", [["Recovery","200000000012","0771000013","Recovery Address"]])], staffLogin.jar);
  await db.query(`UPDATE "ImportJob" SET status='PROCESSING',"leaseToken"='expired-lease',"leaseExpiresAt"=CURRENT_TIMESTAMP-interval '10 minutes',"startedAt"=CURRENT_TIMESTAMP,"attemptCount"=1 WHERE "sessionKey"='phase4b_session_00000003'`);
  const recovered = await callAction(manifest, "src/app/(app)/customers/import/actions.ts", "commitCustomerImport", [recoveryPreview.value.token], staffLogin.jar);
  assert.equal(recovered.value.imported, 1);

  const stalePreview = await callAction(manifest, "src/app/(app)/customers/import/actions.ts", "validateCustomerImport", [importInput("phase4b_session_00000004", [["Interrupted","200000000013","0771000014","Interrupted Address"]])], staffLogin.jar);
  await db.query(`UPDATE "ImportJob" SET status='PROCESSING',"leaseToken"='stale-lease',"leaseExpiresAt"=CURRENT_TIMESTAMP-interval '31 minutes',"startedAt"=CURRENT_TIMESTAMP-interval '40 minutes',"attemptCount"=1 WHERE "sessionKey"='phase4b_session_00000004'`);
  const interrupted = await callAction(manifest, "src/app/(app)/customers/import/actions.ts", "commitCustomerImport", [stalePreview.value.token], staffLogin.jar);
  assert.equal(interrupted.value.status, "FAILED");

  const readyPreview = await callAction(manifest, "src/app/(app)/customers/import/actions.ts", "validateCustomerImport", [importInput("phase4b_session_00000005", [["Abandoned","200000000014","0771000015","Abandoned Address"]])], staffLogin.jar);
  await db.query(`UPDATE "ImportJob" SET "createdAt"=CURRENT_TIMESTAMP-interval '31 minutes',"updatedAt"=CURRENT_TIMESTAMP-interval '31 minutes' WHERE "sessionKey"='phase4b_session_00000005'`);
  const abandoned = await callAction(manifest, "src/app/(app)/customers/import/actions.ts", "commitCustomerImport", [readyPreview.value.token], staffLogin.jar);
  assert.equal(abandoned.value.status, "FAILED");

  startStage("exports, stale sessions, and role refresh");
  const exportAll = await request("/customers/exports", {}, staffLogin.jar);
  assert.equal(exportAll.status, 200);
  assert.match(exportAll.headers.get("content-type") ?? "", /text\/csv/);
  assert.match(exportAll.headers.get("content-disposition") ?? "", /attachment/);
  const exportSelected = await request("/customers/exports/selected", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ids: [(await db.query(`SELECT id FROM "Customer" ORDER BY "createdAt" LIMIT 1`)).rows[0].id] }) }, staffLogin.jar);
  assert.equal(exportSelected.status, 200);
  assert.match(exportSelected.headers.get("content-type") ?? "", /text\/csv/);
  const template = await request("/customers/import/template", {}, staffLogin.jar);
  assert.equal(template.status, 200);
  assert.match(template.headers.get("content-type") ?? "", /spreadsheetml/);

  await db.query(`UPDATE "User" SET "isActive"=false,"updatedAt"=NOW() WHERE id=$1`, [staffId]);
  const stale = await request("/customers/exports/selected", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ids: ["missing"] }) }, staffLogin.jar);
  assert.equal(stale.status, 401);
  await db.query(`UPDATE "User" SET role='ADMIN',"isActive"=true,"updatedAt"=NOW() WHERE id=$1`, [staffId]);
  const roleRefresh = await callAction(manifest, "src/app/(app)/customers/management-actions.ts", "deleteCustomers", [{ customerIds: ["missing"] }], staffLogin.jar);
  assert.notEqual(roleRefresh.value.error, "Administrator authorization failed.");

  const audit = JSON.stringify((await db.query(`SELECT action,reason,"beforeData","afterData" FROM "AuditLog"`)).rows);
  assert.doesNotMatch(audit, new RegExp(password.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  console.log("PASS authenticated Customers application integration tests");
  assert.equal(pgOverlapWarnings, 0, "Next.js emitted pg warnings for overlapping queries on one client.");
  console.log("PASS Next.js server emitted zero pg query overlap warnings");
  finishStages();
}

try {
  await main();
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  clearStageTimer();
  await shutdownResources();
}
