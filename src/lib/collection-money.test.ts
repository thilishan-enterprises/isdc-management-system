import { test } from "node:test";
import assert from "node:assert/strict";
import { allocateCollection, collectionAmountShortcut, collectionBalanceAfter, collectionCents, collectionDate, collectionDay, collectionDecimal, compareAllocationToInstallmentDue, overdueCollectionCents, remainingCollectionCents } from "./collection-money";

test("FIFO supports partial, multi-installment, exact payoff and returns any excess", () => {
  const schedule = [2000000, 2000000, 2000000, 1000000].map((remaining, index) => ({ id: index + 1, remaining }));
  for (const [amount, expected, excess] of [
    [1900000, [1900000], 0], [2000000, [2000000], 0], [2100000, [2000000, 100000], 0],
    [4500000, [2000000, 2000000, 500000], 0], [7000000, [2000000, 2000000, 2000000, 1000000], 0],
    [7500000, [2000000, 2000000, 2000000, 1000000], 500000],
  ] as const) {
    const result = allocateCollection(schedule, amount);
    assert.deepEqual(result.allocations.map(row => row.applied), expected);
    assert.equal(result.unapplied, excess);
  }
  assert.deepEqual(allocateCollection([{ remaining: 100000 }, ...schedule.slice(1)], 110000).allocations.map(row => row.applied), [100000, 10000]);
});

test("strict cent parsing and Sri Lankan midnight boundaries", () => {
  for (const value of ["1.005", "-1", "1e3", "NaN", "10000000000.00"]) assert.equal(collectionCents(value), null);
  assert.equal(collectionCents("9999999999.99"), 999999999999);
  assert.equal(collectionDecimal(2100001), "21000.01");
  assert.equal(collectionDate("2026-02-30"), null);
  assert.equal(collectionDate("2026-12-01")?.toISOString(), "2026-11-30T18:30:00.000Z");
  assert.equal(collectionDay(new Date("2026-11-30T18:29:59Z")), "2026-11-30");
  assert.equal(collectionDay(new Date("2026-11-30T18:30:00Z")), "2026-12-01");
});

test("overdue includes installments due on the selected collection date only", () => {
  const day = "2026-12-20";
  const installments = [
    { id: 1, due: "2026-11-20", remaining: 10_000 },
    { id: 2, due: day, remaining: 7_500 },
    { id: 3, due: "2026-12-21", remaining: 5_000 },
  ];
  assert.notEqual(collectionDay(new Date("2026-12-17T12:00:00Z")), day);
  assert.equal(overdueCollectionCents(installments, day), 17_500);
  assert.equal(overdueCollectionCents(installments, "2026-12-19"), 10_000);
});

test("posted partial allocations reduce overdue and voided allocations do not", () => {
  const installments = [
    { id: 1, due: "2026-11-20", remaining: remainingCollectionCents(10_000, [
      { amount: 3_000, status: "POSTED" }, { amount: 2_000, status: "VOIDED" },
    ]) },
    { id: 2, due: "2026-12-20", remaining: remainingCollectionCents(8_000, [
      { amount: 1_500, status: "POSTED" },
    ]) },
  ];
  assert.deepEqual(installments.map(row => row.remaining), [7_000, 6_500]);
  assert.equal(overdueCollectionCents(installments, "2026-12-20"), 13_500);
  assert.deepEqual(allocateCollection(installments, overdueCollectionCents(installments, "2026-12-20")).allocations.map(row => [row.id, row.applied]), [[1, 7_000], [2, 6_500]]);
});

test("repeated overdue amount shortcut selection replaces with the same exact amount", () => {
  const overdue = 13_500;
  const firstClick = collectionAmountShortcut(overdue);
  const secondClick = collectionAmountShortcut(overdue);
  assert.equal(firstClick, "135.00");
  assert.equal(secondClick, firstClick);
});

test("allocation status compares the actual allocation with its historical installment amount", () => {
  assert.equal(compareAllocationToInstallmentDue("125.00", "100.00"), "Overpaid");
  assert.equal(compareAllocationToInstallmentDue("75.50", "100.00"), "Underpaid");
  assert.equal(compareAllocationToInstallmentDue("100.00", "100.00"), "Exact Payment");
  assert.equal(compareAllocationToInstallmentDue("1.005", "1.00"), null);
});

test("batch after display marks only an exact payoff as settled", () => {
  assert.deepEqual(collectionBalanceAfter(10_000, 10_000), { settled: true, remainingCents: 0 });
  assert.deepEqual(collectionBalanceAfter(10_000, 2_500), { settled: false, remainingCents: 7_500 });
  assert.deepEqual(collectionBalanceAfter(10_000, 12_500), { settled: false, remainingCents: -2_500 });
});
