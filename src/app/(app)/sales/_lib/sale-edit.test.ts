import assert from "node:assert/strict";
import test from "node:test";
import {
  MAX_SALE_NOTES_LENGTH,
  PAID_SALE_EDITABLE_FIELDS,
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
    advancePayment: "1.00",
    saleDate: "2020-01-01",
    unitPrice: "1.00",
  });
  assert.equal(result.success, true);
  if (!result.success) return;
  assert.equal(result.data.billNumber, "0042");
  assert.equal(result.data.collectionArea, "South Route");
  assert.equal(result.data.guarantorDetails, "Call before delivery");
  assert.equal("totalAmount" in result.data, false);
  assert.equal("advancePayment" in result.data, false);
  assert.equal("saleDate" in result.data, false);
  assert.equal("unitPrice" in result.data, false);
});

test("validates sale-time customer snapshot fields with existing customer contact rules", () => {
  const result = validateSaleMetadataEdit({
    ...validInput,
    customerFullName: "  Test Customer  ",
    customerNic: "123456789",
    customerMobile: "0712345678",
    customerAdditionalMobile: "",
    customerAddress: "  Synthetic address  ",
  });
  assert.equal(result.success, true);
  if (!result.success) return;
  assert.equal(result.data.customerFullName, "Test Customer");
  assert.equal(result.data.customerNic, "123456789");
  assert.equal(result.data.customerMobile, "0712345678");
  assert.equal(result.data.customerAdditionalMobile, "");
  assert.equal(result.data.customerAddress, "Synthetic address");
  assert.equal(validateSaleMetadataEdit({ ...validInput, customerMobile: "0799834286" }).success, false);
  assert.equal(validateSaleMetadataEdit({ ...validInput, customerNic: "bad" }).success, false);
});

test("accepts only explicit customer profile update choices and canonical concurrency timestamps", () => {
  const valid = validateSaleMetadataEdit({
    ...validInput,
    customerProfileChoice: "profile",
    expectedCustomerUpdatedAt: "2026-11-24T08:30:00.000Z",
  });
  assert.equal(valid.success, true);
  if (valid.success) {
    assert.equal(valid.data.customerProfileChoice, "profile");
    assert.equal(valid.data.expectedCustomerUpdatedAt?.toISOString(), validInput.originalUpdatedAt);
  }
  assert.equal(validateSaleMetadataEdit({ ...validInput, customerProfileChoice: "silently-update" }).success, false);
  assert.equal(validateSaleMetadataEdit({ ...validInput, expectedCustomerUpdatedAt: "yesterday" }).success, false);
});

test("paid-sale editable whitelist contains no financial, date, or employee-attribution fields", () => {
  assert.deepEqual(PAID_SALE_EDITABLE_FIELDS, [
    "notes",
    "customerFullName",
    "customerNic",
    "customerMobile",
    "customerAdditionalMobile",
    "customerAddress",
    "collectionArea",
    "guarantorDetails",
  ]);
  assert.equal(PAID_SALE_EDITABLE_FIELDS.includes("billNumber"), false);
});

test("requires four-digit bill numbers and reports sale metadata corrections separately", () => {
  assert.equal(validateSaleMetadataEdit({ ...validInput, billNumber: "42" }).success, false);
  const current = { ...validInput, billNumber: "0042", collectionArea: "South", guarantorDetails: null };
  assert.equal(hasSaleMetadataCorrection(current, { ...current }), false);
  assert.equal(hasSaleMetadataCorrection(current, { ...current, notes: "Synthetic note-only edit" }), false);
  assert.equal(hasSaleMetadataCorrection(current, { ...current, billNumber: "0043" }), true);
  assert.equal(hasSaleMetadataCorrection(current, { ...current, guarantorDetails: "New contact" }), true);
  assert.equal(hasSaleMetadataCorrection(current, { ...current, customerFullName: "New name" }), true);
});
