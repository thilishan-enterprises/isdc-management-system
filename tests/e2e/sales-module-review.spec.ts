import { expect, test, type Page } from "@playwright/test";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

const output = process.env.SALE_MODULE_REVIEW_OUTPUT;
if (!output) throw new Error("SALE_MODULE_REVIEW_OUTPUT must point to the isolated review output.");

type RequestRecord = { method: string; path: string; started: number; ended?: number; status?: number; failed?: boolean };

async function login(page: Page, role: "ADMIN" | "STAFF" = "ADMIN") {
  await page.goto("/login");
  if (role === "STAFF") await page.getByText("Staff", { exact: true }).click();
  else await page.getByText("Administrator", { exact: true }).click();
  await page.getByLabel("Username", { exact: true }).fill(role === "ADMIN" ? process.env.RETURNS_E2E_ADMIN! : process.env.RETURNS_E2E_STAFF!);
  await page.getByLabel("Password", { exact: true }).fill(process.env.RETURNS_E2E_PASSWORD!);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/dashboard/);
}

function trackRequests(page: Page) {
  const entries: RequestRecord[] = [];
  const requests = new Map<object, RequestRecord>();
  page.on("request", request => {
    const entry: RequestRecord = { method: request.method(), path: new URL(request.url()).pathname, started: performance.now() };
    entries.push(entry);
    requests.set(request, entry);
  });
  page.on("response", response => {
    const entry = requests.get(response.request());
    if (entry) entry.status = response.status();
  });
  page.on("requestfinished", request => {
    const entry = requests.get(request);
    if (entry) entry.ended = performance.now();
  });
  page.on("requestfailed", request => {
    const entry = requests.get(request);
    if (entry) { entry.ended = performance.now(); entry.failed = true; }
  });
  const steps: Array<{ name: string; wallMs: number; requestCount: number; serverActionPosts: number; paths: string[] }> = [];
  return {
    async measure(name: string, action: () => Promise<void>) {
      const startIndex = entries.length;
      const started = performance.now();
      await action();
      const selected = entries.slice(startIndex);
      steps.push({
        name,
        wallMs: Number((performance.now() - started).toFixed(1)),
        requestCount: selected.length,
        serverActionPosts: selected.filter(item => item.method === "POST").length,
        paths: [...new Set(selected.map(item => `${item.method} ${item.path}`))],
      });
    },
    result() {
      const durations = entries.flatMap(entry => entry.ended === undefined ? [] : [entry.ended - entry.started]).sort((a, b) => a - b);
      const percentile = (fraction: number) => durations.length ? Number(durations[Math.min(durations.length - 1, Math.floor((durations.length - 1) * fraction))].toFixed(1)) : null;
      return {
        mode: "Next.js development server on loopback; cold page load includes development compilation, warm navigation timings do not isolate database latency",
        steps,
        requests: { count: entries.length, failed: entries.filter(entry => entry.failed).length, durationMs: { p50: percentile(0.5), p95: percentile(0.95), max: durations.length ? Number(durations.at(-1)!.toFixed(1)) : null } },
      };
    },
  };
}

async function capture(page: Page, viewport: string, group: string, name: string, fullPage = false) {
  const directory = path.join(output!, viewport, group);
  await mkdir(directory, { recursive: true });
  await page.screenshot({ path: path.join(directory, `${name}.png`), fullPage, animations: "disabled", caret: "initial" });
}

async function setTypedDate(page: Page, trigger: string, date: string) {
  await page.locator(trigger).click();
  const popup = page.locator('[data-slot="popover-content"]:visible')
    .filter({ has: page.getByLabel("Date (YYYY-MM-DD)") });
  await expect(popup).toHaveCount(1);
  await popup.getByLabel("Date (YYYY-MM-DD)").fill(date);
  await popup.getByRole("button", { name: "Set date", exact: true }).click();
  await expect(popup).toBeHidden();
}

async function readDatePickerISO(page: Page, trigger: string) {
  const label = (await page.locator(trigger).innerText()).trim();
  const match = /^(\d{1,2}) ([A-Za-z]{3}) (\d{4})$/.exec(label);
  if (!match) throw new Error(`Could not read ISO date from ${trigger}: ${label}`);
  const month = new Map(["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"].map((value, index) => [value, index + 1])).get(match[2]);
  if (!month) throw new Error(`Could not parse month from ${trigger}: ${label}`);
  return `${match[3]}-${String(month).padStart(2, "0")}-${match[1].padStart(2, "0")}`;
}

async function openFilter(page: Page, viewport: string, label: string, name: string) {
  await page.getByRole("button", { name: /^Filters/ }).first().click();
  const select = page.getByRole("combobox", { name: label }).first();
  await select.click();
  await expect(page.getByRole("listbox").first()).toBeVisible();
  await capture(page, viewport, "toolbar", name);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
}

