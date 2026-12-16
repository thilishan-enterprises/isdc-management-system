import assert from "node:assert/strict";
import test from "node:test";
import { aggregateSalesCommissionByEmployee, calculateBalanceFixture, calculateSalesCommission } from "@/lib/commission-report-calculation";
const source = (id: string, employeeId: string, amount: string | null, businessDate = "2026-12-01") => ({ id, employeeId, businessDate, amount });
const adjustment = (id: string, employeeId: string, sourceId: string, revision: number, priorAmount: string | null, amount: string, difference: string, businessDate = "2026-12-01", sourceType = "SALES") => ({ id, employeeId, businessDate, sourceType, sourceId, revision, priorAmount, amount, difference });

test("E5D-03 keeps approved source, revision, transfer and balance arithmetic", () => {
  const rows = calculateSalesCommission([source("S-A", "A", "10.00"), source("S-B", "A", "6.00"), source("S-B2", "B", "6.00")], [
    adjustment("A-1", "A", "S-A", 1, "10.00", "14.00", "4.00"), adjustment("A-2", "A", "S-A", 2, "14.00", "12.00", "-2.00"), adjustment("B-1", "A", "S-B", 1, "6.00", "0.00", "-6.00"),
  ]);
  assert.deepEqual(aggregateSalesCommissionByEmployee(rows), { A: { "2026-12-01": "12.00" }, B: { "2026-12-01": "6.00" } });
  assert.deepEqual(rows.map(row => row.canonicalEffectiveCents), ["1200", "0", "600"]);
  assert.equal(rows.flatMap(row => row.anomalies).length, 0);
  assert.deepEqual(calculateBalanceFixture("12.00", "3.00"), { earned: "12.00", paid: "3.00", unpaid: "9.00" });
  assert.deepEqual(calculateBalanceFixture("6.00", "2.00"), { earned: "6.00", paid: "2.00", unpaid: "4.00" });
});

test("facts remain grouped on their own recorded business dates", () => {
  const rows = calculateSalesCommission([source("S", "A", "10.00", "2026-12-01")], [adjustment("R1", "A", "S", 1, "10.00", "12.00", "2.00", "2026-12-03")]);
  assert.deepEqual(aggregateSalesCommissionByEmployee(rows), { A: { "2026-12-01": "10.00", "2026-12-03": "2.00" } });
  assert.equal(rows[0].canonicalEffectiveCents, "1200");
});

