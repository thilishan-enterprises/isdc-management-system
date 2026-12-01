import assert from "node:assert/strict";

export async function prepareFinancialBrowserFixtures({ db, browserSale, settlementAction, refundAction, returnAction, unique }) {
  const fixtures = {};
  const call = async (invoke, name, input) => {
    const { response, value } = await invoke(name, { ...input, idempotencyKey: unique("financial-browser") });
    assert.equal(response.status, 200);
    assert.equal(value?.success, true, `Fixture ${name} failed with ${value?.code ?? "no action result"}`);
    return value;
  };
  const settle = (name, input) => call(settlementAction, name, input);
  const refund = (name, input) => call(refundAction, name, input);
  async function fixture(name) {
    const { sale } = await browserSale("STAFF");
    fixtures[name] = sale.id;
    return (await db.query(`SELECT c."saleId",c.id AS "cancellationId",s.id AS "settlementId"
      FROM "SaleCancellationSettlement" s JOIN "SaleCancellation" c ON c.id=s."cancellationId" WHERE c."saleId"=$1`, [sale.id])).rows[0];
  }
  const initialize = async scope => {
    const { revisionId, version } = await settle("initializeSaleSettlement", { ...scope, expectedVersion: null });
    return { ...scope, revisionId, expectedVersion: version };
  };
  const terms = amount => ({ proposedRetainedAmount: amount, retentionReason: "Reviewed synthetic retention",
    supportingReference: "UI-AGREEMENT" });
  const propose = async (scope, retained = "40.15") => {
    const { version } = await settle("proposeSaleSettlement", { ...await initialize(scope), ...terms(retained) });
    const { rows: [row] } = await db.query('SELECT id FROM "SaleSettlementRevision" WHERE "settlementId"=$1', [scope.settlementId]);
    return { ...scope, revisionId: row.id, expectedVersion: version };
  };
  const approve = async (scope, retained) => {
    const { revisionId, version } = await settle("approveSaleSettlement", await propose(scope, retained));
    return { ...scope, approvedRevisionId: revisionId, expectedRevisionVersion: version };
  };
  const amendment = async (scope, current, amount) => {
    const review = { ...scope, currentApprovedRevisionId: current.approvedRevisionId,
      expectedApprovedRevisionVersion: current.expectedRevisionVersion };
    const open = await settle("openSaleSettlementAmendment", { ...review, amendmentReason: "Review updated settlement terms" });
    const draft = { ...review, revisionId: open.revisionId, expectedVersion: open.version };
    if (amount === undefined) return draft;
    const result = await settle("proposeSaleSettlementAmendment", { ...draft, ...terms(amount) });
    return { ...draft, expectedVersion: result.version };
  };

  await fixture("uninitialized");
  await initialize(await fixture("initialized"));
  await propose(await fixture("proposed"));
  const approved = await approve(await fixture("approved"));
  const original = await refund("createSaleRefundPlan", {
    ...approved, amount: "20.25", method: "CASH", purpose: "Original refund arrangement", recipient: { mode: "ORIGINAL_CUSTOMER" },
  });
  const planIntentId = unique("browser-recipient");
  const authorization = await refund("authorizeSaleRefundRecipient", {
    ...approved, amount: "30.05", method: "BANK_TRANSFER", recipient: "Synthetic Recipient",
    authorizationReason: "Documented synthetic authorization", planIntentId,
  });
  await refund("replaceSaleRefundPlan", {
    ...approved, refundId: original.refundId, expectedRefundVersion: 1, replacementReason: "Updated refund arrangement",
    replacementAmount: "30.05", replacementMethod: "BANK_TRANSFER", replacementPurpose: "Successor refund arrangement",
    recipient: { mode: "AUTHORIZED_ALTERNATIVE", recipientAuthorizationId: authorization.authorizationId, planIntentId },
  });
  const withdrawn = await refund("createSaleRefundPlan", {
    ...approved, amount: "8.00", method: "CASH", purpose: "Temporary refund arrangement", recipient: { mode: "ORIGINAL_CUSTOMER" },
  });
  await refund("withdrawSaleRefundPlan", { ...approved, refundId: withdrawn.refundId,
    expectedRefundVersion: 1, withdrawalReason: "Refund plan withdrawn for review" });
  await refund("createSaleRefundPlan", {
    ...approved, amount: "9.80", method: "CASH", purpose: "Separate planned refund", recipient: { mode: "ORIGINAL_CUSTOMER" },
  });

  const open = await fixture("open");
  await amendment(open, await approve(open));
  const proposed = await fixture("amendment");
  const currentlyApproved = await approve(proposed);
  const discarded = await amendment(proposed, currentlyApproved);
  await settle("discardSaleSettlementAmendment", { ...discarded, discardReason: "Synthetic abandoned proposal" });
  await refund("createSaleRefundPlan", {
    ...currentlyApproved, amount: "10.00", method: "CASH", purpose: "Reservation remains during review", recipient: { mode: "ORIGINAL_CUSTOMER" },
  });
  await amendment(proposed, currentlyApproved, "65.30");
  const superseded = await fixture("superseded");
  const prior = await approve(superseded);
  await refund("authorizeSaleRefundRecipient", {
    ...prior, amount: "12.00", method: "CASH", recipient: "Synthetic Prior Approval",
    authorizationReason: "Prior intent remains unconsumed", planIntentId: unique("prior-approval-intent"),
  });
  await refund("createSaleRefundPlan", {
    ...prior, amount: "15.00", method: "CASH", purpose: "Prior revision reservation", recipient: { mode: "ORIGINAL_CUSTOMER" },
  });
  // Leave the historical capture stale while the new approval matches live evidence.
  await db.query(`UPDATE "Payment" SET amount=amount+1 WHERE "saleId"=$1 AND status='POSTED'`, [superseded.saleId]);
  await settle("approveSaleSettlementAmendment", await amendment(superseded, prior, "90.00"));
  const stale = await fixture("stale");
  await approve(stale);
  await db.query(`UPDATE "Payment" SET amount=amount+1 WHERE "saleId"=$1 AND status='POSTED'`, [stale.saleId]);
  await fixture("d2Initial");
  await propose(await fixture("d2Conflict"));
  await approve(await fixture("d2Race"));
  const d2Amendment = await fixture("d2Amendment");
  const amendmentApproval = await approve(d2Amendment);
  await refund("createSaleRefundPlan", {
    ...amendmentApproval, amount: "15.25", method: "CASH", purpose: "D.2 reserved refund", recipient: { mode: "ORIGINAL_CUSTOMER" },
  });
  const d2Stale = await fixture("d2Stale");
  const staleApproval = await approve(d2Stale);
  await amendment(d2Stale, staleApproval);
  await db.query(`UPDATE "Payment" SET amount=amount+1 WHERE "saleId"=$1 AND status='POSTED'`, [d2Stale.saleId]);
  await approve(await fixture("d3Admin"));
  const execution = await approve(await fixture("execution"));
  for (const [amount, method] of [["12.34", "CASH"], ["15.62", "CASH"], ["17.25", "BANK_TRANSFER"]]) {
    await refund("createSaleRefundPlan", { ...execution, amount, method, purpose: "Synthetic execution verification",
      recipient: { mode: "ORIGINAL_CUSTOMER" } });
  }
  const executionClosure = await approve(await fixture("executionClosure"));
  await refund("createSaleRefundPlan", { ...executionClosure, amount: "9.81", method: "CASH",
    purpose: "Synthetic retry and closure", recipient: { mode: "ORIGINAL_CUSTOMER" } });
  const completion = await approve(await fixture("cancellationCompletion"), "600.00");
  const { rows: [cancellation] } = await db.query(`SELECT "updatedAt" FROM "SaleCancellation" WHERE id=$1`, [completion.cancellationId]);
  const returnScope = { saleId: completion.saleId, cancellationId: completion.cancellationId,
    expectedCancellationUpdatedAt: cancellation.updatedAt.toISOString() };
  const saleItems = await db.query(`SELECT id,quantity FROM "SaleItem" WHERE "saleId"=$1`, [completion.saleId]);
  for (const item of saleItems.rows) {
    const { planId } = await call(returnAction, "createDraftSaleReturnPlan", { ...returnScope, saleItemId: item.id,
      type: "RETAINED_BY_CUSTOMER", quantity: item.quantity, reason: "Synthetic retained item" });
    const { rows: [plan] } = await db.query(`SELECT "updatedAt" FROM "SaleReturnPlanItem" WHERE id=$1`, [planId]);
    await call(returnAction, "approveCustomerRetainedGoods", { ...returnScope, planId,
      expectedPlanUpdatedAt: plan.updatedAt.toISOString(), arrangement: "Reviewed synthetic retained items",
      settlementReference: "COMPLETION-RETURNS" });
  }
  await approve(await fixture("d3Race"));
  const staff = await approve(await fixture("d3Staff"));
  await refund("authorizeSaleRefundRecipient", {
    ...staff, amount: "30.00", method: "BANK_TRANSFER", recipient: "Synthetic Staff Recipient AlexandriannaMontgomeryWellingtonFitzgeraldBartholomew the Third",
    authorizationReason: "Approved test recipient", planIntentId: unique("d3-staff-intent"),
  });
  return fixtures;
}

