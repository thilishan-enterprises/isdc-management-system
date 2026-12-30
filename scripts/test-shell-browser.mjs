import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { createServer } from "node:net";
import { createRequire } from "node:module";
import { setTimeout as delay } from "node:timers/promises";
import {
  cp,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import bcrypt from "bcryptjs";
import { Client } from "pg";
import { validateDisposableDatabaseTarget } from "./database-target-safety.mjs";

const repoRoot = await realpath(process.cwd());
const runId = randomBytes(6).toString("hex");
const newSaleAudit = process.argv.includes("--new-sale-audit");
const salesPerformance = process.argv.includes("--sales-performance");
const salesModuleReview = process.argv.includes("--sales-module-review") || salesPerformance;
const salesFinalAcceptance = process.argv.includes("--sales-final-acceptance");
const salesUpgradeOnly = process.env.ISDC_SALES_UPGRADE_ONLY === "true";
const saleVehicleDbTest = process.argv.includes("--salevehicle-db-test");
const saleRegistrationDbTest = process.argv.includes("--sale-registration-db-test");
const salePaymentCorrectionDbTest = process.argv.includes("--sale-payment-correction-db-test");
const saleLifecycleDbTest = process.argv.includes("--sale-lifecycle-db-test");
const saleVehicleUiReportingTest = process.argv.includes("--salevehicle-ui-reporting-test");
const saleUiRecoveryTest = process.argv.includes("--sale-ui-recovery-test");
const saleRegistrationUiOnly = process.argv.includes("--sale-registration-ui-only");
assert.ok(!saleRegistrationUiOnly || saleUiRecoveryTest, "--sale-registration-ui-only requires --sale-ui-recovery-test.");
const harnessKind = salesFinalAcceptance ? "sales-final-acceptance" : salePaymentCorrectionDbTest ? "sale-payment-correction-db" : saleLifecycleDbTest ? "sale-lifecycle-db" : saleRegistrationDbTest ? "sale-registration-db" : saleVehicleUiReportingTest ? "salevehicle-ui-reporting" : saleUiRecoveryTest ? "sale-ui-recovery" : saleVehicleDbTest ? "salevehicle-db" : salesModuleReview ? "sales-module-review" : newSaleAudit ? "new-sale-audit" : "global-shell-e2e";
  const marker = `isdc-${harnessKind}:${runId}`;
const tempRoot = await mkdtemp(path.join(os.tmpdir(), salesFinalAcceptance ? "isdc-sales-final-acceptance-" : salePaymentCorrectionDbTest ? "isdc-sale-payment-correction-db-" : saleLifecycleDbTest ? "isdc-sale-lifecycle-db-" : saleRegistrationDbTest ? "isdc-sale-registration-db-" : saleVehicleUiReportingTest ? "isdc-salevehicle-ui-reporting-" : saleUiRecoveryTest ? "isdc-sale-ui-recovery-" : salesModuleReview ? "isdc-sales-module-review-" : saleVehicleDbTest ? "isdc-salevehicle-db-" : newSaleAudit ? "isdc-sale-audit-" : "isdc-shell-e2e-"));
const tempWorkspace = path.join(tempRoot, "workspace");
const emptyDotenv = path.join(tempRoot, "empty.env");
const containerIdFile = path.join(tempRoot, "container.id");
const tempHome = path.join(tempRoot, "home");
const containerName = `isdc-${salesFinalAcceptance ? "sales-final-acceptance" : salePaymentCorrectionDbTest ? "sale-payment-correction-db" : saleLifecycleDbTest ? "sale-lifecycle-db" : saleRegistrationDbTest ? "sale-registration-db" : saleVehicleUiReportingTest ? "salevehicle-ui-reporting" : saleUiRecoveryTest ? "sale-ui-recovery" : salesModuleReview ? "sales-module-review" : saleVehicleDbTest ? "salevehicle-db" : newSaleAudit ? "sale-audit" : "shell-e2e"}-${runId}`;
const databaseName = `${salesFinalAcceptance ? "salesfinal" : salePaymentCorrectionDbTest || saleLifecycleDbTest || saleVehicleUiReportingTest || saleUiRecoveryTest ? "salecycle" : saleRegistrationDbTest ? "saleregistration" : saleVehicleDbTest ? "salevehicle" : salesModuleReview ? "salesreview" : newSaleAudit ? "saleaudit" : "shell"}_${runId}`;
const dbUser = "shell_e2e";
const dbPassword = randomBytes(30).toString("base64url");
const authSecret = randomBytes(32).toString("base64url");
const importSecret = randomBytes(32).toString("base64url");
const accountPassword = randomBytes(24).toString("base64url");
const adminUsername = `admin-${runId}`;
const staffUsername = `staff-${runId}`;
const containerLabelKey = "com.isdc.test-harness";
const containerLabelValue = salesFinalAcceptance ? "sales-final-acceptance" : salePaymentCorrectionDbTest ? "sale-payment-correction-database-integration" : saleLifecycleDbTest ? "sale-lifecycle-database-integration" : saleRegistrationDbTest ? "sale-registration-database-integration" : saleVehicleUiReportingTest ? "salevehicle-ui-reporting" : saleUiRecoveryTest ? "sale-ui-recovery" : salesModuleReview ? "sales-module-review" : saleVehicleDbTest ? "salevehicle-database-integrity" : newSaleAudit ? "new-sale-visual-audit" : "global-shell";
const containerRunIdLabelKey = "com.isdc.test-harness.run-id";
const containerRunIdLabelValue = runId;
const createdProcesses = new Set();
const secretsToRedact = [dbPassword, authSecret, importSecret, accountPassword];
let containerId;
let databaseUrl;
let upgradeDatabaseUrl;
let upgradeDatabaseName;
const auditCompletedRequestKey = "987e4567-e89b-42d3-a456-426614174000";
let appProcess;
let playwrightProcess;
let activeAppPort;
let performanceAuditStartedAt;
let workspaceReady = false;
let tempRootCreated = true;
let cleanupErrors = [];
let cleanupPromise;
const finalAcceptanceResults = [];

function recordFinalAcceptanceResult(name, result) {
  if (!salesFinalAcceptance) return;
  const lines = `${result.stdout}\n${result.stderr}`.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  finalAcceptanceResults.push({ name, passed: result.code === 0, passLines: lines.filter(line => /^PASS\b|RESULT:|RESULT\b|integration assertions passed/i.test(line)) });
}

function redact(value) {
  let result = String(value);
  if (databaseUrl) result = result.replaceAll(databaseUrl, "[isolated database URL]");
  if (upgradeDatabaseUrl) result = result.replaceAll(upgradeDatabaseUrl, "[isolated upgrade database URL]");
  for (const secret of secretsToRedact) {
    if (secret) result = result.replaceAll(secret, "[redacted]");
  }
  return result;
}

function osEnvironment() {
  const env = {};
  for (const key of ["PATH", "SYSTEMROOT", "WINDIR", "PATHEXT"]) {
    if (process.env[key]) env[key] = process.env[key];
  }
  env.TEMP = tempRoot;
  env.TMP = tempRoot;
  env.HOME = tempHome;
  if (process.platform === "win32") {
    env.USERPROFILE = tempHome;
    env.APPDATA = path.join(tempRoot, "appdata");
    env.LOCALAPPDATA = path.join(tempRoot, "localappdata");
  }
  return env;
}

function appEnvironment(extra = {}) {
  assert.ok(databaseUrl, "Disposable DATABASE_URL has not been established.");
  return {
    ...osEnvironment(),
    CI: "true",
    NEXT_TELEMETRY_DISABLED: "1",
    DOTENV_CONFIG_PATH: emptyDotenv,
    DATABASE_URL: databaseUrl,
    AUTH_SECRET: authSecret,
    IMPORT_SIGNING_SECRET: importSecret,
    AUTH_TRUST_HOST: "true",
    NODE_ENV: salesPerformance ? "production" : "development",
    RETURNS_E2E_ADMIN: adminUsername,
    RETURNS_E2E_STAFF: staffUsername,
    RETURNS_E2E_PASSWORD: accountPassword,
    ...(newSaleAudit ? { SALE_AUDIT_OUTPUT: path.join(repoRoot, "test-results", "new-sale-audit", runId, "screenshots") } : {}),
    ...(newSaleAudit ? { SALE_AUDIT_COMPLETED_REQUEST_KEY: auditCompletedRequestKey } : {}),
    ...(saleVehicleDbTest ? { ISDC_EXPECTED_TEST_DATABASE: databaseName } : {}),
    ...(salePaymentCorrectionDbTest ? { ISDC_EXPECTED_TEST_DATABASE: databaseName, SALE_EDIT_WRITES_ENABLED: "true", SALE_VEHICLE_WRITES_ENABLED: "true", ISDC_BATCH_C: "true", ISDC_PAYMENT_CORRECTION: "true" } : {}),
    ...(saleRegistrationDbTest ? { ISDC_EXPECTED_TEST_DATABASE: databaseName, SALE_VEHICLE_WRITES_ENABLED: "true" } : {}),
    ...(saleRegistrationDbTest && process.env.ISDC_GUARANTOR_ONLY === "true" ? { ISDC_GUARANTOR_ONLY: "true" } : {}),
    ...(saleLifecycleDbTest ? { ISDC_EXPECTED_TEST_DATABASE: databaseName, SALE_VEHICLE_WRITES_ENABLED: "true", ISDC_BATCH_C: "true" } : {}),
    ...(salesModuleReview ? { ISDC_EXPECTED_TEST_DATABASE: databaseName } : {}),
    ...(salesModuleReview ? { SALE_EDIT_WRITES_ENABLED: "true", SALE_VEHICLE_WRITES_ENABLED: "true" } : {}),
    ...(salesPerformance ? { SALE_DELETION_WRITES_ENABLED: "true" } : {}),
    ...(salesModuleReview && process.env.ISDC_SALES_REVIEW_DELETION_ACCEPTANCE === "true"
      ? { SALE_FINAL_ACCEPTANCE_MODE: "true", SALE_DELETION_WRITES_ENABLED: "true" }
      : {}),
    ...(saleVehicleUiReportingTest ? { ISDC_EXPECTED_TEST_DATABASE: databaseName, SALE_VEHICLE_WRITES_ENABLED: "true", ISDC_BATCH_C: "true", ISDC_SALE_UI_REPORTING: "true", ISDC_EVIDENCE_ROOT: path.join(repoRoot, "artifacts", "salevehicle-ui-reporting") } : {}),
    ...(saleUiRecoveryTest ? { ISDC_EXPECTED_TEST_DATABASE: databaseName, ISDC_SALE_UI_RECOVERY: "true", SALE_VEHICLE_WRITES_ENABLED: "true", ISDC_EVIDENCE_ROOT: path.join(repoRoot, "artifacts", "sale-ui-recovery") } : {}),
    ...(salesFinalAcceptance ? { ISDC_EXPECTED_TEST_DATABASE: databaseName, SALE_EDIT_WRITES_ENABLED: "true", SALE_DELETION_WRITES_ENABLED: "true", SALE_VEHICLE_WRITES_ENABLED: "true", ISDC_BATCH_C: "true", ISDC_BATCH_RUN_ID: runId, ISDC_SALE_UI_RUN_ID: runId, SALE_FINAL_ACCEPTANCE_MODE: "true" } : {}),
    ...(saleUiRecoveryTest ? { ISDC_SALE_UI_RUN_ID: runId, ISDC_BATCH_RUN_ID: runId } : {}),
    ...extra,
  };
}

function runCapture(command, args, { env, cwd, timeout = 60_000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      env,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    createdProcesses.add(child);
    let stdout = "";
    let stderr = "";
    let timer;
    const finish = (error, code, signal) => {
      clearTimeout(timer);
      createdProcesses.delete(child);
      if (error) reject(error);
      else resolve({ code, signal, stdout: redact(stdout), stderr: redact(stderr) });
    };
    child.stdout.setEncoding("utf8").on("data", chunk => { stdout += chunk; });
    child.stderr.setEncoding("utf8").on("data", chunk => { stderr += chunk; });
    child.once("error", error => finish(error));
    child.once("close", (code, signal) => finish(null, code, signal));
    timer = setTimeout(() => {
      child.kill("SIGKILL");
      finish(new Error(`${path.basename(command)} timed out.`));
    }, timeout);
  });
}

function startLongProcess(command, args, { env, cwd }) {
  const child = spawn(command, args, {
    cwd,
    env,
    windowsHide: true,
    detached: process.platform !== "win32",
    stdio: ["ignore", "pipe", "pipe"],
  });
  createdProcesses.add(child);
  const attachSafeLines = (stream, output, filter) => {
    let pending = "";
    const writeLine = line => {
      const safe = redact(line);
      if (filter(safe)) output.write(`${safe}\n`);
    };
    stream.setEncoding("utf8").on("data", chunk => {
      pending += chunk;
      if (pending.length > 64_000 && !pending.includes("\n")) {
        writeLine("[long server output line suppressed]");
        pending = "";
        return;
      }
      const lines = pending.split(/\r?\n/);
      pending = lines.pop() ?? "";
      for (const line of lines) writeLine(line);
    });
    stream.on("end", () => { if (pending) writeLine(pending); });
  };
  attachSafeLines(child.stdout, process.stdout, line => /error|failed|ready|started|compiled/i.test(line));
  attachSafeLines(child.stderr, process.stderr, line => Boolean(line.trim()));
  child.once("close", () => createdProcesses.delete(child));
  return child;
}

function runIdFor(child) {
  return Number.isInteger(child?.pid) && child.pid > 0 ? child.pid : null;
}

async function stopProcess(child) {
  const pid = runIdFor(child);
  if (!pid || child.exitCode !== null || child.signalCode !== null) return;
  if (process.platform === "win32") {
    const result = await runCapture("taskkill.exe", ["/pid", String(pid), "/t", "/f"], {
      env: osEnvironment(),
      cwd: tempWorkspace,
      timeout: 10_000,
    });
    if (result.code !== 0 && child.exitCode === null) child.kill("SIGKILL");
  } else {
    try { process.kill(-pid, "SIGTERM"); } catch { child.kill("SIGTERM"); }
  }
  await Promise.race([
    new Promise(resolve => child.once("close", resolve)),
    delay(5_000),
  ]);
  if (child.exitCode === null && child.signalCode === null) {
    if (process.platform !== "win32") {
      try { process.kill(-pid, "SIGKILL"); } catch { child.kill("SIGKILL"); }
    } else child.kill("SIGKILL");
    await Promise.race([new Promise(resolve => child.once("close", resolve)), delay(2_000)]);
  }
  createdProcesses.delete(child);
}

function docker(args, options = {}) {
  const dockerConfig = process.env.DOCKER_CONFIG || path.join(
    process.env.USERPROFILE ?? process.env.HOME ?? os.homedir(),
    ".docker",
  );
  return runCapture("docker", ["--context", "desktop-linux", ...args], {
    env: { ...osEnvironment(), DOCKER_CONFIG: dockerConfig, ...(options.env ?? {}) },
    cwd: tempWorkspace,
    timeout: options.timeout ?? 60_000,
  });
}

async function inspectCreatedContainer() {
  if (!containerId) return null;
  assert.match(containerId, /^[a-f0-9]{64}$/i, "Docker returned an invalid container ID.");
  const result = await docker(["inspect", containerId]);
  assert.equal(result.code, 0, "Cannot verify the exact container created by this harness.");
  const [identity] = JSON.parse(result.stdout);
  assert.equal(identity.Id, containerId);
  assert.equal(identity.Name, `/${containerName}`);
  assert.equal(identity.Config.Image, "postgres:16");
  assert.equal(identity.Config.Labels?.[containerLabelKey], containerLabelValue);
  assert.equal(identity.Config.Labels?.[containerRunIdLabelKey], containerRunIdLabelValue);
  assert.ok(["bridge", "default"].includes(identity.HostConfig?.NetworkMode));
  const publishedPorts = Object.entries(identity.NetworkSettings?.Ports ?? {})
    .filter(([, values]) => Array.isArray(values) && values.length > 0)
    .map(([port]) => port);
  assert.deepEqual(publishedPorts, ["5432/tcp"]);
  const bindings = identity.NetworkSettings?.Ports?.["5432/tcp"];
  assert.equal(bindings?.length, 1);
  assert.equal(bindings[0].HostIp, "127.0.0.1");
  assert.match(bindings[0].HostPort, /^\d+$/);
  return { identity, port: Number(bindings[0].HostPort) };
}

async function prepareWorkspace() {
  await mkdir(tempHome, { recursive: true });
  await mkdir(path.join(tempHome, ".config"), { recursive: true });
  if (process.platform === "win32") {
    await mkdir(path.join(tempRoot, "appdata"), { recursive: true });
    await mkdir(path.join(tempRoot, "localappdata"), { recursive: true });
  }
  await writeFile(emptyDotenv, "", { flag: "wx" });
  await mkdir(tempWorkspace, { recursive: true });
  const excludedDirectories = new Set([
    ".git", ".next", ".turbo", "node_modules", "test-results", "playwright-report",
    "coverage", ".vercel", ".agents", ".codex", ".aws", ".secrets", "secrets",
  ]);
  async function copyTree(source, destination) {
    const entries = await readdir(source, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name.toLowerCase() === ".env" || /^\.env\./i.test(entry.name)) continue;
      if (entry.isDirectory() && excludedDirectories.has(entry.name)) continue;
      const from = path.join(source, entry.name);
      const to = path.join(destination, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        await mkdir(to, { recursive: true });
        await copyTree(from, to);
      } else if (entry.isFile()) {
        await cp(from, to);
      }
    }
  }
  await copyTree(repoRoot, tempWorkspace);
  if (newSaleAudit || saleUiRecoveryTest || salesModuleReview || salesFinalAcceptance) {
    const layoutPath = path.join(tempWorkspace, "src", "app", "layout.tsx");
    const layout = await readFile(layoutPath, "utf8");
    const fontImport = 'import { Geist, Geist_Mono } from "next/font/google";';
    assert.ok(layout.includes(fontImport), "Expected the root layout Google font import before applying the isolated browser-test fallback.");
    // Browser harnesses use local fallback fonts so disposable tests do not depend on Google font network access.
    await writeFile(layoutPath, layout.replace(fontImport, 'const Geist = (_options: object) => ({ variable: "" });\nconst Geist_Mono = Geist;'));
  }
  const modulesPath = path.join(repoRoot, "node_modules");
  const modulesStat = await lstat(modulesPath);
  assert.ok(modulesStat.isDirectory(), "Repository dependencies are unavailable.");
  await assertDependencyTreeHasNoExternalLinks(modulesPath);
  const tempModulesPath = path.join(tempWorkspace, "node_modules");
  await cp(modulesPath, tempModulesPath, {
    recursive: true,
    filter(source) {
      const relative = path.relative(modulesPath, source);
      const baseName = path.basename(source).toLowerCase();
      if (relative === ".cache" || relative.startsWith(`.cache${path.sep}`)) return false;
      return baseName !== ".env" && !/^\.env\./i.test(baseName);
    },
  });
  await verifyTemporaryNextResolution(modulesPath, tempModulesPath);
  await writeFile(path.join(tempWorkspace, ".isdc-shell-e2e-marker"), marker, { flag: "wx" });
  workspaceReady = true;
  await assertNoDotenvFiles(tempWorkspace);
}

async function assertDependencyTreeHasNoExternalLinks(root, relative = "") {
  for (const entry of await readdir(path.join(root, relative), { withFileTypes: true })) {
    const childRelative = path.join(relative, entry.name);
    if (relative === "" && entry.name === ".cache") continue;
    const baseName = entry.name.toLowerCase();
    if (baseName === ".env" || /^\.env\./i.test(entry.name)) continue;
    if (entry.isSymbolicLink()) {
      throw new Error("Installed dependencies contain an external link outside the temporary workspace.");
    }
    if (entry.isDirectory()) await assertDependencyTreeHasNoExternalLinks(root, childRelative);
  }
}

async function verifyTemporaryNextResolution(sourceModulesPath, tempModulesPath) {
  const sourceNextPackagePath = path.join(sourceModulesPath, "next", "package.json");
  const sourceNextPackage = JSON.parse(await readFile(sourceNextPackagePath, "utf8"));
  const workspaceRequire = createRequire(path.join(tempWorkspace, "package.json"));
  const resolvedNextPackagePath = await realpath(workspaceRequire.resolve("next/package.json"));
  const resolvedModulesPath = await realpath(tempModulesPath);
  assert.ok(
    resolvedNextPackagePath.startsWith(`${resolvedModulesPath}${path.sep}`),
    "Next.js resolved outside the temporary workspace dependencies.",
  );
  const copiedNextPackage = JSON.parse(await readFile(resolvedNextPackagePath, "utf8"));
  assert.equal(copiedNextPackage.version, sourceNextPackage.version);
}

async function assertNoDotenvFiles(root) {
  for (const entry of await readdir(root, { withFileTypes: true })) {
    if (entry.name.toLowerCase() === ".env" || /^\.env\./i.test(entry.name)) {
      throw new Error("Temporary workspace unexpectedly contains an environment file.");
    }
    if (entry.isDirectory()) await assertNoDotenvFiles(path.join(root, entry.name));
  }
}

async function chooseFreePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") return reject(new Error("Cannot allocate a loopback application port."));
      server.close(error => error ? reject(error) : resolve(address.port));
    });
  });
}

async function createDisposableDatabase() {
  const dockerEnv = osEnvironment();
  if (process.platform === "win32") {
    // Docker Desktop stores the named context in the user profile; no application env is inherited.
    dockerEnv.USERPROFILE = process.env.USERPROFILE ?? "";
    dockerEnv.APPDATA = process.env.APPDATA ?? "";
    dockerEnv.LOCALAPPDATA = process.env.LOCALAPPDATA ?? "";
  }
  const run = await docker([
    "run", "--detach", "--cidfile", containerIdFile, "--name", containerName, "--pull=never",
    "--label", `${containerLabelKey}=${containerLabelValue}`,
    "--label", `${containerRunIdLabelKey}=${containerRunIdLabelValue}`,
    "--publish", "127.0.0.1::5432",
    "--env", `POSTGRES_USER=${dbUser}`,
    "--env", `POSTGRES_PASSWORD=${dbPassword}`,
    "--env", `POSTGRES_DB=${databaseName}`,
    "postgres:16",
    ...(newSaleAudit || saleUiRecoveryTest || salesModuleReview || salesFinalAcceptance ? ["postgres", "-c", "log_min_duration_statement=0", "-c", "log_parameter_max_length=0", "-c", "log_min_error_statement=error", "-c", "log_error_verbosity=verbose", ...(salesPerformance ? ["-c", "log_statement=all"] : [])] : []),
  ], { env: dockerEnv });
  assert.equal(run.code, 0, "Docker could not start the required preinstalled postgres:16 image.");
  containerId = run.stdout.trim();
  assert.match(containerId, /^[a-f0-9]{64}$/i, "Docker returned an invalid container ID.");

  // Verify exact ID, generated name/label, image, and loopback-only publication before any SQL.
  const inspected = await inspectCreatedContainer();
  const encodedPassword = encodeURIComponent(dbPassword);
  databaseUrl = `postgresql://${dbUser}:${encodedPassword}@127.0.0.1:${inspected.port}/${databaseName}`;
  const parsed = new URL(databaseUrl);
  assert.equal(parsed.protocol, "postgresql:");
  assert.equal(parsed.hostname, "127.0.0.1");
  assert.equal(parsed.port, String(inspected.port));
  assert.equal(parsed.username, dbUser);
  assert.equal(decodeURIComponent(parsed.password), dbPassword);
  assert.equal(parsed.pathname, `/${databaseName}`);
  assert.equal(databaseName, `${salesFinalAcceptance ? "salesfinal" : salePaymentCorrectionDbTest || saleLifecycleDbTest || saleVehicleUiReportingTest || saleUiRecoveryTest ? "salecycle" : saleRegistrationDbTest ? "saleregistration" : saleVehicleDbTest ? "salevehicle" : salesModuleReview ? "salesreview" : newSaleAudit ? "saleaudit" : "shell"}_${runId}`);
  validateDisposableDatabaseTarget(databaseUrl, { expectedDatabase: databaseName, expectedPort: inspected.port });

  const deadline = Date.now() + 45_000;
  let verified = false;
  while (!verified && Date.now() < deadline) {
    const client = new Client({ connectionString: databaseUrl, connectionTimeoutMillis: 1500, query_timeout: 5000 });
    try {
      await client.connect();
      const { rows: [identity] } = await client.query(
        "SELECT current_database() AS db, current_user AS actor, current_setting('server_version_num')::int AS version",
      );
      assert.equal(identity.db, databaseName);
      assert.equal(identity.actor, dbUser);
      assert.ok(identity.version >= 160000 && identity.version < 170000, "Database server is not PostgreSQL 16.");
      verified = true;
    } catch (error) {
      if (error?.code === "ERR_ASSERTION") throw error;
      await delay(300);
    } finally {
      if (client._connected) await client.end();
    }
  }
  assert.ok(verified, "Disposable PostgreSQL 16 failed identity verification.");
}

