import assert from "node:assert/strict";
import test from "node:test";
import { parseProductCommission, salesCommissionAmount } from "./employee-commission-money";

test("product commissions distinguish unknown, explicit zero and exact amount", () => {
  assert.equal(parseProductCommission(" "), null);
  assert.equal(salesCommissionAmount(null, 3), null);
  assert.equal(salesCommissionAmount(parseProductCommission("0"), 3)?.toFixed(2), "0.00");
  assert.equal(salesCommissionAmount(parseProductCommission("2500.01"), 3)?.toFixed(2), "7500.03");
  assert.equal(salesCommissionAmount(parseProductCommission("999999999999.99"), 2_147_483_647)?.toFixed(2), "2147483646999978525163.53");
  for (const invalid of ["-1", "0.001", "NaN", "Infinity", "1e6", "1000000000000"]) {
    assert.throws(() => parseProductCommission(invalid));
  }
});
