import assert from "node:assert/strict";
import test from "node:test";
import { calculateRecentSaleFinancials } from "./recent-sale-financials";

test("outstanding balance subtracts advance and posted collections", () => {
  const result = calculateRecentSaleFinancials({
    totalAmount: "100000.00",
    advancePayment: "20000.00",
    postedPayments: [{ amount: "19000.00" }, { amount: "21000.00" }],
    installments: [
      { scheduledAmount: "20000.00" },
      { scheduledAmount: "20000.00" },
      { scheduledAmount: "20000.00" },
      { scheduledAmount: "20000.00" },
    ],
  });

  assert.equal(result.outstandingCents, 4_000_000);
  assert.equal(result.collectedCents, 4_000_000);
  assert.equal(result.regularInstallmentCents, 2_000_000);
  assert.equal(result.finalInstallmentCents, 2_000_000);
});

test("does not invent a monthly amount for a single or irregular schedule", () => {
  assert.equal(
    calculateRecentSaleFinancials({
      totalAmount: "500.00",
      advancePayment: "500.00",
      postedPayments: [],
      installments: [],
    }).regularInstallmentCents,
    null,
  );

  assert.equal(
    calculateRecentSaleFinancials({
      totalAmount: "500.00",
      advancePayment: "0.00",
      postedPayments: [],
      installments: [{ scheduledAmount: "500.00" }],
    }).regularInstallmentCents,
    null,
  );
});
