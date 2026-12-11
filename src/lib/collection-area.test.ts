import test from "node:test";
import assert from "node:assert/strict";
import { collectionAreaIdentity, normalizeCollectionArea, uniqueCollectionAreas } from "./collection-area";

test("collection area identity ignores case and repeated whitespace while preserving display text", () => {
  assert.equal(normalizeCollectionArea("  New   Town  "), "New Town");
  assert.equal(collectionAreaIdentity(" new  town "), collectionAreaIdentity("New Town"));
  assert.deepEqual(uniqueCollectionAreas(["New Town", " new  town ", "", "East Side"]), ["East Side", "New Town"]);
});