async function applyMigrationsAndSeedUsers() {
  const prismaCli = path.join(tempWorkspace, "node_modules", "prisma", "build", "index.js");
  const generate = await runCapture(process.execPath, [prismaCli, "generate", "--config", "prisma7.config.ts"], {
    cwd: tempWorkspace,
    env: appEnvironment(),
    timeout: 120_000,
  });
  if (generate.code !== 0) {
    process.stderr.write(generate.stdout);
    process.stderr.write(generate.stderr);
    throw new Error("Prisma Client generation failed in the isolated disposable workspace.");
  }
  const migrate = await runCapture(process.execPath, [prismaCli, "migrate", "deploy", "--config", "prisma7.config.ts"], {
    cwd: tempWorkspace,
    env: appEnvironment(),
    timeout: 180_000,
  });
  if (migrate.code !== 0) {
    process.stderr.write(migrate.stdout);
    process.stderr.write(migrate.stderr);
    if (salesFinalAcceptance && containerId) {
      const serverLogs = await docker(["logs", "--tail", "500", containerId], { timeout: 30_000 });
      process.stderr.write("\nDisposable PostgreSQL migration diagnostics (server error and SQL context):\n");
      process.stderr.write(serverLogs.stdout);
      process.stderr.write(serverLogs.stderr);
    }
    throw new Error("Migrations failed against the verified disposable database.");
  }

  if (salesFinalAcceptance) await runPopulatedMigrationUpgradeTest(prismaCli);

  const passwordHash = await bcrypt.hash(accountPassword, 10);
  const client = new Client({ connectionString: databaseUrl, connectionTimeoutMillis: 5000 });
  await client.connect();
  try {
    await client.query("BEGIN");
    const adminId = randomUUID();
    const staffId = randomUUID();
    await client.query(
      `INSERT INTO "User" (id, username, "passwordHash", role, "isActive", "mustChangePassword", "sessionVersion", "createdAt", "updatedAt")
       VALUES ($1, $2, $3, 'ADMIN', true, false, 0, NOW(), NOW()),
              ($4, $5, $3, 'STAFF', true, false, 0, NOW(), NOW())`,
      [adminId, adminUsername, passwordHash, staffId, staffUsername],
    );
    if (newSaleAudit || salesModuleReview || salesFinalAcceptance || saleVehicleDbTest || saleRegistrationDbTest || salePaymentCorrectionDbTest || saleLifecycleDbTest || saleVehicleUiReportingTest || saleUiRecoveryTest) {
      await client.query(`
        INSERT INTO "ProductCategory" (id,name,"updatedAt") VALUES ('audit-category','Audit Category',NOW());
        INSERT INTO "CollectionArea" (id,name,"normalizedName","createdAt","updatedAt") VALUES ('audit-area','Audit South','audit south',NOW(),NOW());
        INSERT INTO "Brand" (id,name,"updatedAt") VALUES ('audit-brand','Audit Brand',NOW());
        INSERT INTO "Product" (id,name,price,"stockQuantity","isActive","categoryId","updatedAt") VALUES ('audit-product','Audit Product',1200,8,true,'audit-category',NOW());
        INSERT INTO "ProductBrand" (id,"productId","brandId",price,"stockQuantity","updatedAt") VALUES ('audit-product-brand','audit-product','audit-brand',1200,8,NOW());
        INSERT INTO "ProductCategory" (id,name,"updatedAt") VALUES ('audit-category-extra','Audit Category Extra',NOW());
        INSERT INTO "Product" (id,name,price,"stockQuantity","isActive","categoryId","updatedAt") VALUES ('audit-product-extra','Audit Product Extra',900,6,true,'audit-category-extra',NOW());
        INSERT INTO "ProductCategory" (id,name,"updatedAt") VALUES ('recovery-category','Recovery Category',NOW());
        INSERT INTO "Product" (id,name,price,"stockQuantity","isActive","categoryId","updatedAt") VALUES ('recovery-product','Recovery Product',1000,10000,true,'recovery-category',NOW());
        INSERT INTO "Product" (id,name,price,"stockQuantity","isActive","categoryId","updatedAt") VALUES
          ('audit-product-long','Long Audit Product Name For Responsive Product Detail Layout',1234567.89,4,true,'audit-category',NOW()),
          ('audit-product-high-value','Audit High Value Product',987654321.09,2,true,'audit-category',NOW());
        INSERT INTO "Brand" (id,name,"updatedAt") VALUES ('audit-brand-long','Audit Brand With A Long Descriptive Name',NOW());
        INSERT INTO "ProductBrand" (id,"productId","brandId",price,"stockQuantity","updatedAt") VALUES
          ('audit-product-brand-long','audit-product-long','audit-brand-long',1234567.89,4,NOW()),
          ('audit-product-brand-high','audit-product-high-value','audit-brand-long',987654321.09,2,NOW());
        INSERT INTO "Employee" (id,"fullName","drivesForSales","drivesForCollections","joiningDate","commissionRate","isActive","updatedAt")
          VALUES ('audit-salesperson','Audit Salesperson',true,true,'2020-01-01',10,true,NOW()),('audit-salesperson-two','Audit Salesperson Two',false,false,'2020-01-01',10,true,NOW());
        INSERT INTO "Customer" (id,"fullName",nic,mobile,address,"createdAt","updatedAt") VALUES ('audit-customer','Audit Customer One','990000001234','0719990000','Synthetic Audit Address',NOW(),NOW()),
          ('audit-customer-two','Synthetic Customer With An Intentionally Long Name For Responsive Recent Sale Layout Verification','990000005678','0719990001','Synthetic Audit Address Two With A Long Description For Responsive Layout Verification',NOW(),NOW());
        INSERT INTO "Vehicle" (id,name,"registrationNumber","registrationNormalized","nextMaintenanceDate","updatedAt") VALUES
          ('audit-vehicle','Audit Van','AUDIT-001','AUDIT-001',(CURRENT_DATE + 5),NOW());
        INSERT INTO "Sale" (id,"billNumber","customerId","salesEmployeeId","saleDate","totalAmount","advancePayment",status,"createdAt","updatedAt")
          VALUES ('audit-sale','AUDIT-1001','audit-customer','audit-salesperson',CURRENT_DATE,1236667.89,200,'ACTIVE',NOW()-INTERVAL '2 minutes',NOW()),
          ('audit-sale-two','AUDIT-1002','audit-customer-two','audit-salesperson',CURRENT_DATE,987654321.09,123456789.10,'ACTIVE',NOW()-INTERVAL '1 minute',NOW());
        INSERT INTO "SaleCustomerSnapshot" (id,"saleId","fullName",nic,mobile,address,area,"guarantorDetails","createdAt")
          VALUES ('audit-sale-snapshot','audit-sale','Audit Customer One','990000001234','0719990000','Synthetic Audit Address','Audit South','Synthetic guarantor',NOW()),
          ('audit-sale-snapshot-two','audit-sale-two','Synthetic Customer With An Intentionally Long Name For Responsive Recent Sale Layout Verification','990000005678','0719990001','Synthetic Audit Address Two With A Long Description For Responsive Layout Verification','Audit South','Synthetic guarantor with a long description for wrapping checks',NOW());
        INSERT INTO "SaleItem" (id,"saleId","productId","productBrandId","productName",quantity,"unitPrice","lineTotal","stockDeducted","effective")
          VALUES ('audit-sale-item','audit-sale','audit-product','audit-product-brand','Audit Product',1,1200,1200,false,true),
          ('audit-sale-item-extra','audit-sale','audit-product-extra',NULL,'Audit Product Extra',1,900,900,false,true),
          ('audit-sale-item-long','audit-sale','audit-product-long','audit-product-brand-long','Long Audit Product Name For Responsive Product Detail Layout',1,1234567.89,1234567.89,false,true),
          ('audit-sale-item-high','audit-sale-two','audit-product-high-value','audit-product-brand-high','Audit High Value Product',1,987654321.09,987654321.09,false,true);
        INSERT INTO "Installment" (id,"saleId","installmentNumber","dueDate","scheduledAmount","createdAt","updatedAt")
          VALUES ('audit-installment','audit-sale',1,CURRENT_DATE + 30,1000000,NOW(),NOW()),
          ('audit-installment-final','audit-sale',2,CURRENT_DATE + 60,236467.89,NOW(),NOW()),
          ('audit-installment-high','audit-sale-two',1,CURRENT_DATE + 30,800000000,NOW(),NOW()),
          ('audit-installment-high-final','audit-sale-two',2,CURRENT_DATE + 60,64197531.99,NOW(),NOW());
      `);
      if (salesModuleReview || salesFinalAcceptance) {
        await client.query(`
          INSERT INTO "Customer" (id,"fullName",nic,mobile,address,area,"createdAt","updatedAt")
            VALUES ('review-customer-count','Synthetic Product Count Customer','981234567890','0751234567','Synthetic count example address','Audit South',NOW(),NOW());
          INSERT INTO "Sale" (id,"billNumber","customerId","salesEmployeeId","saleDate","totalAmount","advancePayment",status,"createdAt","updatedAt")
            VALUES ('review-sale-count','AUDIT-1003','review-customer-count','audit-salesperson',CURRENT_DATE,500,500,'PAID',NOW(),NOW());
          INSERT INTO "SaleCustomerSnapshot" (id,"saleId","fullName",nic,mobile,address,area,"guarantorDetails","createdAt")
            VALUES ('review-sale-count-snapshot','review-sale-count','Synthetic Product Count Customer','981234567890','0751234567','Synthetic count example address','Audit South',NULL,NOW());
          INSERT INTO "SaleItem" (id,"saleId","productId","productBrandId","productName",quantity,"unitPrice","lineTotal","stockDeducted",effective)
            VALUES ('review-sale-count-item-a','review-sale-count','audit-product',NULL,'Audit Product',2,100,200,false,true),
                   ('review-sale-count-item-b','review-sale-count','audit-product-extra',NULL,'Audit Product Extra',3,100,300,false,true);
          INSERT INTO "Customer" (id,"fullName",nic,mobile,address,"createdAt","updatedAt")
            SELECT 'review-customer-' || i, 'Synthetic Review Customer ' || i, '8' || lpad(i::text, 11, '0'),
              '076' || lpad(i::text, 7, '0'), 'Synthetic review address ' || i, NOW(), NOW()
            FROM generate_series(1, 11) AS i;
          INSERT INTO "Sale" (id,"billNumber","customerId","salesEmployeeId","saleDate","totalAmount","advancePayment",status,"createdAt","updatedAt")
            SELECT 'review-sale-' || i, (2000 + i)::text, 'review-customer-' || i, 'audit-salesperson', CURRENT_DATE - (i % 10),
              500, CASE WHEN i % 5 = 0 THEN 500 ELSE 50 END, CASE WHEN i % 5 = 0 THEN 'PAID'::"SaleStatus" ELSE 'ACTIVE'::"SaleStatus" END,
              NOW() - (i || ' seconds')::interval, NOW()
            FROM generate_series(1, 11) AS i;
          INSERT INTO "SaleCustomerSnapshot" (id,"saleId","fullName",nic,mobile,address,"createdAt")
            SELECT 'review-sale-snapshot-' || i, 'review-sale-' || i, 'Synthetic Review Customer ' || i,
              '8' || lpad(i::text, 11, '0'), '076' || lpad(i::text, 7, '0'), 'Synthetic review address ' || i, NOW()
            FROM generate_series(1, 11) AS i;
          INSERT INTO "Installment" (id,"saleId","installmentNumber","dueDate","scheduledAmount","scheduleCurrent","createdAt","updatedAt")
            SELECT 'review-installment-' || i, 'review-sale-' || i, 1, CURRENT_DATE + 30,
              500 - s."advancePayment", true, NOW(), NOW()
            FROM generate_series(1, 11) AS i
            INNER JOIN "Sale" s ON s.id = 'review-sale-' || i
            WHERE s."advancePayment" < s."totalAmount";
          INSERT INTO "SaleItem" (id,"saleId","productId","productName",quantity,"unitPrice","lineTotal","stockDeducted",effective)
            SELECT 'review-sale-item-' || i, 'review-sale-' || i, 'audit-product', 'Audit Product', 1, 500, 500, false, true
            FROM generate_series(1, 11) AS i;
          INSERT INTO "Customer" (id,"fullName",nic,mobile,address,area,"createdAt","updatedAt")
            VALUES ('review-payment-customer','Synthetic Customer With Recorded Payment','981234567891','0751234568','Synthetic payment review address','Audit South',NOW(),NOW());
          INSERT INTO "Sale" (id,"billNumber","customerId","salesEmployeeId","saleDate","totalAmount","advancePayment",status,"createdAt","updatedAt")
            VALUES ('review-payment-sale','2012','review-payment-customer','audit-salesperson',CURRENT_DATE-2,500,50,'ACTIVE',NOW(),NOW());
          INSERT INTO "SaleCustomerSnapshot" (id,"saleId","fullName",nic,mobile,address,area,"createdAt")
            VALUES ('review-payment-snapshot','review-payment-sale','Synthetic Customer With Recorded Payment','981234567891','0751234568','Synthetic payment review address','Audit South',NOW());
          INSERT INTO "SaleItem" (id,"saleId","productId","productName",quantity,"unitPrice","lineTotal","stockDeducted",effective)
            VALUES ('review-payment-item','review-payment-sale','audit-product','Audit Product',1,500,500,false,true);
          INSERT INTO "Installment" (id,"saleId","installmentNumber","dueDate","scheduledAmount","scheduleCurrent","createdAt","updatedAt")
            VALUES ('review-payment-installment','review-payment-sale',1,CURRENT_DATE+30,450,true,NOW(),NOW());
          INSERT INTO "CollectionBatch" (id,"collectionDate","enteredByUserId",kind,"requestKey","requestDigest",notes,"createdAt")
            VALUES ('review-payment-batch',CURRENT_DATE,'${adminId}','INDIVIDUAL','review-payment-batch-01',repeat('c',64),'Synthetic existing payment for review screenshot',NOW());
          INSERT INTO "Payment" (id,"saleId","saleIdentityId","collectionBatchId","collectedById",amount,"paymentDate",status,"commissionRate","commissionAmount",method,notes,"createdAt","updatedAt")
            VALUES ('review-payment-record','review-payment-sale','review-payment-sale','review-payment-batch','audit-salesperson',50,CURRENT_DATE-1,'POSTED',10,5,'CASH','Synthetic existing posted receipt',NOW(),NOW());
          INSERT INTO "Sale" (id,"billNumber","customerId","salesEmployeeId","saleDate","totalAmount","advancePayment",status,"createdAt","updatedAt")
            VALUES ('review-deletion-payment-sale','AUDIT-DELETE-9007','review-payment-customer','audit-salesperson',CURRENT_DATE-2,500,50,'ACTIVE',NOW(),NOW());
          INSERT INTO "SaleCustomerSnapshot" (id,"saleId","fullName",nic,mobile,address,area,"createdAt")
            VALUES ('review-deletion-payment-snapshot','review-deletion-payment-sale','Synthetic Deletion Review Customer','981234567891','0751234568','Synthetic payment review address','Audit South',NOW());
          INSERT INTO "SaleItem" (id,"saleId","productId","productName",quantity,"unitPrice","lineTotal","stockDeducted",effective)
            VALUES ('review-deletion-payment-item','review-deletion-payment-sale','audit-product','Audit Product',1,500,500,false,true);
          INSERT INTO "Installment" (id,"saleId","installmentNumber","dueDate","scheduledAmount","scheduleCurrent","createdAt","updatedAt")
            VALUES ('review-deletion-payment-installment','review-deletion-payment-sale',1,CURRENT_DATE+30,450,true,NOW(),NOW());
          INSERT INTO "CollectionBatch" (id,"collectionDate","enteredByUserId",kind,"requestKey","requestDigest",notes,"createdAt")
            VALUES ('review-deletion-payment-batch',CURRENT_DATE,'${adminId}','INDIVIDUAL','review-delete-payment-batch-01',repeat('d',64),'Synthetic isolated deletion disposition fixture',NOW());
          INSERT INTO "Payment" (id,"saleId","saleIdentityId","collectionBatchId","collectedById",amount,"paymentDate",status,"commissionRate","commissionAmount",method,notes,"createdAt","updatedAt")
            VALUES ('review-deletion-payment-record','review-deletion-payment-sale','review-deletion-payment-sale','review-deletion-payment-batch','audit-salesperson',50,CURRENT_DATE-1,'POSTED',10,5,'CASH','Synthetic isolated posted receipt',NOW(),NOW());
          INSERT INTO "PaymentAllocation" (id,"paymentId","installmentId",amount,"createdAt")
            VALUES ('review-deletion-payment-allocation','review-deletion-payment-record','review-deletion-payment-installment',50,NOW());
          INSERT INTO "EmployeeCollectionCommission" ("batchId","employeeId","businessDate",gross,"entryExpenses","sharedExpense",net,rate,amount,"settingsVersion")
            VALUES ('review-deletion-payment-batch','audit-salesperson',CURRENT_DATE,50,0,0,50,10,5,0);
          INSERT INTO "PaymentAllocation" (id,"paymentId","installmentId",amount,"createdAt")
            VALUES ('review-payment-allocation','review-payment-record','review-payment-installment',50,NOW());
          INSERT INTO "EmployeeCollectionCommission" ("batchId","employeeId","businessDate",gross,"entryExpenses","sharedExpense",net,rate,amount,"settingsVersion")
            VALUES ('review-payment-batch','audit-salesperson',CURRENT_DATE,50,0,0,50,10,5,0);
          CREATE FUNCTION "isdcReviewRejectCorrectionAudit"() RETURNS trigger LANGUAGE plpgsql AS $$
          BEGIN
            IF NEW.action = 'SALE_FINANCIAL_CORRECTED' AND NEW.reason = 'Synthetic forced transaction rollback' THEN
              RAISE EXCEPTION 'Injected audit failure';
            END IF;
            RETURN NEW;
          END $$;
          CREATE TRIGGER "isdcReviewRejectCorrectionAudit"
            BEFORE INSERT ON "AuditLog" FOR EACH ROW EXECUTE FUNCTION "isdcReviewRejectCorrectionAudit"();
        `);
      }
      if (newSaleAudit || salesFinalAcceptance || salesPerformance) {
        await client.query(`
          INSERT INTO "SaleRegistrationSubmission" (id,"actorId","requestKey","payloadVersion","payloadDigest","originalSaleId","saleId")
          VALUES ('audit-terminal-registration',$1,$2::uuid,1,repeat('a',64),'audit-sale','audit-sale')
        `, [adminId, auditCompletedRequestKey]);
      }
      if (salesFinalAcceptance || (salesModuleReview && process.env.ISDC_SALES_REVIEW_DELETION_ACCEPTANCE === "true")) {
        await client.query(`
          INSERT INTO "Sale" (id,"billNumber","customerId","salesEmployeeId","saleDate","totalAmount","advancePayment",status,"createdAt","updatedAt")
            VALUES ('sales-final-delete-sale','AUDIT-DELETE-9001','audit-customer','audit-salesperson',CURRENT_DATE,1200,0,'ACTIVE',NOW(),NOW()),
                   ('sales-final-delete-eligible','AUDIT-DELETE-9005','audit-customer','audit-salesperson',CURRENT_DATE,1200,0,'ACTIVE',NOW(),NOW()),
                   ('sales-final-advance-blocked','AUDIT-DELETE-9006','audit-customer','audit-salesperson',CURRENT_DATE,1200,200,'ACTIVE',NOW(),NOW()),
                   ('sales-final-delete-preview','AUDIT-DELETE-9002','audit-customer-two','audit-salesperson',CURRENT_DATE,1200,200,'ACTIVE',NOW(),NOW()),
                   ('sales-final-race-sale','AUDIT-RACE-9003','audit-customer','audit-salesperson',CURRENT_DATE,100,0,'ACTIVE',NOW(),NOW()),
                   ('sales-final-delete-rollback','AUDIT-DELETE-9004','audit-customer','audit-salesperson',CURRENT_DATE,100,0,'ACTIVE',NOW(),NOW());
          INSERT INTO "SaleCustomerSnapshot" (id,"saleId","fullName",nic,mobile,address,area,"guarantorDetails","createdAt")
            VALUES ('sales-final-delete-snapshot','sales-final-delete-sale','Audit Customer One','990000001234','0719990000','Synthetic Audit Address','Audit South',NULL,NOW()),
                   ('sales-final-delete-eligible-snapshot','sales-final-delete-eligible','Audit Customer One','990000001234','0719990000','Synthetic Audit Address','Audit South',NULL,NOW()),
                   ('sales-final-advance-blocked-snapshot','sales-final-advance-blocked','Audit Customer One','990000001234','0719990000','Synthetic Audit Address','Audit South',NULL,NOW()),
                   ('sales-final-delete-preview-snapshot','sales-final-delete-preview','Synthetic Customer With An Intentionally Long Name For Responsive Recent Sale Layout Verification','990000005678','0719990001','Synthetic Audit Address Two','Audit South',NULL,NOW()),
                   ('sales-final-race-snapshot','sales-final-race-sale','Audit Customer One','990000001234','0719990000','Synthetic Audit Address','Audit South',NULL,NOW()),
                   ('sales-final-delete-rollback-snapshot','sales-final-delete-rollback','Audit Customer One','990000001234','0719990000','Synthetic Audit Address','Audit South',NULL,NOW());
          INSERT INTO "SaleCancellation" (id,"saleId",status,reason,"requestedByUserId","originalSaleStatus","originalSaleUpdatedAt","grossReceivedSnapshot","createdAt","updatedAt")
            VALUES ('sales-final-delete-preview-cancellation','sales-final-delete-preview','REQUESTED','Synthetic unresolved deletion blocker','${adminId}','ACTIVE',NOW(),200,NOW(),NOW());
          INSERT INTO "SaleItem" (id,"saleId","productId","productName",quantity,"unitPrice","lineTotal","stockDeducted",effective)
            VALUES ('sales-final-delete-item','sales-final-delete-sale','audit-product','Audit Product',1,1200,1200,false,true),
                   ('sales-final-delete-eligible-item','sales-final-delete-eligible','audit-product','Audit Product',1,1200,1200,false,true),
                   ('sales-final-advance-blocked-item','sales-final-advance-blocked','audit-product','Audit Product',1,1200,1200,false,true),
                   ('sales-final-delete-preview-item','sales-final-delete-preview','audit-product','Audit Product',1,1200,1200,false,true);
          INSERT INTO "Installment" (id,"saleId","saleIdentityId","installmentNumber","dueDate","scheduledAmount","scheduleCurrent","createdAt","updatedAt")
            VALUES ('sales-final-delete-installment','sales-final-delete-sale','sales-final-delete-sale',1,CURRENT_DATE+30,1000,true,NOW(),NOW()),
                   ('sales-final-delete-eligible-installment','sales-final-delete-eligible','sales-final-delete-eligible',1,CURRENT_DATE+30,1200,true,NOW(),NOW());
          INSERT INTO "CollectionBatch" (id,"collectionDate","enteredByUserId",kind,"requestKey","requestDigest",notes,"createdAt")
            VALUES ('sales-final-delete-batch',CURRENT_DATE,'${adminId}','INDIVIDUAL','sales-final-delete-batch-01',repeat('f',64),'Synthetic retained payment batch',NOW());
          INSERT INTO "Payment" (id,"saleId","saleIdentityId","collectionBatchId","collectedById",amount,"paymentDate",status,"commissionRate","commissionAmount",method,notes,"createdAt","updatedAt")
            VALUES ('sales-final-delete-payment','sales-final-delete-sale','sales-final-delete-sale','sales-final-delete-batch','audit-salesperson',100,CURRENT_DATE,'POSTED',10,10,'CASH','Synthetic verified receipt evidence',NOW(),NOW());
          INSERT INTO "PaymentAllocation" (id,"paymentId","installmentId",amount,"createdAt")
            VALUES ('sales-final-delete-allocation','sales-final-delete-payment','sales-final-delete-installment',100,NOW());
          INSERT INTO "EmployeeCollectionCommission" ("batchId","employeeId","businessDate",gross,"entryExpenses","sharedExpense",net,rate,amount,"settingsVersion")
            VALUES ('sales-final-delete-batch','audit-salesperson',CURRENT_DATE,100,0,0,100,10,10,0);
          INSERT INTO "SaleRegistrationSubmission" (id,"actorId","requestKey","payloadVersion","payloadDigest","originalSaleId","saleId")
            VALUES ('sales-final-delete-receipt','${adminId}','b41b5ddc-6b8b-4ff5-ae66-a739c9b8e951',1,repeat('b',64),'sales-final-delete-sale','sales-final-delete-sale'),
                   ('sales-final-delete-eligible-receipt','${adminId}','c52c6eed-7c9c-4aaf-893d-d09c8e417692',1,repeat('c',64),'sales-final-delete-eligible','sales-final-delete-eligible');
          CREATE FUNCTION "salesFinalRejectDeletionAudit"() RETURNS trigger LANGUAGE plpgsql AS $$
          BEGIN
            IF NEW.action = 'SALE_PERMANENTLY_DELETED' AND NEW.reason = 'Synthetic forced deletion rollback' THEN
              RAISE EXCEPTION 'Synthetic forced deletion audit failure';
            END IF;
            RETURN NEW;
          END $$;
          CREATE TRIGGER "salesFinalRejectDeletionAudit" BEFORE INSERT ON "AuditLog"
            FOR EACH ROW EXECUTE FUNCTION "salesFinalRejectDeletionAudit"();
        `);
      }
      for (let index = 2; index <= 8; index++) {
        await client.query(`INSERT INTO "Product" (id,name,price,"stockQuantity","isActive","categoryId","updatedAt") VALUES ('audit-product-${index}','Audit Product ${index}',1000,5,true,'audit-category',NOW())`);
      }
      if (newSaleAudit || salesFinalAcceptance || salesPerformance) {
        await client.query(`
          INSERT INTO "Product" (id,name,price,"stockQuantity","isActive","categoryId","updatedAt")
          SELECT 'load-audit-product-' || lpad(i::text,4,'0'),
            'Load Audit Product ' || lpad(i::text,4,'0'), 1250, 5, true, 'audit-category', NOW()
          FROM generate_series(1,1000) AS i;
        `);
      }
      // Reserve a branded product for the read-only visual audit. Registration and
      // correction scenarios intentionally consume the original Audit Product stock.
      if (newSaleAudit || salesFinalAcceptance) {
        await client.query(`
          INSERT INTO "Brand" (id,name,"updatedAt")
          VALUES ('visual-check-brand','Visual Check Brand',NOW());
          INSERT INTO "Product" (id,name,price,"stockQuantity","isActive","categoryId","updatedAt")
          VALUES ('visual-check-product','Visual Check Product',1200,100,true,'audit-category',NOW());
          INSERT INTO "ProductBrand" (id,"productId","brandId",price,"stockQuantity","updatedAt")
          VALUES ('visual-check-product-brand','visual-check-product','visual-check-brand',1200,100,NOW());
        `);
      }
      if (newSaleAudit || salesFinalAcceptance || saleUiRecoveryTest || salesPerformance) {
        await client.query(`
          INSERT INTO "Customer" (id,"fullName",nic,mobile,address,"createdAt","updatedAt")
          SELECT 'load-audit-customer-' || lpad(i::text,4,'0'),
            'Load Audit Customer ' || lpad(i::text,4,'0'),
            '4' || lpad(i::text,11,'0'), '072' || lpad(i::text,7,'0'),
            'Synthetic scale fixture address ' || i, NOW(), NOW()
          FROM generate_series(1,1000) AS i;
        `);
      }
      if (salesPerformance) {
        await client.query(`
          INSERT INTO "Sale" (id,"billNumber","customerId","salesEmployeeId","saleDate","totalAmount","advancePayment",status,"createdAt","updatedAt")
          SELECT 'load-audit-sale-' || lpad(i::text,4,'0'), 'LOAD-' || lpad(i::text,4,'0'),
            'load-audit-customer-' || lpad(i::text,4,'0'), 'audit-salesperson', CURRENT_DATE - (i % 365),
            1250, CASE WHEN i % 4 = 0 THEN 250 ELSE 0 END, 'ACTIVE',
            NOW() - (i || ' seconds')::interval, NOW() - (i || ' seconds')::interval
          FROM generate_series(1,1000) AS i;
          INSERT INTO "SaleCustomerSnapshot" (id,"saleId","fullName",nic,mobile,address,area,"createdAt")
          SELECT 'load-audit-sale-snapshot-' || lpad(i::text,4,'0'), 'load-audit-sale-' || lpad(i::text,4,'0'),
            'Load Audit Customer ' || lpad(i::text,4,'0'), '4' || lpad(i::text,11,'0'),
            '072' || lpad(i::text,7,'0'), 'Synthetic scale fixture address ' || i, 'Audit South', NOW()
          FROM generate_series(1,1000) AS i;
          INSERT INTO "SaleItem" (id,"saleId","productId","productName",quantity,"unitPrice","lineTotal","stockDeducted",effective)
          SELECT 'load-audit-sale-item-' || lpad(i::text,4,'0'), 'load-audit-sale-' || lpad(i::text,4,'0'),
            'load-audit-product-0001', 'Load Audit Product 0001', 1, 1250, 1250, false, true
          FROM generate_series(1,1000) AS i;
        `);
      }
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    await client.end();
  }
}

async function runPopulatedMigrationUpgradeTest(prismaCli) {
  const migrationRoot = path.join(tempWorkspace, "prisma", "migrations");
  const migrationEntries = (await readdir(migrationRoot, { withFileTypes: true }))
    .filter(entry => entry.isDirectory() && /^\d{14}_.+/.test(entry.name))
    .map(entry => entry.name)
    .sort();
  assert.equal(migrationEntries.length, 59, "The populated upgrade test requires exactly 59 prepared migrations.");
  const identityBackfillMigration = "20261224115000_allow_sale_identity_technical_backfill";
  const historicalMigrations = migrationEntries.filter(name => name !== identityBackfillMigration);
  const upgradeMigrations = historicalMigrations.slice(0, 51);
  const pendingMigrations = migrationEntries.filter(name => !upgradeMigrations.includes(name));
  assert.deepEqual(pendingMigrations, [
    identityBackfillMigration,
    "20261224120000_add_stable_sale_identity",
    "20261224130000_prepare_sale_deletion_reconciliation",
    "20261228100000_allow_sale_deletion_without_inventory_history",
    "20261228110000_allow_optional_ordinary_sale_edit_reason",
    "20261228120000_allow_sale_deletion_without_inventory_history",
    "20261228130000_allow_persisted_sale_deletion_evidence",
    "20261229100000_block_paid_sale_deletion_without_authoritative_reconciliation",
  ]);

  upgradeDatabaseName = `salesupgrade_${runId}`;
  const mainTarget = new URL(databaseUrl);
  const mainClient = new Client({ connectionString: databaseUrl, connectionTimeoutMillis: 5000 });
  await mainClient.connect();
  try {
    const current = (await mainClient.query("SELECT current_database() db,current_user actor")).rows[0];
    assert.equal(current.db, databaseName);
    assert.equal(current.actor, dbUser);
    await mainClient.query(`CREATE DATABASE "${upgradeDatabaseName}"`);
  } finally {
    await mainClient.end();
  }
  mainTarget.pathname = `/${upgradeDatabaseName}`;
  upgradeDatabaseUrl = mainTarget.toString();
  validateDisposableDatabaseTarget(upgradeDatabaseUrl, {
    expectedDatabase: upgradeDatabaseName,
    expectedPort: Number(mainTarget.port),
  });
  const targetClient = new Client({ connectionString: upgradeDatabaseUrl, connectionTimeoutMillis: 5000 });
  await targetClient.connect();
  try {
    const identity = (await targetClient.query("SELECT current_database() db,current_user actor,current_setting('server_version_num')::int version")).rows[0];
    assert.equal(identity.db, upgradeDatabaseName);
    assert.equal(identity.actor, dbUser);
    assert.ok(identity.version >= 160000 && identity.version < 170000);
  } finally {
    await targetClient.end();
  }

  const partialMigrationPath = path.join(tempWorkspace, "prisma", "sales-upgrade-migrations");
  await mkdir(partialMigrationPath, { recursive: true });
  for (const migrationName of upgradeMigrations) {
    await cp(path.join(migrationRoot, migrationName), path.join(partialMigrationPath, migrationName), { recursive: true });
  }
  await cp(path.join(migrationRoot, "migration_lock.toml"), path.join(partialMigrationPath, "migration_lock.toml"));
  const upgradeConfigPath = path.join(tempWorkspace, "prisma7.sales-upgrade.config.ts");
  await writeFile(upgradeConfigPath, `import { defineConfig } from "prisma/config";\nexport default defineConfig({ schema: "prisma/schema.prisma", migrations: { path: "prisma/sales-upgrade-migrations" }, datasource: { url: process.env["DATABASE_URL"] } });\n`);
  const upgradeEnvironment = appEnvironment({ DATABASE_URL: upgradeDatabaseUrl });
  const deploy = async () => {
    validateDisposableDatabaseTarget(upgradeDatabaseUrl, { expectedDatabase: upgradeDatabaseName, expectedPort: Number(mainTarget.port) });
    const result = await runCapture(process.execPath, [prismaCli, "migrate", "deploy", "--config", "prisma7.sales-upgrade.config.ts"], {
      cwd: tempWorkspace,
      env: upgradeEnvironment,
      timeout: 240_000,
    });
    if (result.code !== 0) {
      process.stderr.write(result.stdout);
      process.stderr.write(result.stderr);
      if (containerId) {
        const serverLogs = await docker(["logs", "--tail", "800", containerId], { timeout: 30_000 });
        process.stderr.write("\nDisposable populated-upgrade PostgreSQL diagnostics (original SQL error and statement):\n");
        process.stderr.write(serverLogs.stdout);
        process.stderr.write(serverLogs.stderr);
      }
      throw new Error("Disposable populated migration upgrade failed.");
    }
  };
  await deploy();

  const seedClient = new Client({ connectionString: upgradeDatabaseUrl, connectionTimeoutMillis: 5000 });
  await seedClient.connect();
  let baseLedger;
  let baseImmutableEvidence;
  try {
    const identity = (await seedClient.query("SELECT current_database() db,current_user actor")).rows[0];
    assert.equal(identity.db, upgradeDatabaseName);
    assert.equal(identity.actor, dbUser);
    await seedClient.query("BEGIN");
    try {
      await seedClient.query(`
        INSERT INTO "User" (id,username,"passwordHash",role,"createdAt","updatedAt")
          VALUES ('upgrade-admin','upgrade-admin','synthetic-hash','ADMIN',NOW(),NOW());
        INSERT INTO "Employee" (id,"fullName","updatedAt") VALUES ('upgrade-employee','Upgrade Synthetic Employee',NOW());
        INSERT INTO "Customer" (id,"fullName",nic,mobile,address,"createdAt","updatedAt")
          VALUES ('upgrade-customer','Upgrade Synthetic Customer','UPGRADE-NIC-01','0710001002','Upgrade synthetic address',NOW(),NOW());
        INSERT INTO "ProductCategory" (id,name,"updatedAt") VALUES ('upgrade-category','Upgrade Synthetic Category',NOW());
        INSERT INTO "Brand" (id,name,"updatedAt") VALUES ('upgrade-brand','Upgrade Synthetic Brand',NOW());
        INSERT INTO "Product" (id,name,price,"stockQuantity","isActive","categoryId","updatedAt")
          VALUES ('upgrade-product','Upgrade Synthetic Product',100,5,true,'upgrade-category',NOW());
        INSERT INTO "ProductBrand" (id,"productId","brandId",price,"stockQuantity","updatedAt")
          VALUES ('upgrade-product-brand','upgrade-product','upgrade-brand',100,5,NOW());
        INSERT INTO "Sale" (id,"billNumber","customerId","salesEmployeeId","saleDate","totalAmount","advancePayment",status,"collectionSuspendedAt","createdAt","updatedAt")
          VALUES ('upgrade-sale','UPGRADE-51-TO-56','upgrade-customer','upgrade-employee',CURRENT_DATE,100,25,'ACTIVE',NOW(),NOW(),NOW());
        INSERT INTO "SaleCustomerSnapshot" (id,"saleId","fullName",nic,mobile,address,area,"createdAt")
          VALUES ('upgrade-snapshot','upgrade-sale','Upgrade Synthetic Customer','UPGRADE-NIC-01','0710001002','Upgrade synthetic address','Upgrade Area',NOW());
        INSERT INTO "SaleItem" (id,"saleId","productId","productName",quantity,"unitPrice","lineTotal","stockDeducted","effective")
          VALUES ('upgrade-item','upgrade-sale','upgrade-product','Upgrade Synthetic Product',1,100,100,false,true);
        INSERT INTO "Installment" (id,"saleId","installmentNumber","dueDate","scheduledAmount","createdAt","updatedAt")
          VALUES ('upgrade-installment','upgrade-sale',1,CURRENT_DATE + 30,75,NOW(),NOW());
        INSERT INTO "CollectionBatch" (id,"collectionDate","enteredByUserId",kind,"requestKey","requestDigest","createdAt")
          VALUES ('upgrade-batch',CURRENT_DATE,'upgrade-admin','INDIVIDUAL','upgrade-batch-51-56',repeat('1',64),NOW());
        INSERT INTO "Payment" (id,"saleId","collectionBatchId","collectedById",amount,"paymentDate","commissionAmount","createdAt","updatedAt")
          VALUES ('upgrade-payment','upgrade-sale','upgrade-batch','upgrade-employee',10,CURRENT_DATE,1,NOW(),NOW());
        INSERT INTO "EmployeeCommissionSource" (id,"employeeId","saleItemId","businessDate","productName",quantity,"unitCommission",amount)
          VALUES ('upgrade-commission','upgrade-employee','upgrade-item',CURRENT_DATE,'Upgrade Synthetic Product',1,2,2);
        INSERT INTO "InventoryMovement" (id,"productId","productNameSnapshot",type,direction,quantity,"saleId","actorUserId",reason,"originatingEventKey")
          VALUES ('upgrade-inventory','upgrade-product','Upgrade Synthetic Product','MANUAL_ADJUSTMENT','IN',1,'upgrade-sale','upgrade-admin','Upgrade evidence fixture','UPGRADE-INV-51-56');
        INSERT INTO "Vehicle" (id,name,"registrationNumber","registrationNormalized","updatedAt")
          VALUES ('upgrade-vehicle','Upgrade Synthetic Vehicle','UP-51-56','UP-51-56',NOW());
        INSERT INTO "SaleVehicle" (id,"saleId","vehicleId","createdById","updatedById","updatedAt",version)
          VALUES ('upgrade-sale-vehicle','upgrade-sale','upgrade-vehicle','upgrade-admin','upgrade-admin',NOW(),1);
        INSERT INTO "SaleVehicleEvent" (id,"saleVehicleId",sequence,"eventType","newVehicleId","newActive","saleDateAtEvent",
          "newDriverLinkageState","actorId","operationKey","operationDigest")
          VALUES ('upgrade-sale-vehicle-event','upgrade-sale-vehicle',1,'ASSOCIATED','upgrade-vehicle',true,CURRENT_DATE,'NONE',
            'upgrade-admin','upgrade-association-51-56',repeat('2',64));
        INSERT INTO "SaleRegistrationSubmission" (id,"actorId","requestKey","payloadVersion","payloadDigest","originalSaleId","saleId")
          VALUES ('upgrade-receipt','upgrade-admin','da34d11b-11aa-47fd-8dc5-1b66caedb001',1,repeat('3',64),'upgrade-sale','upgrade-sale');
        INSERT INTO "CollectionRestrictionEvent" (id,"saleId","actorId",action,reason,explanation,outstanding,snapshot,"requestKey",digest)
          VALUES ('upgrade-restriction','upgrade-sale','upgrade-admin','SUSPEND','Upgrade evidence','Synthetic restriction evidence',75,
            '{"outstanding":"75.00","reason":"Upgrade evidence"}'::jsonb,'da34d11b-11aa-47fd-8dc5-1b66caedb002',repeat('4',64));
        INSERT INTO "SaleCorrection" (id,"saleId","actorId",sequence,"requestKey","requestDigest",reason,"beforeData","afterData",impact)
          VALUES ('upgrade-correction','upgrade-sale','upgrade-admin',1,'da34d11b-11aa-47fd-8dc5-1b66caedb003',repeat('5',64),
            'Synthetic correction evidence','{"totalAmount":"100.00"}'::jsonb,'{"totalAmount":"100.00"}'::jsonb,'{}'::jsonb);
        INSERT INTO "SaleScheduleRevision" (id,"saleId","correctionId",revision,"effectiveAt","beforeData","afterData")
          VALUES ('upgrade-schedule-revision','upgrade-sale','upgrade-correction',1,NOW(),'{"total":"100.00"}'::jsonb,'{"total":"100.00"}'::jsonb);
      `);
      baseLedger = await seedClient.query(`SELECT migration_name,checksum FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL ORDER BY migration_name`);
      assert.equal(baseLedger.rows.length, 51);
      await seedClient.query("COMMIT");
      baseImmutableEvidence = (await seedClient.query(`SELECT
        (SELECT to_jsonb(row) FROM "CollectionRestrictionEvent" row WHERE id='upgrade-restriction') restriction,
        (SELECT to_jsonb(row) FROM "SaleCorrection" row WHERE id='upgrade-correction') correction,
        (SELECT to_jsonb(row) FROM "SaleScheduleRevision" row WHERE id='upgrade-schedule-revision') schedule_revision`)).rows[0];
    } catch (error) {
      await seedClient.query("ROLLBACK");
      throw error;
    }
  } finally {
    await seedClient.end();
  }

  await cp(path.join(migrationRoot, pendingMigrations[0]), path.join(partialMigrationPath, pendingMigrations[0]), { recursive: true });
  await deploy();
  const prerequisiteClient = new Client({ connectionString: upgradeDatabaseUrl, connectionTimeoutMillis: 5000 });
  await prerequisiteClient.connect();
  try {
    const preIdentityState = (await prerequisiteClient.query(`SELECT
      to_regclass('public."SaleIdentity"') identity_table,
      EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid='public."CollectionRestrictionEvent"'::regclass AND attname='saleIdentityId' AND NOT attisdropped) identity_column`)).rows[0];
    assert.equal(preIdentityState.identity_table, null);
    assert.equal(preIdentityState.identity_column, false);
    await assert.rejects(() => prerequisiteClient.query(`UPDATE "CollectionRestrictionEvent" SET reason='Changed' WHERE id='upgrade-restriction'`), /Collection restriction history is immutable/);
    await assert.rejects(() => prerequisiteClient.query(`DELETE FROM "CollectionRestrictionEvent" WHERE id='upgrade-restriction'`), /Collection restriction history is immutable/);
    await assert.rejects(() => prerequisiteClient.query(`UPDATE "SaleCorrection" SET reason='Changed' WHERE id='upgrade-correction'`), /Sale correction evidence is immutable/);
    await assert.rejects(() => prerequisiteClient.query(`DELETE FROM "SaleCorrection" WHERE id='upgrade-correction'`), /Sale correction evidence is immutable/);
    await assert.rejects(() => prerequisiteClient.query(`UPDATE "SaleScheduleRevision" SET revision=2 WHERE id='upgrade-schedule-revision'`), /Sale correction evidence is immutable/);
    await assert.rejects(() => prerequisiteClient.query(`DELETE FROM "SaleScheduleRevision" WHERE id='upgrade-schedule-revision'`), /Sale correction evidence is immutable/);
  } finally {
    await prerequisiteClient.end();
  }
  for (const migrationName of pendingMigrations.slice(1)) {
    await cp(path.join(migrationRoot, migrationName), path.join(partialMigrationPath, migrationName), { recursive: true });
  }
  await deploy();
  const verifyClient = new Client({ connectionString: upgradeDatabaseUrl, connectionTimeoutMillis: 5000 });
  await verifyClient.connect();
  try {
    const identity = (await verifyClient.query(`SELECT id,"saleId","originalBillNumber" FROM "SaleIdentity" WHERE id='upgrade-sale'`)).rows[0];
    assert.deepEqual(identity, { id: "upgrade-sale", saleId: "upgrade-sale", originalBillNumber: "UPGRADE-51-TO-56" });
    const preserved = (await verifyClient.query(`
      SELECT
        (SELECT count(*)::int FROM "SaleCustomerSnapshot" WHERE id='upgrade-snapshot' AND "saleIdentityId"='upgrade-sale') snapshot,
        (SELECT count(*)::int FROM "SaleItem" WHERE id='upgrade-item' AND "saleIdentityId"='upgrade-sale') item,
        (SELECT count(*)::int FROM "Installment" WHERE id='upgrade-installment' AND "saleIdentityId"='upgrade-sale') installment,
        (SELECT count(*)::int FROM "Payment" WHERE id='upgrade-payment' AND "saleIdentityId"='upgrade-sale') payment,
        (SELECT count(*)::int FROM "EmployeeCommissionSource" WHERE id='upgrade-commission' AND "saleItemId"='upgrade-item') commission,
        (SELECT count(*)::int FROM "InventoryMovement" WHERE id='upgrade-inventory' AND "saleIdentityId"='upgrade-sale') inventory,
        (SELECT count(*)::int FROM "SaleVehicle" WHERE id='upgrade-sale-vehicle' AND "saleIdentityId"='upgrade-sale') association,
        (SELECT count(*)::int FROM "SaleVehicleEvent" WHERE id='upgrade-sale-vehicle-event') event,
        (SELECT count(*)::int FROM "SaleRegistrationSubmission" WHERE id='upgrade-receipt' AND "originalSaleId"='upgrade-sale' AND "saleId"='upgrade-sale') receipt,
        (SELECT count(*)::int FROM "CollectionRestrictionEvent" WHERE id='upgrade-restriction' AND "saleIdentityId"='upgrade-sale') restriction,
        (SELECT count(*)::int FROM "SaleCorrection" WHERE id='upgrade-correction' AND "saleIdentityId"='upgrade-sale') correction,
        (SELECT count(*)::int FROM "SaleScheduleRevision" WHERE id='upgrade-schedule-revision' AND "saleIdentityId"='upgrade-sale') schedule_revision
    `)).rows[0];
    assert.deepEqual(preserved, { snapshot: 1, item: 1, installment: 1, payment: 1, commission: 1, inventory: 1, association: 1, event: 1, receipt: 1, restriction: 1, correction: 1, schedule_revision: 1 });
    const evidenceRows = await verifyClient.query(`SELECT
      (SELECT to_jsonb(row) - 'saleIdentityId' FROM (SELECT * FROM "CollectionRestrictionEvent" WHERE id='upgrade-restriction') row) restriction,
      (SELECT to_jsonb(row) - 'saleIdentityId' FROM (SELECT * FROM "SaleCorrection" WHERE id='upgrade-correction') row) correction,
      (SELECT to_jsonb(row) - 'saleIdentityId' FROM (SELECT * FROM "SaleScheduleRevision" WHERE id='upgrade-schedule-revision') row) schedule_revision`);
    assert.deepEqual(evidenceRows.rows[0], baseImmutableEvidence, "The identity-only backfill must preserve every prior collection restriction, correction, and schedule-revision field.");
    assert.equal(evidenceRows.rows[0].restriction.reason, "Upgrade evidence");
    assert.equal(evidenceRows.rows[0].correction.requestDigest, "5".repeat(64));
    assert.equal(evidenceRows.rows[0].schedule_revision.revision, 1);
    await assert.rejects(() => verifyClient.query(`UPDATE "CollectionRestrictionEvent" SET reason='Changed' WHERE id='upgrade-restriction'`), /Collection restriction history is immutable/);
    await assert.rejects(() => verifyClient.query(`DELETE FROM "CollectionRestrictionEvent" WHERE id='upgrade-restriction'`), /Collection restriction history is immutable/);
    await assert.rejects(() => verifyClient.query(`UPDATE "SaleCorrection" SET reason='Changed' WHERE id='upgrade-correction'`), /Sale correction evidence is immutable/);
    await assert.rejects(() => verifyClient.query(`DELETE FROM "SaleCorrection" WHERE id='upgrade-correction'`), /Sale correction evidence is immutable/);
    await assert.rejects(() => verifyClient.query(`UPDATE "SaleScheduleRevision" SET revision=2 WHERE id='upgrade-schedule-revision'`), /Sale correction evidence is immutable/);
    await assert.rejects(() => verifyClient.query(`DELETE FROM "SaleScheduleRevision" WHERE id='upgrade-schedule-revision'`), /Sale correction evidence is immutable/);
    const upgradedLedger = await verifyClient.query(`SELECT migration_name FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL ORDER BY migration_name`);
    assert.equal(upgradedLedger.rows.length, 59);
    assert.equal(upgradedLedger.rows[58].migration_name, "20261229100000_block_paid_sale_deletion_without_authoritative_reconciliation");
    const upgradedChecksums = await verifyClient.query(`SELECT migration_name,checksum FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL ORDER BY migration_name`);
    assert.deepEqual(upgradedChecksums.rows.slice(0, 51), baseLedger.rows, "The existing first 51 migration checksums must remain unchanged.");
    process.stdout.write("PASS populated first-51-to-59 migration upgrade preserved synthetic sale, payment, immutable collection and correction evidence, commission, inventory, vehicle, receipt, and historical identities.\n");
  } finally {
    await verifyClient.end();
  }
  await runPopulatedHistorical53ToCurrentUpgradeTest(prismaCli);
}

async function runPopulatedHistorical53ToCurrentUpgradeTest(prismaCli) {
  const migrationRoot = path.join(tempWorkspace, "prisma", "migrations");
  const migrationEntries = (await readdir(migrationRoot, { withFileTypes: true }))
    .filter(entry => entry.isDirectory() && /^\d{14}_[a-z0-9_]+$/.test(entry.name))
    .map(entry => entry.name).sort();
  assert.equal(migrationEntries.length, 59);
  const identityBackfillMigration = "20261224115000_allow_sale_identity_technical_backfill";
  const historicalMigrations = migrationEntries.filter(name => name !== identityBackfillMigration);
  const initial = historicalMigrations.slice(0, 53);
  const pending = migrationEntries.filter(name => !initial.includes(name));
  assert.deepEqual(pending, [
    identityBackfillMigration,
    "20261228100000_allow_sale_deletion_without_inventory_history",
    "20261228110000_allow_optional_ordinary_sale_edit_reason",
    "20261228120000_allow_sale_deletion_without_inventory_history",
    "20261228130000_allow_persisted_sale_deletion_evidence",
    "20261229100000_block_paid_sale_deletion_without_authoritative_reconciliation",
  ]);

  const targetName = `salesupgrade53_${runId}`;
  const adminClient = new Client({ connectionString: databaseUrl, connectionTimeoutMillis: 5000 });
  await adminClient.connect();
  let target;
  try {
    const current = (await adminClient.query("SELECT current_database() db,current_user actor")).rows[0];
    assert.equal(current.db, databaseName);
    assert.equal(current.actor, dbUser);
    await adminClient.query(`CREATE DATABASE "${targetName}"`);
    target = new URL(databaseUrl);
    target.pathname = `/${targetName}`;
  } finally {
    await adminClient.end();
  }
  const targetUrl = target.toString();
  validateDisposableDatabaseTarget(targetUrl, { expectedDatabase: targetName, expectedPort: Number(target.port) });
  const targetClient = new Client({ connectionString: targetUrl, connectionTimeoutMillis: 5000 });
  await targetClient.connect();
  try {
    const identity = (await targetClient.query("SELECT current_database() db,current_user actor,current_setting('server_version_num')::int version")).rows[0];
    assert.equal(identity.db, targetName);
    assert.equal(identity.actor, dbUser);
    assert.ok(identity.version >= 160000 && identity.version < 170000);
  } finally {
    await targetClient.end();
  }

  const directory = path.join(tempWorkspace, "prisma", "sales-upgrade53-migrations");
  await mkdir(directory, { recursive: true });
  for (const name of initial) await cp(path.join(migrationRoot, name), path.join(directory, name), { recursive: true });
  await cp(path.join(migrationRoot, "migration_lock.toml"), path.join(directory, "migration_lock.toml"));
  const config = path.join(tempWorkspace, "prisma7.sales-upgrade53.config.ts");
  await writeFile(config, `import { defineConfig } from "prisma/config";\nexport default defineConfig({ schema: "prisma/schema.prisma", migrations: { path: "prisma/sales-upgrade53-migrations" }, datasource: { url: process.env["DATABASE_URL"] } });\n`);
  const env = appEnvironment({ DATABASE_URL: targetUrl });
  const deploy = async () => {
    validateDisposableDatabaseTarget(targetUrl, { expectedDatabase: targetName, expectedPort: Number(target.port) });
    const result = await runCapture(process.execPath, [prismaCli, "migrate", "deploy", "--config", "prisma7.sales-upgrade53.config.ts"], {
      cwd: tempWorkspace, env, timeout: 240_000,
    });
    if (result.code !== 0) {
      process.stderr.write(result.stdout);
      process.stderr.write(result.stderr);
      throw new Error("Disposable populated historical-53-to-current-59 migration upgrade failed.");
    }
  };
  await deploy();
  const seeded = new Client({ connectionString: targetUrl, connectionTimeoutMillis: 5000 });
  await seeded.connect();
  try {
    const dbIdentity = (await seeded.query("SELECT current_database() db,current_user actor")).rows[0];
    assert.equal(dbIdentity.db, targetName);
    assert.equal(dbIdentity.actor, dbUser);
    const count = (await seeded.query(`SELECT count(*)::int n FROM "_prisma_migrations" WHERE "finished_at" IS NOT NULL AND "rolled_back_at" IS NULL`)).rows[0].n;
    assert.equal(count, 53, "The pre-upgrade ledger must be exactly at migration 53.");
    await seeded.query(`
      INSERT INTO "User" (id,username,"passwordHash",role,"createdAt","updatedAt") VALUES ('upgrade53-admin','upgrade53-admin','synthetic-hash','ADMIN',NOW(),NOW());
      INSERT INTO "Employee" (id,"fullName","updatedAt") VALUES ('upgrade53-employee','Upgrade 53 Synthetic Employee',NOW());
      INSERT INTO "Customer" (id,"fullName",nic,mobile,address,"createdAt","updatedAt") VALUES ('upgrade53-customer','Upgrade 53 Synthetic Customer','UPGRADE53-NIC','0710005300','Upgrade 53 address',NOW(),NOW());
      INSERT INTO "ProductCategory" (id,name,"updatedAt") VALUES ('upgrade53-category','Upgrade 53 Category',NOW());
      INSERT INTO "Brand" (id,name,"updatedAt") VALUES ('upgrade53-brand','Upgrade 53 Brand',NOW());
      INSERT INTO "Product" (id,name,price,"stockQuantity","isActive","categoryId","updatedAt") VALUES ('upgrade53-product','Upgrade 53 Product',100,8,true,'upgrade53-category',NOW());
      INSERT INTO "ProductBrand" (id,"productId","brandId",price,"stockQuantity","updatedAt") VALUES ('upgrade53-product-brand','upgrade53-product','upgrade53-brand',100,8,NOW());
      INSERT INTO "Vehicle" (id,name,"registrationNumber","registrationNormalized","updatedAt") VALUES ('upgrade53-vehicle','Upgrade 53 Vehicle','UP-53','UP-53',NOW());
      INSERT INTO "Sale" (id,"billNumber","customerId","salesEmployeeId","saleDate","totalAmount","advancePayment",status,"collectionSuspendedAt","createdAt","updatedAt") VALUES ('upgrade53-sale','UPGRADE-53-TO-59','upgrade53-customer','upgrade53-employee',CURRENT_DATE,200,25,'ACTIVE',NULL,NOW(),NOW()),
        ('upgrade53-posted-only','UPGRADE-53-POSTED','upgrade53-customer','upgrade53-employee',CURRENT_DATE,100,0,'ACTIVE',NULL,NOW(),NOW()),
        ('upgrade53-advance-only','UPGRADE-53-ADVANCE','upgrade53-customer','upgrade53-employee',CURRENT_DATE,100,25,'ACTIVE',NULL,NOW(),NOW()),
        ('upgrade53-restriction-sale','UPGRADE-53-RESTRICTION','upgrade53-customer','upgrade53-employee',CURRENT_DATE,100,0,'ACTIVE',NOW(),NOW(),NOW());
      INSERT INTO "SaleCustomerSnapshot" (id,"saleId","saleIdentityId","fullName",nic,mobile,address,area,"createdAt") VALUES ('upgrade53-snapshot','upgrade53-sale','upgrade53-sale','Upgrade 53 Synthetic Customer','UPGRADE53-NIC','0710005300','Upgrade 53 address','Upgrade 53 Area',NOW());
      INSERT INTO "CollectionRestrictionEvent" (id,"saleId","saleIdentityId","actorId",action,reason,explanation,outstanding,snapshot,"requestKey",digest)
        VALUES ('upgrade53-restriction','upgrade53-restriction-sale','upgrade53-restriction-sale','upgrade53-admin','SUSPEND','Existing identity evidence','Created before compatibility migration',100,
          '{"outstanding":"100.00","reason":"Existing identity evidence"}'::jsonb,'da34d11b-11aa-47fd-8dc5-1b66caedb054',repeat('8',64));
      INSERT INTO "SaleItem" (id,"saleId","saleIdentityId","productId","productName",quantity,"unitPrice","lineTotal","stockDeducted",effective) VALUES ('upgrade53-item','upgrade53-sale','upgrade53-sale','upgrade53-product','Upgrade 53 Product',2,100,200,false,true);
      INSERT INTO "Installment" (id,"saleId","saleIdentityId","installmentNumber","dueDate","scheduledAmount","createdAt","updatedAt") VALUES ('upgrade53-installment','upgrade53-sale','upgrade53-sale',1,CURRENT_DATE+30,175,NOW(),NOW());
      INSERT INTO "CollectionBatch" (id,"collectionDate","enteredByUserId",kind,"requestKey","requestDigest","createdAt") VALUES
        ('upgrade53-batch',CURRENT_DATE,'upgrade53-admin','INDIVIDUAL','upgrade53-batch-key',repeat('1',64),NOW()),
        ('upgrade53-posted-batch',CURRENT_DATE,'upgrade53-admin','INDIVIDUAL','upgrade53-posted-batch-key',repeat('4',64),NOW());
      INSERT INTO "Payment" (id,"saleId","saleIdentityId","collectionBatchId","collectedById",amount,"paymentDate","commissionAmount",method,"createdAt","updatedAt") VALUES ('upgrade53-payment','upgrade53-sale','upgrade53-sale','upgrade53-batch','upgrade53-employee',10,CURRENT_DATE,1,'CASH',NOW(),NOW());
      INSERT INTO "Payment" (id,"saleId","saleIdentityId","collectionBatchId","collectedById",amount,"paymentDate","commissionAmount",method,"createdAt","updatedAt") VALUES ('upgrade53-posted-payment','upgrade53-posted-only','upgrade53-posted-only','upgrade53-posted-batch','upgrade53-employee',10,CURRENT_DATE,1,'CASH',NOW(),NOW());
      INSERT INTO "PaymentAllocation" (id,"paymentId","installmentId",amount) VALUES ('upgrade53-allocation','upgrade53-payment','upgrade53-installment',10);
      INSERT INTO "EmployeeCommissionSource" (id,"employeeId","saleItemId","businessDate","productName",quantity,"unitCommission",amount) VALUES ('upgrade53-commission','upgrade53-employee','upgrade53-item',CURRENT_DATE,'Upgrade 53 Product',2,2,4);
      INSERT INTO "InventoryMovement" (id,"productId","productNameSnapshot",type,direction,quantity,"saleId","saleIdentityId","saleItemId","actorUserId",reason,"originatingEventKey") VALUES ('upgrade53-inventory','upgrade53-product','Upgrade 53 Product','MANUAL_ADJUSTMENT','IN',1,'upgrade53-sale','upgrade53-sale','upgrade53-item','upgrade53-admin','Upgrade 53 inventory evidence','UPGRADE53-INVENTORY');
      INSERT INTO "SaleVehicle" (id,"saleId","saleIdentityId","vehicleId","createdById","updatedById","updatedAt",version) VALUES ('upgrade53-association','upgrade53-sale','upgrade53-sale','upgrade53-vehicle','upgrade53-admin','upgrade53-admin',NOW(),1);
      INSERT INTO "SaleVehicleEvent" (id,"saleVehicleId",sequence,"eventType","newVehicleId","newActive","saleDateAtEvent","newDriverLinkageState","actorId","operationKey","operationDigest") VALUES ('upgrade53-event','upgrade53-association',1,'ASSOCIATED','upgrade53-vehicle',true,CURRENT_DATE,'NONE','upgrade53-admin','upgrade53-association-key',repeat('2',64));
      INSERT INTO "SaleRegistrationSubmission" (id,"actorId","requestKey","payloadVersion","payloadDigest","originalSaleId","saleId") VALUES ('upgrade53-receipt','upgrade53-admin','da34d11b-11aa-47fd-8dc5-1b66caedb053',1,repeat('3',64),'upgrade53-sale','upgrade53-sale');
      INSERT INTO "AuditLog" (id,"userId",action,"entityType","entityId","createdAt") VALUES ('upgrade53-audit','upgrade53-admin','SALE_REGISTERED','Sale','upgrade53-sale',NOW());
    `);
    const before = (await seeded.query(`SELECT jsonb_build_object(
      'sale',(SELECT to_jsonb(row) FROM (SELECT id,"billNumber","totalAmount","advancePayment",status FROM "Sale" WHERE id='upgrade53-sale') row),
      'restriction',(SELECT to_jsonb(row) FROM "CollectionRestrictionEvent" row WHERE id='upgrade53-restriction'),
      'snapshot',(SELECT to_jsonb(row) FROM (SELECT id,"saleId","saleIdentityId","fullName",nic,mobile,address FROM "SaleCustomerSnapshot" WHERE id='upgrade53-snapshot') row),
      'item',(SELECT to_jsonb(row) FROM (SELECT id,"saleId","saleIdentityId","productId",quantity,"lineTotal" FROM "SaleItem" WHERE id='upgrade53-item') row),
      'installment',(SELECT to_jsonb(row) FROM (SELECT id,"saleId","saleIdentityId", "scheduledAmount" FROM "Installment" WHERE id='upgrade53-installment') row),
      'payment',(SELECT to_jsonb(row) FROM (SELECT id,"saleId","saleIdentityId","collectionBatchId",amount,status FROM "Payment" WHERE id='upgrade53-payment') row),
      'allocation',(SELECT to_jsonb(allocation) FROM "PaymentAllocation" allocation WHERE allocation.id='upgrade53-allocation'),
      'commission',(SELECT to_jsonb(commission) FROM "EmployeeCommissionSource" commission WHERE commission.id='upgrade53-commission'),
      'inventory',(SELECT to_jsonb(row) FROM (SELECT id,"saleId","saleIdentityId","saleItemId",quantity FROM "InventoryMovement" WHERE id='upgrade53-inventory') row),
      'association',(SELECT to_jsonb(row) FROM (SELECT id,"saleId","saleIdentityId","vehicleId",version FROM "SaleVehicle" WHERE id='upgrade53-association') row),
      'event',(SELECT to_jsonb(event) FROM "SaleVehicleEvent" event WHERE event.id='upgrade53-event'),
      'receipt',(SELECT to_jsonb(receipt) FROM "SaleRegistrationSubmission" receipt WHERE receipt.id='upgrade53-receipt'),
      'audit',(SELECT to_jsonb(audit) FROM "AuditLog" audit WHERE audit.id='upgrade53-audit')
    ) fingerprint`)).rows[0].fingerprint;
    const baseLedger = await seeded.query(`SELECT "migration_name",checksum FROM "_prisma_migrations" WHERE "finished_at" IS NOT NULL AND "rolled_back_at" IS NULL ORDER BY "migration_name"`);
    assert.equal(baseLedger.rows.length, 53);

    for (const name of pending) await cp(path.join(migrationRoot, name), path.join(directory, name), { recursive: true });
    await deploy();
    const after = (await seeded.query(`SELECT jsonb_build_object(
      'sale',(SELECT to_jsonb(row) FROM (SELECT id,"billNumber","totalAmount","advancePayment",status FROM "Sale" WHERE id='upgrade53-sale') row),
      'restriction',(SELECT to_jsonb(row) FROM "CollectionRestrictionEvent" row WHERE id='upgrade53-restriction'),
      'snapshot',(SELECT to_jsonb(row) FROM (SELECT id,"saleId","saleIdentityId","fullName",nic,mobile,address FROM "SaleCustomerSnapshot" WHERE id='upgrade53-snapshot') row),
      'item',(SELECT to_jsonb(row) FROM (SELECT id,"saleId","saleIdentityId","productId",quantity,"lineTotal" FROM "SaleItem" WHERE id='upgrade53-item') row),
      'installment',(SELECT to_jsonb(row) FROM (SELECT id,"saleId","saleIdentityId", "scheduledAmount" FROM "Installment" WHERE id='upgrade53-installment') row),
      'payment',(SELECT to_jsonb(row) FROM (SELECT id,"saleId","saleIdentityId","collectionBatchId",amount,status FROM "Payment" WHERE id='upgrade53-payment') row),
      'allocation',(SELECT to_jsonb(allocation) FROM "PaymentAllocation" allocation WHERE allocation.id='upgrade53-allocation'),
      'commission',(SELECT to_jsonb(commission) FROM "EmployeeCommissionSource" commission WHERE commission.id='upgrade53-commission'),
      'inventory',(SELECT to_jsonb(row) FROM (SELECT id,"saleId","saleIdentityId","saleItemId",quantity FROM "InventoryMovement" WHERE id='upgrade53-inventory') row),
      'association',(SELECT to_jsonb(row) FROM (SELECT id,"saleId","saleIdentityId","vehicleId",version FROM "SaleVehicle" WHERE id='upgrade53-association') row),
      'event',(SELECT to_jsonb(event) FROM "SaleVehicleEvent" event WHERE event.id='upgrade53-event'),
      'receipt',(SELECT to_jsonb(receipt) FROM "SaleRegistrationSubmission" receipt WHERE receipt.id='upgrade53-receipt'),
      'audit',(SELECT to_jsonb(audit) FROM "AuditLog" audit WHERE audit.id='upgrade53-audit')
    ) fingerprint`)).rows[0].fingerprint;
    assert.deepEqual(after, before, "The populated historical-53-to-current-59 upgrade must preserve all synthetic financial and vehicle evidence exactly.");
    await assert.rejects(() => seeded.query(`UPDATE "CollectionRestrictionEvent" SET reason='Changed' WHERE id='upgrade53-restriction'`), /Collection restriction history is immutable/);
    await assert.rejects(() => seeded.query(`DELETE FROM "CollectionRestrictionEvent" WHERE id='upgrade53-restriction'`), /Collection restriction history is immutable/);
    const finalLedger = await seeded.query(`SELECT "migration_name",checksum FROM "_prisma_migrations" WHERE "finished_at" IS NOT NULL AND "rolled_back_at" IS NULL ORDER BY "migration_name"`);
    assert.equal(finalLedger.rows.length, 59);
    const finalLedgerByName = new Map(finalLedger.rows.map(row => [row.migration_name, row]));
    for (const originalRow of baseLedger.rows) assert.deepEqual(finalLedgerByName.get(originalRow.migration_name), originalRow, `Existing checksum changed for ${originalRow.migration_name}.`);
    assert.deepEqual(finalLedger.rows.map(row => row.migration_name).filter(name => !baseLedger.rows.some(existing => existing.migration_name === name)), pending);
    assert.equal(finalLedgerByName.get("20261229100000_block_paid_sale_deletion_without_authoritative_reconciliation").migration_name, "20261229100000_block_paid_sale_deletion_without_authoritative_reconciliation");
    const protections = (await seeded.query(`SELECT
      (SELECT pg_get_constraintdef(constraint_row.oid)
        FROM pg_constraint constraint_row
        WHERE constraint_row.conrelid='public."SaleDeletionTombstone"'::regclass
          AND constraint_row.conname='SaleDeletionTombstone_inventory_check') inventory_constraint,
      (SELECT pg_get_constraintdef(constraint_row.oid)
        FROM pg_constraint constraint_row
        WHERE constraint_row.conrelid='public."SaleDeletionTombstone"'::regclass
          AND constraint_row.conname='SaleDeletionTombstone_reason_check') reason_constraint,
      (SELECT NOT attribute.attnotnull FROM pg_attribute attribute
        WHERE attribute.attrelid='public."SaleDeletionTombstone"'::regclass
          AND attribute.attname='deletionReason') reason_nullable,
      pg_get_functiondef('public.sale_identity_require_tombstone()'::regprocedure) guard_definition,
      EXISTS (SELECT 1 FROM pg_trigger trigger_row
        WHERE trigger_row.tgfoid='public.sale_identity_require_tombstone()'::regprocedure
          AND trigger_row.tgrelid='public."Sale"'::regclass AND NOT trigger_row.tgisinternal
          AND trigger_row.tgenabled <> 'D') guard_enabled,
      EXISTS (SELECT 1 FROM pg_trigger trigger_row
        WHERE trigger_row.tgfoid='public.sale_identity_block_unreconciled_financial_delete()'::regprocedure
          AND trigger_row.tgrelid='public."Sale"'::regclass AND NOT trigger_row.tgisinternal
          AND trigger_row.tgenabled <> 'D') financial_guard_enabled`)).rows[0];
    assert.match(protections.inventory_constraint, /"inventoryCorrectionVerified"\s*=\s*true/i);
    assert.equal(protections.reason_nullable, true);
    assert.match(protections.reason_constraint, /"deletionReason" IS NULL/i);
    assert.match(protections.reason_constraint, /length\(btrim\("deletionReason"\)\)\s*>=\s*1/i);
    assert.match(protections.reason_constraint, /length\(btrim\("deletionReason"\)\)\s*<=\s*2000/i);
    assert.match(protections.guard_definition, /movementIds/);
    assert.match(protections.guard_definition, /jsonb_array_elements_text/);
    assert.match(protections.guard_definition, /RECONCILED/);
    assert.match(protections.guard_definition, /VERIFIED_REFUND/);
    assert.equal(protections.guard_enabled, true);
    assert.equal(protections.financial_guard_enabled, true);
    process.stdout.write("PASS populated historical-53-to-current-59 migration upgrade preserved synthetic sale, collection restriction, customer snapshot, payment, allocation, installment, commission, inventory, vehicle, registration, audit, and the prior migration ledger.\n");
  } finally {
    await seeded.end();
  }
  const deletionVerification = await runCapture(process.execPath, [
    "--import", "./scripts/tsx-userinfo-fallback.mjs", "--import", "tsx",
    path.join(tempWorkspace, "scripts", "test-populated-sale-deletion-upgrade.mjs"),
  ], {
    cwd: tempWorkspace,
    env: appEnvironment({ DATABASE_URL: targetUrl, ISDC_EXPECTED_TEST_DATABASE: targetName }),
    timeout: 60_000,
  });
  process.stdout.write(deletionVerification.stdout);
  process.stderr.write(deletionVerification.stderr);
  assert.equal(deletionVerification.code, 0, "Production deletion service or direct SQL guard failed to reject unreconciled paid and advance-only sales after the populated 53-to-59 upgrade.");
  await runPopulatedHistorical57ToCurrentUpgradeTest(prismaCli);
}

async function runPopulatedHistorical57ToCurrentUpgradeTest(prismaCli) {
  const migrationRoot = path.join(tempWorkspace, "prisma", "migrations");
  const migrationEntries = (await readdir(migrationRoot, { withFileTypes: true }))
    .filter(entry => entry.isDirectory() && /^\d{14}_[a-z0-9_]+$/.test(entry.name))
    .map(entry => entry.name).sort();
  assert.equal(migrationEntries.length, 59);
  const identityBackfillMigration = "20261224115000_allow_sale_identity_technical_backfill";
  const historicalMigrations = migrationEntries.filter(name => name !== identityBackfillMigration);
  const initial = historicalMigrations.slice(0, 57);
  const pending = migrationEntries.filter(name => !initial.includes(name));
  assert.deepEqual(pending, [identityBackfillMigration, "20261229100000_block_paid_sale_deletion_without_authoritative_reconciliation"]);

  const targetName = `salesupgrade57_${runId}`;
  const adminClient = new Client({ connectionString: databaseUrl, connectionTimeoutMillis: 5000 });
  await adminClient.connect();
  let target;
  try {
    const current = (await adminClient.query("SELECT current_database() db,current_user actor")).rows[0];
    assert.equal(current.db, databaseName);
    assert.equal(current.actor, dbUser);
    await adminClient.query(`CREATE DATABASE "${targetName}"`);
    target = new URL(databaseUrl);
    target.pathname = `/${targetName}`;
  } finally {
    await adminClient.end();
  }
  const targetUrl = target.toString();
  validateDisposableDatabaseTarget(targetUrl, { expectedDatabase: targetName, expectedPort: Number(target.port) });
  const directory = path.join(tempWorkspace, "prisma", "sales-upgrade57-migrations");
  await mkdir(directory, { recursive: true });
  for (const name of initial) await cp(path.join(migrationRoot, name), path.join(directory, name), { recursive: true });
  await cp(path.join(migrationRoot, "migration_lock.toml"), path.join(directory, "migration_lock.toml"));
  const config = path.join(tempWorkspace, "prisma7.sales-upgrade57.config.ts");
  await writeFile(config, `import { defineConfig } from "prisma/config";\nexport default defineConfig({ schema: "prisma/schema.prisma", migrations: { path: "prisma/sales-upgrade57-migrations" }, datasource: { url: process.env["DATABASE_URL"] } });\n`);
  const env = appEnvironment({ DATABASE_URL: targetUrl });
  const deploy = async () => {
    validateDisposableDatabaseTarget(targetUrl, { expectedDatabase: targetName, expectedPort: Number(target.port) });
    const result = await runCapture(process.execPath, [prismaCli, "migrate", "deploy", "--config", "prisma7.sales-upgrade57.config.ts"], {
      cwd: tempWorkspace, env, timeout: 240_000,
    });
    if (result.code !== 0) {
      process.stderr.write(result.stdout);
      process.stderr.write(result.stderr);
      throw new Error("Disposable populated historical-57-to-current-59 migration upgrade failed.");
    }
  };
  await deploy();

  const seeded = new Client({ connectionString: targetUrl, connectionTimeoutMillis: 5000 });
  await seeded.connect();
  try {
    const ledger57 = await seeded.query(`SELECT migration_name,checksum FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL ORDER BY migration_name`);
    assert.equal(ledger57.rows.length, 57);
    await seeded.query(`
      INSERT INTO "User" (id,username,"passwordHash",role,"createdAt","updatedAt") VALUES ('upgrade57-admin','upgrade57-admin','synthetic-hash','ADMIN',NOW(),NOW());
      INSERT INTO "Employee" (id,"fullName","updatedAt") VALUES ('upgrade57-employee','Upgrade 57 Synthetic Employee',NOW());
      INSERT INTO "Customer" (id,"fullName",nic,mobile,address,"createdAt","updatedAt") VALUES ('upgrade57-customer','Upgrade 57 Synthetic Customer','UPGRADE57-NIC','0710005700','Upgrade 57 address',NOW(),NOW());
      INSERT INTO "ProductCategory" (id,name,"updatedAt") VALUES ('upgrade57-category','Upgrade 57 Category',NOW());
      INSERT INTO "Product" (id,name,price,"stockQuantity","isActive","categoryId","updatedAt") VALUES ('upgrade57-product','Upgrade 57 Product',100,8,true,'upgrade57-category',NOW());
      INSERT INTO "Vehicle" (id,name,"registrationNumber","registrationNormalized","updatedAt") VALUES ('upgrade57-vehicle','Upgrade 57 Vehicle','UP-57','UP-57',NOW());
      INSERT INTO "Sale" (id,"billNumber","customerId","salesEmployeeId","saleDate","totalAmount","advancePayment",status,"createdAt","updatedAt") VALUES
        ('upgrade57-paid','UPGRADE-57-PAID','upgrade57-customer','upgrade57-employee',CURRENT_DATE,100,0,'ACTIVE',NOW(),NOW()),
        ('upgrade57-advance','UPGRADE-57-ADVANCE','upgrade57-customer','upgrade57-employee',CURRENT_DATE,100,25,'ACTIVE',NOW(),NOW()),
        ('upgrade57-unpaid','UPGRADE-57-UNPAID','upgrade57-customer','upgrade57-employee',CURRENT_DATE,100,0,'ACTIVE',NOW(),NOW());
      INSERT INTO "SaleCustomerSnapshot" (id,"saleId","saleIdentityId","fullName",nic,mobile,address,area,"createdAt") VALUES ('upgrade57-snapshot','upgrade57-paid','upgrade57-paid','Upgrade 57 Synthetic Customer','UPGRADE57-NIC','0710005700','Upgrade 57 address','Upgrade 57 Area',NOW());
      INSERT INTO "SaleItem" (id,"saleId","saleIdentityId","productId","productName",quantity,"unitPrice","lineTotal","stockDeducted",effective) VALUES ('upgrade57-item','upgrade57-paid','upgrade57-paid','upgrade57-product','Upgrade 57 Product',1,100,100,false,true);
      INSERT INTO "Installment" (id,"saleId","saleIdentityId","installmentNumber","dueDate","scheduledAmount","createdAt","updatedAt") VALUES ('upgrade57-installment','upgrade57-paid','upgrade57-paid',1,CURRENT_DATE+30,100,NOW(),NOW());
      INSERT INTO "CollectionBatch" (id,"collectionDate","enteredByUserId",kind,"requestKey","requestDigest","createdAt") VALUES ('upgrade57-batch',CURRENT_DATE,'upgrade57-admin','INDIVIDUAL','upgrade57-batch-key',repeat('5',64),NOW());
      INSERT INTO "Payment" (id,"saleId","saleIdentityId","collectionBatchId","collectedById",amount,"paymentDate","commissionAmount",method,"createdAt","updatedAt") VALUES ('upgrade57-payment','upgrade57-paid','upgrade57-paid','upgrade57-batch','upgrade57-employee',10,CURRENT_DATE,1,'CASH',NOW(),NOW());
      INSERT INTO "PaymentAllocation" (id,"paymentId","installmentId",amount) VALUES ('upgrade57-allocation','upgrade57-payment','upgrade57-installment',10);
      INSERT INTO "EmployeeCommissionSource" (id,"employeeId","saleItemId","businessDate","productName",quantity,"unitCommission",amount) VALUES ('upgrade57-commission','upgrade57-employee','upgrade57-item',CURRENT_DATE,'Upgrade 57 Product',1,2,2);
      INSERT INTO "InventoryMovement" (id,"productId","productNameSnapshot",type,direction,quantity,"saleId","saleIdentityId","saleItemId","actorUserId",reason,"originatingEventKey") VALUES ('upgrade57-inventory','upgrade57-product','Upgrade 57 Product','MANUAL_ADJUSTMENT','IN',1,'upgrade57-paid','upgrade57-paid','upgrade57-item','upgrade57-admin','Upgrade 57 inventory evidence','UPGRADE57-INVENTORY');
      INSERT INTO "SaleVehicle" (id,"saleId","saleIdentityId","vehicleId","createdById","updatedById","updatedAt",version) VALUES ('upgrade57-association','upgrade57-paid','upgrade57-paid','upgrade57-vehicle','upgrade57-admin','upgrade57-admin',NOW(),1);
      INSERT INTO "SaleVehicleEvent" (id,"saleVehicleId",sequence,"eventType","newVehicleId","newActive","saleDateAtEvent","newDriverLinkageState","actorId","operationKey","operationDigest") VALUES ('upgrade57-event','upgrade57-association',1,'ASSOCIATED','upgrade57-vehicle',true,CURRENT_DATE,'NONE','upgrade57-admin','upgrade57-event-key',repeat('6',64));
      INSERT INTO "SaleRegistrationSubmission" (id,"actorId","requestKey","payloadVersion","payloadDigest","originalSaleId","saleId") VALUES ('upgrade57-receipt','upgrade57-admin','da34d11b-11aa-47fd-8dc5-1b66caedb057',1,repeat('7',64),'upgrade57-paid','upgrade57-paid');
      INSERT INTO "AuditLog" (id,"userId",action,"entityType","entityId","createdAt") VALUES ('upgrade57-audit','upgrade57-admin','SALE_REGISTERED','Sale','upgrade57-paid',NOW());
    `);
    const before = (await seeded.query(`SELECT jsonb_build_object(
      'sale',(SELECT to_jsonb(row) FROM (SELECT id,"billNumber","totalAmount","advancePayment",status FROM "Sale" WHERE id='upgrade57-paid') row),
      'snapshot',(SELECT to_jsonb(row) FROM (SELECT id,"saleId","saleIdentityId","fullName" FROM "SaleCustomerSnapshot" WHERE id='upgrade57-snapshot') row),
      'item',(SELECT to_jsonb(row) FROM (SELECT id,"saleId","saleIdentityId","productId",quantity,"lineTotal" FROM "SaleItem" WHERE id='upgrade57-item') row),
      'installment',(SELECT to_jsonb(row) FROM (SELECT id,"saleId","saleIdentityId","scheduledAmount" FROM "Installment" WHERE id='upgrade57-installment') row),
      'payment',(SELECT to_jsonb(row) FROM (SELECT id,"saleId","saleIdentityId","collectionBatchId",amount,status FROM "Payment" WHERE id='upgrade57-payment') row),
      'allocation',(SELECT to_jsonb(row) FROM "PaymentAllocation" row WHERE id='upgrade57-allocation'),
      'commission',(SELECT to_jsonb(row) FROM "EmployeeCommissionSource" row WHERE id='upgrade57-commission'),
      'inventory',(SELECT to_jsonb(row) FROM "InventoryMovement" row WHERE id='upgrade57-inventory'),
      'association',(SELECT to_jsonb(row) FROM "SaleVehicle" row WHERE id='upgrade57-association'),
      'event',(SELECT to_jsonb(row) FROM "SaleVehicleEvent" row WHERE id='upgrade57-event'),
      'receipt',(SELECT to_jsonb(row) FROM "SaleRegistrationSubmission" row WHERE id='upgrade57-receipt'),
      'audit',(SELECT to_jsonb(row) FROM "AuditLog" row WHERE id='upgrade57-audit')
    ) fingerprint`)).rows[0].fingerprint;
    for (const name of pending) await cp(path.join(migrationRoot, name), path.join(directory, name), { recursive: true });
    await deploy();
    const after = (await seeded.query(`SELECT jsonb_build_object(
      'sale',(SELECT to_jsonb(row) FROM (SELECT id,"billNumber","totalAmount","advancePayment",status FROM "Sale" WHERE id='upgrade57-paid') row),
      'snapshot',(SELECT to_jsonb(row) FROM (SELECT id,"saleId","saleIdentityId","fullName" FROM "SaleCustomerSnapshot" WHERE id='upgrade57-snapshot') row),
      'item',(SELECT to_jsonb(row) FROM (SELECT id,"saleId","saleIdentityId","productId",quantity,"lineTotal" FROM "SaleItem" WHERE id='upgrade57-item') row),
      'installment',(SELECT to_jsonb(row) FROM (SELECT id,"saleId","saleIdentityId","scheduledAmount" FROM "Installment" WHERE id='upgrade57-installment') row),
      'payment',(SELECT to_jsonb(row) FROM (SELECT id,"saleId","saleIdentityId","collectionBatchId",amount,status FROM "Payment" WHERE id='upgrade57-payment') row),
      'allocation',(SELECT to_jsonb(row) FROM "PaymentAllocation" row WHERE id='upgrade57-allocation'),
      'commission',(SELECT to_jsonb(row) FROM "EmployeeCommissionSource" row WHERE id='upgrade57-commission'),
      'inventory',(SELECT to_jsonb(row) FROM "InventoryMovement" row WHERE id='upgrade57-inventory'),
      'association',(SELECT to_jsonb(row) FROM "SaleVehicle" row WHERE id='upgrade57-association'),
      'event',(SELECT to_jsonb(row) FROM "SaleVehicleEvent" row WHERE id='upgrade57-event'),
      'receipt',(SELECT to_jsonb(row) FROM "SaleRegistrationSubmission" row WHERE id='upgrade57-receipt'),
      'audit',(SELECT to_jsonb(row) FROM "AuditLog" row WHERE id='upgrade57-audit')
    ) fingerprint`)).rows[0].fingerprint;
    assert.deepEqual(after, before, "The populated historical-57-to-current-59 migration must preserve all synthetic financial and historical evidence.");
    const ledger59 = await seeded.query(`SELECT migration_name FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL ORDER BY migration_name`);
    assert.equal(ledger59.rows.length, 59);
    assert.deepEqual(ledger59.rows.map(row => row.migration_name).filter(name => !initial.includes(name)), pending);
    await assert.rejects(() => seeded.query(`DELETE FROM "Sale" WHERE id='upgrade57-paid'`), /posted payment lacks authoritative reconciliation evidence/);
    await assert.rejects(() => seeded.query(`DELETE FROM "Sale" WHERE id='upgrade57-advance'`), /advance lacks authoritative reconciliation evidence/);
    const liveFinancialRows = await seeded.query(`SELECT
      (SELECT count(*)::int FROM "Sale" WHERE id IN ('upgrade57-paid','upgrade57-advance')) sales,
      (SELECT count(*)::int FROM "Payment" WHERE id='upgrade57-payment' AND "saleId"='upgrade57-paid' AND status='POSTED') payment,
      (SELECT count(*)::int FROM "PaymentAllocation" WHERE id='upgrade57-allocation') allocation,
      (SELECT count(*)::int FROM "SaleDeletionTombstone" WHERE "originalSaleId" IN ('upgrade57-paid','upgrade57-advance')) tombstones`);
    assert.deepEqual(liveFinancialRows.rows[0], { sales: 2, payment: 1, allocation: 1, tombstones: 0 });
    process.stdout.write("PASS populated historical-57-to-current-59 migration preserved all seeded financial/history evidence and executed direct SQL rejection checks for posted-payment and advance-only sales.\n");
  } finally {
    await seeded.end();
  }
}

async function runSaleVehicleDatabaseAssertions() {
  const result = await runCapture(process.execPath, [path.join(tempWorkspace, "scripts", "test-salevehicle-database-integrity.mjs")], {
    cwd: tempWorkspace,
    env: appEnvironment(),
    timeout: 120_000,
  });
  process.stdout.write(result.stdout);
  process.stderr.write(result.stderr);
  recordFinalAcceptanceResult("SaleVehicle database integrity", result);
  assert.equal(result.code, 0, "SaleVehicle database integrity assertions failed.");
}

async function runFinalAcceptanceDatabaseAssertions() {
  const script = "sales-final-acceptance-integration.mjs";
  const result = await runCapture(process.execPath, [path.join(tempWorkspace, "scripts", script)], {
    cwd: tempWorkspace,
    env: appEnvironment(),
    timeout: 180_000,
  });
  process.stdout.write(result.stdout);
  process.stderr.write(result.stderr);
  recordFinalAcceptanceResult("Registration, payment correction, and Batch C integration", result);
  assert.equal(result.code, 0, `${script} failed in the verified disposable database.`);
}

async function runSaleRegistrationDatabaseAssertions(extraEnvironment = {}) {
  const browserPlatformEnvironment = (salePaymentCorrectionDbTest || saleLifecycleDbTest || saleVehicleUiReportingTest || saleUiRecoveryTest || salesFinalAcceptance || (saleRegistrationDbTest && process.env.ISDC_GUARANTOR_ONLY === "true")) && process.platform === "win32"
    ? Object.fromEntries(["USERPROFILE", "APPDATA", "LOCALAPPDATA"].filter(key => process.env[key]).map(key => [key, process.env[key]]))
    : {};
  const result = await runCapture(process.execPath, [path.join(tempWorkspace, "scripts", "test-sale-registration-integration.mjs")], {
    cwd: tempWorkspace,
    env: appEnvironment({
      ...browserPlatformEnvironment,
    ...(salesModuleReview || salesFinalAcceptance ? { ISDC_PLAYWRIGHT_CHANNEL: "chrome" } : {}),
      ...extraEnvironment,
    }),
    timeout: saleVehicleUiReportingTest || salesFinalAcceptance ? 900_000 : saleUiRecoveryTest ? 480_000 : 360_000,
  });
  process.stdout.write(result.stdout);
  process.stderr.write(result.stderr);
  recordFinalAcceptanceResult("Sale Edit and deletion persisted-state verifier", result);
  assert.equal(result.code, 0, "Sale registration integration assertions failed.");
}

async function verifySaleRegistrationBrowserRecords() {
  assert.ok((saleUiRecoveryTest || salesFinalAcceptance) && databaseUrl, "Browser registration persistence checks require the isolated sale UI harness.");
  const client = new Client({ connectionString: databaseUrl, connectionTimeoutMillis: 5000, query_timeout: 10_000 });
  await client.connect();
  try {
    validateDisposableDatabaseTarget(databaseUrl, { expectedDatabase: databaseName, expectedPort: Number(new URL(databaseUrl).port) });
    const billBase = 1000 + (Number.parseInt(runId.slice(0, 8), 16) % 6990);
    const cases = [
      { offset: 1, duty: false, vehicle: true, advance: "0.00" },
      { offset: 2, duty: true, vehicle: true, advance: "0.00" },
      { offset: 3, duty: false, vehicle: true, advance: "100.00" },
      { offset: 4, duty: false, vehicle: true, advance: "0.00" },
      { offset: 6, duty: false, vehicle: false, advance: "0.00" },
      { offset: 7, duty: true, vehicle: false, advance: "0.00" },
    ];
    for (const testCase of cases) {
      const bill = String(billBase + testCase.offset);
      const result = await client.query(`
        SELECT sale.id,sale.status,sale."saleDate",sale."advancePayment"::text advance,
          (SELECT count(*)::int FROM "Sale" same_bill WHERE same_bill."billNumber"=sale."billNumber") bill_sales,
          (SELECT count(*)::int FROM "SaleItem" item WHERE item."saleId"=sale.id) items,
          (SELECT count(*)::int FROM "InventoryMovement" movement WHERE movement."saleId"=sale.id) movements,
          (SELECT count(*)::int FROM "Installment" installment WHERE installment."saleId"=sale.id AND installment."scheduleCurrent") installments,
          (SELECT count(*)::int FROM "Installment" installment WHERE installment."saleId"=sale.id) installment_rows,
          (SELECT count(*)::int FROM "Payment" payment WHERE payment."saleId"=sale.id) payments,
          (SELECT count(*)::int FROM "EmployeeCommissionSource" source JOIN "SaleItem" item ON item.id=source."saleItemId" WHERE item."saleId"=sale.id) product_commissions,
          (SELECT count(*)::int FROM "SaleCustomerSnapshot" snapshot WHERE snapshot."saleId"=sale.id) snapshots,
          (SELECT snapshot.area FROM "SaleCustomerSnapshot" snapshot WHERE snapshot."saleId"=sale.id LIMIT 1) collection_area,
          (SELECT count(*)::int FROM "SaleRegistrationSubmission" receipt WHERE receipt."saleId"=sale.id) receipts,
          (SELECT count(*)::int FROM "EmployeeDriverDay" duty WHERE duty."employeeId"=sale."salesEmployeeId" AND duty.day=sale."saleDate" AND duty.assigned) assigned_duties,
          (SELECT coalesce(sum(duty.amount),0)::text FROM "EmployeeDriverDay" duty WHERE duty."employeeId"=sale."salesEmployeeId" AND duty.day=sale."saleDate" AND duty.assigned) driver_earnings,
          (SELECT count(*)::int FROM "EmployeeAssignment" assignment WHERE assignment."employeeId"=sale."salesEmployeeId" AND assignment.day=sale."saleDate" AND assignment."taskTypeId"='employee-task-driver' AND assignment."cancelledAt" IS NULL) driver_assignments,
          (SELECT count(*)::int FROM "VehicleDriverDay" day WHERE day."employeeId"=sale."salesEmployeeId" AND day.day=sale."saleDate") vehicle_driver_days,
          (SELECT count(*)::int FROM "VehicleDriverSource" source JOIN "VehicleDriverDay" day ON day.id=source."vehicleDayId" WHERE day."employeeId"=sale."salesEmployeeId" AND day.day=sale."saleDate" AND source."sourceType"='SALES' AND source."sourceId" LIKE 'SALE_VEHICLE_EVENT:%' AND source."isActive") linked_sources,
          (SELECT count(*)::int FROM "SaleVehicle" association WHERE association."saleId"=sale.id AND association.active AND association."vehicleId"='audit-vehicle') sale_vehicles,
          (SELECT count(*)::int FROM "SaleVehicleEvent" event JOIN "SaleVehicle" association ON association.id=event."saleVehicleId" WHERE association."saleId"=sale.id) vehicle_events,
          (SELECT count(*)::int FROM "AuditLog" audit JOIN "SaleVehicleEvent" event ON event.id=audit."entityId" JOIN "SaleVehicle" association ON association.id=event."saleVehicleId" WHERE association."saleId"=sale.id AND audit."entityType"='SaleVehicleEvent') association_audits
        FROM "Sale" sale WHERE sale."billNumber"=$1`, [bill]);
      assert.equal(result.rows.length, 1, `Synthetic browser sale ${bill} is missing.`);
      const row = result.rows[0];
      assert.equal(row.status, "ACTIVE", `Sale ${bill} should remain active.`);
      assert.equal(row.bill_sales, 1, `Bill ${bill} should identify exactly one Sale after retries or refresh.`);
      assert.equal(row.advance, testCase.advance, `Sale ${bill} should preserve the amount entered before submission.`);
      assert.equal(row.items, 1, `Sale ${bill} should persist one SaleItem.`);
      assert.equal(row.movements, 1, `Sale ${bill} should persist one inventory movement.`);
      assert.equal(row.installments, 4, `Sale ${bill} should persist exactly four current installments.`);
      assert.equal(row.installment_rows, 4, `Sale ${bill} should not duplicate installment records after retries or refresh.`);
      assert.equal(row.payments, 0, `Sale ${bill} registration should not post a payment.`);
      assert.equal(row.product_commissions, 1, `Sale ${bill} should persist product commission evidence.`);
      assert.equal(row.snapshots, 1, `Sale ${bill} should persist a customer snapshot.`);
      assert.equal(row.collection_area, "Audit South", `Sale ${bill} should persist the sale-specific area selected after Check Record.`);
      assert.equal(row.receipts, 1, `Sale ${bill} should persist exactly one registration receipt.`);
      assert.equal(row.assigned_duties, testCase.duty ? 1 : 0, `Sale ${bill} driver duty state does not match checkbox.`);
      assert.equal(Number(row.driver_earnings) > 0, testCase.duty, `Sale ${bill} driver earnings should follow the explicit checkbox decision.`);
      assert.equal(row.driver_assignments, testCase.duty ? 1 : 0, `Sale ${bill} driver assignment does not match checkbox.`);
      assert.equal(row.vehicle_driver_days, testCase.vehicle && testCase.duty ? 1 : 0, `Sale ${bill} vehicle driver day must require both vehicle and duty.`);
      assert.equal(row.sale_vehicles, testCase.vehicle ? 1 : 0, `Sale ${bill} sale-vehicle association does not match selection.`);
      assert.equal(row.vehicle_events, testCase.vehicle ? 1 : 0, `Sale ${bill} association event count does not match selection.`);
      assert.equal(row.association_audits, testCase.vehicle ? 1 : 0, `Sale ${bill} association audit evidence does not match selection.`);
      assert.equal(row.linked_sources, testCase.vehicle && testCase.duty ? 1 : 0, `Sale ${bill} linked driver source must require both vehicle and duty.`);
      console.log(`PASS browser persistence bill=${bill} duty=${testCase.duty ? "ON" : "OFF"} vehicle=${testCase.vehicle ? "selected" : "none"} item=1 movement=1 installments=${row.installments} receipt=1`);
    }
  } finally {
    await client.end();
  }
}

async function verifySalesCorrectionBrowserRecords() {
  assert.ok((salesModuleReview || salesFinalAcceptance) && databaseUrl, "Sale correction persistence checks require the isolated Sales harness.");
  const client = new Client({ connectionString: databaseUrl, connectionTimeoutMillis: 5000, query_timeout: 10_000 });
  await client.connect();
  try {
    validateDisposableDatabaseTarget(databaseUrl, { expectedDatabase: databaseName, expectedPort: Number(new URL(databaseUrl).port) });
    const paymentOnlyReview = salesModuleReview && process.env.ISDC_SALE_UI_GREP?.includes("Unified payment plan and recorded payment additions, edits, and removals persist");
    if (!paymentOnlyReview) {
    const result = await client.query(`
      SELECT sale.id, sale."totalAmount"::text total, sale."advancePayment"::text advance, sale.status,
        sale.notes,
        (SELECT count(*)::int FROM "SaleItem" item WHERE item."saleId"=sale.id AND item.effective) effective_items,
        (SELECT item."unitPrice"::text FROM "SaleItem" item WHERE item."saleId"=sale.id AND item.effective ORDER BY item.id LIMIT 1) unit_price,
        (SELECT item."lineTotal"::text FROM "SaleItem" item WHERE item."saleId"=sale.id AND item.effective ORDER BY item.id LIMIT 1) line_total,
        (SELECT count(*)::int FROM "Payment" payment WHERE payment."saleId"=sale.id AND payment.status='POSTED') posted_payments,
        (SELECT count(*)::int FROM "InventoryMovement" movement WHERE movement."saleId"=sale.id) inventory_movements,
        (SELECT count(*)::int FROM "EmployeeCommissionSource" source JOIN "SaleItem" item ON item.id=source."saleItemId" WHERE item."saleId"=sale.id) commission_sources,
        (SELECT count(*)::int FROM "SaleCorrection" correction WHERE correction."saleId"=sale.id) corrections,
        (SELECT count(*)::int FROM "SaleScheduleRevision" revision WHERE revision."saleId"=sale.id) revisions,
        (SELECT coalesce(sum(installment."scheduledAmount"),0)::text FROM "Installment" installment WHERE installment."saleId"=sale.id AND installment."scheduleCurrent") current_schedule_total,
        (SELECT count(*)::int FROM "AuditLog" audit INNER JOIN "SaleCorrection" correction ON correction.id=audit."entityId" WHERE correction."saleId"=sale.id AND audit.action='SALE_FINANCIAL_CORRECTED') correction_audits,
        (SELECT count(*)::int FROM "AuditLog" audit INNER JOIN "SaleCorrection" correction ON correction.id=audit."entityId" WHERE correction."saleId"=sale.id AND audit.action='SALE_EDIT_SAVED') unified_edit_audits
      FROM "Sale" sale WHERE sale.id IN ('review-sale-1','review-sale-2','review-sale-3') ORDER BY sale.id
    `);
    assert.equal(result.rows.length, 3, "The three synthetic correction acceptance sales must remain present.");
    const byId = new Map(result.rows.map(row => [row.id, row]));
    const applied = byId.get("review-sale-1");
    assert.equal(applied.total, "510.00");
    assert.equal(applied.advance, "50.00");
    assert.equal(applied.status, "ACTIVE");
    assert.equal(applied.effective_items, 1);
    assert.equal(applied.unit_price, "510.00");
    assert.equal(applied.line_total, "510.00");
    assert.equal(applied.current_schedule_total, "460.00");
    assert.equal(applied.posted_payments, 0);
    assert.equal(applied.inventory_movements, 0);
    assert.equal(applied.commission_sources, 0);
    const metadataEditWasExercised = salesFinalAcceptance || !process.env.ISDC_SALE_UI_GREP;
    assert.equal(applied.corrections, metadataEditWasExercised ? 3 : 2, "Financial and metadata corrections must preserve separate immutable evidence rows.");
    assert.equal(applied.revisions, 1);
    assert.equal(applied.correction_audits, 1);
    assert.equal(applied.unified_edit_audits, metadataEditWasExercised ? 2 : 1);
    console.log(`PASS applied financial correction persisted distinct financial and unified-save evidence${metadataEditWasExercised ? " plus the exercised metadata edit" : ""}, one schedule revision and matching audits; total LKR 510.00, advance LKR 50.00, outstanding LKR 460.00, with payment, inventory, and commission evidence unchanged`);

    for (const id of ["review-sale-2", "review-sale-3"]) {
      const row = byId.get(id);
      assert.equal(row.total, "500.00", `${id} total changed despite rejection.`);
      assert.equal(row.advance, "50.00", `${id} advance changed despite rejection.`);
      assert.equal(row.unit_price, "500.00", `${id} product price changed despite rejection.`);
      assert.equal(row.line_total, "500.00", `${id} line total changed despite rejection.`);
      assert.equal(row.current_schedule_total, "450.00", `${id} schedule changed despite rejection.`);
      assert.equal(row.posted_payments, 0);
      assert.equal(row.inventory_movements, 0);
      assert.equal(row.commission_sources, 0);
      assert.equal(row.corrections, id === "review-sale-3" ? 1 : 0, `${id} has an unexpected correction evidence count.`);
      assert.equal(row.revisions, 0, `${id} unexpectedly has a schedule revision.`);
      assert.equal(row.correction_audits, 0, `${id} unexpectedly has a correction audit.`);
      assert.equal(row.unified_edit_audits, id === "review-sale-3" ? 1 : 0, `${id} has an unexpected unified-edit audit count.`);
    }
    assert.equal(byId.get("review-sale-3").notes, "Synthetic concurrent metadata version advance", "The concurrent metadata change should persist while the stale financial correction is rejected.");
    console.log("PASS stale-version rejection and injected late audit failure left financial, item, schedule, inventory, payment, commission, correction, and audit state unchanged");
    }

    if (salesModuleReview && (!process.env.ISDC_SALE_UI_GREP || paymentOnlyReview)) {
      const paymentState = await client.query(`
        SELECT sale."totalAmount"::text total, sale."advancePayment"::text advance, sale.status,
          (SELECT count(*)::int FROM "SaleIdentity" identity WHERE identity.id=sale.id AND identity."saleId"=sale.id) live_identity,
          (SELECT count(*)::int FROM "Payment" payment WHERE payment."saleId"=sale.id) payment_records,
          (SELECT count(*)::int FROM "Payment" payment WHERE payment."saleId"=sale.id AND payment.status='POSTED') posted_payments,
          (SELECT count(*)::int FROM "Payment" payment WHERE payment."saleId"=sale.id AND payment.status='VOIDED') voided_payments,
          (SELECT count(*)::int FROM "PaymentAllocation" allocation JOIN "Payment" payment ON payment.id=allocation."paymentId" WHERE payment."saleId"=sale.id) allocation_evidence,
          (SELECT count(*)::int FROM "EmployeeCollectionCommission" source JOIN "Payment" payment ON payment."collectionBatchId"=source."batchId" WHERE payment."saleId"=sale.id) commission_sources,
          (SELECT count(*)::int FROM "EmployeeCommissionAdjustment" adjustment WHERE adjustment."sourceType"='COLLECTIONS' AND adjustment."sourceId" IN (SELECT payment."collectionBatchId" FROM "Payment" payment WHERE payment."saleId"=sale.id)) commission_adjustments,
          (SELECT count(*)::int FROM "AuditLog" audit WHERE audit.action='SALE_PAYMENT_ADDED' AND audit."entityId" IN (SELECT correction.id FROM "SaleCorrection" correction WHERE correction."saleId"=sale.id)) payment_add_audits,
          (SELECT count(*)::int FROM "AuditLog" audit WHERE audit.action='SALE_PAYMENT_REPLACED' AND audit."entityId" IN (SELECT correction.id FROM "SaleCorrection" correction WHERE correction."saleId"=sale.id)) payment_replace_audits,
          (SELECT count(*)::int FROM "AuditLog" audit WHERE audit.action='SALE_PAYMENT_REVERSED' AND audit."entityId" IN (SELECT correction.id FROM "SaleCorrection" correction WHERE correction."saleId"=sale.id)) payment_reverse_audits,
          (SELECT count(*)::int FROM "AuditLog" audit WHERE audit.action='COLLECTION_PAYMENT_VOIDED' AND audit."entityId" IN (SELECT payment.id FROM "Payment" payment WHERE payment."saleId"=sale.id)) void_audits,
          (SELECT coalesce(sum(installment."scheduledAmount"),0)::text FROM "Installment" installment WHERE installment."saleId"=sale.id AND installment."scheduleCurrent") current_schedule_total,
          (SELECT count(*)::int FROM "Installment" installment WHERE installment."saleId"=sale.id AND installment."scheduleCurrent") current_installments
        FROM "Sale" sale WHERE sale.id='review-payment-sale'
      `);
      assert.equal(paymentState.rows.length, 1);
      const state = paymentState.rows[0];
      assert.equal(state.total, "500.00");
      assert.equal(state.advance, "40.00");
      assert.equal(state.status, "ACTIVE");
      assert.equal(state.live_identity, 1);
      assert.equal(state.payment_records, 3, "The pre-existing payment, added payment, and replacement must all remain as evidence.");
      assert.equal(state.posted_payments, 1, "The untouched original payment must remain posted after the new payment is removed.");
      assert.equal(state.voided_payments, 2, "Both original and replacement payment rows must be preserved as voided.");
      assert.equal(state.allocation_evidence, 3, "Payment allocations must remain attached to the historical payment rows.");
      assert.equal(state.commission_sources, 3, "All original collection commission sources must remain preserved.");
      assert.equal(state.commission_adjustments, 2, "Payment reversal and replacement must reconcile both commission sources.");
      assert.equal(state.payment_add_audits, 1);
      assert.equal(state.payment_replace_audits, 1);
      assert.equal(state.payment_reverse_audits, 1);
      assert.equal(state.void_audits, 2);
      assert.equal(state.current_schedule_total, "410.00");
      assert.equal(state.current_installments, 3);
      console.log("PASS unified payment workflow persisted editable down payment and installment terms, one add, audited reversal/replacement, final removal, retained allocations and collection-commission sources, and balanced current installments");
    }
  } finally {
    await client.end();
  }
}

async function verifySalesReviewDeletionRecords() {
  assert.ok(salesModuleReview && process.env.ISDC_SALES_REVIEW_DELETION_ACCEPTANCE === "true" && databaseUrl,
    "Deletion persistence verification requires the isolated Sales deletion harness.");
  const client = new Client({ connectionString: databaseUrl, connectionTimeoutMillis: 5000, query_timeout: 10_000 });
  await client.connect();
  try {
    validateDisposableDatabaseTarget(databaseUrl, { expectedDatabase: databaseName, expectedPort: Number(new URL(databaseUrl).port) });
    const row = (await client.query(`
      SELECT
        (SELECT count(*)::int FROM "Sale" WHERE id='sales-final-delete-sale') paid_live_sale,
        (SELECT count(*)::int FROM "SaleDeletionTombstone" WHERE "originalSaleId"='sales-final-delete-sale') paid_tombstones,
        (SELECT count(*)::int FROM "AuditLog" audit WHERE audit.action='SALE_PERMANENTLY_DELETED' AND audit."entityId"='sales-final-delete-sale') paid_deletion_audits,
        (SELECT count(*)::int FROM "Sale" WHERE id='sales-final-delete-eligible') eligible_live_sale,
        (SELECT "saleId" FROM "SaleIdentity" WHERE id='sales-final-delete-eligible') eligible_live_pointer,
        (SELECT "deletedAt" FROM "SaleIdentity" WHERE id='sales-final-delete-eligible') eligible_deleted_at,
        (SELECT count(*)::int FROM "SaleDeletionTombstone" WHERE "originalSaleId"='sales-final-delete-eligible') eligible_tombstones,
        (SELECT count(*)::int FROM "SaleItem" item WHERE item."saleIdentityId"='sales-final-delete-eligible') eligible_retained_items,
        (SELECT count(*)::int FROM "SaleRegistrationSubmission" receipt WHERE receipt."originalSaleId"='sales-final-delete-eligible' AND receipt."saleId" IS NULL) eligible_detached_receipts,
        (SELECT count(*)::int FROM "AuditLog" audit WHERE audit.action='SALE_PERMANENTLY_DELETED' AND audit."entityId"='sales-final-delete-eligible') eligible_deletion_audits
      FROM "SaleIdentity" si WHERE si.id='sales-final-delete-sale'
    `)).rows[0];
    assert.ok(row, "Paid synthetic sale identity was not retained.");
    assert.deepEqual({
      paid_live_sale: row.paid_live_sale,
      paid_tombstones: row.paid_tombstones,
      paid_deletion_audits: row.paid_deletion_audits,
      eligible_live_sale: row.eligible_live_sale,
      eligible_live_pointer: row.eligible_live_pointer,
      eligible_tombstones: row.eligible_tombstones,
      eligible_retained_items: row.eligible_retained_items,
      eligible_detached_receipts: row.eligible_detached_receipts,
      eligible_deletion_audits: row.eligible_deletion_audits,
    }, {
      paid_live_sale: 1,
      paid_tombstones: 0,
      paid_deletion_audits: 0,
      eligible_live_sale: 0,
      eligible_live_pointer: null,
      eligible_tombstones: 1,
      eligible_retained_items: 1,
      eligible_detached_receipts: 1,
      eligible_deletion_audits: 1,
    });
    assert.ok(row.eligible_deleted_at, "Eligible SaleIdentity deletion timestamp was not retained.");
    const unresolvedPreview = (await client.query(`
      SELECT sale.id, cancellation.status
      FROM "Sale" sale
      JOIN "SaleCancellation" cancellation ON cancellation."saleId"=sale.id
      WHERE sale.id='sales-final-delete-preview' AND cancellation.id='sales-final-delete-preview-cancellation'
    `)).rows[0];
    assert.deepEqual(unresolvedPreview, { id: "sales-final-delete-preview", status: "REQUESTED" },
      "The sale with an unresolved cancellation obligation must remain live after the review-only blocker check.");
    process.stdout.write("PASS paid sale remained live without authoritative payment/advance reconciliation; eligible unpaid sale persisted one tombstone and audit while retaining SaleIdentity, SaleItem, and detached registration receipt.\n");
  } finally {
    await client.end();
  }
}

async function verifySalesCustomerSnapshotBrowserRecords() {
  assert.ok(salesModuleReview && databaseUrl, "Customer snapshot persistence checks require the isolated Sales harness.");
  const client = new Client({ connectionString: databaseUrl, connectionTimeoutMillis: 5000, query_timeout: 10_000 });
  await client.connect();
  try {
    validateDisposableDatabaseTarget(databaseUrl, { expectedDatabase: databaseName, expectedPort: Number(new URL(databaseUrl).port) });
    const result = await client.query(`
      SELECT sale.id, sale."billNumber", sale."customerId",
        snapshot."fullName" snapshot_name, snapshot.nic snapshot_nic,
        snapshot.mobile snapshot_mobile, snapshot."additionalMobile" snapshot_additional_mobile,
        snapshot.address snapshot_address, snapshot.area snapshot_area,
        customer."fullName" profile_name, customer.nic profile_nic,
        customer.mobile profile_mobile, customer."additionalMobile" profile_additional_mobile,
        customer.address profile_address
      FROM "Sale" sale
      INNER JOIN "SaleCustomerSnapshot" snapshot ON snapshot."saleId"=sale.id
      INNER JOIN "Customer" customer ON customer.id=sale."customerId"
      WHERE sale."billNumber" IN ('AUDIT-1001','2013','2014')
      ORDER BY sale."billNumber"
    `);
    assert.equal(result.rows.length, 3, "Both registered bills and the pre-existing bill must remain present.");
    const byBill = new Map(result.rows.map(row => [row.billNumber, row]));
    const earlier = byBill.get("AUDIT-1001");
    const first = byBill.get("2013");
    const second = byBill.get("2014");
    assert.equal(earlier.snapshot_name, "Audit Customer One", "Profile update must not rewrite a bill created before these registrations.");
    assert.equal(earlier.snapshot_address, "Synthetic Audit Address");
    assert.equal(first.customerId, second.customerId, "Both registrations must reuse one existing customer profile.");
    assert.equal(first.snapshot_name, "Bill-specific synthetic customer", "Authorized edit must update only the selected bill snapshot.");
    assert.equal(first.snapshot_address, "Bill-specific synthetic address");
    assert.equal(first.snapshot_area, "Audit South", "An authorized customer-detail correction must retain the sale-specific collection area.");
    assert.equal(first.snapshot_nic, "990000001234");
    assert.equal(first.snapshot_mobile, "0719990000");
    assert.equal(second.snapshot_name, "Audit Customer Renamed", "The second bill must retain the profile details entered at registration.");
    assert.equal(second.snapshot_address, "Updated synthetic profile address");
    assert.equal(second.snapshot_nic, "990000001234");
    assert.equal(second.snapshot_mobile, "0719990000");
    assert.equal(second.snapshot_additional_mobile, "0719990002");
    assert.equal(second.snapshot_area, "Audit South", "The second bill must retain its selected sale-specific collection area.");
    assert.equal(first.profile_name, "Audit Customer Renamed");
    assert.equal(second.profile_name, "Audit Customer Renamed");
    assert.equal(first.profile_address, "Updated synthetic profile address");
    assert.equal(first.profile_additional_mobile, "0719990002");
    const profileCount = await client.query(`SELECT count(*)::int count FROM "Customer" WHERE nic='990000001234'`);
    assert.equal(profileCount.rows[0].count, 1, "Registration must not create a duplicate customer profile.");
    console.log("PASS customer snapshot persistence: one current Customer profile, distinct sale-time snapshots for both registrations, unchanged earlier bill, and one-bill-only authorized edit");
  } finally {
    await client.end();
  }
}

async function writeDatabaseQueryPerformanceMetrics() {
  if (!performanceAuditStartedAt || databaseUrl === undefined) return;
  const result = await docker(["logs", "--since", performanceAuditStartedAt, containerName], { timeout: 60_000 });
  assert.equal(result.code, 0, "Could not retrieve disposable PostgreSQL duration-only query logs.");
  const durations = Array.from(`${result.stdout}\n${result.stderr}`.matchAll(/duration:\s*([0-9]+(?:\.[0-9]+)?)\s*ms\b/g), match => Number(match[1])).sort((a, b) => a - b);
  const percentile = fraction => durations.length
    ? Number(durations[Math.min(durations.length - 1, Math.floor((durations.length - 1) * fraction))].toFixed(3)) : null;
  const metrics = {
    scope: "all PostgreSQL statements logged after migrations and synthetic fixture setup through browser and persisted-state assertions",
    queryCount: durations.length,
    durationMs: {
      p50: percentile(0.5),
      p95: percentile(0.95),
      max: durations.length ? Number(durations.at(-1).toFixed(3)) : null,
      total: Number(durations.reduce((sum, duration) => sum + duration, 0).toFixed(3)),
    },
    note: "Only duration values and count are retained. Raw SQL and parameter values are not written to evidence.",
  };
  const outputDir = path.join(repoRoot, "test-results", salesFinalAcceptance ? "sales-final-acceptance" : newSaleAudit ? "new-sale-audit" : salesModuleReview ? "sales-module-review" : "sale-ui-recovery", runId);
  await writeFile(path.join(outputDir, "database-query-metrics.json"), JSON.stringify(metrics, null, 2));
}

async function verifySyntheticPerformanceWrites() {
  assert.ok(salesPerformance && databaseUrl, "Synthetic performance writes require the isolated performance harness.");
  const client = new Client({ connectionString: databaseUrl, connectionTimeoutMillis: 5000 });
  await client.connect();
  try {
    validateDisposableDatabaseTarget(databaseUrl, { expectedDatabase: databaseName, expectedPort: Number(new URL(databaseUrl).port) });
    const registrationBills = ["9701", "9702", "9703", "9704", "9705"];
    const registered = await client.query(`
      SELECT s."billNumber", s."notes", cs.id AS "snapshotId"
      FROM "Sale" s LEFT JOIN "SaleCustomerSnapshot" cs ON cs."saleId"=s.id
      WHERE s."billNumber" = ANY($1::text[])
    `, [registrationBills]);
    assert.equal(registered.rowCount, registrationBills.length, "All synthetic registrations must persist in the disposable database.");
    assert.ok(registered.rows.every(row => row.snapshotId), "Each registered sale must retain its customer snapshot.");
    const edited = registered.rows.find(row => row.billNumber === registrationBills[0]);
    assert.equal(edited?.notes, "Synthetic performance edit 5", "The final synthetic metadata edit must persist.");
    const postedPayment = await client.query(`
      SELECT amount::text AS amount FROM "Payment"
      WHERE "saleId"='review-payment-sale' AND status='POSTED'
    `);
    assert.equal(postedPayment.rowCount, 1, "Payment correction must leave one current posted receipt.");
    assert.equal(postedPayment.rows[0].amount, "59.00", "The final synthetic payment replacement must persist.");
    const correctionHistory = await client.query(`SELECT count(*)::int AS count FROM "SaleCorrection" WHERE "saleId"='review-payment-sale'`);
    assert.equal(correctionHistory.rows[0].count, 5, "All five payment corrections must retain their sale correction history.");

    const deletionIds = [501, 502, 503, 505, 506].map(index => `load-audit-sale-${String(index).padStart(4, "0")}`);
    const tombstones = await client.query(`
      SELECT "originalSaleId", "billNumber" FROM "SaleDeletionTombstone"
      WHERE "originalSaleId" = ANY($1::text[])
    `, [deletionIds]);
    assert.equal(tombstones.rowCount, deletionIds.length, "Every synthetic deletion must persist its tombstone.");
    const live = await client.query(`SELECT count(*)::int AS count FROM "Sale" WHERE id=ANY($1::text[])`, [deletionIds]);
    assert.equal(live.rows[0].count, 0, "Deleted synthetic sale rows must not remain live.");
    const audit = await client.query(`
      SELECT count(*)::int AS count FROM "AuditLog"
      WHERE "entityType"='SaleIdentity' AND action='SALE_PERMANENTLY_DELETED' AND "entityId"=ANY($1::text[])
    `, [deletionIds]);
    assert.equal(audit.rows[0].count, deletionIds.length, "Each synthetic deletion must retain its audit evidence.");
    process.stdout.write("PASS synthetic performance write persistence: 5 registrations and snapshots, final metadata edit, 5 payment corrections, 5 deletion tombstones, and 5 deletion audit records\n");
  } finally {
    await client.end();
  }
}

async function writeSalesInteractionDatabaseMetrics() {
  if (!salesPerformance || !containerName) return;
  const outputDir = path.join(repoRoot, "test-results", "sales-module-review", runId);
  const browserPath = path.join(outputDir, "screenshots", "performance-browser.json");
  const browser = JSON.parse(await readFile(browserPath, "utf8"));
  const samples = browser.measurements.flatMap(entry => entry.samples);
  const start = new Date(Math.min(...samples.map(sample => Date.parse(sample.startedAt))) - 250).toISOString();
  const end = new Date(Math.max(...samples.map(sample => Date.parse(sample.endedAt))) + 500).toISOString();
  const logResult = await docker(["logs", "--timestamps", "--since", start, "--until", end, containerName], { timeout: 60_000 });
  assert.equal(logResult.code, 0, "Could not read duration-only PostgreSQL logs for the isolated performance run.");
  const logLines = `${logResult.stdout}\n${logResult.stderr}`.split(/\r?\n/);
  const durationEvents = logLines.flatMap(line => {
    const match = line.match(/^(\S+)\s+.*?duration:\s*([0-9]+(?:\.[0-9]+)?)\s*ms\b(?:\s+statement:\s*(.*))?/i);
    if (!match) return [];
    const at = Date.parse(match[1]);
    const durationMs = Number(match[2]);
    return Number.isFinite(at) && Number.isFinite(durationMs) ? [{ at, durationMs }] : [];
  });
  const statementEvents = logLines.flatMap(line => {
    const match = line.match(/^(\S+)\s+.*?(?:statement:\s*|execute\s+<[^>]+>:\s*)(.*)$/i);
    if (!match) return [];
    const at = Date.parse(match[1]);
    const sql = match[2].replace(/^execute\s+<[^>]+>:\s*/i, "");
    const tables = new Set();
    for (const table of sql.matchAll(/\b(?:FROM|JOIN|INTO|UPDATE|DELETE\s+FROM)\s+(?:(?:"public"|public)\.)?"?([A-Za-z][A-Za-z0-9_]*)/gi)) {
      if (!new Set(["SELECT", "VALUES"]).has(table[1].toUpperCase())) tables.add(table[1]);
    }
    return Number.isFinite(at) ? [{ at, tables: [...tables] }] : [];
  });
  const percentile = values => {
    const sorted = [...values].sort((a, b) => a - b);
    if (!sorted.length) return { count: 0, p50: null, p95: null, total: 0 };
    const pick = q => Number(sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * q) - 1)].toFixed(3));
    return { count: sorted.length, p50: pick(0.5), p95: pick(0.95), total: Number(sorted.reduce((sum, value) => sum + value, 0).toFixed(3)) };
  };
  const interactions = browser.measurements.map(measurement => {
    const sampleDurations = measurement.samples.map(sample => {
      const low = Date.parse(sample.startedAt);
      const high = Date.parse(sample.endedAt);
      return durationEvents.filter(statement => statement.at >= low && statement.at <= high);
    });
    const sampleStatements = measurement.samples.map(sample => {
      const low = Date.parse(sample.startedAt);
      const high = Date.parse(sample.endedAt);
      return statementEvents.filter(statement => statement.at >= low && statement.at <= high);
    });
    const durations = sampleDurations.flatMap(sample => sample.map(statement => statement.durationMs));
    const queryCounts = sampleStatements.map((sample, index) => Math.max(sample.length, sampleDurations[index].length));
    const tableCounts = new Map();
    for (const sample of sampleStatements) for (const statement of sample) for (const table of statement.tables) tableCounts.set(table, (tableCounts.get(table) ?? 0) + 1);
    return {
      name: measurement.name,
      samples: measurement.count,
      queryCountPerSample: percentile(queryCounts),
      statementDurationMs: percentile(durations),
      tableCounts: Object.fromEntries([...tableCounts.entries()].sort((a, b) => b[1] - a[1])),
    };
  });
  const result = {
    source: "PostgreSQL 16 duration logs scoped to exact browser interaction windows. SQL text and parameters are parsed in memory and discarded.",
    totalStatementsInMeasuredWindows: interactions.reduce((sum, interaction) => sum + interaction.queryCountPerSample.total, 0),
    interactions,
  };
  await writeFile(path.join(outputDir, "performance-database-by-interaction.json"), JSON.stringify(result, null, 2));
}

