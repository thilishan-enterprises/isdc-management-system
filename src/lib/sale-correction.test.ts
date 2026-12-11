import assert from "node:assert/strict";
import test from "node:test";
import {
  calculateCorrectedSaleTotal,
  calculateCorrectionFinancialImpact,
  planCorrectedInstallments,
  planInventoryQuantityDelta,
  saleCorrectionCents,
} from "./sale-correction";

test("calculates corrected product totals using exact cents", () => {
  assert.equal(calculateCorrectedSaleTotal([
    { productId: "a", productBrandId: "a1", quantity: 2, unitPrice: "50000.25" },
    { productId: "b", productBrandId: null, quantity: 1, unitPrice: "9999.50" },
  ]), "110000.00");
  assert.throws(() => calculateCorrectedSaleTotal([
    { productId: "a", productBrandId: null, quantity: 1, unitPrice: "1.00" },
    { productId: "a", productBrandId: null, quantity: 1, unitPrice: "2.00" },
  ]), /only once/);
  assert.throws(() => saleCorrectionCents("1.001"), /valid amount/);
});

test("price decrease and increase retain gross receipts and calculate remaining obligation", () => {
  const decrease = calculateCorrectionFinancialImpact({ currentTotal: "120000.00", proposedTotal: "110000.00",
    advance: "20000.00", payments: [{ amount: "30000.00", status: "POSTED" }] });
  assert.equal(decrease.grossReceived, "50000.00");
  assert.equal(decrease.proposedOutstanding, "60000.00");
  assert.equal(decrease.overpayment, "0.00");
  assert.equal(decrease.blockedByOverpayment, false);

  const increase = calculateCorrectionFinancialImpact({ currentTotal: "120000.00", proposedTotal: "140000.00",
    advance: "20000.00", payments: [{ amount: "30000.00", status: "POSTED" }] });
  assert.equal(increase.proposedOutstanding, "90000.00");
});

test("blocks a corrected total below posted gross receipts with the exact excess", () => {
  const result = calculateCorrectionFinancialImpact({ currentTotal: "120000.00", proposedTotal: "40000.00",
    advance: "20000.00", payments: [{ amount: "30000.00", status: "POSTED" }, { amount: "5000.00", status: "VOIDED" }] });
  assert.equal(result.grossReceived, "50000.00");
  assert.equal(result.overpayment, "10000.00");
  assert.equal(result.blockedByOverpayment, true);
});

test("reconciles quantity differences incrementally by product and brand identity", () => {
  const result = planInventoryQuantityDelta({
    current: [{ productId: "a", productBrandId: "red", quantity: 2, stockDeducted: true }],
    proposed: [{ productId: "a", productBrandId: "red", quantity: 3 }, { productId: "b", productBrandId: null, quantity: 1 }],
  });
  assert.deepEqual(result.map(({ productId, productBrandId, issueDelta }) => ({ productId, productBrandId, issueDelta })), [
    { productId: "a", productBrandId: "red", issueDelta: 1 },
    { productId: "b", productBrandId: null, issueDelta: 1 },
  ]);
});

test("preserves unissued deferred-inventory lines and flags quantity or identity changes", () => {
  const unchanged = planInventoryQuantityDelta({
    current: [{ productId: "a", productBrandId: null, quantity: 2, stockDeducted: false }],
    proposed: [{ productId: "a", productBrandId: null, quantity: 2 }],
  });
  assert.deepEqual(unchanged, []);

  const changed = planInventoryQuantityDelta({
    current: [{ productId: "a", productBrandId: null, quantity: 2, stockDeducted: false }],
    proposed: [{ productId: "a", productBrandId: null, quantity: 3 }],
  });
  assert.equal(changed[0].deferredStateConflict, true);
});

test("rebuilds exact remaining schedule totals and clamps month ends from the original anchor", () => {
  const installments = planCorrectedInstallments({
    currentInstallments: [{ installmentNumber: 1 }, { installmentNumber: 2 }],
    outstanding: "70000.00",
    monthlyAmount: "15000.00",
    firstDueDate: "2027-01-31",
  });
  assert.deepEqual(installments.map(row => [row.installmentNumber, row.dueDate, row.scheduledAmount]), [
    [3, "2027-01-31", "15000.00"],
    [4, "2027-02-28", "15000.00"],
    [5, "2027-03-31", "15000.00"],
    [6, "2027-04-30", "15000.00"],
    [7, "2027-05-31", "10000.00"],
  ]);
  assert.equal(planCorrectedInstallments({ currentInstallments: [], outstanding: "0.00",
    monthlyAmount: "15000.00", firstDueDate: "2027-01-31" }).length, 0);
});
