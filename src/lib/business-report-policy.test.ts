import assert from "node:assert/strict";
import test from "node:test";
import { ReportFilterError, reportAgingBand, validateReportFilters } from "@/lib/business-report-policy";

test("report filters default to the current Colombo month and bound paging/search", () => {
  assert.deepEqual(validateReportFilters({ category: "sales", page: "9", size: "50", query: "  3481  " }, "2026-12-15"), {
    category: "sales", from: "2026-12-01", to: "2026-12-15", page: 9, size: 50, query: "3481", status: "", type: "", groupBy: "employee", dateBasis: "", employeeId: "", vehicleId: "", productId: "",
  });
});

test("report filters accept leap-day custom ranges and valid supported groupings", () => {
  const filters = validateReportFilters({ category: "collections", from: "2024-02-29", to: "2024-03-01", groupBy: "method" }, "2024-03-01");
  assert.equal(filters.from, "2024-02-29");
  assert.equal(filters.groupBy, "method");
  assert.equal(validateReportFilters({ category: "employee-commission" }, "2024-03-01").dateBasis, "earning");
  assert.equal(validateReportFilters({ category: "employee-commission", dateBasis: "posted", groupBy: "event", employeeId: "former-id" }, "2024-03-01").groupBy, "event");
  assert.equal(validateReportFilters({ category: "inventory", groupBy: "movement", dateBasis: "recorded", productId: "pool-id", type: "REVERSAL" }, "2024-03-01").groupBy, "movement");
  assert.equal(validateReportFilters({ category: "vehicle-expense", groupBy: "expense", dateBasis: "business", vehicleId: "vehicle-id", status: "VOIDED" }, "2024-03-01").dateBasis, "business");
  assert.equal(validateReportFilters({ category: "vehicle-expense", groupBy: "snapshot", vehicleId: "vehicle-id" }, "2024-03-01").groupBy, "snapshot");
  assert.equal(validateReportFilters({ category: "employee-commission", groupBy: "activity", dateBasis: "earning" }, "2024-03-01").groupBy, "activity");
  assert.equal(validateReportFilters({ category: "receivables" }, "2024-03-01").groupBy, "aging");
  assert.equal(validateReportFilters({ category: "receivables", groupBy: "customer" }, "2024-03-01").groupBy, "customer");
});

test("report filter validation rejects malformed, reversed, excessive, inapplicable and unknown filters", () => {
  for (const input of [
    { category: "unknown" },
    { category: "sales", from: "2026-02-30", to: "2026-03-01" },
    { category: "sales", from: "2026-03-02", to: "2026-03-01" },
    { category: "sales", from: "2025-01-01", to: "2026-01-02" },
    { category: "collections", status: "CANCELLED" },
    { category: "overview", query: "private search" },
    { category: "sales", groupBy: "arbitrary-column" },
    { category: "employee-commission", dateBasis: "created" },
    { category: "sales", employeeId: "employee-1" },
    { category: "inventory", dateBasis: "posted" },
    { category: "vehicle-expense", employeeId: "employee-1" },
    { category: "inventory", status: "ACTIVE" },
    { category: "inventory", groupBy: "movement", type: "UNSAFE" },
    { category: "vehicle-expense", groupBy: "activity", status: "VOIDED" },
    { category: "employee-commission", groupBy: "activity", dateBasis: "payment" },
  ]) assert.throws(() => validateReportFilters(input, "2026-03-01"), ReportFilterError);
});

test("report aging boundaries use obligation-level five-band policy", () => {
  assert.deepEqual([-1, 0, 1, 30, 31, 60, 61, 90, 91].map(reportAgingBand), [
    "Not yet overdue", "Not yet overdue", "1–30 days", "1–30 days", "31–60 days", "31–60 days", "61–90 days", "61–90 days", "Over 90 days",
  ]);
  assert.throws(() => reportAgingBand(1.5), RangeError);
});