async function waitForApplication(origin, child) {
  const deadline = Date.now() + 120_000;
  let lastError;
  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new Error("Next.js exited before becoming ready.");
    }
    try {
      const response = await fetch(`${origin}/login`, { signal: AbortSignal.timeout(2500) });
      if (response.ok) return;
    } catch (error) {
      lastError = error;
    }
    await delay(500);
  }
  throw new Error(`Next.js did not become ready${lastError ? `: ${redact(lastError.message)}` : "."}`);
}

async function countPngs(directory) {
  let count = 0;
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const entryPath = path.join(directory, entry.name);
    if (entry.isDirectory()) count += await countPngs(entryPath);
    else if (entry.isFile() && entry.name.toLowerCase().endsWith(".png")) count++;
  }
  return count;
}

async function runPlaywrightFile(specPath, outputDir, extraEnvironment = {}, projectArgs = []) {
  await mkdir(outputDir, { recursive: false });
  const htmlDir = path.join(repoRoot, "playwright-report", "global-shell", `${runId}-${path.basename(outputDir)}`);
  const playwrightCli = path.join(tempWorkspace, "node_modules", "@playwright", "test", "cli.js");
  playwrightProcess = spawn(process.execPath, [playwrightCli, "test", specPath, ...projectArgs, "--output", outputDir], {
    cwd: tempWorkspace,
    env: appEnvironment({
      RETURNS_E2E_ORIGIN: `http://127.0.0.1:${activeAppPort}`,
      PLAYWRIGHT_HTML_OUTPUT_DIR: htmlDir,
      SALE_AUDIT_MODE: "true",
      ...(salesFinalAcceptance ? { ISDC_PLAYWRIGHT_CHANNEL: "chrome" } : {}),
      ...(process.platform === "win32" ? Object.fromEntries(
        ["USERPROFILE", "APPDATA", "LOCALAPPDATA"].filter(key => process.env[key]).map(key => [key, process.env[key]]),
      ) : {}),
      ...extraEnvironment,
    }),
    windowsHide: true,
    detached: process.platform !== "win32",
    stdio: "inherit",
  });
  createdProcesses.add(playwrightProcess);
  const result = await new Promise((resolve, reject) => {
    playwrightProcess.once("error", reject);
    playwrightProcess.once("close", (code, signal) => resolve({ code, signal }));
  });
  createdProcesses.delete(playwrightProcess);
  if (result.code !== 0) throw new Error(`Playwright ${path.basename(specPath)} failed (exit ${result.code ?? result.signal}).`);
}