export function verifyFinancialMutationBrowserRows(fixtures, before, after, adminId) {
  const names = Object.keys(fixtures).filter(key => key.startsWith("d2"));
  const sameness = (row, name) => {
    const original = before.find(item => item.saleId === fixtures[name]);
    for (const field of ["sale", "cancellationStatus", "payments", "inventory", "originalEvidence", "recipients"]) {
      assert.deepEqual(row[field], original[field], `Financial workspace changed ${field}`);
    }
  };
  for (const name of names) {
    const row = after.find(item => item.saleId === fixtures[name]);
    assert.ok(row);
    sameness(row, name);
    assert.equal(row.sale.status, "ACTIVE");
    assert.equal(row.cancellationStatus, "SETTLEMENT_PENDING");
    const revisions = row.revisions.sort((left, right) => left.revisionNumber - right.revisionNumber);
    const current = revisions.find(revision => revision.id === row.settlement.currentApprovedRevisionId);
    assert.ok(current);
    assert.equal(current.status, "APPROVED");
    assert.equal(current.approvedById, adminId);
    assert.equal(row.settlement.approvedRetainedAmount, current.approvedRetainedAmount);
    const operations = row.commands.map(command => command.operation);
    if (name === "d2Initial") {
      assert.equal(revisions.length, 1);
      assert.equal(current.version, 3);
      assert.equal(current.approvedRetainedAmount, 0);
      assert.deepEqual(operations.sort(), ["APPROVE", "INITIALIZE", "PROPOSE"]);
    } else if (name === "d2Conflict") {
      assert.equal(revisions.length, 1);
      assert.equal(current.version, 4);
      assert.equal(current.approvedRetainedAmount, 55.75);
      assert.deepEqual(operations.sort(), ["APPROVE", "INITIALIZE", "PROPOSE", "PROPOSE"]);
    } else if (name === "d2Race") {
      assert.equal(revisions.length, 2);
      assert.equal(current.version, 4);
      assert.equal(current.predecessorId, revisions[0].id);
      assert.equal(current.approvedRetainedAmount, 12.35);
      assert.deepEqual(operations.sort(), ["APPROVE", "APPROVE_AMENDMENT", "INITIALIZE", "OPEN_AMENDMENT", "PROPOSE", "PROPOSE", "PROPOSE"]);
    } else if (name === "d2Amendment") {
      assert.equal(revisions.length, 4);
      assert.equal(current.predecessorId, revisions[0].id);
      assert.equal(current.version, 3);
      assert.equal(current.approvedRetainedAmount, 65.3);
      assert.equal(row.refunds.length, 1);
      assert.equal(row.refunds[0].status, "SUPERSEDED");
      assert.equal(row.refunds[0].supersededByRevisionId, current.id);
      assert.equal(row.refunds[0].version, 2);
      assert.equal(row.refunds[0].amount, 15.25);
      assert.deepEqual(revisions.filter(revision => revision.status === "DISCARDED").map(revision => revision.version), [2, 3]);
      assert.deepEqual(operations.sort(), ["APPROVE", "APPROVE_AMENDMENT", "CREATE_REFUND_PLAN",
        "DISCARD_AMENDMENT", "DISCARD_AMENDMENT", "INITIALIZE", "OPEN_AMENDMENT", "OPEN_AMENDMENT", "OPEN_AMENDMENT",
        "PROPOSE", "PROPOSE", "PROPOSE"]);
    } else {
      assert.equal(current.revisionNumber, 1);
      assert.equal(revisions[1].status, "DISCARDED");
    }
    assert.ok(revisions.filter(revision => revision.status === "DISCARDED").every(revision => revision.discardedById === adminId && revision.discardReason));
    const financialAudits = row.audits.filter(audit => audit.afterData?.commandId);
    assert.equal(new Set(row.commands.map(command => command.idempotencyKey)).size, row.commands.length);
    for (const command of row.commands.filter(command => command.operation !== "CREATE_REFUND_PLAN")) {
      const matching = financialAudits.filter(audit => audit.afterData.commandId === command.id);
      assert.equal(matching.length, 1);
      assert.equal(matching[0].userId, adminId);
    }
  }
}