test("unresolved count matches source-null plus each null-prior adjustment", () => {
  const [row] = calculateSalesCommission([source("S", "A", null)], [adjustment("R1", "A", "S", 1, null, "5.00", "5.00"), adjustment("R2", "A", "S", 2, null, "8.00", "3.00")]);
  assert.equal(row.helperUnresolvedCount, 3);
  assert.equal(row.canonicalEffectiveCents, null);
  assert.equal(row.employeeDateTotalsCents.A["2026-12-01"], "800");
});
test("orphan null prior counts once", () => { const [r] = calculateSalesCommission([], [adjustment("R", "A", "missing", 1, null, "1.00", "1.00")]); assert.equal(r.helperUnresolvedCount, 1); assert.equal(r.canonicalEffectiveCents, null); assert.ok(r.anomalies.some(x => x.code === "ORPHAN_ADJUSTMENT")); });
test("negative unpaid fixture remains negative", () => { assert.deepEqual(calculateBalanceFixture("1.00", "3.00"), { earned: "1.00", paid: "3.00", unpaid: "-2.00" }); });
test("first revision base mismatch and null prior are diagnosed", () => {
  const [bad] = calculateSalesCommission([source("S", "A", "10.00")], [adjustment("R1", "A", "S", 1, "9.00", "12.00", "3.00")]); assert.ok(bad.anomalies.some(x => x.code === "BASE_SOURCE_DISCONTINUITY"));
  const [unknown] = calculateSalesCommission([source("N", "A", null)], [adjustment("N1", "A", "N", 1, null, "2.00", "2.00")]); assert.ok(unknown.anomalies.some(x => x.code === "UNVERIFIABLE_BASE")); assert.equal(unknown.helperUnresolvedCount, 2);
});
test("multiple sequential revisions do not add snapshots", () => {
  const [r] = calculateSalesCommission([source("S", "A", "10.00")], [adjustment("R1", "A", "S", 1, "10.00", "14.00", "4.00"), adjustment("R2", "A", "S", 2, "14.00", "12.00", "-2.00"), adjustment("R3", "A", "S", 3, "12.00", "13.00", "1.00")]);
  assert.equal(r.canonicalEffectiveCents, "1300"); assert.equal(r.adjustmentDifferenceCents, "300"); assert.equal(r.anomalies.length, 0);
});
test("duplicate revisions have deterministic diagnostics and skip chain comparisons", () => {
  const input = [adjustment("R2b", "A", "S", 2, "14.00", "12.00", "-2.00"), adjustment("R1", "A", "S", 1, "10.00", "14.00", "4.00"), adjustment("R2a", "A", "S", 2, "99.00", "11.00", "-88.00")];
  const [a] = calculateSalesCommission([source("S", "A", "10.00")], input), [b] = calculateSalesCommission([source("S", "A", "10.00")], [...input].reverse());
  assert.deepEqual(a.anomalies, b.anomalies); assert.ok(a.anomalies.some(x => x.code === "DUPLICATE_REVISION")); assert.equal(a.canonicalEffectiveCents, "-7600");
});
test("invalid revision values are diagnosed deterministically", () => { const [r] = calculateSalesCommission([source("S", "A", "1.00")], [adjustment("bad", "A", "S", Number.NaN, "1.00", "2.00", "1.00")]); assert.equal(r.anomalies[0].code, "INVALID_REVISION"); assert.equal(r.canonicalEffectiveCents, "200"); });
test("non-SALES adjustment with same source id is excluded", () => {
  const rows = calculateSalesCommission([source("S", "A", "10.00")], [adjustment("sale", "A", "S", 1, "10.00", "12.00", "2.00"), adjustment("other", "A", "S", 1, "10.00", "99.00", "89.00", "2026-12-01", "DRIVER")]);
  assert.equal(rows[0].canonicalEffectiveCents, "1200"); assert.equal(rows[1].anomalies[0].code, "EXCLUDED_SOURCE_TYPE"); assert.deepEqual(aggregateSalesCommissionByEmployee(rows), { A: { "2026-12-01": "12.00" } });
});
test("anomaly diagnostics do not alter canonical totals", () => {
  const good = calculateSalesCommission([source("S", "A", "10.00")], [adjustment("R", "A", "S", 1, "10.00", "8.00", "-2.00")])[0];
  const bad = calculateSalesCommission([source("S", "A", "10.00")], [adjustment("R", "A", "S", 1, "99.00", "8.00", "-2.00")])[0]; assert.equal(good.canonicalEffectiveCents, bad.canonicalEffectiveCents); assert.ok(bad.anomalies.length > good.anomalies.length);
});
test("recorded employee attribution is preserved without transfer claim", () => {
  const [r] = calculateSalesCommission([source("S", "former-A", "10.00")], [adjustment("R", "current-B", "S", 1, "10.00", "0.00", "-10.00")]);
  assert.deepEqual(aggregateSalesCommissionByEmployee([r]), { "former-A": { "2026-12-01": "10.00" }, "current-B": { "2026-12-01": "-10.00" } }); assert.equal(r.anomalies.length, 0);
});
test("Decimal(24,2) bounds and malformed values are enforced", () => {
  for (const value of ["1.001", "abc", " 1.00", "1e2", "10000000000000000000000.00"]) assert.throws(() => calculateSalesCommission([source("S", "A", value)], []));
  assert.equal(calculateSalesCommission([source("max", "A", "9999999999999999999999.99")], [])[0].sourceAmountCents, "999999999999999999999999");
});
