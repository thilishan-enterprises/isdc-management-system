import { expect, test, type Page, type TestInfo } from "@playwright/test";

const fixture = process.env.COLLECTIONS_E2E ? JSON.parse(process.env.COLLECTIONS_E2E) as {
  collector: string; browserBill: string; batchFirst: number; batchLast: number; day: string;
} : null;

async function signIn(page: Page, role: "ADMIN" | "STAFF") {
  await page.goto("/login");
  await page.getByLabel("Username").fill(process.env[`RETURNS_E2E_${role}`]!);
  await page.getByLabel("Password").fill(process.env.RETURNS_E2E_PASSWORD!);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).not.toHaveURL(/\/login/);
}

async function shot(page: Page, info: TestInfo, name: string) {
  await page.screenshot({ path: info.outputPath(`${name}.png`), animations: "disabled" });
}

async function chooseOption(page: Page, label: string, option: string) {
  await page.getByLabel(label).filter({ visible: true }).click();
  await page.getByRole("option", { name: option, exact: true }).click();
}

async function chooseDate(page: Page, date: string) {
  await page.getByLabel("Collection date").filter({ visible: true }).click();
  await page.getByRole("textbox", { name: "Date (YYYY-MM-DD)" }).fill(date);
  await page.getByRole("button", { name: "Set date", exact: true }).click();
}

async function chooseBill(page: Page, bill: string) {
  const search = page.getByRole("combobox", { name: "Find a bill" });
  await search.fill(bill);
  await expect(page.getByRole("option", { name: new RegExp(`Bill ${bill}`) })).toBeVisible();
  await search.press("ArrowDown");
  await search.press("Enter");
  await expect(page.getByLabel("Actual amount (LKR)")).toBeFocused();
}

