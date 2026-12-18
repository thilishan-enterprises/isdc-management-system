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
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import bcrypt from "bcryptjs";
import { Client } from "pg";

const repoRoot = await realpath(process.cwd());
const runId = randomBytes(6).toString("hex");
const marker = `isdc-global-shell-e2e:${runId}`;
const tempRoot = await mkdtemp(path.join(os.tmpdir(), "isdc-shell-e2e-"));
const tempWorkspace = path.join(tempRoot, "workspace");
const emptyDotenv = path.join(tempRoot, "empty.env");
const containerIdFile = path.join(tempRoot, "container.id");
const tempHome = path.join(tempRoot, "home");
const containerName = `isdc-shell-e2e-${runId}`;
const databaseName = `shell_${runId}`;
const dbUser = "shell_e2e";
const dbPassword = randomBytes(30).toString("base64url");
const authSecret = randomBytes(32).toString("base64url");
const importSecret = randomBytes(32).toString("base64url");
const accountPassword = randomBytes(24).toString("base64url");
const adminUsername = `admin-${runId}`;
const staffUsername = `staff-${runId}`;
const containerLabelKey = "com.isdc.test-harness";
const containerLabelValue = "global-shell";
const containerRunIdLabelKey = "com.isdc.test-harness.run-id";
const containerRunIdLabelValue = runId;
const createdProcesses = new Set();
const secretsToRedact = [dbPassword, authSecret, importSecret, accountPassword];
let containerId;
let databaseUrl;
let appProcess;
let playwrightProcess;
let workspaceReady = false;
let tempRootCreated = true;
let cleanupErrors = [];
let cleanupPromise;

function redact(value) {
  let result = String(value);
  if (databaseUrl) result = result.replaceAll(databaseUrl, "[isolated database URL]");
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
    NODE_ENV: "development",
    RETURNS_E2E_ADMIN: adminUsername,
    RETURNS_E2E_STAFF: staffUsername,
    RETURNS_E2E_PASSWORD: accountPassword,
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
  assert.equal(databaseName, `shell_${runId}`);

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
  const migrate = await runCapture(process.execPath, [prismaCli, "migrate", "deploy", "--config", "prisma7.config.ts"], {
    cwd: tempWorkspace,
    env: appEnvironment(),
    timeout: 180_000,
  });
  if (migrate.code !== 0) {
    process.stderr.write(migrate.stdout);
    process.stderr.write(migrate.stderr);
    throw new Error("Migrations failed against the verified disposable database.");
  }

  const passwordHash = await bcrypt.hash(accountPassword, 10);
  const client = new Client({ connectionString: databaseUrl, connectionTimeoutMillis: 5000 });
  await client.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      `INSERT INTO "User" (id, username, "passwordHash", role, "isActive", "mustChangePassword", "sessionVersion", "createdAt", "updatedAt")
       VALUES ($1, $2, $3, 'ADMIN', true, false, 0, NOW(), NOW()),
              ($4, $5, $3, 'STAFF', true, false, 0, NOW(), NOW())`,
      [randomUUID(), adminUsername, passwordHash, randomUUID(), staffUsername],
    );
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    await client.end();
  }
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

async function runShellPlaywright() {
  const port = await chooseFreePort();
  const origin = `http://127.0.0.1:${port}`;
  const outputDir = path.join(repoRoot, "test-results", "global-shell", runId);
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
  appProcess = startLongProcess(process.execPath, [nextCli, "dev", "-H", "127.0.0.1", "-p", String(port)], {
    cwd: tempWorkspace,
    env: appEnvironment({ RETURNS_E2E_ORIGIN: origin }),
  });
  await waitForApplication(origin, appProcess);

  const playwrightCli = path.join(tempWorkspace, "node_modules", "@playwright", "test", "cli.js");
  const playwrightEnv = appEnvironment({
    RETURNS_E2E_ORIGIN: origin,
    PLAYWRIGHT_HTML_OUTPUT_DIR: htmlDir,
  });
  playwrightProcess = spawn(process.execPath, [
    playwrightCli,
    "test",
    "tests/e2e/app-shell.spec.ts",
    "--project=desktop",
    "--project=mobile",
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
      assert.equal(path.basename(tempRoot).startsWith("isdc-shell-e2e-"), true);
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
  assert.equal(process.argv.length, 2, "This harness accepts no extra arguments.");
  assert.equal(path.resolve(process.cwd()), repoRoot, "Run this script from the repository root.");
  await prepareWorkspace();
  await createDisposableDatabase();
  await applyMigrationsAndSeedUsers();
  await runShellPlaywright();
  process.stdout.write(`Global shell browser verification passed. Evidence: test-results/global-shell/${runId}\n`);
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
