import assert from "node:assert/strict";
import test from "node:test";
import { calculateSaleReturnProgress } from "./sale-return-progress";

test("return progress separates planning, physical evidence, disposition, and restoration", () => {
  assert.deepEqual(calculateSaleReturnProgress({
    saleItemId: "item-1",
    productName: "Test Product",
    soldQuantity: 10,
    plans: [
      { status: "CONFIRMED", type: "RETURN_EXPECTED", quantity: 6 },
      { status: "CONFIRMED", type: "RETAINED_BY_CUSTOMER", quantity: 2 },
      { status: "DRAFT", type: "MISSING_UNRESOLVED", quantity: 1 },
      { status: "VOIDED", type: "MISSING_UNRESOLVED", quantity: 1 },
    ],
    receivedQuantities: [2, 3],
    inspectedQuantities: [2, 2],
    dispositions: [
      { type: "RETURNED_RESTOCKABLE", quantity: 2, restoredQuantity: 1 },
      { type: "RETURNED_NOT_RESTOCKABLE", quantity: 1, restoredQuantity: 0 },
      { type: "RETAINED_BY_CUSTOMER", quantity: 2, restoredQuantity: 0 },
    ],
  }), {
    saleItemId: "item-1", productName: "Test Product", soldQuantity: 10,
    draftPlannedQuantity: 1, confirmedExpectedReturnQuantity: 6,
    confirmedCustomerRetainedQuantity: 2, physicallyReceivedQuantity: 5,
    inspectedQuantity: 4, confirmedRestockableQuantity: 2,
    confirmedNonRestockableQuantity: 1, unresolvedQuantity: 0,
    remainingUnplannedQuantity: 1, remainingExpectedReceiptQuantity: 1,
    remainingUninspectedQuantity: 1, remainingDispositionQuantity: 1,
    previouslyRestoredQuantity: 1, eligibleForFutureRestorationQuantity: 1,
  });
});
