import assert from "node:assert/strict";
import test from "node:test";
import { calculateSaleEditPreview } from "@/lib/sale-edit-preview";

test("Sale Edit preview uses cent-safe totals and distinguishes received from outstanding", () => {
  assert.deepEqual(calculateSaleEditPreview({ advancePayment: "15.10", postedPayments: "20.25",
    currentInstallments: [{ installmentNumber: 5 }], monthlyAmount: "10.00", firstDueDate: "2026-01-31", lines: [
    { productId: "fan", productBrandId: null, quantity: 2, unitPrice: "10.05" },
    { productId: "bed", productBrandId: "wood", quantity: 1, unitPrice: "40.00" },
  ] }), {
    total: "60.10", received: "35.35", outstanding: "24.75", lineCount: 2, overpaid: false,
    schedule: [
      { installmentNumber: 6, dueDate: "2026-01-31", scheduledAmount: "10.00" },
      { installmentNumber: 7, dueDate: "2026-02-28", scheduledAmount: "10.00" },
      { installmentNumber: 8, dueDate: "2026-03-31", scheduledAmount: "4.75" },
    ],
  });
});

test("Sale Edit preview reports overpayment without inventing a refund", () => {
  assert.deepEqual(calculateSaleEditPreview({ advancePayment: "12.00", postedPayments: "8.00",
    currentInstallments: [], monthlyAmount: "10.00", firstDueDate: "2026-02-01", lines: [
    { productId: "fan", productBrandId: null, quantity: 1, unitPrice: "10.00" },
  ] }), { total: "10.00", received: "20.00", outstanding: "0.00", lineCount: 1, overpaid: true, schedule: [] });
});

test("Sale Edit preview is unavailable for incomplete, duplicate, or invalid product lines", () => {
  const line = { productId: "fan", productBrandId: null, quantity: 1, unitPrice: "10.00" };
  const terms = { currentInstallments: [], monthlyAmount: "100.00", firstDueDate: "2026-01-01" };
  assert.equal(calculateSaleEditPreview({ advancePayment: "0.00", postedPayments: "0.00", ...terms, lines: [] }), null);
  assert.equal(calculateSaleEditPreview({ advancePayment: "0.00", postedPayments: "0.00", ...terms, lines: [line, line] }), null);
  assert.equal(calculateSaleEditPreview({ advancePayment: "0.00", postedPayments: "0.00", ...terms, lines: [{ ...line, quantity: 0 }] }), null);
  assert.equal(calculateSaleEditPreview({ advancePayment: "0.00", postedPayments: "0.00", ...terms, lines: [{ ...line, unitPrice: "0.00" }] }), null);
});
