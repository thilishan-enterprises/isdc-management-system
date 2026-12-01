import assert from "node:assert/strict";
import test from "node:test";
import { formatSettlementMoney } from "./financial-settlement-format";

test("settlement currency preserves exact cents and unavailable values", () => {
  assert.match(formatSettlementMoney("9999999999.99"), /9,999,999,999\.99/);
  assert.match(formatSettlementMoney("0.00"), /0\.00/);
  assert.match(formatSettlementMoney("-0.01"), /-.*0\.01/);
  assert.equal(formatSettlementMoney(null), "Unavailable");
  assert.equal(formatSettlementMoney("NaN"), "Unavailable");
});
