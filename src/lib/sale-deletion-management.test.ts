import assert from "node:assert/strict";
import { test } from "node:test";
import { readSaleDeletionPlan, saleDeletionRequestDigest, validateSaleDeletionEvidence, type SaleDeletionInput, type SaleDeletionPlan } from "./sale-deletion-management";

const plan: SaleDeletionPlan = {
  saleId: "sale-1", billNumber: "8101", expectedUpdatedAt: "2026-12-24T09:00:00.000Z", reviewDigest: "a".repeat(64),
  status: "PAID", totalAmount: "100.00", advancePayment: "20.00", paymentCount: 1, postedPaymentTotal: "80.00",
  postedPayments: [{ id: "payment-1", amount: "80.00", date: "2026-12-20", method: "CASH" }], advanceNeedsEvidence: true,
  returnCount: 0, settlementCount: 0, commissionSourceCount: 1, inventoryMovementCount: 2, vehicleEventCount: 1,
  unallocatedVerifiedRefundCount: 1, verifiedRefundEvidence: [], blockers: [],
};
const input: SaleDeletionInput = {
  saleId: "sale-1", requestKey: "ba6cc8c1-500c-4f77-8cb0-e2ee5ffdc508", expectedUpdatedAt: plan.expectedUpdatedAt,
  reviewDigest: plan.reviewDigest,
  paymentEvidence: [{ paymentId: "payment-1", kind: "RECONCILED" }],
  advanceEvidence: { kind: "RECONCILED" }, inventoryCorrectionReference: "return-ledger-none-8101",
};

test("sale deletion preserves each posted payment and down-payment disposition without redundant references", () => {
  assert.doesNotThrow(() => validateSaleDeletionEvidence(plan, input));
  assert.throws(() => validateSaleDeletionEvidence(plan, { ...input, paymentEvidence: [] }), /every posted payment/);
  assert.throws(() => validateSaleDeletionEvidence(plan, { ...input, advanceEvidence: undefined }), /down payment/);
});

test("sale deletion rejects duplicate, unrelated or empty payment evidence", () => {
  assert.throws(() => validateSaleDeletionEvidence(plan, { ...input, paymentEvidence: [
    ...input.paymentEvidence, input.paymentEvidence[0],
  ] }), /incomplete or inconsistent/);
  assert.throws(() => validateSaleDeletionEvidence(plan, { ...input, paymentEvidence: [
    { paymentId: "other-payment", kind: "RECONCILED", reference: "cashbook-118" },
  ] }), /incomplete or inconsistent/);
  assert.doesNotThrow(() => validateSaleDeletionEvidence(plan, { ...input, inventoryCorrectionReference: " " }));
});

test("inventory movement evidence is retained from persisted IDs without a manually entered reference", () => {
  const withoutInventory = { ...plan, inventoryMovementCount: 0, returnCount: 0 };
  assert.doesNotThrow(() => validateSaleDeletionEvidence(withoutInventory, {
    ...input,
    inventoryCorrectionReference: "",
  }));
  assert.doesNotThrow(() => validateSaleDeletionEvidence(plan, {
    ...input,
    inventoryCorrectionReference: "",
  }));
});

test("verified refund references are rejected without an obligation-specific allocation", () => {
  assert.throws(() => validateSaleDeletionEvidence(plan, {
    ...input,
    advanceEvidence: { kind: "VERIFIED_REFUND", reference: "not-recorded" },
  }), /without a persisted advance allocation/);
});

const decimal = (value: string) => ({
  toFixed: () => value,
  greaterThan: (other: number) => Number(value) > other,
});

