import assert from "node:assert/strict";
import test from "node:test";
import { salePaymentEvidenceAllows, validateSalePaymentCorrectionCommand } from "@/lib/sale-payment-correction-core";

const base = { saleId: "sale-1", requestKey: "00000000-0000-4000-8000-000000000001", expectedUpdatedAt: "2026-12-24T00:00:00.000Z", reason: "Correct posted payment" };
const receipt = { kind: "RECEIPT" as const, reference: "RCPT-1042" };

test("payment correction command validation requires stable identity, reason, version, and operation fields", () => {
  assert.equal(validateSalePaymentCorrectionCommand({ ...base, kind: "ADD_PAYMENT", evidence: receipt,
    payment: { amount: "10.00", date: "2026-12-24", collectorEmployeeId: "collector-1", method: "CASH" } }), true);
  assert.equal(validateSalePaymentCorrectionCommand({ ...base, requestKey: "bad", kind: "ADD_PAYMENT", evidence: receipt,
    payment: { amount: "10.00", date: "2026-12-24", collectorEmployeeId: "collector-1", method: "CASH" } }), false);
  assert.equal(validateSalePaymentCorrectionCommand({ ...base, kind: "ADVANCE", nextAdvance: "10.00", monthlyAmount: "5.00", firstDueDate: "2026-02-30", evidence: receipt }), false);
});

test("cash evidence must match the direction of a real money change", () => {
  assert.equal(salePaymentEvidenceAllows("RECEIPT", "INCREASE"), true);
  assert.equal(salePaymentEvidenceAllows("REFUND", "DECREASE"), true);
  assert.equal(salePaymentEvidenceAllows("RECORDING_ERROR", "DECREASE"), true);
  assert.equal(salePaymentEvidenceAllows("RECORDING_ERROR", "INCREASE"), false);
  assert.equal(salePaymentEvidenceAllows("REFUND", "INCREASE"), false);
  assert.equal(salePaymentEvidenceAllows("RECEIPT", "DECREASE"), false);
  assert.equal(salePaymentEvidenceAllows("RECORDING_ERROR", "NONE"), true);
});

test("every payment mutation has a verified evidence reference shape", () => {
  assert.equal(validateSalePaymentCorrectionCommand({ ...base, kind: "ADD_PAYMENT", evidence: { kind: "RECEIPT", reference: " " },
    payment: { amount: "1.00", date: "2026-12-24", collectorEmployeeId: "collector-1", method: "BANK_TRANSFER" } }), false);
  assert.equal(validateSalePaymentCorrectionCommand({ ...base, kind: "REVERSE_PAYMENT", paymentId: "payment-1",
    expectedPaymentUpdatedAt: "2026-12-24T00:00:00.000Z", monthlyAmount: "5.00", firstDueDate: "2027-01-24",
    evidence: { kind: "REFUND", reference: "RF-5" } }), true);
  assert.equal(validateSalePaymentCorrectionCommand({ ...base, kind: "ADVANCE", nextAdvance: "10.00", monthlyAmount: "5.00", firstDueDate: "2027-01-24" }), false);
  assert.equal(validateSalePaymentCorrectionCommand({ ...base, kind: "ADD_PAYMENT", evidence: null,
    payment: { amount: "1.00", date: "2026-12-24", collectorEmployeeId: "collector-1", method: "CASH" } }), false);
  assert.equal(validateSalePaymentCorrectionCommand({ ...base, kind: "REPLAN", monthlyAmount: "250.00", firstDueDate: "2027-01-24" }), true);
  assert.equal(validateSalePaymentCorrectionCommand({ ...base, kind: "REPLACE_PAYMENT", paymentId: "payment-1",
    expectedPaymentUpdatedAt: "2026-12-24T00:00:00.000Z", monthlyAmount: "5.00", firstDueDate: "2027-01-24",
    payment: { amount: "10.00", date: "2026-12-24", collectorEmployeeId: "collector-1", method: "CASH" },
    evidence: { kind: "RECORDING_ERROR", reference: " " } }), true);
  assert.equal(validateSalePaymentCorrectionCommand({ ...base, kind: "REPLACE_PAYMENT", paymentId: "payment-1",
    expectedPaymentUpdatedAt: "2026-12-24T00:00:00.000Z", monthlyAmount: "5.00", firstDueDate: "2027-01-24",
    payment: { amount: "10.00", date: "2026-12-24", collectorEmployeeId: "collector-1", method: "CASH" },
    evidence: { kind: "REFUND", reference: " " } }), false);
});

test("audited payment correction accepts one non-whitespace reason character", () => {
  const command = { ...base, reason: "x", kind: "REPLAN", monthlyAmount: "5.00", firstDueDate: "2027-01-24" };
  assert.equal(validateSalePaymentCorrectionCommand(command), true);
  assert.equal(validateSalePaymentCorrectionCommand({ ...command, reason: "  " }), false);
});
