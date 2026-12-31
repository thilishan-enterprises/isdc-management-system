import { expect, test, type Locator, type Page, type TestInfo } from "@playwright/test";

const fixture = process.env.COLLECTIONS_E2E ? JSON.parse(process.env.COLLECTIONS_E2E) as {
  collector: string; browserBill: string; batchFirst: number; batchLast: number; day: string;
} : null;

async function signIn(page: Page, role: "ADMIN" | "STAFF") {
  await page.goto("/login");
  if (role === "STAFF") await page.getByText("Staff", { exact: true }).click();
  await page.getByLabel("Username", { exact: true }).fill(process.env[`RETURNS_E2E_${role}`]!);
  await page.getByLabel("Password", { exact: true }).fill(process.env.RETURNS_E2E_PASSWORD!);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).not.toHaveURL(/\/login/);
}

async function shot(page: Page, info: TestInfo, name: string) {
  await expect(page.getByRole("status").filter({ hasText: /^Loading/i })).toHaveCount(0);
  await page.screenshot({ path: info.outputPath(`${name}.png`), animations: "disabled", caret: "initial" });
}

async function expectTableTypography(table: Locator) {
  await expect(table).toBeVisible();
  const head = table.locator("thead th").first();
  const cell = table.locator("tbody td:not([colspan])").first();
  await expect(head).toHaveCSS("font-size", "11px");
  await expect(head).toHaveCSS("font-weight", "600");
  await expect(head).toHaveCSS("padding-top", "8px");
  await expect(cell).toHaveCSS("font-size", "12px");
  await expect(cell).toHaveCSS("line-height", "16px");
  await expect(cell).toHaveCSS("padding-left", "12px");
  await expect(cell).toHaveCSS("padding-top", "6px");
  await expect(cell).toHaveCSS("vertical-align", "middle");
  // A dialog's opening scale can temporarily reduce the rendered row height.
  await expect.poll(async () => (await cell.locator("..").boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(48);
}

async function chooseOption(page: Page, label: string, option: string) {
  await page.getByLabel(label).filter({ visible: true }).click();
  await page.getByRole("option", { name: option, exact: true }).click();
}

async function chooseDate(page: Page, date: string) {
  await page.getByLabel("Collection date").filter({ visible: true }).click();
  await page.getByRole("textbox", { name: "Date (YYYY-MM-DD)" }).fill(date);
  await page.getByRole("button", { name: "Set date", exact: true }).click({ timeout: 10_000 });
}

async function chooseBill(page: Page, bill: string) {
  const search = page.getByRole("combobox", { name: "Find a bill" });
  await search.fill(bill);
  await expect(page.getByRole("option", { name: new RegExp(`Bill ${bill}`) })).toBeVisible();
  await search.press("ArrowDown");
  await search.press("Enter");
  await expect(page.getByLabel("Actual amount (LKR)")).toBeFocused();
}

test("restores a collection draft after reload and reopens bill search after clearing", async ({ page }, info) => {
  test.skip(!fixture || info.project.name !== "desktop", "Uses the isolated desktop Collections fixture.");
  test.setTimeout(60_000);
  await signIn(page, "ADMIN");
  await page.goto("/collections?mode=record");
  const search = page.getByRole("combobox", { name: "Find a bill" });
  await expect(search).toBeEnabled();
  await expect(search).toBeFocused();

  await chooseBill(page, fixture!.browserBill);
  const amount = page.getByLabel("Actual amount (LKR)");
  await amount.fill("1");
  await expect(page).toHaveURL(/draft=/);
  await page.reload();

  await expect(page.getByLabel("Actual amount (LKR)")).toHaveValue("1");
  await expect(page.getByRole("combobox", { name: "Find a bill" })).toHaveCount(0);
  await page.getByRole("button", { name: "Clear Bill", exact: true }).click();
  const discard = page.getByRole("alertdialog", { name: "Discard this entry?" });
  await expect(discard).toBeVisible();
  await discard.getByRole("button", { name: "Discard entry", exact: true }).click();

  await expect(search).toBeEnabled();
  await expect(search).toBeFocused();
  await search.fill(fixture!.browserBill);
  await expect(page.getByRole("option", { name: new RegExp(`Bill ${fixture!.browserBill}`) })).toBeVisible();

  await page.goto("/collections?mode=record&draft=00000000-0000-4000-8000-000000000000");
  const unavailableDraftSearch = page.getByRole("combobox", { name: "Find a bill" });
  await expect(unavailableDraftSearch).toBeEnabled();
  await expect(unavailableDraftSearch).toBeFocused();
});

test("reviews a gross payment and separate employee expense", async ({ page }, info) => {
  test.skip(!fixture || info.project.name !== "mobile", "Uses the isolated mobile collections fixture.");
  await signIn(page, "STAFF");
  await page.goto("/collections?mode=record");
  await chooseBill(page, "8832");
  await chooseOption(page, "Collected by", "Test Collector");
  await chooseDate(page, fixture!.day);
  await page.getByLabel("Actual amount (LKR)").fill("5000");
  await page.getByText("Collection expense", { exact: true }).click();
  await page.getByLabel("Collection expense (LKR)").fill("1000");
  await page.getByLabel("Expense description").fill("Synthetic site visit");
  await expect(page.getByText(/Net collection LKR 4,000\.00.*LKR 400\.00/)).toBeVisible();
  await shot(page, info, "expenses-individual-mobile");
  await page.getByRole("button", { name: "Review Collection" }).click();
  const dialog = page.getByRole("alertdialog", { name: "Review collection" });
  await expect(dialog.getByText("Bill reference", { exact: true })).toBeVisible();
  await expect(dialog.getByText("Bill 8832", { exact: true })).toBeVisible();
  await expect(dialog.getByText("Collection amount", { exact: true })).toBeVisible();
  await expect(dialog.getByText("LKR 5,000.00", { exact: true })).toBeVisible();
  await expect(dialog.getByText("Expense", { exact: true })).toBeVisible();
  await expect(dialog.getByText("Net collection", { exact: true })).toBeVisible();
  await expect(dialog.getByText("LKR 4,000.00", { exact: true })).toBeVisible();
  await expect(dialog.getByText("Expected allocation", { exact: true })).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "Confirm Collection", exact: true })).toHaveClass(/bg-emerald-700/);
  await shot(page, info, "commission-review-mobile");
});

