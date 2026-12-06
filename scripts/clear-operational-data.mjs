import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import pg from "pg";

const operational = [
  "Customer", "CustomerPhone", "ProductCategory", "Brand", "Product", "ProductBrand",
  "Sale", "SaleItem", "SaleCustomerSnapshot", "Installment", "Payment", "PaymentAllocation",
  "CollectionBatch", "CollectionRestrictionEvent", "SaleCancellation", "SaleCancellationSettlement",
  "SaleSettlementRevision", "SaleSettlementCommand", "SaleRefund", "SaleRefundRecipientAuthorization",
  "SaleRefundReversal", "RefundMovementAttempt", "RefundDestinationVerification", "RefundMovementReference",
  "RefundReturnException", "RefundMovementIncident", "RefundRecoveryClearance", "SaleReturn",
  "SaleReturnPlanItem", "SaleReturnReceipt", "SaleReturnReceiptItem", "SaleReturnInspection",
  "SaleReturnInspectionItem", "SaleReturnDisposition", "InventoryMovement", "InventoryCommand",
  "ProductPriceChange", "SaleDeletionTombstone", "ImportJob", "EmployeeAssignment", "EmployeeAttendance",
].map(table => "public." + table);
const guardData = ["epoch_ticket", "cash_command_ticket", "cancellation_completion"].map(table => "settlement_guard." + table);
const truncate = [...operational, ...guardData];
const preserved = ["User", "Vehicle", "EmployeeTaskType", "RefundOriginAccount", "RefundReferenceNamespace", "_prisma_migrations"].map(table => "public." + table);
const tables = [...truncate, ...preserved, "public.Employee", "public.AuditLog"].sort();
const auditTypes = [...operational.map(table => table.split(".")[1]), "Employee", "InventoryRestoration", "CATEGORY", "BRAND"];
const guards = new Map([
  ["SaleRefund", "SaleRefund_no_truncate"], ["SaleRefundReversal", "SaleRefundReversal_no_truncate"],
  ["SaleRefundRecipientAuthorization", "RefundRecipientAuthorization_no_truncate"],
  ["SaleSettlementCommand", "SettlementCommand_no_truncate"],
  ...["RefundMovementAttempt", "RefundDestinationVerification", "RefundMovementReference", "RefundReturnException",
    "RefundMovementIncident", "RefundRecoveryClearance"].map(table => [table, "RefundExecution_no_truncate"]),
].map(([table, trigger]) => ["public." + table, trigger]));
const hash = value => createHash("sha256").update(value).digest("hex");
const quote = value => '"' + value.replaceAll('"', '""') + '"';
const relation = name => name.split(".").map(quote).join(".");
const requireCheck = (valid, message) => { if (!valid) throw new Error(message); };
const options = {
  execute: { type: "boolean" }, target: { type: "string" }, plan: { type: "string" },
  backup: { type: "string" }, "writes-stopped": { type: "boolean" },
  "all-scoped-data-is-disposable": { type: "boolean" }, "delete-staff": { type: "string", multiple: true },
};
let client;
let stage = "configuration";

