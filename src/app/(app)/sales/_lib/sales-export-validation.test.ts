import assert from "node:assert/strict";
import test from "node:test";
import { parseSelectedSaleIds } from "@/lib/sales-export-validation";

test("selected sales export validates IDs, removes duplicates and enforces limits", () => {
  assert.equal(parseSelectedSaleIds([], 5).success, false);
  assert.equal(parseSelectedSaleIds([""], 5).success, false);
  assert.equal(parseSelectedSaleIds(["a", 2], 5).success, false);
  assert.deepEqual(parseSelectedSaleIds(["a", "b", "a"], 5), {
    success: true,
    ids: ["a", "b"],
  });
  assert.equal(parseSelectedSaleIds(["a", "b"], 1).success, false);
});
