import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cp, copyFile, mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { Client } from "pg";
import { validateCiDatabaseConfiguration, validateCiServerIdentity } from "./ci-database-safety.mjs";

const mode = process.argv[2];
assert.ok(mode === "fresh" || mode === "historical");
const { adminUrl, databaseName } = validateCiDatabaseConfiguration(process.env);
const testUrl = process.env.TEST_DATABASE_URL;
const identityQuery = `SELECT current_database() AS database, current_user AS username,
  current_setting('server_version_num')::integer AS server_version_num, pg_is_in_recovery() AS in_recovery,
  rolcreatedb AS can_create_database FROM pg_roles WHERE rolname=current_user`;
const admin = new Client({ connectionString: adminUrl.toString() });
try {
  await admin.connect();
  validateCiServerIdentity((await admin.query(identityQuery)).rows[0]);
} finally {
  await admin.end();
}

const db = new Client({ connectionString: testUrl, query_timeout: 15_000 });
const root = "prisma/migrations";
const lastOriginal = "20261125230000_add_sale_settlement_revisions";
const boundary = "20261126091000_add_refund_planning_structure";
const names = (await readdir(root, { withFileTypes: true }))
  .filter(entry => entry.isDirectory() && entry.name <= boundary).map(entry => entry.name).sort();
assert.equal(names.indexOf(lastOriginal), 13);
assert.equal(names.length, 16);
const applied = async () => (await db.query(`SELECT migration_name FROM "_prisma_migrations"
  WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL ORDER BY migration_name`)).rows.map(row => row.migration_name);
const deploy = config => execFileSync(process.execPath, ["node_modules/prisma/build/index.js", "migrate", "deploy", "--config", config], {
  env: { ...process.env, DATABASE_URL: testUrl }, timeout: 120_000, stdio: "inherit",
});

