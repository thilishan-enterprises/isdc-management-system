export type CollectionDraftMeaning = {
  billQuery: string;
  saleSelected: boolean;
  amount: string;
  method: "CASH" | "BANK_TRANSFER";
  notes: string;
  expenseAmount: string;
  expenseDescription: string;
  expenseVehicleId: string;
  sharedExpenseAmount: string;
  sharedExpenseDescription: string;
  sharedExpenseVehicleId: string;
  employee: string;
  day: string;
  today: string;
  entryCount: number;
};

export function hasMeaningfulCollectionDraft(value: CollectionDraftMeaning) {
  return value.entryCount > 0 || value.saleSelected || Boolean(value.billQuery.trim()) ||
    Boolean(value.amount.trim() || value.notes.trim() || value.expenseAmount.trim() ||
      value.expenseDescription.trim() || value.sharedExpenseAmount.trim() ||
      value.expenseVehicleId || value.sharedExpenseDescription.trim() || value.sharedExpenseVehicleId ||
      value.employee || value.day !== value.today ||
      value.method !== "CASH");
}

export function collectionRestoreSearchQuery(value: {
  saleId: string | null;
  billNumber: string;
  selectedSaleFound: boolean;
}) {
  return value.saleId && value.selectedSaleFound ? "" : value.billNumber;
}
