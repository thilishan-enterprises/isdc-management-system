import assert from "node:assert/strict";
import test from "node:test";
import {
  amendmentDigest, amendmentReplay, approveAmendmentInput, classifyAmendmentGuard, discardAmendmentInput,
  hasHistoricalRefundExecution, openAmendmentInput, proposeAmendmentInput,
} from "./sale-settlement-amendment-command";
import { revisionCommandDigest } from "./sale-settlement-revision-command";

const base = { saleId: "sale", cancellationId: "cancel", settlementId: "settlement", currentApprovedRevisionId: "approved",
  expectedApprovedRevisionVersion: 3, idempotencyKey: "key" };
const target = { ...base, revisionId: "amendment", expectedVersion: 1 };

test("amendment commands validate reviewed versions, exact retention, strict fields and required reasons", () => {
  assert.equal(openAmendmentInput.parse({ ...base, amendmentReason: "  reason " }).amendmentReason, "reason");
  assert.equal(openAmendmentInput.safeParse({ ...base, amendmentReason: " " }).success, false);
  assert.equal(discardAmendmentInput.safeParse({ ...target, discardReason: " " }).success, false);
  assert.equal(approveAmendmentInput.safeParse({ ...target, expectedVersion: 0 }).success, false);
  assert.equal(approveAmendmentInput.safeParse({ ...target, expectedApprovedRevisionVersion: 1.5 }).success, false);
  assert.equal(approveAmendmentInput.safeParse({ ...target, proposedRetainedAmount: "5" }).success, false);
  const proposal = { ...target, proposedRetainedAmount: "5.1", retentionReason: "Reason", supportingReference: "Reference" };
  assert.equal(proposeAmendmentInput.parse(proposal).proposedRetainedAmount, "5.10");
  for (const change of [{ proposedRetainedAmount: "5.101" }, { proposedRetainedAmount: "1e2" },
    { proposedRetainedAmount: "-1" }, { retentionReason: " " }, { supportingReference: null }, { actorId: "forged" }]) {
    assert.equal(proposeAmendmentInput.safeParse({ ...proposal, ...change }).success, false);
  }
  assert.equal(proposeAmendmentInput.safeParse({ ...target, proposedRetainedAmount: "0.00" }).success, true);
});

test("opening digest and replay bind scope, reasons, actor, and immutable predecessor", () => {
  const command = { operation: "OPEN_AMENDMENT" as const, input: openAmendmentInput.parse({ ...base, amendmentReason: "reason" }) };
  const stored = { operation: command.operation, actorId: "admin", revisionId: "draft", predecessorRevisionId: "approved",
    settlementId: "settlement", expectedVersion: 3, resultVersion: 1, payloadDigest: amendmentDigest("admin", command) };
  const lineage = { id: "draft", predecessorId: "approved", revisionNumber: 4 };
  assert.deepEqual(amendmentReplay("admin", command, stored, lineage), { success: true, revisionId: "draft", version: 1,
    predecessorRevisionId: "approved", predecessorVersion: 3, replayed: true });
  assert.equal(amendmentReplay("other", command, stored, lineage), null);
  for (const change of [{ amendmentReason: "other" }, { saleId: "other" }, { cancellationId: "other" },
    { settlementId: "other" }, { expectedApprovedRevisionVersion: 4 }, { currentApprovedRevisionId: "other" }]) {
    assert.equal(amendmentReplay("admin", { ...command, input: { ...command.input, ...change } }, stored, lineage), null);
  }
  assert.equal(amendmentReplay("admin", command, stored, { ...lineage, predecessorId: "other" }), null);
});

test("amendment proposal digest retains the database-compatible explicit proposal format", () => {
  const input = proposeAmendmentInput.parse({ ...target, proposedRetainedAmount: "0" });
  const command = { operation: "PROPOSE" as const, input };
  assert.equal(amendmentDigest("admin", command), revisionCommandDigest("admin", command));
  const stored = { operation: "PROPOSE", actorId: "admin", revisionId: "amendment", predecessorRevisionId: null,
    settlementId: null, expectedVersion: 1, resultVersion: 2, payloadDigest: amendmentDigest("admin", command) };
  const lineage = { id: "amendment", predecessorId: "approved", revisionNumber: 2 };
  assert.equal(amendmentReplay("admin", command, stored, lineage)?.version, 2);
  assert.equal(amendmentReplay("admin", command, { ...stored, resultVersion: 3 }, lineage), null);
});

test("historical failed or reversed refunds block amendments even without a net disbursement", () => {
  const refund = { status: "PLANNED", initiatedAt: null, paidAt: null, confirmedByUserId: null, failedAt: null,
    failureReason: null, reference: null, reversals: [] };
  for (const status of ["PLANNED", "WITHDRAWN", "SUPERSEDED"]) {
    assert.equal(hasHistoricalRefundExecution({ ...refund, status }), false);
  }
  for (const status of ["INITIATED", "PAID", "REVERSED", "PARTIALLY_REVERSED", "FAILED"]) {
    assert.equal(hasHistoricalRefundExecution({ ...refund, status }), true);
  }
  assert.equal(hasHistoricalRefundExecution({ ...refund, initiatedAt: new Date(0) }), true);
  assert.equal(hasHistoricalRefundExecution({ ...refund, reversals: [{}] }), true);
});

test("amendment database errors require a recognized native code and exact guard text", () => {
  const originalMessage = "Refund execution or ambiguous history prevents amendment";
  assert.equal(classifyAmendmentGuard({ originalCode: "23514", originalMessage }), "REFUND_EXECUTION");
  assert.equal(classifyAmendmentGuard({ originalCode: "23514", originalMessage: "Amendment approval requires the reviewed proposal command" }), "INVALID_PROPOSAL");
  assert.equal(classifyAmendmentGuard({ originalCode: "40001", originalMessage }), null);
  assert.equal(classifyAmendmentGuard({ originalCode: "23514", originalMessage: "Independent constraint" }), null);
});
