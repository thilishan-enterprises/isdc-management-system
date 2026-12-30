import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { cp, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { Client } from "pg";
import { createRequire } from "node:module";
import { encodeReply } from "next/dist/compiled/react-server-dom-webpack/cjs/react-server-dom-webpack-client.node.production.js";
import { validateDisposableDatabaseTarget } from "./database-target-safety.mjs";
import "tsx/cjs";

process.env.TZ = "UTC";
const url = process.env.DATABASE_URL;
const database = process.env.ISDC_EXPECTED_TEST_DATABASE;
if (!url || !database || process.env.TEST_DATABASE_URL) throw new Error("Dedicated isolated DATABASE_URL identity is required; no fallback is allowed.");
const parsed = new URL(url);
const expectedPrefix = process.env.SALE_FINAL_ACCEPTANCE_MODE === "true" ? "salesfinal" : process.env.ISDC_BATCH_C === "true" || process.env.ISDC_SALE_UI_RECOVERY === "true" ? "salecycle" : "saleregistration";
if (parsed.hostname !== "127.0.0.1" || parsed.username !== "shell_e2e" || parsed.pathname !== `/${database}` || !new RegExp(`^${expectedPrefix}_[a-f0-9]{12}$`).test(database)) {
  throw new Error("Sale registration test target is not the exact generated disposable database.");
}
validateDisposableDatabaseTarget(url, { expectedDatabase: database, expectedPort: Number(parsed.port) });
const db = new Client({ connectionString: url, connectionTimeoutMillis: 5000, query_timeout: 20_000 });
const runId = database.slice(`${expectedPrefix}_`.length);
const require = createRequire(import.meta.url);
const { saleRegistrationPayloadDigest, saleRegistrationPayloadVersion } = require("../src/lib/sale-registration-idempotency.ts");
const { createInstallmentPlan } = require("../src/app/(app)/sales/_lib/calculations.ts");
const originPort = 39200 + Number.parseInt(runId.slice(0, 4), 16) % 1800;
const origin = `http://127.0.0.1:${originPort}`;
const authSecret = process.env.AUTH_SECRET;
const password = process.env.RETURNS_E2E_PASSWORD;
const adminName = process.env.RETURNS_E2E_ADMIN;
const staffName = process.env.RETURNS_E2E_STAFF;
if (!authSecret || !password || !adminName || !staffName) throw new Error("Isolated authenticated fixture credentials are missing.");
let server;
let manifest;
let caseCount = 0;
let billSequence = 6100;

const testCase = async (label, fn) => {
  await fn();
  caseCount++;
  console.log(`PASS CASE ${label}`);
};
const dayString = (offset = -7) => {
  const now = new Date(new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Colombo", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date()));
  now.setUTCDate(now.getUTCDate() + offset);
  return now.toISOString().slice(0, 10);
};
const dateAdd = (date, days) => { const next = new Date(`${date}T00:00:00.000Z`); next.setUTCDate(next.getUTCDate() + days); return next.toISOString().slice(0, 10); };
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const appEnv = enabled => ({ ...process.env, TZ: "UTC", SALE_VEHICLE_WRITES_ENABLED: enabled ? "true" : "false", HOSTNAME: "127.0.0.1" });

class CookieJar {
  values = new Map();
  absorb(response) { for (const line of response.headers.getSetCookie()) { const pair = line.split(";", 1)[0]; const at = pair.indexOf("="); if (at > 0) this.values.set(pair.slice(0, at), pair.slice(at + 1)); } }
  header() { return [...this.values].map(([key, value]) => `${key}=${value}`).join("; "); }
}
async function request(path, options = {}, jar) {
  const headers = new Headers(options.headers);
  if (jar?.header()) headers.set("cookie", jar.header());
  const response = await fetch(`${origin}${path}`, { ...options, headers, redirect: "manual", signal: options.signal ?? AbortSignal.timeout(20_000) });
  jar?.absorb(response);
  return response;
}
async function signIn(username, role) {
  const jar = new CookieJar();
  const csrfResponse = await request("/api/auth/csrf", {}, jar);
  assert.equal(csrfResponse.status, 200);
  const { csrfToken } = await csrfResponse.json();
  const response = await request("/api/auth/callback/credentials", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ csrfToken, username, password, role, callbackUrl: `${origin}/dashboard` }) }, jar);
  assert.ok([302, 303].includes(response.status), `Authentication failed (${role}): ${response.status}`);
  const sessionResponse = await request("/api/auth/session", {}, jar);
  const session = await sessionResponse.json();
  assert.equal(session.user.role, role);
  return { jar, userId: session.user.id };
}
function actionId(file, name) {
  const entry = Object.entries(manifest).find(([, value]) => value.filename === file && value.exportedName === name);
  if (!entry) throw new Error(`Server action not found: ${name}`);
  const route = Object.keys(entry[1].workers)[0].replace(/^app\//, "").replace(/\/page$/, "").replace(/(^|\/)\([^/]+\)/g, "").replace(/^\/+/, "");
  return { id: entry[0], path: `/${route}` };
}
async function callAction(file, name, args, jar) {
  const action = actionId(file, name);
  const body = await encodeReply(args);
  const headers = new Headers({ Accept: "text/x-component", "Next-Action": action.id });
  if (typeof body === "string") headers.set("content-type", "text/plain;charset=UTF-8");
  const response = await request(action.path, { method: "POST", headers, body }, jar);
  const text = await response.text();
  const chunks = new Map();
  for (const line of text.split("\n")) { const match = /^([0-9a-f]+):(.*)$/.exec(line); if (match) { try { chunks.set(match[1], JSON.parse(match[2])); } catch {} } }
  const root = chunks.get("0");
  const ref = typeof root?.a === "string" ? /^\$@?([0-9a-f]+)$/.exec(root.a) : null;
  return { response, value: ref ? chunks.get(ref[1]) : root, text };
}
async function startServer(enabled) {
  server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "dev", "-H", "127.0.0.1", "-p", String(originPort)], {
    cwd: process.cwd(), env: appEnv(enabled), windowsHide: true, stdio: ["ignore", "ignore", "pipe"],
  });
  let stderr = "";
  server.stderr.setEncoding("utf8").on("data", chunk => { stderr = (stderr + chunk).slice(-8000); });
  for (let attempt = 0; attempt < 240; attempt++) {
    if (server.exitCode !== null) throw new Error(`Isolated Next.js server exited: ${stderr}`);
    try { const response = await fetch(`${origin}/login`, { signal: AbortSignal.timeout(1500) }); if (response.ok) break; } catch {}
    if (attempt === 239) throw new Error(`Isolated Next.js server did not start: ${stderr}`);
    await wait(250);
  }
  let manifestError;
  for (let attempt = 0; attempt < 240; attempt++) {
    try {
      await fetch(`${origin}/sales/new`, { signal: AbortSignal.timeout(2500) });
      const manifestPaths = process.env.ISDC_BATCH_C === "true"
        ? [".next/dev/server/server-reference-manifest.json"]
        : [".next/dev/server/server-reference-manifest.json", ".next/server/server-reference-manifest.json"];
      for (const manifestPath of manifestPaths) {
        try { manifest = JSON.parse(await readFile(manifestPath, "utf8")).node; } catch {}
        if (manifest && Object.keys(manifest).length) {
          if (process.env.ISDC_BATCH_C === "true" || process.env.ISDC_SALE_UI_REPORTING === "true") await compileLifecycleActionRoute();
          return;
        }
      }
    } catch (error) { manifestError = error; }
    await wait(250);
  }
  throw new Error(`Next.js did not compile the sale action manifest: ${manifestError?.message ?? "manifest remained empty"}`);
}
async function installLifecycleActionProbe() {
  const probe = path.join(process.cwd(), "src", "app", "batch-c-lifecycle-probe");
  await mkdir(probe, { recursive: true });
  await writeFile(path.join(probe, "page.tsx"), `"use client";\nimport { mutateSaleVehicle, reviewSaleFinancialCorrection, applySaleFinancialCorrection, requestSaleCancellation, approveSaleCancellation, beginSaleCancellationSettlement, createDraftSaleReturnPlan, approveCustomerRetainedGoods } from "@/app/(app)/sales/management-actions";\nimport { readSaleSettlement, initializeSaleSettlement, proposeSaleSettlement, approveSaleSettlement, completeSaleCancellation } from "@/app/(app)/sales/settlement-actions";\nexport default function BatchCLifecycleActionProbe() { return <button type="button" onClick={() => { void mutateSaleVehicle({}); void reviewSaleFinancialCorrection({}); void applySaleFinancialCorrection({}, {}, {}); void requestSaleCancellation({}); void approveSaleCancellation({}); void beginSaleCancellationSettlement({}); void createDraftSaleReturnPlan({}); void approveCustomerRetainedGoods({}); void readSaleSettlement({}); void initializeSaleSettlement({}); void proposeSaleSettlement({}); void approveSaleSettlement({}); void completeSaleCancellation({}); }}>Lifecycle action probe</button>; }\n`, { flag: "wx" });
}
async function compileLifecycleActionRoute(jar) {
  const response = await request("/batch-c-lifecycle-probe", {}, jar);
  const body = await response.text();
  assert.equal(response.status, 200, `Temporary lifecycle action probe route did not compile: ${response.status}`);
  assert.match(body, /Lifecycle action probe/);
  const devManifestPath = ".next/dev/server/server-reference-manifest.json";
  const required = [
    ["src/app/(app)/sales/management-actions.ts", "mutateSaleVehicle"],
    ["src/app/(app)/sales/management-actions.ts", "reviewSaleFinancialCorrection"],
    ["src/app/(app)/sales/management-actions.ts", "applySaleFinancialCorrection"],
    ["src/app/(app)/sales/management-actions.ts", "requestSaleCancellation"],
    ["src/app/(app)/sales/management-actions.ts", "approveSaleCancellation"],
    ["src/app/(app)/sales/management-actions.ts", "beginSaleCancellationSettlement"],
    ["src/app/(app)/sales/management-actions.ts", "createDraftSaleReturnPlan"],
    ["src/app/(app)/sales/management-actions.ts", "approveCustomerRetainedGoods"],
    ...["readSaleSettlement", "initializeSaleSettlement", "proposeSaleSettlement", "approveSaleSettlement", "completeSaleCancellation"]
      .map(name => ["src/app/(app)/sales/settlement-actions.ts", name]),
  ];
  for (let attempt = 0; attempt < 80; attempt++) {
    try {
      manifest = JSON.parse(await readFile(devManifestPath, "utf8")).node;
      if (required.every(([file, name]) => Object.entries(manifest).some(([, value]) => value.filename === file && value.exportedName === name))) return;
    } catch {}
    await wait(100);
  }
  const missing = required.filter(([file, name]) => !Object.entries(manifest ?? {}).some(([, value]) => value.filename === file && value.exportedName === name));
  throw new Error(`Batch C action manifest incomplete after compiling its temporary authenticated route. Missing: ${missing.map(([, name]) => name).join(", ") || "none"}`);
}
async function stopServer() {
  if (!server || server.exitCode !== null) { server = undefined; return; }
  await new Promise(resolve => {
    const killer = spawn("taskkill.exe", ["/pid", String(server.pid), "/t", "/f"], { windowsHide: true, stdio: "ignore" });
    killer.once("close", resolve); killer.once("error", resolve);
    setTimeout(resolve, 5000).unref();
  });
  server = undefined;
}