test("reviews shared expenses on a batch", async ({ page }, info) => {
  test.skip(!fixture || info.project.name !== "desktop", "Uses the isolated desktop Collections fixture.");
  await signIn(page, "STAFF");
  await page.goto("/collections/batch");
  await chooseOption(page, "Collected by", "Test Collector");
  await chooseDate(page, fixture!.day);
  await chooseBill(page, "8832");
  await page.getByLabel("Actual amount (LKR)").fill("5000");
  await expect(page.getByLabel("Collection expense (LKR)")).toHaveCount(0);
  await page.getByRole("button", { name: "Add to Batch" }).click();
  await page.getByText("Shared batch expense", { exact: true }).click();
  await page.getByLabel("Shared batch expense (LKR)").fill("500");
  await page.getByLabel("Expense description", { exact: true }).filter({ visible: true }).fill("Synthetic shared transport");
  await shot(page, info, "batch-shared-expense");
  await page.getByRole("button", { name: "Review Batch", exact: true }).click();
  const review = page.getByRole("alertdialog", { name: "Review batch" });
  await expect(review).toContainText("Confirm this batch collection?");
  await expect(review.getByText("Bill 8832", { exact: true })).toHaveCount(0);
  await expect(review.getByRole("button", { name: "Cancel", exact: true })).toBeVisible();
  await expect(review.getByRole("button", { name: "Confirm Batch", exact: true })).toBeVisible();
  await shot(page, info, "batch-expense-review");
});

