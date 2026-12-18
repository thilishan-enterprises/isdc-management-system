import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { parse as parseCsv } from "csv-parse/sync";

const fixture = process.env.SALE_METADATA_E2E ? JSON.parse(process.env.SALE_METADATA_E2E) as {
  saleId: string;
  mobileSaleId: string;
  mobileBill: string;
  mobileSalesperson: string;
  mobileProductId?: string;
  currentBill: string;
  correctedSalesperson: string;
  dashboardOutstanding: { desktop: string; mobile: string };
  customerFinancialSummary: {
    customerId: string;
    customerName: string;
    totalSales: string;
    activeSales: string;
    totalReceived: string;
    outstanding: string;
    exportBill: string;
    exportedBrand: string;
  };
  replacementProduct: string;
  protectedSales: Record<string, string>;
  evidenceEnvironment: "development" | "production";
} : null;

async function signIn(page: Page, role: "ADMIN" | "STAFF" = "ADMIN") {
  await page.goto("/login");
  if (role === "STAFF") await page.getByText("Staff", { exact: true }).click();
  await page.getByLabel("Username", { exact: true }).fill(role === "ADMIN" ? process.env.RETURNS_E2E_ADMIN! : process.env.RETURNS_E2E_STAFF!);
  await page.getByLabel("Password", { exact: true }).fill(process.env.RETURNS_E2E_PASSWORD!);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).not.toHaveURL(/\/login/);
}

test("invalid credentials retain the generic sign-in message", async ({ page }) => {
  test.skip(!fixture, "Uses the dedicated synthetic login fixture.");
  await page.goto("/login");
  await page.getByLabel("Username", { exact: true }).fill(process.env.RETURNS_E2E_ADMIN!);
  await page.getByLabel("Password", { exact: true }).fill("intentionally-invalid-test-password");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText("Invalid username or password. Please try again.", { exact: true })).toBeVisible();
});

async function openEdit(page: Page, saleId = fixture!.saleId) {
  test.skip(!fixture, "Uses the dedicated synthetic metadata fixture.");
  await signIn(page);
  await page.goto(`/sales/${saleId}/edit`);
  await expect(page.getByRole("heading", { name: "Edit Sale" })).toBeVisible();
}

async function settledScreenshot(page: Page, info: TestInfo, name: string) {
  await expect(page.getByRole("status").filter({ hasText: /^Loading/i })).toHaveCount(0);
  await page.screenshot({ path: info.outputPath(`${name}.png`), fullPage: true, animations: "disabled", caret: "initial" });
}

test("ADMIN corrects bill number and sale-time metadata with an audited reason", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Metadata mutation runs once in the desktop project.");
  await openEdit(page);
  await settledScreenshot(page, info, "sale-metadata-edit-before");
  await page.getByLabel("Bill Number").fill("7124");
  await page.getByRole("combobox", { name: /Collection Area:/ }).click();
  await page.getByRole("combobox", { name: "Search collection areas" }).fill("Browser route");
  await page.getByRole("option", { name: "Create area: Browser route", exact: true }).click();
  await expect(page.getByRole("combobox", { name: "Collection Area: Browser route" })).toBeVisible();
  await expect(page.getByLabel("Metadata Correction Reason")).toBeVisible();
  await expect(page.getByLabel("Guarantor Information")).toHaveValue("Updated sale-time guarantor");
  await page.getByLabel("Metadata Correction Reason").fill("Corrected from the original signed sale record");
  await settledScreenshot(page, info, "sale-metadata-correction-review");
  await page.getByRole("button", { name: "Save Changes" }).click();
  await expect(page).toHaveURL(/\/sales(?:\?|$)/);
});

test("Sale metadata fields remain usable in the mobile edit layout", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "Checks the mobile rendering without submitting another correction.");
  await openEdit(page);
  await expect(page.getByRole("combobox", { name: /Collection Area:/ })).toBeVisible();
  await expect(page.getByLabel("Guarantor Information")).toBeVisible();
  await expect(page.getByLabel("Sale Notes")).toBeVisible();
  await expect(page.getByRole("button", { name: "Save Changes" })).toBeVisible();
  await settledScreenshot(page, info, "sale-metadata-edit-mobile");
});