async function createForm(jar, options = {}) {
  const sequence = ++billSequence;
  const billNumber = options.billNumber ?? String(sequence);
  const serial = sequence.toString().slice(-7).padStart(7, "0");
  const entered = { billNumber, fullName: `Synthetic Registration ${serial}`, address: `Synthetic test address ${serial}`,
    nic: String(400000000000 + sequence), mobile: `071${serial}`, additionalMobile: "", area: "Integration Test Area",
    guarantorDetails: options.checkedGuarantorDetails ?? "Synthetic guarantor" };
  const verified = await callAction("src/app/(app)/sales/actions.ts", "confirmSaleCustomerRecord", [{ entered, selectedCustomerId: null, details: null, updateCustomerProfile: false }], jar);
  assert.equal(verified.response.status, 200);
  assert.equal(verified.value?.success, true, JSON.stringify(verified.value));
  const saleDate = options.saleDate ?? dayString(-6);
  const form = new FormData();
  for (const [key, value] of Object.entries({ billNumber, fullName: entered.fullName, address: entered.address, nic: entered.nic, mobile: entered.mobile,
    additionalMobile: "", area: entered.area, guarantorDetails: options.guarantorDetails ?? entered.guarantorDetails, salesEmployeeId: options.employeeId ?? employeeA,
    notes: "synthetic registration integration", items: JSON.stringify(options.items ?? [{ productId, productBrandId: null, quantity: 1, unitPrice: "1000.00" }]),
    advancePayment: "0.00", monthlyInstallmentAmount: "250.00", saleDate, firstInstallmentDate: dateAdd(saleDate, 30), verificationToken: verified.value.token,
    selectedCustomerId: "", updateCustomerProfile: "0", registrationRequestKey: options.requestKey ?? randomUUID() })) form.set(key, value);
  if (options.vehicle) form.set("vehicleId", options.vehicle);
  if (options.decision !== undefined) form.set("driverDecision", options.decision);
  if (["assign", "suggested"].includes(options.decision)) form.set("reviewedDriverRate", "2050.00");
  return { form, billNumber, saleDate, requestKey: form.get("registrationRequestKey"), entered };
}
async function submit(jar, fixture) { return callAction("src/app/(app)/sales/actions.ts", "createSaleRegistration", [{}, fixture.form], jar); }
async function saleFor(bill) { return (await db.query(`SELECT id FROM "Sale" WHERE "billNumber"=$1`, [bill])).rows[0] ?? null; }
async function snapshot(bill, employeeId, day) {
  const sale = await db.query(`SELECT s.id,(SELECT count(*)::int FROM "SaleItem" WHERE "saleId"=s.id) items,
    (SELECT count(*)::int FROM "InventoryMovement" WHERE "saleId"=s.id) movements,
    (SELECT count(*)::int FROM "Installment" WHERE "saleId"=s.id) installments,
    (SELECT count(*)::int FROM "EmployeeCommissionSource" ec JOIN "SaleItem" si ON si.id=ec."saleItemId" WHERE si."saleId"=s.id) "productCommissions",
    (SELECT count(*)::int FROM "SaleVehicle" WHERE "saleId"=s.id) associations,
    (SELECT count(*)::int FROM "SaleVehicleEvent" e JOIN "SaleVehicle" a ON a.id=e."saleVehicleId" WHERE a."saleId"=s.id) "vehicleEvents",
    (SELECT count(*)::int FROM "SaleRegistrationSubmission" WHERE "saleId"=s.id) receipts,
    (SELECT count(*)::int FROM "AuditLog" WHERE "entityId"=s.id OR "entityId" IN (SELECT e.id FROM "SaleVehicleEvent" e JOIN "SaleVehicle" a ON a.id=e."saleVehicleId" WHERE a."saleId"=s.id)) audits
    FROM "Sale" s WHERE s."billNumber"=$1`, [bill]);
  const driver = await db.query(`SELECT assigned,amount::text,source FROM "EmployeeDriverDay" WHERE "employeeId"=$1 AND day=$2::date`, [employeeId, day]);
  const assignment = await db.query(`SELECT count(*)::int n FROM "EmployeeAssignment" WHERE "employeeId"=$1 AND day=$2::date AND "taskTypeId"='employee-task-driver' AND "cancelledAt" IS NULL`, [employeeId, day]);
  const vehicle = await db.query(`SELECT (SELECT count(*)::int FROM "VehicleDriverDay" WHERE "employeeId"=$1 AND day=$2::date) days,
    (SELECT count(*)::int FROM "VehicleDriverSource" x JOIN "VehicleDriverDay" d ON d.id=x."vehicleDayId" WHERE d."employeeId"=$1 AND d.day=$2::date AND x."sourceType"='SALES') sources`, [employeeId, day]);
  const driverAudit = await db.query(`SELECT count(*)::int n FROM "AuditLog" WHERE "entityType"='EmployeeDriverDay' AND "entityId"=$1`, [`${employeeId}:${day}`]);
  const totals = await db.query(`SELECT (SELECT count(*)::int FROM "Sale") sales,(SELECT count(*)::int FROM "Customer") customers,
    (SELECT count(*)::int FROM "SaleItem") items,(SELECT count(*)::int FROM "InventoryMovement") movements,
    (SELECT count(*)::int FROM "Installment") installments,(SELECT count(*)::int FROM "EmployeeCommissionSource") commissions,
    (SELECT count(*)::int FROM "EmployeeDriverDay") driverDays,(SELECT count(*)::int FROM "EmployeeAssignment") assignments,
    (SELECT count(*)::int FROM "VehicleDriverDay") vehicleDays,(SELECT count(*)::int FROM "VehicleDriverSource") vehicleSources,
    (SELECT count(*)::int FROM "SaleVehicle") associations,(SELECT count(*)::int FROM "SaleVehicleEvent") events,
    (SELECT count(*)::int FROM "SaleRegistrationSubmission") receipts,(SELECT count(*)::int FROM "AuditLog") audits,
    (SELECT "stockQuantity" FROM "Product" WHERE id=$1) "productStock",
    (SELECT "knownInventoryCost"::text FROM "Product" WHERE id=$1) "knownInventoryCost",
    (SELECT "inventoryCostKnown" FROM "Product" WHERE id=$1) "inventoryCostKnown"`, [productId]);
  return { sale: sale.rows[0] ?? null, driver: driver.rows[0] ?? null, assignments: assignment.rows[0].n, vehicleDays: vehicle.rows[0].days,
    vehicleSources: vehicle.rows[0].sources, driverAudit: driverAudit.rows[0].n, totals: totals.rows[0] };
}
const actionSuccess = result => Boolean(result.response.headers.get("x-action-redirect"));

async function runLifecycleBatch({ adminLogin, staffLogin, adminId, baseDate }) {
  const management = "src/app/(app)/sales/management-actions.ts";
  const register = async options => {
    const fixture = await createForm(staffLogin.jar, options);
    const result = await submit(staffLogin.jar, fixture);
    assert.ok(actionSuccess(result), JSON.stringify(result.value));
    const sale = await saleFor(fixture.billNumber);
    assert.ok(sale);
    await request(`/sales/${sale.id}`, {}, adminLogin.jar);
    for (const candidate of [".next/dev/server/server-reference-manifest.json", ".next/server/server-reference-manifest.json"]) {
      try { manifest = JSON.parse(await readFile(candidate, "utf8")).node; if (Object.keys(manifest).length) break; } catch {}
    }
    return { ...fixture, saleId: sale.id };
  };
  const operation = async (jar, input) => callAction(management, "mutateSaleVehicle", [input], jar);
  const association = async saleId => (await db.query(`SELECT id,active,version,"vehicleId" FROM "SaleVehicle" WHERE "saleId"=$1`, [saleId])).rows[0];
  const events = async saleId => (await db.query(`SELECT e.sequence,e."eventType",e."newDriverLinkageState",e."previousDriverSourceEventId",e."currentDriverSourceEventId",e."deactivatedDriverSourceEventId",e."operationKey",e."operationDigest"
    ,e."driverSourceId",e."vehicleDriverDayId"
    FROM "SaleVehicleEvent" e JOIN "SaleVehicle" a ON a.id=e."saleVehicleId" WHERE a."saleId"=$1 ORDER BY e.sequence`, [saleId])).rows;
  const command = (saleId, row, values = {}) => ({ saleId, expectedVersion: row.version,
    operation: values.operation ?? "CHANGE", requestedVehicleId: Object.hasOwn(values, "requestedVehicleId") ? values.requestedVehicleId : vehicleB,
    operationKey: values.operationKey ?? randomUUID(), reason: values.reason ?? "Batch C lifecycle test reason" });

  const descriptive = await register({ saleDate: dateAdd(baseDate, 24), vehicle: vehicleA });
  await testCase("ADMIN descriptive association change, removal, reactivation, reasons and stale version", async () => {
    const initial = await association(descriptive.saleId); assert.equal(initial.version, 1);
    const change = command(descriptive.saleId, initial, { requestedVehicleId: vehicleB });
    const changed = await operation(adminLogin.jar, change); assert.equal(changed.value.success, true, JSON.stringify(changed.value));
    const current = await association(descriptive.saleId); assert.equal(current.version, 2); assert.equal(current.vehicleId, vehicleB); assert.equal(current.active, true);
    const remove = command(descriptive.saleId, current, { operation: "REMOVE", requestedVehicleId: null });
    assert.equal((await operation(adminLogin.jar, { ...remove, reason: " " })).value.success, false);
    const removed = await operation(adminLogin.jar, remove); assert.equal(removed.value.success, true, JSON.stringify(removed.value));
    const removedState = await association(descriptive.saleId); assert.equal(removedState.active, false); assert.equal(removedState.version, 3);
    const reactivate = command(descriptive.saleId, removedState, { operation: "REACTIVATE", requestedVehicleId: vehicleA });
    const active = await operation(adminLogin.jar, reactivate); assert.equal(active.value.success, true, JSON.stringify(active.value));
    const final = await association(descriptive.saleId); assert.equal(final.active, true); assert.equal(final.version, 4); assert.equal(final.vehicleId, vehicleA);
    assert.equal((await operation(adminLogin.jar, command(descriptive.saleId, current, { requestedVehicleId: vehicleA }))).value.success, false);
    assert.deepEqual((await events(descriptive.saleId)).map(row => [row.sequence, row.eventType, row.newDriverLinkageState]),
      [[1,"ASSOCIATED","NONE"],[2,"CHANGED","NONE"],[3,"REMOVED","NONE"],[4,"REACTIVATED","NONE"]]);
    const persisted = await db.query(`SELECT count(*)::int n FROM "VehicleDriverSource" x JOIN "VehicleDriverDay" d ON d.id=x."vehicleDayId" WHERE d."employeeId"=$1 AND d.day=$2::date AND x."sourceType"='SALES'`, [employeeA, descriptive.saleDate]);
    assert.equal(persisted.rows[0].n, 0);
  });

  await testCase("exact and conflicting lifecycle replay, and STAFF rejection", async () => {
    const row = await association(descriptive.saleId);
    const exact = command(descriptive.saleId, row, { operation: "CHANGE", requestedVehicleId: vehicleB, operationKey: randomUUID() });
    const first = await operation(adminLogin.jar, exact); assert.equal(first.value.success, true);
    const count = (await events(descriptive.saleId)).length;
    const replay = await operation(adminLogin.jar, exact); assert.equal(replay.value.success, true); assert.equal(replay.value.value.replayed, true);
    assert.equal((await events(descriptive.saleId)).length, count);
    const conflicting = await operation(adminLogin.jar, { ...exact, requestedVehicleId: vehicleA }); assert.equal(conflicting.value.success, false);
    const staffAttempt = await operation(staffLogin.jar, command(descriptive.saleId, await association(descriptive.saleId), { operation: "REMOVE", requestedVehicleId: null }));
    assert.equal(staffAttempt.value.success, false); assert.match(staffAttempt.value.error, /administrator/i);
  });

  const gateRequest = command(descriptive.saleId, await association(descriptive.saleId), { operation: "REMOVE", requestedVehicleId: null });
  const gateRecorded = await operation(adminLogin.jar, gateRequest);
  assert.equal(gateRecorded.value.success, true, JSON.stringify(gateRecorded.value));
  await stopServer(); await startServer(false);
  const gatedAdmin = await signIn(adminName, "ADMIN");
  await testCase("gate-disabled new lifecycle operations reject while exact replay remains permitted", async () => {
    const exact = await operation(gatedAdmin.jar, gateRequest); assert.equal(exact.value.success, true); assert.equal(exact.value.value.replayed, true);
    const fresh = await operation(gatedAdmin.jar, { ...gateRequest, operationKey: randomUUID() }); assert.equal(fresh.value.success, false);
    assert.match(fresh.value.error, /disabled/i);
    assert.equal((await association(descriptive.saleId)).version, gateRequest.expectedVersion + 1);
  });
  await stopServer(); await startServer(true);
  const refreshedAdmin = await signIn(adminName, "ADMIN");
  const refreshedStaff = await signIn(staffName, "STAFF");

  const linked = await register({ saleDate: dateAdd(baseDate, 25), decision: "assign", vehicle: vehicleA });
  await testCase("linked association change/removal/reactivation creates fresh source episodes with exact provenance", async () => {
    const initialEvents = await events(linked.saleId); const source1Id = initialEvents[0].currentDriverSourceEventId;
    const source1 = (await db.query(`SELECT id,"vehicleDayId","isActive" FROM "VehicleDriverSource" WHERE "sourceType"='SALES' AND "sourceId"=$1`, [`SALE_VEHICLE_EVENT:${source1Id}`])).rows[0];
    assert.ok(source1?.isActive);
    let row = await association(linked.saleId);
    const change = await operation(refreshedAdmin.jar, command(linked.saleId, row, { requestedVehicleId: vehicleB })); assert.equal(change.value.success, true, JSON.stringify(change.value));
    row = await association(linked.saleId); const changedEvents = await events(linked.saleId);
    const source2Id = changedEvents.at(-1).currentDriverSourceEventId; assert.notEqual(source2Id, source1Id);
    assert.equal((await db.query(`SELECT "isActive" FROM "VehicleDriverSource" WHERE id=$1`, [source1.id])).rows[0].isActive, false);
    assert.equal((await db.query(`SELECT "deactivatedDriverSourceEventId" FROM "SaleVehicleEvent" WHERE id=$1`, [change.value.value.eventId])).rows[0].deactivatedDriverSourceEventId, source1Id);
    const remove = await operation(refreshedAdmin.jar, command(linked.saleId, row, { operation: "REMOVE", requestedVehicleId: null })); assert.equal(remove.value.success, true);
    const removed = await events(linked.saleId); assert.equal(removed.at(-1).newDriverLinkageState, "REMOVED");
    row = await association(linked.saleId);
    const reactivate = await operation(refreshedAdmin.jar, command(linked.saleId, row, { operation: "REACTIVATE", requestedVehicleId: vehicleB })); assert.equal(reactivate.value.success, true, JSON.stringify(reactivate.value));
    const history = await events(linked.saleId); const source3Id = history.at(-1).currentDriverSourceEventId;
    assert.notEqual(source3Id, source2Id); assert.equal(history.at(-1).driverSourceId, `SALE_VEHICLE_EVENT:${source3Id}`);
    const allSources = await db.query(`SELECT "sourceId","isActive" FROM "VehicleDriverSource" WHERE "sourceType"='SALES' AND "sourceId"=ANY($1::text[]) ORDER BY "sourceId"`,
      [[`SALE_VEHICLE_EVENT:${source1Id}`,`SALE_VEHICLE_EVENT:${source2Id}`,`SALE_VEHICLE_EVENT:${source3Id}`]]);
    assert.equal(allSources.rows.length, 3); assert.equal(allSources.rows.filter(item => item.isActive).length, 1);
    const day = await db.query(`SELECT assigned,amount::text FROM "EmployeeDriverDay" WHERE "employeeId"=$1 AND day=$2::date`, [employeeA, linked.saleDate]);
    assert.deepEqual(day.rows[0], { assigned: true, amount: "2050.00" });
  });

  const external = await register({ saleDate: dateAdd(baseDate, 26), decision: "assign", vehicle: vehicleA });
  await testCase("externally inactive source is not falsely attributed; new source episode is created", async () => {
    const first = (await events(external.saleId))[0]; const sourceId = `SALE_VEHICLE_EVENT:${first.currentDriverSourceEventId}`;
    const source = (await db.query(`UPDATE "VehicleDriverSource" SET "isActive"=FALSE,"removedAt"=now(),"removedById"=$2,"removalReason"='Synthetic external deactivation' WHERE "sourceType"='SALES' AND "sourceId"=$1 RETURNING id,"vehicleDayId"`, [sourceId, adminId])).rows[0];
    const current = await association(external.saleId);
    const result = await operation(refreshedAdmin.jar, command(external.saleId, current, { requestedVehicleId: vehicleB })); assert.equal(result.value.success, true, JSON.stringify(result.value));
    const history = await events(external.saleId);
    assert.equal(history.at(-1).previousDriverSourceEventId, first.currentDriverSourceEventId);
    assert.equal(history.at(-1).deactivatedDriverSourceEventId, null);
    assert.equal((await db.query(`SELECT "isActive" FROM "VehicleDriverSource" WHERE id=$1`, [source.id])).rows[0].isActive, false);
    assert.equal((await db.query(`SELECT "isActive" FROM "VehicleDriverDay" WHERE id=$1`, [source.vehicleDayId])).rows[0].isActive, true);
  });

  await testCase("shared-parent cleanup preserves an unrelated active source and parent", async () => {
    const shareDate = dateAdd(baseDate, 27);
    const firstSale = await register({ saleDate: shareDate, decision: "assign", vehicle: vehicleA });
    const secondSale = await register({ saleDate: shareDate, decision: "assign", vehicle: vehicleA });
    const firstSourceEvent = (await events(firstSale.saleId))[0];
    const parentId = (await db.query(`SELECT "vehicleDriverDayId" FROM "SaleVehicleEvent" WHERE id=$1`, [firstSourceEvent.currentDriverSourceEventId])).rows[0].vehicleDriverDayId;
    await db.query(`INSERT INTO "VehicleDriverSource"(id,"vehicleDayId","sourceType","sourceId","actorId","isActive","createdAt") VALUES($1,$2,'COLLECTION',$3,$4,true,NOW())`,
      [randomUUID(), parentId, `synthetic-collection-${runId}`, adminId]);
    for (const sale of [firstSale, secondSale]) {
      const row = await association(sale.saleId);
      const removed = await operation(refreshedAdmin.jar, command(sale.saleId, row, { operation: "REMOVE", requestedVehicleId: null }));
      assert.equal(removed.value.success, true, JSON.stringify(removed.value));
    }
    const parent = (await db.query(`SELECT "isActive" FROM "VehicleDriverDay" WHERE id=$1`, [parentId])).rows[0]; assert.equal(parent.isActive, true);
    assert.equal((await db.query(`SELECT count(*)::int n FROM "VehicleDriverSource" WHERE "vehicleDayId"=$1 AND "sourceType"='COLLECTION' AND "isActive"`, [parentId])).rows[0].n, 1);
    assert.equal((await db.query(`SELECT count(*)::int n FROM "VehicleDriverSource" WHERE "vehicleDayId"=$1 AND "sourceType"='SALES' AND "isActive"`, [parentId])).rows[0].n, 0);
  });

  const correctionSale = await register({ saleDate: dateAdd(baseDate, 28), decision: "assign", vehicle: vehicleA });
  await testCase("salesperson financial correction retains historical driver employee/date linkage", async () => {
    const before = (await events(correctionSale.saleId))[0];
    const draft = { saleId: correctionSale.saleId, requestKey: randomUUID(), reason: "Correct salesperson attribution with commission reconciliation",
      expectedUpdatedAt: (await db.query(`SELECT "updatedAt" FROM "Sale" WHERE id=$1`, [correctionSale.saleId])).rows[0].updatedAt.toISOString(),
      salesEmployeeId: employeeB, inventoryRecordingErrorConfirmed: false,
      lines: [{ saleItemId: (await db.query(`SELECT id FROM "SaleItem" WHERE "saleId"=$1`, [correctionSale.saleId])).rows[0].id,
        productId, productBrandId: null, quantity: 1, unitPrice: "1000.00" }], monthlyAmount: "250.00", firstDueDate: dateAdd(correctionSale.saleDate, 30) };
    const review = await callAction(management, "reviewSaleFinancialCorrection", [draft], refreshedAdmin.jar); assert.equal(review.value.success, true, JSON.stringify(review.value));
    const applied = await callAction(management, "applySaleFinancialCorrection", [draft, review.value.value.stateDigest, review.value.value.payloadDigest], refreshedAdmin.jar);
    assert.equal(applied.value.success, true, JSON.stringify(applied.value));
    const after = await events(correctionSale.saleId); assert.equal(after.at(-1).eventType, "CORRECTED");
    assert.equal(after.at(-1).newDriverLinkageState, "LINKED"); assert.equal(after.at(-1).currentDriverSourceEventId, before.currentDriverSourceEventId);
    const source = await db.query(`SELECT d."employeeId",d.day FROM "SaleVehicleEvent" e JOIN "VehicleDriverSource" s ON s."sourceType"=e."driverSourceType" AND s."sourceId"=e."driverSourceId" AND s."vehicleDayId"=e."vehicleDriverDayId" JOIN "VehicleDriverDay" d ON d.id=s."vehicleDayId" WHERE e.id=$1`, [before.currentDriverSourceEventId]);
    assert.equal(source.rows[0].employeeId, employeeA); assert.equal(source.rows[0].day.toISOString().slice(0,10), correctionSale.saleDate);
  });
  await runCancellationBatch({ adminLogin: refreshedAdmin, staffLogin: refreshedStaff, adminId, baseDate, register, association, events, operation, command });
  console.log(`BATCH C LIFECYCLE RESULT: ${caseCount} authenticated lifecycle/cancellation cases passed`);
}

