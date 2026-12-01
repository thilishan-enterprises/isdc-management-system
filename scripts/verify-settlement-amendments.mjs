import assert from "node:assert/strict";
import { historicalRefundScope } from "./settlement-read-historical-fixture.mjs";

export async function verifySettlementAmendments({
  db, read, callRevision, callRefund, unique, adminJar, staffJar, adminId, signInAnotherAdmin,
  invariant, prepareApproved, fixture,
}) {
  let responses = 0;
  const run = async (invoke, operation, input, jar = adminJar) => {
    const { response, value } = await invoke(operation, input, jar === false ? undefined : jar);
    assert.equal(response.status, 200);
    assert.equal(typeof value?.success, "boolean");
    responses++;
    return value;
  };
  const amend = (operation, input, jar) => run(callRevision, `${operation}SaleSettlementAmendment`, input, jar);
  const refund = (operation, input, jar) => run(callRefund, operation, input, jar);
  const secondAdmin = await signInAnotherAdmin();
  const next = (prefix) => ({ idempotencyKey: unique(prefix) });
  const openInput = ({ approvedRevisionId, expectedRevisionVersion, ...scope }) => ({
    ...scope, currentApprovedRevisionId: approvedRevisionId, expectedApprovedRevisionVersion: expectedRevisionVersion,
    amendmentReason: "Synthetic amendment", ...next("c5-open"),
  });
  const targetInput = ({ saleId, cancellationId, settlementId, currentApprovedRevisionId, expectedApprovedRevisionVersion },
    revisionId, expectedVersion) => ({
    saleId, cancellationId, settlementId, currentApprovedRevisionId, expectedApprovedRevisionVersion,
    revisionId, expectedVersion, ...next("c5-target"),
  });
  const terms = (review, amount = "0.00") => ({ ...review, proposedRetainedAmount: amount,
    ...(amount === "0.00" ? {} : { retentionReason: "Synthetic settlement", supportingReference: "Synthetic agreement" }),
  });
  const plan = (scope, extra = {}) => ({ ...scope, amount: "4.00", method: "CASH", purpose: "Synthetic planned refund",
    recipient: { mode: "ORIGINAL_CUSTOMER" }, ...next("c5-plan"), ...extra });
  const auth = (scope, extra = {}) => ({ ...scope, amount: "4.00", method: "CASH", recipient: "Synthetic alternative",
    authorizationReason: "Synthetic authorization", planIntentId: unique("c5-intent"), ...next("c5-auth"), ...extra });
  const state = async ({ settlementId }) => (await db.query(`SELECT to_jsonb(p) AS parent,
    (SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY r."revisionNumber"),'[]') FROM "SaleSettlementRevision" r WHERE r."settlementId"=p.id) AS revisions,
    (SELECT COALESCE(jsonb_agg(to_jsonb(f) ORDER BY f.id),'[]') FROM "SaleRefund" f WHERE f."settlementId"=p.id) AS refunds,
    (SELECT COALESCE(jsonb_agg(to_jsonb(c) ORDER BY c.id),'[]') FROM "SaleSettlementCommand" c
      JOIN "SaleSettlementRevision" r ON r.id=c."revisionId" WHERE r."settlementId"=p.id) AS commands,
    (SELECT COALESCE(jsonb_agg(to_jsonb(a) ORDER BY a.id),'[]') FROM "AuditLog" a WHERE a."afterData"->>'settlementId'=p.id) AS audits,
    (SELECT COALESCE(jsonb_agg(to_jsonb(a) ORDER BY a.id),'[]') FROM "SaleRefundRecipientAuthorization" a WHERE a."settlementId"=p.id) AS authorizations
    FROM "SaleCancellationSettlement" p WHERE p.id=$1`, [settlementId])).rows[0];
  const withoutEpoch = parent => {
    const projection = { ...parent };
    delete projection.reservationEpoch;
    return projection;
  };
  const scope = await prepareApproved({ advance: "20.00", posted: "10.00", voided: "5.00" });
  const stale = await prepareApproved({ advance: "20.00", posted: "10.00" });
  const other = await prepareApproved({ advance: "30.00" });
  const neutral = await fixture({ advance: "10.00" });
  await db.query(`INSERT INTO "SaleReturn" (id,"cancellationId","requestedByUserId","updatedAt") VALUES ($1,$2,$3,NOW())`,
    [unique("c5-incomplete-return"), scope.cancellationId, adminId]);
  const originalPlanInput = plan(scope);
  const originalPlan = await refund("createSaleRefundPlan", originalPlanInput);
  assert.ok(originalPlan.success);
  const authRequest = auth(scope);
  const authorization = await refund("authorizeSaleRefundRecipient", authRequest);
  assert.ok(authorization.success);
  const replacement = {
    ...scope, refundId: originalPlan.refundId, expectedRefundVersion: 1, replacementReason: "Synthetic replacement",
    replacementAmount: "4.00", replacementMethod: "CASH", replacementPurpose: "Synthetic purpose",
    recipient: { mode: "AUTHORIZED_ALTERNATIVE", recipientAuthorizationId: authorization.authorizationId, planIntentId: authRequest.planIntentId },
    ...next("c5-replace"),
  };
  const replaced = await refund("replaceSaleRefundPlan", replacement);
  assert.ok(replaced.success);
  const unrelated = await refund("createSaleRefundPlan", plan(scope, { amount: "2.00" }));
  const withdrawnPlan = await refund("createSaleRefundPlan", plan(scope, { amount: "1.00" }));
  assert.ok(unrelated.success && withdrawnPlan.success);
  const withdrawal = { ...scope, refundId: withdrawnPlan.refundId, expectedRefundVersion: 1,
    withdrawalReason: "Synthetic withdrawal", ...next("c5-withdraw") };
  const withdrawn = await refund("withdrawSaleRefundPlan", withdrawal);
  assert.ok(withdrawn.success);
  const unusedIntent = auth(scope);
  const unusedAuthorization = await refund("authorizeSaleRefundRecipient", unusedIntent);
  assert.ok(unusedAuthorization.success);
  const baseline = await invariant();
  const before = await state(scope);
  const preAmendment = await read(scope);
  const preStaff = await read(scope, staffJar);
  const administratorAuthorization = preAmendment.recipientAuthorizations.find(record => record.id === unusedAuthorization.authorizationId);
  assert.equal(administratorAuthorization.planIntentId, unusedIntent.planIntentId);
  assert.equal(administratorAuthorization.useForReplacement.allowed, true);
  assert.equal(preStaff.recipientAuthorizations.find(record => record.id === unusedAuthorization.authorizationId).useForNewPlan.allowed, true);
  assert.equal(preStaff.recipientAuthorizations.find(record => record.id === unusedAuthorization.authorizationId).useForReplacement.allowed, false);
  const opening = openInput(scope);
  for (const jar of [false, staffJar]) assert.equal((await amend("open", opening, jar)).code, "FORBIDDEN");
  assert.equal((await amend("open", { ...opening, adminPassword: "synthetic" })).code, "VALIDATION");
  assert.equal((await amend("open", { ...opening, saleId: other.saleId })).code, "NOT_FOUND");
  assert.equal((await amend("open", { ...opening, expectedApprovedRevisionVersion: 2 })).code, "APPROVED_VERSION_CONFLICT");
  assert.equal((await amend("open", { ...opening, amendmentReason: " " })).code, "VALIDATION");
  assert.equal((await amend("open", { ...opening, saleId: neutral.saleId, cancellationId: neutral.cancellationId,
    settlementId: neutral.settlementId })).code, "NO_CURRENT_APPROVAL");
  const historical = openInput({ ...historicalRefundScope("approved-ambiguous"),
    approvedRevisionId: "c3-legacy-approved-revision", expectedRevisionVersion: 2 });
  assert.equal((await amend("open", historical)).code, "REFUND_EXECUTION");
  for (const kind of ["approved-failed", "approved-reversed", "approved-legacy"]) {
    const history = openInput({ ...historicalRefundScope(kind),
      approvedRevisionId: `c5-legacy-${kind}`, expectedRevisionVersion: 2 });
    assert.equal((await amend("open", history)).code, kind === "approved-legacy" ? "HISTORICAL_EVIDENCE" : "REFUND_EXECUTION");
  }
  const opens = await Promise.all([amend("open", opening), amend("open", opening)]);
  assert.ok(opens.every(result => result.success), JSON.stringify(opens));
  assert.deepEqual(opens.map(result => result.replayed).sort(), [false, true]);
  const opened = opens.find(result => !result.replayed);
  assert.equal(opened.version, 1);
  assert.equal(opened.predecessorRevisionId, scope.approvedRevisionId);
  const during = await state(scope);
  assert.equal(during.commands.find(row => row.idempotencyKey === opening.idempotencyKey).expectedVersion, 3);
  assert.equal(during.commands.find(row => row.idempotencyKey === opening.idempotencyKey).predecessorRevisionId, scope.approvedRevisionId);
  assert.deepEqual(withoutEpoch(during.parent), withoutEpoch(before.parent));
  assert.deepEqual(during.refunds, before.refunds);
  assert.deepEqual(during.revisions[0], before.revisions[0]);
  assert.equal(during.revisions[1].grossSnapshot, 30);
  assert.deepEqual(during.revisions[1].financialEvidence.payments.map(row => row.amount), ["10.00"]);
  const openDetails = await read(scope);
  assert.equal(openDetails.refunds.reserved, "6.00");
  assert.equal(openDetails.identity.approvalState, "APPROVED");
  assert.equal(openDetails.currentApproval.id, scope.approvedRevisionId);
  assert.equal(openDetails.openDraft.id, opened.revisionId);
  assert.equal(openDetails.openDraft.predecessorVersion, 3);
  assert.equal(openDetails.openDraft.proposal, null);
  assert.deepEqual(openDetails.reconciliationByRevision, { currentApproval: "MATCH", openDraft: "MATCH" });
  for (const operation of ["authorizeRecipient", "createRefundPlan"]) {
    assert.ok(openDetails.capabilities.operations[operation].reasons.includes("OPEN_AMENDMENT"));
  }
  assert.ok(openDetails.refundPlans.filter(record => record.reserved).every(record => record.canWithdraw.reasons.includes("OPEN_AMENDMENT")));
  assert.equal(openDetails.capabilities.operations.proposeAmendment.allowed, true);
  assert.ok(openDetails.capabilities.operations.approveAmendment.reasons.includes("MISSING_EXPLICIT_PROPOSAL"));
  assert.equal(openDetails.recipientAuthorizations.find(record => record.id === unusedAuthorization.authorizationId).planIntentId, null);
  assert.equal((await amend("open", { ...opening, ...next("c5-competing-open") })).code, "OPEN_AMENDMENT");
  for (const [op, payload] of [
    ["authorizeSaleRefundRecipient", auth(scope)], ["createSaleRefundPlan", plan(scope)],
    ["withdrawSaleRefundPlan", { ...withdrawal, refundId: unrelated.refundId, ...next("c5-freeze") }],
    ["replaceSaleRefundPlan", { ...replacement, refundId: unrelated.refundId, ...next("c5-freeze") }],
  ]) assert.equal((await refund(op, payload)).code, "OPEN_AMENDMENT");
  assert.deepEqual(await refund("createSaleRefundPlan", originalPlanInput), { ...originalPlan, replayed: true });
  assert.deepEqual(await state(scope), during);

  const draft = targetInput(opening, opened.revisionId, 1);
  for (const [op, payload] of [["propose", terms(draft)], ["approve", draft], ["discard", { ...draft, discardReason: "Synthetic" }]]) {
    for (const jar of [false, staffJar]) assert.equal((await amend(op, payload, jar)).code, "FORBIDDEN");
  }
  await db.query('UPDATE "User" SET "isActive"=false WHERE id=$1', [adminId]);
  try {
    for (const [op, payload] of [["open", opening], ["propose", terms(draft)], ["approve", draft], ["discard", { ...draft, discardReason: "Synthetic" }]]) {
      assert.equal((await amend(op, payload)).code, "FORBIDDEN");
    }
  } finally {
    await db.query('UPDATE "User" SET "isActive"=true WHERE id=$1', [adminId]);
  }
  assert.equal((await amend("approve", draft)).code, "PROPOSAL_REQUIRED");
  assert.equal((await amend("approve", { ...draft, proposedRetainedAmount: "0.00" })).code, "VALIDATION");
  assert.equal((await amend("discard", { ...draft, discardReason: " " })).code, "VALIDATION");
  const discardInput = { ...draft, discardReason: "Synthetic close" };
  const discards = await Promise.all([amend("discard", discardInput), amend("discard", discardInput)]);
  assert.ok(discards.every(result => result.success), JSON.stringify(discards));
  assert.deepEqual(discards.map(result => result.replayed).sort(), [false, true]);
  const discarded = discards.find(result => !result.replayed);
  const afterDiscard = await state(scope);
  assert.equal(afterDiscard.revisions[1].status, "DISCARDED");
  assert.equal(afterDiscard.revisions[1].discardedById, adminId);
  assert.equal(afterDiscard.revisions[1].version, 2);
  assert.deepEqual(afterDiscard.refunds, before.refunds);
  assert.deepEqual(withoutEpoch(afterDiscard.parent), withoutEpoch(before.parent));
  assert.equal((await amend("propose", terms({ ...draft, ...next("c5-discarded") }))).code, "INELIGIBLE");
  const resumed = await refund("createSaleRefundPlan", plan(scope, { amount: "1.00" }));
  assert.ok(resumed.success);

  const reopenInput = { ...opening, ...next("c5-reopen") };
  const reopened = await amend("open", reopenInput);
  assert.ok(reopened.success);
  const firstProposal = terms(targetInput(reopenInput, reopened.revisionId, 1));
  for (const invalid of [{ proposedRetainedAmount: "0.001" }, { proposedRetainedAmount: "5" },
    { proposedRetainedAmount: "5", retentionReason: "Synthetic" }]) {
    assert.equal((await amend("propose", { ...firstProposal, ...invalid })).code, "VALIDATION");
  }
  assert.equal((await amend("propose", { ...firstProposal, ...terms(firstProposal, "30.01") })).code, "RETENTION_EXCEEDS_GROSS");
  const proposals = await Promise.all([amend("propose", firstProposal), amend("propose", firstProposal)]);
  assert.ok(proposals.every(result => result.success), JSON.stringify(proposals));
  assert.deepEqual(proposals.map(result => result.replayed).sort(), [false, true]);
  const proposed = proposals.find(result => !result.replayed);
  assert.equal(proposed.version, 2);
  assert.equal((await amend("propose", { ...firstProposal, expectedVersion: 2, ...next("c5-noop") })).code, "UNCHANGED_PROPOSAL");
  const secondProposal = terms(targetInput(reopenInput, reopened.revisionId, 2), "26.50");
  const updated = await amend("propose", secondProposal);
  assert.equal(updated.version, 3);
  assert.equal((await amend("approve", targetInput(reopenInput, reopened.revisionId, 2))).code, "VERSION_CONFLICT");
  const approvalInput = targetInput(reopenInput, reopened.revisionId, 3);
  const beforeApproval = await state(scope);
  for (const [table, timing, condition] of [
    ["SaleRefund", "UPDATE", `OLD.id='${unrelated.refundId}' AND NEW.status='SUPERSEDED'`],
    ["SaleSettlementRevision", "UPDATE", "NEW.status='APPROVED'"],
    ["SaleCancellationSettlement", "UPDATE", 'OLD."currentApprovedRevisionId" IS DISTINCT FROM NEW."currentApprovedRevisionId"'],
    ["SaleSettlementCommand", "INSERT", "NEW.operation='APPROVE_AMENDMENT'"],
    ["AuditLog", "INSERT", "NEW.action='SALE_SETTLEMENT_AMENDMENT_APPROVED'"],
  ]) {
    await db.query(`CREATE FUNCTION reject_c5_write() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'Synthetic C.5 write failure'; END $$;
      CREATE TRIGGER reject_c5_write BEFORE ${timing} ON "${table}" FOR EACH ROW
      WHEN (${condition}) EXECUTE FUNCTION reject_c5_write();`);
    try {
      assert.equal((await amend("approve", approvalInput)).code, "UNAVAILABLE");
      assert.deepEqual(await state(scope), beforeApproval);
    } finally {
      await db.query(`DROP TRIGGER reject_c5_write ON "${table}"; DROP FUNCTION reject_c5_write()`);
    }
  }
  const approvals = await Promise.all([amend("approve", approvalInput), amend("approve", approvalInput)]);
  assert.ok(approvals.every(result => result.success), JSON.stringify(approvals));
  assert.deepEqual(approvals.map(result => result.replayed).sort(), [false, true]);
  const approved = approvals.find(result => !result.replayed);
  assert.equal(approved.version, 4);
  const afterApproval = await state(scope);
  assert.equal(afterApproval.commands.find(row => row.idempotencyKey === approvalInput.idempotencyKey).resultVersion, 4);
  assert.equal(afterApproval.audits.find(row => row.action === "SALE_SETTLEMENT_AMENDMENT_APPROVED").afterData.releasedReservations, "7.00");
  assert.equal(afterApproval.parent.currentApprovedRevisionId, reopened.revisionId);
  assert.equal(afterApproval.parent.approvedRetainedAmount, 26.5);
  assert.equal(afterApproval.parent.retentionApprovedByUserId, adminId);
  assert.deepEqual(afterApproval.revisions.slice(0, 2), beforeApproval.revisions.slice(0, 2));
  assert.equal(afterApproval.refunds.length, beforeApproval.refunds.length);
  for (const row of beforeApproval.refunds) {
    const after = afterApproval.refunds.find(refundRow => refundRow.id === row.id);
    if (row.status !== "PLANNED") assert.deepEqual(after, row);
    else {
      assert.equal(after.status, "SUPERSEDED");
      assert.equal(after.supersededByRevisionId, reopened.revisionId);
      assert.equal(after.version, row.version + 1);
      for (const field of ["amount", "method", "recipient", "purpose", "plannedAt", "replacesRefundId", "recipientAuthorizationId"]) {
        assert.equal(after[field], row[field]);
      }
    }
  }
  assert.deepEqual(afterApproval.authorizations, beforeApproval.authorizations);
  const afterApprovalDetails = await read(scope);
  assert.equal(afterApprovalDetails.openDraft, null);
  assert.equal(afterApprovalDetails.currentApproval.id, reopened.revisionId);
  const oldIntent = afterApprovalDetails.recipientAuthorizations.find(record => record.id === unusedAuthorization.authorizationId);
  assert.deepEqual([oldIntent.consumed, oldIntent.currentApproval, oldIntent.planIntentId], [false, false, null]);
  assert.ok(oldIntent.useForNewPlan.reasons.includes("OLD_APPROVAL"));
  const superseded = afterApprovalDetails.refundPlans.find(record => record.id === replaced.successorRefundId);
  assert.equal(superseded.supersededByRevisionId, reopened.revisionId);
  assert.equal(superseded.replacesRefundId, originalPlan.refundId);
  assert.equal(superseded.successorRefundId, null);
  const consumed = afterApprovalDetails.recipientAuthorizations.find(record => record.id === authorization.authorizationId);
  assert.equal(consumed.consumingRefundId, superseded.id);
  assert.equal((await read(scope)).refunds.reserved, "0.00");
  assert.equal((await read(scope)).refunds.remaining, "3.50");
  assert.deepEqual(await invariant(), baseline);
  assert.equal((await refund("createSaleRefundPlan", plan(scope))).code, "VERSION_CONFLICT");
  const current = { ...scope, approvedRevisionId: reopened.revisionId, expectedRevisionVersion: approved.version };
  assert.equal((await refund("createSaleRefundPlan", plan(current, { amount: "2.00", recipient: {
    mode: "AUTHORIZED_ALTERNATIVE", recipientAuthorizationId: unusedAuthorization.authorizationId, planIntentId: unusedIntent.planIntentId,
  } }))).code, "INVALID_AUTHORIZATION");
  assert.ok((await refund("createSaleRefundPlan", plan(current, { amount: "2.00" }))).success);
  const generation = openInput(current);
  const later = await amend("open", generation);
  assert.ok(later.success);
  assert.equal((await amend("propose", terms(targetInput(generation, later.revisionId, 1), "30.00"))).version, 2);
  assert.equal((await amend("approve", targetInput(generation, later.revisionId, 2))).version, 3);
  const final = await state(scope);
  assert.deepEqual(final.revisions.map(row => [row.revisionNumber, row.predecessorId]),
    [[1, null], [2, scope.approvedRevisionId], [3, scope.approvedRevisionId], [4, reopened.revisionId]]);
  assert.equal((await read(scope)).refunds.remaining, "0.00");
  for (const [op, payload, original] of [["open", opening, opened], ["discard", discardInput, discarded],
    ["propose", firstProposal, proposed], ["approve", approvalInput, approved]]) {
    assert.deepEqual(await amend(op, payload), { ...original, replayed: true });
    assert.equal((await amend(op, payload, secondAdmin)).code, "IDEMPOTENCY_CONFLICT");
  }
  for (const [op, payload, original] of [["createSaleRefundPlan", originalPlanInput, originalPlan],
    ["authorizeSaleRefundRecipient", authRequest, authorization], ["replaceSaleRefundPlan", replacement, replaced],
    ["withdrawSaleRefundPlan", withdrawal, withdrawn]]) {
    assert.deepEqual(await refund(op, payload), { ...original, replayed: true });
  }
  assert.deepEqual(await state(scope), final);
  for (const [op, payload] of [
    ["open", { ...opening, amendmentReason: "Changed" }],
    ["propose", { ...firstProposal, ...terms(firstProposal, "1.00") }],
    ["propose", { ...secondProposal, supportingReference: "Changed" }],
    ["propose", { ...firstProposal, expectedApprovedRevisionVersion: 2 }],
    ["approve", { ...approvalInput, expectedVersion: 2 }],
    ["discard", { ...discardInput, discardReason: "Changed" }],
    ["discard", { ...discardInput, idempotencyKey: opening.idempotencyKey }],
    ["open", { ...openInput(other), idempotencyKey: opening.idempotencyKey }],
  ]) assert.equal((await amend(op, payload)).code, "IDEMPOTENCY_CONFLICT");
  assert.deepEqual(await state(scope), final);

  const staleInput = openInput(stale);
  const staleDraft = await amend("open", staleInput);
  assert.ok(staleDraft.success);
  const staleReview = targetInput(staleInput, staleDraft.revisionId, 1);
  assert.equal((await amend("propose", terms(staleReview))).version, 2);
  await db.query('UPDATE "Payment" SET id=$2 WHERE "saleId"=$1', [stale.saleId, unique("c5-same-total")]);
  const staleDetails = await read(stale);
  assert.equal(staleDetails.capabilities.operations.discardAmendment.allowed, true);
  assert.equal(staleDetails.capabilities.operations.approveAmendment.allowed, false);
  assert.equal(staleDetails.reconciliationByRevision.openDraft, "STALE");
  assert.equal((await amend("propose", terms(targetInput(staleInput, staleDraft.revisionId, 2), "1.00"))).code, "STALE_FINANCIAL_EVIDENCE");
  assert.equal((await amend("approve", targetInput(staleInput, staleDraft.revisionId, 2))).code, "STALE_FINANCIAL_EVIDENCE");
  assert.equal((await amend("discard", { ...targetInput(staleInput, staleDraft.revisionId, 2), discardReason: "Stale evidence" })).version, 3);
  await db.query('UPDATE "Payment" SET amount=15 WHERE "saleId"=$1 AND status=\'POSTED\'', [stale.saleId]);
  const freshInput = { ...staleInput, ...next("c5-fresh") };
  const fresh = await amend("open", freshInput);
  assert.ok(fresh.success);
  assert.notEqual((await state(stale)).revisions[2].financialDigest, (await state(stale)).revisions[0].financialDigest);
  assert.equal((await amend("propose", terms(targetInput(freshInput, fresh.revisionId, 1)))).version, 2);
  assert.equal((await amend("approve", targetInput(freshInput, fresh.revisionId, 2))).version, 3);
  assert.equal((await read(stale)).refunds.remaining, "35.00");
  const reconciled = await state(stale);
  assert.equal(reconciled.parent.grossReceived, 35);
  assert.equal(reconciled.revisions[0].grossSnapshot, 30);

  const raceOpening = openInput(other);
  const rejectWrite = async ({ table, event = "INSERT", condition, deferred = false, body = "RAISE EXCEPTION 'Synthetic write failure';" }, action) => {
    const previous = await state(other);
    await db.query(`CREATE FUNCTION reject_c5_fixture() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN ${body} END $$;
      CREATE ${deferred ? "CONSTRAINT " : ""}TRIGGER reject_c5_fixture ${deferred ? "AFTER" : "BEFORE"} ${event} ON "${table}"
      ${deferred ? "DEFERRABLE INITIALLY DEFERRED" : ""} FOR EACH ROW WHEN (${condition}) EXECUTE FUNCTION reject_c5_fixture();`);
    try {
      assert.equal((await action()).code, "UNAVAILABLE");
      assert.deepEqual(await state(other), previous);
    } finally {
      await db.query(`DROP TRIGGER reject_c5_fixture ON "${table}"; DROP FUNCTION reject_c5_fixture()`);
    }
  };
  await rejectWrite({ table: "SaleSettlementCommand", condition: "NEW.operation='OPEN_AMENDMENT'" }, () => amend("open", raceOpening));
  await rejectWrite({ table: "AuditLog", condition: "NEW.action='SALE_SETTLEMENT_AMENDMENT_OPENED'" }, () => amend("open", raceOpening));
  const openRace = await Promise.all([amend("open", raceOpening), amend("open", { ...raceOpening, ...next("c5-race-open") })]);
  assert.equal(openRace.filter(result => result.success).length, 1, JSON.stringify(openRace));
  assert.equal(openRace.find(result => !result.success).code, "OPEN_AMENDMENT");
  const raceDraft = openRace.find(result => result.success);
  const raceReview = targetInput(raceOpening, raceDraft.revisionId, 1);
  await rejectWrite({ table: "SaleSettlementCommand", condition: "NEW.operation='PROPOSE'" }, () => amend("propose", terms(raceReview)));
  await rejectWrite({ table: "AuditLog", condition: "NEW.action='SALE_SETTLEMENT_AMENDMENT_PROPOSED'" }, () => amend("propose", terms(raceReview)));
  const proposalRace = await Promise.all([amend("propose", terms(raceReview)), amend("propose", terms({ ...raceReview, ...next("c5-race-propose") }, "1.00"))]);
  assert.equal(proposalRace.filter(result => result.success).length, 1, JSON.stringify(proposalRace));
  assert.equal(proposalRace.find(result => !result.success).code, "VERSION_CONFLICT");
  const discardRaceInput = { ...targetInput(raceOpening, raceDraft.revisionId, 2), discardReason: "Synthetic race discard" };
  await rejectWrite({ table: "SaleSettlementCommand", condition: "NEW.operation='DISCARD_AMENDMENT'" },
    () => amend("discard", discardRaceInput));
  await rejectWrite({ table: "AuditLog", condition: "NEW.action='SALE_SETTLEMENT_AMENDMENT_DISCARDED'" },
    () => amend("discard", discardRaceInput));
  const approvalRaceInput = targetInput(raceOpening, raceDraft.revisionId, 2);
  await rejectWrite({ table: "SaleSettlementCommand", condition: "NEW.operation='APPROVE_AMENDMENT'", deferred: true },
    () => amend("approve", approvalRaceInput));
  await db.query("CREATE SEQUENCE c5_test_retry");
  try {
    await rejectWrite({ table: "AuditLog", condition: "NEW.action='SALE_SETTLEMENT_AMENDMENT_APPROVED'",
      body: "PERFORM nextval('c5_test_retry'); RAISE EXCEPTION 'Synthetic serialization' USING ERRCODE='40001';" },
    () => amend("approve", approvalRaceInput));
    assert.equal((await db.query("SELECT last_value::int AS attempts FROM c5_test_retry")).rows[0].attempts, 3);
  } finally {
    await db.query("DROP SEQUENCE c5_test_retry");
  }
  const closeRace = await Promise.all([amend("approve", approvalRaceInput), amend("discard", discardRaceInput)]);
  assert.equal(closeRace.filter(result => result.success).length, 1, JSON.stringify(closeRace));
  assert.ok(["APPROVED_VERSION_CONFLICT", "INELIGIBLE"].includes(closeRace.find(result => !result.success).code));
  assert.equal((await state(other)).revisions.filter(row => row.status === "DRAFT").length, 0);

  for (const operation of ["createSaleRefundPlan", "authorizeSaleRefundRecipient", "withdrawSaleRefundPlan", "replaceSaleRefundPlan"]) {
    const contested = await prepareApproved({ advance: "10.00" });
    const openingRequest = openInput(contested);
    let refundInput = operation === "authorizeSaleRefundRecipient" ? auth(contested) : plan(contested);
    if (operation === "withdrawSaleRefundPlan" || operation === "replaceSaleRefundPlan") {
      const original = await refund("createSaleRefundPlan", plan(contested));
      assert.ok(original.success);
      refundInput = { ...contested, refundId: original.refundId, expectedRefundVersion: 1,
        ...next("c5-race-refund"), ...(operation === "withdrawSaleRefundPlan" ? { withdrawalReason: "Synthetic race" } : {
          replacementReason: "Synthetic race", replacementPurpose: "Synthetic purpose", replacementAmount: "5.00",
          replacementMethod: "CASH", recipient: { mode: "ORIGINAL_CUSTOMER" },
        }) };
    }
    const [openedRace, ordinary] = await Promise.all([amend("open", openingRequest), refund(operation, refundInput)]);
    assert.ok(openedRace.success, JSON.stringify(openedRace));
    assert.ok(ordinary.success || ordinary.code === "OPEN_AMENDMENT", JSON.stringify(ordinary));
    const reserves = ordinary.success ? ({
      createSaleRefundPlan: "4.00", authorizeSaleRefundRecipient: "0.00",
      withdrawSaleRefundPlan: "0.00", replaceSaleRefundPlan: "5.00",
    })[operation] : operation === "withdrawSaleRefundPlan" || operation === "replaceSaleRefundPlan" ? "4.00" : "0.00";
    assert.equal((await read(contested)).refunds.reserved, reserves);
  }
  for (const close of ["approve", "discard"]) {
    const contested = await prepareApproved({ advance: "10.00" });
    const openingRequest = openInput(contested);
    const openedRace = await amend("open", openingRequest);
    assert.ok(openedRace.success);
    const review = targetInput(openingRequest, openedRace.revisionId, 1);
    const proposal = await amend("propose", terms(review));
    assert.ok(proposal.success);
    const closeRequest = targetInput(openingRequest, openedRace.revisionId, proposal.version);
    const [completed, ordinary] = await Promise.all([
      amend(close, close === "approve" ? closeRequest : { ...closeRequest, discardReason: "Synthetic race" }),
      refund("createSaleRefundPlan", plan(contested)),
    ]);
    assert.ok(completed.success, JSON.stringify(completed));
    assert.ok(close === "approve" ? ["OPEN_AMENDMENT", "VERSION_CONFLICT"].includes(ordinary.code)
      : ordinary.success || ordinary.code === "OPEN_AMENDMENT", JSON.stringify(ordinary));
    assert.equal((await read(contested)).refunds.reserved, ordinary.success ? "4.00" : "0.00");
  }
  const left = openInput(await prepareApproved({ advance: "10.00" }));
  const right = openInput(await prepareApproved({ advance: "10.00" }));
  const keys = await Promise.all([amend("open", left), amend("open", { ...right, idempotencyKey: left.idempotencyKey })]);
  assert.equal(keys.filter(result => result.success).length, 1, JSON.stringify(keys));
  assert.equal(keys.find(result => !result.success).code, "IDEMPOTENCY_CONFLICT");
  for (const competingApproval of [false, true]) {
    const contested = await prepareApproved({ advance: "10.00" });
    const openingRequest = openInput(contested);
    const openedRace = await amend("open", openingRequest);
    assert.ok(openedRace.success);
    const proposal = await amend("propose", terms(targetInput(openingRequest, openedRace.revisionId, 1)));
    assert.ok(proposal.success);
    const reviewed = targetInput(openingRequest, openedRace.revisionId, proposal.version);
    const outcomes = await Promise.all([
      amend("approve", reviewed),
      competingApproval ? amend("approve", { ...reviewed, ...next("c5-competing-approve") })
        : amend("propose", terms({ ...reviewed, ...next("c5-proposal-approve") }, "1.00")),
    ]);
    assert.equal(outcomes.filter(result => result.success).length, 1, JSON.stringify(outcomes));
    assert.ok(["APPROVED_VERSION_CONFLICT", "VERSION_CONFLICT", "INELIGIBLE"].includes(outcomes.find(result => !result.success).code));
    const afterRace = await state(contested);
    assert.equal(afterRace.revisions[1].version, 3);
    assert.equal(afterRace.parent.currentApprovedRevisionId, outcomes[0].success || competingApproval
      ? openedRace.revisionId : contested.approvedRevisionId);
  }
  console.log(`PASS authenticated C.5 amendment lifecycle, freeze, history, and rollback (${responses} action responses)`);
}
