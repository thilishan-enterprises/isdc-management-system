import assert from "node:assert/strict";
import test from "node:test";
import { buildSalesCustomerSearch } from "./sales-search";

test("historical identifiers search through the customer so all sales are discoverable", () => {
  const filter = buildSalesCustomerSearch("222222222");
  const serialized = JSON.stringify(filter);

  assert.match(serialized, /customerSnapshot/);
  assert.match(serialized, /additionalMobile/);
  assert.match(serialized, /address/);
  assert.match(serialized, /"sales":\{"some"/);
  assert.match(serialized, /222222222/);
});