async function runCancellationBatch({ adminLogin, staffLogin, adminId, baseDate, register, association, events, operation, command }) {
  const management = "src/app/(app)/sales/management-actions.ts";
  const settlement = "src/app/(app)/sales/settlement-actions.ts";
  const adminAction = (name, args, jar = adminLogin.jar) => callAction(management, name, args, jar);
  const settlementAction = (name, args, jar = adminLogin.jar) => callAction(settlement, name, args, jar);
  const prepared = async ({ linked = false, vehicle = vehicleA, offset = 31 } = {}) => {
    const fixture = await register({ saleDate: dateAdd(baseDate, offset), ...(linked ? { decision: "assign" } : {}), ...(vehicle ? { vehicle } : {}) });
    const sale = (await db.query(`SELECT id,"updatedAt",status FROM "Sale" WHERE id=$1`, [fixture.saleId])).rows[0];
    const requestResult = await adminAction("requestSaleCancellation", [{ saleId: sale.id, reason: "Synthetic Batch C cancellation test", originalUpdatedAt: sale.updatedAt.toISOString() }]);
    assert.equal(requestResult.value.success, true, JSON.stringify(requestResult.value));
    const cancellationId = requestResult.value.cancellationId;
    let cancel = (await db.query(`SELECT id,status,"updatedAt" FROM "SaleCancellation" WHERE id=$1`, [cancellationId])).rows[0];
    for (const action of ["approveSaleCancellation", "beginSaleCancellationSettlement"]) {
      const result = await adminAction(action, [{ saleId: sale.id, cancellationId, originalUpdatedAt: cancel.updatedAt.toISOString() }]);
      assert.equal(result.value.success, true, `${action}: ${JSON.stringify(result.value)}`);
      cancel = (await db.query(`SELECT id,status,"updatedAt" FROM "SaleCancellation" WHERE id=$1`, [cancellationId])).rows[0];
    }
    const parentId = (await db.query(`SELECT id FROM "SaleCancellationSettlement" WHERE "cancellationId"=$1`, [cancellationId])).rows[0].id;
    const init = await settlementAction("initializeSaleSettlement", [{ saleId: sale.id, cancellationId, settlementId: parentId, expectedVersion: null, idempotencyKey: randomUUID() }]);
    assert.equal(init.value.success, true, JSON.stringify(init.value));
    const proposal = await settlementAction("proposeSaleSettlement", [{ saleId: sale.id, cancellationId, settlementId: parentId, revisionId: init.value.revisionId, expectedVersion: init.value.version, proposedRetainedAmount: "0.00", idempotencyKey: randomUUID() }]);
    assert.equal(proposal.value.success, true, JSON.stringify(proposal.value));
    const approval = await settlementAction("approveSaleSettlement", [{ saleId: sale.id, cancellationId, settlementId: parentId, revisionId: init.value.revisionId, expectedVersion: proposal.value.version, idempotencyKey: randomUUID() }]);
    assert.equal(approval.value.success, true, JSON.stringify(approval.value));
    const itemId = (await db.query(`SELECT id FROM "SaleItem" WHERE "saleId"=$1 ORDER BY id LIMIT 1`, [sale.id])).rows[0].id;
    const version = (await db.query(`SELECT "updatedAt" FROM "SaleCancellation" WHERE id=$1`, [cancellationId])).rows[0].updatedAt.toISOString();
    const draft = await adminAction("createDraftSaleReturnPlan", [{ saleId: sale.id, cancellationId, expectedCancellationUpdatedAt: version, saleItemId: itemId, type: "RETAINED_BY_CUSTOMER", quantity: 1, reason: "Synthetic retained item", idempotencyKey: randomUUID() }]);
    assert.equal(draft.value.success, true, JSON.stringify(draft.value));
    const itemVersion = (await db.query(`SELECT "updatedAt" FROM "SaleReturnPlanItem" WHERE id=$1`, [draft.value.planId])).rows[0].updatedAt.toISOString();
    const retained = await adminAction("approveCustomerRetainedGoods", [{ saleId: sale.id, cancellationId, expectedCancellationUpdatedAt: version, planId: draft.value.planId, expectedPlanUpdatedAt: itemVersion, arrangement: "Synthetic retained product", settlementReference: `BATCH-C-${fixture.billNumber}`, idempotencyKey: randomUUID() }]);
    assert.equal(retained.value.success, true, JSON.stringify(retained.value));
    return { ...fixture, saleId: sale.id, cancellationId, parentId };
  };
  const digestFor = async value => (await settlementAction("readSaleSettlement", [{ saleId: value.saleId, cancellationId: value.cancellationId, settlementId: value.parentId }])).value.details.completion.digest;
  const completionSql = `settlement_guard.complete_sale_cancellation($1,$2,$3,$4,$5,$6)`;
  const runtimeRole = `sale_cancel_${runId}`;
  await db.query(`CREATE ROLE ${runtimeRole} NOLOGIN`);
  await db.query(`GRANT USAGE ON SCHEMA settlement_guard TO ${runtimeRole}`);
  await db.query(`GRANT EXECUTE ON FUNCTION settlement_guard.complete_sale_cancellation(text,text,text,text,text,text) TO ${runtimeRole}`);
  await db.query(`GRANT ${runtimeRole} TO shell_e2e`);
  const privilege = await db.query(`SELECT has_function_privilege($1,'settlement_guard.complete_sale_cancellation(text,text,text,text,text,text)','EXECUTE') AS runtime,
    EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace CROSS JOIN LATERAL aclexplode(COALESCE(p.proacl,acldefault('f',p.proowner))) acl
      WHERE n.nspname='settlement_guard' AND p.proname='complete_sale_cancellation' AND acl.grantee=0 AND acl.privilege_type='EXECUTE') AS public`, [runtimeRole]);
  assert.equal(privilege.rows[0].runtime, true); assert.equal(privilege.rows[0].public, false);
  const completeAsRuntime = async (value, digest, key = randomUUID()) => {
    await db.query("BEGIN");
    try {
      await db.query(`SET LOCAL ROLE ${runtimeRole}`);
      const result = await db.query(`SELECT ${completionSql} AS result`, [adminId, value.saleId, value.cancellationId, value.parentId, key, digest]);
      await db.query("COMMIT");
      return { result: result.rows[0].result, key };
    } catch (error) { await db.query("ROLLBACK"); throw error; }
  };
  const terminalState = async saleId => (await db.query(`SELECT s.status,(SELECT count(*)::int FROM "SaleVehicleEvent" e JOIN "SaleVehicle" a ON a.id=e."saleVehicleId" WHERE a."saleId"=s.id AND e."eventType"='SALE_CANCELLED') terminal_events,(SELECT count(*)::int FROM "InventoryMovement" WHERE "saleId"=s.id) movements,(SELECT count(*)::int FROM "Installment" WHERE "saleId"=s.id) installments,(SELECT count(*)::int FROM "EmployeeCommissionSource" x JOIN "SaleItem" i ON i.id=x."saleItemId" WHERE i."saleId"=s.id) commissions,(SELECT count(*)::int FROM "AuditLog" WHERE action='SALE_CANCELLATION_COMPLETED' AND "entityId"=c.id) completion_audits FROM "Sale" s JOIN "SaleCancellation" c ON c."saleId"=s.id WHERE s.id=$1`, [saleId])).rows[0];
  try {
    const descriptive = await prepared({ offset: 31, linked: false });
    await testCase("descriptive cancellation writes one terminal event and preserves financial rows; exact replay is idempotent", async () => {
      const digest = await digestFor(descriptive); assert.match(digest, /^[0-9a-f]{64}$/);
      const staffAttempt = await settlementAction("completeSaleCancellation", [{ saleId: descriptive.saleId, cancellationId: descriptive.cancellationId, settlementId: descriptive.parentId, requestKey: randomUUID(), digest }], staffLogin.jar);
      assert.deepEqual(staffAttempt.value, { success: false, code: "FORBIDDEN" });
      const before = (await db.query(`SELECT count(*)::int movements FROM "InventoryMovement" WHERE "saleId"=$1`, [descriptive.saleId])).rows[0];
      const completed = await completeAsRuntime(descriptive, digest); assert.deepEqual(completed.result, { success: true, replayed: false });
      const replay = await completeAsRuntime(descriptive, digest, completed.key); assert.deepEqual(replay.result, { success: true, replayed: true });
      const conflict = await completeAsRuntime(descriptive, "0".repeat(64), completed.key); assert.deepEqual(conflict.result, { success: false, code: "CONFLICT" });
      assert.deepEqual(await terminalState(descriptive.saleId), { status: "CANCELLED", terminal_events: 1, movements: before.movements, installments: 4, commissions: 1, completion_audits: 1 });
      const tail = (await events(descriptive.saleId)).at(-1); assert.equal(tail.eventType, "SALE_CANCELLED"); assert.equal(tail.newDriverLinkageState, "CANCELLED");
      assert.equal((await adminAction("requestSaleCancellation", [{ saleId: descriptive.saleId, reason: "Replay rejected", originalUpdatedAt: new Date().toISOString() }])).value.success, false);
      const current = await association(descriptive.saleId);
      assert.equal((await operation(adminLogin.jar, command(descriptive.saleId, current, { requestedVehicleId: vehicleB }))).value.success, false);
    });
    const linked = await prepared({ offset: 32, linked: true, vehicle: vehicleA });
    await testCase("linked cancellation deactivates exact source, preserves unrelated source and cleans only eligible shared parent", async () => {
      const previous = (await events(linked.saleId))[0];
      const source = (await db.query(`SELECT id,"vehicleDayId" FROM "VehicleDriverSource" WHERE "sourceType"='SALES' AND "sourceId"=$1`, [`SALE_VEHICLE_EVENT:${previous.currentDriverSourceEventId}`])).rows[0];
      const day = source.vehicleDayId;
      await db.query(`INSERT INTO "VehicleDriverSource"(id,"vehicleDayId","sourceType","sourceId","actorId","isActive","createdAt") VALUES($1,$2,'COLLECTION',$3,$4,true,NOW())`, [randomUUID(), day, `cancel-unrelated-${runId}`, adminId]);
      const result = await completeAsRuntime(linked, await digestFor(linked)); assert.equal(result.result.success, true);
      const sourceAfter = (await db.query(`SELECT "isActive","removedById","removalReason" FROM "VehicleDriverSource" WHERE id=$1`, [source.id])).rows[0];
      assert.deepEqual(sourceAfter, { isActive: false, removedById: adminId, removalReason: "Sale cancellation completed" });
      assert.equal((await db.query(`SELECT "isActive" FROM "VehicleDriverSource" WHERE "sourceId"=$1`, [`cancel-unrelated-${runId}`])).rows[0].isActive, true);
      assert.equal((await db.query(`SELECT "isActive" FROM "VehicleDriverDay" WHERE id=$1`, [day])).rows[0].isActive, true);
      const last = (await events(linked.saleId)).at(-1); assert.equal(last.eventType, "SALE_CANCELLED"); assert.equal(last.deactivatedDriverSourceEventId, previous.currentDriverSourceEventId);
    });
    const sharedOne = await prepared({ offset: 36, linked: true, vehicle: vehicleA });
    const sharedTwo = await prepared({ offset: 36, linked: true, vehicle: vehicleA });
    await testCase("cancelling shared linked sources retains parent until final episode is removed", async () => {
      const firstEvent = (await events(sharedOne.saleId))[0];
      const source = (await db.query(`SELECT "vehicleDayId" FROM "VehicleDriverSource" WHERE "sourceType"='SALES' AND "sourceId"=$1`, [`SALE_VEHICLE_EVENT:${firstEvent.currentDriverSourceEventId}`])).rows[0];
      assert.equal((await db.query(`SELECT count(*)::int n FROM "VehicleDriverSource" WHERE "vehicleDayId"=$1 AND "sourceType"='SALES' AND "isActive"`, [source.vehicleDayId])).rows[0].n, 2);
      assert.equal((await completeAsRuntime(sharedOne, await digestFor(sharedOne))).result.success, true);
      assert.equal((await db.query(`SELECT "isActive" FROM "VehicleDriverDay" WHERE id=$1`, [source.vehicleDayId])).rows[0].isActive, true);
      assert.equal((await completeAsRuntime(sharedTwo, await digestFor(sharedTwo))).result.success, true);
      assert.equal((await db.query(`SELECT "isActive" FROM "VehicleDriverDay" WHERE id=$1`, [source.vehicleDayId])).rows[0].isActive, false);
    });
    const inactive = await prepared({ offset: 33, linked: true, vehicle: vehicleB });
    await testCase("previously inactive linked source is not re-attributed or parent-cleaned during cancellation", async () => {
      const prior = (await events(inactive.saleId))[0];
      const source = (await db.query(`UPDATE "VehicleDriverSource" SET "isActive"=false,"removedAt"=NOW(),"removedById"=$2,"removalReason"='External inactive episode' WHERE "sourceId"=$1 RETURNING id,"vehicleDayId"`, [`SALE_VEHICLE_EVENT:${prior.currentDriverSourceEventId}`, adminId])).rows[0];
      const parentBefore = (await db.query(`SELECT "isActive" FROM "VehicleDriverDay" WHERE id=$1`, [source.vehicleDayId])).rows[0].isActive;
      assert.equal((await completeAsRuntime(inactive, await digestFor(inactive))).result.success, true);
      const terminal = (await events(inactive.saleId)).at(-1); assert.equal(terminal.deactivatedDriverSourceEventId, null);
      assert.equal((await db.query(`SELECT "isActive" FROM "VehicleDriverSource" WHERE id=$1`, [source.id])).rows[0].isActive, false);
      assert.equal((await db.query(`SELECT "isActive" FROM "VehicleDriverDay" WHERE id=$1`, [source.vehicleDayId])).rows[0].isActive, parentBefore);
    });
    const rollback = await prepared({ offset: 34, linked: true, vehicle: vehicleA });
    await testCase("injected terminal-event failure rolls cancellation, source and event writes back", async () => {
      const before = await terminalState(rollback.saleId);
      await db.query(`CREATE FUNCTION batch_c_reject_cancel_event() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW."eventType"='SALE_CANCELLED' THEN RAISE EXCEPTION 'injected Batch C cancellation event failure'; END IF; RETURN NEW; END $$; CREATE TRIGGER batch_c_reject_cancel_event BEFORE INSERT ON "SaleVehicleEvent" FOR EACH ROW EXECUTE FUNCTION batch_c_reject_cancel_event()`);
      try { await assert.rejects(completeAsRuntime(rollback, await digestFor(rollback))); } finally { await db.query(`DROP TRIGGER batch_c_reject_cancel_event ON "SaleVehicleEvent"; DROP FUNCTION batch_c_reject_cancel_event()`); }
      assert.deepEqual(await terminalState(rollback.saleId), before);
    });
    const race = await prepared({ offset: 37, linked: true, vehicle: vehicleA });
    await testCase("concurrent cancellation and association mutation serialize without post-cancellation mutation", async () => {
      const current = await association(race.saleId);
      const digest = await digestFor(race);
      const [completed, changed] = await Promise.all([
        completeAsRuntime(race, digest),
        operation(adminLogin.jar, command(race.saleId, current, { requestedVehicleId: vehicleB })),
      ]);
      assert.equal(completed.result.success, true, JSON.stringify(completed.result));
      assert.ok(changed.value.success || /cancel|changed|conflict|stale/i.test(changed.value.error ?? ""));
      assert.equal((await terminalState(race.saleId)).terminal_events, 1);
      const last = (await events(race.saleId)).at(-1); assert.equal(last.eventType, "SALE_CANCELLED");
    });
    const disabled = await prepared({ offset: 35, linked: true, vehicle: vehicleB });
    const digest = await digestFor(disabled);
    await stopServer(); await startServer(false);
    const gatedAdmin = await signIn(adminName, "ADMIN");
    await testCase("cancellation completion is permitted when optional vehicle writes are disabled", async () => {
      const result = await settlementAction("completeSaleCancellation", [{ saleId: disabled.saleId, cancellationId: disabled.cancellationId, settlementId: disabled.parentId, requestKey: randomUUID(), digest }], gatedAdmin.jar);
      assert.equal(result.value.success, true, JSON.stringify(result.value));
      assert.equal((await terminalState(disabled.saleId)).status, "CANCELLED");
    });
    await stopServer(); await startServer(true);
  } finally {
    await db.query(`REVOKE EXECUTE ON FUNCTION settlement_guard.complete_sale_cancellation(text,text,text,text,text,text) FROM ${runtimeRole}`);
    await db.query(`REVOKE USAGE ON SCHEMA settlement_guard FROM ${runtimeRole}`);
    await db.query(`REVOKE ${runtimeRole} FROM shell_e2e`);
    await db.query(`DROP ROLE ${runtimeRole}`);
  }
}