export function verifyRefundBrowserRows(fixtures, before, after, adminId, staffId) {
  for (const name of ["d3Admin", "d3Staff", "d3Race"]) {
    const row = after.find(item => item.saleId === fixtures[name]);
    const original = before.find(item => item.saleId === fixtures[name]);
    for (const field of ["sale", "cancellationStatus", "payments", "inventory", "originalEvidence", "revisions", "reversals"]) {
      assert.deepEqual(row[field], original[field], `Refund controls changed ${field}`);
    }
    const { reservationEpoch: epoch, ...projection } = row.settlement;
    const { reservationEpoch: originalEpoch, ...originalProjection } = original.settlement;
    assert.deepEqual(projection, originalProjection);
    assert.ok(epoch > originalEpoch);
    assert.ok(row.refunds.every(refund => refund.approvedRevisionId === row.settlement.currentApprovedRevisionId &&
      !refund.initiatedAt && !refund.paidAt && !refund.failedAt && !refund.reference));
    const planned = row.refunds.filter(refund => refund.status === "PLANNED");
    assert.ok(planned.every(refund => refund.version === 1));
    assert.equal(row.reservationTotal, { d3Admin: "115.25", d3Staff: "42.25", d3Race: "559.85" }[name]);
    const authorizations = row.recipients ?? [];
    if (name === "d3Admin") {
      assert.equal(row.refunds.length, 5);
      assert.deepEqual(planned.map(refund => refund.amount).sort((a, b) => a - b), [15.25, 100]);
      assert.equal(authorizations.length, 2);
      assert.equal(row.refunds.find(refund => refund.status === "WITHDRAWN").terminalByUserId, adminId);
      assert.equal(row.refunds.find(refund => refund.status === "WITHDRAWN").terminalReason, "Synthetic withdrawal");
      const successor = planned.find(refund => refund.amount === 100);
      const replaced = row.refunds.find(refund => refund.id === successor.replacesRefundId);
      assert.equal(replaced.amount, 544.6);
      assert.equal(replaced.status, "SUPERSEDED");
      assert.equal(row.refunds.find(refund => refund.id === replaced.replacesRefundId).recipientBasis, "SALE_CUSTOMER_SNAPSHOT");
    } else if (name === "d3Staff") {
      assert.deepEqual(planned.map(refund => refund.amount).sort((a, b) => a - b), [12.25, 30]);
      assert.equal(authorizations.length, 1);
    } else {
      assert.equal(row.refunds.length, 2);
      assert.equal(planned.length, 1);
      assert.equal(planned[0].amount, 559.85);
      const prior = row.refunds.find(refund => refund.id === planned[0].replacesRefundId);
      assert.equal(prior.status, "SUPERSEDED");
      assert.equal(prior.version, 2);
    }
    for (const authorization of authorizations) {
      const consumers = row.refunds.filter(refund => refund.recipientAuthorizationId === authorization.id);
      assert.equal(consumers.length, 1);
      assert.equal(consumers[0].authorizedPlanIntentId, authorization.planIntentId);
      assert.equal(consumers[0].amount, authorization.amount);
      assert.equal(consumers[0].method, authorization.method);
      assert.equal(consumers[0].recipient, authorization.recipient);
    }
    const operations = row.commands.filter(command => !original.commands.some(prior => prior.id === command.id));
    assert.equal(operations.length, name === "d3Admin" ? 8 : 2);
    assert.equal(new Set(operations.map(command => command.idempotencyKey)).size, operations.length);
    for (const command of operations) {
      const audits = row.audits.filter(audit => audit.afterData?.commandId === command.id);
      assert.equal(audits.length, 1);
      assert.equal(audits[0].userId, name === "d3Staff" ? staffId : adminId);
    }
  }
}