function saleWithRefunds(refunds: Array<Record<string, unknown>>, paymentCount = 2) {
  const now = new Date("2026-12-24T09:00:00.000Z");
  return {
    id: "sale-1", billNumber: "8101", status: "PAID", updatedAt: now, saleDate: now,
    totalAmount: decimal("100.00"), advancePayment: decimal("20.00"),
    identity: { id: "sale-1" }, customer: { id: "customer-1", fullName: "Synthetic customer" },
    customerSnapshot: null, items: [], inventoryMovements: [], vehicleAssociation: null,
    payments: Array.from({ length: paymentCount }, (_, index) => ({
      id: `payment-${index + 1}`, status: "POSTED", paymentDate: now,
      amount: decimal(paymentCount === 2 ? "40.00" : "80.00"), method: "CASH",
      collectionBatchId: null, collectedById: "collector-1", allocations: [],
    })),
    cancellations: [{
      id: "cancellation-1", status: "COMPLETED", updatedAt: now,
      settlement: { id: "settlement-1", status: "COMPLETED", updatedAt: now, reservationEpoch: BigInt(0),
        currentApprovedRevisionId: null, refunds },
      productReturn: null,
    }],
  };
}

async function readSyntheticPlan(sale: ReturnType<typeof saleWithRefunds>) {
  const tx = { sale: { findUnique: async () => sale } };
  return readSaleDeletionPlan(tx as never, "sale-1");
}

test("a sale with no refund records has no refund disposition evidence", async () => {
  const plan = await readSyntheticPlan(saleWithRefunds([]));
  assert.deepEqual(plan?.verifiedRefundEvidence, []);
  assert.equal(plan?.unallocatedVerifiedRefundCount, 0);
  assert.equal(plan?.postedPayments.length, 2);
  assert.equal(plan?.advanceNeedsEvidence, true);
  assert.match(plan!.blockers.join(" "), /persisted reconciliation evidence.*each payment/);
  assert.match(plan!.blockers.join(" "), /persisted reconciliation evidence.*advance/);
  assert.throws(() => validateSaleDeletionEvidence(plan!, {
    ...input,
    paymentEvidence: [
      { paymentId: "payment-1", kind: "RECONCILED" },
      { paymentId: "payment-2", kind: "RECONCILED" },
    ],
    advanceEvidence: { kind: "RECONCILED" },
  }), /persisted reconciliation evidence/);
});

test("completed paid refunds are not offered without a payment or down-payment allocation", async () => {
  const paidAt = new Date("2026-12-23T10:00:00.000Z");
  const plan = await readSyntheticPlan(saleWithRefunds([
    { id: "eligible-refund", status: "PAID", amount: decimal("20.00"), reference: "refund-20", paidAt,
      confirmedByUserId: "admin-1", reversals: [] },
    { id: "pending-refund", status: "PLANNED", amount: decimal("20.00"), reference: "pending-20", paidAt: null,
      confirmedByUserId: null, reversals: [] },
    { id: "unconfirmed-refund", status: "PAID", amount: decimal("20.00"), reference: "unconfirmed-20", paidAt,
      confirmedByUserId: null, reversals: [] },
    { id: "reversed-refund", status: "PAID", amount: decimal("20.00"), reference: "reversed-20", paidAt,
      confirmedByUserId: "admin-1", reversals: [{ id: "reversal-1" }] },
    { id: "blank-reference-refund", status: "PAID", amount: decimal("20.00"), reference: "  ", paidAt,
      confirmedByUserId: "admin-1", reversals: [] },
  ]));

  assert.deepEqual(plan?.verifiedRefundEvidence, [{ refundId: "eligible-refund", reference: "refund-20", amount: "20.00" }]);
  assert.equal(plan?.unallocatedVerifiedRefundCount, 1);
  assert.equal(plan?.postedPayments.length, 2);
  assert.equal(plan?.advanceNeedsEvidence, true);
  assert.match(plan!.blockers.join(" "), /persisted reconciliation evidence/);
  assert.throws(() => validateSaleDeletionEvidence(plan!, {
    ...input,
    paymentEvidence: [
      { paymentId: "payment-1", kind: "RECONCILED" },
      { paymentId: "payment-2", kind: "RECONCILED" },
    ],
    advanceEvidence: { kind: "RECONCILED" },
  }), /persisted reconciliation evidence/);
  assert.throws(() => validateSaleDeletionEvidence(plan!, {
    ...input,
    paymentEvidence: [
      { paymentId: "payment-1", kind: "VERIFIED_REFUND", reference: "refund-20" },
      { paymentId: "payment-2", kind: "RECONCILED" },
    ],
    advanceEvidence: { kind: "RECONCILED" },
  }), /without a persisted payment allocation/);
  assert.throws(() => validateSaleDeletionEvidence(plan!, {
    ...input,
    paymentEvidence: [
      { paymentId: "payment-1", kind: "VERIFIED_REFUND", reference: "refund-20" },
      { paymentId: "payment-2", kind: "VERIFIED_REFUND", reference: "refund-20" },
    ],
    advanceEvidence: { kind: "VERIFIED_REFUND", reference: "refund-20" },
  }), /without a persisted payment allocation/);
  assert.throws(() => validateSaleDeletionEvidence(plan!, {
    ...input,
    paymentEvidence: [
      { paymentId: "payment-1", kind: "RECONCILED" },
      { paymentId: "payment-2", kind: "RECONCILED" },
    ],
    advanceEvidence: { kind: "VERIFIED_REFUND", reference: "refund-20" },
  }), /without a persisted advance allocation/);
});

