import { expect, test, type Page, type TestInfo } from "@playwright/test";
import ExcelJS from "exceljs";

async function signIn(page: Page, role: "ADMIN" | "STAFF") {
  await page.goto("/login", { waitUntil: "commit" });
  if (role === "STAFF") await page.getByText("Staff", { exact: true }).click();
  await page.getByLabel("Username", { exact: true }).fill(process.env["RETURNS_E2E_" + role]!);
  await page.getByLabel("Password", { exact: true }).fill(process.env.RETURNS_E2E_PASSWORD!);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).not.toHaveURL(/\/login/);
}
const shot = (page: Page, info: TestInfo, name: string) =>
  page.screenshot({ path: info.outputPath(name + ".png"), animations: "disabled", caret: "initial" });

test("imports optional inventory, sells it and initializes physical stock", async ({ page }, info) => {
  test.skip(!process.env.DEFERRED_INVENTORY_E2E || info.project.name !== "desktop", "Uses the disposable deferred inventory fixture.");
  test.setTimeout(140_000);
  page.setDefaultTimeout(15_000);
  const issues: string[] = [];
  page.on("pageerror", error => issues.push(error.message));
  page.on("console", message => {
    if (/hydration|outside.*suspense|blocking route|unique .*key.* prop|already executing a query/i.test(message.text())) issues.push(message.text());
  });
  await signIn(page, "ADMIN");
  await page.goto("/products/new", { waitUntil: "commit" });
  await page.getByLabel("Product name").fill("Browser name and price only");
  await page.getByLabel("Selling price (LKR)").fill("1800");
  await expect(page.getByLabel("Opening stock")).toHaveValue("");
  await expect(page.getByLabel("Buying price", { exact: true })).toHaveValue("");
  await shot(page, info, "01-optional-registration");
  await page.getByRole("button", { name: "Register product" }).click();
  await expect(page.getByRole("heading", { name: "Browser name and price only" })).toBeVisible();

  const template = await page.request.get("/products/export?scope=template");
  expect(template.ok()).toBe(true);
  const excel = new ExcelJS.Workbook();
  await excel.xlsx.load(Uint8Array.from(await template.body()).buffer);
  const sheet = excel.getWorksheet("Inventory")!;
  sheet.getRow(2).values = ["Browser Deferred Rice Cooker", "Bowen", "Kitchen", "", "10500", "", ""];
  sheet.getRow(3).values = ["Browser Confirmed Empty", "", "", "", "300", "0", ""];
  sheet.getRow(4).values = ["Browser Recorded Stock", "", "", "120", "300", "4", "1"];
  await page.goto("/products/import", { waitUntil: "commit" });
  await expect(page.getByRole("button", { name: "Choose file" })).toBeVisible();
  await page.locator('input[type="file"]').setInputFiles({ name: "browser-deferred.xlsx",
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: Buffer.from(await excel.xlsx.writeBuffer()) });
  await page.getByRole("button", { name: "Validate & preview" }).click();
  await expect(page.getByText(/Buying price not recorded.*Stock not initialized/)).toBeVisible();
  await expect(page.getByText(/Confirmed zero stock/)).toBeVisible();
  await shot(page, info, "02-excel-preview");
  await page.getByRole("button", { name: "Review and import" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Confirm import" }).click();
  await expect(page.getByText("Import committed", { exact: true })).toBeVisible();
  await page.goto("/products?stock=unknown&q=Browser", { waitUntil: "commit" });
  const deferredLink = page.getByRole("link", { name: "Browser Deferred Rice Cooker" });
  await expect(deferredLink).toBeVisible();
  const detail = await deferredLink.getAttribute("href");
  await expect(page.getByRole("link", { name: "Browser Confirmed Empty" })).toHaveCount(0);
  await shot(page, info, "03-directory-unknown-stock");
  await page.goto("/products?stock=recorded&q=Browser", { waitUntil: "commit" });
  await expect(page.getByRole("link", { name: "Browser Recorded Stock" })).toBeVisible();
  await shot(page, info, "04-directory-recorded-stock");

  await page.goto("/sales/new", { waitUntil: "commit" });
  const bill = "9261";
  for (const [id, value] of Object.entries({
    billNumber: bill, fullName: "Deferred Browser Customer", address: "Synthetic address",
    nic: "420000009261", mobile: "0710009261",
  })) await page.locator("#" + id).fill(value);
  await page.getByRole("button", { name: "Check Record", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Check Customer Records" })).toBeVisible();
  const create = page.getByRole("radio", { name: /This is a genuinely new customer/ });
  if (await create.isVisible()) await create.check();
  await page.getByRole("button", { name: /Use (new )?customer and continue/ }).click();
  await page.locator("#draftProductId").click();
  await page.getByRole("option", { name: "Browser Deferred Rice Cooker", exact: true }).click();
  await expect(page.getByText("Stock not recorded", { exact: true })).toBeVisible();
  await page.locator("#draftQuantity").fill("3");
  await shot(page, info, "05-sale-selection-unknown-stock");
  await page.getByRole("button", { name: "Add product" }).click();
  await page.locator("#advancePayment").fill("31500");
  await page.locator("#saleDate").click();
  const datePicker = page.locator('[data-slot="popover-content"][data-open]');
  await datePicker.getByPlaceholder("YYYY-MM-DD").fill("2024-01-15");
  await datePicker.getByRole("button", { name: "Set date", exact: true }).click();
  await page.locator("#salesEmployeeId").click();
  await page.getByRole("option", { name: "Registration Employee A", exact: true }).click();
  await page.getByRole("button", { name: "Register sale", exact: true }).click();
  await expect(page.getByText("Sale Registered Successfully")).toBeVisible();
  await shot(page, info, "06-sale-registered");

  await page.goto(detail!, { waitUntil: "commit" });
  await expect(page.getByRole("heading", { name: "Browser Deferred Rice Cooker" })).toBeVisible();
  await shot(page, info, "07-details-before-count");
  await page.getByRole("button", { name: "Manage Bowen" }).click();
  await page.getByRole("menuitem", { name: "Initialize Stock" }).click();
  const dialog = page.getByRole("alertdialog");
  await dialog.getByLabel("Actual quantity").fill("50");
  await dialog.getByLabel("Inventory cost per unit").fill("7500");
  await dialog.getByLabel("Reason").fill("Reviewed physical count after the sale");
  await shot(page, info, "08-initialize-stock-dialog");
  await dialog.getByRole("button", { name: "Initialize Stock" }).click();
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await expect(page.getByRole("cell", { name: "50", exact: true })).toBeVisible();
  await expect(page.getByRole("cell", { name: /375,000\.00/ })).toBeVisible();
  await shot(page, info, "09-inventory-after-count");
  await page.getByRole("navigation", { name: "Product details" }).getByRole("link", { name: "Stock Movements", exact: true }).click();
  const initialization = page.getByRole("row").filter({ hasText: "Stock initialized" });
  await expect(initialization).toContainText(/Not recorded to 50/);
  await shot(page, info, "12-opening-movement");
  expect(issues).toEqual([]);
});

test("mobile dark layout separates unknown and confirmed inventory", async ({ page }, info) => {
  test.skip(!process.env.DEFERRED_INVENTORY_E2E || info.project.name !== "mobile", "Uses the disposable mobile fixture.");
  await signIn(page, "ADMIN");
  await page.goto("/products/new", { waitUntil: "commit" });
  await page.getByLabel("Product name").fill("Mobile deferred product");
  await page.getByLabel("Selling price (LKR)").fill("9550");
  await page.getByRole("button", { name: "Switch to dark mode" }).click();
  await expect(page.locator("html")).toHaveClass(/\bdark\b/);
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await shot(page, info, "10-mobile-dark-registration");
  await page.getByRole("button", { name: "Register product" }).click();
  await expect(page.getByRole("heading", { name: "Mobile deferred product" })).toBeVisible();
  await shot(page, info, "11-mobile-dark-details");
});
