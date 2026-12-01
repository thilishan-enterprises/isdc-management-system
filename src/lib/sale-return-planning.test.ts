import assert from "node:assert/strict";
import test from "node:test";
import {
  canRestoreDisposition,
  validateSaleReturnPlan,
} from "./sale-return-planning";

const items = [
  { saleItemId: "base-item", soldQuantity: 3, previouslyAccountedQuantity: 0 },
  { saleItemId: "brand-item", soldQuantity: 2, previouslyAccountedQuantity: 1 },
];

test("plans partial and multiple dispositions without exceeding sold quantities", () => {
  const result = validateSaleReturnPlan(items, [
    { saleItemId: "base-item", type: "RETURNED_RESTOCKABLE", quantity: 1 },
    {
      saleItemId: "base-item",
      type: "RETAINED_BY_CUSTOMER",
      quantity: 1,
      reason: "Customer settlement arrangement",
      settlementReference: "settlement-draft-1",
    },
    { saleItemId: "brand-item", type: "RETURNED_NOT_RESTOCKABLE", quantity: 1 },
  ]);
  assert.equal(result.success, true);
  if (result.success) {
    assert.deepEqual(result.remainingBySaleItem, {
      "base-item": 1,
      "brand-item": 0,
    });
  }
});

test("rejects cross-Sale items, duplicates, invalid quantities, and over-allocation", () => {
  const result = validateSaleReturnPlan(items, [
    { saleItemId: "other-sale-item", type: "MISSING_UNRESOLVED", quantity: 1 },
    { saleItemId: "base-item", type: "RETURNED_RESTOCKABLE", quantity: 2 },
    { saleItemId: "base-item", type: "RETURNED_RESTOCKABLE", quantity: 2 },
    { saleItemId: "brand-item", type: "MISSING_UNRESOLVED", quantity: 0 },
  ]);
  assert.equal(result.success, false);
  if (!result.success) {
    assert.match(result.errors.join(" "), /outside this Sale/i);
    assert.match(result.errors.join(" "), /duplicate/i);
    assert.match(result.errors.join(" "), /positive whole numbers/i);
  }
});

test("customer-retained quantities require settlement evidence", () => {
  const result = validateSaleReturnPlan(items, [
    { saleItemId: "base-item", type: "RETAINED_BY_CUSTOMER", quantity: 1 },
  ]);
  assert.equal(result.success, false);
  if (!result.success) assert.match(result.errors.join(" "), /settlement reference/i);
});

test("restoration requires receipt, inspection, verified destination, and idempotency", () => {
  const eligible = {
    type: "RETURNED_RESTOCKABLE" as const,
    physicallyReceived: true,
    inspected: true,
    originalInventoryDestinationVerified: true,
    alreadyRestored: false,
  };
  assert.equal(canRestoreDisposition(eligible), true);
  assert.equal(canRestoreDisposition({ ...eligible, physicallyReceived: false }), false);
  assert.equal(canRestoreDisposition({ ...eligible, inspected: false }), false);
  assert.equal(canRestoreDisposition({ ...eligible, originalInventoryDestinationVerified: false }), false);
  assert.equal(canRestoreDisposition({ ...eligible, alreadyRestored: true }), false);
  assert.equal(canRestoreDisposition({ ...eligible, type: "RETAINED_BY_CUSTOMER" }), false);
  assert.equal(canRestoreDisposition({ ...eligible, type: "RETURNED_NOT_RESTOCKABLE" }), false);
  assert.equal(canRestoreDisposition({ ...eligible, type: "MISSING_UNRESOLVED" }), false);
});