async function stageHistoricalUpgrade(seedAndSnapshot) {
  const tempRoot = resolve(tmpdir());
  const stage = resolve(await mkdtemp(join(tempRoot, "isdc-refund-smoke-")));
  assert.equal(dirname(stage), tempRoot);
  assert.ok(basename(stage).startsWith("isdc-refund-smoke-"));
  try {
    await mkdir(join(stage, "migrations"));
    await copyFile(join(root, "migration_lock.toml"), join(stage, "migrations", "migration_lock.toml"));
    const stagedNames = mode === "historical" ? names.slice(0, 14) : names;
    for (const name of stagedNames) await cp(join(root, name), join(stage, "migrations", name), { recursive: true });
    await copyFile("prisma/schema.prisma", join(stage, "schema.prisma"));
    const config = join(stage, "prisma.config.ts");
    await writeFile(config, 'export default { schema: "./schema.prisma", migrations: { path: "./migrations" }, datasource: { url: process.env.DATABASE_URL } };\n');
    deploy(config);
    if (mode === "fresh") return;
    assert.deepEqual(await applied(), names.slice(0, 14));
    await seedAndSnapshot();
    await cp(join(root, names[14]), join(stage, "migrations", names[14]), { recursive: true });
    deploy(config);
    assert.deepEqual(await applied(), names.slice(0, 15));
    await assert.rejects(db.query(`INSERT INTO "SaleSettlementCommand"
      (id,operation,"actorId","revisionId","expectedVersion","resultVersion","idempotencyKey","payloadDigest")
      VALUES ('early-command','OPEN_AMENDMENT','smoke-admin','smoke-revision',2,3,'early-command',repeat('a',64))`),
    { code: "23514", constraint: "SettlementCommand_new_operations_dormant" });
    await cp(join(root, names[15]), join(stage, "migrations", names[15]), { recursive: true });
    deploy(config);
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}

const seed = `
  BEGIN;
  INSERT INTO "User" (id,username,"passwordHash",role,"updatedAt")
    VALUES ('smoke-admin','Synthetic smoke actor','disabled-fixture','ADMIN',NOW());
  INSERT INTO "Customer" (id,"fullName",nic,mobile,address,"updatedAt")
    VALUES ('smoke-customer','Synthetic fixture','299999999992','0779999992','Synthetic',NOW());
  INSERT INTO "Sale" (id,"billNumber","customerId","totalAmount","advancePayment","updatedAt")
    VALUES ('smoke-legacy','9981','smoke-customer',200,100,NOW()),('smoke-approved','9982','smoke-customer',200,20,NOW());
  INSERT INTO "SaleCancellation" (id,"saleId",status,reason,"requestedByUserId","approvedByUserId","approvedAt",
    "originalSaleStatus","originalSaleUpdatedAt","grossReceivedSnapshot","updatedAt")
    SELECT 'c-'||id,id,'SETTLEMENT_PENDING','Synthetic cancellation','smoke-admin','smoke-admin',NOW(),
      'ACTIVE',NOW(),"advancePayment",NOW() FROM "Sale";
  INSERT INTO "SaleCancellationSettlement" (id,"cancellationId","grossReceived","updatedAt")
    SELECT 's-'||id,id,"grossReceivedSnapshot",NOW() FROM "SaleCancellation";
  INSERT INTO "SaleReturn" (id,"cancellationId","requestedByUserId","updatedAt")
    VALUES ('return','c-smoke-legacy','smoke-admin',NOW());
  INSERT INTO "SaleRefund" (id,"settlementId",amount,method,recipient,reference,status,"idempotencyKey","requestedByUserId",
    "confirmedByUserId","initiatedAt","paidAt","failedAt","failureReason","updatedAt") VALUES
    ('plan','s-c-smoke-legacy',7,'BANK_TRANSFER','Synthetic recipient','Historical reference','PLANNED','plan','smoke-admin',NULL,NULL,NULL,NULL,NULL,NOW()),
    ('confirmed','s-c-smoke-legacy',15,'CASH','Synthetic recipient',NULL,'PAID','confirmed','smoke-admin','smoke-admin',NOW(),NOW(),NULL,NULL,NOW()),
    ('failed','s-c-smoke-legacy',3,'CASH','Synthetic recipient',NULL,'FAILED','failed','smoke-admin',NULL,NULL,NULL,NOW(),'Synthetic failure',NOW());
  INSERT INTO "SaleRefundReversal" (id,"refundId",amount,reason,"idempotencyKey","reversedByUserId","approvedByUserId")
    VALUES ('reversal','confirmed',5,'Synthetic reversal','reversal','smoke-admin','smoke-admin');
  UPDATE "SaleRefund" SET status='PARTIALLY_REVERSED' WHERE id='confirmed';
  INSERT INTO "SaleSettlementRevision" (id,"settlementId","revisionNumber","advanceSnapshot","postedSnapshot","grossSnapshot",
    "financialEvidence","financialDigest","capturedById","proposedById","updatedAt")
    VALUES ('smoke-revision','s-c-smoke-approved',1,20,0,20,'{"version":1,"saleId":"smoke-approved","advance":"20.00","payments":[]}',
    repeat('a',64),'smoke-admin','smoke-admin',NOW());
  UPDATE "SaleSettlementRevision" SET status='APPROVED',version=2,"approvedById"='smoke-admin',
    "approvedAt"=NOW(),"approvedRetainedAmount"=0 WHERE id='smoke-revision';
  UPDATE "SaleCancellationSettlement" SET "currentApprovedRevisionId"='smoke-revision',"retentionApprovedByUserId"='smoke-admin',
    "retentionApprovedAt"=NOW() WHERE id='s-c-smoke-approved';
  INSERT INTO "SaleSettlementCommand" (id,operation,"actorId","revisionId","expectedVersion","resultVersion","idempotencyKey","payloadDigest") VALUES
    ('old-init','INITIALIZE','smoke-admin','smoke-revision',NULL,1,'old-init',repeat('e',64)),
    ('old-approve','APPROVE','smoke-admin','smoke-revision',1,2,'old-approve',repeat('a',64));
  COMMIT;`;

const nullable = {
  SaleRefund: ["approvedRevisionId", "purpose", "version", "recipientBasis", "recipientAuthorizationId", "terminalByUserId",
    "terminalAt", "terminalReason", "supersededByRevisionId", "replacesRefundId"],
  SaleSettlementCommand: ["settlementId", "targetRefundId", "resultRefundId", "recipientAuthorizationId",
    "predecessorRevisionId", "expectedRefundVersion", "resultRefundVersion"],
};
const tables = ["User", "Customer", "Sale", "SaleCancellation", "SaleCancellationSettlement", "SaleSettlementRevision",
  "SaleSettlementCommand", "SaleRefund", "SaleRefundReversal", "SaleReturn", "InventoryMovement"];
async function snapshot(after) {
  const rows = {};
  for (const table of tables) {
    const added = table === "SaleCancellationSettlement" ? ["reservationEpoch"] : nullable[table] ?? [];
    rows[table] = (await db.query(`SELECT to_jsonb(t)-$1::text[] AS data FROM "${table}" t ORDER BY id`, [after ? added : []])).rows;
  }
  return rows;
}

try {
  await db.connect();
  const identity = (await db.query(identityQuery)).rows[0];
  assert.equal(identity.database, databaseName);
  validateCiServerIdentity({ ...identity, database: "postgres" });
  assert.equal((await db.query(`SELECT to_regclass('public."_prisma_migrations"') AS history`)).rows[0].history, null);
  let baseline;
  if (mode === "historical") {
    await stageHistoricalUpgrade(async () => {
      await db.query(seed);
      baseline = await snapshot(false);
    });
  } else await stageHistoricalUpgrade();
  assert.deepEqual(await applied(), names);
  if (baseline) {
    assert.deepEqual(await snapshot(true), baseline);
    assert.equal((await db.query('SELECT count(*)::int AS n FROM "SaleRefundRecipientAuthorization"')).rows[0].n, 0);
    for (const [table, columns] of Object.entries(nullable)) {
      assert.equal((await db.query(`SELECT count(*)::int AS n FROM "${table}" WHERE ${columns.map(column => `"${column}" IS NOT NULL`).join(" OR ")}`)).rows[0].n, 0);
    }
    console.log(`PASS original 14 → 16 preserved ${Object.values(baseline).flat().length} records across ${tables.length} tables`);
  } else {
    await db.query(seed);
  }

  const enumValues = async name => (await db.query(`SELECT enumlabel FROM pg_enum JOIN pg_type ON enumtypid=pg_type.oid
    WHERE typname=$1 ORDER BY enumsortorder`, [name])).rows.map(row => row.enumlabel);
  assert.deepEqual(await enumValues("SaleRefundStatus"), ["PLANNED", "INITIATED", "PAID", "FAILED", "PARTIALLY_REVERSED", "REVERSED", "WITHDRAWN", "SUPERSEDED"]);
  assert.deepEqual(await enumValues("SaleSettlementCommandType"), ["INITIALIZE", "PROPOSE", "APPROVE", "AUTHORIZE_REFUND_RECIPIENT",
    "CREATE_REFUND_PLAN", "WITHDRAW_REFUND_PLAN", "REPLACE_REFUND_PLAN", "OPEN_AMENDMENT", "APPROVE_AMENDMENT", "DISCARD_AMENDMENT"]);
  assert.deepEqual(await enumValues("SaleRefundRecipientBasis"), ["SALE_CUSTOMER_SNAPSHOT", "LINKED_CUSTOMER_CURRENT", "AUTHORIZED_ALTERNATIVE"]);
  for (const [table, columns] of Object.entries(nullable)) {
    const { rows } = await db.query(`SELECT column_name FROM information_schema.columns
      WHERE table_schema='public' AND table_name=$1 AND is_nullable='YES' AND column_name=ANY($2::text[])`, [table, columns]);
    assert.deepEqual(rows.map(row => row.column_name).sort(), [...columns].sort());
  }
  const epoch = await db.query(`SELECT data_type,is_nullable,column_default FROM information_schema.columns
    WHERE table_schema='public' AND table_name='SaleCancellationSettlement' AND column_name='reservationEpoch'`);
  assert.deepEqual(epoch.rows, [{ data_type: "bigint", is_nullable: "NO", column_default: "0" }]);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM "SaleCancellationSettlement" WHERE "reservationEpoch"<>0')).rows[0].n, 0);
  const { rows: indexes } = await db.query(`SELECT indexname FROM pg_indexes WHERE schemaname='public'
    AND indexname=ANY($1::text[])`, [["SaleSettlementRevision_settlementId_id_key", "SaleRefund_revision_scope_key",
    "SaleRefund_revision_status_idx", "SaleRefund_replacesRefundId_key", "SaleRefund_recipientAuthorizationId_key",
    "RefundRecipientAuthorization_scope_key", "RefundRecipientAuthorization_intent_key"]]);
  assert.equal(indexes.length, 7);
  const { rows: foreignKeys } = await db.query(`SELECT conname, confdeltype, array_length(conkey,1) AS arity FROM pg_constraint
    WHERE conname=ANY($1::text[])`, [["SaleRefund_approved_revision_fkey", "SaleRefund_replaces_refund_fkey",
    "SaleRefund_recipient_auth_fkey", "SaleRefund_superseding_revision_fkey", "RefundRecipientAuthorization_approved_revision_fkey",
    "SettlementCommand_target_refund_fkey", "SettlementCommand_result_refund_fkey", "SettlementCommand_recipient_auth_fkey",
    "SettlementCommand_scoped_revision_fkey", "SettlementCommand_predecessor_fkey"]]);
  assert.equal(foreignKeys.length, 10);
  assert.ok(foreignKeys.every(row => row.confdeltype === "r" && row.arity >= 2));

  const reject = async (sql, constraint) => assert.rejects(db.query(sql), { code: "23514", constraint });
  await reject('UPDATE "SaleCancellationSettlement" SET "reservationEpoch"=-1 WHERE id=\'s-c-smoke-approved\'', "Settlement_reservation_epoch_dormant");
  await reject('UPDATE "SaleCancellationSettlement" SET "reservationEpoch"=1 WHERE id=\'s-c-smoke-approved\'', "Settlement_reservation_epoch_dormant");
  await reject(`UPDATE "SaleRefund" SET version=0,"approvedRevisionId"='smoke-revision',
    purpose='Synthetic plan',"recipientBasis"='SALE_CUSTOMER_SNAPSHOT' WHERE id='plan'`, "SaleRefund_plan_structure_check");
  await reject(`UPDATE "SaleRefund" SET "replacesRefundId"=id,version=1,"approvedRevisionId"='smoke-revision',
    purpose='Synthetic plan',"recipientBasis"='SALE_CUSTOMER_SNAPSHOT' WHERE id='plan'`, "SaleRefund_replacement_not_self_check");
  await reject(`INSERT INTO "SaleRefund" (id,"settlementId",amount,method,recipient,"idempotencyKey","requestedByUserId","updatedAt",
    "approvedRevisionId",purpose,version,"recipientBasis") VALUES ('new-plan','s-c-smoke-approved',1,'CASH','Synthetic','new-plan',
    'smoke-admin',NOW(),'smoke-revision','Synthetic plan',1,'SALE_CUSTOMER_SNAPSHOT')`, "SaleRefund_versioned_planning_dormant");
  await reject(`UPDATE "SaleRefund" SET status='WITHDRAWN' WHERE id='plan'`, "SaleRefund_state_check");
  await reject(`INSERT INTO "SaleRefundRecipientAuthorization" (id,"settlementId","approvedRevisionId","planIntentId","intentVersion","intentDigest",
    recipient,amount,method,reason,"authorizedByUserId") VALUES ('auth','s-c-smoke-approved','smoke-revision','intent',1,repeat('a',64),
    'Synthetic',1,'CASH','Synthetic','smoke-admin')`, "RefundRecipientAuthorization_dormant");
  for (const operation of (await enumValues("SaleSettlementCommandType")).slice(3)) {
    await reject(`INSERT INTO "SaleSettlementCommand" (id,operation,"actorId","revisionId","expectedVersion","resultVersion","idempotencyKey","payloadDigest")
      VALUES ('new-command','${operation}','smoke-admin','smoke-revision',2,3,'new-command',repeat('a',64))`,
    "SettlementCommand_new_operations_dormant");
  }
  console.log(`PASS ${mode} PostgreSQL 16 smoke — 16 migrations, enum/type/key metadata and 14 structural or dormant write rejections`);
} finally {
  await db.end();
}
