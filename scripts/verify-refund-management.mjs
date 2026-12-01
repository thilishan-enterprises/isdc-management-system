import assert from "node:assert/strict";

export async function verifyRefundManagement({
  db, get, plan, auth, authInput, planInput, prepareApproved, unique, state, stable, summary, invariant,
  adminId, staffJar, secondAdmin, stale, staleRefundId, historical,
}) {
  let responses = 0;
  const invoke = async (action, input, jar) => {
    const result = await get(action, input, jar);
    responses++;
    return result;
  };
  const withdraw = (input, jar) => invoke("withdrawSaleRefundPlan", input, jar);
  const replace = (input, jar) => invoke("replaceSaleRefundPlan", input, jar);
  const target = (scope, refundId) => ({ ...scope, refundId, expectedRefundVersion: 1 });
  const withdrawal = (scope, refundId, extra = {}) => ({
    ...target(scope, refundId), withdrawalReason: "Synthetic withdrawal", idempotencyKey: unique("c4-withdraw"), ...extra,
  });
  const replacement = (scope, refundId, extra = {}) => ({
    ...target(scope, refundId), replacementReason: "Synthetic replacement", replacementPurpose: "Successor purpose",
    replacementAmount: "4.00", replacementMethod: "BANK_TRANSFER", recipient: { mode: "ORIGINAL_CUSTOMER" },
    idempotencyKey: unique("c4-replace"), ...extra,
  });
  const create = async (scope, extra) => {
    const result = await plan(planInput(scope, extra));
    assert.equal(result.success, true, JSON.stringify(result));
    return result.refundId;
  };
  const scope = await prepareApproved({ advance: "10.00" });
  const other = await prepareApproved({ advance: "10.00" });
  const rollback = await prepareApproved({ advance: "10.00" });
  const races = await prepareApproved({ advance: "40.00" });
  const amendment = await prepareApproved({ advance: "10.00" });
  const first = await create(scope);
  await db.query(`INSERT INTO "SaleReturn" (id,"cancellationId","requestedByUserId","updatedAt")
    VALUES ($1,$2,$3,NOW())`, [unique("c4-unfinished-return"), scope.cancellationId, adminId]);
  const otherRefund = await create(other);
  const rollbackRefund = await create(rollback);
  const amendmentRefund = await create(amendment);
  const draft = unique("c4-open-amendment");
  await db.query("BEGIN");
  try {
    await db.query(`INSERT INTO "SaleSettlementRevision" (id,"settlementId","revisionNumber","predecessorId",
      "advanceSnapshot","postedSnapshot","grossSnapshot","financialEvidence","financialDigest","capturedById","proposedById",
      "amendmentReason","amendmentRequestedById","amendmentRequestedAt","updatedAt")
      SELECT $2,"settlementId",2,id,"advanceSnapshot","postedSnapshot","grossSnapshot","financialEvidence","financialDigest",
      $3,$3,'Synthetic pending amendment',$3,NOW(),NOW() FROM "SaleSettlementRevision" WHERE id=$1`,
    [amendment.approvedRevisionId, draft, adminId]);
    await db.query(`INSERT INTO "SaleSettlementCommand" (id,operation,"actorId","revisionId","expectedVersion","resultVersion",
      "idempotencyKey","payloadDigest","settlementId","predecessorRevisionId")
      VALUES ($1::text,'OPEN_AMENDMENT',$2,$3,3,1,$1::text,repeat('a',64),$4,$5)`,
    [unique("c4-fixture-open"), adminId, draft, amendment.settlementId, amendment.approvedRevisionId]);
    await db.query("COMMIT");
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  }
  assert.equal((await withdraw(withdrawal(amendment, amendmentRefund))).code, "OPEN_AMENDMENT");
  assert.equal((await replace(replacement(amendment, amendmentRefund))).code, "OPEN_AMENDMENT");
  const baseline = await invariant();
  const before = await state(scope);
  const initialSummary = await summary(scope);
  const replaceFirst = replacement(scope, first, { replacementAmount: "10.00" });
  for (const [action, payload] of [[withdraw, withdrawal(scope, first)], [replace, replaceFirst]]) {
    assert.equal((await action(payload, false)).code, "FORBIDDEN");
    assert.equal((await action(payload, staffJar)).code, "FORBIDDEN");
    assert.equal((await action({ ...payload, adminPassword: "synthetic" }, staffJar)).code, "FORBIDDEN");
    assert.equal((await action({ ...payload, actorId: adminId })).code, "VALIDATION");
    assert.equal((await action({ ...payload, refundId: otherRefund })).code, "NOT_FOUND");
    assert.equal((await action({ ...payload, expectedRevisionVersion: 1 })).code, "VERSION_CONFLICT");
    assert.equal((await action({ ...payload, expectedRefundVersion: 2 })).code, "REFUND_VERSION_CONFLICT");
    assert.equal((await action({ ...payload, ...stale, refundId: staleRefundId })).code, "STALE_FINANCIAL_EVIDENCE");
  }
  const historicalRefunds = (await state(historical)).refunds.filter(refund => ["FAILED", "PAID"].includes(refund.status));
  assert.deepEqual(historicalRefunds.map(refund => refund.status).sort(), ["FAILED", "PAID"]);
  for (const refund of historicalRefunds) {
    assert.equal((await withdraw(withdrawal(historical, refund.id))).code, "HISTORICAL_EVIDENCE");
    assert.equal((await replace(replacement(historical, refund.id))).code, "HISTORICAL_EVIDENCE");
  }
  await db.query('UPDATE "User" SET "isActive"=false WHERE id=$1', [adminId]);
  try {
    assert.equal((await withdraw(withdrawal(scope, first))).code, "FORBIDDEN");
    assert.equal((await replace(replaceFirst)).code, "FORBIDDEN");
  } finally {
    await db.query('UPDATE "User" SET "isActive"=true WHERE id=$1', [adminId]);
  }
  assert.equal((await withdraw(withdrawal(scope, first, { withdrawalReason: " " }))).code, "VALIDATION");
  for (const invalid of [{ replacementReason: " " }, { replacementPurpose: " " }, { replacementAmount: "1.001" }, { replacementMethod: "CARD" }]) {
    assert.equal((await replace({ ...replaceFirst, ...invalid })).code, "VALIDATION");
  }
  assert.equal((await replace({ ...replaceFirst, replacementAmount: "10.01" })).code, "INSUFFICIENT_CAPACITY");
  assert.deepEqual(await state(scope), before);
  const pair = await Promise.all([replace(replaceFirst), replace(replaceFirst)]);
  assert.ok(pair.every(result => result.success), JSON.stringify(pair));
  assert.deepEqual(pair.map(result => result.replayed).sort(), [false, true]);
  const committed = pair.find(result => !result.replayed);
  assert.deepEqual(pair.find(result => result.replayed), { ...committed, replayed: true });
  assert.equal(committed.refundVersion, 2);
  assert.equal(committed.successorRefundVersion, 1);
  const after = await state(scope);
  assert.equal(after.parent.reservationEpoch, before.parent.reservationEpoch + 2);
  const original = after.refunds.find(refund => refund.id === first);
  const originalBefore = before.refunds.find(refund => refund.id === first);
  for (const field of ["amount", "method", "purpose", "recipient", "plannedAt", "requestedByUserId", "recipientAuthorizationId"]) {
    assert.equal(original[field], originalBefore[field]);
  }
  assert.equal(original.status, "SUPERSEDED");
  assert.equal(original.version, 2);
  assert.equal(original.terminalByUserId, adminId);
  assert.equal(original.terminalReason, replaceFirst.replacementReason);
  assert.ok(original.terminalAt);
  assert.equal(original.supersededByRevisionId, null);
  const successor = after.refunds.find(refund => refund.id === committed.successorRefundId);
  assert.equal(successor.replacesRefundId, first);
  assert.equal(successor.status, "PLANNED");
  assert.equal(successor.version, 1);
  assert.equal(successor.amount, 10);
  assert.equal(successor.method, "BANK_TRANSFER");
  assert.equal(successor.reference, null);
  const command = after.commands.find(row => row.idempotencyKey === replaceFirst.idempotencyKey);
  assert.equal(command.targetRefundId, first);
  assert.equal(command.resultRefundId, successor.id);
  assert.equal(command.expectedRefundVersion, 1);
  assert.equal(command.resultRefundVersion, 1);
  const replacedAudit = after.audits.find(row => row.action === "SALE_REFUND_PLAN_REPLACED");
  assert.equal(replacedAudit.afterData.commandId, command.id);
  assert.equal(replacedAudit.afterData.netReservationChange, "6.00");
  assert.equal(replacedAudit.afterData.successor.amount, "10.00");
  assert.deepEqual(stable(after), stable(before));
  const exactSummary = await summary(scope);
  assert.equal(exactSummary.reserved, "10.00");
  assert.equal(exactSummary.unreserved, "0.00");
  for (const field of ["remaining", "netRefunded"]) assert.equal(exactSummary[field], initialSummary[field]);
  for (const change of [{ replacementReason: "other" }, { replacementPurpose: "other" }, { replacementAmount: "9.99" },
    { replacementMethod: "CASH" }, { expectedRefundVersion: 2 }, { refundId: successor.id },
    { recipient: { mode: "AUTHORIZED_ALTERNATIVE", recipientAuthorizationId: "other", planIntentId: "other" } }]) {
    assert.equal((await replace({ ...replaceFirst, ...change })).code, "IDEMPOTENCY_CONFLICT");
  }
  assert.equal((await replace(replaceFirst, secondAdmin)).code, "IDEMPOTENCY_CONFLICT");
  assert.equal((await replace(replacement(other, otherRefund, { idempotencyKey: replaceFirst.idempotencyKey }))).code, "IDEMPOTENCY_CONFLICT");
  assert.equal((await withdraw(withdrawal(scope, first, { idempotencyKey: replaceFirst.idempotencyKey }))).code, "IDEMPOTENCY_CONFLICT");
  assert.equal((await withdraw(withdrawal(scope, first))).code, "REFUND_INELIGIBLE");
  assert.deepEqual(await state(scope), after);

  const lower = await replace(replacement(scope, successor.id, { replacementAmount: "3.00", replacementMethod: "CASH" }));
  assert.equal(lower.success, true, JSON.stringify(lower));
  const equal = await replace(replacement(scope, lower.successorRefundId, { replacementAmount: "3.00" }));
  assert.equal(equal.success, true, JSON.stringify(equal));
  const withdrawLatest = withdrawal(scope, equal.successorRefundId);
  const beforeWithdrawal = await state(scope);
  const withdrawals = await Promise.all([withdraw(withdrawLatest), withdraw(withdrawLatest)]);
  assert.ok(withdrawals.every(result => result.success), JSON.stringify(withdrawals));
  assert.deepEqual(withdrawals.map(result => result.replayed).sort(), [false, true]);
  const withdrawn = withdrawals.find(result => !result.replayed);
  const ended = await state(scope);
  assert.equal(ended.parent.reservationEpoch, beforeWithdrawal.parent.reservationEpoch + 1);
  assert.equal(ended.refunds.length, beforeWithdrawal.refunds.length);
  assert.equal(ended.commands.length, beforeWithdrawal.commands.length + 1);
  assert.equal(ended.audits.length, beforeWithdrawal.audits.length + 1);
  const withdrawnRecord = ended.refunds.find(refund => refund.id === withdrawn.refundId);
  assert.equal(withdrawnRecord.status, "WITHDRAWN");
  assert.equal(withdrawnRecord.version, 2);
  assert.equal(withdrawnRecord.replacesRefundId, lower.successorRefundId);
  assert.equal(withdrawnRecord.terminalByUserId, adminId);
  const withdrawalCommand = ended.commands.find(row => row.idempotencyKey === withdrawLatest.idempotencyKey);
  assert.equal(withdrawalCommand.resultRefundId, null);
  assert.equal(withdrawalCommand.resultRefundVersion, 2);
  assert.equal(ended.audits.find(row => row.action === "SALE_REFUND_PLAN_WITHDRAWN").afterData.releasedReservation, "3.00");
  assert.equal((await summary(scope)).reserved, "0.00");
  assert.deepEqual(await replace(replaceFirst), { ...committed, replayed: true });
  assert.deepEqual(await withdraw(withdrawLatest), { ...withdrawn, replayed: true });
  assert.equal((await withdraw(withdrawLatest, secondAdmin)).code, "IDEMPOTENCY_CONFLICT");
  assert.equal((await withdraw(withdrawal(other, otherRefund, { idempotencyKey: withdrawLatest.idempotencyKey }))).code, "IDEMPOTENCY_CONFLICT");
  assert.equal((await withdraw({ ...withdrawLatest, withdrawalReason: "different" })).code, "IDEMPOTENCY_CONFLICT");
  assert.equal((await withdraw(withdrawal(scope, withdrawn.refundId))).code, "REFUND_INELIGIBLE");
  assert.equal((await replace(replacement(scope, withdrawn.refundId))).code, "REFUND_INELIGIBLE");
  assert.deepEqual(await state(scope), ended);

  const authorization = authInput(rollback, { amount: "4.00", method: "BANK_TRANSFER" });
  const authorized = await auth(authorization);
  assert.equal(authorized.success, true);
  const selection = { mode: "AUTHORIZED_ALTERNATIVE", recipientAuthorizationId: authorized.authorizationId,
    planIntentId: authorization.planIntentId };
  const alternate = replacement(rollback, rollbackRefund, { recipient: selection });
  for (const change of [{ replacementAmount: "4.01" }, { replacementMethod: "CASH" },
    { recipient: { ...selection, planIntentId: "mismatched" } }]) {
    assert.equal((await replace({ ...alternate, ...change })).code, "INVALID_AUTHORIZATION");
  }
  assert.equal((await replace(replacement(other, otherRefund, { recipient: selection }))).code, "INVALID_AUTHORIZATION");
  const prior = await state(rollback);
  for (const [table, condition, action] of [
    ["SaleRefund", 'NEW."replacesRefundId" IS NOT NULL', () => replace(alternate)],
    ["SaleSettlementCommand", "NEW.operation='REPLACE_REFUND_PLAN'", () => replace(alternate)],
    ["AuditLog", "NEW.action='SALE_REFUND_PLAN_REPLACED'", () => replace(alternate)],
    ["SaleSettlementCommand", "NEW.operation='WITHDRAW_REFUND_PLAN'", () => withdraw(withdrawal(rollback, rollbackRefund))],
    ["AuditLog", "NEW.action='SALE_REFUND_PLAN_WITHDRAWN'", () => withdraw(withdrawal(rollback, rollbackRefund))],
  ]) {
    await db.query(`CREATE FUNCTION reject_c4_write() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'Synthetic C.4 write failure'; END $$;
      CREATE TRIGGER reject_c4_write BEFORE INSERT ON "${table}" FOR EACH ROW
      WHEN (${condition}) EXECUTE FUNCTION reject_c4_write();`);
    try {
      assert.equal((await action()).code, "UNAVAILABLE");
      assert.deepEqual(await state(rollback), prior);
    } finally {
      await db.query(`DROP TRIGGER reject_c4_write ON "${table}"; DROP FUNCTION reject_c4_write()`);
    }
  }
  await db.query(`CREATE FUNCTION reject_c4_capacity() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'Refund evidence is unsupported or exceeds the approved obligation'
      USING ERRCODE='23514', CONSTRAINT='Settlement_refund_capacity'; END $$;
    CREATE TRIGGER reject_c4_capacity BEFORE INSERT ON "SaleRefund" FOR EACH ROW
    WHEN (NEW."replacesRefundId" IS NOT NULL) EXECUTE FUNCTION reject_c4_capacity();`);
  try {
    assert.equal((await replace(alternate)).code, "INSUFFICIENT_CAPACITY");
    assert.deepEqual(await state(rollback), prior);
  } finally {
    await db.query('DROP TRIGGER reject_c4_capacity ON "SaleRefund"; DROP FUNCTION reject_c4_capacity()');
  }
  await db.query(`CREATE SEQUENCE c4_test_retry_count;
    CREATE FUNCTION retry_c4_write() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN PERFORM nextval('c4_test_retry_count'); RAISE EXCEPTION 'Synthetic C.4 serialization failure' USING ERRCODE='40001'; END $$;
    CREATE TRIGGER retry_c4_write BEFORE INSERT ON "AuditLog" FOR EACH ROW
    WHEN (NEW.action='SALE_REFUND_PLAN_REPLACED') EXECUTE FUNCTION retry_c4_write();`);
  try {
    assert.equal((await replace(alternate)).code, "UNAVAILABLE");
    assert.equal((await db.query("SELECT last_value::int AS n FROM c4_test_retry_count")).rows[0].n, 3);
    assert.deepEqual(await state(rollback), prior);
  } finally {
    await db.query('DROP TRIGGER retry_c4_write ON "AuditLog"; DROP FUNCTION retry_c4_write(); DROP SEQUENCE c4_test_retry_count');
  }
  const alternateResult = await replace(alternate);
  assert.equal(alternateResult.success, true, JSON.stringify(alternateResult));
  assert.equal((await replace(replacement(rollback, alternateResult.successorRefundId, { recipient: selection }))).code, "AUTHORIZATION_CONSUMED");
  assert.equal((await withdraw(withdrawal(rollback, alternateResult.successorRefundId))).success, true);
  assert.equal((await state(rollback)).refunds.find(refund => refund.id === alternateResult.successorRefundId).recipientAuthorizationId,
    authorized.authorizationId);
  assert.deepEqual(await invariant(), baseline);

  for (const operations of [[withdraw, withdraw], [replace, replace], [withdraw, replace]]) {
    const refundId = await create(races);
    const payloads = operations.map(action => action === withdraw ? withdrawal(races, refundId) : replacement(races, refundId));
    const results = await Promise.all(operations.map((action, index) => action(payloads[index])));
    assert.equal(results.filter(result => result.success).length, 1, JSON.stringify(results));
    assert.equal(results.find(result => !result.success).code, "REFUND_INELIGIBLE");
    const snapshot = await state(races);
    assert.equal(snapshot.commands.filter(row => row.targetRefundId === refundId).length, 1);
    assert.equal(snapshot.refunds.filter(row => row.replacesRefundId === refundId).length,
      results.find(result => result.success).successorRefundId ? 1 : 0);
  }
  for (const competingReplacement of [false, true]) {
    const contender = await prepareApproved({ advance: "10.00" });
    const originalId = await create(contender);
    const results = await Promise.all([
      competingReplacement ? replace(replacement(contender, originalId, { replacementAmount: "10.00" }))
        : withdraw(withdrawal(contender, originalId)),
      plan(planInput(contender, { amount: "7.00" })),
    ]);
    assert.equal(results[0].success, true, JSON.stringify(results));
    assert.equal(results[1].success || results[1].code === "INSUFFICIENT_CAPACITY", true, JSON.stringify(results));
    if (competingReplacement) assert.equal(results[1].code, "INSUFFICIENT_CAPACITY");
    assert.equal((await summary(contender)).reserved, competingReplacement ? "10.00" : results[1].success ? "7.00" : "0.00");
  }
  for (const competingReplacement of [false, true]) {
    const contender = await prepareApproved({ advance: "20.00" });
    const originalId = await create(contender);
    const otherId = await create(contender);
    const intent = authInput(contender, { amount: "4.00", method: "BANK_TRANSFER" });
    const evidence = await auth(intent);
    assert.equal(evidence.success, true);
    const recipient = { mode: "AUTHORIZED_ALTERNATIVE", recipientAuthorizationId: evidence.authorizationId, planIntentId: intent.planIntentId };
    const results = await Promise.all([
      replace(replacement(contender, originalId, { recipient })),
      competingReplacement ? replace(replacement(contender, otherId, { recipient }))
        : plan(planInput(contender, { amount: "4.00", method: "BANK_TRANSFER", recipient })),
    ]);
    assert.equal(results.filter(result => result.success).length, 1, JSON.stringify(results));
    assert.equal(results.find(result => !result.success).code, "AUTHORIZATION_CONSUMED");
    assert.equal((await state(contender)).refunds.filter(row => row.recipientAuthorizationId === evidence.authorizationId).length, 1);
  }
  const sharedKey = unique("c4-competing-key");
  const racingRefund = await create(races);
  const keyRace = await Promise.all([
    withdraw(withdrawal(other, otherRefund, { idempotencyKey: sharedKey })),
    withdraw(withdrawal(races, racingRefund, { idempotencyKey: sharedKey })),
  ]);
  assert.equal(keyRace.filter(result => result.success).length, 1, JSON.stringify(keyRace));
  assert.equal(keyRace.find(result => !result.success).code, "IDEMPOTENCY_CONFLICT");
  console.log(`PASS authenticated C.4 withdrawal and atomic replacement (${responses} action responses)`);
}