test("pending or reversed refunds leave only the reconciled disposition available", async () => {
  const plan = await readSyntheticPlan(saleWithRefunds([
    { id: "pending-refund", status: "PLANNED", amount: decimal("20.00"), reference: "pending-20", paidAt: null,
      confirmedByUserId: null, reversals: [] },
    { id: "reversed-refund", status: "PAID", amount: decimal("20.00"), reference: "reversed-20", paidAt: new Date(),
      confirmedByUserId: "admin-1", reversals: [{ id: "reversal-1" }] },
  ]));

  assert.deepEqual(plan?.verifiedRefundEvidence, []);
  assert.equal(plan?.unallocatedVerifiedRefundCount, 0);
  assert.throws(() => validateSaleDeletionEvidence(plan!, {
    ...input,
    paymentEvidence: [{ paymentId: "payment-1", kind: "VERIFIED_REFUND", reference: "pending-20" },
      { paymentId: "payment-2", kind: "RECONCILED" }],
    advanceEvidence: { kind: "RECONCILED" },
  }), /without a persisted payment allocation/);
});

test("deletion reason is optional and blank reason has the same normalized replay identity", () => {
  assert.equal(saleDeletionRequestDigest("admin-1", { ...input, reason: undefined }),
    saleDeletionRequestDigest("admin-1", { ...input, reason: "" }));
});

test("active cancellation, unsettled settlement or incomplete return blocks deletion", () => {
  assert.throws(() => validateSaleDeletionEvidence({ ...plan, blockers: ["Complete the return workflow."] }, input), /Complete the return workflow/);
});

test("deletion replay digest binds actor, identity, review and every evidence reference", () => {
  const first = saleDeletionRequestDigest("staff-1", input);
  assert.equal(first, saleDeletionRequestDigest("staff-1", { ...input, paymentEvidence: [...input.paymentEvidence].reverse() }));
  assert.equal(first, saleDeletionRequestDigest("staff-1", {
    ...input,
    paymentEvidence: input.paymentEvidence.map(row => ({ kind: row.kind, paymentId: row.paymentId, reference: row.reference })),
    advanceEvidence: input.advanceEvidence && { reference: input.advanceEvidence.reference, kind: input.advanceEvidence.kind },
  }));
  assert.notEqual(first, saleDeletionRequestDigest("admin-1", input));
  assert.notEqual(first, saleDeletionRequestDigest("staff-1", { ...input, inventoryCorrectionReference: "different-ledger" }));
  assert.notEqual(first, saleDeletionRequestDigest("staff-1", { ...input, reviewDigest: "b".repeat(64) }));
});
