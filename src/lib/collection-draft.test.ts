import assert from "node:assert/strict";
import test from "node:test";
import { collectionRestoreSearchQuery, hasMeaningfulCollectionDraft, type CollectionDraftMeaning } from "./collection-draft";

const defaults: CollectionDraftMeaning = {
  billQuery: "", saleSelected: false, amount: "", method: "CASH", notes: "",
  expenseAmount: "", expenseDescription: "", expenseVehicleId: "", sharedExpenseAmount: "",
  sharedExpenseDescription: "", sharedExpenseVehicleId: "", employee: "", day: "2026-12-31", today: "2026-12-31", entryCount: 0,
};

test("does not create a draft for initialized collection controls", () => {
  assert.equal(hasMeaningfulCollectionDraft(defaults), false);
});

test("saves a draft for a bill query, selected bill, or entered payment information", () => {
  assert.equal(hasMeaningfulCollectionDraft({ ...defaults, billQuery: "  1007 " }), true);
  assert.equal(hasMeaningfulCollectionDraft({ ...defaults, saleSelected: true }), true);
  assert.equal(hasMeaningfulCollectionDraft({ ...defaults, amount: "2500" }), true);
  assert.equal(hasMeaningfulCollectionDraft({ ...defaults, method: "BANK_TRANSFER" }), true);
  assert.equal(hasMeaningfulCollectionDraft({ ...defaults, expenseVehicleId: "vehicle-1" }), true);
  assert.equal(hasMeaningfulCollectionDraft({ ...defaults, notes: "ref 123" }), true);
  assert.equal(hasMeaningfulCollectionDraft({ ...defaults, entryCount: 1 }), true);
});

test("saves explicit collector and date changes while ignoring whitespace-only values", () => {
  assert.equal(hasMeaningfulCollectionDraft({ ...defaults, employee: "collector-id" }), true);
  assert.equal(hasMeaningfulCollectionDraft({ ...defaults, day: "2026-12-30" }), true);
  assert.equal(hasMeaningfulCollectionDraft({ ...defaults, notes: "  " }), false);
});

test("restores a valid selected bill without search and reopens search for a missing bill", () => {
  assert.equal(collectionRestoreSearchQuery({ saleId: "sale-1", billNumber: "1007", selectedSaleFound: true }), "");
  assert.equal(collectionRestoreSearchQuery({ saleId: "sale-1", billNumber: "1007", selectedSaleFound: false }), "1007");
  assert.equal(collectionRestoreSearchQuery({ saleId: null, billNumber: "1007", selectedSaleFound: false }), "1007");
});