async function runBrowserSubmissionBatch() {
  const cli = path.join(process.cwd(), "node_modules", "@playwright", "test", "cli.js");
  const child = spawn(process.execPath, [cli, "test", "tests/e2e/new-sale-registration-batch-c.spec.ts", "--project=desktop", "--output", `test-results/batch-c-${runId}`], {
    cwd: process.cwd(), windowsHide: true, env: { ...process.env, RETURNS_E2E_ORIGIN: origin, ISDC_BATCH_RUN_ID: runId, SALE_AUDIT_MODE: "true" }, stdio: "inherit",
  });
  const result = await new Promise((resolve, reject) => { child.once("error", reject); child.once("close", (code, signal) => resolve({ code, signal })); });
  assert.equal(result.code, 0, `Batch C Playwright submission checks failed (${result.code ?? result.signal}).`);
  const billBase = 1000 + (Number.parseInt(runId.slice(0, 8), 16) % 6990);
  const bills = [1, 2, 3, 4].map(offset => String(billBase + offset));
  const persisted = await db.query(`SELECT s."billNumber",s.id,
    (SELECT count(*)::int FROM "SaleRegistrationSubmission" r WHERE r."saleId"=s.id) receipts,
    (SELECT count(*)::int FROM "SaleItem" i WHERE i."saleId"=s.id) items,
    (SELECT count(*)::int FROM "InventoryMovement" m WHERE m."saleId"=s.id) movements,
    (SELECT count(*)::int FROM "Installment" i WHERE i."saleId"=s.id) installments,
    (SELECT count(*)::int FROM "EmployeeCommissionSource" x JOIN "SaleItem" i ON i.id=x."saleItemId" WHERE i."saleId"=s.id) product_commissions,
    (SELECT count(*)::int FROM "SaleVehicleEvent" e JOIN "SaleVehicle" a ON a.id=e."saleVehicleId" WHERE a."saleId"=s.id) vehicle_events,
    (SELECT count(*)::int FROM "VehicleDriverSource" x JOIN "SaleVehicleEvent" e ON e."driverSourceType"=x."sourceType" AND e."driverSourceId"=x."sourceId" AND e."vehicleDriverDayId"=x."vehicleDayId" JOIN "SaleVehicle" a ON a.id=e."saleVehicleId" WHERE a."saleId"=s.id AND x."sourceType"='SALES' AND x."isActive") driver_sources
    FROM "Sale" s WHERE s."billNumber"=ANY($1::text[]) ORDER BY s."billNumber"`, [bills]);
  assert.equal(persisted.rows.length, bills.length, "Every browser submission must persist exactly one synthetic Sale.");
  assert.ok(persisted.rows.every(row => row.receipts === 1 && row.items === 1 && row.movements === 1 && row.installments === 4 && row.product_commissions === 1));
  const off = persisted.rows.find(row => row.billNumber === bills[0]);
  const on = persisted.rows.find(row => row.billNumber === bills[1]);
  assert.equal(off.vehicle_events, 1); assert.equal(on.vehicle_events, 1);
  assert.equal(off.driver_sources, 0, "Vehicle selection with duty OFF must not create driver duty source.");
  assert.equal(on.driver_sources, 1, "Vehicle selection with duty ON must create exactly one source.");
  const uncertain = persisted.rows.find(row => row.billNumber === bills[3]);
  assert.equal(uncertain.receipts, 1, "Delayed response refresh must resolve to one existing receipt.");
  assert.equal(uncertain.vehicle_events, 1); assert.equal(uncertain.driver_sources, 0);
}

