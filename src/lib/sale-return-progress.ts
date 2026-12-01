export type SaleReturnProgressSource = {
  saleItemId: string;
  productName: string;
  soldQuantity: number;
  plans: Array<{ status: "DRAFT" | "CONFIRMED" | "VOIDED"; type: "RETURN_EXPECTED" | "RETAINED_BY_CUSTOMER" | "MISSING_UNRESOLVED"; quantity: number }>;
  receivedQuantities: number[];
  inspectedQuantities: number[];
  dispositions: Array<{ type: "RETURNED_RESTOCKABLE" | "RETURNED_NOT_RESTOCKABLE" | "RETAINED_BY_CUSTOMER" | "MISSING_UNRESOLVED"; quantity: number; restoredQuantity: number }>;
};

export function calculateSaleReturnProgress(item: SaleReturnProgressSource) {
  const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
  const draftPlanned = sum(item.plans.filter((plan) => plan.status === "DRAFT").map((plan) => plan.quantity));
  const confirmed = item.plans.filter((plan) => plan.status === "CONFIRMED");
  const expected = sum(confirmed.filter((plan) => plan.type === "RETURN_EXPECTED").map((plan) => plan.quantity));
  const retained = sum(confirmed.filter((plan) => plan.type === "RETAINED_BY_CUSTOMER").map((plan) => plan.quantity));
  const unresolved = sum(confirmed.filter((plan) => plan.type === "MISSING_UNRESOLVED").map((plan) => plan.quantity));
  const received = sum(item.receivedQuantities);
  const inspected = sum(item.inspectedQuantities);
  const restockable = sum(item.dispositions.filter((entry) => entry.type === "RETURNED_RESTOCKABLE").map((entry) => entry.quantity));
  const nonRestockable = sum(item.dispositions.filter((entry) => entry.type === "RETURNED_NOT_RESTOCKABLE").map((entry) => entry.quantity));
  const restored = sum(item.dispositions.map((entry) => entry.restoredQuantity));
  return {
    saleItemId: item.saleItemId,
    productName: item.productName,
    soldQuantity: item.soldQuantity,
    draftPlannedQuantity: draftPlanned,
    confirmedExpectedReturnQuantity: expected,
    confirmedCustomerRetainedQuantity: retained,
    physicallyReceivedQuantity: received,
    inspectedQuantity: inspected,
    confirmedRestockableQuantity: restockable,
    confirmedNonRestockableQuantity: nonRestockable,
    unresolvedQuantity: unresolved,
    remainingUnplannedQuantity: Math.max(0, item.soldQuantity - sum(confirmed.map((plan) => plan.quantity)) - draftPlanned),
    remainingExpectedReceiptQuantity: Math.max(0, expected - received),
    remainingUninspectedQuantity: Math.max(0, received - inspected),
    remainingDispositionQuantity: Math.max(0, inspected - restockable - nonRestockable),
    previouslyRestoredQuantity: restored,
    eligibleForFutureRestorationQuantity: Math.max(0, restockable - restored),
  };
}
