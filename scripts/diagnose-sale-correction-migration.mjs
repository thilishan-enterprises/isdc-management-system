import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, cpSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { Client } from "pg";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { isolatedDatabaseEnvironment, validateDisposableDatabaseTarget } from "./database-target-safety.mjs";

const suffix = randomBytes(6).toString("hex");
const name = `isdc-migration-diagnostic-${suffix}`;
const password = randomBytes(24).toString("hex");
const docker = (...args) => execFileSync("docker", ["--context", "desktop-linux", ...args], { encoding: "utf8", timeout: 60_000, windowsHide: true });
let container;
let client;
let work;
try {
  container = docker("run", "--rm", "-d", "--name", name, "-p", "127.0.0.1::5432", "-e", "POSTGRES_USER=diag", "-e", `POSTGRES_PASSWORD=${password}`, "postgres:16").trim();
  assert.match(container, /^[a-f0-9]{64}$/);
  const [identity] = JSON.parse(docker("inspect", container));
  assert.equal(identity.Config.Image, "postgres:16");
  const binding = identity.NetworkSettings.Ports["5432/tcp"][0];
  assert.equal(binding.HostIp, "127.0.0.1");
  const url = `postgresql://diag:${password}@127.0.0.1:${binding.HostPort}/postgres`;
  validateDisposableDatabaseTarget(url, { expectedDatabase: "postgres", expectedPort: Number(binding.HostPort) });
  const deadline = Date.now() + 30_000;
  while (!client && Date.now() < deadline) {
    const attempt = new Client({ connectionString: url, connectionTimeoutMillis: 1200 });
    try { await attempt.connect(); client = attempt; }
    catch { await attempt.end().catch(() => {}); await new Promise(resolveWait => setTimeout(resolveWait, 250)); }
  }
  assert.ok(client, "Loopback disposable PostgreSQL did not start.");
  const identityRow = (await client.query("SELECT current_user AS actor, current_database() AS db, current_setting('server_version_num')::int AS version")).rows[0];
  assert.deepEqual({ actor: identityRow.actor, db: identityRow.db }, { actor: "diag", db: "postgres" });
  assert.ok(identityRow.version >= 160000 && identityRow.version < 170000);

  work = mkdtempSync(join(tmpdir(), "isdc-migration44-diagnostic-"));
  const migrationSource = resolve("prisma/migrations");
  const migrationTarget = join(work, "migrations");
  const dirs = readdirSync(migrationSource, { withFileTypes: true }).filter(row => row.isDirectory()).map(row => row.name).sort();
  const correctionEnumIndex = dirs.indexOf("20261208160000_sale_correction_inventory_enum");
  const correctionEvidenceIndex = dirs.indexOf("20261208170000_sale_correction_inventory_evidence");
  assert.deepEqual([correctionEnumIndex, correctionEvidenceIndex, dirs.at(-1)], [42, 43, "20261209100000_sales_commission_source_history"]);
  for (const dir of dirs.slice(0, correctionEvidenceIndex)) cpSync(join(migrationSource, dir), join(migrationTarget, dir), { recursive: true });
  const config = join(work, "prisma.config.mjs");
  writeFileSync(config, `export default { schema: ${JSON.stringify(resolve("prisma/schema.prisma"))}, migrations: { path: ${JSON.stringify(migrationTarget)} }, datasource: { url: process.env.DATABASE_URL } };\n`);
  const env = isolatedDatabaseEnvironment(url);
  const baseline = spawnSync(process.execPath, ["node_modules/prisma/build/index.js", "migrate", "deploy", "--config", config], { encoding: "utf8", env, timeout: 180_000, windowsHide: true });
  if (baseline.stdout) process.stdout.write(baseline.stdout);
  if (baseline.stderr) process.stderr.write(baseline.stderr);
  assert.equal(baseline.status, 0, "Verified migration baseline through 43 failed.");
  const sql = readFileSync(join(migrationSource, dirs[correctionEvidenceIndex], "migration.sql"), "utf8");
  const psql = spawnSync("docker", ["--context", "desktop-linux", "exec", "-i", container, "psql", "-v", "ON_ERROR_STOP=1", "-v", "VERBOSITY=verbose", "-U", "diag", "-d", "postgres"], {
    input: sql, encoding: "utf8", timeout: 30_000, windowsHide: true,
  });
  if (psql.stdout) process.stdout.write(psql.stdout);
  if (psql.stderr) process.stderr.write(psql.stderr);
  if (psql.error) throw psql.error;
  assert.equal(psql.status, 0, "Fail-fast psql reported the original migration 44 error above.");
  process.stdout.write("Migration 44 applied successfully after migration 43.\n");
} finally {
  await client?.end().catch(() => {});
  if (work) rmSync(work, { recursive: true, force: true });
  if (container && /^[a-f0-9]{64}$/.test(container)) docker("stop", container);
}
