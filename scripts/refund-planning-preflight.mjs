import { readFile } from "node:fs/promises";
import { Client } from "pg";
import { validateCiDatabaseConfiguration, validateCiServerIdentity } from "./ci-database-safety.mjs";

export async function readRefundPreflight(db) {
  await db.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
  try {
    return (await db.query(await readFile(new URL("./refund-planning-preflight.sql", import.meta.url), "utf8"))).rows[0];
  } finally {
    await db.query("ROLLBACK");
  }
}

export async function connectVerifiedRefundTestDatabase(env = process.env) {
  const { adminUrl, databaseName } = validateCiDatabaseConfiguration(env);
  const admin = new Client({ connectionString: adminUrl.toString(), query_timeout: 15_000 });
  const db = new Client({ connectionString: env.TEST_DATABASE_URL, query_timeout: 15_000 });
  try {
    await admin.connect();
    const identity = `SELECT current_database() AS database,current_user AS username,
      current_setting('server_version_num')::int AS server_version_num,pg_is_in_recovery() AS in_recovery,
      rolcreatedb AS can_create_database FROM pg_roles WHERE rolname=current_user`;
    validateCiServerIdentity((await admin.query(identity)).rows[0]);
    await db.connect();
    const actual = (await db.query(identity)).rows[0];
    if (actual.database !== databaseName) throw new Error("Unexpected disposable database name.");
    validateCiServerIdentity({ ...actual, database: "postgres" });
    return db;
  } catch (error) {
    await db.end();
    throw error;
  } finally {
    await admin.end();
  }
}

if (process.argv[1] && import.meta.filename === process.argv[1]) {
  const db = await connectVerifiedRefundTestDatabase();
  try {
    console.log(JSON.stringify(await readRefundPreflight(db)));
  } finally {
    await db.end();
  }
}
