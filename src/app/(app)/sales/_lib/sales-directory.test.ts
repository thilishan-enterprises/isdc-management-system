import assert from "node:assert/strict";
import test from "node:test";
import {
  applySalesColumnSelectionToQuery,
  buildSalesDirectoryUrl,
  calculateSalesFinancialSummary,
  SALES_DIRECTORY_COLUMN_ORDER,
  SALES_DEFAULT_COLUMNS,
  type SalesOptionalColumn,
  parseSalesDirectoryParams,
  setSalesOptionalColumnVisibility,
  salesDirectoryOrderBy,
} from "./sales-directory";

test("validates sales directory sorting, page size and pagination", () => {
  const parsed = parseSalesDirectoryParams({
    sort: "unknown",
    direction: "sideways",
    size: "999",
    page: "-2",
  });
  assert.equal(parsed.sort, "registered");
  assert.equal(parsed.direction, "desc");
  assert.equal(parsed.pageSize, 25);
  assert.equal(parsed.page, 1);
});

test("Customer Details is the default search mode and invalid modes are rejected", () => {
  assert.equal(parseSalesDirectoryParams({}).searchMode, "customer");
  assert.equal(parseSalesDirectoryParams({ searchMode: "bill" }).searchMode, "bill");
  assert.equal(parseSalesDirectoryParams({ searchMode: "unknown" }).searchMode, "customer");
});

test("sales URLs preserve explicit Bill Number mode and omit the default mode", () => {
  const billMode = parseSalesDirectoryParams({ q: "4286", searchMode: "bill" });
  assert.match(buildSalesDirectoryUrl(billMode), /searchMode=bill/);
  assert.match(buildSalesDirectoryUrl(billMode), /q=4286/);

  const customerMode = parseSalesDirectoryParams({ q: "4286", searchMode: "customer" });
  assert.doesNotMatch(buildSalesDirectoryUrl(customerMode), /searchMode=/);
});

test("unqualified sales directory starts with newest-created records", () => {
  assert.equal(parseSalesDirectoryParams({}).sort, "registered");
  const explicit = parseSalesDirectoryParams({ sort: "date", direction: "asc" });
  assert.equal(explicit.sort, "date");
  assert.equal(explicit.direction, "asc");
  assert.deepEqual(salesDirectoryOrderBy("registered", "desc"), [
    { createdAt: "desc" },
    { id: "desc" },
  ]);
  assert.deepEqual(salesDirectoryOrderBy("date", "desc"), [
    { saleDate: "desc" },
    { createdAt: "desc" },
    { id: "desc" },
  ]);
});

test("customer and NIC sorting follows the current linked customer profile", () => {
  assert.deepEqual(salesDirectoryOrderBy("customer", "asc"), [
    { customer: { fullName: "asc" } },
    { createdAt: "desc" },
    { id: "desc" },
  ]);
  assert.deepEqual(salesDirectoryOrderBy("nic", "desc"), [
    { customer: { nic: "desc" } },
    { createdAt: "desc" },
    { id: "desc" },
  ]);
});

test("rejects invalid sale-date filters", () => {
  const parsed = parseSalesDirectoryParams({
    saleFrom: "2026-02-30",
    saleTo: "not-a-date",
  });
  assert.equal(parsed.saleFrom, "");
  assert.equal(parsed.saleTo, "");
});

test("date-to filter requires a valid from date and cannot precede it", () => {
  assert.equal(parseSalesDirectoryParams({ saleTo: "2026-03-10" }).saleTo, "");
  assert.equal(parseSalesDirectoryParams({ saleFrom: "2026-03-10", saleTo: "2026-03-09" }).saleTo, "");
  assert.equal(parseSalesDirectoryParams({ saleFrom: "2026-03-10", saleTo: "2026-03-10" }).saleTo, "2026-03-10");
});

test("keeps only supported optional columns without duplicates", () => {
  const parsed = parseSalesDirectoryParams({
    columns: "address,latestPaymentDate,address,unsafe",
  });
  assert.deepEqual(parsed.optionalColumns, ["address", "latestPaymentDate"]);
});

test("sales pagination URLs preserve filters, sorting and columns", () => {
  const parsed = parseSalesDirectoryParams({
    q: "customer",
    searchMode: "bill",
    status: "ACTIVE",
    salesman: "employee-1",
    area: "North",
    saleFrom: "2026-01-01",
    saleTo: "2026-01-31",
    columns: "address,paymentCount",
    stats: "hidden",
  });
  const url = buildSalesDirectoryUrl(parsed, { page: 3, pageSize: 50 });
  assert.match(url, /q=customer/);
  assert.match(url, /searchMode=bill/);
  assert.match(url, /status=ACTIVE/);
  assert.match(url, /page=3/);
  assert.match(url, /size=50/);
  assert.match(url, /columns=address%2CpaymentCount/);
  assert.match(url, /stats=hidden/);
});

