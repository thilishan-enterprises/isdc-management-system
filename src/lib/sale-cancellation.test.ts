import assert from "node:assert/strict";
import test from "node:test";
import {
  isCancellationEligibleSaleStatus,
  isSafeToAbandonCancellation,
  MAX_CANCELLATION_REASON_LENGTH,
  normalizeCancellationReason,
} from "./sale-cancellation";

test("cancellation reasons are trimmed and bounded", () => {
  assert.equal(normalizeCancellationReason("  Customer request  "), "Customer request");
  assert.equal(normalizeCancellationReason("   "), null);
  assert.equal(normalizeCancellationReason("x".repeat(MAX_CANCELLATION_REASON_LENGTH + 1)), null);
});

test("only ACTIVE and PAID sales are cancellation eligible", () => {
  assert.equal(isCancellationEligibleSaleStatus("ACTIVE"), true);
  assert.equal(isCancellationEligibleSaleStatus("PAID"), true);
  assert.equal(isCancellationEligibleSaleStatus("CANCELLED"), false);
  assert.equal(isCancellationEligibleSaleStatus("WRITTEN_OFF"), false);
});

test("abandonment rejects irreversible financial or inventory work", () => {
  const empty = { settlement: null, productReturn: null, restorativeMovementCount: 0 };
  assert.equal(isSafeToAbandonCancellation(empty), true);
  assert.equal(isSafeToAbandonCancellation({ ...empty, settlement: { refunds: [{}] } }), false);
  assert.equal(isSafeToAbandonCancellation({ ...empty, productReturn: { dispositions: [{}] } }), false);
  assert.equal(isSafeToAbandonCancellation({ ...empty, productReturn: { dispositions: [], confirmedPlans: [{}] } }), false);
  assert.equal(isSafeToAbandonCancellation({ ...empty, productReturn: { dispositions: [], receipts: [{}] } }), false);
  assert.equal(isSafeToAbandonCancellation({ ...empty, productReturn: { dispositions: [], inspections: [{}] } }), false);
  assert.equal(isSafeToAbandonCancellation({ ...empty, restorativeMovementCount: 1 }), false);
});