test("ADMIN reviews and posts a transactional salesperson correction with immutable history", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Transactional correction runs once on its dedicated desktop fixture.");
  await openEdit(page);
  await settledScreenshot(page, info, `sale-correction-edit-initial-${info.project.name}`);
  await page.getByLabel("First remaining due date").waitFor();
  await page.getByRole("combobox", { name: /Corrected salesperson:/ }).click();
  await page.getByRole("combobox", { name: "Search employees" }).fill(fixture!.correctedSalesperson);
  await page.getByRole("option", { name: fixture!.correctedSalesperson, exact: true }).click();
  await page.getByLabel("Correction reason").fill("Correct salesperson from the signed original sale record");
  await settledScreenshot(page, info, `sale-correction-employee-selected-${info.project.name}`);
  await page.locator('input[id^="correction-price-"]').first().fill("110.00");
  await settledScreenshot(page, info, `sale-correction-price-draft-${info.project.name}`);
  await page.getByLabel("Remaining monthly installment").fill("80.00");
  await settledScreenshot(page, info, `sale-correction-schedule-draft-${info.project.name}`);
  await page.getByRole("button", { name: /First remaining due date/ }).click();
  await page.getByLabel("Date (YYYY-MM-DD)").fill("2027-01-15");
  await page.getByRole("button", { name: "Set date" }).click();
  await settledScreenshot(page, info, `sale-correction-due-date-draft-${info.project.name}`);
  await page.getByRole("button", { name: "Review financial correction" }).click();
  await expect(page.getByText("Registration Employee A → Registration Employee B", { exact: true })).toBeVisible();
  await expect(page.getByText(/confirmed commission paid 0\.00/)).toBeVisible();
  await settledScreenshot(page, info, `sale-correction-salesperson-review-${info.project.name}`);
  await page.getByRole("button", { name: "Apply reviewed correction" }).click();
  await expect(page.getByText(/Sale correction recorded/)).toBeVisible();
  await page.goto("/sales");
  await page.getByText(fixture!.currentBill, { exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("Sale Total", { exact: true }).locator("xpath=../..")).toContainText("LKR 220.00");
  await expect(dialog.getByText("Outstanding", { exact: true }).locator("xpath=../..")).toContainText("LKR 215.00");
  const paymentSection = dialog.locator("section").filter({ hasText: "Posted payment history" }).first();
  const paymentTable = paymentSection.getByRole("table");
  await expect(paymentTable).toHaveClass(/min-w-\[760px\]/);
  await expect(paymentTable.locator("tbody tr").first().locator("td").last()).toHaveClass(/whitespace-nowrap/);
  await expect(paymentTable.locator("tbody tr").first().locator("td").last()).toContainText("LKR 5.00");
  await expect(paymentTable.locator("xpath=..")).toHaveCSS("overflow-x", "auto");
  const effectiveProducts = dialog.locator("section").filter({ hasText: "Purchased products" });
  await expect(effectiveProducts.getByText("Metadata fixture product", { exact: true })).toBeVisible();
  await expect(effectiveProducts.getByText("2", { exact: true })).toBeVisible();
  const installments = dialog.locator("details").filter({ hasText: "Installment information" });
  await expect(installments).toBeVisible();
  await expect(installments).not.toHaveAttribute("open", "");
  await settledScreenshot(page, info, `sale-details-installments-collapsed-${info.project.name}`);
  await installments.locator("summary").click();
  await expect(installments.getByText("First due date", { exact: true })).toBeVisible();
  await settledScreenshot(page, info, `sale-details-installments-expanded-${info.project.name}`);
  await installments.locator("summary").click();
  await expect(dialog.getByText("Financial correction history", { exact: true })).toBeVisible();
  const history = dialog.locator("details").filter({ hasText: "Financial correction history" });
  await history.locator("summary").click();
  const historyEntry = history.locator("article").first();
  await historyEntry.scrollIntoViewIfNeeded();
  await expect(historyEntry.getByText(/Correction #1/)).toBeVisible();
  await expect(historyEntry.getByText("Correct salesperson from the signed original sale record")).toBeVisible();
  await expect(historyEntry.getByText(/Registration Employee A.*Registration Employee B/)).toBeVisible();
  const totalHistory = historyEntry.getByText(/Sale total:/);
  await expect(totalHistory).toContainText("LKR 200.00");
  await expect(totalHistory).toContainText("LKR 220.00");
  await expect(historyEntry.getByText(/Schedule revision:/)).toBeVisible();
  await expect(historyEntry.getByText(/Commission source references:/)).toBeVisible();
  await expect(historyEntry.getByText(/Commission evidence:/)).toBeVisible();
  await settledScreenshot(page, info, `sale-correction-salesperson-history-${info.project.name}`);
});

test("Correction reason and schedule changes open the shared unsaved-changes guard", async ({ page }, info) => {
  await openEdit(page);
  await page.getByLabel("Correction reason").fill("Pending correction to verify navigation protection");
  await page.getByLabel("Remaining monthly installment").fill("80.00");
  await page.getByRole("button", { name: "Back to Sales" }).click();
  await expect(page.getByText("You have unsaved changes on this page. If you leave now, your entered information will be lost.")).toBeVisible();
  await settledScreenshot(page, info, `sale-correction-unsaved-guard-${info.project.name}`);
  await page.getByRole("button", { name: "Stay on Page" }).click();
  await expect(page.getByRole("heading", { name: "Edit Sale" })).toBeVisible();
});

test("ADMIN replaces a product and corrects quantity through reviewed financial correction", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Combined replacement and quantity correction runs once on desktop.");
  await openEdit(page);
  await page.getByRole("combobox", { name: /^Product:/ }).click();
  await page.getByRole("combobox", { name: "Search products" }).fill(fixture!.replacementProduct);
  await page.getByRole("option", { name: fixture!.replacementProduct, exact: true }).click();
  await page.getByLabel("Corrected quantity").fill("3");
  await page.getByText(/I confirm these changes correct an original recording error/).click();
  await page.getByLabel("Correction reason").fill("Replace the incorrectly recorded product and quantity from the signed invoice");
  await settledScreenshot(page, info, "sale-correction-replacement-quantity-draft");
  await page.getByRole("button", { name: "Review financial correction" }).click();
  const total = page.locator("dt").filter({ hasText: "Sale total" }).locator("xpath=following-sibling::dd").last();
  await expect(total).toContainText("LKR 220.00");
  await expect(total).toContainText("LKR 330.00");
  await expect(page.getByText(fixture!.replacementProduct, { exact: true })).toBeVisible();
  await settledScreenshot(page, info, "sale-correction-replacement-quantity-review");
  await page.getByRole("button", { name: "Apply reviewed correction" }).click();
  await expect(page.getByText(/Sale correction recorded/)).toBeVisible();
  await page.goto("/sales");
  await page.getByText(fixture!.currentBill, { exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("Sale Total", { exact: true }).locator("xpath=../..")).toContainText("LKR 330.00");
  await expect(dialog.getByText("Outstanding", { exact: true }).locator("xpath=../..")).toContainText("LKR 325.00");
  const products = dialog.locator("section").filter({ hasText: "Purchased products" });
  await expect(products.getByText(fixture!.replacementProduct, { exact: true })).toBeVisible();
  await expect(products.getByText("3", { exact: true })).toBeVisible();
  await settledScreenshot(page, info, "sale-correction-replacement-quantity-posted");
});

test("ADMIN review blocks a corrected total below posted receipts without applying it", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Overpayment rejection runs once on desktop.");
  await openEdit(page);
  await page.locator('input[id^="correction-price-"]').first().fill("1.00");
  await page.getByLabel("Correction reason").fill("Reject a proposed amount below posted customer receipts");
  await page.getByRole("button", { name: "Review financial correction" }).click();
  await expect(page.getByText(/posted receipts exceed the proposed sale total by LKR 2\.00/)).toBeVisible();
  if (fixture!.evidenceEnvironment === "production") await settledScreenshot(page, info, "sale-correction-overpayment-blocked");
  await expect(page.getByRole("button", { name: "Apply reviewed correction" })).toHaveCount(0);
});

test("PAID sales allow audited non-financial edits while terminal sales remain protected", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Protected lifecycle states are checked once on desktop.");
  test.skip(!fixture, "Uses the dedicated synthetic metadata fixture.");
  await signIn(page);
  await page.goto(`/sales/${fixture!.protectedSales.PAID}/edit`);
  await expect(page.getByRole("heading", { name: "Edit Sale" })).toBeVisible();
  await expect(page.getByText("Financial Sale Correction", { exact: true })).toHaveCount(0);
  await expect(page.getByLabel("Customer Name")).toBeEnabled();
  await expect(page.getByLabel("NIC")).toBeEnabled();
  await expect(page.getByLabel("Primary Mobile")).toBeEnabled();
  await expect(page.getByLabel("Sale Notes")).toBeEnabled();
  await expect(page.getByLabel("Sale Total")).toHaveCount(0);
  await page.getByLabel("Customer Name").fill("Paid sale metadata fixture");
  await page.getByLabel("Sale Notes").fill("Non-financial paid sale edit fixture");
  await expect(page.getByLabel("Metadata Correction Reason")).toBeVisible();
  await page.getByLabel("Metadata Correction Reason").fill("Correct customer details for the paid sale test record");
  await page.getByRole("button", { name: "Save Changes" }).click();
  await expect(page).toHaveURL(/\/sales(?:\?|$)/);
  await page.goto(`/sales/${fixture!.protectedSales.PAID}/edit`);
  await expect(page.getByLabel("Customer Name")).toHaveValue("Paid sale metadata fixture");
  await expect(page.getByLabel("Sale Notes")).toHaveValue("Non-financial paid sale edit fixture");
  if (fixture!.evidenceEnvironment === "production") await settledScreenshot(page, info, "sale-correction-protected-paid");
  for (const status of ["CANCELLED", "WRITTEN_OFF"]) {
    await page.goto(`/sales/${fixture!.protectedSales[status]}/edit`);
    await expect(page.getByRole("heading", { name: "Sale cannot be edited" })).toBeVisible();
    await expect(page.getByText("Cancelled and written-off sales are retained as immutable financial records.")).toBeVisible();
    if (fixture!.evidenceEnvironment === "production") await settledScreenshot(page, info, `sale-correction-protected-${status.toLowerCase()}`);
  }
});

