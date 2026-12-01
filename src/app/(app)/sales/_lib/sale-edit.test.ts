import assert from "node:assert/strict";
import test from "node:test";
import {
  MAX_SALE_NOTES_LENGTH,
  hasSaleMetadataChanged,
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