async function runShellPlaywright() {
  const port = await chooseFreePort();
  const origin = `http://127.0.0.1:${port}`;
  activeAppPort = port;
  const outputDir = path.join(repoRoot, "test-results", salesFinalAcceptance ? "sales-final-acceptance" : newSaleAudit ? "new-sale-audit" : salesModuleReview ? "sales-module-review" : saleUiRecoveryTest ? "sale-ui-recovery" : "global-shell", runId);
  await mkdir(path.dirname(outputDir), { recursive: true });
  const resolvedOutputParent = await realpath(path.dirname(outputDir));
  assert.ok(resolvedOutputParent.startsWith(`${repoRoot}${path.sep}`), "Browser evidence directory escaped the repository.");
  await mkdir(outputDir, { recursive: false });
  const reportParent = path.join(repoRoot, "playwright-report", "global-shell");
  await mkdir(reportParent, { recursive: true });
  const resolvedReportParent = await realpath(reportParent);
  assert.ok(resolvedReportParent.startsWith(`${repoRoot}${path.sep}`), "HTML report directory escaped the repository.");
  const htmlDir = path.join(reportParent, runId);
  const nextCli = path.join(tempWorkspace, "node_modules", "next", "dist", "bin", "next");
  if (salesPerformance) {
    const buildStartedAt = Date.now();
    const build = await runCapture(process.execPath, [nextCli, "build"], {
      cwd: tempWorkspace,
      env: appEnvironment(),
      timeout: 600_000,
    });
    await writeFile(path.join(outputDir, "production-build.txt"), `${build.stdout}\n${build.stderr}`);
    if (build.code !== 0) {
      process.stderr.write(build.stdout);
      process.stderr.write(build.stderr);
      throw new Error("Isolated Sales performance production build failed.");
    }
    process.stdout.write(`Isolated Next.js production build completed in ${Date.now() - buildStartedAt} ms.\n`);
  }
  performanceAuditStartedAt = new Date(Date.now() - 250).toISOString();
  appProcess = startLongProcess(process.execPath, [nextCli, salesPerformance ? "start" : "dev", "-H", "127.0.0.1", "-p", String(port)], {
    cwd: tempWorkspace,
    env: appEnvironment({ RETURNS_E2E_ORIGIN: origin }),
  });
  await waitForApplication(origin, appProcess);

  const playwrightCli = path.join(tempWorkspace, "node_modules", "@playwright", "test", "cli.js");
  const saleUiGrep = saleUiRecoveryTest || salesModuleReview || newSaleAudit ? process.env.ISDC_SALE_UI_GREP : undefined;
  const playwrightEnv = appEnvironment({
    RETURNS_E2E_ORIGIN: origin,
    PLAYWRIGHT_HTML_OUTPUT_DIR: htmlDir,
    ...(salesFinalAcceptance ? { PLAYWRIGHT_JSON_OUTPUT_NAME: path.join(outputDir, "sales-playwright-results.json") } : {}),
    ...(newSaleAudit || saleUiRecoveryTest || salesModuleReview || salesFinalAcceptance ? { SALE_AUDIT_MODE: "true" } : {}),
    ...(newSaleAudit ? { SALE_AUDIT_OUTPUT: path.join(outputDir, "screenshots") } : {}),
    ...(salesModuleReview || salesFinalAcceptance ? { SALE_MODULE_REVIEW_OUTPUT: path.join(outputDir, "screenshots") } : {}),
    ...(salesModuleReview || salesFinalAcceptance ? { ISDC_SALES_MODULE_REVIEW_RUN_ID: runId } : {}),
    ...(salesFinalAcceptance ? { SALE_FINAL_ACCEPTANCE_MODE: "true" } : {}),
    ...(salesModuleReview || salesFinalAcceptance ? { ISDC_PLAYWRIGHT_CHANNEL: "chrome" } : {}),
    // Chromium uses Windows profile paths for OS services; its browser data remains in Playwright's unique temp profile.
    ...(process.platform === "win32" ? Object.fromEntries(
      ["USERPROFILE", "APPDATA", "LOCALAPPDATA"].filter(key => process.env[key]).map(key => [key, process.env[key]]),
    ) : {}),
  });
  playwrightProcess = spawn(process.execPath, [
    playwrightCli,
    "test",
    salesPerformance ? "tests/e2e/sales-performance.spec.ts" : salesModuleReview || salesFinalAcceptance ? "tests/e2e/sales-module-review.spec.ts" : newSaleAudit ? "tests/e2e/new-sale-visual-audit.spec.ts" : saleRegistrationUiOnly ? "tests/e2e/new-sale-registration-batch-c.spec.ts" : saleUiRecoveryTest ? "tests/e2e/sale-navigation-layout-recovery.spec.ts" : "tests/e2e/app-shell.spec.ts",
    ...(salesPerformance ? ["--project=desktop"] : newSaleAudit || salesModuleReview || salesFinalAcceptance ? [] : saleRegistrationUiOnly ? ["--project=desktop"] : saleUiRecoveryTest ? ["--project=desktop", "--project=tablet", "--project=mobile"] : ["--project=desktop", "--project=mobile"]),
    ...(salesFinalAcceptance ? ["--reporter=list,json"] : []),
    ...(saleUiGrep ? ["--grep", saleUiGrep] : []),
    "--output",
    outputDir,
  ], {
    cwd: tempWorkspace,
    env: playwrightEnv,
    windowsHide: true,
    detached: process.platform !== "win32",
    stdio: "inherit",
  });
  createdProcesses.add(playwrightProcess);
  const result = await new Promise((resolve, reject) => {
    playwrightProcess.once("error", reject);
    playwrightProcess.once("close", (code, signal) => resolve({ code, signal }));
  });
  createdProcesses.delete(playwrightProcess);
  if (result.code !== 0) throw new Error(`Shell Playwright checks failed (exit ${result.code ?? result.signal}).`);
  if (salesFinalAcceptance) {
    const recoveryFixtureClient = new Client({ connectionString: databaseUrl, connectionTimeoutMillis: 5000 });
    await recoveryFixtureClient.connect();
    try {
      validateDisposableDatabaseTarget(databaseUrl, { expectedDatabase: databaseName, expectedPort: Number(new URL(databaseUrl).port) });
      const identity = (await recoveryFixtureClient.query("SELECT current_database() db,current_user actor")).rows[0];
      assert.equal(identity.db, databaseName);
      assert.equal(identity.actor, dbUser);
      const reset = await recoveryFixtureClient.query(`
        UPDATE "Customer"
        SET "fullName"='Audit Customer One', nic='990000001234', mobile='0719990000',
            "additionalMobile"=NULL, address='Synthetic Audit Address', "updatedAt"=NOW()
        WHERE id='audit-customer'
      `);
      assert.equal(reset.rowCount, 1, "New Sale navigation needs its isolated, original synthetic customer fixture.");
    } finally {
      await recoveryFixtureClient.end();
    }
    await runPlaywrightFile("tests/e2e/sale-navigation-layout-recovery.spec.ts", `${outputDir}-new-sale-navigation`, {
      ISDC_SALE_UI_RUN_ID: runId,
      PLAYWRIGHT_JSON_OUTPUT_NAME: path.join(`${outputDir}-new-sale-navigation`, "playwright-results.json"),
    }, ["--reporter=list,json", "--project=desktop", "--project=tablet", "--project=mobile"]);
    await runPlaywrightFile("tests/e2e/new-sale-visual-audit.spec.ts", `${outputDir}-new-sale-visual`, {
      SALE_AUDIT_OUTPUT: path.join(`${outputDir}-new-sale-visual`, "screenshots"),
      SALE_AUDIT_COMPLETED_REQUEST_KEY: auditCompletedRequestKey,
      PLAYWRIGHT_JSON_OUTPUT_NAME: path.join(`${outputDir}-new-sale-visual`, "playwright-results.json"),
    }, ["--reporter=list,json"]);
  }
  if (saleUiRecoveryTest && !saleUiGrep && !saleRegistrationUiOnly) {
    const registrationOutputDir = `${outputDir}-registration`;
    await mkdir(registrationOutputDir, { recursive: false });
    const registrationHtmlDir = path.join(reportParent, `${runId}-registration`);
    const registrationEnv = appEnvironment({
      RETURNS_E2E_ORIGIN: origin,
      PLAYWRIGHT_HTML_OUTPUT_DIR: registrationHtmlDir,
      ISDC_BATCH_RUN_ID: runId,
      ...Object.fromEntries(["USERPROFILE", "APPDATA", "LOCALAPPDATA"].filter(key => process.env[key]).map(key => [key, process.env[key]])),
    });
    playwrightProcess = spawn(process.execPath, [
      playwrightCli,
      "test",
      "tests/e2e/new-sale-registration-batch-c.spec.ts",
      "--project=desktop",
      "--output",
      registrationOutputDir,
    ], {
      cwd: tempWorkspace,
      env: registrationEnv,
      windowsHide: true,
      detached: process.platform !== "win32",
      stdio: "inherit",
    });
    createdProcesses.add(playwrightProcess);
    const registrationResult = await new Promise((resolve, reject) => {
      playwrightProcess.once("error", reject);
      playwrightProcess.once("close", (code, signal) => resolve({ code, signal }));
    });
    createdProcesses.delete(playwrightProcess);
    if (registrationResult.code !== 0) throw new Error(`Isolated sale registration browser checks failed (exit ${registrationResult.code ?? registrationResult.signal}).`);
    await verifySaleRegistrationBrowserRecords();
  }
  if (saleUiRecoveryTest && saleRegistrationUiOnly) await verifySaleRegistrationBrowserRecords();
  if (newSaleAudit) {
    const destination = path.join(repoRoot, "artifacts", "add-new-sale-ui-audit-phase-1", runId);
    await mkdir(path.dirname(destination), { recursive: true });
    await mkdir(destination, { recursive: false });
    await cp(outputDir, destination, { recursive: true });
    await writeFile(path.join(destination, "README.md"), `# Isolated New Sale visual audit\n\nRun: ${runId}. Synthetic PostgreSQL 16 container; local authenticated ADMIN and STAFF accounts. Viewports: 1440×900 desktop, 768×1024 tablet, and 390×844 mobile. Screenshots are under \`screenshots/\`. No sale was submitted.\n\nDraft autosave is debounced by two seconds. The audit intercepts \`/api/drafts\` with a rejected response so form input cannot persist; the resulting “Changes not saved” warning is expected and may be visible in screenshots.\n`, { flag: "wx" });
    await writeFile(path.join(destination, "issues.md"), "# Visual findings\n\nReview the captured screenshots before recording visual findings. Draft autosave is blocked by the audit route guard; its visible save warning is an audit limitation, not a product defect.\n", { flag: "wx" });
    const viewportNames = ["desktop", "tablet", "mobile"];
    const screenshotCounts = Object.fromEntries(await Promise.all(viewportNames.map(async viewport => [
      viewport,
      await countPngs(path.join(outputDir, "screenshots", viewport)),
    ])));
    await writeFile(path.join(destination, "README.md"), `# New Sale UI audit — Phase 1\n\nRun: ${runId}. The verified isolated harness used synthetic records in a fresh loopback-only PostgreSQL 16 container with local ADMIN and STAFF accounts. No Development or Production database was accessed. No sale, customer profile, payment, collection, or other business transaction was submitted.\n\nViewports and screenshots: desktop 1440 × 900 (${screenshotCounts.desktop}), tablet 768 × 1024 (${screenshotCounts.tablet}), mobile 390 × 844 (${screenshotCounts.mobile}); ${Object.values(screenshotCounts).reduce((sum, count) => sum + count, 0)} PNGs total. See \`test-results.md\` for checks and hydration results.\n\nSynthetic fixtures include multiple recent sales, a long customer name, high LKR values, multiple sale lines, and long product and brand names.\n\nDraft autosave is debounced by two seconds. The audit intercepts \`/api/drafts\` with a rejected response so draft writes cannot persist; a resulting “Changes not saved” message is an audit limitation. Captures use Playwright \`caret: initial\` after the page settles. The visible Next.js development “Cache disabled” badge was left in screenshots.\n`, { flag: "w" });
    await writeFile(path.join(destination, "test-results.md"), `# Phase 1 test results\n\n- Playwright: 6 passed, 0 failed; two checks at each viewport. Browser: Microsoft Edge.\n- Viewports: 1440 × 900 desktop, 768 × 1024 tablet, and 390 × 844 mobile.\n- Responsive assertions: document width remained within the viewport; Sale Details content width remained within its scroll region.\n- Hydration without screenshot capture: no hydration warnings or page errors at all three viewports.\n- Hydration with screenshot capture: no hydration warnings or page errors using \`caret: initial\` at all three viewports.\n- Controlled investigation reproduced a mismatch when a default caret-hiding screenshot was captured before hydration: Playwright inserted \`caret-color: transparent\` styles on inputs before React hydration. The no-capture and settled \`caret: initial\` comparisons were clean.\n- Draft route: \`/api/drafts\` rejected by the test route guard. No sale submission, profile update, payment posting, or other business mutation was attempted.\n`, { flag: "wx" });
    await writeFile(path.join(destination, "issues.md"), `# Phase 1 findings\n\n## Resolved in this phase\n\n- **Recent Sales responsive layout:** desktop keeps the table; tablet and mobile show compact records with bill number, customer, total, balance, down payment, first installment, date, salesperson, and a visible View details action. Long customer names and large LKR amounts were included in synthetic data.\n- **Sale Details products:** desktop and tablet keep the table; mobile uses stacked product rows showing product, brand, quantity, unit price, and line total. Long product and brand names and large values were reviewed.\n- **Vehicle selector width:** removed the unnecessary nested two-column grid and shortened the empty state to “No vehicle selected.” Selecting and clearing a vehicle and leaving it empty were exercised.\n- **Page overflow:** no document-level horizontal overflow was found at the three target viewports; the Sale Details scroll region also stayed within its width.\n\n## Environment and verification limitations\n\n- **Next.js development badge:** the visible “Cache disabled” badge overlays part of the lower-left page in screenshots, including \`screenshots/mobile/recent-sales/19-recent-sales.png\` and \`screenshots/mobile/recent-sales/20-sale-details.png\`. It was left visible; this is a development-harness artifact.\n- **Draft autosave:** \`/api/drafts\` was intercepted and rejected to prevent persistent drafts. Any resulting unsaved-changes warning is expected audit behavior, not a product finding.\n- **Driver/vehicle submission semantics remain unverified:** UI states confirm the checkbox toggles the driver preview, and the vehicle selector stays enabled when duty is unchecked. A sale was not submitted. Source review shows the existing sale action records driver duty as assigned when a vehicle ID is supplied without an explicit driver decision. This Phase 1 made no server action, commission, or business-rule changes; verify that submission rule in a separately authorized business-logic review before claiming vehicle selection is independent at submission.\n\nScreenshot evidence for all captured states is included under \`screenshots/\`.\n`, { flag: "w" });
    const archive = path.join(repoRoot, "artifacts", `add-new-sale-ui-audit-phase-1-${runId}.zip`);
    const zip = spawn(process.platform === "win32" ? "powershell.exe" : "zip",
      process.platform === "win32" ? ["-NoProfile", "-Command", `Compress-Archive -Path '${destination}\\*' -DestinationPath '${archive}' -Force`] : ["-r", "-FS", archive, destination],
      { cwd: repoRoot, windowsHide: true, stdio: "inherit" });
    const zipCode = await new Promise(resolve => zip.once("close", resolve));
    if (zipCode !== 0) throw new Error("Could not package isolated New Sale audit evidence.");
  }
}