export async function snapshotFinancialBrowserFixtures(db, fixtures) {
  return (await db.query(`SELECT s.id, c."saleId", c.status AS "cancellationStatus", to_jsonb(s) AS settlement,
    (SELECT to_jsonb(sale) FROM "Sale" sale WHERE sale.id=c."saleId") AS sale,
    jsonb_build_object(
      'allocations', (SELECT jsonb_agg(a ORDER BY a.id) FROM "PaymentAllocation" a JOIN "Payment" p ON p.id=a."paymentId" WHERE p."saleId"=c."saleId"),
      'installments', (SELECT jsonb_agg(i ORDER BY i.id) FROM "Installment" i WHERE i."saleId"=c."saleId"),
      'returns', (SELECT jsonb_agg(r ORDER BY r.id) FROM "SaleReturn" r WHERE r."cancellationId"=c.id),
      'stock', (SELECT jsonb_agg(jsonb_build_array(p.id,p."stockQuantity",pb.id,pb."stockQuantity") ORDER BY i.id)
        FROM "SaleItem" i JOIN "Product" p ON p.id=i."productId" LEFT JOIN "ProductBrand" pb ON pb.id=i."productBrandId" WHERE i."saleId"=c."saleId")
    ) AS "originalEvidence",
    (SELECT jsonb_agg(r ORDER BY r.id) FROM "SaleSettlementRevision" r WHERE r."settlementId"=s.id) AS revisions,
    (SELECT jsonb_agg(r ORDER BY r.id) FROM "SaleRefund" r WHERE r."settlementId"=s.id) AS refunds,
    (SELECT COALESCE(sum(r.amount),0)::numeric(12,2)::text FROM "SaleRefund" r
      WHERE r."settlementId"=s.id AND r.status IN ('PLANNED','INITIATED')) AS "reservationTotal",
    (SELECT jsonb_agg(v ORDER BY v.id) FROM "SaleRefundReversal" v JOIN "SaleRefund" r ON r.id=v."refundId" WHERE r."settlementId"=s.id) AS reversals,
    (SELECT jsonb_agg(r ORDER BY r.id) FROM "SaleRefundRecipientAuthorization" r WHERE r."settlementId"=s.id) AS recipients,
    (SELECT jsonb_agg(m ORDER BY m.id) FROM "SaleSettlementCommand" m JOIN "SaleSettlementRevision" r
      ON r.id=m."revisionId" WHERE r."settlementId"=s.id) AS commands,
    (SELECT jsonb_agg(a ORDER BY a.id) FROM "AuditLog" a WHERE a."afterData"->>'settlementId'=s.id
      OR a."afterData"->>'saleId'=c."saleId" OR a."entityId"=c."saleId") AS audits,
    (SELECT jsonb_agg(p ORDER BY p.id) FROM "Payment" p WHERE p."saleId"=c."saleId") AS payments,
    (SELECT jsonb_agg(i ORDER BY i.id) FROM "InventoryMovement" i WHERE i."saleId"=c."saleId") AS inventory
    FROM "SaleCancellationSettlement" s JOIN "SaleCancellation" c ON c.id=s."cancellationId"
    WHERE c."saleId"=ANY($1::text[]) ORDER BY s.id`, [Object.values(fixtures)])).rows;
}