async function runSaleVehicleUiReportingBatch(staffLogin) {
  const uiRunId = runId;
  const billBase = 1000 + (Number.parseInt(uiRunId.slice(0, 8), 16) % 6000);
  const descriptiveBill = String(billBase + 10);
  const linkedBill = String(billBase + 11);
  const unassociatedBill = String(billBase + 12);
  const profileFixtures = [
    { id: "update-desktop", role: "ADMIN", updateProfile: true },
    { id: "keep-desktop", role: "ADMIN", updateProfile: false },
    { id: "staff-desktop", role: "STAFF", updateProfile: true },
    { id: "update-tablet", role: "ADMIN", updateProfile: true },
    { id: "keep-tablet", role: "ADMIN", updateProfile: false },
    { id: "update-mobile", role: "ADMIN", updateProfile: true },
    { id: "keep-mobile", role: "ADMIN", updateProfile: false },
  ].map((fixture, index) => {
    const originalName = fixture.id === "staff-desktop" ? "Synthetic Usability Staff Profile" : `Synthetic Usability ${fixture.id.startsWith("keep-") ? "Keep" : "Update"} ${fixture.id.slice(-1)}`;
    const originalMobile = `071${String(8100000 + index).padStart(7, "0")}`;
    const enteredMobile = `${fixture.updateProfile ? "072" : "074"}${String(8100000 + index).padStart(7, "0")}`;
    return { ...fixture, originalName, originalMobile, enteredMobile,
      customerId: `ui-profile-${fixture.id}-${uiRunId}`,
      nic: String(980000000000 + Number.parseInt(uiRunId.slice(0, 6), 16) * 8 + index).slice(-12),
      originalAddress: `Synthetic original address ${fixture.id}`,
      enteredName: `Synthetic Entered Profile ${fixture.id.replace(/(^|-)([a-z])/g, (_match, separator, letter) => `${separator}${letter.toUpperCase()}`)}`,
      enteredAddress: `Synthetic entered sale address ${fixture.id}`,
      productName: fixture.id === "staff-desktop" ? "Audit Product" : "Audit Product Extra",
      categoryName: fixture.id === "staff-desktop" ? "Audit Category" : "Audit Category Extra",
      bill: String(8000 + ((Number.parseInt(uiRunId.slice(0, 8), 16) + index) % 900)),
    };
  });
  for (const fixture of profileFixtures) await db.query(`INSERT INTO "Customer" (id,"fullName",nic,mobile,address,"createdAt","updatedAt")
    VALUES ($1,$2,$3,$4,$5,NOW(),NOW())`, [fixture.customerId, fixture.originalName, fixture.nic, fixture.originalMobile, fixture.originalAddress]);
  const baseDate = dayString(-5);
  const descriptive = await createForm(staffLogin.jar, { billNumber: descriptiveBill, saleDate: baseDate, vehicle: vehicleA });
  assert.equal(actionSuccess(await submit(staffLogin.jar, descriptive)), true, "Synthetic descriptive sale registration failed.");
  const linked = await createForm(staffLogin.jar, { billNumber: linkedBill, saleDate: dateAdd(baseDate, 1), vehicle: vehicleB, decision: "assign", employeeId: employeeA });
  assert.equal(actionSuccess(await submit(staffLogin.jar, linked)), true, "Synthetic linked sale registration failed.");
  const unassociated = await createForm(staffLogin.jar, { billNumber: unassociatedBill, saleDate: dateAdd(baseDate, 2) });
  assert.equal(actionSuccess(await submit(staffLogin.jar, unassociated)), true, "Synthetic unassociated sale registration failed.");

  const financialSnapshot = async () => (await db.query(`SELECT s."billNumber",s."totalAmount"::text total,s."advancePayment"::text advance,
      (SELECT count(*)::int FROM "SaleItem" i WHERE i."saleId"=s.id) items,
      (SELECT coalesce(sum(i."lineTotal"),0)::text FROM "SaleItem" i WHERE i."saleId"=s.id AND i.effective) item_total,
      (SELECT count(*)::int FROM "InventoryMovement" m WHERE m."saleId"=s.id) movements,
      (SELECT count(*)::int FROM "Installment" i WHERE i."saleId"=s.id AND i."scheduleCurrent") installments,
      (SELECT count(*)::int FROM "SaleRegistrationSubmission" r WHERE r."saleId"=s.id) receipts,
      (SELECT coalesce(sum(c.amount),0)::text FROM "EmployeeCommissionSource" c JOIN "SaleItem" i ON i.id=c."saleItemId" WHERE i."saleId"=s.id) product_commission,
      (SELECT count(*)::int FROM "EmployeeDriverDay" d WHERE d."employeeId"=$2 AND d.day=s."saleDate" AND d.assigned) driver_days,
      (SELECT coalesce(sum(d.amount),0)::text FROM "EmployeeDriverDay" d WHERE d."employeeId"=$2 AND d.day=s."saleDate" AND d.assigned) driver_earnings,
      (SELECT count(*)::int FROM "VehicleDriverSource" x WHERE x."sourceType"='SALES' AND x."sourceId" LIKE 'SALE_VEHICLE_EVENT:%' AND x."vehicleDayId" IN (SELECT d.id FROM "VehicleDriverDay" d WHERE d."employeeId"=$2 AND d.day=s."saleDate")) driver_sources
      FROM "Sale" s WHERE s."billNumber"=ANY($1::text[]) ORDER BY s."billNumber"`, [[descriptiveBill, linkedBill, unassociatedBill], employeeA])).rows;
  const before = await financialSnapshot();
  assert.equal(before.length, 3);
  assert.equal(before.find(row => row.billNumber === descriptiveBill).driver_days, 0);
  assert.equal(before.find(row => row.billNumber === descriptiveBill).driver_sources, 0);
  assert.equal(before.find(row => row.billNumber === linkedBill).driver_days, 1);
  assert.equal(before.find(row => row.billNumber === linkedBill).driver_sources, 1);

  const cli = path.join(process.cwd(), "node_modules", "@playwright", "test", "cli.js");
  const runPlaywright = async (args, label, spec = "tests/e2e/sale-vehicle-ui-reporting.spec.ts", extraEnv = {}) => {
    const child = spawn(process.execPath, [cli, "test", spec, ...args, "--output", `test-results/sale-vehicle-ui-${uiRunId}/${label}`], {
      cwd: process.cwd(), windowsHide: true, env: { ...process.env, RETURNS_E2E_ORIGIN: origin, ISDC_SALE_UI_RUN_ID: uiRunId,
        ISDC_SALE_UI_LINKED_VEHICLE_ID: vehicleB, SALE_AUDIT_MODE: "true", ...extraEnv }, stdio: "inherit",
    });
    const result = await new Promise((resolve, reject) => { child.once("error", reject); child.once("close", (code, signal) => resolve({ code, signal })); });
    assert.equal(result.code, 0, `SaleVehicle ${label} Playwright checks failed (${result.code ?? result.signal}).`);
  };
  await runPlaywright(["--project=desktop", "--project=tablet", "--project=mobile", "--grep-invert", "@gate"], "responsive");
  const after = await financialSnapshot();
  assert.deepEqual(after, before, "Sale vehicle lifecycle UI changed sale, inventory, installment, receipt, commission or driver-earnings evidence.");
  const events = await db.query(`SELECT s."billNumber",a.active,a."vehicleId",count(e.id)::int event_count
    FROM "Sale" s JOIN "SaleVehicle" a ON a."saleId"=s.id JOIN "SaleVehicleEvent" e ON e."saleVehicleId"=a.id
    WHERE s."billNumber"=ANY($1::text[]) GROUP BY s."billNumber",a.active,a."vehicleId" ORDER BY s."billNumber"`, [[descriptiveBill, linkedBill]]);
  assert.equal(events.rows.find(row => row.billNumber === descriptiveBill).event_count, 4);
  assert.equal(events.rows.find(row => row.billNumber === descriptiveBill).active, true);
  assert.equal(events.rows.find(row => row.billNumber === descriptiveBill).vehicleId, vehicleB);
  assert.equal(events.rows.find(row => row.billNumber === linkedBill).event_count, 1);

  await runPlaywright(["--project=desktop", "--project=tablet", "--project=mobile"], "usability", "tests/e2e/sale-usability.spec.ts", {
    ISDC_SALE_USABILITY_FIXTURES: JSON.stringify(profileFixtures),
  });
  for (const fixture of profileFixtures) {
    const customer = (await db.query(`SELECT id,"fullName",nic,mobile,address FROM "Customer" WHERE id=$1`, [fixture.customerId])).rows[0];
    assert.ok(customer, `${fixture.id} customer should remain a single existing record`);
    const expectedProfile = fixture.updateProfile
      ? { fullName: fixture.enteredName, mobile: fixture.enteredMobile, address: fixture.enteredAddress }
      : { fullName: fixture.originalName, mobile: fixture.originalMobile, address: fixture.originalAddress };
    assert.deepEqual({ fullName: customer.fullName, mobile: customer.mobile, address: customer.address }, expectedProfile, `${fixture.id} profile update choice was not persisted correctly`);
    const snapshot = (await db.query(`SELECT snapshot."fullName",snapshot.mobile,snapshot.address FROM "Sale" sale
      JOIN "SaleCustomerSnapshot" snapshot ON snapshot."saleId"=sale.id WHERE sale."billNumber"=$1`, [fixture.bill])).rows[0];
    assert.deepEqual(snapshot, { fullName: fixture.enteredName, mobile: fixture.enteredMobile, address: fixture.enteredAddress }, `${fixture.id} sale snapshot must preserve the details entered for that sale`);
    const phones = (await db.query(`SELECT type::text type,"normalizedPhone" phone FROM "CustomerPhone" WHERE "customerId"=$1 ORDER BY type`, [fixture.customerId])).rows;
    assert.deepEqual(phones, [{ type: "PRIMARY", phone: expectedProfile.mobile }], `${fixture.id} primary-phone ownership must follow the persisted customer profile`);
    const auditCount = (await db.query(`SELECT count(*)::int n FROM "AuditLog" WHERE "action"='CUSTOMER_UPDATED_DURING_SALE' AND "entityId"=$1`, [fixture.customerId])).rows[0].n;
    assert.equal(auditCount, fixture.updateProfile ? 1 : 0, `${fixture.id} profile update audit must follow the explicit choice`);
    const rowCounts = (await db.query(`SELECT (SELECT count(*)::int FROM "Sale" WHERE "billNumber"=$1) sales,
      (SELECT count(*)::int FROM "SaleRegistrationSubmission" receipt JOIN "Sale" sale ON sale.id=receipt."saleId" WHERE sale."billNumber"=$1) receipts`, [fixture.bill])).rows[0];
    assert.deepEqual(rowCounts, { sales: 1, receipts: 1 }, `${fixture.id} must create exactly one sale and registration receipt`);
  }

  await stopServer();
  await startServer(false);
  await runPlaywright(["--project=desktop", "--grep", "@gate"], "gate-disabled");
  const evidenceSource = path.join(process.cwd(), "test-results", `sale-vehicle-ui-${uiRunId}`);
  const evidenceRoot = process.env.ISDC_EVIDENCE_ROOT;
  if (!evidenceRoot) throw new Error("SaleVehicle evidence destination is missing.");
  const evidenceDestination = path.join(evidenceRoot, uiRunId);
  await mkdir(path.dirname(evidenceDestination), { recursive: true });
  await mkdir(evidenceDestination, { recursive: false });
  await cp(evidenceSource, evidenceDestination, { recursive: true });
  await writeFile(path.join(evidenceDestination, "README.md"), `# SaleVehicle UI and reporting acceptance\n\nRun ${uiRunId} used a fresh, verified PostgreSQL 16 disposable database and synthetic sale records. Desktop, tablet, and mobile browser checks cover Sale Details lifecycle confirmation/history, STAFF visibility, vehicle association history, and the Sale Associations report. A separate app restart with the vehicle write gate disabled verifies mutation controls are hidden. Persisted financial evidence was compared before and after UI lifecycle operations.\n\nNo operational database or business records were accessed. Screenshots and Playwright output are in the subfolders.\n`, { flag: "wx" });
  console.log(`SALE VEHICLE UI/REPORTING RESULT: responsive ADMIN/STAFF, lifecycle, history, report and gate checks passed; financial snapshot unchanged; evidence artifacts/salevehicle-ui-reporting/${uiRunId}`);
}

