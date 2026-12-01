export const SALE_RETURN_DISPOSITION_TYPES = [
  "RETURNED_RESTOCKABLE",
  "RETURNED_NOT_RESTOCKABLE",
  "RETAINED_BY_CUSTOMER",
  "MISSING_UNRESOLVED",
] as const;

export type SaleReturnDispositionType =
  (typeof SALE_RETURN_DISPOSITION_TYPES)[number];

export type SaleReturnPlanningItem = {
  saleItemId: string;
  soldQuantity: number;
  previouslyAccountedQuantity: number;
};

export type SaleReturnDispositionDraft = {
  saleItemId: string;
  type: SaleReturnDispositionType;
  quantity: number;
  reason?: string;
  settlementReference?: string;
};

export type SaleReturnPlanningResult =
  | {
      success: true;
      dispositions: SaleReturnDispositionDraft[];
      remainingBySaleItem: Record<string, number>;
    }
  | { success: false; errors: string[] };

const dispositionTypes = new Set<string>(SALE_RETURN_DISPOSITION_TYPES);

export function validateSaleReturnPlan(
  items: SaleReturnPlanningItem[],
  drafts: SaleReturnDispositionDraft[],
): SaleReturnPlanningResult {
  const errors: string[] = [];
  const itemById = new Map(items.map((item) => [item.saleItemId, item]));
  const plannedByItem = new Map<string, number>();
  const uniqueDispositionKeys = new Set<string>();

  for (const item of items) {
    if (
      !item.saleItemId ||
      !Number.isSafeInteger(item.soldQuantity) ||
      item.soldQuantity <= 0 ||
      !Number.isSafeInteger(item.previouslyAccountedQuantity) ||
      item.previouslyAccountedQuantity < 0 ||
      item.previouslyAccountedQuantity > item.soldQuantity
    ) {
      errors.push("Sale item quantities are invalid.");
    }
  }

  for (const draft of drafts) {
    const item = itemById.get(draft.saleItemId);
    if (!item) {
      errors.push("A disposition references an item outside this Sale.");
      continue;
    }
    if (!dispositionTypes.has(draft.type)) {
      errors.push("A disposition type is invalid.");
      continue;
    }
    if (!Number.isSafeInteger(draft.quantity) || draft.quantity <= 0) {
      errors.push("Disposition quantities must be positive whole numbers.");
      continue;
    }
    const key = `${draft.saleItemId}:${draft.type}`;
    if (uniqueDispositionKeys.has(key)) {
      errors.push("Duplicate dispositions for the same item and type are not allowed.");
      continue;
    }
    uniqueDispositionKeys.add(key);
    if (
      draft.type === "RETAINED_BY_CUSTOMER" &&
      (!draft.reason?.trim() || !draft.settlementReference?.trim())
    ) {
      errors.push(
        "Customer-retained goods require a reason and durable settlement reference.",
      );
    }
    plannedByItem.set(
      draft.saleItemId,
      (plannedByItem.get(draft.saleItemId) ?? 0) + draft.quantity,
    );
  }

  const remainingBySaleItem: Record<string, number> = {};
  for (const item of items) {
    const total =
      item.previouslyAccountedQuantity +
      (plannedByItem.get(item.saleItemId) ?? 0);
    if (total > item.soldQuantity) {
      errors.push("Disposition quantities exceed the quantity originally sold.");
    }
    remainingBySaleItem[item.saleItemId] = Math.max(
      0,
      item.soldQuantity - total,
    );
  }

  return errors.length
    ? { success: false, errors: [...new Set(errors)] }
    : { success: true, dispositions: drafts, remainingBySaleItem };
}

export function canRestoreDisposition(input: {
  type: SaleReturnDispositionType;
  physicallyReceived: boolean;
  inspected: boolean;
  originalInventoryDestinationVerified: boolean;
  alreadyRestored: boolean;
}) {
  return (
    input.type === "RETURNED_RESTOCKABLE" &&
    input.physicallyReceived &&
    input.inspected &&
    input.originalInventoryDestinationVerified &&
    !input.alreadyRestored
  );
}
