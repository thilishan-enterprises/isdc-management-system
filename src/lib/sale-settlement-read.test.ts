import assert from "node:assert/strict";
import { test } from "node:test";
import { hasExplicitSettlementProposal, proposeSettlementInput, revisionCommandDigest } from "./sale-settlement-revision-command";
import { summarizeSettlementRefunds } from "./sale-settlement-refund-summary";
import { settlementOperations } from "./sale-settlement-capabilities";
import type { SettlementRevisionDetails } from "./sale-settlement-details";

const current: SettlementRevisionDetails = {
  id: "original", number: 1, version: 3, predecessorId: null, predecessorVersion: null,
  status: "APPROVED", currentApproved: true, captured: { advance: "10.00", gross: "10.00", posted: "0.00" },
  capturedBy: "test-admin", capturedAt: "2026-01-01T00:00:00.000Z", reconciliation: "MATCH",
  amendment: null, discard: null, proposal: null, approval: null,
};
const operational = {
  admin: true, eligible: true, parentDraft: true, state: "APPROVED" as const, current, draft: null,
  refundHistoryBlocked: false, execution: false, accounting: true, hasCapacity: true,
  hasHistory: true, validLive: true, parentMatchesLive: true,
};

test("STAFF can plan refunds while ADMIN-only and future operations stay blocked", () => {
  const admin = settlementOperations(operational);
  const staff = settlementOperations({ ...operational, admin: false });
  assert.equal(staff.createRefundPlan.allowed, true);
  assert.deepEqual(staff.authorizeRecipient.reasons, ["ROLE_RESTRICTED"]);
  assert.equal(admin.authorizeRecipient.allowed, true);
  assert.deepEqual(admin.verifyBankDestination.reasons, ["NOT_IMPLEMENTED"]);
  assert.deepEqual(admin.permanentlyDelete.reasons, ["NOT_IMPLEMENTED"]);
  assert.deepEqual(settlementOperations({ ...operational, hasCapacity: false }).createRefundPlan.reasons, ["NO_AVAILABLE_CAPACITY"]);
  assert.equal(settlementOperations({ ...operational, hasCapacity: false }).authorizeRecipient.allowed, true);
});

test("amendment freeze uses draft reconciliation and preserves safe stale discard", () => {
  const draft: SettlementRevisionDetails = { ...current, id: "amendment", number: 2, version: 1, status: "DRAFT",
    currentApproved: false, predecessorId: current.id, predecessorVersion: current.version, reconciliation: "STALE" };
  const operations = settlementOperations({ ...operational, draft });
  assert.deepEqual(operations.createRefundPlan.reasons, ["OPEN_AMENDMENT"]);
  assert.equal(operations.proposeAmendment.allowed, false);
  assert.deepEqual(operations.approveAmendment.reasons, ["STALE_FINANCIAL_EVIDENCE", "MISSING_EXPLICIT_PROPOSAL"]);
  assert.equal(operations.discardAmendment.allowed, true);
  assert.equal(operations.discardAmendment.review?.predecessorVersion, 3);
  assert.ok(settlementOperations({ ...operational, execution: true }).openAmendment.reasons.includes("REFUND_EXECUTION"));
});

test("neutral defaults require matching durable proposal evidence", () => {
  const scope = { saleId: "sale", cancellationId: "cancel", settlementId: "settlement", revisionId: "revision" };
  const proposal = { actorId: "admin", proposedRetainedAmount: "0.00", retentionReason: null, supportingReference: null };
  const input = proposeSettlementInput.parse({ ...scope, expectedVersion: 1, idempotencyKey: "key", proposedRetainedAmount: "0" });
  const command = { actorId: "admin", expectedVersion: 1, resultVersion: 2,
    payloadDigest: revisionCommandDigest("admin", { operation: "PROPOSE", input }) };
  assert.equal(hasExplicitSettlementProposal(scope, 1, proposal, []), false);
  assert.equal(hasExplicitSettlementProposal(scope, 2, proposal, [command]), true);
  assert.equal(hasExplicitSettlementProposal(scope, 3, proposal, [command]), false);
  assert.equal(hasExplicitSettlementProposal(scope, 2, proposal, [command, command]), false);
  assert.equal(hasExplicitSettlementProposal(scope, 2, { ...proposal, supportingReference: "altered" }, [command]), false);
});

test("refund summary serializes exact historical and approved obligations", () => {
  const confirmed = { initiatedAt: true, paidAt: true, confirmedByUserId: "admin" };
  assert.deepEqual(summarizeSettlementRefunds("100.00", "20.01", [
    { id: "1", status: "PARTIALLY_REVERSED", amount: "20.20", ...confirmed, reversals: [{ id: "r1", amount: "4.01" }] },
    { id: "2", status: "REVERSED", amount: "2.09", ...confirmed, reversals: [{ id: "r2", amount: "2.09" }] },
    { id: "3", status: "PLANNED", amount: "3.01", reversals: [] },
  ]), { disbursed: "22.29", reversed: "6.10", netRefunded: "16.19", reserved: "3.01", remaining: "63.80", unreserved: "60.79", unclearedRecovery: "0.00", operationalAvailable: "60.79" });
  assert.throws(() => summarizeSettlementRefunds("1", "0", [
    { id: "1", status: "REVERSED", amount: "1", ...confirmed, reversals: [] },
  ]), /INCONSISTENT_FINANCIAL_EVIDENCE/);
});
