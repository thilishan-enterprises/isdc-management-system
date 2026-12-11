import assert from "node:assert/strict";
import test from "node:test";
import { collectionCommissionCents, parseCollectionExpense, reconcileCollectionExpenses } from "./collection-expenses";

test("collection commission excludes expenses and rounds once per batch", () => {
  assert.equal(collectionCommissionCents(400000, "10.00"), 40000);
  assert.equal(collectionCommissionCents(5, "10.00"), 1);
  assert.deepEqual(reconcileCollectionExpenses([{ gross: 500000, expense: 100000 }], 0, "10.00"),
    { gross: 500000, entryExpenses: 100000, net: 400000, amount: 40000, allocations: ["400.00"] });
  assert.deepEqual(reconcileCollectionExpenses([{ gross: 16, expense: 1 }, { gross: 15, expense: 0 }], 15, "10"),
    { gross: 31, entryExpenses: 1, net: 15, amount: 2, allocations: ["0.01", "0.01"] });
  assert.equal(reconcileCollectionExpenses([{ gross: 10, expense: 11 }], 0, "10"), null);
  assert.equal(reconcileCollectionExpenses([{ gross: 10, expense: 8 }], 3, "10"), null);
  assert.equal(reconcileCollectionExpenses([{ gross: 10, expense: 8 }], 2, "10")?.amount, 0);
  assert.equal(parseCollectionExpense({ amount: "5", description: "" }), null);
  assert.equal(parseCollectionExpense({ amount: "-1", description: "Trip" }), null);
  assert.deepEqual(parseCollectionExpense({ amount: "1000.00", description: "Fuel", type: "FUEL", vehicleId: "vehicle-1" }),
    { cents: 100000, description: "Fuel", type: "FUEL", vehicleId: "vehicle-1" });
  assert.deepEqual(parseCollectionExpense({ amount: "0", description: "", vehicleId: undefined }),
    { cents: 0, description: "", type: undefined, vehicleId: undefined });
  assert.equal(parseCollectionExpense({ amount: "1000", description: "Fuel", type: "BAD" as "FUEL", vehicleId: "vehicle-1" }), null);
  assert.deepEqual(parseCollectionExpense({ amount: "0", description: "", vehicleId: "vehicle-1" }),
    { cents: 0, description: "", type: undefined, vehicleId: undefined });
});