test("Sales directory, details, edit form, and Collections statistics evidence", async ({ page, browser }) => {
  test.setTimeout(120_000);
  const width = page.viewportSize()?.width;
  const viewport = width === 390 ? "mobile" : width === 768 ? "tablet" : "desktop";
  const tracker = trackRequests(page);
  const controlledSelectWarnings: string[] = [];
  page.on("console", message => {
    if (["warning", "error"].includes(message.type()) && /uncontrolled.*controlled|controlled.*uncontrolled/i.test(message.text())) {
      controlledSelectWarnings.push(message.text());
    }
  });
  await login(page);

  await tracker.measure("sales initial load including statistics", async () => {
    await page.goto("/sales");
    await expect(page.getByRole("region", { name: "Table records" }).getByRole("row").nth(1)).toBeVisible();
    await expect(page.getByText("Total Sales", { exact: true })).toBeVisible();
  });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  await capture(page, viewport, "sales", "01-initial-sales-and-statistics", true);
  const statisticsTop = await page.getByText("Total Sales", { exact: true }).locator("xpath=../..")
    .evaluate(element => element.getBoundingClientRect().top);
  const toolbarTopVisible = await page.locator("[data-sales-directory-toolbar]").evaluate(element => element.getBoundingClientRect().top);
  await page.getByRole("button", { name: "Hide statistics", exact: true }).click();
  await expect(page.getByText("Total Sales", { exact: true })).toHaveCount(0);
  const hiddenToolbarTop = await page.locator("[data-sales-directory-toolbar]").evaluate(element => element.getBoundingClientRect().top);
  expect(Math.abs(statisticsTop - hiddenToolbarTop)).toBeLessThanOrEqual(2);
  expect(toolbarTopVisible).toBeGreaterThan(statisticsTop);
  await capture(page, viewport, "sales", "02-statistics-hidden");
  await page.getByRole("button", { name: "Show statistics", exact: true }).click();
  await expect(page.getByText("Total Sales", { exact: true })).toBeVisible();
  await expect(page).not.toHaveURL(/stats=hidden/);
  await capture(page, viewport, "sales", "03-statistics-shown");

  await capture(page, viewport, "toolbar", "04-search-and-filter-toolbar");
  if (viewport === "desktop") {
    const toolbarControls = [
      page.getByRole("combobox", { name: "Search sales by" }),
      page.getByRole("textbox", { name: "Search records" }),
      page.getByRole("button", { name: /^Filters/ }),
      page.getByRole("button", { name: "Columns" }),
      page.getByRole("link", { name: "Export" }),
      page.getByRole("button", { name: "Hide statistics" }),
    ];
    const centers = await Promise.all(toolbarControls.map(async control => {
      const box = await control.boundingBox();
      return box ? box.y + box.height / 2 : NaN;
    }));
    expect(Math.max(...centers) - Math.min(...centers)).toBeLessThanOrEqual(1);
  }
  await openFilter(page, viewport, "Sale status", "05-sale-status-filter-options");
  await openFilter(page, viewport, "Salesman", "06-salesperson-filter-options");
  await openFilter(page, viewport, "Collection area", "07-collection-area-filter-options");

  await page.getByRole("button", { name: /^Filters/ }).first().click();
  await page.getByRole("button", { name: "Sale date from", exact: true }).click();
  const calendar = page.locator('[data-slot="calendar"]').first();
  const monthSelect = calendar.getByRole("combobox", { name: "Calendar month" });
  const yearSelect = calendar.getByRole("combobox", { name: "Calendar year" });
  await expect(monthSelect).toBeVisible();
  await expect(yearSelect).toBeVisible();
  await yearSelect.click();
  await page.getByRole("option", { name: "2025", exact: true }).click();
  await monthSelect.click();
  await page.getByRole("option", { name: "January", exact: true }).click();
  await expect(calendar).toContainText("2025");
  await expect(calendar).toContainText("January");
  await expect(page).not.toHaveURL(/saleFrom=/);
  await capture(page, viewport, "toolbar", "08-date-filter-year-selector");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: /^Filters/ }).first().click();
  await page.getByRole("combobox", { name: "Sale status" }).click();
  await page.getByRole("option", { name: "Paid", exact: true }).click();
  await expect(page).not.toHaveURL(/status=PAID/);
  await page.getByRole("button", { name: "Apply filters", exact: true }).click();
  await expect(page).toHaveURL(/status=PAID/);
  await expect(page.getByRole("button", { name: "Filters \(1\)", exact: true })).toBeVisible();
  await page.getByRole("button", { name: /^Filters/ }).first().click();
  await page.getByRole("button", { name: "Clear Filters", exact: true }).click();
  await expect(page).not.toHaveURL(/status=PAID/);

  await tracker.measure("bill number search", async () => {
    await page.getByRole("combobox", { name: "Search sales by" }).click();
    await page.getByRole("option", { name: "Bill No.", exact: true }).click();
    await expect(page).toHaveURL(/searchMode=bill/);
    const search = page.getByRole("textbox", { name: "Search records" });
    await search.fill("AUDIT-1001");
    await expect(page).toHaveURL(/q=AUDIT-1001/);
    await expect(page.getByRole("row").filter({ hasText: "AUDIT-1001" })).toBeVisible();
  });
  await capture(page, viewport, "search", "09-bill-number-search");

  await tracker.measure("customer search", async () => {
    await page.getByRole("combobox", { name: "Search sales by" }).click();
    await page.getByRole("option", { name: "Customer", exact: true }).click();
    const search = page.getByRole("textbox", { name: "Search records" });
    await expect(page).not.toHaveURL(/searchMode=bill/);
    await expect(search).toHaveAttribute("placeholder", "Customer, NIC, mobile or address...");
    await search.fill("Synthetic Product Count Customer");
    await expect(page).toHaveURL(url => url.searchParams.get("q") === "Synthetic Product Count Customer");
    await expect(page.getByRole("row").filter({ hasText: "AUDIT-1003" })).toBeVisible();
  });
  await capture(page, viewport, "search", "10-customer-search");

  await tracker.measure("paged Sales directory navigation", async () => {
    await page.goto("/sales?size=10");
    await expect(page.getByText(/^Page 1 of \d+$/, { exact: true }).first()).toBeVisible();
    await page.getByRole("link", { name: "Next page" }).click();
    await expect(page.getByText(/^Page 2 of \d+$/, { exact: true }).first()).toBeVisible();
    await expect(page.getByRole("region", { name: "Table records" }).getByRole("row").nth(1)).toBeVisible();
  });
  await capture(page, viewport, "sales", "10-pagination-page-two");

  await page.goto("/sales?size=25&searchMode=bill&q=AUDIT-1003");
  const table = page.getByRole("region", { name: "Table records" });
  await expect(table).toBeVisible();
  const productHeader = page.getByRole("columnheader", { name: "Products", exact: true });
  await expect(productHeader).toBeVisible();
  const countRow = page.getByRole("row").filter({ hasText: "AUDIT-1003" });
  await expect(countRow).toBeVisible();
  const headers = await page.getByRole("columnheader").allTextContents();
  const productsIndex = headers.findIndex(text => text.trim() === "Products");
  expect(productsIndex).toBeGreaterThanOrEqual(0);
  await expect(countRow.getByRole("cell").nth(productsIndex)).toHaveText("2");
  await capture(page, viewport, "sales", "11-table-status-and-product-count");
  const billHeader = table.getByRole("columnheader", { name: "Bill Number", exact: true });
  const firstRowCheckbox = countRow.locator('input[type="checkbox"]');
  const billCell = countRow.locator("td").nth(1);
  await firstRowCheckbox.check();
  const pinnedBefore = await Promise.all([billHeader, billCell, firstRowCheckbox].map(locator => locator.boundingBox()));
  const horizontal = await table.evaluate(element => {
    const node = element as HTMLElement;
    const before = { clientWidth: node.clientWidth, scrollWidth: node.scrollWidth };
    node.scrollLeft = node.scrollWidth;
    return { ...before, scrollLeft: node.scrollLeft };
  });
  if (horizontal.scrollWidth > horizontal.clientWidth) {
    expect(horizontal.scrollLeft).toBeGreaterThan(0);
    const [billHeaderAfter, billCellAfter, checkboxAfter] = await Promise.all([billHeader, billCell, firstRowCheckbox].map(locator => locator.boundingBox()));
    expect(Math.abs((billHeaderAfter?.x ?? -1000) - (pinnedBefore[0]?.x ?? -1000))).toBeLessThanOrEqual(1);
    expect(Math.abs((billCellAfter?.x ?? -1000) - (pinnedBefore[1]?.x ?? -1000))).toBeLessThanOrEqual(1);
    expect(Math.abs((checkboxAfter?.x ?? -1000) - (pinnedBefore[2]?.x ?? -1000))).toBeLessThanOrEqual(1);
    const [headerColor, billColor, checkboxColor] = await Promise.all([billHeader, billCell, firstRowCheckbox.locator("xpath=ancestor::td")].map(locator => locator.evaluate(element => getComputedStyle(element).backgroundColor)));
    for (const color of [headerColor, billColor, checkboxColor]) expect(color).not.toMatch(/rgba\([^)]*,\s*0(?:\.0+)?\s*\)$/);
  }
  await capture(page, viewport, "sales", "12-table-horizontal-scroll-right");
  const selectAllHeader = table.locator("thead th").first();
  const billHeaderTop = await billHeader.evaluate(element => element.getBoundingClientRect().top);
  const selectHeaderTop = await selectAllHeader.evaluate(element => element.getBoundingClientRect().top);
  expect(Math.abs(selectHeaderTop - billHeaderTop)).toBeLessThanOrEqual(1);
  await table.evaluate(element => {
    const node = element as HTMLElement;
    node.scrollLeft = 0;
    node.scrollTop = Math.min(220, node.scrollHeight - node.clientHeight);
  });
  const stickyHeader = await Promise.all([selectAllHeader, billHeader].map(locator => locator.boundingBox()));
  expect(Math.abs((stickyHeader[0]?.y ?? -1000) - (stickyHeader[1]?.y ?? -1000))).toBeLessThanOrEqual(1);
  const headerOwnsHitTest = await selectAllHeader.evaluate(element => {
    const rect = element.getBoundingClientRect();
    const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
    return hit?.closest("th") === element;
  });
  expect(headerOwnsHitTest, "The sticky selection header must remain above scrolling data rows.").toBe(true);
  await capture(page, viewport, "sales", "12-table-sticky-selection-header");
  await firstRowCheckbox.uncheck();
  await table.evaluate(element => { const node = element as HTMLElement; node.scrollLeft = 0; node.scrollTop = 0; });

  if (viewport === "desktop") {
    await page.goto("/sales?size=25");
    const tallTable = page.getByRole("region", { name: "Table records" });
    await expect(tallTable).toBeVisible();
    const scrollState = await tallTable.evaluate(element => {
      const node = element as HTMLElement;
      return { range: node.scrollHeight - node.clientHeight };
    });
    expect(scrollState.range).toBeGreaterThan(0);
    const selectHeader = tallTable.locator("thead th").first();
    const beforeTop = await selectHeader.evaluate(element => element.getBoundingClientRect().top);
    await tallTable.evaluate(element => { (element as HTMLElement).scrollTop = 180; });
    const afterTop = await selectHeader.evaluate(element => element.getBoundingClientRect().top);
    expect(Math.abs(afterTop - beforeTop)).toBeLessThanOrEqual(1);
    await capture(page, viewport, "sales", "12-table-sticky-header-after-vertical-scroll");
  }

  await page.goto("/sales?searchMode=bill&q=AUDIT-1001");
  const deletionRow = page.getByRole("row").filter({ hasText: "AUDIT-1001" }).first();
  await deletionRow.getByRole("checkbox", { name: "Select row audit-sale" }).check();
  await page.getByRole("region", { name: "Selected record actions" }).getByRole("button", { name: "Delete", exact: true }).click();
  const deletionReview = page.getByRole("alertdialog");
  await expect(deletionReview.getByRole("heading", { name: "Permanently delete sale?", exact: true })).toBeVisible();
  if (process.env.SALE_FINAL_ACCEPTANCE_MODE === "true") {
    await expect(deletionReview).not.toContainText("Permanent deletion is disabled until the forward migration and runtime acceptance gates pass.");
  } else {
    await expect(deletionReview).toContainText("Permanent deletion is disabled until the forward migration and runtime acceptance gates pass.");
  }
  await expect(deletionReview.getByRole("button", { name: "Delete permanently", exact: true })).toBeDisabled();
  const advanceDisposition = deletionReview.getByRole("combobox", { name: "Disposition" });
  await expect(advanceDisposition).toHaveCount(1);
  await capture(page, viewport, "deletion", "00-review-loaded-write-gate-disabled");
  await advanceDisposition.click();
  await page.getByRole("option", { name: "Reconciled", exact: true }).click();
  await expect(advanceDisposition).toContainText("Reconciled");
  await deletionReview.getByRole("button", { name: "Keep sale", exact: true }).click();
  await deletionRow.getByRole("checkbox", { name: "Select row audit-sale" }).uncheck();

  await page.goto("/sales?searchMode=bill&q=AUDIT-DELETE-9007");
  const paymentSaleRow = page.getByRole("row").filter({ hasText: "AUDIT-DELETE-9007" }).first();
  await paymentSaleRow.getByRole("checkbox", { name: "Select row review-deletion-payment-sale" }).check();
  await page.getByRole("region", { name: "Selected record actions" }).getByRole("button", { name: "Delete", exact: true }).click();
  const paymentDeletionReview = page.getByRole("alertdialog");
  await expect(paymentDeletionReview.getByText(/^Posted payment LKR/)).toBeVisible();
  const dispositions = paymentDeletionReview.getByRole("combobox", { name: "Disposition" });
  await expect(dispositions).toHaveCount(2);
  await expect(dispositions.nth(0)).toContainText("Choose disposition");
  await expect(dispositions.nth(1)).toContainText("Choose disposition");
  for (const label of await paymentDeletionReview.locator("label").filter({ hasText: "Disposition" }).all()) {
    const labelText = await label.locator("span").first().boundingBox();
    const control = await label.locator('[role="combobox"]').boundingBox();
    if (!labelText || !control) throw new Error("Deletion disposition label or shared selector is not visible.");
    expect(Math.abs(control.y - (labelText.y + labelText.height) - 6)).toBeLessThanOrEqual(1.5);
  }
  const deletionReasonLabel = paymentDeletionReview.locator("label").filter({ hasText: "Deletion reason (optional)" }).first();
  const reasonText = await deletionReasonLabel.locator("span").first().boundingBox();
  const reasonInput = await deletionReasonLabel.locator("input").boundingBox();
  if (!reasonText || !reasonInput) throw new Error("Deletion reason field is not visible.");
  expect(Math.abs(reasonInput.y - (reasonText.y + reasonText.height) - 6)).toBeLessThanOrEqual(1.5);
  for (const disposition of [dispositions.nth(0), dispositions.nth(1)]) {
    await disposition.click();
    await page.getByRole("option", { name: "Reconciled", exact: true }).click();
    await expect(disposition).toContainText("Reconciled");
  }
  await expect(paymentDeletionReview.getByRole("button", { name: "Delete permanently", exact: true })).toBeDisabled();
  await capture(page, viewport, "deletion", "01-payment-disposition-shared-select");
  await paymentDeletionReview.getByRole("button", { name: "Keep sale", exact: true }).click();
  await paymentSaleRow.getByRole("checkbox", { name: "Select row review-deletion-payment-sale" }).uncheck();

  await page.goto("/sales?searchMode=bill&q=AUDIT-DELETE-9007");
  const reopenedPaymentSaleRow = page.getByRole("row").filter({ hasText: "AUDIT-DELETE-9007" }).first();
  await reopenedPaymentSaleRow.getByRole("checkbox", { name: "Select row review-deletion-payment-sale" }).check();
  await page.getByRole("region", { name: "Selected record actions" }).getByRole("button", { name: "Delete", exact: true }).click();
  const reopenedPaymentReview = page.getByRole("alertdialog");
  const reopenedDispositions = reopenedPaymentReview.getByRole("combobox", { name: "Disposition" });
  await expect(reopenedDispositions).toHaveCount(2);
  await expect(reopenedDispositions.nth(0)).toContainText("Choose disposition");
  await expect(reopenedDispositions.nth(1)).toContainText("Choose disposition");
  await reopenedPaymentReview.getByRole("button", { name: "Keep sale", exact: true }).click();
  await reopenedPaymentSaleRow.getByRole("checkbox", { name: "Select row review-deletion-payment-sale" }).uncheck();

  await tracker.measure("Sale Details open and initial details action", async () => {
    await page.goto("/sales?searchMode=bill&q=AUDIT-1001");
    const row = page.getByRole("row").filter({ hasText: "AUDIT-1001" }).first();
    await expect(row).toBeVisible();
    await row.click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("heading", { name: "Bill AUDIT-1001", exact: true })).toBeVisible();
    await expect(dialog.getByText("Purchased products", { exact: true })).toBeVisible();
    await expect(dialog.getByRole("link", { name: "Record Collection", exact: true })).toBeVisible();
    await expect(dialog.getByRole("link", { name: "Payment History", exact: true })).toBeVisible();
  });
  const dialog = page.getByRole("dialog");
  const dialogHeader = dialog.locator("div.border-b").first();
  await expect(dialogHeader.getByRole("button", { name: "Collection actions" })).toBeVisible();
  await capture(page, viewport, "details", "13-sale-details-and-header-actions");
  await dialogHeader.getByRole("button", { name: "Collection actions" }).click();
  await expect(page.getByRole("menuitem", { name: "Suspend Collections", exact: true })).toBeVisible();
  await capture(page, viewport, "details", "14-collection-status-dropdown");
  await page.keyboard.press("Escape");
  await dialog.getByText("Status", { exact: true }).last().scrollIntoViewIfNeeded();
  await capture(page, viewport, "details", "15-sale-status-in-details-body");
  await page.getByRole("button", { name: "Close sale details" }).click();
  await expect(dialog).toBeHidden();

  await tracker.measure("Edit Sale page load", async () => {
    await page.goto("/sales/audit-sale/edit?returnTo=%2Fsales");
    await expect(page.getByRole("heading", { name: "Edit Sale", exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Products", exact: true }).first()).toBeVisible();
    await expect(page.getByText("Recorded Payments", { exact: true })).toBeVisible();
    await expect(page.getByText("Customer & Bill Information", { exact: true })).toBeVisible();
    await expect(page.getByText("Sale & Collection Details", { exact: true })).toBeVisible();
  });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  await capture(page, viewport, "edit-sale", "15-edit-sale-complete-form", true);
  for (const field of ["#saleAdvancePayment", "#correction-monthly-amount", "#correction-first-due-date"]) {
    await expect(page.locator(field)).toBeEnabled();
  }
  await expect(page.getByLabel(/Reason for changes/)).toHaveCount(1);
  await expect(page.getByText("I confirm the authorized administrator inspected every receipt or refund reference in this save.", { exact: true })).toHaveCount(0);
  await page.locator("#saleAdvancePayment").fill("225.00");
  await page.locator("#correction-monthly-amount").fill("550000.00");
  await setTypedDate(page, "#correction-first-due-date", "2027-01-29");
  await expect(page.getByText("Proposed down payment", { exact: true }).locator("xpath=..")).toContainText("225.00");
  await expect(page.getByText("Proposed installments", { exact: true }).locator("xpath=..")).toContainText("Jan 29, 2027");
  await capture(page, viewport, "edit-sale", "16-payment-plan-live-summary");
  const products = page.getByRole("heading", { name: "Products", exact: true }).first();
  await products.scrollIntoViewIfNeeded();
  const existingLines = page.locator('[data-product-edit-line="existing"]');
  await expect(existingLines).toHaveCount(3);
  await expect(page.getByText(/I confirm these changes correct an original recording error/)).toHaveCount(0);
  await page.getByRole("button", { name: "Add product", exact: true }).click();
  await page.getByRole("button", { name: "Add product", exact: true }).click();
  const addedLines = page.locator('[data-product-edit-line="added"]');
  await expect(addedLines).toHaveCount(2);
  await existingLines.first().locator('input[type="checkbox"]').check();
  await expect(page.getByText(/I confirm these changes correct an original recording error/)).toHaveCount(0);
  const lineWidths = await page.locator("[data-product-edit-line]").evaluateAll(elements => elements.map(element => {
    const row = element as HTMLElement;
    const parent = row.parentElement;
    if (!parent) throw new Error("Product row must remain inside its content container.");
    return {
      kind: row.dataset.productEditLine,
      rowWidth: row.getBoundingClientRect().width,
    };
  }));
  const productRowWidths = lineWidths.map(widths => widths.rowWidth);
  expect(
    Math.max(...productRowWidths) - Math.min(...productRowWidths),
    `Product rows should keep one full-width layout: ${JSON.stringify(lineWidths)}`,
  ).toBeLessThanOrEqual(1);
  const currentPageWidth = await page.evaluate(() => document.documentElement.clientWidth);
  expect(Math.max(...productRowWidths)).toBeLessThanOrEqual(currentPageWidth);
  await capture(page, viewport, "edit-sale", "17-product-lines-full-width-and-confirmation");
  await capture(page, viewport, "edit-sale", "16-products-section");
  await page.goto("/sales/review-payment-sale/edit?returnTo=%2Fsales");
  await expect(page.getByRole("button", { name: "Edit", exact: true })).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Remove", exact: true })).toHaveCount(1);
  await page.getByText("Recorded Payments", { exact: true }).scrollIntoViewIfNeeded();
  await capture(page, viewport, "edit-sale", "18-recorded-payments-existing-receipt");
  await page.goto("/sales/audit-sale/edit?returnTo=%2Fsales");
  await expect(page.getByRole("heading", { name: "Edit Sale", exact: true })).toBeVisible();
  await expect(page.locator("#saleBillNumber")).toHaveValue("AUDIT-1001");
  await expect(page.getByRole("status", { name: "Loading sale information" })).toHaveCount(0);
  await expect(page.locator("#saleCustomerFullName")).toHaveValue("Audit Customer One");
  const recordedPayments = page.getByText("Recorded Payments", { exact: true });
  await expect(recordedPayments).toBeVisible();
  await recordedPayments.scrollIntoViewIfNeeded();
  await capture(page, viewport, "edit-sale", "19-recorded-payments-section");
  const saleMetadata = page.getByText("Customer & Bill Information", { exact: true });
  await saleMetadata.scrollIntoViewIfNeeded();
  await capture(page, viewport, "edit-sale", "17-sale-and-customer-details-section");

  if (viewport === "desktop") {
    await page.locator("#saleCustomerFullName").fill("Synthetic Review Customer Validation");
    await page.getByRole("button", { name: "Save Changes", exact: true }).click();
    await expect(page.getByText(/Reason for changes required/)).toBeVisible();
    await capture(page, viewport, "edit-sale", "20-correction-reason-validation");
    await page.getByLabel(/Reason for changes/).fill("Synthetic customer details audit reason");
    await page.getByLabel("Update customer profile too", { exact: false }).check();
    await page.getByRole("button", { name: "Save Changes", exact: true }).click();
    const confirmation = page.getByRole("alertdialog");
    await expect(confirmation.getByRole("heading", { name: "Update the customer profile?", exact: true })).toBeVisible();
    await capture(page, viewport, "edit-sale", "19-customer-profile-confirmation");
    await confirmation.getByRole("button", { name: "Keep sale only", exact: true }).click();
    await expect(confirmation).toBeHidden();

    await page.goto("/sales/review-sale-1/edit?returnTo=%2Fsales");
    await page.locator("#saleCustomerFullName").fill("Synthetic Review Customer Persisted");
    await page.getByLabel(/Reason for changes/).fill("Synthetic browser metadata persistence check");
    await page.getByRole("button", { name: "Save Changes", exact: true }).click();
    await expect(page).toHaveURL(/\/sales(?:\?|$)/);
    await page.goto("/sales/review-sale-1/edit?returnTo=%2Fsales");
    await expect(page.locator("#saleCustomerFullName")).toHaveValue("Synthetic Review Customer Persisted");
    await capture(page, viewport, "edit-sale", "20-metadata-persistence-confirmed");

    const staffContext = await browser.newContext({ viewport: page.viewportSize() ?? undefined });
    try {
      const staffPage = await staffContext.newPage();
      await login(staffPage, "STAFF");
      await staffPage.goto("/sales/audit-sale/edit?returnTo=%2Fsales");
      await expect(staffPage.getByText("Products", { exact: true }).first()).toBeVisible();
      await expect(staffPage.getByLabel("Administrator Password", { exact: true })).toBeVisible();
      await capture(staffPage, "desktop", "edit-sale", "22-staff-edit-authorization");
    } finally {
      await staffContext.close();
    }
  }

  await tracker.measure("Collections statistics reference load", async () => {
    await page.goto("/collections");
    await expect(page.getByRole("group", { name: "Collections toolbar" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Hide statistics", exact: true })).toBeVisible();
  });
  await capture(page, viewport, "collections-reference", "20-collections-statistics-visible");
  await page.getByRole("button", { name: "Hide statistics", exact: true }).click();
  await expect(page.getByRole("button", { name: "Show statistics", exact: true })).toBeVisible();
  await capture(page, viewport, "collections-reference", "21-collections-statistics-hidden");
  await page.getByRole("button", { name: "Show statistics", exact: true }).click();
  await expect(page.getByRole("button", { name: "Hide statistics", exact: true })).toBeVisible();
  await capture(page, viewport, "collections-reference", "22-collections-statistics-restored");

  await writeFile(path.join(output!, `performance-browser-${viewport}.json`), JSON.stringify({ runId: process.env.ISDC_SALES_MODULE_REVIEW_RUN_ID, viewport, ...tracker.result() }, null, 2));
  await writeFile(path.join(output!, `layout-measurements-${viewport}.json`), JSON.stringify({
    runId: process.env.ISDC_SALES_MODULE_REVIEW_RUN_ID,
    viewport,
    statisticsCardTop: statisticsTop,
    toolbarTopWithStatistics: toolbarTopVisible,
    toolbarTopWithoutStatistics: hiddenToolbarTop,
    hiddenStateAlignmentDelta: Number(Math.abs(statisticsTop - hiddenToolbarTop).toFixed(2)),
    fieldLabelControlGapCss: "6px (space-y-1.5)",
    filterFieldGroupGapCss: "12px (space-y-3)",
  }, null, 2));
  expect(controlledSelectWarnings).toEqual([]);
});

test("Unified payment plan and recorded payment additions, edits, and removals persist", async ({ page }) => {
  test.skip(page.viewportSize()?.width !== 1440, "Persisted payment correction acceptance runs once on desktop.");
  test.setTimeout(180_000);
  await login(page);
  await page.goto("/sales/review-payment-sale/edit?returnTo=%2Fsales");
  const saleDate = await readDatePickerISO(page, "#saleDate");

  await page.locator("#saleAdvancePayment").fill("40.00");
  await page.getByRole("combobox", { name: "Down-payment evidence type" }).click();
  await page.getByRole("option", { name: "Verified refund", exact: true }).click();
  await page.locator("#advanceEvidenceReference").fill("SYNTHETIC-VERIFIED-REFUND-EDIT-01");
  await page.locator("#correction-monthly-amount").fill("150.00");
  await setTypedDate(page, "#correction-first-due-date", "2027-01-29");

  await page.getByRole("button", { name: "Add recorded payment", exact: true }).click();
  await page.locator("#payment-correction-amount").fill("100.00");
  await setTypedDate(page, "#payment-correction-date", saleDate);
  await page.locator("#payment-correction-evidence-reference").fill("SYNTHETIC-RECEIPT-EDIT-01");
  await page.getByRole("button", { name: "Queue correction", exact: true }).click();
  await expect(page.getByText("I confirm the authorized administrator inspected every receipt or refund reference in this save.", { exact: true })).toBeVisible();
  await page.getByLabel(/Reason for changes/).fill("Synthetic combined payment plan and receipt entry");
  await page.getByText("I confirm the authorized administrator inspected every receipt or refund reference in this save.", { exact: true }).locator("xpath=..").locator('input[type="checkbox"]').check();
  await expect(page.getByText("Proposed down payment", { exact: true }).locator("xpath=..")).toContainText("40.00");
  await expect(page.getByText("Proposed outstanding", { exact: true }).locator("xpath=..")).toContainText("310.00");
  await capture(page, "desktop", "edit-sale", "24-payment-plan-and-added-payment-live-summary");
  await page.getByRole("button", { name: "Save Changes", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Authoritative review", exact: true })).toBeVisible();
  const firstSaveNotice = page.getByRole("region", { name: "Notifications alt+T" });
  await page.getByRole("button", { name: "Save Changes", exact: true }).click();
  await expect(firstSaveNotice).toContainText(/Sale updated successfully|Unable to update sale/);
  const firstSaveNoticeText = await firstSaveNotice.innerText();
  expect(firstSaveNoticeText, `Combined payment-plan save response: ${firstSaveNoticeText}`).toContain("Sale updated successfully");
  await expect(page).toHaveURL(/\/sales(?:\?|$)/);

  await page.goto("/sales/review-payment-sale/edit?returnTo=%2Fsales");
  await expect(page.locator("#saleAdvancePayment")).toHaveValue("40.00");
  await expect(page.locator("#correction-monthly-amount")).toHaveValue("150.00");
  await expect(page.getByRole("button", { name: "Edit", exact: true })).toHaveCount(2);
  await expect(page.getByRole("button", { name: "Remove", exact: true })).toHaveCount(2);

  const originalPaymentRow = page.getByRole("row").filter({ hasText: "100.00" }).first();
  await originalPaymentRow.getByRole("button", { name: "Edit", exact: true }).click();
  await page.locator("#payment-correction-amount").fill("110.00");
  await setTypedDate(page, "#payment-correction-date", saleDate);
  await page.locator("#payment-correction-method").click();
  await page.getByRole("option", { name: "Bank transfer", exact: true }).click();
  await page.locator("#payment-correction-collector").click();
  await page.getByRole("combobox", { name: "Search employees" }).fill("Audit Salesperson Two");
  await page.getByRole("option", { name: "Audit Salesperson Two", exact: true }).click();
  await page.locator("#payment-correction-evidence-kind").click();
  await page.getByRole("option", { name: "Verified receipt", exact: true }).click();
  await page.locator("#payment-correction-evidence-reference").fill("SYNTHETIC-RECEIPT-PAYMENT-EDIT-02");
  await page.getByLabel(/Reason for changes/).fill("Synthetic payment correction with original receipt retained");
  await capture(page, "desktop", "edit-sale", "25-edit-payment-fields");
  await page.getByRole("button", { name: "Queue correction", exact: true }).click();
  await expect(page.getByText("I confirm the authorized administrator inspected every receipt or refund reference in this save.", { exact: true })).toBeVisible();
  await page.getByText("I confirm the authorized administrator inspected every receipt or refund reference in this save.", { exact: true }).locator("xpath=..").locator('input[type="checkbox"]').check();
  await page.getByRole("button", { name: "Save Changes", exact: true }).click();
  const replacementNotice = page.getByRole("region", { name: "Notifications alt+T" });
  await expect(replacementNotice).toContainText(/Sale updated successfully|Unable to update sale/);
  const replacementNoticeText = await replacementNotice.innerText();
  expect(replacementNoticeText, `Payment replacement response: ${replacementNoticeText}`).toContain("Sale updated successfully");
  await expect(page).toHaveURL(/\/sales(?:\?|$)/);

  await page.goto("/sales/review-payment-sale/edit?returnTo=%2Fsales");
  const replacementRow = page.getByRole("row").filter({ hasText: "110.00" }).first();
  await expect(replacementRow).toContainText("BANK_TRANSFER");
  await expect(replacementRow).toContainText("Audit Salesperson Two");
  await replacementRow.getByRole("button", { name: "Remove", exact: true }).click();
  await page.locator("#payment-correction-evidence-reference").fill("SYNTHETIC-PAYMENT-REMOVE-RECORDING-ERROR-01");
  await page.getByLabel(/Reason for changes/).fill("Synthetic mistaken payment removal; original evidence retained");
  await expect(page.getByText("I confirm the authorized administrator inspected every receipt or refund reference in this save.", { exact: true })).toHaveCount(0);
  await capture(page, "desktop", "edit-sale", "26-remove-payment-evidence");
  await page.getByRole("button", { name: "Queue correction", exact: true }).click();
  await page.getByRole("button", { name: "Save Changes", exact: true }).click();
  await expect(page).toHaveURL(/\/sales(?:\?|$)/);
  await page.goto("/sales/review-payment-sale/edit?returnTo=%2Fsales");
  await expect(page.getByRole("row").filter({ hasText: "100.00" }).first()).toContainText("VOIDED");
  await expect(page.getByRole("row").filter({ hasText: "110.00" }).first()).toContainText("VOIDED");
  await capture(page, "desktop", "edit-sale", "27-payment-history-after-reversal");
});

test("Authenticated correction apply, stale review rejection, and transaction rollback", async ({ page, browser }) => {
  test.skip(page.viewportSize()?.width !== 1440, "Persisted correction acceptance runs once on desktop.");
  test.setTimeout(120_000);
  await login(page);

  await page.goto("/sales/review-sale-1/edit?returnTo=%2Fsales");
  await page.locator("#correction-price-review-sale-item-1").fill("510.00");
  await page.locator("#reason-for-changes").fill("Synthetic browser financial correction apply");
  await page.getByRole("button", { name: "Review product correction", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Authoritative review", exact: true })).toBeVisible();
  await capture(page, "desktop", "edit-sale", "21-financial-correction-preview");
  await page.getByRole("button", { name: "Save Changes", exact: true }).click();
  const saveNotice = page.getByRole("region", { name: "Notifications alt+T" });
  await expect(saveNotice).toContainText(/Sale updated successfully|Unable to update sale/);
  const saveNoticeText = await saveNotice.innerText();
  expect(saveNoticeText, `Unified edit response: ${saveNoticeText}`).toContain("Sale updated successfully");
  await expect(page).toHaveURL(/\/sales(?:\?|$)/);
  await expect(page.getByText("Sale Summary", { exact: true }).locator("xpath=../.."))
    .toContainText("LKR 510.00");
  await capture(page, "desktop", "edit-sale", "23-financial-correction-applied");

  const staleContext = await browser.newContext({ viewport: page.viewportSize() ?? undefined });
  try {
    const stalePage = await staleContext.newPage();
    await login(stalePage);
    await page.goto("/sales/review-sale-3/edit?returnTo=%2Fsales");
    await page.locator("#correction-price-review-sale-item-3").fill("510.00");
    await page.locator("#reason-for-changes").fill("Synthetic stale review rejection");
    await page.getByRole("button", { name: "Review product correction", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Authoritative review", exact: true })).toBeVisible();

    await stalePage.goto("/sales/review-sale-3/edit?returnTo=%2Fsales");
    const additionalDetails = stalePage.locator("details").filter({ hasText: "Guarantor and sale notes" });
    await additionalDetails.locator("summary").click();
    await expect(stalePage.locator("#saleNotes")).toBeVisible();
    await stalePage.locator("#saleNotes").fill("Synthetic concurrent metadata version advance");
    await stalePage.getByRole("button", { name: "Save Changes", exact: true }).click();
    await expect(stalePage).toHaveURL(/\/sales(?:\?|$)/);

    await page.getByRole("button", { name: "Save Changes", exact: true }).click();
    await expect(saveNotice).toContainText("Unable to update sale");
    expect(await saveNotice.innerText()).toMatch(/Sale changed since this form was opened/i);
  } finally {
    await staleContext.close();
  }

  await page.goto("/sales/review-sale-2/edit?returnTo=%2Fsales");
  await page.locator("#correction-price-review-sale-item-2").fill("510.00");
  await page.locator("#reason-for-changes").fill("Synthetic forced transaction rollback");
  await page.getByRole("button", { name: "Review product correction", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Authoritative review", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Save Changes", exact: true }).click();
  await expect(saveNotice).toContainText("Unable to update sale");
  expect(await saveNotice.innerText()).toMatch(/Unable to confirm the correction/i);
});

test("existing customer profile updates preserve individual bill snapshots and search both names", async ({ page }) => {
  test.skip(page.viewportSize()?.width !== 1440, "Customer snapshot persistence and search acceptance runs once on desktop.");
  test.setTimeout(180_000);
  await login(page);

  async function registerExistingCustomerSale(
    bill: string,
    customer: { name: string; address: string; additionalMobile?: string },
    updateProfile: boolean,
  ) {
    await page.goto("/sales/new");
    await page.locator("#billNumber").fill(bill);
    await page.locator("#fullName").fill(customer.name);
    await page.locator("#address").fill(customer.address);
    await page.locator("#nic").fill("990000001234");
    await page.locator("#mobile").fill("0719990000");
    if (customer.additionalMobile) {
      await page.locator("#additionalMobile").fill(customer.additionalMobile);
    }
    await page.getByRole("button", { name: "Check Record", exact: true }).click();
    const recordDialog = page.getByRole("dialog", { name: "Review customer match" });
    await expect(recordDialog).toBeVisible();
    await recordDialog.getByRole("radio", { name: /Select Audit Customer/ }).check();
    if (updateProfile) {
      await recordDialog.getByRole("radio", { name: "Update customer profile", exact: true }).check();
    }
    await recordDialog.getByRole("button", { name: "Use customer and continue", exact: true }).click();
    await expect(recordDialog).toBeHidden();

    await page.locator("#area").click();
    await page.getByRole("combobox", { name: "Search collection areas" }).fill("Audit South");
    await page.getByRole("option", { name: "Audit South", exact: true }).click();
    await page.locator("#draftCategoryId").click();
    await page.getByRole("option", { name: "Audit Category", exact: true }).click();
    await page.locator("#draftProductId").click();
    await page.getByRole("combobox", { name: "Search products" }).fill("Audit Product");
    await page.getByRole("option", { name: "Audit Product", exact: true }).click();
    await page.locator("#draftProductBrandId").click();
    await page.getByRole("option", { name: "Audit Brand", exact: true }).click();
    await page.locator("#draftQuantity").fill("1");
    await page.getByRole("button", { name: "Add product", exact: true }).click();

    await setTypedDate(page, "#saleDate", "2026-12-28");
    await setTypedDate(page, "#firstInstallmentDate", "2027-01-27");
    await page.locator("#salesEmployeeId").click();
    await page.getByRole("option", { name: "Audit Salesperson", exact: true }).click();
    await page.locator("#advancePayment").fill("200");
    await page.locator("#monthlyInstallmentAmount").fill("500");
    await page.getByRole("button", { name: "Register sale", exact: true }).click();
    await expect(page).toHaveURL(/\/sales\/new\?reset=/, { timeout: 30_000 });
    await expect(page.getByText("Sale Registered Successfully", { exact: true })).toBeVisible();
  }

  await registerExistingCustomerSale("2013", {
    name: "Audit Customer One",
    address: "Synthetic Audit Address",
  }, false);
  await registerExistingCustomerSale("2014", {
    name: "Audit Customer Renamed",
    address: "Updated synthetic profile address",
    additionalMobile: "0719990002",
  }, true);

  for (const query of ["Audit Customer One", "Audit Customer Renamed"]) {
    await page.goto(`/sales?size=25&searchMode=customer&q=${encodeURIComponent(query)}`);
    await expect(page.getByRole("row").filter({ hasText: "AUDIT-1001" })).toHaveCount(1);
    const firstBill = page.getByRole("row").filter({ hasText: "2013" });
    const secondBill = page.getByRole("row").filter({ hasText: "2014" });
    await expect(firstBill).toHaveCount(1);
    await expect(secondBill).toHaveCount(1);
    await expect(firstBill).toContainText("Audit Customer One");
    await expect(firstBill).toContainText("990000001234");
    await expect(firstBill).toContainText("0719990000");
    await expect(secondBill).toContainText("Audit Customer Renamed");
    await expect(secondBill).toContainText("990000001234");
    await expect(secondBill).toContainText("0719990000");
    const resultRows = page.getByRole("region", { name: "Table records" }).getByRole("row");
    const rowCount = await resultRows.count();
    const bills: string[] = [];
    for (let index = 1; index < rowCount; index += 1) {
      bills.push((await resultRows.nth(index).getByRole("cell").nth(1).innerText()).trim());
    }
    expect(new Set(bills).size).toBe(bills.length);
    const headerCount = Number((await page.getByText(/^\d+ sales$/, { exact: true }).innerText()).match(/^\d+/)?.[0]);
    expect(headerCount).toBe(bills.length);
    await firstBill.click();
    const details = page.getByRole("dialog");
    await expect(details.getByRole("heading", { name: "Bill 2013", exact: true })).toBeVisible();
    await expect(details.getByText("Audit Customer One", { exact: true })).toBeVisible();
    await expect(details).toContainText("990000001234");
    await expect(details).toContainText("0719990000");
    await expect(details).toContainText("Synthetic Audit Address");
    await expect(details).toContainText("Audit South");
    await page.getByRole("button", { name: "Close sale details" }).click();
    await secondBill.click();
    const secondDetails = page.getByRole("dialog");
    await expect(secondDetails.getByRole("heading", { name: "Bill 2014", exact: true })).toBeVisible();
    await expect(secondDetails.getByText("Audit Customer Renamed", { exact: true })).toBeVisible();
    await expect(secondDetails).toContainText("990000001234");
    await expect(secondDetails).toContainText("0719990000");
    await expect(secondDetails).toContainText("0719990002");
    await expect(secondDetails).toContainText("Updated synthetic profile address");
    await expect(secondDetails).toContainText("Audit South");
    await page.getByRole("button", { name: "Close sale details" }).click();
  }

  await page.goto("/sales?size=25&searchMode=bill&q=2013");
  const billToEdit = page.getByRole("row").filter({ hasText: "2013" }).first();
  await expect(billToEdit).toContainText("Audit Customer One");
  await billToEdit.getByRole("checkbox", { name: /^Select row / }).check();
  await page.getByRole("region", { name: "Selected record actions" }).getByRole("button", { name: "Edit", exact: true }).click();
  await expect(page).toHaveURL(/\/sales\/[^/]+\/edit/);
  await page.locator("#saleCustomerFullName").fill("Bill-specific synthetic customer");
  await page.locator("#saleCustomerAddress").fill("Bill-specific synthetic address");
  await page.locator("#reason-for-changes").fill("Synthetic correction to this bill only");
  await page.getByRole("button", { name: "Save Changes", exact: true }).click();
  await expect(page).toHaveURL(/\/sales(?:\?|$)/);

  await page.goto("/sales?size=25&searchMode=bill&q=2013");
  await expect(page.getByRole("row").filter({ hasText: "2013" })).toContainText("Bill-specific synthetic customer");
  await page.goto("/sales?size=25&searchMode=bill&q=2014");
  const unaffectedBill = page.getByRole("row").filter({ hasText: "2014" }).first();
  await expect(unaffectedBill).toContainText("Audit Customer Renamed");
  await unaffectedBill.click();
  const unaffectedDetails = page.getByRole("dialog");
  await expect(unaffectedDetails.getByRole("heading", { name: "Bill 2014", exact: true })).toBeVisible();
  await expect(unaffectedDetails.getByText("Audit Customer Renamed", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Close sale details" }).click();
});

test("permanent deletion confirmation, STAFF administrator approval, and ADMIN deletion", async ({ page, browser }) => {
  test.skip(process.env.SALE_FINAL_ACCEPTANCE_MODE !== "true", "Permanent deletion executes only in the dedicated disposable final-acceptance harness.");
  test.setTimeout(120_000);
  const width = page.viewportSize()?.width;
  const viewport = width === 390 ? "mobile" : width === 768 ? "tablet" : "desktop";
  await login(page);
  await page.goto("/sales?searchMode=bill&q=AUDIT-DELETE-9002");
  const previewRow = page.getByRole("row").filter({ hasText: "AUDIT-DELETE-9002" }).first();
  await expect(previewRow).toBeVisible();
  await previewRow.getByRole("checkbox", { name: "Select row sales-final-delete-preview" }).check();
  await page.getByRole("region", { name: "Selected record actions" }).getByRole("button", { name: "Delete", exact: true }).click();
  const previewDialog = page.getByRole("alertdialog");
  await expect(previewDialog.getByRole("heading", { name: "Permanently delete sale?", exact: true })).toBeVisible();
  await expect(previewDialog).toContainText("It is not a cancellation");
  if (process.env.SALE_FINAL_ACCEPTANCE_MODE === "true") {
    await expect(previewDialog).toContainText("Resolve the active cancellation workflow before deletion.");
  }
  await expect(previewDialog.getByLabel("Existing verified refund", { exact: true })).toHaveCount(0);
  await capture(page, viewport, "deletion", "01-permanent-deletion-confirmation");
  await previewDialog.getByRole("button", { name: "Keep sale", exact: true }).click();

  if (viewport === "desktop") {
    const staffContext = await browser.newContext({ viewport: page.viewportSize() ?? undefined });
    try {
      const staffPage = await staffContext.newPage();
      await login(staffPage, "STAFF");
      await staffPage.goto("/sales?searchMode=bill&q=AUDIT-DELETE-9002");
      const row = staffPage.getByRole("row").filter({ hasText: "AUDIT-DELETE-9002" }).first();
      await row.getByRole("checkbox", { name: "Select row sales-final-delete-preview" }).check();
      await staffPage.getByRole("region", { name: "Selected record actions" }).getByRole("button", { name: "Delete", exact: true }).click();
      const staffDialog = staffPage.getByRole("alertdialog");
      await expect(staffDialog.getByText("Administrator password", { exact: true })).toBeVisible();
      await expect(staffDialog.getByRole("button", { name: "Delete permanently", exact: true })).toBeDisabled();
      await capture(staffPage, "desktop", "deletion", "02-staff-administrator-approval");
      await staffDialog.getByRole("button", { name: "Keep sale", exact: true }).click();
    } finally {
      await staffContext.close();
    }

    await page.goto("/sales?searchMode=bill&q=AUDIT-DELETE-9001");
    const deleteRow = page.getByRole("row").filter({ hasText: "AUDIT-DELETE-9001" }).first();
    await expect(deleteRow).toBeVisible();
    await deleteRow.getByRole("checkbox", { name: "Select row sales-final-delete-sale" }).check();
    await page.getByRole("region", { name: "Selected record actions" }).getByRole("button", { name: "Delete", exact: true }).click();
    const paidDialog = page.getByRole("alertdialog");
    await expect(paidDialog.getByRole("heading", { name: "Permanently delete sale?", exact: true })).toBeVisible();
    await expect(paidDialog).toContainText("Posted payments cannot be deleted until persisted reconciliation evidence is available for each payment.");
    await expect(paidDialog.getByRole("button", { name: "Delete permanently", exact: true })).toBeDisabled();
    await paidDialog.getByRole("button", { name: "Keep sale", exact: true }).click();
    await expect(page.getByRole("row").filter({ hasText: "AUDIT-DELETE-9001" })).toBeVisible();

    await page.goto("/sales?searchMode=bill&q=AUDIT-DELETE-9005");
    const eligibleRow = page.getByRole("row").filter({ hasText: "AUDIT-DELETE-9005" }).first();
    await expect(eligibleRow).toBeVisible();
    await eligibleRow.getByRole("checkbox", { name: "Select row sales-final-delete-eligible" }).check();
    await page.getByRole("region", { name: "Selected record actions" }).getByRole("button", { name: "Delete", exact: true }).click();
    const eligibleDialog = page.getByRole("alertdialog");
    await expect(eligibleDialog.getByRole("heading", { name: "Permanently delete sale?", exact: true })).toBeVisible();
    await expect(eligibleDialog.getByLabel("Deletion reason (optional)", { exact: true })).toHaveValue("");
    await expect(eligibleDialog.getByRole("combobox", { name: "Disposition" })).toHaveCount(0);
    await expect(eligibleDialog.getByRole("button", { name: "Delete permanently", exact: true })).toBeEnabled();
    await eligibleDialog.getByRole("button", { name: "Delete permanently", exact: true }).click();
    await expect(eligibleDialog).toBeHidden();
    await expect(page.getByRole("row").filter({ hasText: "AUDIT-DELETE-9005" })).toHaveCount(0);
    await expect(page.getByRole("region", { name: "Selected record actions" })).toHaveCount(0);
  }
});

test("concurrent unified edit and permanent deletion serialize without partial state", async ({ page }) => {
  test.skip(process.env.SALE_FINAL_ACCEPTANCE_MODE !== "true" || page.viewportSize()?.width !== 1440,
    "The concurrent edit/delete race runs once in the dedicated desktop disposable harness.");
  test.setTimeout(90_000);
  await login(page);
  await page.goto("/sales/sales-final-race-sale/edit?returnTo=%2Fsales");
  await expect(page.getByRole("heading", { name: "Edit Sale", exact: true })).toBeVisible();
  const additional = page.locator("details").filter({ hasText: "Guarantor and sale notes" });
  await additional.locator("summary").click();
  await page.getByLabel("Sale Notes", { exact: true }).fill("Concurrent synthetic edit attempt");

  const deletionPage = await page.context().newPage();
  await deletionPage.goto("/sales?searchMode=bill&q=AUDIT-RACE-9003");
  const row = deletionPage.getByRole("row").filter({ hasText: "AUDIT-RACE-9003" }).first();
  await expect(row).toBeVisible();
  await row.getByRole("checkbox", { name: "Select row sales-final-race-sale" }).check();
  await deletionPage.getByRole("region", { name: "Selected record actions" }).getByRole("button", { name: "Delete", exact: true }).click();
  const deletionDialog = deletionPage.getByRole("alertdialog");
  await expect(deletionDialog.getByRole("heading", { name: "Permanently delete sale?", exact: true })).toBeVisible();
  await deletionDialog.getByLabel("Deletion reason (optional)", { exact: true }).fill("Synthetic concurrent edit and deletion test");
  const save = page.getByRole("button", { name: "Save Changes", exact: true });
  const deletePermanently = deletionDialog.getByRole("button", { name: "Delete permanently", exact: true });
  await expect(save).toBeEnabled();
  await expect(deletePermanently).toBeEnabled();
  await Promise.all([save.click(), deletePermanently.click()]);
  const outcome = await Promise.race([
    expect(deletionDialog).toBeHidden().then(() => "deleted" as const),
    expect(deletionDialog.getByRole("alert")).toBeVisible().then(() => "stale" as const),
  ]);
  expect(["deleted", "stale"]).toContain(outcome);
  await deletionPage.close();
});

test("Repeated overlays and route changes leave the application shell scrollable", async ({ page }) => {
  test.setTimeout(60_000);
  const duplicateKeyWarnings: string[] = [];
  let currentInteraction = "login";
  page.on("console", async message => {
    if (/same key|unique.*key/i.test(message.text())) {
      const details = await Promise.all(message.args().map(async argument => {
        try { return JSON.stringify(await argument.jsonValue()); }
        catch { return argument.toString(); }
      }));
      duplicateKeyWarnings.push(`viewport=${page.viewportSize()?.width} route=${page.url()} interaction=${currentInteraction}\n${message.type()}: ${message.text()}\n${details.join("\n")}`);
    }
  });
  await login(page);
  currentInteraction = "open Sales directory with audit-sale search";
  await page.goto("/sales?searchMode=bill&q=AUDIT-1001");

  for (let iteration = 0; iteration < 3; iteration += 1) {
    currentInteraction = `open Filters overlay iteration ${iteration + 1}`;
    await page.getByRole("button", { name: /^Filters/ }).first().click();
    currentInteraction = `open sale date picker iteration ${iteration + 1}`;
    await page.getByRole("button", { name: "Sale date from", exact: true }).click();
    currentInteraction = `open calendar month menu iteration ${iteration + 1}`;
    await page.getByRole("combobox", { name: "Calendar month" }).click();
    currentInteraction = `dismiss calendar and filter overlays iteration ${iteration + 1}`;
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);

    const row = page.getByRole("row").filter({ hasText: "AUDIT-1001" }).first();
    currentInteraction = `open Sale Details iteration ${iteration + 1}`;
    await row.click();
    await expect(page.getByRole("dialog").getByRole("heading", { name: "Bill AUDIT-1001", exact: true })).toBeVisible();
    currentInteraction = `close Sale Details iteration ${iteration + 1}`;
    await page.getByRole("button", { name: "Close sale details" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
  }

  currentInteraction = "navigate Sales to New Sale";
  await page.goto("/sales/new");
  await page.locator("#billNumber").last().fill("9876");
  await page.locator("#fullName").last().fill("Synthetic Calendar Consumer");
  await page.locator("#address").last().fill("Calendar consumer test address");
  await page.locator("#nic").last().fill("998877661234");
  await page.locator("#mobile").last().fill("0708123456");
  currentInteraction = "open New Sale customer record check";
  await page.getByRole("button", { name: "Check Record", exact: true }).last().click();
  const verification = page.getByRole("dialog");
  if (await verification.isVisible().catch(() => false)) {
    await verification.getByText("This is a genuinely new customer", { exact: true }).click();
    await verification.getByRole("button", { name: /Use (new )?customer and continue/ }).click();
    await expect(verification).toBeHidden();
  }
  await expect(page.getByRole("button", { name: "Recheck Record", exact: true })).toBeVisible();
  currentInteraction = "inspect and scroll New Sale shell";
  const shell = page.locator("[data-app-scroll-container]");
  await expect(shell).toBeVisible();
  const initial = await shell.evaluate(element => {
    const node = element as HTMLElement;
    return { top: node.scrollTop, height: node.scrollHeight, clientHeight: node.clientHeight };
  });
  expect(initial.height).toBeGreaterThan(initial.clientHeight + 100);
  await shell.evaluate(element => { (element as HTMLElement).scrollTop = 0; });
  await page.mouse.move(Math.min(700, page.viewportSize()!.width - 20), page.viewportSize()!.height - 120);
  await page.mouse.wheel(0, 500);
  await expect.poll(() => shell.evaluate(element => (element as HTMLElement).scrollTop)).toBeGreaterThan(0);

  currentInteraction = "open New Sale date picker";
  await page.locator("#saleDate").click();
  await page.getByRole("combobox", { name: "Calendar year" }).click();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await shell.evaluate(element => { (element as HTMLElement).scrollTop = 0; });
  await page.mouse.wheel(0, 500);
  await expect.poll(() => shell.evaluate(element => (element as HTMLElement).scrollTop)).toBeGreaterThan(0);

  currentInteraction = "navigate New Sale to Collections";
  await page.goto("/collections?mode=record");
  currentInteraction = "search and select bill in Collections";
  const billSearch = page.locator("#collection-bill");
  await billSearch.fill("AUDIT-1001");
  await page.getByRole("option", { name: /Bill AUDIT-1001/ }).click();
  const collectionDate = page.locator("#collection-day");
  const existingCollectionDate = await collectionDate.innerText();
  await collectionDate.click();
  await expect(page.getByRole("combobox", { name: "Calendar month" })).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Calendar year" })).toBeVisible();
  currentInteraction = "open Collections calendar month menu";
  await page.getByRole("combobox", { name: "Calendar month" }).click();
  await page.getByRole("option", { name: "January", exact: true }).click();
  await expect(collectionDate).toHaveText(existingCollectionDate);
  await page.keyboard.press("Escape");
  expect(duplicateKeyWarnings, `Duplicate React key warning component stacks:\n${duplicateKeyWarnings.join("\n\n")}`).toEqual([]);
});
