import assert from "node:assert/strict";
import test from "node:test";
import { formatSaleCurrency } from "./sales-display";

test("sale payment amounts retain thousands separators and cents", () => {
  assert.match(formatSaleCurrency("5600.00"), /5,600\.00/);
  assert.match(formatSaleCurrency("5600.00"), /LKR/);
});