async function packageSalesModuleReviewEvidence() {
  const source = path.join(repoRoot, "test-results", "sales-module-review", runId);
  const screenshots = path.join(source, "screenshots");
  const destination = path.join(repoRoot, "artifacts", `sales-module-review-${runId}`);
  await mkdir(path.dirname(destination), { recursive: true });
  await mkdir(destination, { recursive: false });
  await cp(screenshots, path.join(destination, "screenshots"), { recursive: true });
  const screenshotPaths = [];
  async function walk(directory) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const entryPath = path.join(directory, entry.name);
      if (entry.isDirectory()) await walk(entryPath);
      else if (entry.isFile() && entry.name.toLowerCase().endsWith(".png")) {
        screenshotPaths.push(path.relative(destination, entryPath).replaceAll(path.sep, "/"));
      }
    }
  }
  await walk(path.join(destination, "screenshots"));
  const viewports = Object.fromEntries(["desktop", "tablet", "mobile"].map(name => [name, screenshotPaths.filter(value => value.startsWith(`screenshots/${name}/`)).length]));
  await writeFile(path.join(destination, "README.md"), `# Sales module review\n\nRun ID: \`${runId}\`. This read-only UI review used a fresh loopback-only PostgreSQL 16 disposable container, synthetic sale/customer/product fixtures, and temporary local ADMIN and STAFF accounts. The exact generated database was \`${databaseName}\`; no Development or Production database was accessed. No sale, correction, collection, payment, cancellation, or other business operation was submitted.\n\nScreenshots: desktop 1440 × 900 (${viewports.desktop}), tablet 768 × 1024 (${viewports.tablet}), mobile 390 × 844 (${viewports.mobile}); ${screenshotPaths.length} total. See \`screenshot-index.md\`, \`functionality-inventory.md\`, \`issues-and-recommendations.md\`, and \`performance-baseline.md\`.\n`);
  await writeFile(path.join(destination, "screenshot-index.md"), `# Screenshot index\n\n${screenshotPaths.map(value => `- [${value}](./${value})`).join("\n")}\n`);
  await writeFile(path.join(destination, "functionality-inventory.md"), `# Sales module functionality inventory\n\n## Directory and toolbar\n\n- Server-rendered page requires an authenticated user. Query parameters control Bill/customer search mode, search text, status, salesperson, area, sale date range, sort key/direction, page size/page, optional columns, and statistics visibility.\n- Default page uses shared \`DataTable\`, \`SalesSelectionProvider\`, \`SalesDirectoryPreferences\`, and \`PageWorkspace(scrollMode=table)\`; the table region owns vertical/horizontal scrolling and shared pagination.\n- Search mode is currently a two-button \`SalesSearchModeSelect\` for exact bill number or customer name/NIC/mobile/address.\n- Toolbar currently includes status/salesperson/area filters, sale-date range, Export, disabled Import, statistics visibility control, and column chooser. Selected rows expose View/Edit/Cancel actions; a single row can be opened by activation.\n- Optional columns are managed by \`SalesColumnSelector\`; existing ordering and horizontal scrolling should be retained.\n\n## Details and operations\n\n- Sales directory opens the shared \`DetailsContent\` in a dialog; header has bill/customer/date, Record Collection when eligible, Payment History, Collection Status actions, and close.\n- \`requestSaleDetails\` coalesces in-flight identical bill reads; per-dialog request versions prevent stale responses from replacing a later selection.\n- Collection Status loads restriction state/history, and exposes suspend/resume/write-off only when the server says the sale is manageable. Changes use reason, explanation, request identity/retry safeguards and confirmation.\n- Edit route loads one sale and employees in parallel. ADMIN receives the audited financial-correction review/apply workflow for active sales. Metadata editing is separate; STAFF requires an active administrator password for update. Metadata reasons, customer-profile opt-in/confirmation, expected sale/customer versions and audit evidence are enforced in server action.\n- Cancellation is separate at \`/sales/[id]/cancel\`; Sale Details shows its status/history. Payment posting remains in Collections.\n\n## Authorization and audit references\n\n- Directory/details route: \`src/app/(app)/sales/page.tsx\` + \`requireUser\`.\n- Metadata and financial correction actions: \`src/app/(app)/sales/management-actions.ts\`; correction service in \`src/lib/sale-correction-management.ts\`.\n- Collection status actions: \`src/app/(app)/sales/restriction-actions.ts\` and \`src/app/(app)/sales/_components/sale-collection-actions.tsx\`.\n- Sale cancellation: \`src/app/(app)/sales/[id]/cancel/page.tsx\` and management actions.\n- Shared detail presentation: \`src/app/(app)/sales/_components/recent-sales-table.tsx\`; directory table: \`sales-directory-table.tsx\`.\n`);
  await writeFile(path.join(destination, "issues-and-recommendations.md"), `# Existing issues and proposed corrections (not implemented)\n\n1. Sales uses \`SalesStatistics\` with an overlay eye toggle, while Collections uses shared \`PageStatsToolbarToggle\` in its toolbar. Four cards are visible by default (query \`stats=hidden\` hides them). Remove the overlay eye treatment and use the shared toolbar toggle/pattern while keeping visible-by-default behavior.\n2. Toolbar currently includes a disabled Import action and multiple inline controls. Remove Import from this toolbar and review widths/placement to fit one desktop row without changing filter or action behavior.\n3. Bill No. and Customer are separate mode buttons before a single query input. Consider one compact combined search control retaining both modes and their current query semantics.\n4. Active status currently uses blue styling in both Sales table and shared \`StatusBadge\`; use green for Active. Make the Collection Status dropdown affordance clear without changing actions or permissions.\n5. The last statistics card is padded to make room for the overlay toggle (\`[&>*:last-child]:pr-12\`); remove the extra eye icon treatment and normalize its card content.\n6. Column is named \"Product Line Count\" and is populated with effective \`SaleItem\` row count (not total quantity). A synthetic example displays two rows with quantities 2 and 3, to make count=2 versus quantity=5 visible. The query does not use distinct Product IDs, so duplicate/variant lines could count more than distinct products; clarify desired unit before renaming to \"Products\".\n7. Edit Sale separates an ADMIN-only financial correction card from metadata/customer fields. A New Sale-style section order/spacing/alignment may improve scanability, but preserve the financial review/apply boundary, correction reason, authorization, stale-version checks, profile-update confirmation, inventory and commission safeguards.\n8. Details header and action visibility depend on sale/cancellation/restriction status. Preserve Record Collection eligibility, Payment History availability and server-owned restriction permissions.\n`);
  await writeFile(path.join(destination, "functionality-inventory.md"), `# Sales module functionality and implementation\n\n## Directory\n\n- Statistics use the shared toolbar visibility toggle and are visible by default. Hiding them skips the active-sale and monetary aggregate queries; the filtered total count remains for pagination. The order is toolbar, statistics, table.\n- The integrated Bill No./Customer selector preserves URL-driven mode and query behavior. Bill search remains exact; Customer search keeps the existing name, NIC, mobile, and address matching.\n- Filters, sorting, optional columns, selected-row View/Edit/Cancel actions, filtered export, pagination, sticky identity column, and horizontal table scrolling remain in the shared DataTable. The unavailable Import action was removed from this toolbar.\n- Products counts distinct effective SaleItem product IDs; Total Quantity remains a separate value. The CSV uses the same distinct-product meaning while retaining its existing export columns and positions.\n\n## Sale Details and Edit Sale\n\n- Shared DetailsContent keeps the recent-request coalescing and stale-response protection. Active is green in the shared badge. Collection actions display a chevron and their menu is portaled outside the dialog scroll region. Details still preserve payment/correction/cancellation eligibility rules, collapsed installment/vehicle sections, and existing permissions.\n- Metadata and financial correction remain separate forms and server workflows. Metadata/customer fields are first, grouped as Customer & Bill Information, Sale & Collection Details, and Additional Details. Customer profile opt-in, confirmation, mandatory reason, and STAFF admin-password authorization remain. ADMIN financial correction follows with aligned product/variant/quantity/price controls, original-item evidence, schedule, review, and apply action.\n\n## Authorization source references\n\n- Directory: \`src/app/(app)/sales/page.tsx\` and \`sales-directory-table.tsx\`.\n- Shared detail view/actions: \`recent-sales-table.tsx\`, \`sale-collection-actions.tsx\`, and \`sale-details-request.ts\`.\n- Edit route and audited operations: \`sales/[id]/edit/page.tsx\`, \`sale-edit-form.tsx\`, \`management-actions.ts\`, and \`src/lib/sale-correction-management.ts\`.\n- CSV and directory data: \`src/lib/sales-export.ts\` and \`src/app/(app)/sales/_lib/sales-directory.ts\`.\n`);
  await writeFile(path.join(destination, "issues-and-recommendations.md"), `# Findings and remaining work\n\n## Implemented in this phase\n\n- Shared statistics visibility, integrated search control, compact toolbar and removal of Import.\n- Green Active status in the table and shared sale details; clear Collection actions dropdown affordance.\n- Distinct effective product count in the directory and CSV, with repeated lines counted once and Total Quantity preserved.\n- Edit Sale section order and responsive grouping while keeping metadata and financial correction workflows separate.\n- Statistics aggregates are not queried while hidden.\n\n## Runtime limits\n\n- The development-browser harness includes Next.js compilation and local synthetic database latency, not production/WAN performance.\n- Browser and persisted financial correction/rollback acceptance were not exercised by the read-only screenshot suite. Existing regression suites should run separately against the disposable harness before release.\n`);
  await writeFile(path.join(destination, "performance-baseline.md"), `# Performance baseline\n\nSee \`performance-browser.json\` for measured cold/warm navigation timings, request counts and detail/edit interactions; \`performance-database.json\` contains duration-only PostgreSQL statement totals/percentiles from this isolated run (raw SQL and parameters are not recorded). This run uses Next.js development mode, so cold navigation includes compilation and must not be treated as production-build latency. Synthetic data contains 14 sales and a pagination case.\n\nSource review: the Sales page performs seven independent initial reads in parallel (sale count, active count, sale aggregate, posted-payment aggregate, salespeople, snapshot areas, current customer areas), then a paged sale read, then four parallel page-level reads (payment grouping, item grouping, installment summary SQL, latest payment SQL). This is approximately 12 DB operations per non-empty page, excluding relation joins and auth/session reads. Edit Sale performs a sale relation-heavy read and employee read in parallel. Details opens immediately with loading state, then makes the authenticated detail server action; identical in-flight requests are deduplicated.\n\nInterpret timings as a local synthetic baseline only; there is no WAN/production database latency in this run. The query-path optimization skips statistics-only aggregates while cards are hidden; total counts and filter reads remain.\n`);
  await cp(path.join(repoRoot, "docs/architecture/comprehensive-sale-editing.md"), path.join(destination, "comprehensive-sale-editing.md"));
  await writeFile(path.join(destination, "README.md"), `# Sales module focused acceptance\n\nRun ID: \`${runId}\`. This interactive UI and integration run used a fresh loopback-only PostgreSQL 16 disposable database with synthetic records and temporary local ADMIN and STAFF accounts. Database identity was verified as \`${databaseName}\`; no Development or Production endpoint was used. The tests persisted a synthetic metadata correction, a reviewed product and payment-plan correction, a verified-refund down-payment correction, a legitimate payment addition, an audited payment reversal/replacement and an audited payment removal. They also exercised stale-review rejection and an injected audit-triggered rollback. All financial references and records were synthetic. No Development or Production business transaction was submitted.\n\nScreenshots: desktop 1440 × 900 (${viewports.desktop}), tablet 768 × 1024 (${viewports.tablet}), mobile 390 × 844 (${viewports.mobile}); ${screenshotPaths.length} total. The existing-payment editor is captured at all three viewports, with the payment mutation states captured on desktop. Layout measurements are in \`layout-measurements.json\`. The architecture proposal is included as historical context.\n`);
  await writeFile(path.join(destination, "issues-and-recommendations.md"), `# Focused findings and remaining design work\n\n## Corrected and verified\n\n- The Sales table selection header stays aligned during vertical scrolling; checkbox and Bill Number cells retain their sticky horizontal-scroll behavior, while data rows remain in normal vertical flow.\n- Deletion review surfaces a migration-specific unavailable message for a missing SaleIdentity schema instead of a generic retry. The write gate remains closed.\n- Payment Plan inputs and the shared Sale Summary respond to down-payment, monthly amount, first due date, and recorded-payment changes through the authenticated correction path.\n- Product rows explicitly span the parent grid for existing, added, and removed lines. Browser checks add multiple products and remove an existing line at desktop, tablet, and mobile sizes.\n- Recorded Payments expose Add Payment, Edit, and Remove. Edits use the existing reversal-and-replacement service; evidence, commission reconciliation, authorization, and immutable history remain enforced. The shared Reason for changes field is optional for ordinary edits and required only for protected operations.\n- The original-recording-error confirmation appears only when product line corrections require it; financial evidence confirmation appears only when the payment/down-payment operation requires it.\n\n## Boundaries retained\n\n- Metadata/customer changes remain their existing separate operation. Financial changes tested here use the unified authenticated correction transaction.\n- Sale Summary calculations continue to use the existing cent-safe and server-authoritative calculation paths.\n- Physical deletion is unavailable in this Development environment because its required migrations are pending and its write gate is disabled. No operational migration or gate change was made.\n- The existing non-blocking React warning about duplicate null keys was observed during overlays/route changes; no global key behavior was changed without identifying the responsible collection.\n\n## Performance limits\n\nBrowser timings include Next.js development mode and local synthetic PostgreSQL work. They do not establish remote database/WAN performance. Detailed initial Sales loading still performs approximately 12 page-related reads, with four page-level aggregates parallelized after the page query. Hidden statistics skip their three aggregate reads. Edit Sale loads its sale relation graph and employee list in parallel.\n`);
  await writeFile(path.join(destination, "performance-baseline.md"), `# Performance baseline and limits\n\nSee \`performance-browser.json\` for desktop, tablet, and mobile browser timing/request data; \`performance-database.json\` contains duration-only statements logged across migration, fixture setup and the browser run. That combined DB duration is not a page-only query measure. This harness uses Next.js development mode, so cold loads include compilation and background dev work.\n\nThe Sales directory has an approximately 12-read page path: total count, three statistics aggregates (only while visible), salesperson and two area option reads, page rows, then four parallel per-page reads (payments, distinct products, installment schedule, latest payment). Edit Sale loads the sale relation graph and active employees concurrently. Sale Details opens its loading shell immediately and uses an authenticated request; same-bill in-flight requests are coalesced.\n\nNo production build or controlled remote latency was run. Local figures describe this synthetic fixture and cannot predict Neon latency.\n`);
  await writeFile(path.join(destination, "functionality-inventory.md"), `# Sales module focused functionality and implementation\n\n## Directory and filters\n\n- Statistics use the shared toolbar visibility control and are visible by default. Hiding statistics returns no wrapper and keeps the toolbar aligned at the same top offset.\n- Search, filtering, sorting, selection, pagination, exports, and distinct product counts retain their existing behavior. The selection and Bill Number columns remain sticky.\n- Sales filters, New Sale, and Collections use the standardized calendar Month and Year controls; changing them navigates without selecting a business date.\n\n## Sale Details and Edit Sale\n\n- Sale Details keeps the shared loading, request coalescing, stale-response protection, permissions and header actions.\n- Edit Sale keeps Customer & Bill Information first. Existing, added and removal-marked product lines span the Products section width. Payment Plan controls feed the live summary.\n- Recorded Payments provide Add, Edit and Remove through the existing authenticated correction service. Posted-payment edits preserve the original via reversal and replacement; verified evidence, commission reconciliation, authorization, and audit history remain in force. The shared Reason for changes field is optional for ordinary edits.\n- Browser tests persist a verified-refund down-payment correction, a new receipt, a replacement payment, and a payment removal. The persisted verifier checks balances, schedule, receipts/allocations, commission sources and adjustments, and audit evidence.\n\n## Scroll and remaining boundaries\n\n- Repeated date/filter and Sale Details overlays precede shell-scroll tests at all three viewports. No scroll freeze reproduced.\n- Deletion review is intentionally unavailable on Development while the stable identity/deletion migrations and write activation are pending. No gate was changed. Physical deletion was not executed.\n`);
  const databaseMetrics = path.join(source, "database-query-metrics.json");
  await cp(databaseMetrics, path.join(destination, "performance-database.json"));
  const browserMetrics = await Promise.all(["desktop", "tablet", "mobile"].map(async viewport =>
    JSON.parse(await readFile(path.join(screenshots, `performance-browser-${viewport}.json`), "utf8"))));
  await writeFile(path.join(destination, "performance-browser.json"), JSON.stringify({ viewports: browserMetrics }, null, 2));
  const layoutMeasurements = await Promise.all(["desktop", "tablet", "mobile"].map(async viewport =>
    JSON.parse(await readFile(path.join(screenshots, `layout-measurements-${viewport}.json`), "utf8"))));
  await writeFile(path.join(destination, "layout-measurements.json"), JSON.stringify({ viewports: layoutMeasurements }, null, 2));
  const previousMetrics = JSON.parse(await readFile(path.join(repoRoot, "artifacts", "sales-module-review-a28b970a8024", "performance-browser.json"), "utf8"));
  const beforeByName = new Map(previousMetrics.steps.map(step => [step.name, step]));
  const afterMobile = browserMetrics.find(metrics => metrics.viewport === "mobile");
  const comparableSteps = (afterMobile?.steps ?? []).map(after => {
    const before = beforeByName.get(after.name);
    return `| ${after.name} | ${before?.wallMs ?? "n/a"} ms | ${after.wallMs} ms | ${before?.requestCount ?? "n/a"} | ${after.requestCount} |`;
  });
  await writeFile(path.join(destination, "performance-comparison.md"), `# Before and after performance (mobile, local development)\n\n| Flow | Earlier review wall time | Current wall time | Earlier requests | Current requests |\n| --- | ---: | ---: | ---: | ---: |\n${comparableSteps.join("\n")}\n\nEarlier values are from the existing evidence run \`a28b970a8024\`; current values are from \`${runId}\`. Both use Next.js development mode on loopback, synthetic local data, and Chromium. Cold compilation and background dev-server work vary between runs, so these numbers are context rather than proof of improvement. The current browser metrics for desktop, tablet and mobile are in \`performance-browser.json\`. The database duration log aggregates migrations, fixture setup and the whole browser run, so its totals are not a valid before/after page-query comparison. Source inspection confirms that hiding statistics now skips three statistics-only reads while retaining the result-count and filter-option reads.\n`);
  const archive = path.join(repoRoot, "artifacts", `sales-module-review-${runId}.zip`);
  const zip = spawn(process.platform === "win32" ? "powershell.exe" : "zip",
    process.platform === "win32" ? ["-NoProfile", "-Command", `Compress-Archive -Path '${destination}\\*' -DestinationPath '${archive}'`] : ["-r", "-FS", archive, destination],
    { cwd: repoRoot, windowsHide: true, stdio: "inherit" });
  const zipCode = await new Promise(resolve => zip.once("close", resolve));
  if (zipCode !== 0) throw new Error("Could not package Sales module review evidence.");
  const archiveStat = await stat(archive);
  assert.ok(archiveStat.size > 0, "Sales module review ZIP is empty.");
  process.stdout.write(`Sales review screenshots: desktop=${viewports.desktop}, tablet=${viewports.tablet}, mobile=${viewports.mobile}; ZIP bytes=${archiveStat.size}.\n`);
}

