import assert from "node:assert/strict";
import test from "node:test";
import { DASHBOARD_SALE_STATUSES, dashboardMonthRange } from "./dashboard-metrics";

test("dashboard sales cohort matches effective business report statuses", () => {
  assert.deepEqual(DASHBOARD_SALE_STATUSES, ["ACTIVE", "PAID", "WRITTEN_OFF"]);
  assert.equal(DASHBOARD_SALE_STATUSES.includes("CANCELLED" as never), false);
});

test("dashboard chart range spans twelve Colombo calendar months through current month", () => {
  const range = dashboardMonthRange(new Date("2026-12-18T20:00:00.000Z"));
  assert.equal(range.from.toISOString(), "2026-11-30T18:30:00.000Z");
  assert.equal(range.to.toISOString(), "2026-12-31T18:30:00.000Z");
  assert.equal(range.months.length, 12);
  assert.equal(range.currentMonth, "2026-12");
  assert.deepEqual(range.months.slice(-2), [
    { key: "2026-11", label: "Nov 26" },
    { key: "2026-12", label: "Dec 26" },
  ]);
});

test("dashboard month range handles January and Colombo midnight boundaries", () => {
  const range = dashboardMonthRange(new Date("2027-01-01T00:00:00.000Z"));
  assert.equal(range.from.toISOString(), "2026-12-31T18:30:00.000Z");
  assert.equal(range.to.toISOString(), "2027-01-31T18:30:00.000Z");
  assert.equal(range.currentMonth, "2027-01");
  assert.equal(range.months.at(-1)?.label, "Jan 27");
});
