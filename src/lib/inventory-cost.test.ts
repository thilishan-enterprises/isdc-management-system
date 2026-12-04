import assert from "node:assert/strict";
import test from "node:test";
import { averageCost, averageValue, changeCost, declaredInventoryTotal, isBelowAverage, purchaseCost, restoredCost, unitCost } from "./inventory-cost";

test("opening, receipts, issues, returns and depletion conserve weighted inventory cost", () => {
  const opening = changeCost({ stockQuantity: 0, knownInventoryCost: "0", inventoryCostKnown: true },
    10, purchaseCost(unitCost("85000"), 10), "OPENING");
  assert.equal(opening.balance.knownInventoryCost, "850000.00");
  const firstReceipt = changeCost(opening.balance, 5, "475000", "PURCHASE");
  assert.equal(firstReceipt.balance.knownInventoryCost, "1325000.00");
  assert.equal(averageCost(firstReceipt.balance), "88333.333333");
  const sale = changeCost(firstReceipt.balance, -3, null, "AVERAGE");
  assert.equal(sale.evidence.movementCost, "265000.00");
  assert.equal(sale.balance.knownInventoryCost, "1060000.00");
  const nextReceipt = changeCost(sale.balance, 8, "800000", "PURCHASE");
  assert.equal(averageCost(nextReceipt.balance), "93000.000000");
  const returned = changeCost(nextReceipt.balance, 3, restoredCost("265000", 3, 0, 3), "ORIGINAL_SALE");
  assert.equal(averageCost(returned.balance), "92391.304348");
  const depleted = changeCost(returned.balance, -23, null, "AVERAGE");
  assert.equal(depleted.balance.knownInventoryCost, "0.00");
  assert.equal(averageCost(changeCost(depleted.balance, 4, "440000", "PURCHASE").balance), "110000.000000");
});

test("cumulative return allocations restore the exact immutable issue value", () => {
  assert.deepEqual([0, 1, 2].map(prior => restoredCost("0.01", 3, prior, 1)), ["0.00", "0.01", "0.00"]);
  assert.throws(() => restoredCost("0.01", 3, 3, 1), RangeError);
});

test("unknown historical returns retain the known subtotal without inventing a complete valuation", () => {
  const returned = changeCost({ stockQuantity: 4, knownInventoryCost: "440000", inventoryCostKnown: true }, 1, null, "UNKNOWN");
  assert.equal(averageCost(returned.balance), null);
  assert.equal(returned.balance.knownInventoryCost, "440000.00");
  const sale = changeCost(returned.balance, -1, null, "AVERAGE");
  assert.equal(sale.evidence.movementCost, null);
  assert.equal(sale.balance.knownInventoryCost, "352000.00");
});

test("buying cost rejects partial decimals, scientific notation and values outside the supported range", () => {
  for (const value of ["0", "-1", "1e2", "1.001", "12345678901", "Infinity", ""]) {
    assert.throws(() => unitCost(value), RangeError);
  }
  assert.equal(unitCost("9999999999.99").toFixed(2), "9999999999.99");
  assert.equal(declaredInventoryTotal("100000000000.25").toFixed(2), "100000000000.25");
  assert.throws(() => declaredInventoryTotal("10000000000000000000000"), RangeError);
});

test("a declared stock correction adds cost while a decrease withdraws the current average", () => {
  const initial = { stockQuantity: 10, knownInventoryCost: "850000", inventoryCostKnown: true };
  const corrected = changeCost(initial, 2, purchaseCost("90000", 2), "CORRECTION");
  assert.equal(corrected.balance.knownInventoryCost, "1030000.00");
  assert.equal(changeCost(corrected.balance, -3, null, "AVERAGE").evidence.movementCost, "257500.00");
  assert.equal(averageValue(initial.knownInventoryCost, initial.stockQuantity, 20), "1700000.00");
  assert.equal(isBelowAverage("84999.99", initial), true);
  assert.equal(isBelowAverage("85000", initial), false);
});

test("rounding conserves large supported totals across independent stock pools", () => {
  const opening = changeCost({ stockQuantity: 0, knownInventoryCost: "0", inventoryCostKnown: true },
    2147483647, purchaseCost("9999999999.99", 2147483647), "OPENING");
  const remainder = changeCost(opening.balance, -2147483646, null, "AVERAGE");
  assert.equal(remainder.balance.knownInventoryCost, "9999999999.99");
  assert.equal(changeCost(remainder.balance, -1, null, "AVERAGE").balance.knownInventoryCost, "0.00");
});
