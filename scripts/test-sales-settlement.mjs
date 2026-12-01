import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { Client } from "pg";

const target = new URL(process.env.TEST_DATABASE_URL ?? "invalid:");
assert.match(target.protocol, /^postgres(?:ql)?:$/);
assert.equal(target.hostname, "127.0.0.1");
assert.match(target.pathname, /^\/sales_settlement_[a-z0-9_]+_test$/);
assert.ok(!target.search && !target.hash && target.href !== process.env.DATABASE_URL);
assert.equal(process.env.SETTLEMENT_DISPOSABLE_TEST, "1");
const db = new Client({ connectionString: target.href, connectionTimeoutMillis: 5000, query_timeout: 10000 });
await db.connect();
try {
  const { rows: [identity] } = await db.query("SELECT current_database() AS name, current_setting('server_version_num')::int AS version");
  assert.equal(identity.name, target.pathname.slice(1));
  assert.ok(identity.version >= 160000 && identity.version < 170000);
  await db.query("BEGIN");
  await db.query(`
    INSERT INTO "User" (id, username, "passwordHash", role, "updatedAt") VALUES ('b2-user','b2-user','synthetic','ADMIN',NOW());
    INSERT INTO "Customer" (id,"fullName",nic,mobile,address,"updatedAt") VALUES ('b2-customer','Synthetic','299999999999','0779999999','Synthetic',NOW());
    INSERT INTO "Sale" (id,"billNumber","customerId","totalAmount","advancePayment","updatedAt") VALUES
      ('b2-sale','9897','b2-customer',100,20,NOW()), ('b2-other-sale','9898','b2-customer',100,20,NOW());
    INSERT INTO "SaleCancellation" (id,"saleId",status,reason,"requestedByUserId","approvedByUserId","approvedAt","originalSaleStatus","originalSaleUpdatedAt","grossReceivedSnapshot","updatedAt") VALUES
      ('b2-cancel','b2-sale','SETTLEMENT_PENDING','Synthetic','b2-user','b2-user',NOW(),'ACTIVE',NOW(),20,NOW()),
      ('b2-other-cancel','b2-other-sale','SETTLEMENT_PENDING','Synthetic','b2-user','b2-user',NOW(),'ACTIVE',NOW(),20,NOW());
    INSERT INTO "SaleCancellationSettlement" (id,"cancellationId","grossReceived","updatedAt") VALUES
      ('b2-settlement','b2-cancel',20,NOW()), ('b2-other','b2-other-cancel',20,NOW());
  `);
  let checks = 0;
  async function reject(sql, code) {
    await db.query("SAVEPOINT b2_check");
    await assert.rejects(db.query(sql), typeof code === "string" ? { code } : code);
    await db.query("ROLLBACK TO b2_check");
    await db.query("RELEASE b2_check");
    checks++;
  }
  const insert = (id, settlement = "b2-settlement", number = 1, gross = 20) => `INSERT INTO "SaleSettlementRevision"
    (id,"settlementId","revisionNumber","advanceSnapshot","postedSnapshot","grossSnapshot","financialEvidence","financialDigest","capturedById","proposedById","updatedAt")
    VALUES ('${id}','${settlement}',${number},20,0,${gross},'{"version":1,"payments":[]}',repeat('a',64),'b2-user','b2-user',NOW())`;
  await reject(insert("bad-number", "b2-settlement", 0), "23514");
  await reject(insert("bad-gross", "b2-settlement", 1, 21), "23514");
  await db.query(insert("b2-revision"));
  await reject(`UPDATE "SaleSettlementRevision" SET status='APPROVED',"approvedRetainedAmount"=-1,
    "approvedById"='b2-user',"approvedAt"=NOW(),version=2 WHERE id='b2-revision'`,
  { code: "23514", constraint: "SettlementRevision_approval_check" });
  for (const [column, value, constraint] of [
    ["advanceSnapshot", -1, "SettlementRevision_snapshot_check"],
    ["postedSnapshot", -1, "SettlementRevision_snapshot_check"],
    ["grossSnapshot", -1, undefined],
    ["proposedRetainedAmount", -1, "SettlementRevision_proposal_check"],
  ]) {
    await db.query("SAVEPOINT bad_value");
    await assert.rejects(db.query(insert("bad-value", "b2-other").replace(
      "VALUES ('bad-value','b2-other',1,20,0,20,",
      `VALUES ('bad-value','b2-other',1,${column === "advanceSnapshot" ? value : 20},${column === "postedSnapshot" ? value : 0},${column === "grossSnapshot" ? value : 20},`,
    ).replace(
      '"proposedById","updatedAt")', '"proposedById","updatedAt","proposedRetainedAmount")',
    ).replace(/NOW\(\)\)$/, `NOW(),${column === "proposedRetainedAmount" ? value : 0})`)), constraint ? { code: "23514", constraint } : { code: "23514" });
    await db.query("ROLLBACK TO bad_value");
    await db.query("RELEASE bad_value");
    checks++;
  }
  await reject(`UPDATE "SaleSettlementRevision" SET "proposedRetainedAmount"=5,"proposedReason"='reason',version=2 WHERE id='b2-revision'`, "23514");
  await reject(`UPDATE "SaleSettlementRevision" SET "proposedRetainedAmount"=5,"proposedReference"='reference',version=2 WHERE id='b2-revision'`, "23514");
  await reject(`UPDATE "SaleSettlementRevision" SET "settlementId"='b2-other',version=2 WHERE id='b2-revision'`, "55000");
  await reject(`UPDATE "SaleSettlementRevision" SET status='APPROVED',"approvedRetainedAmount"=0,"approvedAt"=NOW(),version=2 WHERE id='b2-revision'`, "23514");
  await reject(`UPDATE "SaleSettlementRevision" SET status='APPROVED',"approvedRetainedAmount"=0,"approvedById"='b2-user',version=2 WHERE id='b2-revision'`, "23514");
  await reject(insert("duplicate"), "23505");
  await reject(`UPDATE "SaleSettlementRevision" SET "advanceSnapshot"=19,"postedSnapshot"=1,version=2 WHERE id='b2-revision'`, "55000");
  await reject(`UPDATE "SaleSettlementRevision" SET "proposedRetainedAmount"=21,version=2 WHERE id='b2-revision'`, "23514");
  await reject(`UPDATE "SaleSettlementRevision" SET "proposedRetainedAmount"=5,version=2 WHERE id='b2-revision'`, "23514");
  await reject(`UPDATE "SaleCancellationSettlement" SET "currentApprovedRevisionId"='b2-revision' WHERE id='b2-settlement'`, "23514");
  await reject(`UPDATE "SaleSettlementRevision" SET status='APPROVED',"approvedRetainedAmount"=1,"approvedById"='b2-user',"approvedAt"=NOW(),version=2 WHERE id='b2-revision'`, "23514");
  await db.query(`UPDATE "SaleSettlementRevision" SET status='APPROVED',"approvedRetainedAmount"=0,"approvedById"='b2-user',"approvedAt"=NOW(),version=2 WHERE id='b2-revision'`);
  await reject(`SET CONSTRAINTS ALL IMMEDIATE`, "23514");
  await reject(`UPDATE "SaleCancellationSettlement" SET "currentApprovedRevisionId"='b2-revision' WHERE id='b2-other'`, "23514");
  await db.query(`UPDATE "SaleCancellationSettlement" SET "currentApprovedRevisionId"=r.id,
    "retentionApprovedByUserId"=r."approvedById","retentionApprovedAt"=r."approvedAt"
    FROM "SaleSettlementRevision" r WHERE r.id='b2-revision' AND "SaleCancellationSettlement".id='b2-settlement'`);
  await db.query("SET CONSTRAINTS ALL IMMEDIATE");
  await reject(`UPDATE "SaleCancellationSettlement" SET "currentApprovedRevisionId"=NULL WHERE id='b2-settlement'`, "23514");
  await reject(`UPDATE "SaleCancellationSettlement" SET "retentionApprovedAt"=NULL WHERE id='b2-settlement'`, "23514");
  for (const assignment of [
    '"approvedRetainedAmount"=1', '"approvedReason"=\'changed\'', '"approvedReference"=\'changed\'',
    '"approvedById"=NULL', '"financialDigest"=repeat(\'b\',64)',
  ]) await reject(`UPDATE "SaleSettlementRevision" SET ${assignment},version=3 WHERE id='b2-revision'`, "55000");
  await reject(`UPDATE "SaleCancellationSettlement" SET "grossReceived"=21 WHERE id='b2-settlement'`, "23514");
  await reject(`UPDATE "SaleSettlementRevision" SET status='DRAFT',version=3 WHERE id='b2-revision'`, "55000");
  await reject(`DELETE FROM "SaleSettlementRevision" WHERE id='b2-revision'`, "55000");
  const command = `INSERT INTO "SaleSettlementCommand" (id,operation,"actorId","revisionId","expectedVersion","resultVersion","idempotencyKey","payloadDigest")
    VALUES ($1,'APPROVE','b2-user','b2-revision',1,2,'b2-command',repeat('a',64))`;
  await db.query(command, ["b2-command"]);
  await reject(command.replace("$1", "'missing-revision'").replace("'b2-revision'", "'absent'").replaceAll("'b2-command'", "'missing-revision-key'"), "23503");
  await reject(command.replace("$1", "'missing-actor'").replace("'b2-user'", "'absent'").replaceAll("'b2-command'", "'missing-actor-key'"), "23503");
  await reject(command.replace("$1", "'bad-version'").replace("1,2,'b2-command'", "1,3,'bad-version-key'"), "23514");
  await reject(command.replace("$1", "'b2-duplicate-command'"), "23505");
  await reject(`UPDATE "SaleSettlementCommand" SET "idempotencyKey"='changed' WHERE id='b2-command'`, "55000");
  await reject(`DELETE FROM "SaleSettlementCommand" WHERE id='b2-command'`, "55000");
  await reject(command.replace("$1", "'bad-digest'").replace("'b2-command',repeat('a',64)", "'bad-digest','not-a-digest'"), "23514");
  await reject(insert("missing-predecessor", "b2-settlement", 2), "23514");
  await reject(`UPDATE "SaleSettlementRevision" SET "approvedAt"=NOW(),version=3 WHERE id='b2-revision'`, "55000");
  await db.query("COMMIT");
  await db.query("BEGIN");
  const amendmentEvidence = JSON.stringify({ version: 1, saleId: "b2-sale", advance: "20.00", payments: [] });
  const amendmentDigest = createHash("sha256").update(amendmentEvidence).digest("hex");
  const amendment = (id, number, predecessor = "b2-revision") => insert(id, "b2-settlement", number)
    .replace('{"version":1,"payments":[]}', amendmentEvidence)
    .replace("repeat('a',64)", `'${amendmentDigest}'`)
    .replace('"proposedById","updatedAt")', '"proposedById","updatedAt","predecessorId","amendmentReason","amendmentRequestedById","amendmentRequestedAt")')
    .replace(/NOW\(\)\)$/, `NOW(),'${predecessor}','Synthetic amendment','b2-user',NOW())`);
  const lineageGuard = { code: "23514", message: "Invalid settlement revision initial state or predecessor", routine: "exec_stmt_raise" };
  await reject(amendment("out-of-order", 3), lineageGuard);
  await reject(amendment("self", 2, "self"), lineageGuard);
  await db.query(amendment("amendment-two", 2));
  await db.query("SAVEPOINT distinct_draft");
  await assert.rejects(db.query(amendment("amendment-three", 3)), {
    code: "23505", constraint: "SettlementRevision_one_draft_key",
  });
  await db.query("ROLLBACK");
  checks++;

  const contender = new Client({ connectionString: target.href, connectionTimeoutMillis: 5000, query_timeout: 10000 });
  await contender.connect();
  try {
    await db.query("BEGIN");
    await contender.query("BEGIN");
    await db.query(insert("b2-winner", "b2-other"));
    const competing = assert.rejects(contender.query(insert("b2-loser", "b2-other")), { code: "23505" });
    await db.query("COMMIT");
    await competing;
    await contender.query("ROLLBACK");
    const { rows } = await db.query(`SELECT id,status FROM "SaleSettlementRevision" WHERE "settlementId"='b2-other'`);
    assert.deepEqual(rows, [{ id: "b2-winner", status: "DRAFT" }]);
    const projectionSnapshot = async () => (await contender.query(`SELECT to_jsonb(r)::text AS revision, to_jsonb(s)::text AS parent
      FROM "SaleSettlementRevision" r JOIN "SaleCancellationSettlement" s ON s.id=r."settlementId"
      WHERE r.id='b2-winner'`)).rows;
    const before = await projectionSnapshot();
    await db.query("BEGIN");
    assert.equal((await db.query(`UPDATE "SaleSettlementRevision" SET status='APPROVED',version=2,
      "approvedRetainedAmount"=0,"approvedById"='b2-user',"approvedAt"=NOW() WHERE id='b2-winner'`)).rowCount, 1);
    assert.equal((await db.query(`SELECT status FROM "SaleSettlementRevision" WHERE id='b2-winner'`)).rows[0].status, "APPROVED");
    await assert.rejects(db.query("COMMIT"), {
      code: "23514", message: "Approved revision must become current in the same transaction",
    });
    assert.deepEqual(await projectionSnapshot(), before);
    checks++;
    console.log("PASS deferred COMMIT rejected (23514, SettlementRevision_approval_projection); independent snapshots unchanged");
    await db.query("BEGIN");
    await contender.query("BEGIN");
    const approval = (at) => `UPDATE "SaleSettlementRevision" SET status='APPROVED',version=2,
      "approvedRetainedAmount"=0,"approvedById"='b2-user',"approvedAt"='${at}' WHERE id='b2-winner'`;
    await db.query(approval("2026-11-25 10:00:00"));
    const losingApproval = assert.rejects(contender.query(approval("2026-11-25 11:00:00")), { code: "55000" });
    await db.query(`UPDATE "SaleCancellationSettlement" SET "currentApprovedRevisionId"='b2-winner',
      "retentionApprovedByUserId"='b2-user',"retentionApprovedAt"='2026-11-25 10:00:00' WHERE id='b2-other'`);
    await db.query("COMMIT");
    await losingApproval;
    await contender.query("ROLLBACK");
    assert.equal((await db.query(`SELECT count(*)::int AS n FROM "SaleCancellationSettlement" s JOIN "SaleSettlementRevision" r
      ON r.id=s."currentApprovedRevisionId" AND r."approvedAt"=s."retentionApprovedAt"
      WHERE s.id='b2-other' AND r."approvedAt"='2026-11-25 10:00:00' AND r.status='APPROVED'`)).rows[0].n, 1);
  } finally {
    await contender.end();
  }
  await db.query("BEGIN");
  await reject(amendment("cross-parent", 2, "b2-winner"), lineageGuard);
  await db.query(amendment("discardable", 2));
  await db.query(`UPDATE "SaleSettlementRevision" SET status='DISCARDED',version=2,
    "discardReason"='Synthetic discard',"discardedById"='b2-user',"discardedAt"=NOW() WHERE id='discardable'`);
  await reject(`UPDATE "SaleCancellationSettlement" SET "currentApprovedRevisionId"='discardable' WHERE id='b2-settlement'`,
    { code: "23514", message: "Settlement projection conflicts with approved revision" });
  const originalCommand = (await db.query(`SELECT * FROM "SaleSettlementCommand" WHERE "idempotencyKey"='b2-command'`)).rows;
  await reject(`INSERT INTO "SaleSettlementCommand" (id,operation,"actorId","revisionId","expectedVersion","resultVersion","idempotencyKey","payloadDigest")
    VALUES ('cross-operation','INITIALIZE','b2-user','b2-winner',NULL,1,'b2-command',repeat('b',64))`,
    { code: "23505", constraint: "SaleSettlementCommand_idempotencyKey_key" });
  assert.deepEqual((await db.query(`SELECT * FROM "SaleSettlementCommand" WHERE "idempotencyKey"='b2-command'`)).rows, originalCommand);
  await db.query("ROLLBACK");
  console.log(`PASS settlement revision constraints (${checks} rejected cases, atomic projection, one concurrent draft and approval winner)`);
} finally {
  await db.query("ROLLBACK").finally(() => db.end());
}