test("Mobile ADMIN posts a reviewed price and schedule correction with visible history", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "Mobile financial correction runs in the mobile project.");
  await openEdit(page, fixture!.mobileSaleId);
  await expect(page.getByRole("combobox", { name: /Corrected salesperson:/ })).toBeVisible();
  await expect(page.getByLabel("Corrected quantity")).toBeVisible();
  await expect(page.getByLabel("Remaining monthly installment")).toBeVisible();
  await expect(page.getByLabel("First remaining due date")).toBeVisible();
  await settledScreenshot(page, info, "sale-correction-mobile-controls");
  await page.getByRole("combobox", { name: /Corrected salesperson:/ }).click();
  await page.getByRole("combobox", { name: "Search employees" }).fill(fixture!.mobileSalesperson);
  await settledScreenshot(page, info, "sale-correction-mobile-employee-search");
  await page.getByRole("option", { name: fixture!.mobileSalesperson, exact: true }).click();
  await settledScreenshot(page, info, "sale-correction-mobile-employee-selected");
  await page.getByLabel("Correction reason").fill("Correct the mobile sale price to the approved invoice");
  await page.locator('input[id^="correction-price-"]').first().fill("1100.00");
  await settledScreenshot(page, info, "sale-correction-mobile-price-draft");
  await page.getByLabel("Remaining monthly installment").fill("1000.00");
  await settledScreenshot(page, info, "sale-correction-mobile-schedule-draft");
  await page.getByRole("button", { name: /First remaining due date/ }).click();
  await page.getByLabel("Date (YYYY-MM-DD)").fill("2027-01-15");
  await page.getByRole("button", { name: "Set date" }).click();
  await page.getByRole("button", { name: "Switch to dark mode" }).click();
  await expect(page.locator("html")).toHaveClass(/dark/);
  await page.getByRole("button", { name: "Review financial correction" }).click();
  const reviewedTotal = page.locator("dt").filter({ hasText: "Sale total" }).locator("xpath=following-sibling::dd").last();
  await expect(reviewedTotal).toContainText("LKR 1,000.00");
  await expect(reviewedTotal).toContainText("LKR 1,100.00");
  await settledScreenshot(page, info, "sale-correction-mobile-review-dark");
  await page.getByRole("button", { name: "Apply reviewed correction" }).click();
  await expect(page.getByText(/Sale correction recorded/)).toBeVisible();
  await settledScreenshot(page, info, "sale-correction-mobile-posted");
  await page.goto("/sales");
  const mobileSaleRow = page.locator("tr:visible").filter({ hasText: fixture!.mobileBill });
  await expect(mobileSaleRow).toBeVisible();
  await mobileSaleRow.focus();
  await mobileSaleRow.press("Enter");
  await expect(page.getByRole("dialog")).toBeVisible();
  const paymentTable = page.getByRole("dialog").locator("section").filter({ hasText: "Posted payment history" }).first().getByRole("table");
  await expect(paymentTable).toBeVisible();
  await expect(paymentTable.locator("tbody tr").first().locator("td").last()).toHaveClass(/whitespace-nowrap/);
  const details = page.getByRole("dialog").locator("details").filter({ hasText: "Financial correction history" });
  await details.locator("summary").click();
  const historyEntry = details.locator("article").first();
  await historyEntry.scrollIntoViewIfNeeded();
  await expect(historyEntry.getByText(/Correction #1/)).toBeVisible();
  await expect(historyEntry.getByText("Correct the mobile sale price to the approved invoice")).toBeVisible();
  await settledScreenshot(page, info, "sale-correction-mobile-history");
  if (fixture!.mobileProductId) {
    const salesResponse = await page.request.get("/sales/exports?status=ACTIVE");
    expect(salesResponse.status()).toBe(200);
    expect(salesResponse.headers()["content-type"]).toMatch(/text\/csv/);
    const sales = parseCsv(await salesResponse.text(), { bom: true, columns: true, skip_empty_lines: true }) as Record<string, string>[];
    const primary = sales.find(row => row["Bill Number"] === fixture!.currentBill);
    const mobile = sales.find(row => row["Bill Number"] === fixture!.mobileBill);
    expect(primary).toMatchObject({ "Product Line Count": "1", "Total Quantity": "3", "Product Names": fixture!.replacementProduct,
      "Sale Total": "330.00", "Posted Collections": "5.00", "Outstanding Balance": "325.00", "Collectible Balance": "325.00" });
    expect(mobile).toMatchObject({ "Product Line Count": "1", "Total Quantity": "1", "Product Names": "Mobile correction fixture product",
      "Sale Total": "1100.00", "Posted Collections": "0.00", "Outstanding Balance": "1100.00", "Collectible Balance": "1100.00" });
    const productResponse = await page.request.get(`/products/export?scope=products&format=csv&product=${encodeURIComponent(fixture!.mobileProductId)}`);
    expect(productResponse.status()).toBe(200);
    expect(productResponse.headers()["content-type"]).toMatch(/text\/csv/);
    const products = parseCsv(await productResponse.text(), { bom: true, columns: true, skip_empty_lines: true }) as Record<string, string>[];
    expect(products).toHaveLength(1);
    expect(products[0]).toMatchObject({ Product: "Mobile correction fixture product", Brand: "", "Selling price (LKR)": "1000.00",
      "On hand": "1", "Average cost": "100.000000" });
  }
});

