import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { Client } from "pg";

// Explicit connection only. This script never loads dotenv or DATABASE_URL and
// performs only fixed metadata SELECTs inside a server-confirmed read-only tx.
const args = new Set(process.argv.slice(2));
if (!args.has("--confirm-read-only")) {
  throw new Error("Pass --confirm-read-only to inspect migration metadata in a READ ONLY transaction.");
}
const connectionString = process.env.MIGRATION_STATUS_DATABASE_URL;
if (!connectionString) {
  throw new Error("Set MIGRATION_STATUS_DATABASE_URL explicitly; DATABASE_URL is never used as a fallback.");
}
if (connectionString === process.env.DATABASE_URL) {
  throw new Error("MIGRATION_STATUS_DATABASE_URL must be supplied independently and cannot equal DATABASE_URL.");
}

const url = new URL(connectionString);
if (!["postgres:", "postgresql:"].includes(url.protocol)) throw new Error("Expected a PostgreSQL migration-audit URL.");
const isNeon = url.hostname.toLowerCase().endsWith(".neon.tech");
if (isNeon && url.searchParams.get("sslmode") !== "verify-full") {
  throw new Error("For Neon, use sslmode=verify-full; preserve all other connection parameters.");
}

const migrationsPath = join(process.cwd(), "prisma", "migrations");
const expectedMigrations = (await readdir(migrationsPath, { withFileTypes: true }))
  .filter((entry) => entry.isDirectory() && /^\d{14}_.+/.test(entry.name))
  .map((entry) => entry.name)
  .sort();

const client = new Client({
  connectionString,
  application_name: "isdc-migration-status-read-only",
  connectionTimeoutMillis: 10_000,
  query_timeout: 30_000,
});
let inTransaction = false;
try {
  await client.connect();
  await client.query("BEGIN READ ONLY");
  inTransaction = true;
  await client.query("SET LOCAL statement_timeout = '25s'");
  const { rows: [server] } = await client.query(
    "SELECT current_setting('transaction_read_only') AS read_only, current_setting('server_version_num') AS server_version, to_regclass('public._prisma_migrations') IS NOT NULL AS has_migration_table",
  );
  if (server.read_only !== "on") throw new Error("PostgreSQL did not confirm a read-only transaction; stopped.");

  if (!server.has_migration_table) {
    await client.query("ROLLBACK");
    inTransaction = false;
    process.stdout.write(`${JSON.stringify({
      targetCategory: isNeon ? "Neon remote" : url.hostname === "127.0.0.1" || url.hostname === "localhost" ? "loopback" : "other PostgreSQL host",
      transactionReadOnly: true,
      serverVersion: server.server_version,
      migrationTablePresent: false,
      expectedLocalMigrationCount: expectedMigrations.length,
      status: "migration metadata unavailable; no schema changes made",
    }, null, 2)}\n`);
  } else {
    const { rows } = await client.query(`
      SELECT migration_name,
        bool_or(finished_at IS NOT NULL AND rolled_back_at IS NULL) AS applied,
        bool_or(finished_at IS NULL AND rolled_back_at IS NULL) AS failed_or_incomplete,
        bool_or(rolled_back_at IS NOT NULL) AS has_rollback
      FROM public."_prisma_migrations"
      GROUP BY migration_name ORDER BY migration_name
    `);
    const applied = rows.filter((row) => row.applied).map((row) => row.migration_name);
    const failedOrIncomplete = rows.filter((row) => row.failed_or_incomplete).map((row) => row.migration_name);
    const rolledBack = rows.filter((row) => row.has_rollback).map((row) => row.migration_name);
    const expected = new Set(expectedMigrations);
    const appliedSet = new Set(applied);
    const pending = expectedMigrations.filter((name) => !appliedSet.has(name));
    const unknownApplied = applied.filter((name) => !expected.has(name));
    const status = failedOrIncomplete.length || unknownApplied.length
      ? "REVIEW REQUIRED"
      : pending.length ? "PENDING MIGRATIONS" : "IN SYNC";
    await client.query("ROLLBACK");
    inTransaction = false;
    process.stdout.write(`${JSON.stringify({
      targetCategory: isNeon ? "Neon remote" : url.hostname === "127.0.0.1" || url.hostname === "localhost" ? "loopback" : "other PostgreSQL host",
      transactionReadOnly: true,
      serverVersion: server.server_version,
      migrationTablePresent: true,
      expectedLocalMigrationCount: expectedMigrations.length,
      appliedCount: applied.length,
      pending,
      failedOrIncomplete,
      rolledBack,
      appliedNotInLocalMigrationDirectory: unknownApplied,
      status,
      note: "Metadata only. This command does not compare schema drift, run migrations, or modify database records.",
    }, null, 2)}\n`);
    if (status !== "IN SYNC") process.exitCode = 2;
  }
} finally {
  if (inTransaction) await client.query("ROLLBACK").catch(() => {});
  await client.end().catch(() => {});
}
