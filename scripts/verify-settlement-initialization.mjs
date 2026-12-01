import assert from "node:assert/strict";

import { historicalApprovalScope, historicalRefundScope } from "./settlement-read-historical-fixture.mjs";
import { verifyRefundPlanning } from "./verify-refund-planning.mjs";
import { verifySettlementAmendments } from "./verify-settlement-amendments.mjs";

export async function verifySettlementInitialization({
  db, call, callRevision, callRefund, signInAnotherAdmin, adminJar, staffJar, password, adminId, customerId, collectorId, unique, nextBill,
}) {
  const batch = unique("settlement-collections");
  await db.query('INSERT INTO "CollectionBatch" (id,"collectionDate","enteredByUserId") VALUES ($1,NOW(),$2)', [batch, adminId]);

  async function fixture({ advance = "0", posted = "0", voided = "0", gross,
    saleStatus = "ACTIVE", cancellationStatus = "SETTLEMENT_PENDING" } = {}) {
    const saleId = unique("settlement-sale");
    const cancellationId = unique("settlement-cancellation");
    const settlementId = unique("settlement-parent");
    await db.query(`INSERT INTO "Sale" (id,"billNumber","customerId","totalAmount","advancePayment",status,"updatedAt")
      VALUES ($1,$2,$3,1000,$4,$5,NOW())`, [saleId, nextBill(), customerId, advance, saleStatus]);
    for (const [status, amount] of [["POSTED", posted], ["VOIDED", voided]]) {
      if (amount !== "0") await db.query(`INSERT INTO "Payment"
        (id,"saleId","collectionBatchId","collectedById",amount,status,"paymentDate","commissionAmount","updatedAt")
        VALUES ($1,$2,$3,$4,$5,$6,NOW(),0,NOW())`, [unique("settlement-payment"), saleId, batch, collectorId, amount, status]);
    }
    const { rows: [{ total }] } = await db.query("SELECT ($1::numeric + $2::numeric)::text AS total", [advance, posted]);
    await db.query(`INSERT INTO "SaleCancellation"
      (id,"saleId",status,reason,"requestedByUserId","approvedByUserId","approvedAt",
       "originalSaleStatus","originalSaleUpdatedAt","grossReceivedSnapshot","updatedAt")
      SELECT $1,id,$3::"SaleCancellationStatus",'Synthetic settlement fixture',$4::text,
        CASE WHEN $3 = 'REQUESTED' THEN NULL ELSE $4::text END,
        CASE WHEN $3 = 'REQUESTED' THEN NULL ELSE NOW() END,
        CASE WHEN status = 'PAID' THEN 'PAID'::"SaleStatus" ELSE 'ACTIVE'::"SaleStatus" END,
        "updatedAt",$5,NOW()
      FROM "Sale" WHERE id=$2`, [cancellationId, saleId, cancellationStatus, adminId, gross ?? total]);
    await db.query(`INSERT INTO "SaleCancellationSettlement" (id,"cancellationId","grossReceived","updatedAt")
      VALUES ($1,$2,$3,NOW())`, [settlementId, cancellationId, gross ?? total]);
    return { saleId, cancellationId, settlementId, expectedVersion: null, idempotencyKey: unique("initialize") };
  }

  async function initialize(input, jar = adminJar) {
    const result = await call(input, jar === false ? undefined : jar);
    assert.equal(result.response.status, 200, "Settlement action HTTP status");
    assert.ok(result.value && typeof result.value.success === "boolean", "Missing settlement action result");
    return result.value;
  }

  async function evidenceCounts(input) {
    const { rows: [counts] } = await db.query(`SELECT
      (SELECT count(*)::int FROM "SaleSettlementRevision" WHERE "settlementId"=$1) AS revisions,
      (SELECT count(*)::int FROM "SaleSettlementCommand" c JOIN "SaleSettlementRevision" r ON r.id=c."revisionId" WHERE r."settlementId"=$1) AS commands,
      (SELECT count(*)::int FROM "AuditLog" WHERE action='SALE_SETTLEMENT_REVISION_INITIALIZED' AND "afterData"->>'settlementId'=$1) AS audits`, [input.settlementId]);
    return counts;
  }

  const input = await fixture({ advance: "10.25", posted: "20.15", voided: "55.07" });
  const returnId = unique("incomplete-product-return");
  await db.query(`INSERT INTO "SaleReturn" (id,"cancellationId","requestedByUserId","updatedAt") VALUES ($1,$2,$3,NOW())`, [returnId, input.cancellationId, adminId]);
  const isolationTables = [
    "Sale", "SaleItem", "Payment", "PaymentAllocation", "Installment", "Product", "ProductBrand",
    "InventoryMovement", "SaleReturn", "SaleReturnPlanItem", "SaleReturnDisposition",
    "SaleReturnReceipt", "SaleReturnReceiptItem", "SaleReturnInspection", "SaleReturnInspectionItem",
    "SaleCancellation", "SaleCancellationSettlement", "SaleRefund", "SaleRefundReversal",
  ];
  async function existingState() {
    const digests = [];
    for (const table of isolationTables) {
      const { rows } = await db.query(`SELECT md5(COALESCE(jsonb_agg(to_jsonb(t) ORDER BY id)::text, '')) AS digest FROM "${table}" t`);
      digests.push(rows[0].digest);
    }
    return digests;
  }
  const before = await existingState();
  assert.equal((await initialize(input, false)).code, "FORBIDDEN");
  assert.equal((await initialize(input, staffJar)).code, "FORBIDDEN");
  assert.equal((await initialize({ ...input, adminPassword: password }, staffJar)).code, "FORBIDDEN");
  assert.equal((await initialize({ ...input, actorId: adminId })).code, "VALIDATION");
  assert.equal((await initialize({ ...input, expectedVersion: 1 })).code, "VALIDATION");
  await db.query('UPDATE "User" SET "isActive"=false WHERE id=$1', [adminId]);
  try {
    assert.equal((await initialize(input)).code, "FORBIDDEN");
  } finally {
    await db.query('UPDATE "User" SET "isActive"=true WHERE id=$1', [adminId]);
  }
  assert.equal((await initialize({ ...input, saleId: unique("other-sale") })).code, "NOT_FOUND");

  const pair = await Promise.all([initialize(input), initialize(input)]);
  assert.equal(pair.every(result => result.success && result.version === 1), true);
  assert.equal(pair[0].revisionId, pair[1].revisionId);
  assert.deepEqual(pair.map(result => result.replayed).sort(), [false, true]);
  const revisionId = pair[0].revisionId;
  assert.deepEqual(await initialize(input), { success: true, revisionId, version: 1, replayed: true });
  assert.equal((await initialize({ ...input, expectedVersion: 1 })).code, "IDEMPOTENCY_CONFLICT");
  assert.equal((await initialize(input, staffJar)).code, "FORBIDDEN");
  assert.equal((await initialize(input, false)).code, "FORBIDDEN");
  assert.deepEqual(await evidenceCounts(input), { revisions: 1, commands: 1, audits: 1 });
  assert.deepEqual(await existingState(), before);

  const { rows: [revision] } = await db.query('SELECT * FROM "SaleSettlementRevision" WHERE id=$1', [revisionId]);
  assert.equal(revision.advanceSnapshot, "10.25");
  assert.equal(revision.postedSnapshot, "20.15");
  assert.equal(revision.grossSnapshot, "30.40");
  assert.equal(revision.status, "DRAFT");
  assert.equal(revision.capturedById, adminId);
  assert.equal(revision.predecessorId, null);
  assert.equal(revision.approvedById, null);
  assert.equal(revision.approvedRetainedAmount, null);
  assert.equal(revision.proposedReason, null);
  assert.equal(revision.financialEvidence.payments.length, 1);
  const { rows: [audit] } = await db.query(`SELECT a."userId", a."afterData", c.id AS "commandId",
      c.operation, c."expectedVersion", c."resultVersion"
    FROM "AuditLog" a JOIN "SaleSettlementCommand" c ON c."revisionId"=a."entityId"
    WHERE a.action='SALE_SETTLEMENT_REVISION_INITIALIZED' AND a."entityId"=$1`, [revisionId]);
  assert.equal(audit.userId, adminId);
  assert.equal(audit.operation, "INITIALIZE");
  assert.equal(audit.expectedVersion, null);
  assert.equal(audit.resultVersion, 1);
  assert.deepEqual(audit.afterData, {
    saleId: input.saleId, cancellationId: input.cancellationId, settlementId: input.settlementId,
    revisionId, revisionNumber: 1, version: 1, commandId: audit.commandId,
    advanceSnapshot: "10.25", postedSnapshot: "20.15", grossSnapshot: "30.40",
    financialDigest: revision.financialDigest,
  });

  await import("./tsx-userinfo-fallback.mjs");
  const { register } = await import("tsx/cjs/api");
  const tsx = register({ namespace: "settlement-integration" });
  try {
    const { canonicalSettlementEvidence } = tsx.require("../src/lib/sale-settlement-evidence.ts", import.meta.url);
    const { reconcileSettlementEvidence } = tsx.require("../src/lib/sale-settlement-initialization.ts", import.meta.url);
    const loadCurrent = async () => {
      const { rows: [sale] } = await db.query('SELECT "advancePayment" FROM "Sale" WHERE id=$1', [input.saleId]);
      const { rows: payments } = await db.query('SELECT id,amount FROM "Payment" WHERE "saleId"=$1 AND status=\'POSTED\'', [input.saleId]);
      return canonicalSettlementEvidence(input.saleId, sale.advancePayment, payments);
    };
    assert.deepEqual(reconcileSettlementEvidence(revision, await loadCurrent()), { status: "MATCH" });
    // Controlled fixture update, independent of any payment-posting or voiding action.
    await db.query('UPDATE "Payment" SET id=$1 WHERE id=$2', [unique("replacement-payment"), revision.financialEvidence.payments[0].id]);
    const changed = await loadCurrent();
    assert.equal(changed.gross, revision.grossSnapshot);
    assert.deepEqual(reconcileSettlementEvidence(revision, changed), { status: "STALE" });
  } finally {
    tsx.unregister();
  }

  const competing = await fixture();
  assert.equal((await initialize({ ...competing, settlementId: input.settlementId })).code, "NOT_FOUND");
  assert.equal((await initialize({ ...competing, idempotencyKey: input.idempotencyKey })).code, "IDEMPOTENCY_CONFLICT");
  const competingPair = await Promise.all([initialize(competing), initialize({ ...competing, idempotencyKey: unique("competing") })]);
  assert.equal(competingPair.filter(result => result.success).length, 1);
  assert.equal(competingPair.find(result => !result.success)?.code, "EXISTING_REVISION");
  assert.deepEqual(await evidenceCounts(competing), { revisions: 1, commands: 1, audits: 1 });

  // A later valid draft version must not replace the committed command result.
  await db.query('UPDATE "SaleSettlementRevision" SET version=version+1 WHERE id=$1', [revisionId]);
  assert.deepEqual(await initialize(input), { success: true, revisionId, version: 1, replayed: true });
  assert.deepEqual(await evidenceCounts(input), { revisions: 1, commands: 1, audits: 1 });

  for (const [options, snapshots] of [
    [{}, ["0.00", "0.00", "0.00"]],
    [{ advance: "12.99", saleStatus: "PAID" }, ["12.99", "0.00", "12.99"]],
    [{ posted: "7.53" }, ["0.00", "7.53", "7.53"]],
  ]) {
    const result = await initialize(await fixture(options));
    assert.equal(result.success, true);
    const { rows: [row] } = await db.query('SELECT "advanceSnapshot","postedSnapshot","grossSnapshot" FROM "SaleSettlementRevision" WHERE id=$1', [result.revisionId]);
    assert.deepEqual(Object.values(row), snapshots);
  }

  for (const [options, code] of [
    [{ saleStatus: "WRITTEN_OFF" }, "INELIGIBLE"], [{ saleStatus: "CANCELLED" }, "INELIGIBLE"],
    [{ cancellationStatus: "REQUESTED" }, "INELIGIBLE"],
    [{ advance: "1", gross: "2" }, "STALE_PARENT"],
  ]) {
    const target = await fixture(options);
    assert.equal((await initialize(target)).code, code);
    assert.deepEqual(await evidenceCounts(target), { revisions: 0, commands: 0, audits: 0 });
  }

  const historical = { ...historicalRefundScope("planned"), expectedVersion: null, idempotencyKey: unique("historical-initialize") };
  assert.equal((await initialize(historical)).code, "HISTORICAL_EVIDENCE");
  const rollback = await fixture();
  await db.query(`CREATE FUNCTION reject_test_settlement_audit() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'Synthetic settlement audit failure'; END $$;
    CREATE TRIGGER reject_test_settlement_audit BEFORE INSERT ON "AuditLog" FOR EACH ROW
    WHEN (NEW.action = 'SALE_SETTLEMENT_REVISION_INITIALIZED') EXECUTE FUNCTION reject_test_settlement_audit();`);
  try {
    assert.equal((await initialize(rollback)).code, "UNAVAILABLE");
    assert.deepEqual(await evidenceCounts(rollback), { revisions: 0, commands: 0, audits: 0 });
  } finally {
    await db.query('DROP TRIGGER reject_test_settlement_audit ON "AuditLog"; DROP FUNCTION reject_test_settlement_audit()');
  }
  assert.equal((await initialize(rollback)).success, true);
  assert.deepEqual(await evidenceCounts(rollback), { revisions: 1, commands: 1, audits: 1 });

  const prepare = async (options) => {
    const target = await fixture(options);
    const initialized = await initialize(target);
    assert.equal(initialized.success, true);
    return { ...target, revisionId: initialized.revisionId, expectedVersion: 1 };
  };
  const command = (target, expectedVersion = target.expectedVersion) =>
    ({ ...target, expectedVersion, idempotencyKey: unique("revision") });
  const proposal = (target, amount = "0", retentionReason, supportingReference) =>
    ({ ...command(target), proposedRetainedAmount: amount, retentionReason, supportingReference });
  const invoke = async (action, payload, jar = adminJar) => {
    const { response, value } = await callRevision(action, payload, jar === false ? undefined : jar);
    assert.equal(response.status, 200);
    assert.equal(typeof value?.success, "boolean");
    return value;
  };
  const propose = (payload, jar) => invoke("proposeSaleSettlement", payload, jar);
  const approve = (payload, jar) => invoke("approveSaleSettlement", payload, jar);
  const readRevision = async ({ revisionId }) =>
    (await db.query('SELECT * FROM "SaleSettlementRevision" WHERE id=$1', [revisionId])).rows[0];
  const readParent = async ({ settlementId }) =>
    (await db.query('SELECT * FROM "SaleCancellationSettlement" WHERE id=$1', [settlementId])).rows[0];
  const readCommands = async ({ revisionId }) =>
    (await db.query('SELECT operation, "expectedVersion", "resultVersion" FROM "SaleSettlementCommand" WHERE "revisionId"=$1 ORDER BY "resultVersion"', [revisionId])).rows;
  const readAudits = async ({ revisionId }) =>
    (await db.query('SELECT action,"afterData" FROM "AuditLog" WHERE "entityId"=$1 ORDER BY ("afterData"->>\'version\')::int', [revisionId])).rows;
  const read = async ({ saleId, cancellationId, settlementId }, jar = adminJar, extra = {}) =>
    invoke("readSaleSettlement", { saleId, cancellationId, settlementId, ...extra }, jar);
  const details = async (target, jar) => {
    const result = await read(target, jar);
    assert.equal(result.success, true, result.code);
    return result.details;
  };

  const neutral = await fixture();
  const neutralDetails = await details(neutral);
  const { rows: [linkedCustomer] } = await db.query('SELECT "fullName" FROM "Customer" WHERE id=$1', [customerId]);
  assert.deepEqual(neutralDetails.originalRefundRecipient, {
    recipient: linkedCustomer.fullName, recipientBasis: "LINKED_CUSTOMER_CURRENT",
  });
  for (const [name, expected] of [
    ["Synthetic sale-time recipient", { recipient: "Synthetic sale-time recipient", recipientBasis: "SALE_CUSTOMER_SNAPSHOT" }],
    ["x".repeat(201), null],
  ]) {
    const identity = await fixture();
    await db.query(`INSERT INTO "SaleCustomerSnapshot" (id,"saleId","fullName",nic,mobile,address)
      SELECT $1,$2,$3,nic,mobile,address FROM "Customer" WHERE id=$4`, [unique("settlement-recipient"), identity.saleId, name, customerId]);
    assert.deepEqual((await details(identity, staffJar)).originalRefundRecipient, expected);
    assert.equal((await read(identity, false)).details, undefined);
  }
  assert.equal(neutralDetails.identity.approvalState, "UNINITIALIZED");
  assert.equal(neutralDetails.capabilities.canInitializeFinancialRevision, true);
  assert.equal(neutralDetails.reconciliation, "NOT_APPLICABLE");
  const legacyApproval = await details(historicalApprovalScope);
  assert.equal(legacyApproval.identity.approvalState, "HISTORICAL");
  assert.equal(legacyApproval.identity.settlementStatus, "PENDING_REFUND");
  assert.equal(legacyApproval.approval, null);
  assert.equal(legacyApproval.historical.retained, "5.00");
  assert.equal(legacyApproval.historical.refunds.remaining, "15.00");
  assert.equal(legacyApproval.history.length, 0);
  assert.equal(legacyApproval.capabilities.canInitializeFinancialRevision, false);
  const historicalPlanned = await details(historicalRefundScope("planned"));
  assert.equal(historicalPlanned.identity.approvalState, "HISTORICAL");
  assert.equal(historicalPlanned.approval, null);
  assert.equal(historicalPlanned.refunds, null);
  assert.equal(historicalPlanned.historical.refunds.reserved, "7.00");
  assert.equal(historicalPlanned.history.length, 0);
  assert.equal(historicalPlanned.capabilities.canInitializeFinancialRevision, false);
  for (const [kind, reversed, net] of [
    ["paid", "0.00", "20.00"], ["partial", "8.00", "12.00"], ["reversed", "20.00", "0.00"],
  ]) {
    const row = await details(historicalRefundScope(kind));
    assert.equal(row.historical.refunds.disbursed, "20.00");
    assert.equal(row.historical.refunds.reversed, reversed);
    assert.equal(row.historical.refunds.netRefunded, net);
    if (kind === "reversed") assert.equal(row.identity.settlementStatus, "COMPLETED");
    assert.equal(row.identity.approvalState, "HISTORICAL");
    assert.equal(row.capabilities.canInitializeFinancialRevision, false);
  }
  const invalidHistorical = await details(historicalRefundScope("invalid"));
  assert.equal(invalidHistorical.historical.refunds, null);
  assert.ok(invalidHistorical.warnings.includes("INVALID_REFUNDS"));
  const ambiguousHistorical = await details(historicalRefundScope("ambiguous"), staffJar);
  assert.equal(ambiguousHistorical.identity.approvalState, "HISTORICAL");
  assert.equal(ambiguousHistorical.historical.refunds, null);
  assert.ok(ambiguousHistorical.warnings.includes("INVALID_REFUNDS"));
  assert.equal(ambiguousHistorical.capabilities.canInitializeFinancialRevision, false);
  const target = await prepare({ advance: "10.25", posted: "20.15", voided: "55.07" });
  await db.query('INSERT INTO "SaleReturn" (id,"cancellationId","requestedByUserId","updatedAt") VALUES ($1,$2,$3,NOW())',
    [unique("unfinished-return"), target.cancellationId, adminId]);
  const unrelatedBefore = (await existingState()).filter((_, index) => isolationTables[index] !== "SaleCancellationSettlement");
  const parentBefore = await readParent(target);
  const captured = await readRevision(target);
  const initial = proposal(target);
  const initialApproval = command(target);
  const initializedDetails = await details(target);
  assert.equal(initializedDetails.identity.approvalState, "INITIALIZED");
  assert.equal(initializedDetails.proposal, null);
  assert.equal(initializedDetails.approval, null);
  assert.equal(initializedDetails.refunds, null);
  assert.equal(initializedDetails.capabilities.canProposeFinancialRetention, true);
  assert.equal(initializedDetails.capabilities.canApproveFinancialSettlement, false);
  const staffDetails = await details(target, staffJar);
  assert.equal(staffDetails.capabilities.canViewFinancialSettlement, true);
  assert.equal(staffDetails.role, "STAFF");
  assert.equal(staffDetails.executionHistory, null);
  assert.equal(staffDetails.executionReturnEvidence, null);
  assert.equal(staffDetails.executionActions, null);
  assert.ok(Object.values(staffDetails.capabilities.operations).every(capability => !capability.allowed));
  assert.deepEqual(await read(target, false), { success: false, code: "FORBIDDEN", error: "Active account access is required." });
  assert.equal((await read({ ...target, saleId: neutral.saleId })).code, "NOT_FOUND");
  assert.equal((await read(target, adminJar, { actorId: adminId })).code, "VALIDATION");
  await db.query('UPDATE "User" SET "isActive"=false WHERE id=$1', [adminId]);
  try {
    assert.equal((await read(target)).code, "FORBIDDEN");
  } finally {
    await db.query('UPDATE "User" SET "isActive"=true WHERE id=$1', [adminId]);
  }
  for (const [action, payload] of [[propose, initial], [approve, initialApproval]]) {
    for (const jar of [false, staffJar]) assert.equal((await action(payload, jar)).code, "FORBIDDEN");
    assert.equal((await action({ ...payload, adminPassword: password }, staffJar)).code, "FORBIDDEN");
    assert.equal((await action({ ...payload, actorId: adminId })).code, "VALIDATION");
    assert.equal((await action({ ...payload, revisionId: unique("wrong-revision") })).code, "NOT_FOUND");
    await db.query('UPDATE "User" SET "isActive"=false WHERE id=$1', [adminId]);
    try {
      assert.equal((await action(payload)).code, "FORBIDDEN");
    } finally {
      await db.query('UPDATE "User" SET "isActive"=true WHERE id=$1', [adminId]);
    }
  }
  assert.equal((await approve(initialApproval)).code, "PROPOSAL_REQUIRED");
  assert.equal((await propose(proposal(target, "1", "Reason"))).code, "VALIDATION");
  assert.equal((await propose(proposal(target, "1", undefined, "Agreement"))).code, "VALIDATION");
  for (const amount of ["-1", "1.001", "1e1"]) {
    assert.equal((await propose(proposal(target, amount, "Reason", "Agreement"))).code, "VALIDATION");
  }
  assert.equal((await propose(proposal(target, "30.41", "Reason", "Agreement"))).code, "RETENTION_EXCEEDS_GROSS");
  const parallelProposals = await Promise.all([propose(initial), propose(initial)]);
  assert.deepEqual(parallelProposals.map(result => result.version), [2, 2]);
  assert.deepEqual(parallelProposals.map(result => result.replayed).sort(), [false, true]);
  const proposedZero = await details(target);
  assert.equal(proposedZero.identity.approvalState, "PROPOSED");
  assert.equal(proposedZero.proposal.retained, "0.00");
  assert.equal(proposedZero.proposal.obligation, "30.40");
  assert.equal(proposedZero.approval, null);
  assert.equal(proposedZero.refunds, null);
  assert.equal((await propose(proposal({ ...target, expectedVersion: 2 }))).code, "UNCHANGED_PROPOSAL");
  const updated = proposal({ ...target, expectedVersion: 2 }, "05.20", " Agreement reached ", " Ref ");
  assert.equal((await propose(updated)).version, 3);
  assert.equal((await details(target)).proposal.retained, "5.20");
  assert.equal((await propose(initial)).version, 2);
  assert.equal((await propose({ ...updated, proposedRetainedAmount: "5.2", retentionReason: "Agreement reached", supportingReference: "Ref" })).replayed, true);
  assert.equal((await propose({ ...updated, supportingReference: "Other" })).code, "IDEMPOTENCY_CONFLICT");
  assert.equal((await approve({ ...command(target, 3), idempotencyKey: updated.idempotencyKey })).code, "IDEMPOTENCY_CONFLICT");
  assert.deepEqual(await readParent(target), parentBefore);
  assert.equal((await approve(command(target, 2))).code, "VERSION_CONFLICT");
  const approval = command(target, 3);
  assert.equal((await approve({ ...approval, proposedRetainedAmount: "0" })).code, "VALIDATION");
  const [parallelApprovals, overlappingReads] = await Promise.all([
    Promise.all([approve(approval), approve(approval)]),
    Promise.all(Array.from({ length: 5 }, () => details(target))),
  ]);
  for (const observed of overlappingReads) {
    if (observed.identity.approvalState === "APPROVED") {
      assert.equal(observed.identity.approvedRevisionId, target.revisionId);
      assert.equal(observed.history[0].status, "APPROVED");
      assert.equal(observed.approval.version, 4);
    } else {
      assert.equal(observed.identity.approvalState, "PROPOSED");
      assert.equal(observed.identity.approvedRevisionId, null);
      assert.equal(observed.history[0].status, "DRAFT");
      assert.equal(observed.proposal.reviewedVersion, 3);
    }
  }
  assert.deepEqual(parallelApprovals.map(result => result.version ?? result.code), [4, 4]);
  assert.deepEqual(parallelApprovals.map(result => result.replayed).sort(), [false, true]);
  assert.equal((await approve(approval, staffJar)).code, "FORBIDDEN");
  assert.equal((await propose(initial, false)).code, "FORBIDDEN");
  const otherAdmin = await signInAnotherAdmin();
  assert.equal((await propose(initial, otherAdmin)).code, "IDEMPOTENCY_CONFLICT");
  assert.equal((await approve(approval, otherAdmin)).code, "IDEMPOTENCY_CONFLICT");
  assert.equal((await propose({ ...initial, expectedVersion: 2 })).code, "IDEMPOTENCY_CONFLICT");
  assert.equal((await propose(initial)).version, 2);
  assert.equal((await approve(command(target, 4))).code, "INELIGIBLE");
  assert.equal((await propose(proposal({ ...target, expectedVersion: 4 }))).code, "INELIGIBLE");
  const approved = await readRevision(target);
  const parent = await readParent(target);
  assert.equal(approved.status, "APPROVED");
  assert.equal(approved.approvedRetainedAmount, "5.20");
  assert.equal(approved.approvedReason, "Agreement reached");
  assert.equal(approved.approvedReference, "Ref");
  assert.equal(approved.approvedById, adminId);
  assert.equal(parent.status, "DRAFT");
  assert.equal(parent.currentApprovedRevisionId, approved.id);
  assert.equal(parent.approvedRetainedAmount, approved.approvedRetainedAmount);
  assert.equal(parent.retentionReason, approved.approvedReason);
  assert.equal(parent.retentionApprovedByUserId, approved.approvedById);
  assert.deepEqual(parent.retentionApprovedAt, approved.approvedAt);
  for (const field of ["advanceSnapshot", "postedSnapshot", "grossSnapshot", "financialEvidence", "financialDigest", "capturedById", "capturedAt"]) {
    assert.deepEqual(approved[field], captured[field]);
  }
  assert.deepEqual((await readCommands(target)).map(row => row.operation), ["INITIALIZE", "PROPOSE", "PROPOSE", "APPROVE"]);
  const audits = await readAudits(target);
  assert.deepEqual(audits.map(row => row.action), ["SALE_SETTLEMENT_REVISION_INITIALIZED", "SALE_FINANCIAL_RETENTION_PROPOSED", "SALE_FINANCIAL_RETENTION_UPDATED", "SALE_SETTLEMENT_APPROVED"]);
  assert.equal(audits.at(-1).afterData.refundObligation, "25.20");
  assert.deepEqual((await existingState()).filter((_, index) => isolationTables[index] !== "SaleCancellationSettlement"), unrelatedBefore);
  const snapshot = async () => {
    const digests = await existingState();
    for (const table of ["SaleSettlementRevision", "SaleSettlementCommand", "AuditLog"]) {
      const { rows: [{ digest }] } = await db.query(
        `SELECT md5(COALESCE(jsonb_agg(to_jsonb(t) ORDER BY id)::text, '')) AS digest FROM "${table}" t`,
      );
      digests.push(digest);
    }
    return digests;
  };
  const beforeReads = await snapshot();
  const approvedDetails = await details(target);
  assert.equal(approvedDetails.identity.approvalState, "APPROVED");
  assert.equal(approvedDetails.identity.settlementStatus, "DRAFT");
  assert.deepEqual(approvedDetails.original.live, { advance: "10.25", posted: "20.15", gross: "30.40" });
  assert.equal(approvedDetails.approval.obligation, "25.20");
  assert.equal(approvedDetails.returns.ready, false);
  assert.deepEqual(approvedDetails.executionHistory, { attempts: [], incidents: [], recoveries: [] });
  assert.equal(approvedDetails.executionReturnEvidence.resolved, false);
  assert.equal(approvedDetails.capabilities.operations.openAmendment.allowed, true);
  assert.equal(approvedDetails.capabilities.operations.authorizeRecipient.allowed, true);
  const approvedStaff = await details(target, staffJar);
  assert.deepEqual(approvedStaff.currentApproval, approvedDetails.currentApproval);
  assert.deepEqual(approvedStaff.refunds, approvedDetails.refunds);
  assert.equal(approvedStaff.capabilities.operations.createRefundPlan.allowed, true);
  assert.equal(approvedStaff.capabilities.operations.openAmendment.allowed, false);
  assert.deepEqual(await snapshot(), beforeReads);

  // Controlled SQL records exercise the existing authenticated read model.
  // The test deliberately uses the production database guards for every transition.
  const { rows: [linked] } = await db.query(`SELECT c."fullName" FROM "Customer" c JOIN "Sale" s ON s."customerId"=c.id
    WHERE s.id=$1`, [target.saleId]);
  const writePlanningCommand = (operation, key, targetRefundId, resultRefundId, expectedRefundVersion, resultRefundVersion) =>
    db.query(`INSERT INTO "SaleSettlementCommand"
      (id,operation,"actorId","revisionId","expectedVersion","resultVersion","idempotencyKey","payloadDigest",
       "settlementId","targetRefundId","resultRefundId","expectedRefundVersion","resultRefundVersion")
      VALUES ($1::text,$2,$3,$4,4,4,$1::text,repeat('a',64),$5,$6,$7,$8,$9)`,
    [key, operation, adminId, target.revisionId, target.settlementId, targetRefundId, resultRefundId,
      expectedRefundVersion, resultRefundVersion]);
  async function addReadPlan(amount, replaces = null) {
    const id = unique("read-plan");
    await db.query(`INSERT INTO "SaleRefund"
      (id,"settlementId","approvedRevisionId",amount,method,recipient,"idempotencyKey","requestedByUserId",
        "recipientBasis",purpose,version,"replacesRefundId","updatedAt")
      VALUES ($1::text,$2,$3,$4,'CASH',$5,$1::text,$6,'LINKED_CUSTOMER_CURRENT','Synthetic read fixture',1,$7,NOW())`,
    [id, target.settlementId, target.revisionId, amount, linked.fullName, adminId, replaces]);
    await writePlanningCommand(replaces ? "REPLACE_REFUND_PLAN" : "CREATE_REFUND_PLAN", id, replaces, id, replaces ? 1 : null, 1);
    return id;
  }
  await db.query("BEGIN");
  try {
    await addReadPlan("6.01");
    const withdrawn = await addReadPlan("3.00");
    const replaced = await addReadPlan("5.00");
    await db.query(`UPDATE "SaleRefund" SET status='WITHDRAWN',version=2,"terminalByUserId"=$2,
      "terminalAt"=NOW(),"terminalReason"='Synthetic withdrawal' WHERE id=$1`, [withdrawn, adminId]);
    await writePlanningCommand("WITHDRAW_REFUND_PLAN", unique("read-withdraw"), withdrawn, null, 1, 2);
    await db.query(`UPDATE "SaleRefund" SET status='SUPERSEDED',version=2,"terminalByUserId"=$2,
      "terminalAt"=NOW(),"terminalReason"='Synthetic replacement' WHERE id=$1`, [replaced, adminId]);
    await addReadPlan("1.00", replaced);
    await db.query("COMMIT");
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  }
  const plannedSnapshot = await snapshot();
  const plannedDetails = await details(target);
  assert.deepEqual(plannedDetails.approval, approvedDetails.approval);
  assert.deepEqual(plannedDetails.refunds, {
    disbursed: "0.00", reversed: "0.00", netRefunded: "0.00", reserved: "7.01", remaining: "25.20", unreserved: "18.19",
    unclearedRecovery: "0.00", operationalAvailable: "18.19",
  });
  assert.equal(plannedDetails.returns.ready, false);
  assert.equal(plannedDetails.refundPlans.length, 4);
  const predecessor = plannedDetails.refundPlans.find(refund => refund.status === "SUPERSEDED");
  const successor = plannedDetails.refundPlans.find(refund => refund.id === predecessor.successorRefundId);
  assert.equal(successor.replacesRefundId, predecessor.id);
  assert.equal(predecessor.supersededByRevisionId, null);
  assert.equal(successor.maximumReplacementAmount, "19.19");
  assert.equal(successor.canReplace.review.refundVersion, 1);
  const plannedStaff = await details(target, staffJar);
  assert.deepEqual(plannedStaff.refunds, plannedDetails.refunds);
  assert.ok(plannedStaff.refundPlans.every(refund => !refund.canWithdraw.allowed && refund.maximumReplacementAmount === null));
  assert.ok(!/"(?:payloadDigest|intentDigest|reservationEpoch|password|reference)":/i.test(JSON.stringify(plannedDetails)));
  assert.deepEqual(await snapshot(), plannedSnapshot);
  await db.query("BEGIN");
  let concurrentRead;
  try {
    await db.query('LOCK TABLE "Payment" IN ACCESS EXCLUSIVE MODE');
    await db.query('UPDATE "Payment" SET id=$2 WHERE "saleId"=$1 AND status=\'POSTED\'', [target.saleId, unique("read-replaced-payment")]);
    concurrentRead = details(target);
    let waiting = false;
    const deadline = Date.now() + 5_000;
    while (!waiting && Date.now() < deadline) {
      const { rows: [lock] } = await db.query(`SELECT EXISTS (
        SELECT 1 FROM pg_locks WHERE relation='"Payment"'::regclass AND NOT granted
          AND mode='AccessShareLock' AND database=(SELECT oid FROM pg_database WHERE datname=current_database())
      ) AS waiting`);
      waiting = lock.waiting;
      if (!waiting) await new Promise(resolve => setTimeout(resolve, 25));
    }
    assert.equal(waiting, true, "The authenticated reader must reach its late Payment query before the writer commits");
    await db.query("COMMIT");
  } catch (error) {
    await db.query("ROLLBACK");
    if (concurrentRead) await concurrentRead.catch(() => undefined);
    throw error;
  }
  assert.deepEqual(await concurrentRead, plannedDetails);
  const staleApproval = await details(target);
  assert.equal(staleApproval.reconciliation, "STALE");
  assert.equal(staleApproval.identity.approvalState, "APPROVED");
  assert.deepEqual(staleApproval.approval, approvedDetails.approval);
  assert.equal(staleApproval.reconciliationByRevision.currentApproval, "STALE");
  assert.equal(staleApproval.capabilities.operations.createRefundPlan.allowed, false);
  assert.equal(staleApproval.capabilities.operations.openAmendment.allowed, true);

  for (const [options, amount, obligation] of [
    [{}, "0", "0.00"],
    [{ advance: "8.25" }, "0", "8.25"],
    [{ posted: "9.53", voided: "3.00" }, "9.53", "0.00"],
  ]) {
    const row = await prepare(options);
    assert.equal((await propose(proposal(row, amount, amount === "0" ? undefined : "Agreement", amount === "0" ? undefined : "Ref"))).version, 2);
    assert.equal((await approve(command(row, 2))).version, 3);
    assert.equal((await readAudits(row)).at(-1).afterData.refundObligation, obligation);
    const result = await details(row);
    assert.equal(result.identity.approvalState, "APPROVED");
    assert.equal(result.approval.obligation, obligation);
    assert.equal(result.approval.retained, Number(amount).toFixed(2));
  }

  const contest = await prepare({ advance: "10" });
  assert.equal((await propose({ ...proposal(contest), idempotencyKey: initial.idempotencyKey })).code, "IDEMPOTENCY_CONFLICT");
  assert.equal((await approve({ ...command(contest), idempotencyKey: approval.idempotencyKey })).code, "IDEMPOTENCY_CONFLICT");
  for (const [calls, total] of [
    [() => [propose(proposal(contest, "1", "Reason", "A")), propose(proposal(contest, "2", "Reason", "B"))], 2],
    [() => [approve(command(contest, 2)), approve(command(contest, 2))], 3],
  ]) {
    const results = await Promise.all(calls());
    assert.equal(results.filter(result => result.success).length, 1);
    assert.equal((await readCommands(contest)).length, total);
    assert.equal((await readAudits(contest)).length, total);
  }
  const race = await prepare({ advance: "10" });
  await propose(proposal(race, "1", "Reason", "A"));
  const racing = await Promise.all([
    propose(proposal({ ...race, expectedVersion: 2 }, "2", "Reason", "B")),
    approve(command(race, 2)),
  ]);
  assert.equal(racing.filter(result => result.success).length, 1);
  assert.equal((await readRevision(race)).version, 3);
  assert.equal((await readCommands(race)).length, 3);
  assert.equal((await readAudits(race)).length, 3);
  if (racing[1].success) assert.equal((await readRevision(race)).approvedRetainedAmount, "1.00");

  for (const change of [
    async row => db.query('UPDATE "Sale" SET "advancePayment"=11 WHERE id=$1', [row.saleId]),
    async row => db.query(`INSERT INTO "Payment" (id,"saleId","collectionBatchId","collectedById",amount,"paymentDate","commissionAmount","updatedAt") VALUES ($1,$2,$3,$4,1,NOW(),0,NOW())`, [unique("added-payment"), row.saleId, batch, collectorId]),
    async row => db.query('DELETE FROM "Payment" WHERE "saleId"=$1', [row.saleId]),
    async row => db.query('UPDATE "Payment" SET amount=11 WHERE "saleId"=$1', [row.saleId]),
    async row => db.query(`UPDATE "Payment" SET status='VOIDED' WHERE "saleId"=$1`, [row.saleId]),
    async row => db.query('UPDATE "Payment" SET id=$2 WHERE "saleId"=$1', [row.saleId, unique("changed-payment")]),
  ]) {
    const row = await prepare({ advance: "10", posted: "10" });
    assert.equal((await propose(proposal(row))).version, 2);
    await change(row);
    assert.equal((await propose(proposal({ ...row, expectedVersion: 2 }, "1", "Reason", "Ref"))).code, "STALE_FINANCIAL_EVIDENCE");
    assert.equal((await approve(command(row, 2))).code, "STALE_FINANCIAL_EVIDENCE");
    assert.equal((await readRevision(row)).version, 2);
  }

  const invalid = { ...await fixture(), revisionId: unique("invalid-snapshot"), expectedVersion: 1 };
  // The structural database checks permit a correctly shaped digest that does not match the evidence.
  await db.query(`INSERT INTO "SaleSettlementRevision"
    (id,"settlementId","revisionNumber","advanceSnapshot","postedSnapshot","grossSnapshot",
     "financialEvidence","financialDigest","capturedById","proposedById","updatedAt")
    VALUES ($1,$2,1,0,0,0,$3,repeat('0',64),$4,$4,NOW())`, [
    invalid.revisionId, invalid.settlementId,
    { version: 1, saleId: invalid.saleId, advance: "0.00", payments: [] }, adminId,
  ]);
  assert.equal((await propose(proposal(invalid))).code, "INVALID_FINANCIAL_EVIDENCE");
  assert.equal((await approve(command(invalid))).code, "INVALID_FINANCIAL_EVIDENCE");
  const invalidDetails = await details(invalid);
  assert.equal(invalidDetails.identity.approvalState, "INCONSISTENT");
  assert.equal(invalidDetails.reconciliation, "INVALID");
  assert.equal(invalidDetails.capabilities.canProposeFinancialRetention, false);

  const atomic = await prepare();
  const failAudit = async (actionName, run) => {
    const beforeRows = [await readRevision(atomic), await readParent(atomic), await readCommands(atomic), await readAudits(atomic)];
    await db.query(`CREATE FUNCTION reject_test_revision_audit() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'Synthetic revision audit failure'; END $$;
      CREATE TRIGGER reject_test_revision_audit BEFORE INSERT ON "AuditLog" FOR EACH ROW
      WHEN (NEW.action = '${actionName}') EXECUTE FUNCTION reject_test_revision_audit();`);
    try {
      assert.equal((await run()).code, "UNAVAILABLE");
      assert.deepEqual(await readRevision(atomic), beforeRows[0]);
      assert.deepEqual(await readParent(atomic), beforeRows[1]);
      assert.deepEqual(await readCommands(atomic), beforeRows[2]);
      assert.deepEqual(await readAudits(atomic), beforeRows[3]);
    } finally {
      await db.query('DROP TRIGGER reject_test_revision_audit ON "AuditLog"; DROP FUNCTION reject_test_revision_audit()');
    }
  };
  await failAudit("SALE_FINANCIAL_RETENTION_PROPOSED", () => propose(proposal(atomic)));
  assert.equal((await propose(proposal(atomic))).version, 2);
  await failAudit("SALE_SETTLEMENT_APPROVED", () => approve(command(atomic, 2)));
  assert.equal((await approve(command(atomic, 2))).version, 3);

  const exhausted = await prepare();
  const exhaustedProposal = proposal(exhausted);
  const revisionBeforeRetry = await readRevision(exhausted);
  await db.query(`CREATE SEQUENCE test_settlement_retry_attempt;
    CREATE FUNCTION reject_test_settlement_retry() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      PERFORM nextval('test_settlement_retry_attempt');
      RAISE EXCEPTION 'Synthetic serialization conflict' USING ERRCODE='40001';
    END $$;
    CREATE TRIGGER reject_test_settlement_retry BEFORE INSERT ON "AuditLog" FOR EACH ROW
    WHEN (NEW.action = 'SALE_FINANCIAL_RETENTION_PROPOSED') EXECUTE FUNCTION reject_test_settlement_retry();`);
  try {
    assert.equal((await propose(exhaustedProposal)).code, "UNAVAILABLE");
    const { rows: [attempts] } = await db.query('SELECT last_value::int AS count FROM test_settlement_retry_attempt');
    assert.equal(attempts.count, 3, "Serialization retries must stop after three transaction attempts");
    assert.deepEqual(await readRevision(exhausted), revisionBeforeRetry);
    assert.deepEqual(await evidenceCounts(exhausted), { revisions: 1, commands: 1, audits: 1 });
  } finally {
    await db.query(`DROP TRIGGER reject_test_settlement_retry ON "AuditLog";
      DROP FUNCTION reject_test_settlement_retry(); DROP SEQUENCE test_settlement_retry_attempt`);
  }
  assert.equal((await propose(exhaustedProposal)).version, 2);

  const invariant = async () => (await existingState()).filter((_, index) => isolationTables[index] !== "SaleCancellationSettlement" &&
    isolationTables[index] !== "SaleRefund");
  const prepareApproved = async options => {
      const target = await prepare(options);
      assert.equal((await propose(proposal(target))).version, 2);
      assert.equal((await approve(command(target, 2))).version, 3);
      return { saleId: target.saleId, cancellationId: target.cancellationId, settlementId: target.settlementId,
        approvedRevisionId: target.revisionId, expectedRevisionVersion: 3 };
  };
  await verifyRefundPlanning({
    db, read: details, invoke: callRefund, unique, adminJar, staffJar, adminId, password, signInAnotherAdmin,
    invariant, prepareApproved,
  });
  await verifySettlementAmendments({
    db, read: details, callRevision, callRefund, unique, adminJar, staffJar, adminId, signInAnotherAdmin,
    invariant, prepareApproved, fixture,
  });
}
