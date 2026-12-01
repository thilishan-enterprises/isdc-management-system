import assert from "node:assert/strict";
import test from "node:test";
import { refundIntent, refundTerms, reservationAfterWithdrawal, validateRefundAmount, validateRetention,
  type RefundFields } from "./financial-settlement-form";
import type { SettlementRecipientAuthorization } from "./sale-settlement-details";

test("refund previews use exact ordinary and replacement capacities", () => {
  assert.deepEqual(validateRefundAmount("100", "520.00"), { amount: "100.00", remaining: "420.00", error: null });
  const capacity = reservationAfterWithdrawal("520.00", "30.05");
  assert.equal(capacity, "550.05");
  assert.equal(validateRefundAmount("550.05", capacity).remaining, "0.00");
  assert.ok(validateRefundAmount("550.06", capacity).error);
  for (const value of ["0", "-1", "0.001", "1e2", "1,000", " 1", "10000000000", ""]) assert.ok(validateRefundAmount(value).error);
});

test("uncertain retries keep the exact payload and authorization intent; changed terms get fresh identities", () => {
  let sequence = 0;
  const id = () => String(++sequence);
  const payload = { revision: "approved", amount: "15.30", method: "CASH", recipient: "Synthetic name" };
  const first = refundIntent(null, payload, true, id);
  assert.equal(refundIntent(first, { ...payload }, true, id), first);
  for (const change of [{ amount: "15.31" }, { method: "BANK_TRANSFER" }, { recipient: "Other" }, { revision: "next" }]) {
    const changed = refundIntent(first, { ...payload, ...change }, true, id);
    assert.notEqual(changed.key, first.key);
    assert.notEqual(changed.planIntentId, first.planIntentId);
  }
});

test("recipient use follows operation capabilities and rejects changed authorized terms", () => {
  const allowed = { allowed: true, reasons: [], review: null };
  const blocked = { ...allowed, allowed: false };
  const authorization: SettlementRecipientAuthorization = {
    id: "match", planIntentId: "intent", approvedRevisionId: "approved", settlementId: "settlement",
    amount: "10.25", method: "BANK_TRANSFER", recipientDisplay: "Recipient", reason: "Reason", authorizedBy: "admin",
    authorizedAt: "2026-01-01", consumingRefundId: null, consumed: false, currentApproval: true,
    useForNewPlan: allowed, useForReplacement: blocked,
  };
  const fields: RefundFields = { amount: "10.25", method: "BANK_TRANSFER", purpose: "Synthetic", recipient: "match", reason: "Synthetic", name: "" };
  const details = { refunds: { disbursed: "0.00", reversed: "0.00", netRefunded: "0.00", reserved: "0.00", remaining: "20.00", unreserved: "20.00", unclearedRecovery: "0.00", operationalAvailable: "20.00" },
    originalRefundRecipient: null,
    recipientAuthorizations: [authorization, { ...authorization, id: "consumed", planIntentId: null, consumed: true },
      { ...authorization, id: "prior", currentApproval: false, useForNewPlan: blocked }] };
  assert.deepEqual(refundTerms(details, "createRefundPlan", undefined, fields).options.map(record => record.id), ["match"]);
  assert.deepEqual(refundTerms(details, "createRefundPlan", undefined, fields).errors, {});
  assert.ok(refundTerms(details, "createRefundPlan", undefined, { ...fields, recipient: "original" }).errors.recipient);
  assert.ok(refundTerms(details, "createRefundPlan", undefined, { ...fields, amount: "10.26" }).errors.recipient);
  assert.ok(refundTerms(details, "createRefundPlan", undefined, { ...fields, method: "CASH" }).errors.recipient);
  assert.ok(refundTerms(details, "replaceRefund", { maximumReplacementAmount: "20.00" }, fields).errors.recipient);
});

test("retention preview and payload preserve exact decimals at the supported boundary", () => {
  assert.equal(validateRetention({ amount: "9999999999.98", reason: " evidence ", reference: " ref " }, "9999999999.99").obligation, "0.01");
  assert.deepEqual(validateRetention({ amount: "0", reason: "", reference: "" }, "1.01").proposal,
    { proposedRetainedAmount: "0.00", retentionReason: null, supportingReference: null });
  for (const amount of ["01e2", "-1", "1.001", "10000000000", " 1", "1.02"]) {
    assert.ok(validateRetention({ amount, reason: "reason", reference: "reference" }, "1.01").errors.amount);
  }
  const invalid = validateRetention({ amount: "1", reason: " ", reference: "" }, "1.01");
  assert.ok(invalid.errors.reason && invalid.errors.reference);
  assert.equal(invalid.proposal, null);
});