test("column URLs preserve selections and reset to defaults", () => {
  const selected = parseSalesDirectoryParams({
    columns: "paymentCount,address,invalid,paymentCount",
  });
  assert.deepEqual(selected.optionalColumns, ["paymentCount", "address"]);
  assert.match(buildSalesDirectoryUrl(selected), /columns=paymentCount%2Caddress/);

  const defaults = parseSalesDirectoryParams({ columns: "" });
  assert.equal(buildSalesDirectoryUrl(defaults).includes("columns="), false);
});

test("multiple column toggles remain ordered and can reset to defaults", () => {
  let columns = setSalesOptionalColumnVisibility([], "paymentCount", true);
  columns = setSalesOptionalColumnVisibility(columns, "address", true);
  assert.deepEqual(columns, ["address", "paymentCount"]);

  columns = setSalesOptionalColumnVisibility(columns, "paymentCount", false);
  assert.deepEqual(columns, ["address"]);

  columns = [];
  assert.deepEqual(columns, []);
});

test("draft changes remain separate until the full selection is applied", () => {
  const applied = ["address"] as const;
  let draft: SalesOptionalColumn[] = [...applied];
  draft = setSalesOptionalColumnVisibility(draft, "paymentCount", true);
  assert.deepEqual(applied, ["address"]);
  assert.deepEqual(draft, ["address", "paymentCount"]);

  draft = [];
  assert.deepEqual(applied, ["address"]);

  const discardedDraft = [...applied];
  assert.deepEqual(discardedDraft, ["address"]);
  assert.equal(
    applySalesColumnSelectionToQuery(
      "q=alice&page=4&sort=date&stats=hidden&columns=address",
      [...applied],
      [...applied],
    ).changed,
    false,
  );
});

test("applying columns once preserves unrelated URL state and resets pagination", () => {
  const result = applySalesColumnSelectionToQuery(
    "q=alice&page=4&sort=total&direction=asc&stats=hidden&status=ACTIVE",
    [],
    ["address", "paymentCount"],
  );
  assert.equal(result.changed, true);
  const query = new URLSearchParams(result.query);
  assert.equal(query.get("q"), "alice");
  assert.equal(query.get("sort"), "total");
  assert.equal(query.get("direction"), "asc");
  assert.equal(query.get("stats"), "hidden");
  assert.equal(query.get("status"), "ACTIVE");
  assert.equal(query.get("page"), null);
  assert.equal(query.get("columns"), "address,paymentCount");
});

test("the canonical table order keeps mandatory and optional columns in position", () => {
  assert.deepEqual(SALES_DIRECTORY_COLUMN_ORDER, [
    "bill",
    "customer",
    "nic",
    "mobile",
    "additionalMobile",
    "address",
    "area",
    "date",
    "salesman",
    "productLines",
    "totalQuantity",
    "productNames",
    "brands",
    "total",
    "advance",
    "collected",
    "totalReceived",
    "outstanding",
    "progress",
    "installmentCount",
    "firstDueDate",
    "firstInstallmentAmount",
    "nextUnpaidDueDate",
    "finalDueDate",
    "finalInstallmentAmount",
    "paymentCount",
    "latestPaymentDate",
    "latestPaymentAmount",
    "lastCollectedBy",
    "status",
    "registeredAt",
    "updatedAt",
  ]);
  assert.equal(SALES_DIRECTORY_COLUMN_ORDER[0], "bill");
  assert.equal(SALES_DEFAULT_COLUMNS[0], "bill");
  assert.equal(SALES_DEFAULT_COLUMNS.includes("additionalMobile"), false);
  assert.ok(
    SALES_DIRECTORY_COLUMN_ORDER.indexOf("additionalMobile") >
      SALES_DIRECTORY_COLUMN_ORDER.indexOf("mobile"),
  );
  assert.ok(
    SALES_DIRECTORY_COLUMN_ORDER.indexOf("brands") >
      SALES_DIRECTORY_COLUMN_ORDER.indexOf("productNames"),
  );
  assert.ok(
    SALES_DIRECTORY_COLUMN_ORDER.indexOf("status") >
      SALES_DIRECTORY_COLUMN_ORDER.indexOf("lastCollectedBy"),
  );
  assert.ok(
    SALES_DIRECTORY_COLUMN_ORDER.indexOf("registeredAt") >
      SALES_DIRECTORY_COLUMN_ORDER.indexOf("status"),
  );
});

test("financial summaries use exact cents for received and outstanding", () => {
  assert.deepEqual(
    calculateSalesFinancialSummary({
      saleTotal: "100000.00",
      advance: "10000.00",
      postedCollections: "34567.89",
    }),
    {
      totalReceivedCents: 4456789,
      outstandingCents: 5543211,
      progress: 44.56789,
    },
  );
});