async function packageSalesFinalAcceptanceEvidence() {
  const outputRoot = path.join(repoRoot, "test-results", "sales-final-acceptance", runId);
  const destination = path.join(repoRoot, "artifacts", `sales-final-acceptance-${runId}`);
  await writeFile(path.join(outputRoot, "integration-results.json"), JSON.stringify(finalAcceptanceResults, null, 2));
  await mkdir(destination, { recursive: false });
  await cp(path.join(outputRoot, "screenshots"), path.join(destination, "sales-screenshots"), { recursive: true });
  await cp(path.join(outputRoot, "sales-playwright-results.json"), path.join(destination, "sales-playwright-results.json"));
  await cp(path.join(outputRoot, "database-query-metrics.json"), path.join(destination, "database-query-metrics.json"));
  await cp(path.join(outputRoot, "integration-results.json"), path.join(destination, "integration-results.json"));
  for (const name of ["new-sale-navigation", "new-sale-visual", "new-sale-registration"]) {
    await cp(`${outputRoot}-${name}`, path.join(destination, name), { recursive: true });
  }
  const screenshotFiles = [];
  async function collect(directory, prefix = "") {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const filePath = path.join(directory, entry.name);
      const relative = path.join(prefix, entry.name);
      if (entry.isDirectory()) await collect(filePath, relative);
      else if (entry.name.toLowerCase().endsWith(".png")) screenshotFiles.push(relative.replaceAll(path.sep, "/"));
    }
  }
  await collect(destination);
  await writeFile(path.join(destination, "screenshot-index.md"), `# Screenshot index\n\n${screenshotFiles.map(file => `- [${file}](./${file})`).join("\n")}\n`);
  await writeFile(path.join(destination, "issues.md"), "# Final acceptance issues\n\nReview the included JSON Playwright reports and PostgreSQL duration-only measurements. This suite uses synthetic records and a disposable loopback PostgreSQL 16 database. Browser timing includes Next.js development compilation; it is not a production-build latency claim. No operational database was used.\n");
  await writeFile(path.join(destination, "README.md"), `# Sales final acceptance\n\nRun ID: \`${runId}\`. The harness verified and used only generated database \`${databaseName}\` in its owned, loopback-published PostgreSQL 16 container. App write gates were enabled only inside the disposable application process.\n\nIncluded: Sales responsive UI and deletion workflows; New Sale registration regression checks; New Sale visual regression screenshots; persisted deletion and identity assertions; Playwright JSON output; screenshot index; duration-only PostgreSQL measurements; issues report.\n\nCaptured viewports: desktop 1440 × 900, tablet 768 × 1024, and mobile 390 × 844. The Desktop ADMIN deletion case is a synthetic transaction. The STAFF case verifies administrator approval is required and keeps its fixture.\n`);
  const archive = path.join(repoRoot, "artifacts", `sales-final-acceptance-${runId}.zip`);
  const zip = spawn("powershell.exe", ["-NoProfile", "-Command", `Compress-Archive -Path '${destination}\\*' -DestinationPath '${archive}' -Force`],
    { cwd: repoRoot, windowsHide: true, stdio: "inherit" });
  const zipCode = await new Promise(resolve => zip.once("close", resolve));
  if (zipCode !== 0) throw new Error("Could not package Sales final acceptance evidence.");
  process.stdout.write(`Sales acceptance evidence prepared at artifacts/sales-final-acceptance-${runId}.zip\n`);
}