async function runSaleUiRecoveryBrowserBatch() {
  const recoveryRunId = database.slice("salecycle_".length);
  const cli = path.join(process.cwd(), "node_modules", "@playwright", "test", "cli.js");
  const output = path.join(process.cwd(), "test-results", `sale-ui-recovery-${recoveryRunId}`);
  const args = [cli, "test", "tests/e2e/sale-navigation-layout-recovery.spec.ts",
    "--project=desktop", "--project=tablet", "--project=mobile", "--output", output];
  if (process.env.ISDC_SALE_UI_RECOVERY_GREP) args.push("--grep", process.env.ISDC_SALE_UI_RECOVERY_GREP);
  const child = spawn(process.execPath, args, {
    cwd: process.cwd(), windowsHide: true,
    env: { ...process.env, RETURNS_E2E_ORIGIN: origin, ISDC_SALE_UI_RUN_ID: recoveryRunId, SALE_AUDIT_MODE: "true" },
    stdio: "inherit",
  });
  const result = await new Promise((resolve, reject) => { child.once("error", reject); child.once("close", (code, signal) => resolve({ code, signal })); });
  const evidenceRoot = process.env.ISDC_EVIDENCE_ROOT;
  if (!evidenceRoot) throw new Error("Sale UI recovery evidence destination is missing.");
  const destination = path.join(evidenceRoot, recoveryRunId);
  await mkdir(path.dirname(destination), { recursive: true });
  await mkdir(destination, { recursive: false });
  await cp(output, path.join(destination, "playwright"), { recursive: true });
  await writeFile(path.join(destination, "README.md"), `# New Sale customer, reload, ownership, and reachability acceptance\n\nRun ${recoveryRunId} used the identity-verified PostgreSQL 16 disposable harness and synthetic fixture data. Browser checks covered confirmed and cancelled reloads, intentional draft restore, unresolved request evidence, ownership after navigation and refresh, delayed consecutive customer searches, no-match and multiple-match results, selected customer identity and profile-update intent, related bill details and return navigation, and bottom actions at desktop, tablet and mobile viewports. Database assertions confirmed that profile-update intent remained in the form without persisting before sale registration, no customer-profile audit was written, and no sale was registered.\n\nPlaywright screenshots and test output are in the playwright folder.\n`, { flag: "wx" });
  assert.equal(result.code, 0, `Sale UI recovery/layout browser checks failed (${result.code ?? result.signal}).`);
  const customerProfiles = (await db.query(`SELECT id,"fullName",nic,mobile FROM "Customer" WHERE id IN ('audit-customer','audit-customer-two') ORDER BY id`)).rows;
  assert.deepEqual(customerProfiles, [
    { id: "audit-customer", fullName: "Audit Customer One", nic: "990000001234", mobile: "0719990000" },
    { id: "audit-customer-two", fullName: "Synthetic Customer With An Intentionally Long Name For Responsive Recent Sale Layout Verification", nic: "990000005678", mobile: "0719990001" },
  ], "Customer check and profile-update intent must not persist a profile update before sale registration.");
  const profileAuditCount = (await db.query(`SELECT count(*)::int n FROM "AuditLog" WHERE action='CUSTOMER_UPDATED_DURING_SALE' AND "entityId"='audit-customer-two'`)).rows[0].n;
  assert.equal(profileAuditCount, 0, "No customer-profile audit is written before a sale is registered.");
  const businessSaleCount = (await db.query(`SELECT count(*)::int n FROM "Sale" WHERE "billNumber" IN ('8872','8873','8874','8875')`)).rows[0].n;
  assert.equal(businessSaleCount, 0, "Customer lookup and related bill tests must not register a sale.");
  console.log(`SALE UI RECOVERY RESULT: reload, customer search/profile intent, related bill details, ownership and cross-application reachability passed; no profile update or sale submitted; evidence artifacts/sale-ui-recovery/${recoveryRunId}`);
}

let productId;
let brandProductId;
let brandId;
let variantId;
let lowStockProductId;
let vehicleA;
let vehicleB;
let employeeA;
let employeeB;
let admin;
let staff;

