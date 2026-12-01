import assert from "node:assert/strict";
import test from "node:test";
import { orderedSaleLifecycleIds } from "./sale-lifecycle-lock";

test("sale lifecycle locks are unique and acquired in deterministic order", () => {
  assert.deepEqual(
    orderedSaleLifecycleIds(["sale-z", "sale-a", "sale-z", " sale-b "]),
    ["sale-a", "sale-b", "sale-z"],
  );
});

test("sale lifecycle lock scope rejects empty, oversized, and invalid IDs", () => {
  assert.throws(() => orderedSaleLifecycleIds([]));
  assert.throws(() => orderedSaleLifecycleIds(["x".repeat(101)]));
  assert.throws(() =>
    orderedSaleLifecycleIds(
      Array.from({ length: 101 }, (_, index) => `sale-${index}`),
    ),
  );
});