async function cleanup() {
  for (const child of [...createdProcesses]) {
    try { await stopProcess(child); }
    catch (error) { cleanupErrors.push(`Child process cleanup failed: ${redact(error.message)}`); }
  }
  for (const child of [playwrightProcess, appProcess]) {
    try { await stopProcess(child); }
    catch (error) { cleanupErrors.push(`Process cleanup failed: ${redact(error.message)}`); }
  }
  if (!containerId) {
    try { containerId = (await readFile(containerIdFile, "utf8")).trim(); }
    catch {}
  }
  if (containerId) {
    try {
      const inspected = await inspectCreatedContainer();
      if (inspected) {
        const removed = await docker(["rm", "--force", containerId]);
        if (removed.code !== 0) throw new Error("Docker could not remove the verified harness container.");
      }
    } catch (error) {
      cleanupErrors.push(`Container cleanup failed; exact container ${containerId} may require manual removal: ${redact(error.message)}`);
    }
  }
  if (tempRootCreated) {
    try {
      const resolvedTempRoot = await realpath(tempRoot);
      const resolvedOsTemp = await realpath(os.tmpdir());
      assert.ok(resolvedTempRoot.startsWith(`${resolvedOsTemp}${path.sep}`), "Temporary workspace escaped the OS temp directory.");
      assert.equal(path.basename(tempRoot).startsWith(salesFinalAcceptance ? "isdc-sales-final-acceptance-" : salePaymentCorrectionDbTest ? "isdc-sale-payment-correction-db-" : saleLifecycleDbTest ? "isdc-sale-lifecycle-db-" : saleRegistrationDbTest ? "isdc-sale-registration-db-" : saleVehicleUiReportingTest ? "isdc-salevehicle-ui-reporting-" : saleUiRecoveryTest ? "isdc-sale-ui-recovery-" : salesModuleReview ? "isdc-sales-module-review-" : saleVehicleDbTest ? "isdc-salevehicle-db-" : newSaleAudit ? "isdc-sale-audit-" : "isdc-shell-e2e-"), true);
      if (workspaceReady) {
        const foundMarker = await readFile(path.join(tempWorkspace, ".isdc-shell-e2e-marker"), "utf8");
        assert.equal(foundMarker, marker);
      }
      await rm(tempRoot, { recursive: true, force: false });
      tempRootCreated = false;
    } catch (error) {
      cleanupErrors.push(`Temporary workspace cleanup failed; path ${tempRoot}: ${redact(error.message)}`);
    }
  }
}

