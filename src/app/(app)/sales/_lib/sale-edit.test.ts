import assert from "node:assert/strict";
import test from "node:test";
import {
  MAX_SALE_NOTES_LENGTH,
  hasSaleMetadataChanged,
  hasSaleMetadataCorrection,
  validateSaleMetadataEdit,
} from "./sale-edit";

const validInput = {
  id: "sale-1",
  notes: "Delivery arranged",
  salesEmployeeId: "employee-1",
  originalUpdatedAt: "2026-11-24T08:30:00.000Z",
};

test("validates and normalizes the sale metadata edit payload", () => {
  const result = validateSaleMetadataEdit({
    ...validInput,
    notes: "  Delivery arranged  ",
    ignoredFinancialField: "999999.00",
  });

  assert.equal(result.success, true);
  if (!result.success) return;
  assert.equal(result.data.notes, "Delivery arranged");
  assert.equal(result.data.originalUpdatedAt.toISOString(), validInput.originalUpdatedAt);
  assert.equal("ignoredFinancialField" in result.data, false);
});

test("rejects notes beyond the configured limit", () => {
  const result = validateSaleMetadataEdit({
    ...validInput,
    notes: "x".repeat(MAX_SALE_NOTES_LENGTH + 1),
  });
  assert.deepEqual(result, {
    success: false,
    error: "Please enter valid sale information.",
  });
});

test("rejects a non-canonical concurrency timestamp", () => {
  assert.equal(
    validateSaleMetadataEdit({
      ...validInput,
      originalUpdatedAt: "2026-11-24T08:30:00Z",
    }).success,
    false,
  );
});

test("detects changes and treats equal metadata as a no-op", () => {
  const current = { notes: "Note", salesEmployeeId: "employee-1" };
  assert.equal(hasSaleMetadataChanged(current, { ...current }), false);
  assert.equal(
    hasSaleMetadataChanged(current, { ...current, notes: "Changed" }),
    true,
  );
  assert.equal(
    hasSaleMetadataChanged(current, {
      ...current,
      salesEmployeeId: null,
    }),
    true,
  );
});

test("normalizes and validates sale-specific metadata without accepting financial fields", () => {
  const result = validateSaleMetadataEdit({
    ...validInput,
    billNumber: " 0042 ",
    collectionArea: "  South   Route ",
    guarantorDetails: "  Call before delivery  ",
    correctionReason: "Corrected from the signed sale form",
    totalAmount: "1.00",
  });
  assert.equal(result.success, true);
  if (!result.success) return;
  assert.equal(result.data.billNumber, "0042");
  assert.equal(result.data.collectionArea, "South Route");
  assert.equal(result.data.guarantorDetails, "Call before delivery");
  assert.equal("totalAmount" in result.data, false);
});

test("requires four-digit bill numbers and reports sale metadata corrections separately", () => {
  assert.equal(validateSaleMetadataEdit({ ...validInput, billNumber: "42" }).success, false);
  const current = { ...validInput, billNumber: "0042", collectionArea: "South", guarantorDetails: null };
  assert.equal(hasSaleMetadataCorrection(current, { ...current }), false);
  assert.equal(hasSaleMetadataCorrection(current, { ...current, billNumber: "0043" }), true);
  assert.equal(hasSaleMetadataCorrection(current, { ...current, guarantorDetails: "New contact" }), true);
});
