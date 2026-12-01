import { test } from "node:test";
import assert from "node:assert/strict";
import { allocateCollection, collectionCents, collectionDate, collectionDay, collectionDecimal } from "./collection-money";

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
