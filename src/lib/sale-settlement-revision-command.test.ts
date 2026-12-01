import assert from "node:assert/strict";
import { test } from "node:test";
import { approveSettlementInput, proposeSettlementInput, revisionCommandDigest } from "./sale-settlement-revision-command";

const scope = {
  saleId: "sale", cancellationId: "cancellation", settlementId: "settlement",
  revisionId: "revision", expectedVersion: 1, idempotencyKey: "key",
};

test("proposal input requires exact decimal strings and evidence for positive retention", () => {
  const parse = (amount: unknown, reason?: string, reference?: string) => proposeSettlementInput.safeParse({
    ...scope, proposedRetainedAmount: amount, retentionReason: reason, supportingReference: reference,
  });
  for (const amount of [-1, 0, "-1", "1.001", "1e2", "NaN", "Infinity", "10000000000", " 1 "]) {
    assert.equal(parse(amount, "Reason", "Reference").success, false);
  }
  assert.equal(parse("1", " ", "Reference").success, false);
  assert.equal(parse("1", "Reason", " ").success, false);
  assert.equal(parse("1", "Reason", "A".repeat(201)).success, false);
  assert.deepEqual(parse("0").data, { ...scope, proposedRetainedAmount: "0.00", retentionReason: null, supportingReference: null });
  assert.equal(parse("9999999999.99", "Reason", "Reference").success, true);
  assert.equal(approveSettlementInput.safeParse({ ...scope, proposedRetainedAmount: "0" }).success, false);
});

test("normalized proposal and approval digests bind the reviewed scope and operation", () => {
  const proposal = (amount: string, reason: string, ref: string) => proposeSettlementInput.parse({
    ...scope, proposedRetainedAmount: amount, retentionReason: reason, supportingReference: ref,
  });
  const input = proposal("1.00", "Reason", "Ref");
  const digest = revisionCommandDigest("admin", { operation: "PROPOSE", input });
  assert.equal(digest, revisionCommandDigest("admin", { operation: "PROPOSE", input: proposal("01.0", " Reason ", " Ref") }));
  assert.notEqual(digest, revisionCommandDigest("admin2", { operation: "PROPOSE", input }));
  assert.notEqual(digest, revisionCommandDigest("admin", { operation: "PROPOSE", input: proposal("1", "Reason", "Other") }));
  const approval = revisionCommandDigest("admin", { operation: "APPROVE", input: scope });
  assert.notEqual(digest, approval);
  for (const key of ["saleId", "cancellationId", "settlementId", "revisionId", "expectedVersion"] as const) {
    const changed = { ...input, [key]: key === "expectedVersion" ? 2 : "other" };
    assert.notEqual(digest, revisionCommandDigest("admin", { operation: "PROPOSE", input: changed }));
    assert.notEqual(approval, revisionCommandDigest("admin", { operation: "APPROVE", input: changed }));
  }
});
