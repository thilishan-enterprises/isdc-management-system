import assert from "node:assert/strict";
import test from "node:test";
import { businessReportCsv } from "@/lib/business-report-csv";
import type { BusinessReport } from "@/lib/business-reports";

const report = (category: BusinessReport["filters"]["category"], cells: BusinessReport["rows"][number]["cells"]): BusinessReport => ({
  generatedAt: "2026-12-15T00:00:00.000Z",
  filters: { category, from: "2026-12-01", to: "2026-12-15", page: 1, size: 25, query: "", status: "", type: "", groupBy: category === "receivables" ? "aging" : "status", dateBasis: "", employeeId: "", vehicleId: "", productId: "" },
  summary: [], rows: [{ id: "synthetic-row", cells }], totalRows: 1, trends: [], secondaryTitle: "", secondaryTrends: [],
  tertiaryTitle: "", tertiaryTrends: [], groups: [], notices: [],
});

test("business report CSV exports quoted columns and exact decimal values", () => {
  const csv = businessReportCsv(report("sales", { bill: "RPT-1", customer: "Synthetic Customer", date: "2026-12-15", status: "ACTIVE", quantity: 2, total: "100.10", advance: "10.00", outstanding: "90.10" }));
  assert.match(csv, /"Contract value \(LKR\)"/);
  assert.match(csv, /"RPT-1","Synthetic Customer","2026-12-15","ACTIVE","2","100\.10","10\.00","90\.10"/);
});

test("business report CSV protects spreadsheet formula cells without corrupting signed numeric values", () => {
  const csv = businessReportCsv(report("sales", { bill: "=HYPERLINK(\"https://example.invalid\")", customer: "@SUM(A1:A2)", date: "2026-12-15", status: "ACTIVE", quantity: 1, total: "-10.00", advance: "0.00", outstanding: "-10.00" }));
  assert.match(csv, /"'=HYPERLINK\(""https:\/\/example\.invalid""\)"/);
  assert.match(csv, /"'@SUM\(A1:A2\)"/);
  assert.match(csv, /"-10\.00","0\.00","-10\.00"/);
});

test("business report CSV has stable headings for an empty detail set", () => {
  const empty = report("receivables", {});
  empty.rows = [];
  assert.equal(businessReportCsv(empty), '"Bill","Customer","Installment","Due date","Scheduled (LKR)","Posted allocation (LKR)","Unpaid obligation (LKR)","Aging band"');
});

test("Phase 5D CSV keeps signed commission cents exact and unknown maintenance blank", () => {
  const commission = businessReportCsv(report("employee-commission", { event_type: "SALES_ADJUSTMENT", amount: "-2.05", reference: "source-1" }));
  assert.match(commission, /"-2\.05"/);
  const expense = businessReportCsv(report("vehicle-expense", { source_type: "MAINTENANCE", id: "maint-unknown", amount: null, cost_status: "UNKNOWN", status: "RECORDED" }));
  assert.match(expense, /"maint-unknown"/);
  assert.match(expense, /"","UNKNOWN","RECORDED"/);
  assert.doesNotMatch(expense, /"0\.00"/);
});