test("STAFF cannot access ADMIN-only Financial Sale Correction controls", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Authorization UI check runs once in the desktop project.");
  await test.skip(!fixture, "Uses the dedicated synthetic metadata fixture.");
  await signIn(page, "STAFF");
  await page.goto(`/sales/${fixture!.saleId}/edit`);
  await expect(page.getByRole("heading", { name: "Edit Sale" })).toBeVisible();
  await expect(page.getByText("Financial Sale Correction", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("combobox", { name: /Corrected salesperson:/ })).toHaveCount(0);
  if (fixture!.evidenceEnvironment === "production") await settledScreenshot(page, info, "sale-correction-staff-controls-denied");
});

test("Dashboard outstanding reflects the corrected active sale totals", async ({ page }, info) => {
  await test.skip(!fixture, "Uses the dedicated synthetic metadata fixture.");
  const prerenderTimingErrors: string[] = [];
  const recordTimingError = (message: string) => {
    if (/Performance.*measure|negative time stamp|DashboardContent \[Prerender\]/i.test(message)) {
      prerenderTimingErrors.push(message);
    }
  };
  page.on("pageerror", error => recordTimingError(error.message));
  page.on("console", message => {
    if (message.type() === "error") recordTimingError(message.text());
  });
  await signIn(page);
  await page.goto("/dashboard");
  const outstanding = page.getByText("Outstanding Balance", { exact: true }).locator("xpath=../..");
  await expect(outstanding).toContainText(fixture!.dashboardOutstanding[info.project.name as "desktop" | "mobile"]);
  expect(prerenderTimingErrors).toEqual([]);
  await settledScreenshot(page, info, "sale-correction-dashboard-outstanding");
});