async function main() {
  await db.connect();
  const { rows: [identity] } = await db.query("SELECT current_database() db,current_user actor,current_setting('server_version_num')::int version");
  assert.equal(identity.db, database); assert.equal(identity.actor, "shell_e2e"); assert.ok(identity.version >= 160000 && identity.version < 170000);
  console.log(`VERIFIED registration target ${identity.db}, PostgreSQL 16, current user ${identity.actor}; gate is test-process-only.`);
  const users = await db.query(`SELECT id,username,role FROM "User" WHERE username=ANY($1::text[])`, [[adminName, staffName]]);
  admin = users.rows.find(row => row.role === "ADMIN"); staff = users.rows.find(row => row.role === "STAFF");
  assert.ok(admin && staff);
  admin.userId = admin.id; staff.userId = staff.id;
  employeeA = `reg-driver-a-${runId}`; employeeB = `reg-driver-b-${runId}`;
  productId = `reg-product-${runId}`; vehicleA = `reg-vehicle-a-${runId}`; vehicleB = `reg-vehicle-b-${runId}`;
  brandProductId = `reg-brand-product-${runId}`; brandId = `reg-brand-${runId}`; variantId = `reg-variant-${runId}`;
  lowStockProductId = `reg-low-stock-product-${runId}`;
  await db.query(`INSERT INTO "Employee" (id,"fullName","drivesForSales","drivesForCollections","joiningDate","commissionRate","isActive","updatedAt")
    VALUES ($1,'Synthetic Eligible Driver',true,true,'2020-01-01',10,true,NOW()),($2,'Synthetic Suggested-Ineligible Driver',false,false,'2020-01-01',10,true,NOW())`, [employeeA, employeeB]);
  await db.query(`INSERT INTO "EmployeeEmploymentPeriod" (id,"employeeId","startsOn") VALUES ($1,$2,'2020-01-01'),($3,$4,'2020-01-01')`, [randomUUID(), employeeA, randomUUID(), employeeB]);
  await db.query(`INSERT INTO "EmployeeCommissionSettings" (id,"collectionRate","driverDailyAmount","automaticSettlement",version,"updatedAt")
    VALUES (1,10,2050,false,0,NOW()) ON CONFLICT (id) DO UPDATE SET "driverDailyAmount"=2050`);
  await db.query(`INSERT INTO "Product" (id,name,price,"salesCommission","stockQuantity","stockInitialized","knownInventoryCost","inventoryCostKnown","isActive","updatedAt")
    VALUES ($1,'Synthetic Registration Product',1000,25,0,false,0,false,true,NOW())`, [productId]);
  await db.query(`INSERT INTO "Brand" (id,name,"isActive","createdAt","updatedAt") VALUES ($1,$2,true,NOW(),NOW())`, [brandId, `Synthetic Registration Brand ${runId}`]);
  await db.query(`INSERT INTO "Product" (id,name,price,"salesCommission","stockQuantity","stockInitialized","knownInventoryCost","inventoryCostKnown","isActive","updatedAt")
    VALUES ($1,'Synthetic Brand Registration Product',700,30,0,false,0,false,true,NOW())`, [brandProductId]);
  await db.query(`INSERT INTO "ProductBrand" (id,"productId","brandId",price,"salesCommission","stockQuantity","stockInitialized","knownInventoryCost","inventoryCostKnown","isActive","createdAt","updatedAt")
    VALUES ($1,$2,$3,700,40,25,true,2500,true,true,NOW(),NOW())`, [variantId, brandProductId, brandId]);
  await db.query(`INSERT INTO "Product" (id,name,price,"salesCommission","stockQuantity","stockInitialized","knownInventoryCost","inventoryCostKnown","isActive","updatedAt")
    VALUES ($1,'Synthetic Low Stock Registration Product',1000,25,1,true,100,true,true,NOW())`, [lowStockProductId]);
  await db.query(`INSERT INTO "Vehicle" (id,name,"registrationNumber","registrationNormalized","nextMaintenanceDate","updatedAt")
    VALUES ($1,'Synthetic Registration Vehicle A',$3,$3,CURRENT_DATE+90,NOW()),($2,'Synthetic Registration Vehicle B',$4,$4,CURRENT_DATE+90,NOW())`,
    [vehicleA, vehicleB, `REG-A-${runId}`.toUpperCase(), `REG-B-${runId}`.toUpperCase()]);

  if (process.env.ISDC_BATCH_C === "true" || process.env.ISDC_SALE_UI_REPORTING === "true") await installLifecycleActionProbe();
  await startServer(true);
  const adminLogin = await signIn(adminName, "ADMIN");
  const staffLogin = await signIn(staffName, "STAFF");
  const baseDate = dayString(-5);
  await request("/products", {}, adminLogin.jar);
  for (const manifestPath of [".next/dev/server/server-reference-manifest.json", ".next/server/server-reference-manifest.json"]) {
    try { manifest = JSON.parse(await readFile(manifestPath, "utf8")).node; if (manifest && Object.keys(manifest).length) break; } catch {}
  }
  const productVersion = (await db.query(`SELECT "updatedAt" FROM "Product" WHERE id=$1`, [productId])).rows[0].updatedAt;
  const initialized = await callAction("src/app/(app)/products/actions.ts", "saveInventory", [{
    kind: "STOCK_INITIALIZATION", key: randomUUID(), productId, variantId: null, quantity: "500", unitCost: "100.00",
    version: productVersion.toISOString(), day: baseDate, reason: "Synthetic Batch B opening stock",
  }], adminLogin.jar);
  assert.equal(initialized.value?.success, true, JSON.stringify(initialized.value));

  if (process.env.ISDC_GUARANTOR_ONLY === "true") {
    const guarantorBill = String(9000 + Number.parseInt(runId.slice(0, 3), 16) % 999);
    const guarantorSaleDate = dateAdd(baseDate, 1);
    const guarantorFirstDate = dateAdd(guarantorSaleDate, 30);
    const cli = path.join(process.cwd(), "node_modules", "@playwright", "test", "cli.js");
    const browser = spawn(process.execPath, [cli, "test", "tests/e2e/new-sale-registration.spec.ts", "--project=desktop",
      "--grep", "allows guarantor details to change after Check Record", "--output", `test-results/guarantor-${runId}`], {
      cwd: process.cwd(), windowsHide: true, env: { ...process.env, ISDC_GUARANTOR_ONLY: "true", SALE_REGISTRATION_E2E: "true",
        SALE_GUARANTOR_BILL: guarantorBill, SALE_GUARANTOR_SALE_DATE: guarantorSaleDate, SALE_GUARANTOR_FIRST_DATE: guarantorFirstDate,
        RETURNS_E2E_ORIGIN: origin }, stdio: "inherit",
    });
    const browserResult = await new Promise((resolve, reject) => {
      browser.once("error", reject);
      browser.once("close", (code, signal) => resolve({ code, signal }));
    });
    assert.equal(browserResult.code, 0, `Focused guarantor browser workflow failed (${browserResult.code ?? browserResult.signal}).`);
    const persisted = (await db.query(`SELECT snapshot."guarantorDetails" snapshot, customer."guarantorDetails" profile
      FROM "Sale" sale JOIN "SaleCustomerSnapshot" snapshot ON snapshot."saleId"=sale.id
      JOIN "Customer" customer ON customer.id=sale."customerId" WHERE sale."billNumber"=$1`, [guarantorBill])).rows[0];
    assert.deepEqual(persisted, { snapshot: "Final guarantor details", profile: "Final guarantor details" });
    await testCase("browser edits and clears guarantor details after Check Record and persists the final value", async () => {
      assert.ok(persisted);
    });

    const cleared = await createForm(staffLogin.jar, { saleDate: dateAdd(baseDate, 2),
      checkedGuarantorDetails: "Verified guarantor details", guarantorDetails: "" });
    const clearedResult = await submit(staffLogin.jar, cleared);
    assert.ok(actionSuccess(clearedResult), JSON.stringify(clearedResult.value));
    const clearedPersisted = (await db.query(`SELECT snapshot."guarantorDetails" snapshot, customer."guarantorDetails" profile
      FROM "Sale" sale JOIN "SaleCustomerSnapshot" snapshot ON snapshot."saleId"=sale.id
      JOIN "Customer" customer ON customer.id=sale."customerId" WHERE sale."billNumber"=$1`, [cleared.billNumber])).rows[0];
    assert.deepEqual(clearedPersisted, { snapshot: null, profile: null });
    await testCase("clearing guarantor details after Check Record persists as null", async () => {
      assert.ok(clearedPersisted);
    });
    console.log(`GUARANTOR WORKFLOW RESULT: ${caseCount} focused persisted-state cases passed`);
    return;
  }

  if (process.env.ISDC_PAYMENT_CORRECTION === "true") {
    const { runSalePaymentCorrectionIntegration } = await import("./sale-payment-correction-integration.mjs");
    await runSalePaymentCorrectionIntegration({ createForm, submit, saleFor, testCase, staffLogin, adminLogin, employeeId: employeeA, baseDate: dateAdd(baseDate, -20),
      dateAdd: (date, days) => dateAdd(date, days) });
    console.log(`SALE PAYMENT CORRECTION INTEGRATION RESULT: ${caseCount} production-service cases passed`);
    if (process.env.ISDC_BATCH_C !== "true") {
      await stopServer(); await db.end();
      return;
    }
  }

  if (process.env.ISDC_SALE_UI_RECOVERY === "true") {
    await runSaleUiRecoveryBrowserBatch();
    return;
  }

  if (process.env.ISDC_BATCH_C === "true") {
    if (process.env.ISDC_SALE_UI_REPORTING === "true") {
      await runSaleVehicleUiReportingBatch(staffLogin);
      return;
    }
    await runLifecycleBatch({ adminLogin, staffLogin, adminId: admin.userId, baseDate });
    await runBrowserSubmissionBatch();
    console.log("BATCH C BROWSER RESULT: submitted sale state assertions passed");
    return;
  }

  const mixedPoolSale = await createForm(staffLogin.jar, { saleDate: dateAdd(baseDate, -1), items: [
    { productId, productBrandId: null, quantity: 1, unitPrice: "1000.00" },
    { productId: brandProductId, productBrandId: variantId, quantity: 2, unitPrice: "700.00" },
    { productId: brandProductId, productBrandId: variantId, quantity: 3, unitPrice: "700.00" },
  ] });
  await testCase("multi-product brand-variant registration preserves shared pool stock, installments, commissions and receipt", async () => {
    const started = performance.now();
    const result = await submit(staffLogin.jar, mixedPoolSale);
    const elapsedMs = Number((performance.now() - started).toFixed(1));
    assert.ok(actionSuccess(result), JSON.stringify(result.value));
    const sale = (await db.query(`SELECT id,"totalAmount"::text AS total FROM "Sale" WHERE "billNumber"=$1`, [mixedPoolSale.billNumber])).rows[0];
    assert.deepEqual(sale && { total: sale.total }, { total: "4500.00" });
    const inventory = await db.query(`SELECT "productId","productBrandId",quantity,"previousStock","resultingStock"
      FROM "InventoryMovement" WHERE "saleId"=$1 AND type='SALE_ISSUE' ORDER BY "previousStock" DESC`, [sale.id]);
    assert.deepEqual(inventory.rows.map(row => [row.productId, row.productBrandId, row.quantity, row.previousStock, row.resultingStock]), [
      [productId, null, 1, 500, 499], [brandProductId, variantId, 2, 25, 23], [brandProductId, variantId, 3, 23, 20],
    ]);
    const persisted = await db.query(`SELECT
      (SELECT count(*)::int FROM "SaleItem" WHERE "saleId"=$1) items,
      (SELECT count(*)::int FROM "Installment" WHERE "saleId"=$1) installments,
      (SELECT count(*)::int FROM "EmployeeCommissionSource" commission JOIN "SaleItem" item ON item.id=commission."saleItemId" WHERE item."saleId"=$1) commissions,
      (SELECT "stockQuantity" FROM "Product" WHERE id=$2) product_stock,
      (SELECT "stockQuantity" FROM "ProductBrand" WHERE id=$3) variant_stock`, [sale.id, productId, variantId]);
    assert.deepEqual(persisted.rows[0], { items: 3, installments: 18, commissions: 3, product_stock: 499, variant_stock: 20 });
    const receipt = await db.query(`SELECT count(*)::int n FROM "SaleRegistrationSubmission" WHERE "actorId"=$1 AND "requestKey"=$2::uuid AND "saleId"=$3`, [staff.userId, mixedPoolSale.requestKey, sale.id]);
    assert.equal(receipt.rows[0].n, 1);
    console.log(`REGISTRATION TIMING multi-product-brand-shared-pools ${elapsedMs} ms`);
  });

  const repeatedPoolSale = await createForm(staffLogin.jar, { saleDate: dateAdd(baseDate, 0), items: [
    { productId, productBrandId: null, quantity: 2, unitPrice: "1000.00" },
    { productId, productBrandId: null, quantity: 3, unitPrice: "1000.00" },
  ] });
  await testCase("repeated sale lines decrement one shared product pool sequentially", async () => {
    const result = await submit(staffLogin.jar, repeatedPoolSale);
    assert.ok(actionSuccess(result), JSON.stringify(result.value));
    const sale = await saleFor(repeatedPoolSale.billNumber);
    const inventory = await db.query(`SELECT quantity,"previousStock","resultingStock" FROM "InventoryMovement"
      WHERE "saleId"=$1 AND type='SALE_ISSUE' ORDER BY "previousStock" DESC`, [sale.id]);
    assert.deepEqual(inventory.rows.map(row => [row.quantity, row.previousStock, row.resultingStock]), [[2, 499, 497], [3, 497, 494]]);
    assert.equal((await db.query(`SELECT "stockQuantity" FROM "Product" WHERE id=$1`, [productId])).rows[0].stockQuantity, 494);
  });

  const insufficientStockSale = await createForm(staffLogin.jar, { saleDate: dateAdd(baseDate, 1), items: [
    { productId: lowStockProductId, productBrandId: null, quantity: 2, unitPrice: "1000.00" },
  ] });
  await testCase("insufficient stock rolls back sale, installments, commissions, movement and receipt", async () => {
    const result = await submit(staffLogin.jar, insufficientStockSale);
    assert.equal(actionSuccess(result), false);
    assert.equal(await saleFor(insufficientStockSale.billNumber), null);
    const persisted = await db.query(`SELECT
      (SELECT count(*)::int FROM "SaleRegistrationSubmission" WHERE "actorId"=$1 AND "requestKey"=$2::uuid) receipts,
      (SELECT count(*)::int FROM "SaleItem" WHERE "saleId"=(SELECT id FROM "Sale" WHERE "billNumber"=$3)) items,
      (SELECT count(*)::int FROM "Installment" WHERE "saleId"=(SELECT id FROM "Sale" WHERE "billNumber"=$3)) installments,
      (SELECT count(*)::int FROM "EmployeeCommissionSource" commission JOIN "SaleItem" item ON item.id=commission."saleItemId" WHERE item."saleId"=(SELECT id FROM "Sale" WHERE "billNumber"=$3)) commissions,
      (SELECT count(*)::int FROM "InventoryMovement" WHERE "productId"=$4 AND type='SALE_ISSUE') movements,
      (SELECT "stockQuantity" FROM "Product" WHERE id=$4) stock`, [staff.userId, insufficientStockSale.requestKey, insufficientStockSale.billNumber, lowStockProductId]);
    assert.deepEqual(persisted.rows[0], { receipts: 0, items: 0, installments: 0, commissions: 0, movements: 0, stock: 1 });
  });

  const offNone = await createForm(staffLogin.jar, { saleDate: baseDate });
  await testCase("duty OFF / no vehicle persists sale financial rows without driver duty", async () => {
    const result = await submit(staffLogin.jar, offNone); assert.ok(actionSuccess(result), JSON.stringify(result.value));
    const persisted = await snapshot(offNone.billNumber, employeeA, baseDate);
    assert.deepEqual(persisted.sale && { items: persisted.sale.items, movements: persisted.sale.movements, installments: persisted.sale.installments,
      productCommissions: persisted.sale.productCommissions, associations: persisted.sale.associations, receipts: persisted.sale.receipts },
    { items: 1, movements: 1, installments: 4, productCommissions: 1, associations: 0, receipts: 1 });
    assert.equal(persisted.driver, null); assert.equal(persisted.assignments, 0); assert.equal(persisted.vehicleSources, 0); assert.equal(persisted.driverAudit, 0);
  });

  const offVehicleDate = dateAdd(baseDate, 1);
  const offVehicle = await createForm(staffLogin.jar, { saleDate: offVehicleDate, vehicle: vehicleA });
  await testCase("duty OFF / selected vehicle records descriptive association only", async () => {
    const result = await submit(staffLogin.jar, offVehicle); assert.ok(actionSuccess(result), JSON.stringify(result.value));
    const persisted = await snapshot(offVehicle.billNumber, employeeA, offVehicleDate);
    assert.equal(persisted.sale.associations, 1); assert.equal(persisted.sale.vehicleEvents, 1); assert.equal(persisted.vehicleDays, 0);
    assert.equal(persisted.vehicleSources, 0); assert.equal(persisted.driver, null); assert.equal(persisted.assignments, 0);
    assert.equal(persisted.sale.productCommissions, 1); assert.equal(persisted.sale.receipts, 1); assert.equal(persisted.sale.audits, 1); assert.equal(persisted.driverAudit, 0);
  });

  const onNoneDate = dateAdd(baseDate, 2);
  const onNone = await createForm(staffLogin.jar, { saleDate: onNoneDate, decision: "assign" });
  await testCase("duty ON / no vehicle assigns one existing-rate driver earning", async () => {
    const result = await submit(staffLogin.jar, onNone); assert.ok(actionSuccess(result), JSON.stringify(result.value));
    const persisted = await snapshot(onNone.billNumber, employeeA, onNoneDate);
    assert.deepEqual(persisted.driver, { assigned: true, amount: "2050.00", source: "SALES" }); assert.equal(persisted.assignments, 1);
    assert.equal(persisted.sale.associations, 0); assert.equal(persisted.vehicleSources, 0); assert.equal(persisted.sale.productCommissions, 1); assert.equal(persisted.driverAudit, 1);
  });

  const onVehicleDate = dateAdd(baseDate, 3);
  const onVehicle = await createForm(staffLogin.jar, { saleDate: onVehicleDate, decision: "assign", vehicle: vehicleA });
  await testCase("duty ON / selected vehicle persists one linked source, event and commission", async () => {
    const result = await submit(staffLogin.jar, onVehicle); assert.ok(actionSuccess(result), JSON.stringify(result.value));
    const persisted = await snapshot(onVehicle.billNumber, employeeA, onVehicleDate);
    assert.equal(persisted.driver.amount, "2050.00"); assert.equal(persisted.assignments, 1); assert.equal(persisted.sale.associations, 1);
    assert.equal(persisted.sale.vehicleEvents, 1); assert.equal(persisted.vehicleDays, 1); assert.equal(persisted.vehicleSources, 1);
    assert.equal(persisted.sale.audits, 1); assert.equal(persisted.driverAudit, 1); assert.equal(persisted.sale.productCommissions, 1);
  });

  const existingDutyDate = dateAdd(baseDate, 4);
  const establish = await createForm(staffLogin.jar, { saleDate: existingDutyDate, decision: "assign" });
  assert.ok(actionSuccess(await submit(staffLogin.jar, establish)));
  const priorDuty = await snapshot(establish.billNumber, employeeA, existingDutyDate);
  const existingOffVehicle = await createForm(staffLogin.jar, { saleDate: existingDutyDate, vehicle: vehicleB });
  await testCase("existing assigned driver day plus duty OFF and vehicle adds no driver/source commission", async () => {
    assert.ok(actionSuccess(await submit(staffLogin.jar, existingOffVehicle)));
    const after = await snapshot(existingOffVehicle.billNumber, employeeA, existingDutyDate);
    assert.deepEqual(after.driver, priorDuty.driver); assert.equal(after.assignments, 1);
    assert.equal(after.vehicleSources, 0); assert.equal(after.sale.associations, 1); assert.equal(after.driverAudit, priorDuty.driverAudit);
    assert.equal(after.sale.audits, 1);
  });

  const suggestedDate = dateAdd(baseDate, 5);
  const suggested = await createForm(staffLogin.jar, { saleDate: suggestedDate, decision: "suggested" });
  await testCase("eligible suggested intent creates assigned driver day and earning", async () => {
    assert.ok(actionSuccess(await submit(staffLogin.jar, suggested)));
    const result = await snapshot(suggested.billNumber, employeeA, suggestedDate);
    assert.equal(result.driver?.assigned, true); assert.equal(result.driver?.amount, "2050.00"); assert.equal(result.assignments, 1); assert.equal(result.driverAudit, 1);
  });

  const suggestedNoDate = dateAdd(baseDate, 6);
  const suggestedNo = await createForm(staffLogin.jar, { saleDate: suggestedNoDate, employeeId: employeeB, decision: "suggested" });
  await testCase("suggested intent without employee eligibility creates no assigned duty or earning", async () => {
    assert.ok(actionSuccess(await submit(staffLogin.jar, suggestedNo)));
    const result = await snapshot(suggestedNo.billNumber, employeeB, suggestedNoDate);
    assert.equal(result.driver, null); assert.equal(result.assignments, 0); assert.equal(result.sale.associations, 0); assert.equal(result.driverAudit, 0);
  });

  const declineDate = dateAdd(baseDate, 7);
  const decline = await createForm(staffLogin.jar, { saleDate: declineDate, decision: "decline" });
  await testCase("explicit decline without vehicle persists declined duty without commission", async () => {
    assert.ok(actionSuccess(await submit(staffLogin.jar, decline)));
    const result = await snapshot(decline.billNumber, employeeA, declineDate);
    assert.equal(result.driver?.assigned, false); assert.equal(result.driver?.amount, null); assert.equal(result.assignments, 0); assert.equal(result.driverAudit, 1);
  });
  const declineVehicleDate = dateAdd(baseDate, 8);
  const declineVehicle = await createForm(staffLogin.jar, { saleDate: declineVehicleDate, decision: "decline", vehicle: vehicleA });
  await testCase("explicit decline with vehicle rejects without any sale, duty, or receipt writes", async () => {
    const result = await submit(staffLogin.jar, declineVehicle); assert.equal(actionSuccess(result), false);
    assert.equal((await saleFor(declineVehicle.billNumber)), null);
    assert.equal((await db.query(`SELECT count(*)::int n FROM "SaleRegistrationSubmission" WHERE "actorId"=$1 AND "requestKey"=$2::uuid`, [staff.userId, declineVehicle.requestKey])).rows[0].n, 0);
    assert.equal((await snapshot(declineVehicle.billNumber, employeeA, declineVehicleDate)).driver, null);
  });

  const adminSale = await createForm(adminLogin.jar, { saleDate: dateAdd(baseDate, 9) });
  const staffSale = await createForm(staffLogin.jar, { saleDate: dateAdd(baseDate, 10) });
  await testCase("ADMIN and STAFF authenticated registration authorization both persist", async () => {
    assert.ok(actionSuccess(await submit(adminLogin.jar, adminSale))); assert.ok(actionSuccess(await submit(staffLogin.jar, staffSale)));
    assert.ok(await saleFor(adminSale.billNumber)); assert.ok(await saleFor(staffSale.billNumber));
    const unauthFixture = await createForm(staffLogin.jar, { saleDate: dateAdd(baseDate, 11) });
    await submit(new CookieJar(), unauthFixture);
    assert.equal(await saleFor(unauthFixture.billNumber), null);
    assert.equal((await db.query(`SELECT count(*)::int n FROM "SaleRegistrationSubmission" WHERE "actorId"=$1 AND "requestKey"=$2::uuid`, [staff.userId, unauthFixture.requestKey])).rows[0].n, 0);
  });

  const gateDate = dateAdd(baseDate, 12);
  await stopServer(); await startServer(false);
  const gateStaff = await signIn(staffName, "STAFF");
  const gateFixture = await createForm(gateStaff.jar, { saleDate: gateDate, vehicle: vehicleA });
  await testCase("gate-disabled vehicle-selected request rejects before business writes", async () => {
    const result = await submit(gateStaff.jar, gateFixture); assert.equal(actionSuccess(result), false);
    assert.equal(await saleFor(gateFixture.billNumber), null);
    assert.equal((await db.query(`SELECT count(*)::int n FROM "SaleRegistrationSubmission" WHERE "actorId"=$1 AND "requestKey"=$2::uuid`, [staff.userId, gateFixture.requestKey])).rows[0].n, 0);
  });
  await stopServer(); await startServer(true);
  const staffAgain = await signIn(staffName, "STAFF");

  const replay = await createForm(staffAgain.jar, { saleDate: dateAdd(baseDate, 13), decision: "assign", vehicle: vehicleB });
  await testCase("exact replay creates no additional business writes", async () => {
    assert.ok(actionSuccess(await submit(staffAgain.jar, replay)));
    const before = await snapshot(replay.billNumber, employeeA, replay.saleDate);
    assert.ok(actionSuccess(await submit(staffAgain.jar, replay)));
    assert.deepEqual(await snapshot(replay.billNumber, employeeA, replay.saleDate), before);
  });
  await testCase("conflicting receipt replay rejects changed payload without second sale", async () => {
    const altered = await createForm(staffAgain.jar, { saleDate: dateAdd(baseDate, 14), requestKey: replay.requestKey });
    const changed = await submit(staffAgain.jar, altered);
    assert.equal(actionSuccess(changed), false); assert.equal((await db.query(`SELECT count(*)::int n FROM "SaleRegistrationSubmission" WHERE "actorId"=$1 AND "requestKey"=$2::uuid`, [staff.userId, replay.requestKey])).rows[0].n, 1);
  });

  const deletionReplay = await createForm(staffAgain.jar, { saleDate: dateAdd(baseDate, 15) });
  await testCase("replay after eligible Sale deletion resolves from preserved null-sale receipt", async () => {
    const details = deletionReplay.entered;
    const totalCents = 100000; const monthlyCents = 25000;
    const planned = createInstallmentPlan({ totalCents, advanceCents: 0, monthlyCents,
      saleDate: new Date(`${deletionReplay.saleDate}T00:00:00.000Z`),
      firstInstallmentDate: new Date(`${dateAdd(deletionReplay.saleDate, 30)}T00:00:00.000Z`) });
    assert.equal(planned.success, true);
    const installments = planned.plan.installments.map(item => ({ number: item.installmentNumber,
      dueDate: item.dueDate.toISOString().slice(0, 10), amountCents: item.amountCents }));
    const digest = saleRegistrationPayloadDigest({
      billNumber: deletionReplay.billNumber,
      customer: { selectedCustomerId: null, fullName: details.fullName, address: details.address, nic: details.nic, mobile: details.mobile,
        additionalMobile: null, area: details.area, guarantorDetails: details.guarantorDetails, notes: "synthetic registration integration",
        updateCustomerProfile: false, profileApprovalActorId: null },
      salespersonId: employeeA, saleDate: deletionReplay.saleDate,
      items: [{ productId, productBrandId: null, quantity: 1, unitPriceCents: totalCents, lineTotalCents: totalCents }],
      totalCents, advanceCents: 0, monthlyCents, firstInstallmentDate: dateAdd(deletionReplay.saleDate, 30),
      installments, vehicleId: null, driverDecision: { supplied: false, value: null }, reviewedDriverRate: null,
      submittedDraft: { draftId: null, draftVersion: null },
    });
    const saleId = randomUUID(); const customerId = randomUUID();
    await db.query(`INSERT INTO "Customer"(id,"fullName",nic,mobile,"additionalMobile",address,area,"guarantorDetails","createdAt","updatedAt")
      VALUES($1,$2,$3,$4,NULL,$5,$6,$7,NOW(),NOW())`, [customerId, details.fullName, details.nic, details.mobile, details.address, details.area, details.guarantorDetails]);
    await db.query(`INSERT INTO "Sale"(id,"billNumber","customerId","salesEmployeeId","saleDate","totalAmount","advancePayment",status,"createdAt","updatedAt")
      VALUES($1,$2,$3,$4,$5::date,1000,0,'ACTIVE',NOW(),NOW())`, [saleId, deletionReplay.billNumber, customerId, employeeA, deletionReplay.saleDate]);
    await db.query(`INSERT INTO "SaleRegistrationSubmission"(id,"actorId","requestKey","payloadVersion","payloadDigest","originalSaleId","saleId")
      VALUES($1,$2,$3::uuid,$4,$5,$6,$6)`, [randomUUID(), staff.userId, deletionReplay.requestKey, saleRegistrationPayloadVersion, digest, saleId]);
    await db.query(`DELETE FROM "Sale" WHERE id=$1`, [saleId]);
    const receipt = (await db.query(`SELECT "originalSaleId","saleId" FROM "SaleRegistrationSubmission" WHERE "actorId"=$1 AND "requestKey"=$2::uuid`, [staff.userId, deletionReplay.requestKey])).rows[0];
    assert.equal(receipt.originalSaleId, saleId); assert.equal(receipt.saleId, null);
    const replayed = await submit(staffAgain.jar, deletionReplay); assert.equal(actionSuccess(replayed), false);
    assert.match(JSON.stringify(replayed.value), /registration-deleted|deleted/i);
  });

  const concurrentSame = await createForm(staffAgain.jar, { saleDate: dateAdd(baseDate, 16) });
  await testCase("concurrent identical requests commit one Sale and one receipt", async () => {
    const results = await Promise.all([submit(staffAgain.jar, concurrentSame), submit(staffAgain.jar, concurrentSame)]);
    assert.equal(results.filter(actionSuccess).length, 2);
    assert.equal((await db.query(`SELECT count(*)::int n FROM "Sale" WHERE "billNumber"=$1`, [concurrentSame.billNumber])).rows[0].n, 1);
    assert.equal((await db.query(`SELECT count(*)::int n FROM "SaleRegistrationSubmission" WHERE "actorId"=$1 AND "requestKey"=$2::uuid`, [staff.userId, concurrentSame.requestKey])).rows[0].n, 1);
  });

  const conflictingKey = randomUUID();
  const conflictA = await createForm(staffAgain.jar, { saleDate: dateAdd(baseDate, 17), requestKey: conflictingKey });
  const conflictB = await createForm(staffAgain.jar, { saleDate: dateAdd(baseDate, 17), requestKey: conflictingKey });
  await testCase("concurrent conflicting payloads for one request key commit exactly one", async () => {
    const results = await Promise.all([submit(staffAgain.jar, conflictA), submit(staffAgain.jar, conflictB)]);
    assert.equal(results.filter(actionSuccess).length, 1);
    assert.equal((await db.query(`SELECT count(*)::int n FROM "SaleRegistrationSubmission" WHERE "actorId"=$1 AND "requestKey"=$2::uuid`, [staff.userId, conflictingKey])).rows[0].n, 1);
  });

  const sameBill = String(++billSequence);
  const sameBillA = await createForm(staffAgain.jar, { billNumber: sameBill, saleDate: dateAdd(baseDate, 18) });
  const sameBillB = await createForm(staffAgain.jar, { billNumber: sameBill, saleDate: dateAdd(baseDate, 19) });
  await testCase("distinct request keys racing for one bill yield one sale and one rejection", async () => {
    const [a, b] = await Promise.all([submit(staffAgain.jar, sameBillA), submit(staffAgain.jar, sameBillB)]);
    assert.equal([a, b].filter(actionSuccess).length, 1);
    assert.equal((await db.query(`SELECT count(*)::int n FROM "Sale" WHERE "billNumber"=$1`, [sameBill])).rows[0].n, 1);
    assert.equal((await db.query(`SELECT count(*)::int n FROM "SaleRegistrationSubmission" WHERE "actorId"=$1 AND "requestKey"=ANY($2::uuid[])`, [staff.userId, [sameBillA.requestKey, sameBillB.requestKey]])).rows[0].n, 1);
  });

  async function injectedFailure(kind, dateOffset) {
    const fixture = await createForm(staffAgain.jar, { saleDate: dateAdd(baseDate, dateOffset), decision: "assign", vehicle: vehicleA });
    const before = await db.query(`SELECT (SELECT count(*) FROM "Sale") sales,(SELECT count(*) FROM "SaleItem") items,
      (SELECT count(*) FROM "InventoryMovement") movements,(SELECT count(*) FROM "Installment") installments,
      (SELECT count(*) FROM "EmployeeCommissionSource") commissions,(SELECT count(*) FROM "EmployeeDriverDay") drivers,
      (SELECT count(*) FROM "VehicleDriverDay") vehicleDays,(SELECT count(*) FROM "VehicleDriverSource") sources,
      (SELECT count(*) FROM "SaleVehicle") associations,(SELECT count(*) FROM "SaleVehicleEvent") events,
      (SELECT count(*) FROM "SaleRegistrationSubmission") receipts,(SELECT count(*) FROM "AuditLog") audits,
      (SELECT "stockQuantity" FROM "Product" WHERE id=$1) "productStock",
      (SELECT "knownInventoryCost"::text FROM "Product" WHERE id=$1) "knownInventoryCost",
      (SELECT "inventoryCostKnown" FROM "Product" WHERE id=$1) "inventoryCostKnown"`, [productId]);
    const table = { source: '"VehicleDriverSource"', event: '"SaleVehicleEvent"', audit: '"AuditLog"', receipt: '"SaleRegistrationSubmission"' }[kind];
    const fn = `registration_batch_b_reject_${kind}`;
    const body = kind === "audit"
      ? `IF NEW.action='SALE_VEHICLE_ASSOCIATION_ASSOCIATED' THEN RAISE EXCEPTION 'synthetic Batch B ${kind} failure'; END IF; RETURN NEW;`
      : `RAISE EXCEPTION 'synthetic Batch B ${kind} failure';`;
    await db.query(`CREATE FUNCTION ${fn}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN ${body} END $$;
      CREATE TRIGGER ${fn} BEFORE INSERT ON ${table} FOR EACH ROW EXECUTE FUNCTION ${fn}()`);
    try { const result = await submit(staffAgain.jar, fixture); assert.equal(actionSuccess(result), false); }
    finally { await db.query(`DROP TRIGGER ${fn} ON ${table}; DROP FUNCTION ${fn}()`); }
    const after = await db.query(`SELECT (SELECT count(*) FROM "Sale") sales,(SELECT count(*) FROM "SaleItem") items,
      (SELECT count(*) FROM "InventoryMovement") movements,(SELECT count(*) FROM "Installment") installments,
      (SELECT count(*) FROM "EmployeeCommissionSource") commissions,(SELECT count(*) FROM "EmployeeDriverDay") drivers,
      (SELECT count(*) FROM "VehicleDriverDay") vehicleDays,(SELECT count(*) FROM "VehicleDriverSource") sources,
      (SELECT count(*) FROM "SaleVehicle") associations,(SELECT count(*) FROM "SaleVehicleEvent") events,
      (SELECT count(*) FROM "SaleRegistrationSubmission") receipts,(SELECT count(*) FROM "AuditLog") audits,
      (SELECT "stockQuantity" FROM "Product" WHERE id=$1) "productStock",
      (SELECT "knownInventoryCost"::text FROM "Product" WHERE id=$1) "knownInventoryCost",
      (SELECT "inventoryCostKnown" FROM "Product" WHERE id=$1) "inventoryCostKnown"`, [productId]);
    assert.deepEqual(after.rows, before.rows, `${kind} failure leaked transaction writes or changed stock/cost state`);
  }
  await testCase("injected source failure rolls back the complete registration transaction", () => injectedFailure("source", 20));
  await testCase("injected event failure rolls back the complete registration transaction", () => injectedFailure("event", 21));
  await testCase("injected audit failure rolls back the complete registration transaction", () => injectedFailure("audit", 22));
  await testCase("injected receipt failure rolls back the complete registration transaction", () => injectedFailure("receipt", 23));

  console.log(`BATCH B RESULT ${caseCount} CASES PASSED, 0 FAILED`);
}

try {
  await main();
} finally {
  await stopServer();
  if (db._connected) await db.end();
}
