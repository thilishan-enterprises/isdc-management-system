import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

function source(relative: string) {
  return readFileSync(new URL(relative, import.meta.url), "utf8");
}

test("sales toolbar exposes export without the unavailable import action", () => {
  const page = source("../page.tsx");
  assert.match(page, /\/sales\/exports/);
  assert.doesNotMatch(page, /Sales import requires an approved validation and stock workflow/);
  assert.doesNotMatch(page, />Import</);
  assert.doesNotMatch(page, />New Sale</);
  assert.match(page, /SalesDirectoryFilters/);
  const filters = source("./sales-directory-filters.tsx");
  assert.match(filters, /Apply filters/i);
  assert.match(filters, /Clear filters/i);
  assert.match(filters, /ToolbarFilterPopover/);
  assert.match(filters, /searchParams\.toString\(\)/);
  assert.match(filters, /onValueChange=\{\(status\) =>/);
  assert.match(filters, /onChange=\{\(saleFrom\) =>/);
  assert.match(filters, /space-y-1\.5 text-xs font-medium/);
  assert.match(filters, /disabled={!draft\.saleFrom}/);
  assert.match(filters, /min={draft\.saleFrom}/);
  assert.match(filters, /current\.saleTo < saleFrom/);
  assert.match(filters, /text-destructive/);
  assert.match(page, /header=\{/);
  assert.match(page, /toolbar=\{/);
  assert.ok(page.indexOf("header={") < page.indexOf("toolbar={"));
});

test("Sales uses the shared standardized search selector and zebra DataTable mode", () => {
  assert.match(source("./sales-search-mode.tsx"), /<AppSelect/);
  assert.match(source("./sales-directory-table.tsx"), /striped/);
  assert.match(source("../../../../components/common/data-table-rows.tsx"), /rowIndex % 2 === 1/);
  assert.match(source("../../../../components/common/data-table-rows.tsx"), /color-mix\(in_oklab,var\(--muted\)_15%,var\(--card\)\)/);
  assert.match(source("../../../../components/common/data-table-rows.tsx"), /left: selectable \? "2\.5rem" : "0"/);
  assert.match(source("../../../../components/common/data-table-rows.tsx"), /sticky left-0 z-40/);
});

test("shared calendar exposes direct year selection and retains month navigation", () => {
  const calendar = source("../../../../components/ui/calendar.tsx");
  assert.match(calendar, /captionLayout = "dropdown"/);
  assert.match(calendar, /navLayout="after"/);
  assert.match(calendar, /button_previous/);
  assert.match(calendar, /button_next/);
  assert.match(calendar, /MonthCaption: CalendarMonthCaption/);
  assert.match(calendar, /ariaLabel="Calendar month"/);
  assert.match(calendar, /ariaLabel="Calendar year"/);
  assert.match(calendar, /gap-1\.5/);
  const datePicker = source("../../../../components/common/app-date-picker.tsx");
  assert.match(datePicker, /minDate/);
  assert.match(datePicker, /before: minDate/);
});

test("edit sale uses the app header and groups saved payment corrections in the unified workflow", () => {
  const page = source("../[id]/edit/page.tsx");
  const form = source("./sale-edit-form.tsx");
  assert.match(page, /AppHeaderDetails title="Edit Sale" subtitle=\{`Bill/);
  assert.match(form, /Recorded Payments/);
  assert.match(form, /Back to Sales/);
  assert.match(form, /postedPayments/);
  assert.match(form, /Sale Summary/);
  assert.match(form, /saveUnifiedSaleEdit/);
  assert.match(form, /Corrections preserve the original payment row/);
});

test("Edit Sale loading and customer fields match the full-width section geometry", () => {
  const page = source("../[id]/edit/page.tsx");
  const form = source("./sale-edit-form.tsx");
  assert.match(page, /flex min-w-0 w-full flex-col gap-4/);
  assert.doesNotMatch(page, /mx-auto flex w-full max-w-6xl/);
  const rowOne = form.indexOf('label="Bill Number"');
  const customer = form.indexOf('label="Customer Name"');
  const address = form.indexOf('label="Address"');
  const rowTwo = form.indexOf('label="NIC"');
  const mobile = form.indexOf('label="Primary Mobile"');
  const otherMobile = form.indexOf('label="Other Mobile"');
  assert.ok(rowOne >= 0 && rowOne < customer && customer < address && address < rowTwo && rowTwo < mobile && mobile < otherMobile);
  assert.match(form, /<AppInput\s+id="saleCustomerAddress"\s+maxLength=\{1000\}/);
});

test("Edit Sale sections follow the approved order and only Save Changes submits", () => {
  const form = source("./sale-edit-form.tsx");
  const sections = ["Customer &amp; Bill Information", ">Products<", ">Payment Plan<", "Sale &amp; Collection Details", ">Recorded Payments<", ">Additional Details<", ">Sale Summary<"];
  const positions = sections.map(section => form.indexOf(section));
  assert.ok(positions.every(position => position >= 0));
  assert.deepEqual(positions, [...positions].sort((left, right) => left - right));
  assert.equal((form.match(/Save Changes/g) ?? []).length, 2); // Button label plus review helper text.
  assert.ok(form.lastIndexOf("Save Changes") > positions.at(-1)!);
  assert.match(form, /xl:grid-cols-6/);
  assert.match(form, /First Installment Date/);
  assert.match(form, /categorySearch/);
  assert.match(form, /min-h-32/);
});

test("unified save keeps metadata, correction services, and vehicle changes inside one serializable transaction", () => {
  const actions = source("../management-actions.ts");
  const start = actions.indexOf("export async function saveUnifiedSaleEdit");
  const end = actions.indexOf("const saleVehicleMutationInput", start);
  const save = actions.slice(start, end);
  assert.ok(start >= 0 && end > start);
  assert.match(save, /SALE_EDIT_WRITES_ENABLED/);
  assert.match(save, /session\.user\.role !== "ADMIN"/);
  assert.match(save, /applySaleCorrectionInTransaction\(tx/);
  assert.match(save, /applySalePaymentCorrectionInTransaction\(tx/);
  assert.match(save, /mutateSaleVehicleAssociation\(tx/);
  assert.match(save, /isolationLevel: Prisma\.TransactionIsolationLevel\.Serializable/);
  assert.match(save, /if \(!correctionResult\.success\) throw new Error/);
  assert.match(save, /if \(!paymentResult\.success\) throw new Error/);
});

test("Edit Sale uses progressive full-catalogue search and no recording-error confirmation checkbox", () => {
  const form = source("./sale-edit-form.tsx");
  assert.match(form, /searchSaleProductPage/);
  assert.equal((form.match(/searchPage=\{searchPage\}/g) ?? []).length, 1);
  assert.equal((form.match(/<SaleProductCatalogueSelect/g) ?? []).length, 2);
  assert.doesNotMatch(form, /correctionRecordingErrorConfirmed|needsRecordingErrorConfirmation/);
  assert.match(form, /protectedCorrectionNeedsReason && correctionReason\.trim\(\)\.length < 1/);
});

test("Sales Bill Number remains opaque and row and column React keys are stable", () => {
  const table = source("./sales-directory-table.tsx");
  const rows = source("../../../../components/common/data-table-rows.tsx");
  assert.match(table, /key: "bill"[\s\S]{0,140}sticky: "left"/);
  assert.match(rows, /column\.sticky === "left"[\s\S]{0,140}bg-muted/);
  assert.match(rows, /key=\{row\.id\}/);
  assert.match(rows, /key=\{column\.key\}/);
  assert.doesNotMatch(table, /key=\{index\}/);
});

test("sales statistics use the shared toolbar toggle and columns stay accessible", () => {
  const statistics = source("./sales-statistics.tsx");
  const columns = source("./sales-column-selector.tsx");
  assert.match(statistics, /PageStatsToolbarToggle/);
  assert.match(statistics, /SalesStatisticsToggle/);
  assert.doesNotMatch(statistics, /togglePosition="overlay"/);
  assert.match(columns, /aria-label="Columns"/);
  assert.match(columns, /<TooltipContent>Columns<\/TooltipContent>/);
});

test("sales table enables persistent selection, view and server export", () => {
  const table = source("./sales-directory-table.tsx");
  assert.match(table, /selectionScope="sales"/);
  assert.match(table, /exportSelectedHref="\/sales\/exports\/selected"/);
  assert.match(table, /label: "View"/);
  assert.match(table, /singleOnly: true/);
});

test("Sales selection actions have semantic tones and permanent deletion clears the selected bill", () => {
  const table = source("./sales-directory-table.tsx");
  const toolbar = source("../../../../components/common/data-table-selection-toolbar.tsx");
  assert.match(table, /selection\?\.deselect\(deletion\.plan\.saleId\)/);
  assert.match(table, /label: "View",\s*tone: "blue"/);
  assert.match(table, /label: "Edit",\s*tone: "green"/);
  assert.match(table, /label: "Cancel Sale",\s*tone: "amber"/);
  assert.match(table, /label: "Delete",\s*tone: "red"/);
  assert.match(toolbar, /tone\?: "neutral" \| "blue" \| "green" \| "amber" \| "red"/);
});

test("deletion review does not preselect reconciliation or require a redundant checkbox", () => {
  const table = source("./sales-directory-table.tsx");
  assert.match(table, /Choose disposition/);
  assert.doesNotMatch(table, /deletionEvidenceVerified|I verified the payment evidence/);
  assert.match(table, /Deletion reason \(optional\)/);
});

test("deletion review explains that settlement refunds lack an obligation-specific allocation", () => {
  const table = source("./sales-directory-table.tsx");
  assert.match(table, /unallocatedVerifiedRefundCount > 0/);
  assert.match(table, /not allocated to this specific payment or down payment/);
});

test("Products counts distinct effective catalogue identities while retaining total quantity", () => {
  const page = source("../page.tsx");
  const table = source("./sales-directory-table.tsx");
  const csv = source("../../../../lib/sales-export.ts");
  assert.match(page, /COUNT\(DISTINCT "productId"\)/);
  assert.match(page, /COALESCE\(SUM\(quantity\), 0\)/);
  assert.match(table, /header: "Products"/);
  assert.match(csv, /"Sale Date"[\s\S]*"Salesman"[\s\S]*"Products"[\s\S]*"Total Quantity"/);
  assert.match(csv, /new Set\(sale\.items\.map\(\(item\) => item\.productId\)\)\.size/);
});

test("selected sales export enforces active authentication", () => {
  const route = source("../exports/selected/route.ts");
  assert.match(route, /await getActiveSession\(\)/);
  assert.match(route, /status: 401/);
  assert.match(route, /parseSelectedSaleIds/);
});