try {
  const { values } = parseArgs({ options });
  const requestedStaff = [...new Set(values["delete-staff"] ?? [])].sort();
  let url;
  try { url = new URL(process.env.OPERATIONAL_CLEANUP_DATABASE_URL); } catch {}
  requireCheck(url && ["postgres:", "postgresql:"].includes(url.protocol) && url.hostname &&
    /^\/[a-zA-Z0-9_-]+$/.test(url.pathname) && !url.hash &&
    [...url.searchParams].every(([key, value]) => key === "sslmode" && ["require", "verify-ca", "verify-full"].includes(value)),
  "Set OPERATIONAL_CLEANUP_DATABASE_URL to a direct PostgreSQL URL with a database name and, if needed, sslmode.");
  const target = url.host + url.pathname;
  requireCheck(!["/postgres", "/template0", "/template1"].includes(url.pathname), "Refusing a PostgreSQL maintenance database.");
  if (values.execute) {
    requireCheck(values.target === target && /^[a-f0-9]{64}$/.test(values.plan ?? "") &&
      values.backup?.trim() && values["writes-stopped"] && values["all-scoped-data-is-disposable"],
    "Execution requires the exact target, reviewed plan, verified backup identifier, stopped writes, and disposal confirmation.");
  }

  stage = "connection and catalog";
  client = new pg.Client({ connectionString: url.toString(), connectionTimeoutMillis: 10_000 });
  await client.connect();
  await client.query(values.execute ? "BEGIN" : "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
  await client.query("SET LOCAL lock_timeout = '5s'; SET LOCAL statement_timeout = '120s'; SET LOCAL search_path = pg_catalog, public");
  const { rows: [identity] } = await client.query("SELECT current_database() AS db, oid::text AS oid, pg_is_in_recovery() AS replica FROM pg_database WHERE datname = current_database()");
  requireCheck(identity.db === url.pathname.slice(1) && !identity.replica, "Connected database identity does not match the requested writable database.");
  console.log(JSON.stringify({ mode: values.execute ? "execution" : "read-only dry run", target }));

  if (values.execute) await client.query("LOCK TABLE " + tables.map(relation).join(", ") + " IN ACCESS EXCLUSIVE MODE");
  const { rows: catalog } = await client.query(`
    SELECT n.nspname || '.' || c.relname AS name, c.relkind
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE c.relkind IN ('r','p','f','m') AND n.nspname NOT IN ('pg_catalog','information_schema')
      AND n.nspname NOT LIKE 'pg_%' ORDER BY 1`);
  const found = new Set(catalog.map(row => row.name));
  const unexpected = catalog.filter(row => !tables.includes(row.name) || row.relkind !== "r");
  const missing = tables.filter(table => !found.has(table));
  requireCheck(!unexpected.length && !missing.length, "Unexpected or missing tables: " + JSON.stringify({ unexpected, missing }));
  const { rows: dependencies } = await client.query(`
    SELECT source_ns.nspname || '.' || source.relname AS source,
      target_ns.nspname || '.' || target.relname AS target, con.conname AS name
    FROM pg_constraint con JOIN pg_class source ON source.oid=con.conrelid
      JOIN pg_namespace source_ns ON source_ns.oid=source.relnamespace
      JOIN pg_class target ON target.oid=con.confrelid JOIN pg_namespace target_ns ON target_ns.oid=target.relnamespace
    WHERE con.contype='f' ORDER BY 1, 2, 3`);
  const conflicts = dependencies.filter(fk => (truncate.includes(fk.target) && !truncate.includes(fk.source)) ||
    (fk.target === "public.Employee" && !truncate.includes(fk.source) && fk.source !== "public.User"));
  requireCheck(!conflicts.length, "Unexpected cleanup dependencies: " + JSON.stringify(conflicts));
  const { rows: triggers } = await client.query(`
    SELECT n.nspname || '.' || c.relname AS relation, t.tgname AS name, t.tgenabled AS enabled,
      fn.nspname || '.' || p.proname AS function, pg_get_triggerdef(t.oid) AS definition
    FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace
      JOIN pg_proc p ON p.oid=t.tgfoid JOIN pg_namespace fn ON fn.oid=p.pronamespace
    WHERE (t.tgtype & 32) <> 0 ORDER BY 1, 2`);
  const actualGuards = triggers.filter(trigger => truncate.includes(trigger.relation));
  requireCheck(actualGuards.length === guards.size && actualGuards.every(trigger =>
    guards.get(trigger.relation) === trigger.name && trigger.enabled === "O" &&
    trigger.function === (trigger.name === "RefundExecution_no_truncate"
      ? "settlement_guard.reject_dormant_refund_execution" : "settlement_guard.reject_financial_truncate")),
  "Unexpected truncate guards: " + JSON.stringify(actualGuards.map(({ relation, name, enabled }) => ({ relation, name, enabled }))));

  stage = "migration verification";
  const migrationDir = new URL("../prisma/migrations/", import.meta.url);
  const files = (await readdir(migrationDir, { withFileTypes: true })).filter(entry => entry.isDirectory()).map(entry => entry.name).sort();
  const { rows: migrationRows } = await client.query(`
    SELECT migration_name, checksum, finished_at IS NOT NULL AS finished
    FROM public._prisma_migrations WHERE rolled_back_at IS NULL ORDER BY migration_name`);
  requireCheck(files.length === 33 && migrationRows.length === files.length, "Unexpected migration count or pending migrations.");
  for (const [index, name] of files.entries()) {
    const sql = await readFile(new URL(name + "/migration.sql", migrationDir), "utf8");
    const lf = sql.replaceAll("\r\n", "\n");
    const applied = migrationRows[index];
    requireCheck(applied.migration_name === name && applied.finished &&
      [sql, lf, lf.replaceAll("\n", "\r\n")].some(content => hash(content) === applied.checksum),
    "Migration mismatch: " + name);
  }

  stage = "cleanup plan";
  const counts = {};
  for (const table of tables) {
    counts[table] = Number((await client.query("SELECT count(*) FROM " + relation(table))).rows[0].count);
  }
  const auditFilter = '"entityType" = ANY($1::text[])';
  const auditCount = Number((await client.query('SELECT count(*) FROM public."AuditLog" WHERE ' + auditFilter, [auditTypes])).rows[0].count);
  const { rows: users } = await client.query(`
    SELECT username, role, "isActive" AS active, "employeeId" IS NOT NULL AS linked
    FROM public."User" ORDER BY username`);
  const admins = users.filter(user => user.role === "ADMIN");
  const removeStaff = users.filter(user => user.role === "STAFF" && requestedStaff.includes(user.username));
  const blockers = [];
  if (!admins.some(user => user.active && !user.linked)) blockers.push("An active unlinked ADMIN must exist.");
  if (removeStaff.length !== requestedStaff.length) blockers.push("A requested account is missing or is not STAFF.");
  const { rows: staffWithRetainedAudit } = await client.query(`
    SELECT u.username, count(*)::text AS "retainedAuditRows" FROM public."User" u
    JOIN public."AuditLog" a ON a."userId"=u.id
    WHERE u.role='STAFF' AND u.username = ANY($2::text[]) AND NOT (a.${auditFilter})
    GROUP BY u.username ORDER BY u.username`, [auditTypes, requestedStaff]);
  if (staffWithRetainedAudit.length) blockers.push("Requested STAFF deletion would remove an account referenced by retained audit records.");
  const linked = users.filter(user => user.linked && !removeStaff.includes(user));
  if (linked.length) blockers.push("Retained linked accounts prevent employee cleanup. Preserve the employee or arrange a separately approved account change.");
  const taskIds = ["employee-task-sales", "employee-task-collections", "employee-task-other"];
  const { rows: taskTypes } = await client.query('SELECT id, kind FROM public."EmployeeTaskType" WHERE id = ANY($1::text[]) ORDER BY id', [taskIds]);
  if (JSON.stringify(taskTypes.map(row => row.kind)) !== JSON.stringify(["COLLECTIONS", "OTHER", "SALES"])) blockers.push("Required default task types are missing or changed.");
  const deletions = Object.fromEntries([...truncate, "public.Employee"].sort().map(table => [table, counts[table]]));
  deletions["public.AuditLog"] = auditCount;
  deletions["public.User"] = removeStaff.length;
  const total = Object.values(deletions).reduce((sum, count) => sum + count, 0);
  const plan = hash(JSON.stringify({ target, identity, counts, deletions, users, requestedStaff, migrationRows, triggers, dependencies }));
  console.log(JSON.stringify({
    migrations: { applied: migrationRows.length, pending: 0 }, deletions, total,
    preserved: Object.fromEntries(preserved.map(table => [table, counts[table] - (table === "public.User" ? removeStaff.length : 0)])),
    preservedAuditRows: counts["public.AuditLog"] - auditCount, admins, removeStaff,
    retainedStaff: users.filter(user => user.role === "STAFF" && !removeStaff.includes(user)),
    linkedConflicts: linked, staffWithRetainedAudit, requiredTaskTypes: taskTypes, blockers, plan,
    safeToProceed: !blockers.length,
  }, null, 2));
  requireCheck(!blockers.length, "Cleanup is blocked.");
  if (values.execute) {
    requireCheck(plan === values.plan, "The reviewed plan has changed. Run a new dry run.");
    stage = "transactional cleanup";
    for (const [table, trigger] of guards) {
      await client.query("ALTER TABLE " + relation(table) + " DISABLE TRIGGER " + quote(trigger));
    }
    await client.query("TRUNCATE TABLE " + truncate.map(relation).join(", ") + " CONTINUE IDENTITY RESTRICT");
    for (const [table, trigger] of guards) {
      await client.query("ALTER TABLE " + relation(table) + " ENABLE TRIGGER " + quote(trigger));
    }
    requireCheck((await client.query('DELETE FROM public."AuditLog" WHERE ' + auditFilter, [auditTypes])).rowCount === auditCount,
      "Audit deletion count changed.");
    requireCheck((await client.query('DELETE FROM public."User" WHERE role = \'STAFF\' AND username = ANY($1::text[])', [requestedStaff])).rowCount === removeStaff.length,
      "STAFF deletion count changed.");
    requireCheck((await client.query('DELETE FROM public."Employee"')).rowCount === counts["public.Employee"], "Employee deletion count changed.");
    for (const table of tables) {
      requireCheck(Number((await client.query("SELECT count(*) FROM " + relation(table))).rows[0].count) === counts[table] - (deletions[table] ?? 0),
        "Post-cleanup count differs for " + table);
    }
    await client.query("COMMIT");
    console.log("Cleanup committed. Row counts verified and financial guards restored.");
  } else {
    await client.query("ROLLBACK");
    console.log("Dry run finished without changes.");
  }
} catch (error) {
  if (client) await client.query("ROLLBACK").catch(() => {});
  const code = /^[A-Z0-9]{5}$/.test(error.code ?? "") ? error.code : null;
  console.error(code ? `Cleanup failed during ${stage} (SQLSTATE ${code}).` :
    error.code ? `Cleanup failed during ${stage}.` : error.message);
  process.exitCode = 1;
} finally {
  await client?.end();
}