test("customer directory and details show the multi-sale financial summary after correction", async ({ page }, info) => {
  await test.skip(!fixture, "Uses the dedicated synthetic metadata fixture.");
  const summary = fixture!.customerFinancialSummary;
  await signIn(page);
  await page.goto(`/customers?q=${encodeURIComponent(summary.customerName)}`);
  const row = page.getByRole("row").filter({ hasText: summary.customerName });
  await expect(row).toBeVisible();
  await expect(row).toContainText(new Intl.NumberFormat("en-LK", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    .format(Number(summary.outstanding)));
  await settledScreenshot(page, info, `customer-directory-outstanding-${info.project.name}`);
  await row.getByRole("checkbox").check();
  await page.getByRole("button", { name: "View", exact: true }).click();

  const dialog = page.getByRole("dialog", { name: "Customer Details" });
  const financial = dialog.getByRole("region", { name: "Customer financial summary" });
  await expect(financial).toBeVisible();
  await expect(financial).toContainText("6 sale records");
  await expect(financial).toContainText("1,850.00");
  await expect(financial).toContainText("1,250.00");
  await expect(financial).toContainText("280.00");
  await expect(financial).toContainText("1,145.00");
  await expect(financial).toContainText("ACTIVE sales: total less advances and posted payments");
  await settledScreenshot(page, info, `customer-financial-summary-${info.project.name}`);
  const salesResponse = await page.request.get("/sales/exports?status=ACTIVE");
  expect(salesResponse.status()).toBe(200);
  const salesRows = parseCsv(await salesResponse.text(), { bom: true, columns: true, skip_empty_lines: true }) as Record<string, string>[];
  const replacementExport = salesRows.find(item => item["Bill Number"] === summary.exportBill);
  expect(replacementExport).toMatchObject({ "Product Line Count": "3", "Total Quantity": "4",
    "Sale Total": "420.00", "Advance Payment": "50.00", "Posted Collections": "0.00",
    "Outstanding Balance": "370.00", "Collectible Balance": "370.00", "Brands": summary.exportedBrand });
  const exportedProducts = replacementExport!["Product Names"].split(", ").sort();
  expect(exportedProducts).toEqual(["CSV Added Product", "CSV Brand Replacement Product", "CSV Replacement Product"].sort());
  if (info.project.name === "mobile") {
    const body = dialog.locator(".min-h-0.flex-1.overflow-y-auto");
    await body.evaluate(element => { element.scrollTop = 325; });
    await expect(financial.getByText("Total Received", { exact: true })).toBeInViewport();
    await expect(financial.getByText("Outstanding Balance", { exact: true })).toBeInViewport();
    await settledScreenshot(page, info, "customer-financial-summary-mobile-bottom");
  }
});