test("records a backdated collection and a twenty-bill batch", async ({ page }, info) => {
  test.skip(!fixture || info.project.name !== "desktop", "Uses dedicated synthetic collection fixtures.");
  test.setTimeout(120_000);
  const warnings: string[] = [];
  page.on("console", message => { if (/unique.*key.*prop|client.query.*already executing|hydration|did not match/i.test(message.text())) warnings.push(message.type()); });
  page.on("pageerror", error => warnings.push(error.name));
  const data = fixture!;
  await signIn(page, "ADMIN");
  await page.goto("/collections");
  await expect(page.getByText("Collectible outstanding")).toBeVisible();
  await expect(page.getByText("Today’s collections", { exact: true }).locator("..")).toContainText("LKR 3.00");
  await expect(page.getByText("This month", { exact: true }).locator("..")).toContainText("LKR 3.00");
  await shot(page, info, "01-overview");
  const sidebar = page.getByRole("button", { name: "Toggle Sidebar", exact: true }).filter({ visible: true }).first();
  await sidebar.click();
  await expect(page.locator('[data-state="collapsed"][data-collapsible="icon"]')).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await shot(page, info, "01b-overview-collapsed-sidebar");
  await sidebar.click();
  await page.getByRole("button", { name: "Hide statistics" }).click();
  await expect(page.getByText("Collectible outstanding")).toBeHidden();
  await page.getByRole("button", { name: "Show statistics" }).click();
  await expect(page.getByText("Collectible outstanding")).toBeVisible();
  await page.getByRole("link", { name: "Record Collection", exact: true }).click();
  await chooseOption(page, "Collected by", "Test Collector");
  await page.getByLabel("Collection date").click();
  await page.getByRole("textbox", { name: "Date (YYYY-MM-DD)" }).fill("2099-01-01");
  await expect(page.getByRole("button", { name: "Set date", exact: true })).toBeDisabled();
  await page.keyboard.press("Escape");
  await chooseDate(page, data.day);
  const search = page.getByRole("combobox", { name: "Find a bill" });
  await search.fill(data.browserBill);
  await expect(page.getByRole("option", { name: /Bill 8801/ })).toBeVisible();
  await shot(page, info, "02-individual-search");
  await search.press("ArrowDown");
  await search.press("Enter");
  await expect(page.getByLabel("Actual amount (LKR)")).toBeFocused();
  await shot(page, info, "03-individual-form");
  await page.getByLabel("Actual amount (LKR)").fill("21000");
  await expect(page.getByText("Expected allocation")).toBeVisible();
  await page.getByText("Installments affected", { exact: true }).click();
  await shot(page, info, "04-individual-allocation");
  await page.getByRole("button", { name: "Review Collection" }).click();
  await shot(page, info, "04b-individual-review");
  await page.getByRole("button", { name: "Confirm & Save Collection" }).click();
  await expect(page.locator("[data-sonner-toast]").filter({ hasText: "Collection recorded" })).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "Collection recorded" })).toBeVisible();
  await shot(page, info, "05-individual-saved");
  await page.getByRole("link", { name: "Batch Collection", exact: true }).click();
  await expect(page).toHaveURL(/\/collections\/batch$/);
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
  await page.getByRole("button", { name: "Edit", exact: true }).first().click();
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
  await expect(page.getByText("Total LKR 200.00")).toBeVisible();
  await shot(page, info, "12-review-batch");
  const competing = await page.context().newPage();
  await competing.goto("/collections?mode=record&record=collection-sale-2");
  await chooseOption(competing, "Collected by", "Test Collector");
  await chooseDate(competing, data.day);
  await chooseBill(competing, String(data.batchFirst));
  await competing.getByLabel("Actual amount (LKR)").fill("100");
  await competing.getByRole("button", { name: "Review Collection" }).click();
  await competing.getByRole("button", { name: "Confirm & Save Collection" }).click();
  await expect(competing.getByRole("status").filter({ hasText: "Collection recorded" })).toBeVisible();
  await competing.close();
  await page.getByRole("button", { name: "Confirm & Save Batch" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Bill 8802: This bill changed" })).toBeVisible();
  await expect(page.getByText("20 payments", { exact: true })).toBeVisible();
  await shot(page, info, "13b-stale-balance");
  await page.getByRole("button", { name: "Refresh bill balance" }).click();
  await page.getByRole("button", { name: "Review Batch" }).click();
  await page.getByRole("button", { name: "Confirm & Save Batch" }).click();
  await expect(page.locator("[data-sonner-toast]").filter({ hasText: "Batch recorded" })).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "Batch recorded" })).toBeVisible();
  await shot(page, info, "14-batch-saved");
  await page.getByRole("link", { name: /Reference/ }).click();
  await expect(page.getByRole("heading", { name: "Batch details" })).toBeVisible();
  await expect(page.getByRole("table").filter({ visible: true })).toContainText("Bank transfer");
  await shot(page, info, "15-payment-history");
  await page.getByRole("table").getByText("Details", { exact: true }).first().click();
  await expect(page.getByRole("table").getByText(/Installment 1/).filter({ visible: true }).first()).toBeVisible();
  await shot(page, info, "15b-batch-payment-allocation");
  await page.getByRole("button", { name: /Collection date range/ }).click();
  await expect(page.getByRole("button", { name: "Apply", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("combobox").filter({ hasText: "All methods" }).click();
  await page.getByRole("option", { name: "Bank transfer", exact: true }).click();
  await expect(page).toHaveURL(/method=BANK_TRANSFER/);
  await page.getByRole("link", { name: "Batch History", exact: true }).click();
  await expect(page.getByRole("table").filter({ visible: true })).toContainText("LKR 200.00");
  await shot(page, info, "16-batch-history");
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
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.name));
  await signIn(page, "STAFF");
  await page.goto("/collections?mode=record");
  await chooseOption(page, "Collected by", "Test Collector");
  await chooseBill(page, "8832");
  await shot(page, info, "19-staff");
  await page.goto("/collections");
  for (const theme of ["light", "dark"]) {
    await page.evaluate(value => localStorage.setItem("theme", value), theme);
    await page.reload();
    await expect(page.locator("html")).toHaveClass(new RegExp(`\\b${theme}\\b`));
    for (const width of [320, 390, 768, 1024, 1440, 1680]) {
      await page.setViewportSize({ width, height: 880 });
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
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
  await expect(page.getByText("Total LKR 10.00", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Review Batch", exact: true }).click();
  await page.getByRole("button", { name: "Confirm & Save Batch", exact: true }).click();
  await expect(page.locator("[data-sonner-toast]").filter({ hasText: "Batch recorded" })).toBeVisible();
});

test("scrolls from the Collections page body with twenty batch entries", async ({ page }, info) => {
  test.skip(!fixture, "Uses synthetic collection fixtures.");
  test.setTimeout(100_000);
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
  for (const query of ["", "?view=due", "?view=payments", "?view=batches", "?mode=record&record=collection-sale-1"]) {
    await page.goto("/collections" + query);
    await expect(shell.getByRole("heading", { name: "Collections", exact: true })).toBeVisible();
    await scrollBody();
  }

  await page.goto("/collections/batch");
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