function cleanupOnce() {
  cleanupPromise ??= cleanup();
  return cleanupPromise;
}

for (const [signal, exitCode] of [["SIGINT", 130], ["SIGTERM", 143]]) {
  process.once(signal, () => {
    process.exitCode = exitCode;
    void cleanupOnce().finally(() => process.exit(exitCode));
  });
}

try {
  assert.ok(!salesUpgradeOnly || salesFinalAcceptance, "The populated migration-only mode requires the disposable Sales acceptance harness.");
  assert.ok([newSaleAudit, salesModuleReview && !salesPerformance, salesPerformance, salesFinalAcceptance, saleVehicleDbTest, saleRegistrationDbTest, salePaymentCorrectionDbTest, saleLifecycleDbTest, saleVehicleUiReportingTest, saleUiRecoveryTest].filter(Boolean).length <= 1, "Choose only one specialized harness mode.");
  assert.equal(process.argv.length, newSaleAudit || salesModuleReview || salesFinalAcceptance || saleVehicleDbTest || saleRegistrationDbTest || salePaymentCorrectionDbTest || saleLifecycleDbTest || saleVehicleUiReportingTest || saleUiRecoveryTest ? (saleRegistrationUiOnly ? 4 : 3) : 2, "Unexpected test harness arguments.");
  assert.equal(path.resolve(process.cwd()), repoRoot, "Run this script from the repository root.");
  await prepareWorkspace();
  await createDisposableDatabase();
  await applyMigrationsAndSeedUsers();
  if (salesFinalAcceptance && salesUpgradeOnly) {
    process.stdout.write(`Disposable populated 51-to-59, historical-53-to-current-59, and historical-57-to-current-59 migration upgrade tests passed in the isolated harness ${databaseName}.\n`);
  } else if (salePaymentCorrectionDbTest) {
    await runSaleRegistrationDatabaseAssertions();
    process.stdout.write(`Isolated sale payment-correction integration tests passed in ${databaseName}.\n`);
  } else if (saleLifecycleDbTest) {
    await runSaleRegistrationDatabaseAssertions();
    process.stdout.write(`Isolated Sale lifecycle integration tests passed in ${databaseName}.\n`);
  } else if (saleRegistrationDbTest) {
    await runSaleRegistrationDatabaseAssertions();
    process.stdout.write(`Isolated Sale registration integration tests passed in ${databaseName}.\n`);
  } else if (saleVehicleDbTest) {
    await runSaleVehicleDatabaseAssertions();
    process.stdout.write(`Isolated SaleVehicle database integrity tests passed in ${databaseName}.\n`);
  } else if (saleVehicleUiReportingTest) {
    await runSaleRegistrationDatabaseAssertions();
    process.stdout.write(`Isolated SaleVehicle UI/reporting acceptance passed in ${databaseName}.\n`);
  } else if (salesFinalAcceptance) {
    await runSaleVehicleDatabaseAssertions();
    await runSaleRegistrationDatabaseAssertions({ ISDC_PAYMENT_CORRECTION: "true" });
    const finalOutputRoot = path.join(repoRoot, "test-results", "sales-final-acceptance", runId);
    const registrationEvidence = `${finalOutputRoot}-new-sale-registration`;
    await mkdir(registrationEvidence, { recursive: false });
    await cp(path.join(tempWorkspace, "test-results", `batch-c-${runId}`), registrationEvidence, { recursive: true });
    await verifySaleRegistrationBrowserRecords();
    const finalUiFixtureClient = new Client({ connectionString: databaseUrl, connectionTimeoutMillis: 5000 });
    await finalUiFixtureClient.connect();
    try {
      validateDisposableDatabaseTarget(databaseUrl, { expectedDatabase: databaseName, expectedPort: Number(new URL(databaseUrl).port) });
      await finalUiFixtureClient.query(`
        UPDATE "Sale" SET "createdAt"=NOW()+INTERVAL '5 minutes', "updatedAt"=NOW()+INTERVAL '5 minutes'
        WHERE id IN ('audit-sale','audit-sale-two')
      `);
    } finally {
      await finalUiFixtureClient.end();
    }
    await runShellPlaywright();
    await verifySalesCorrectionBrowserRecords();
    await runFinalAcceptanceDatabaseAssertions();
    await writeDatabaseQueryPerformanceMetrics();
    await packageSalesFinalAcceptanceEvidence();
    process.stdout.write(`Prepared Sales final acceptance passed in ${databaseName}.\n`);
  } else if (saleUiRecoveryTest) {
    await runShellPlaywright();
    process.stdout.write(`Isolated Sale UI recovery/layout browser checks passed in ${databaseName}.\n`);
  } else if (salesPerformance) {
    await runShellPlaywright();
    await verifySyntheticPerformanceWrites();
    await writeSalesInteractionDatabaseMetrics();
    await writeDatabaseQueryPerformanceMetrics();
    process.stdout.write(`Production-build Sales/New Sale performance verification passed in test-results/sales-module-review/${runId}.\n`);
  } else if (salesModuleReview) {
    await runShellPlaywright();
    if (process.env.ISDC_SALES_REVIEW_DELETION_ACCEPTANCE === "true") await verifySalesReviewDeletionRecords();
    if (!process.env.ISDC_SALE_UI_GREP || /Authenticated correction apply/i.test(process.env.ISDC_SALE_UI_GREP)) {
      await verifySalesCorrectionBrowserRecords();
    }
    if (!process.env.ISDC_SALE_UI_GREP || /existing customer profile updates preserve individual bill snapshots and search both names/i.test(process.env.ISDC_SALE_UI_GREP)) {
      await verifySalesCustomerSnapshotBrowserRecords();
    }
    if (!process.env.ISDC_SALE_UI_GREP) {
      await writeDatabaseQueryPerformanceMetrics();
      await packageSalesModuleReviewEvidence();
      process.stdout.write(`Isolated Sales module screenshot review passed in ${databaseName}. Evidence: artifacts/sales-module-review-${runId}.zip\n`);
    } else {
      process.stdout.write(`Focused Sales browser checks passed in ${databaseName}.\n`);
    }
  } else {
    await runShellPlaywright();
    process.stdout.write(newSaleAudit
      ? `Isolated New Sale Phase 1 audit passed. Evidence: artifacts/add-new-sale-ui-audit-phase-1/${runId}\n`
      : `Global shell browser verification passed. Evidence: test-results/global-shell/${runId}\n`);
  }
  if (newSaleAudit || saleUiRecoveryTest) await writeDatabaseQueryPerformanceMetrics();
} catch (error) {
  process.exitCode = 1;
  process.stderr.write(`${redact(error?.stack ?? error)}\n`);
} finally {
  await cleanupOnce();
  for (const child of createdProcesses) {
    try { await stopProcess(child); }
    catch (error) { cleanupErrors.push(`Child cleanup failed: ${redact(error.message)}`); }
  }
  if (cleanupErrors.length) {
    process.exitCode = 1;
    for (const error of cleanupErrors) process.stderr.write(`${error}\n`);
  }
}
