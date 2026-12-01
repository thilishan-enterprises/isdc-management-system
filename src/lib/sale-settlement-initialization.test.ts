import assert from "node:assert/strict";
import { test } from "node:test";
import { canonicalSettlementEvidence } from "./sale-settlement-evidence";
import {
  canInitializeSettlement,
  initializeSettlementDigest,
  initializeSettlementInput,
  matchesInitializationReplay,
  reconcileSettlementEvidence,
} from "./sale-settlement-initialization";

const input = { saleId: "sale", cancellationId: "cancel", settlementId: "settlement", idempotencyKey: "key", expectedVersion: null };

test("INITIALIZE command binds actor, entities and the no-prior-version contract", () => {
  const digest = initializeSettlementDigest("actor", input);
  assert.equal(digest, initializeSettlementDigest("actor", { ...input, idempotencyKey: "other" }));
  assert.equal(digest, initializeSettlementDigest("actor", initializeSettlementInput.parse({ ...input, saleId: " sale " })));
  assert.notEqual(digest, initializeSettlementDigest("other", input));
  for (const key of ["saleId", "cancellationId", "settlementId"] as const) {
    assert.notEqual(digest, initializeSettlementDigest("actor", { ...input, [key]: "other" }));
  }
  assert.notEqual(digest, initializeSettlementDigest("actor", { ...input, expectedVersion: 1 }));
  assert.equal(initializeSettlementInput.safeParse({ ...input, expectedVersion: 0 }).success, false);
  assert.equal(initializeSettlementInput.safeParse({ ...input, actorId: "actor" }).success, false);
  const command = {
    operation: "INITIALIZE", actorId: "actor", expectedVersion: null, resultVersion: 1,
    payloadDigest: digest, revision: { settlementId: input.settlementId, revisionNumber: 1 },
  };
  assert.equal(matchesInitializationReplay(command, "actor", input), true);
  assert.equal(matchesInitializationReplay({ ...command, operation: "APPROVE" }, "actor", input), false);
  assert.equal(matchesInitializationReplay(command, "actor", { ...input, expectedVersion: 1 }), false);
  assert.equal(matchesInitializationReplay(command, "other", input), false);
  assert.equal(matchesInitializationReplay(command, "actor", { ...input, cancellationId: "other" }), false);
});

test("only neutral draft parents without historical financial decisions or refunds are eligible", () => {
  const parent = {
    status: "DRAFT", approvedRetainedAmount: "0", retentionReason: null,
    retentionApprovedByUserId: null, retentionApprovedAt: null, completedByUserId: null,
    completedAt: null, currentApprovedRevisionId: null, _count: { refunds: 0 },
  };
  assert.equal(canInitializeSettlement(parent), true);
  for (const change of [
    { status: "COMPLETED" }, { approvedRetainedAmount: "1" }, { retentionReason: "old" },
    { retentionApprovedByUserId: "actor" }, { retentionApprovedAt: new Date() },
    { completedByUserId: "actor" }, { completedAt: new Date() },
    { currentApprovedRevisionId: "revision" }, { _count: { refunds: 1 } },
  ]) assert.equal(canInitializeSettlement({ ...parent, ...change }), false);
});

test("reconciliation detects changed evidence even when exact gross is unchanged", () => {
  const original = canonicalSettlementEvidence("sale", "5", [{ id: "p1", amount: "10" }, { id: "p2", amount: "20" }]);
  const captured = {
    financialEvidence: original.evidence, financialDigest: original.digest,
    advanceSnapshot: "5", postedSnapshot: "30", grossSnapshot: "35",
  };
  assert.deepEqual(reconcileSettlementEvidence(captured, original), { status: "MATCH" });
  for (const [advance, payments] of [
    ["6", [{ id: "p1", amount: "9" }, { id: "p2", amount: "20" }]],
    ["5", [{ id: "p3", amount: "10" }, { id: "p2", amount: "20" }]],
    ["5", [{ id: "p1", amount: "11" }, { id: "p2", amount: "19" }]],
    ["5", [{ id: "p1", amount: "10" }]],
    ["5", [...original.evidence.payments, { id: "p3", amount: "1" }]],
  ] as const) {
    assert.deepEqual(reconcileSettlementEvidence(captured, canonicalSettlementEvidence("sale", advance, payments)), { status: "STALE" });
  }
  for (const change of [
    { postedSnapshot: "30.001" }, { grossSnapshot: "34" }, { financialDigest: "invalid" },
    { financialEvidence: { ...original.evidence, version: 2 } },
    { financialEvidence: { ...original.evidence, payments: [...original.evidence.payments, original.evidence.payments[0]] } },
  ]) assert.deepEqual(reconcileSettlementEvidence({ ...captured, ...change }, original), { status: "INVALID" });
});