test("keeps Driver duty and its vehicle selector out of normal batch entry", async ({ page }, info) => {
  test.skip(!fixture || info.project.name !== "desktop", "Uses the isolated desktop Collections fixture.");
  await signIn(page, "STAFF");
  await page.goto("/collections/batch");
  await chooseOption(page, "Collected by", "Test Collector");
  await chooseDate(page, "2024-02-10");
  await chooseBill(page, "8832");
  await expect(page.getByRole("checkbox", { name: "Also assign Driver duty for this date" })).toHaveCount(0);
  await expect(page.getByText("Vehicle association for this Driver date:", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("combobox", { name: "Vehicle", exact: true })).toHaveCount(0);
});

test("records and reviews multiple payments for one bill", async ({ page }, info) => {
  test.skip(!fixture || info.project.name !== "desktop", "Uses the isolated desktop Collections fixture.");
  test.setTimeout(90_000);
  await signIn(page, "ADMIN");
  await page.goto("/collections?mode=record");
  await page.getByRole("button", { name: "Multiple Payments for One Bill" }).click();
  await chooseBill(page, "8832");
  await chooseOption(page, "Collected by", "Test Collector");
  await chooseDate(page, fixture!.day);
  await page.getByLabel("Actual amount (LKR)").fill("1000");
  await page.getByRole("button", { name: "Add Payment" }).click();
  await expect(page.getByRole("heading", { name: "Unsaved payments for this bill" })).toBeVisible();
  await expect(page.getByText("1 payment", { exact: true })).toBeVisible();
  await page.getByLabel("Collection date").click();
  await page.getByRole("textbox", { name: "Date (YYYY-MM-DD)" }).fill("2024-02-02");
  await page.getByRole("button", { name: "Set date", exact: true }).click();
  await page.getByLabel("Actual amount (LKR)").fill("2000");
  await chooseOption(page, "Payment method", "Bank transfer");
  await page.getByRole("button", { name: "Add Payment" }).click();
  await expect(page.getByText("2 payments", { exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Multiple payment summary" })).toContainText("LKR 3,000.00");
  await shot(page, info, "multiple-payments-draft");
  await page.getByRole("row").filter({ hasText: "LKR 2,000.00" }).getByRole("button", { name: "Edit payment 2" }).click();
  await expect(page.getByLabel("Actual amount (LKR)")).toHaveValue("2000.00");
  await page.getByRole("button", { name: "Cancel edit" }).click();
  await page.getByRole("button", { name: "Review Payments" }).click();
  const review = page.getByRole("alertdialog", { name: "Review multiple payments" });
  await expect(review.getByText("Bill 8832", { exact: true })).toBeVisible();
  await expect(review.getByText("Payments", { exact: true })).toBeVisible();
  await expect(review.getByText("Total payment amount", { exact: true })).toBeVisible();
  await expect(review.getByText("LKR 3,000.00", { exact: true })).toBeVisible();
  await expect(review.getByText("Projected outstanding")).toHaveCount(0);
  await shot(page, info, "multiple-payments-review");
  await page.getByRole("button", { name: "Confirm Payments" }).click();
  await expect(page.locator("[data-sonner-toast]").filter({ hasText: "Multiple payments recorded" })).toBeVisible();
  await page.getByRole("link", { name: /Reference/ }).click();
  await expect(page.getByRole("heading", { name: "Multiple payments for one bill" })).toBeVisible();
  await expect(page.getByText("2024-02-01 · Bill 8832")).toBeVisible();
  await expect(page.getByText("2024-02-02 · Bill 8832")).toBeVisible();
  await expect(page.getByText("Bank transfer", { exact: true })).toBeVisible();
  await shot(page, info, "multiple-payments-receipt");
});

test("records a backdated collection and a twenty-bill batch", async ({ page }, info) => {
  test.skip(!fixture || info.project.name !== "desktop", "Uses dedicated synthetic collection fixtures.");
  test.setTimeout(240_000);
  const warnings: string[] = [];
  page.on("console", message => { if (/unique.*key.*prop|client.query.*already executing|hydration|did not match/i.test(message.text())) warnings.push(message.type()); });
  page.on("pageerror", error => warnings.push(error.name));
  const data = fixture!;
  await signIn(page, "ADMIN");
  await page.goto("/collections");
  await expect(page.getByText("Collectible outstanding")).toBeVisible();
  await expectTableTypography(page.getByRole("table"));
  await expect(page.getByText("Today’s collections", { exact: true }).locator("..")).toContainText("LKR 3.00");
  await expect(page.getByText("This month", { exact: true }).locator("..")).toContainText("LKR 3.00");
  await shot(page, info, "01-overview");
  const sidebar = page.getByRole("button", { name: "Toggle Sidebar", exact: true }).filter({ visible: true }).first();
  await sidebar.click();
  await expect(page.locator('[data-state="collapsed"][data-collapsible="icon"]')).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await shot(page, info, "01b-overview-collapsed-sidebar");
  await sidebar.click();
  const toolbar = page.getByRole("group", { name: "Collections toolbar" });
  const toggle = toolbar.getByRole("button", { name: /(?:Hide|Show) statistics/ });
  const tooltip = page.locator('[data-slot="tooltip-content"]');
  await toggle.hover();
  await expect(tooltip.filter({ hasText: "Hide statistics" })).toBeVisible();
  const toggleOffset = () => toggle.evaluate(button => {
    const buttonBounds = button.getBoundingClientRect();
    const toolbarBounds = button.closest('[role="group"]')!.getBoundingClientRect();
    return { right: toolbarBounds.right - buttonBounds.right, top: buttonBounds.top - toolbarBounds.top };
  });
  const togglePosition = await toggleOffset();
  const table = page.getByRole("table");
  const tableWithStats = await table.boundingBox();
  await toggle.focus();
  await toggle.press("Enter");
  await expect(page.getByText("Collectible outstanding")).toBeHidden();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(toggle).toBeFocused();
  await expect.poll(toggleOffset).toEqual(togglePosition);
  expect((await table.boundingBox())!.y).toBeLessThan(tableWithStats!.y);
  await shot(page, info, "01c-statistics-hidden");
  await toggle.blur();
  await page.mouse.move(0, 0);
  await toggle.hover();
  await expect(tooltip.filter({ hasText: "Show statistics" })).toBeVisible();
  await toggle.click();
  await expect(page.getByText("Collectible outstanding")).toBeVisible();
  await page.getByRole("link", { name: "Record Collection", exact: true }).click();
  await expect(page.getByRole("heading", {name:"Payment entry"})).toBeVisible();
  await shot(page, info, "02a-individual-initial");
  const search = page.getByRole("combobox", { name: "Find a bill" });
  await search.fill(data.browserBill);
  await expect(page.getByRole("option", { name: /Bill 8801/ })).toBeVisible();
  await shot(page, info, "02-individual-search");
  await search.press("ArrowDown");
  await search.press("Enter");
  await expect(page.getByLabel("Actual amount (LKR)")).toBeFocused();
  await chooseOption(page, "Collected by", "Test Collector");
  await page.getByLabel("Collection date").click();
  await page.getByRole("textbox", { name: "Date (YYYY-MM-DD)" }).fill("2099-01-01");
  await expect(page.getByRole("button", { name: "Set date", exact: true })).toBeDisabled();
  await page.keyboard.press("Escape");
  await chooseDate(page, data.day);
  await shot(page, info, "03-individual-form");
  await page.getByLabel("Actual amount (LKR)").fill("500");
  await expect(page.getByText(/Outstanding after payment/)).toContainText("69,500.00");
  await shot(page, info, "03b-partial-payment");
  await page.getByLabel("Actual amount (LKR)").fill("21000");
  await expect(page.getByText("Expected allocation")).toBeVisible();
  await page.getByText("Installments affected", { exact: true }).click();
  await shot(page, info, "04-individual-allocation");
  await page.getByRole("button", { name: "Review Collection" }).click();
  await shot(page, info, "04b-individual-review");
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByLabel("Actual amount (LKR)")).toHaveValue("21000");
  await expect(page.getByRole("button", { name: "Review Collection" })).toBeFocused();
  await page.getByRole("button", { name: "Review Collection" }).click();
  await page.getByRole("button", { name: "Confirm Collection" }).click();
  await expect(page.locator("[data-sonner-toast]").filter({ hasText: "Collection recorded" })).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "Collection recorded" })).toBeVisible();
  await shot(page, info, "05-individual-saved");
  await page.getByRole("link", { name: "Batch Collection", exact: true }).click();
  await expect(page).toHaveURL(/\/collections\/batch(?:\?|$)/);
  await expect(page.getByText("Unsaved batch entries")).toBeVisible();
  const entryPosition = await page.getByLabel("Find a bill").boundingBox();
  const batchPosition = await page.getByText("Unsaved batch entries", { exact: true }).boundingBox();
  expect(batchPosition!.x).toBeGreaterThan(entryPosition!.x);
  await shot(page, info, "06-empty-batch");
  await chooseOption(page, "Collected by", "Test Collector");
  await chooseDate(page, data.day);
  await search.fill(String(data.batchFirst));
  await expect(page.getByRole("option", { name: /Bill 8802/ })).toBeVisible();
  await shot(page, info, "07-batch-search");
  for (let bill = data.batchFirst; bill <= data.batchLast; bill++) {
    await chooseBill(page, String(bill));
    if (bill % 2) await chooseOption(page, "Payment method", "Bank transfer");
    const amount = page.getByLabel("Actual amount (LKR)");
    await amount.fill("10");
    if (bill === data.batchFirst) await shot(page, info, "08-batch-quick-entry");
    await amount.press("Enter");
    await expect(search).toBeFocused();
    if (bill === data.batchFirst + 1) await shot(page, info, "09-batch-multiple");
  }
  await expect(page.getByText("20 payments", { exact: true })).toBeVisible();
  await chooseBill(page, "8823");
  await page.getByLabel("Actual amount (LKR)").fill("10");
  await page.getByRole("button", { name: "Add to Batch" }).click();
  await expect(page.getByText("21 payments", { exact: true })).toBeVisible();
  await page.getByRole("row").filter({ has: page.getByText("Bill 8823", { exact: true }) }).getByRole("button", { name: "Remove" }).click();
  await expect(page.getByText("20 payments", { exact: true })).toBeVisible();
  await expect(page.getByLabel("Collection date").filter({ visible: true })).toBeDisabled();
  await expect(page.getByLabel("Collected by").filter({ visible: true })).toBeDisabled();
  await shot(page, info, "10-batch-twenty");
  await page.locator('[data-slot="sidebar-inset"]').evaluate(element => { element.scrollTop = 550; });
  await expect(page.getByRole("region", {name:"Batch summary"}).getByRole("button",{name:"Review Batch"})).toBeInViewport();
  await shot(page, info, "10b-sticky-summary");
  await page.getByRole("button", { name: "Edit payment 1", exact: true }).click();
  await expect(page.getByRole("button", { name: "Update entry" })).toBeVisible();
  await shot(page, info, "11-edit-entry");
  await page.getByLabel("Actual amount (LKR)").fill("75000");
  await page.getByRole("button", { name: "Update entry" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "outstanding balance" })).toBeVisible();
  await shot(page, info, "13-validation-error");
  await page.getByLabel("Actual amount (LKR)").fill("10");
  await page.getByRole("button", { name: "Update entry" }).click();
  await chooseDuplicate(page, data.batchFirst);
  await page.getByRole("link", { name: "Back to Collections", exact: true }).click();
  const unsaved = page.getByRole("alertdialog", { name: "Unsaved changes" });
  await unsaved.getByRole("button", { name: "Stay on Page" }).click();
  await expect(page.getByText("20 payments", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Review Batch" }).click();
  await expect(page.getByRole("alertdialog").getByText("Total LKR 200.00")).toBeVisible();
  await shot(page, info, "12-review-batch");
  const competing = await page.context().newPage();
  await competing.goto("/collections?mode=record&record=collection-sale-2");
  await expect(competing.getByLabel("Actual amount (LKR)")).toBeFocused();
  await chooseOption(competing, "Collected by", "Test Collector");
  await chooseDate(competing, data.day);
  await competing.getByLabel("Actual amount (LKR)").fill("100");
  await competing.getByRole("button", { name: "Review Collection" }).click();
  await competing.getByRole("button", { name: "Confirm Collection" }).click();
  await expect(competing.getByRole("status").filter({ hasText: "Collection recorded" })).toBeVisible();
  await competing.close();
  await page.getByRole("button", { name: "Confirm Batch" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Bill 8802: This bill changed" })).toBeVisible();
  await expect(page.getByRole("alertdialog").getByText("20 payments", { exact: true })).toBeVisible();
  await shot(page, info, "13b-stale-balance");
  await page.getByRole("button", { name: "Refresh bill balance" }).click();
  await page.getByRole("button", { name: "Review Batch" }).click();
  await page.getByRole("button", { name: "Confirm Batch" }).click();
  await expect(page.locator("[data-sonner-toast]").filter({ hasText: "Batch recorded" })).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "Batch recorded" })).toBeVisible();
  await shot(page, info, "14-batch-saved");
  await page.getByRole("link", { name: /Reference/ }).click();
  await expect(page.getByRole("heading", { name: "Batch details" })).toBeVisible();
  await expect(page.getByRole("table").filter({ visible: true })).toContainText("Bank transfer");
  await shot(page, info, "15-batch-details");
  await page.getByRole("table").getByRole("link",{name:/^88\d\d$/}).first().click();
  await expect(page.getByRole("heading",{name:"Collection details"})).toBeVisible();
  await expect(page.getByRole("table").getByText(/Installment 1/).first()).toBeVisible();
  await shot(page, info, "15b-batch-payment-allocation");
  await page.getByRole("link",{name:"Back to Payment History"}).click();
  await page.getByRole("button", { name: /Collection date range/ }).click();
  await expect(page.getByRole("button", { name: "Apply", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Filters", exact: true }).click();
  await shot(page, info, "15f-history-filters");
  await page.getByRole("combobox").filter({ hasText: "All methods" }).click();
  await page.getByRole("option", { name: "Bank transfer", exact: true }).click();
  await expect(page).toHaveURL(/method=BANK_TRANSFER/);
  await expect(page.getByRole("button", { name: "Filters (1)", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.locator("#toolbar-filter-employee").click();
  await expect(page.getByRole("option",{name:"Test Collector"})).toBeVisible();
  await shot(page, info, "15c-searchable-collector");
  await page.getByRole("option",{name:"Test Collector"}).click();
  await expect(page).toHaveURL(/employee=collection-collector/);
  await page.getByRole("textbox",{name:"Search records"}).fill("8802");
  await expect(page).toHaveURL(/q=8802/);
  await page.getByRole("button",{name:"Clear All"}).click();
  await expect(page).not.toHaveURL(/method=|employee=/);
  await expect(page.getByRole("textbox",{name:"Search records"})).toHaveValue("8802");
  await shot(page, info, "15d-clear-all");
  await page.goto("/collections?view=payments&q=8801");
  await expect(page.getByRole("table")).toContainText("8801");
  await shot(page, info, "15e-payment-history");
  await page.getByRole("link", { name: "Batch History", exact: true }).click();
  await expect(page.getByRole("table").filter({ visible: true })).toContainText("LKR 200.00");
  await shot(page, info, "16-batch-history");
  await page.getByRole("textbox", { name: "Search records" }).fill("8802");
  await expect(page).toHaveURL(/q=8802/);
  const batchRow = page.getByRole("row").filter({hasText:"LKR 200.00"});
  await batchRow.focus();
  await batchRow.press("Enter");
  await expect(page.getByRole("heading",{name:"Batch details"})).toBeVisible();
  await expect(page.getByText("LKR 100.00",{exact:true}).first()).toBeVisible();
  await page.getByRole("link",{name:"Back to Collections"}).click();
  await expect(page).toHaveURL(/view=batches/);
  await expect(page).toHaveURL(/q=8802/);
  await page.getByRole("link", { name: "Due & overdue", exact: true }).click();
  await expect(page.getByRole("columnheader", { name: "Next unpaid due" })).toBeVisible();
  await page.getByRole("textbox", { name: "Search records" }).fill("8801");
  await expect(page).toHaveURL(/q=8801/);
  await expect(page.getByRole("table").filter({ visible: true })).toContainText("8801");
  await expect(page.getByRole("table").filter({ visible: true })).toContainText("LKR 49,000.00");
  await shot(page, info, "17-due-overdue");
  await page.goto("/sales?search=8801");
  const directory = page.getByRole("textbox", { name: "Search records" });
  await directory.fill("8801");
  await page.getByRole("row").filter({ has: page.getByText("8801", { exact: true }) }).click();
  const saleDetails = page.getByRole("dialog");
  await expect(saleDetails.getByRole("link", { name: "Record Collection" })).toHaveAttribute("href", /record=collection-sale-1/);
  await shot(page, info, "18-sales-integration");
  await page.goto("/dashboard");
  await expect(page.getByText("Today's Collections", { exact: true }).locator("..")).toContainText("LKR 3.00");
  await page.goto("/customers");
  await expect(page.getByRole("textbox", { name: "Search records" })).toBeVisible();
  await shot(page, info, "22-customers-reference");
  expect(warnings).toEqual([]);
});

async function chooseDuplicate(page: Page, bill: number) {
  const search = page.getByRole("combobox", { name: "Find a bill" });
  await search.fill(String(bill));
  await page.getByRole("option", { name: new RegExp(`Bill ${bill}`) }).click();
  await expect(page.getByRole("alert").filter({ hasText: "already in the batch" })).toBeVisible();
}

test("STAFF can choose collectors and use responsive Collections", async ({ page }, info) => {
  test.skip(!fixture || info.project.name !== "mobile", "Covers STAFF and responsive views.");
  test.setTimeout(100_000);
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.name));
  await signIn(page, "STAFF");
  const markup = await page.request.get("/collections?mode=record&record=collection-sale-32");
  expect(markup.ok()).toBe(true);
  expect(/\b(?:knownInventoryCost|buyingPrice|recordedCost|originalGrossProfit)\b/.test(await markup.text())).toBe(false);
  await page.goto("/collections?mode=record");
  await chooseBill(page, "8832");
  await chooseOption(page, "Collected by", "Test Collector");
  await shot(page, info, "19-staff");
  await page.goto("/collections?mode=record");
  await chooseBill(page, "8833");
  await chooseOption(page, "Collected by", "Test Collector");
  await chooseDate(page, fixture!.day);
  await page.getByRole("button",{name:"Full outstanding"}).click();
  await expect(page.getByText("This payment settles the outstanding balance.")).toBeVisible();
  await shot(page, info, "19b-final-balance");
  await page.getByRole("button",{name:"Review Collection"}).click();
  await page.getByRole("button",{name:"Confirm Collection"}).click();
  await expect(page.getByRole("status").filter({hasText:"Collection recorded"})).toBeVisible();
  await page.goto("/collections");
  for (const theme of ["light", "dark"]) {
    await page.evaluate(value => localStorage.setItem("theme", value), theme);
    await page.reload();
    await expect(page.locator("html")).toHaveClass(new RegExp(`\\b${theme}\\b`));
    for (const width of [320, 390, 768, 1024, 1440, 1680]) {
      await page.setViewportSize({ width, height: 880 });
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      if (width < 640) {
        await expect.poll(async () => (await page.getByRole("textbox", { name: "Search records" }).boundingBox())?.width ?? 0)
          .toBeGreaterThan(width - 75);
      }
      const toggle = page.getByRole("group", { name: "Collections toolbar" }).getByRole("button", { name: "Hide statistics" });
      const position = await toggle.boundingBox();
      await toggle.click();
      await expect(page.getByText("Collectible outstanding")).toHaveCount(0);
      const show = page.getByRole("button", { name: "Show statistics" });
      expect(await show.boundingBox()).toEqual(position);
      await show.click();
      await shot(page, info, `20-overview-${theme}-${width}`);
    }
  }
  await page.goto("/employees");
  await expect(page).toHaveURL(/\/dashboard/);
  await page.setViewportSize({ width: 390, height: 880 });
  await page.goto("/collections/batch");
  await chooseOption(page, "Collected by", "Test Collector");
  await chooseBill(page, "8832");
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await shot(page, info, "21-mobile-batch-dark");
  expect(errors).toEqual([]);
});

test("filters eligible batch bills only when requested and posts across salesmen", async ({ page }, info) => {
  test.skip(!fixture, "Uses synthetic collection fixtures.");
  await signIn(page, info.project.name === "desktop" ? "ADMIN" : "STAFF");
  await page.goto("/collections/batch");
  const search = page.getByRole("combobox", { name: "Find a bill" });
  const filter = page.getByRole("checkbox", { name: "Only sales assigned to selected salesman" });
  const other = page.getByRole("option", { name: /Bill 8801/ });
  await expect(filter).not.toBeChecked();
  await search.fill("8801");
  await expect(other).toBeVisible();
  await chooseOption(page, "Collected by", "Test Collector");
  await expect(other).toBeVisible();
  await chooseDate(page, fixture!.day);
  for (const bill of ["8834", "8836", "8840", "9968"]) {
    await search.fill(bill);
    await expect(page.getByText("No eligible bills found.", { exact: true })).toBeVisible();
    await expect(page.getByRole("option", { name: new RegExp(`Bill ${bill}`) })).toHaveCount(0);
  }
  await search.fill("8837");
  await expect(page.getByRole("option", { name: /Bill 8837/ })).toBeVisible();
  await chooseBill(page, "8801");
  await page.getByLabel("Actual amount (LKR)").fill("10");
  await page.getByLabel("Actual amount (LKR)").press("Enter");
  await expect(search).toBeFocused();
  await search.fill("8801");
  await expect(other).toBeVisible();
  await filter.check();
  await expect(page.getByText("No matching sales assigned to this salesman. Try searching all eligible sales.")).toBeVisible();
  await expect(other).toHaveCount(0);
  await expect(search).toHaveValue("8801");
  await search.fill("8802");
  await expect(page.getByRole("option", { name: /Bill 8802/ })).toBeVisible();
  await search.fill("8801");
  await filter.uncheck();
  await expect(search).toHaveValue("8801");
  await expect(other).toBeVisible();
  await expect(page.getByRole("row").filter({ hasText: "8801" })).toBeVisible();
  await expectTableTypography(page.getByRole("table"));
  await expect(page.getByText("Total LKR 10.00", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Review Batch", exact: true }).click();
  await page.getByRole("button", { name: "Confirm Batch", exact: true }).click();
  await expect(page.locator("[data-sonner-toast]").filter({ hasText: "Batch recorded" })).toBeVisible();
});

test("uses Products navigation and table styling for Collections", async ({ page }, info) => {
  test.skip(!fixture || info.project.name !== "desktop", "Compares authenticated product and collection directories.");
  test.setTimeout(70_000);
  await signIn(page, "ADMIN");
  await page.goto("/products", { waitUntil: "domcontentloaded" });
  const productNav = page.getByRole("navigation", { name: "Inventory views" });
  const activeProduct = productNav.getByRole("link", { name: "Products", exact: true });
  await expect(activeProduct).toHaveAttribute("aria-current", "page");
  const tabStyle = (link: Locator) => link.evaluate(element => {
    const { minHeight, paddingInlineStart, borderBottomWidth, borderBottomColor, fontSize, color, gap } = getComputedStyle(element);
    return { minHeight, paddingInlineStart, borderBottomWidth, borderBottomColor, fontSize, color, gap };
  });
  const productTab = await tabStyle(activeProduct);
  await expectTableTypography(page.getByRole("table").first());
  await shot(page, info, "30-products-directory-reference");
  await page.goto("/products/stock?mode=batch", { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { name: "Batch Stock In", exact: true })).toBeVisible();
  await shot(page, info, "31-batch-stock-in-reference");

  await page.goto("/collections", { waitUntil: "domcontentloaded" });
  const collectionNav = page.getByRole("navigation", { name: "Collections views" });
  const overview = collectionNav.getByRole("link", { name: "Overview" });
  await expect(overview).toHaveAttribute("aria-current", "page");
  expect(await tabStyle(overview)).toEqual(productTab);
  await expectTableTypography(page.getByRole("table"));
  await expect(page.getByRole("checkbox")).toHaveCount(0);
  await shot(page, info, "32-collections-directory");
  const search = page.getByRole("textbox", { name: "Search records" });
  await search.fill("no-matching-bill-for-parity");
  await expect(page.getByText("No matching payments", { exact: true })).toBeVisible();
  await shot(page, info, "33-collections-empty");
  for (const label of ["Due & overdue", "Payment History", "Batch History"]) {
    const tab = collectionNav.getByRole("link", { name: label, exact: true });
    await tab.click();
    await expect(tab).toHaveAttribute("aria-current", "page");
    await expect(collectionNav.locator('[aria-current="page"]')).toHaveCount(1);
  }
  await page.getByRole("link", { name: "Batch Collection", exact: true }).click();
  await expect(collectionNav.getByRole("link", { name: "Batch History", exact: true })).toHaveAttribute("aria-current", "page");
  await page.getByRole("link", { name: "Back to Collections", exact: true }).click();
  await expect(page).toHaveURL(/view=batches/);
});

test("shares the Sales typography across standard tables", async ({ page }, info) => {
  test.skip(!fixture || info.project.name !== "desktop", "Compares the authenticated directories using synthetic records.");
  await signIn(page, "ADMIN");
  for (const path of ["/sales?q=8801", "/customers", "/sales/new", "/employees", "/collections?view=due",
    "/collections?view=payments", "/collections?view=batches", "/dashboard", "/sales/collection-sale-1/edit"]) {
    await page.goto(path);
    const table = page.getByRole("table").filter({ has: page.locator("tbody td:not([colspan])") }).first();
    await expectTableTypography(table);
    if (path.startsWith("/sales?")) {
      const rowHeight = (await table.locator("tbody tr").first().boundingBox())!.height;
      expect(rowHeight).toBeLessThanOrEqual(49);
      await table.getByRole("row").filter({ has: page.getByText("8801", { exact: true }) }).click();
      const dialog = page.getByRole("dialog");
      await expectTableTypography(dialog.getByRole("table").filter({ has: page.locator("tbody td") }).first());
    }
  }
  await page.goto("/customers/import");
  const [chooser] = await Promise.all([
    page.waitForEvent("filechooser"),
    page.getByRole("button", { name: "Choose File", exact: true }).first().click(),
  ]);
  await chooser.setFiles({
    name: "table-typography.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("Full Name,NIC,Phone,Address\r\nSynthetic Import,200019876543,0777654381,Synthetic address"),
  });
  await page.getByRole("button", { name: "Validate & Preview" }).click();
  await expectTableTypography(page.getByRole("table"));
  const history = await page.context().newPage();
  await history.goto("/customers/import/history");
  await expectTableTypography(history.getByRole("table"));
});

test("scrolls from the Collections page body with twenty batch entries", async ({ page }, info) => {
  test.skip(!fixture, "Uses synthetic collection fixtures.");
  test.setTimeout(100_000);
  page.setDefaultTimeout(12_000);
  const mobile = info.project.name === "mobile";
  const viewport = page.viewportSize()!;
  await signIn(page, mobile ? "STAFF" : "ADMIN");
  const shell = page.locator('[data-slot="sidebar-inset"]');
  const header = shell.locator(":scope > header");
  async function scrollBody() {
    await shell.evaluate(element => { element.scrollTop = 0; });
    await expect.poll(() => shell.evaluate(element => element.scrollHeight - element.clientHeight)).toBeGreaterThan(0);
    const { x, width, y } = (await shell.boundingBox())!;
    const point = { x: Math.round(x + width * 0.22), y: Math.round(y + 245) };
    const headerTop = (await header.boundingBox())!.y;
    if (mobile) {
      const client = await page.context().newCDPSession(page);
      await client.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
      for (const offset of [30, 65, 105, 140]) {
        await client.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ ...point, y: point.y - offset }] });
      }
      await client.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await client.detach();
    } else {
      await page.mouse.move(point.x, point.y);
      await page.mouse.wheel(0, 350);
    }
    await expect.poll(() => shell.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
    await expect.poll(async () => (await header.boundingBox())!.y).toBe(headerTop);
  }

  await page.setViewportSize({ width: viewport.width, height: 390 });
  // Standalone history and due tables use an internal scroll body, covered by shared-table.spec.ts.
  for (const query of ["", "?mode=record&record=collection-sale-1"]) {
    await page.goto("/collections" + query, { waitUntil:"domcontentloaded", timeout:25_000 });
    await expect(shell.getByRole("heading", { name: "Collections", exact: true })).toBeVisible();
    await scrollBody();
  }

  await page.goto("/collections/batch", { waitUntil:"domcontentloaded", timeout:25_000 });
  await chooseOption(page, "Collected by", "Test Collector");
  await chooseDate(page, fixture!.day);
  for (let bill = fixture!.batchFirst; bill <= fixture!.batchLast; bill++) {
    await chooseBill(page, String(bill));
    const amount = page.getByLabel("Actual amount (LKR)");
    await amount.fill("1");
    await amount.press("Enter");
  }
  await expect(page.getByText("20 payments", { exact: true })).toBeVisible();
  await scrollBody();
  await expect(page.getByRole("region", { name: "Draft payments" }).or(page.getByLabel("Draft payments"))).toBeVisible();
});
