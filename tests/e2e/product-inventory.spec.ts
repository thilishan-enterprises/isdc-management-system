import { test, expect, type Page, type TestInfo } from "@playwright/test";
import ExcelJS from "exceljs";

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
  if (process.env.INVENTORY_REGRESSION) return;
  await page.screenshot({ path: info.outputPath(name + ".png"), animations: "disabled", caret: "initial" });
}
async function workbook(page: Page, file: string, values: (string | number)[][]) {
  const excel = new ExcelJS.Workbook();
  const sheet = excel.addWorksheet("Inventory");
  for (const row of values) sheet.addRow(row);
  await page.waitForLoadState("networkidle");
  await page.locator('input[type="file"]').setInputFiles({ name: file,
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: Buffer.from(await excel.xlsx.writeBuffer()) });
}

test("ADMIN manages inventory and posts receipts and Excel imports", async ({ page }, info) => {
  test.skip(!process.env.INVENTORY_E2E || info.project.name !== "desktop", "Uses synthetic inventory on desktop.");
  test.setTimeout(180_000);
  page.setDefaultTimeout(15_000);
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.name));
  page.on("console", message => {
    if (/hydration|unique.*key.*prop|client.query.*already executing|unstable value.*crypto.*prerendering|nativeButton|MenuGroupContext/i.test(message.text()))
      errors.push(message.type());
  });
  await signIn(page, "ADMIN");
  await page.getByRole("link", { name: "Products", exact: true }).first().click();
  await expect(page.getByText("Available stock units", { exact: true })).toBeVisible();
  await shot(page,info,"01-products-statistics");
  await page.getByRole("button", { name: "Hide statistics" }).click();
  await expect(page.getByText("Available stock units", { exact: true })).toHaveCount(0);
  await shot(page,info,"02-products-statistics-hidden");
  await page.getByRole("button", { name: "Show statistics" }).click();
  await page.getByRole("textbox", { name: "Search records" }).fill("Visual Item");
  await expect(page).toHaveURL(/q=Visual/);
  await page.getByRole("button", { name: "Filters", exact: true }).click();
  await page.locator('[aria-label^="Category:"]:visible').click();
  await page.getByRole("option", {name:"Visual Category",exact:true}).click();
  await shot(page,info,"03-product-search");
  await page.getByRole("button", { name: "Apply filters" }).click();
  await expect(page).toHaveURL(/category=Visual/);
  await page.getByRole("button", { name: "Export", exact: false }).click();
  await expect(page.getByRole("menuitem", { name: "Download CSV" })).toHaveAttribute("href", /category=Visual/);
  await page.keyboard.press("Escape");
  await page.goto("/products?stock=low");
  await expect(page.getByRole("link", { name: "Visual Item 21", exact: true })).toBeVisible();
  await shot(page,info,"28-low-stock-filter");
  await page.goto("/products?stock=out");
  await expect(page.getByRole("link", { name: "Visual Item 22", exact: true })).toBeVisible();
  await shot(page,info,"28b-out-of-stock-filter");
  await page.goto("/products/new");
  await page.getByLabel("Product name").fill("Browser Chair");
  await page.locator('[id^="buyingPrice-"]:visible').fill("1200");
  await page.getByLabel("Selling price (LKR)").fill("1600.50");
  await page.getByLabel("Opening stock").fill("9");
  await page.getByRole("radio", {name:/^With Brands/}).click();
  await page.getByRole("radio", {name:/^Without Brands/}).click();
  await expect(page.getByLabel("Selling price (LKR)")).toHaveValue("1600.50");
  await expect(page.getByLabel("Opening stock")).toHaveValue("9");
  await page.getByRole("link", { name: "Products directory" }).click();
  await expect(page.getByText("Unsaved changes", {exact:true})).toBeVisible();
  await page.getByRole("button", { name: "Stay on Page" }).click();
  await expect(page.getByLabel("Product name")).toHaveValue("Browser Chair");
  await expect(page.getByText("Opening inventory cost: LKR 10,800.00")).toBeVisible();
  await shot(page,info,"05-unbranded-registration");
  if (process.env.INVENTORY_COST_REVIEW) {
    await page.getByLabel("Selling price (LKR)").fill("1000");
    await expect(page.getByText("Selling price is below buying price.")).toBeVisible();
    await shot(page,info,"05b-below-cost-warning");
    await page.getByLabel("Selling price (LKR)").fill("1600.50");
  }
  await page.getByRole("button", { name: "Register product" }).click();
  await expect(page.getByRole("heading", { name: "Browser Chair" })).toBeVisible();
  const chairUrl = page.url();
  await expect(page.getByRole("cell", { name: "LKR 10,800.00", exact: true })).toBeVisible();
  await shot(page,info,"07-product-details");
  await page.getByRole("link", { name: "Edit Product" }).click();
  await expect(page).toHaveURL(/\/edit$/);
  const editName = page.getByRole("textbox", { name: /Product name/ });
  await expect(editName).toBeVisible();
  await expect(editName).toHaveValue("Browser Chair");
  await shot(page,info,"08-edit-product");
  await editName.fill("Browser Chair Revised");
  await page.getByRole("button", { name: "Save product details" }).click();
  await expect(page.getByRole("heading", { name:"Browser Chair Revised" })).toBeVisible();
  await page.goto("/products/new");
  await page.getByLabel("Product name").fill("Browser Washer");
  await page.getByRole("radio", {name:/^With Brands/}).click();
  await page.locator("#inventory-brand-0").click();
  await page.getByRole("option", { name:"Visual Brand A" }).click();
  await page.getByLabel("Selling price (LKR)").fill("1400.00");
  await page.locator('[id^="buyingPrice-"]:visible').fill("1100");
  await page.getByRole("button", { name: "Add another brand" }).click();
  await page.locator('[aria-label^="Brand:"]:visible').last().click();
  await expect(page.getByRole("option", { name:"Visual Brand A" })).toBeDisabled();
  await page.getByRole("option", { name:"Visual Brand B" }).click();
  await page.getByLabel("Selling price (LKR)").last().fill("900.25");
  await page.locator('[id^="buyingPrice-"]:visible').last().fill("800");
  await shot(page,info,"06-multi-brand-registration");
  await page.getByRole("button", { name: "Register product" }).click();
  await expect(page.getByRole("heading", { name: "Browser Washer" })).toBeVisible();
  await expect(page.getByRole("cell", { name: "Visual Brand B", exact: true })).toBeVisible();
  await page.getByRole("button", { name:"Manage Visual Brand A" }).click();
  await page.getByRole("menuitem", { name:"Edit variant" }).click();
  await expect(page.getByLabel("Assigned Brand")).toBeVisible();
  await shot(page,info,"brand-variant-editing");
  await page.getByRole("button", { name:"Close dialog" }).click();
  await page.goto("/products?q=Browser+Washer");
  await page.getByRole("button", {name:"Inspect brands for Browser Washer"}).click();
  await expect(page.getByRole("cell", { name: "Visual Brand B", exact: true })).toBeVisible();
  await shot(page,info,"04-multi-brand-product");
  await page.keyboard.press("Escape");
  await page.getByRole("link", { name: "Browser Washer" }).click();
  await page.getByRole("button", {name:"Add Brand", exact:true}).click();
  await shot(page,info,"09-add-brand-to-product");
  await page.getByRole("button", {name:"Close dialog"}).click();
  await page.goto("/products/brands");
  await expect(page.getByText("Visual Brand A",{exact:true})).toBeVisible();
  await shot(page,info,"10-brands");
  if (process.env.INVENTORY_COST_REVIEW) {
    await page.getByRole("link", { name: "Visual Brand A", exact: true }).click();
    await expect(page.getByText("Brand details", { exact: true })).toBeVisible();
    await shot(page,info,"10c-brand-details");
    await page.goto("/products/brands");
  }
  await page.getByRole("button", {name:"Add Brand",exact:true}).click();
  await page.getByRole("textbox", {name:"Brand name",exact:true}).fill("Browser Added Brand");
  await shot(page,info,"10b-brand-registration");
  await page.getByRole("button", {name:"Register brand",exact:true}).last().click();
  await expect(page.getByText("Browser Added Brand", {exact:true})).toBeVisible();
  await page.goto("/products/new");
  await page.getByLabel("Product name").fill("Brand Edit Single Target");
  await page.getByRole("radio", {name:/^With Brands/}).click();
  await page.locator("#inventory-brand-0").click();
  await page.getByRole("option", {name:"Visual Brand A"}).click();
  await page.getByLabel("Selling price (LKR)").fill("2100");
  await page.getByRole("button", {name:"Register product"}).click();
  await expect(page.getByRole("heading", {name:"Brand Edit Single Target"})).toBeVisible();
  await page.getByRole("link", {name:"Edit Product"}).click();
  await expect(page.getByRole("combobox", {name:/Brand: Visual Brand A/})).toBeVisible();
  await shot(page,info,"main-edit-single-brand");
  await page.getByRole("combobox", {name:/Brand: Visual Brand A/}).click();
  await page.getByRole("option", {name:"Browser Added Brand",exact:true}).click();
  await page.getByLabel("Reason for brand reassignment").fill("Correct supplier brand label");
  await page.getByRole("button", {name:"Save product details"}).click();
  await expect(page.getByRole("heading", {name:"Brand Edit Single Target"})).toBeVisible();
  await expect(page.getByRole("cell", {name:"Browser Added Brand",exact:true})).toBeVisible();
  await page.goto("/products?q=Browser+Washer");
  await page.getByRole("link", {name:"Browser Washer"}).click();
  await page.getByRole("link", {name:"Edit Product"}).click();
  await expect(page.getByText("Associated Brands", {exact:true})).toBeVisible();
  await shot(page,info,"main-edit-multiple-brands");
  const multiSelectors = page.locator('button[role="combobox"][aria-label^="Brand for "]');
  await expect(multiSelectors).toHaveCount(2);
  await multiSelectors.first().click();
  await expect(page.getByRole("option", {name:"Visual Brand B",exact:true})).toBeDisabled();
  await page.keyboard.press("Escape");
  await page.goto(chairUrl + "/edit");
  await expect(page.getByText("Unbranded", {exact:true})).toBeVisible();
  await shot(page,info,"main-edit-unbranded");
  await page.goto("/products/new");
  await page.getByLabel("Product name").fill("Brand Edit Restricted Target");
  await page.getByRole("radio", {name:/^With Brands/}).click();
  await page.locator("#inventory-brand-0").click();
  await page.getByRole("option", {name:"Visual Brand A"}).click();
  await page.getByLabel("Selling price (LKR)").fill("1750");
  await page.getByLabel("Opening stock").fill("4");
  await page.getByRole("button", {name:"Register product"}).click();
  await page.getByRole("link", {name:"Edit Product"}).click();
  await expect(page.getByRole("combobox", {name:/Brand: Visual Brand A/})).toBeDisabled();
  await expect(page.getByText(/stock or operational history/)).toBeVisible();
  await shot(page,info,"main-edit-restricted-brand");
  await page.getByLabel("Product name").fill("Brand Edit Restricted Renamed");
  await page.getByRole("button", {name:"Save product details"}).click();
  await expect(page.getByRole("heading", {name:"Brand Edit Restricted Renamed"})).toBeVisible();
  await page.goto("/products/new");
  await page.getByLabel("Product name").fill("Brand Detail Existing Target");
  await page.getByRole("radio", {name:/^With Brands/}).click();
  await page.locator("#inventory-brand-0").click();
  await page.getByRole("option", { name:"Visual Brand B" }).click();
  await page.getByLabel("Selling price (LKR)").fill("1250");
  await page.getByRole("button", { name:"Register product" }).click();
  await expect(page.getByRole("heading", { name:"Brand Detail Existing Target" })).toBeVisible();
  await page.goto("/products/brands?record=visual-inventory-brand-a");
  await page.getByRole("button", { name:"Add Product" }).click();
  await shot(page,info,"brand-details-add-product-dialog");
  await page.getByRole("radio", { name:/New Product/ }).click();
  await page.getByRole("button", { name:"Continue" }).click();
  await expect(page.getByLabel("Product name")).toBeVisible();
  await expect(page.locator("#inventory-brand-0")).toContainText("Visual Brand A");
  await shot(page,info,"brand-details-prefilled-new-product");
  await page.goto("/products/brands?record=visual-inventory-brand-a");
  await page.getByRole("button", { name:"Add Product" }).click();
  await page.getByRole("radio", { name:/Existing Product/ }).click();
  const existingSearch = page.getByRole("combobox", { name:/Eligible product/ });
  await existingSearch.click();
  await page.getByRole("combobox", { name:"Search products" }).fill("Brand Detail Existing Target");
  await page.getByRole("option", { name:"Brand Detail Existing Target", exact:true }).click();
  await page.getByRole("button", { name:"Continue" }).click();
  await expect(page.locator("#inventory-brand--1")).toContainText("Visual Brand A");
  await shot(page,info,"brand-details-existing-product-variant");
  await page.getByLabel("Selling price (LKR)").fill("1350");
  await page.getByRole("button", { name:"Add brand variant", exact:true }).click();
  await expect(page).toHaveURL(/\/products\/brands\?record=visual-inventory-brand-a/);
  await expect(page.getByText("Brand details", { exact:true })).toBeVisible();
  await expect(page.getByRole("cell", { name:"Brand Detail Existing Target", exact:true })).toBeVisible();
  await page.goto("/products/categories");
  await expect(page.getByText("Visual Category",{exact:true})).toBeVisible();
  await shot(page,info,"11-categories");
  if (process.env.INVENTORY_COST_REVIEW) {
    await page.getByRole("link", { name: "Visual Category", exact: true }).click();
    await expect(page.getByText("Category details", { exact: true })).toBeVisible();
    await shot(page,info,"11c-category-details");
    await page.goto("/products/categories");
  }
  await page.getByRole("button", {name:"Add Category",exact:true}).click();
  await page.getByRole("textbox", {name:"Category name",exact:true}).fill("Browser Category");
  await shot(page,info,"11b-category-registration");
  await page.getByRole("button", {name:"Register category",exact:true}).last().click();
  await expect(page.getByText("Browser Category",{exact:true})).toBeVisible();
  await page.goto("/products?q=Browser+Washer");
  await page.getByRole("link",{name:"Browser Washer"}).click();
  await page.getByRole("button", {name:"Add Brand", exact:true}).click();
  await page.locator("#inventory-brand--1").click();
  await page.getByRole("option",{name:"Browser Added Brand",exact:true}).click();
  await page.getByLabel("Selling price (LKR)").fill("1400.00");
  await page.locator('[id^="buyingPrice-"]:visible').fill("1100");
  await page.getByRole("button",{name:"Add brand variant",exact:true}).click();
  await expect(page.getByRole("cell",{name:"Browser Added Brand",exact:true})).toBeVisible();
  await page.goto(chairUrl);
  await page.getByRole("button",{name:"Manage Browser Chair Revised"}).click();
  await page.getByRole("menuitem",{name:"Edit stock item"}).click();
  await page.getByLabel("Proposed selling price",{exact:true}).fill("1800.55");
  await page.getByRole("button",{name:"Review changes"}).click();
  await shot(page,info,"19-price-confirmation");
  await page.getByRole("dialog").getByRole("button",{name:"Save changes"}).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByRole("link",{name:"Price History"}).click();
  await expect(page.getByRole("cell",{name:"LKR 1,800.55"})).toBeVisible();
  await shot(page,info,"20-price-history");
  await page.goto(chairUrl);
  await page.getByRole("link",{name:"Add Stock"}).click();
  await page.locator("#stock-quantity").fill("3");
  if (await page.locator("#stock-buying-price").count()) await page.locator("#stock-buying-price").fill("1150");
  await expect(page.getByText("Purchase total: LKR 3,450.00")).toBeVisible();
  await shot(page,info,"12-individual-stock-in");
  await page.getByRole("button",{name:"Review stock change"}).click();
  await shot(page,info,"12b-receipt-confirmation");
  await page.getByRole("alertdialog").getByRole("button",{name:"Cancel",exact:true}).click();
  await expect(page.locator("#stock-quantity")).toHaveValue("3");
  await page.getByRole("button",{name:"Review stock change"}).click();
  await page.getByRole("alertdialog").getByRole("button",{name:"Post stock"}).click();
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  const receiptUrl = page.url();
  await page.goto(receiptUrl);
  await page.locator("#stock-quantity").fill("2");
  if (await page.locator("#stock-buying-price").count()) await page.locator("#stock-buying-price").fill("1150");
  await page.getByRole("button",{name:"Review stock change"}).click();
  if (process.env.INVENTORY_COST_REVIEW) {
    await page.getByRole("alertdialog").getByRole("button",{name:"Cancel",exact:true}).click();
    await page.locator("#stock-selling-price").fill("1900");
    await expect(page.getByText("Purchase total: LKR 2,300.00")).toBeVisible();
    await shot(page,info,"12c-selling-price-update-receipt");
    await page.getByRole("button",{name:"Review stock change"}).click();
  }
  const concurrentReceipt = await page.context().newPage();
  try {
    await concurrentReceipt.goto(receiptUrl);
    await concurrentReceipt.locator("#stock-quantity").fill("1");
  if (await concurrentReceipt.locator("#stock-buying-price").count()) await concurrentReceipt.locator("#stock-buying-price").fill("1150");
    await concurrentReceipt.getByRole("button",{name:"Review stock change"}).click();
    await concurrentReceipt.getByRole("alertdialog").getByRole("button",{name:"Post stock"}).click();
    await expect(concurrentReceipt.getByRole("alertdialog")).toHaveCount(0);
  } finally { await concurrentReceipt.close(); }
  await page.getByRole("alertdialog").getByRole("button",{name:"Post stock"}).click();
  await expect(page.getByRole("alertdialog").getByText(/Stock changed since review/)).toBeVisible();
  await page.getByRole("button",{name:"Refresh reviewed balances"}).click();
  await expect(page.locator("#stock-quantity")).toHaveValue("2");
  await page.getByRole("button",{name:"Review stock change"}).click();
  await page.getByRole("alertdialog").getByRole("button",{name:"Post stock"}).click();
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await page.goto(chairUrl);
  if (process.env.INVENTORY_COST_REVIEW) {
    await expect(page.getByRole("cell", { name: "LKR 1,900.00", exact: true })).toBeVisible();
    await expect(page.getByRole("cell", { name: "LKR 1,150.00", exact: true })).toBeVisible();
    await shot(page,info,"07b-product-details-posted-cost");
    await page.getByRole("link",{name:"Price History"}).click();
    await expect(page.getByRole("cell",{name:"Actual buying",exact:true}).first()).toBeVisible();
    await expect(page.getByRole("cell",{name:"Selling",exact:true}).first()).toBeVisible();
    await shot(page,info,"20b-actual-buying-and-selling-history");
    await page.goto(chairUrl);
  }
  await page.getByRole("button",{name:"Manage Browser Chair Revised"}).click();
  await page.getByRole("menuitem",{name:"Adjust stock",exact:true}).click();
  await page.locator("#stock-quantity").fill("3");
  if (await page.locator("#stock-buying-price").count()) await page.locator("#stock-buying-price").fill("1150");
  await page.getByLabel("Cost basis").selectOption("AVERAGE");
  await shot(page,info,"15-increasing-adjustment");
  await page.locator("#inventory-reason").click();
  await page.getByRole("option",{name:"Physical count correction"}).click();
  await page.getByLabel(/Notes/).fill("Synthetic increase after stock count");
  await page.getByRole("button",{name:"Review stock change"}).click();
  await page.getByRole("alertdialog").getByRole("button",{name:"Post stock"}).click();
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await page.reload();
  await page.locator("#stock-quantity").fill("3");
  if (await page.locator("#stock-buying-price").count()) await page.locator("#stock-buying-price").fill("1150");
  await page.locator("#inventory-direction").click();
  await page.getByRole("option",{name:"Decrease stock"}).click();
  await shot(page,info,"16-decreasing-adjustment");
  await page.locator("#inventory-reason").click();
  await page.getByRole("option",{name:"Physical count correction"}).click();
  await page.getByLabel(/Notes/).fill("Synthetic stock count");
  await page.locator("#stock-quantity").fill("100");
  await page.getByRole("button",{name:"Review stock change"}).click();
  await expect(page.getByRole("alert").filter({ hasText: "keeps the resulting stock" })).toBeVisible();
  await shot(page,info,"17-insufficient-stock");
  await page.locator("#stock-quantity").fill("1");
  if (await page.locator("#stock-buying-price").count()) await page.locator("#stock-buying-price").fill("1150");
  await page.getByRole("button",{name:"Review stock change"}).click();
  await page.getByRole("alertdialog").getByRole("button",{name:"Post stock"}).click();
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await page.goto("/products/stock?mode=batch");
  const search = page.getByLabel("Find stock item");
  for (let i = 1; i <= 20; i++) {
    const name = "Visual Item " + String(i).padStart(2,"0");
    await search.fill(name);
    await expect(page.getByRole("button",{name:new RegExp(name)})).toBeVisible();
    await search.press("ArrowDown");
    await search.press("Enter");
    await page.locator("#stock-quantity").fill("1");
    await page.locator("#stock-buying-price").fill("1150");
    await page.locator("#stock-quantity").press("Enter");
    if(i===3) await shot(page,info,"13-batch-stock-in");
  }
  await expect(page.getByText("20 stock items · 20 units",{exact:true})).toBeVisible();
  await search.hover();
  await page.mouse.wheel(0, 620);
  await expect.poll(() => page.locator("[data-slot=sidebar-inset]").evaluate(element => element.scrollTop)).toBeGreaterThan(100);
  await expect(page.getByRole("button",{name:"Review batch"})).toBeInViewport();
  await shot(page,info,"14-twenty-entry-receipt");
  await page.getByRole("button",{name:"Review batch"}).click();
  await page.getByRole("alertdialog").getByRole("button",{name:"Post stock"}).click();
  await expect(page.getByText("20 stock items · 20 units",{exact:true})).toHaveCount(0);
  await page.goto("/products/movements");
  await expect(page.getByRole("cell",{name:"Stock In",exact:true}).first()).toBeVisible();
  await shot(page,info,"18-stock-movements");
  if (process.env.INVENTORY_COST_REVIEW) {
    await page.getByRole("button", { name: "View movement" }).first().click();
    await expect(page.getByText("Movement cost", { exact: true })).toBeVisible();
    await shot(page,info,"18b-movement-cost-evidence");
    await page.keyboard.press("Escape");
  }
  await page.goto("/products/import");
  await expect(page.getByRole("button",{name:"Choose file"})).toBeVisible();
  await shot(page,info,"21-product-excel-import");
  const headers = ["Product Name","Brand","Category","Buying Price","Selling Price","Opening Stock","Low Stock Threshold"];
  await workbook(page,"invalid-products.xlsx",[headers,["Browser Chair Revised","","",300,500,1,0]]);
  await page.getByRole("button",{name:"Validate & preview"}).click();
  await expect(page.getByText(/Product already exists/)).toBeVisible();
  await shot(page,info,"22-import-validation-errors");
  await workbook(page,"browser-products.xlsx",[headers,["Browser Excel Product","","",1250,1200,1,0]]);
  await page.getByRole("button",{name:"Validate & preview"}).click();
  await expect(page.getByText("1 rows · 0 with errors")).toBeVisible();
  await expect(page.getByText("Selling price is below buying price.",{exact:true})).toBeVisible();
  await shot(page,info,"23-valid-import-preview");
  await page.getByRole("button",{name:"Review and import"}).click();
  await page.getByRole("alertdialog").getByRole("button",{name:"Confirm import"}).click();
  await expect(page.getByRole("link",{name:"View committed import"})).toBeVisible();
  await page.goto("/products/import?kind=stock");
  await workbook(page,"browser-receipt.xlsx",[["Product Name","Brand","Received Quantity","Buying Price per Unit","New Selling Price","Reference or Notes"],["Browser Excel Product","",2,"1000","","Synthetic receipt"]]);
  await page.getByRole("button",{name:"Validate & preview"}).click();
  await expect(page.getByText("1 rows · 0 with errors")).toBeVisible();
  await shot(page,info,"24-stock-receipt-import");
  await page.getByRole("button",{name:"Review and import"}).click();
  await page.getByRole("alertdialog").getByRole("button",{name:"Confirm import"}).click();
  await page.getByRole("link",{name:"View committed import"}).click();
  await expect(page.getByRole("cell",{name:"browser-receipt.xlsx",exact:true})).toBeVisible();
  await shot(page,info,"25-import-history");
  await page.goto(chairUrl);
  await page.getByRole("button",{name:"Deactivate",exact:true}).click();
  await page.getByLabel("Reason").fill("Synthetic lifecycle review");
  await shot(page,info,"26-deactivation-confirmation");
  await page.getByRole("button",{name:"Confirm status change"}).click();
  await expect(page.getByRole("button",{name:"Reactivate",exact:true})).toBeVisible();
  await shot(page,info,"27-inactive-product");
  await page.getByRole("button",{name:"Reactivate",exact:true}).click();
  await page.getByLabel("Reason").fill("Synthetic reactivation");
  await page.getByRole("button",{name:"Confirm status change"}).click();
  await expect(page.getByRole("button",{name:"Deactivate",exact:true})).toBeVisible();
  expect(errors).toEqual([]);
});

test("cost visibility is restricted to ADMIN and initialization is reviewable", async ({ page }, info) => {
  test.skip(!process.env.INVENTORY_COST_REVIEW_BILL || info.project.name !== "desktop", "Uses the authenticated cost review database.");
  await signIn(page, "ADMIN");
  await page.goto("/products/visual-inventory-legacy");
  await expect(page.getByRole("cell", { name: "Not fully known" })).toBeVisible();
  await shot(page, info, "32-unknown-cost");
  await page.getByRole("button",{name:"Manage Visual Unknown Cost"}).click();
  await page.getByRole("menuitem",{name:"Initialize inventory cost"}).click();
  await page.getByLabel("Reviewed unit cost (LKR)", { exact: true }).fill("50000");
  await page.getByLabel("Reason", { exact: true }).fill("Reviewed synthetic supplier documentation");
  await page.getByText("I reviewed the stock quantity and supporting cost evidence.").click();
  await expect(page.getByText("Resulting inventory cost: LKR 600,000.00")).toBeVisible();
  await shot(page, info, "33-cost-initialization");
  await page.getByRole("button", { name: "Review initialization" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await shot(page, info, "34-initialization-confirmation");
  await page.getByRole("button", { name: "Record reviewed cost" }).click();
  await expect(page.getByRole("cell", { name: "LKR 600,000.00" })).toBeVisible();
  await shot(page, info, "35-initialized-inventory");

  const bill = process.env.INVENTORY_COST_REVIEW_BILL!;
  const details = async (browserPage: Page, role: "ADMIN" | "STAFF") => {
    await browserPage.goto("/sales?q=" + encodeURIComponent(bill));
    await browserPage.getByRole("cell", { name: bill, exact: true }).first().click();
    const dialog = browserPage.getByRole("dialog");
    await expect(dialog.getByText("Purchased products", { exact: true })).toBeVisible();
    if (role === "ADMIN") await expect(dialog.getByText(/Original gross profit/i)).toBeVisible();
    else await expect(dialog.getByText(/Original gross profit|Cost not recorded/i)).toHaveCount(0);
    await shot(browserPage, info, role === "ADMIN" ? "36-admin-sale-cost" : "37-staff-sale-details");
  };
  await details(page,"ADMIN");
  const context = await page.context().browser()!.newContext();
  try {
    const staff = await context.newPage();
    await signIn(staff,"STAFF");
    const serialized = await staff.request.get("/sales/new");
    expect(serialized.ok()).toBe(true);
    expect(await serialized.text()).not.toMatch(/\b(?:knownInventoryCost|buyingReference|buyingPrice|averageCost|recordedCost|originalGrossProfit)\b/);
    await details(staff,"STAFF");
  } finally {
    await context.close();
  }
});

test("inventory access, responsive views and theme", async ({ page }, info) => {
  test.skip(!process.env.INVENTORY_E2E || info.project.name !== "mobile", "Uses mobile inventory review.");
  await signIn(page,"ADMIN");
  for (const theme of ["light","dark"]) {
    await page.evaluate(value => localStorage.setItem("theme",value),theme);
    await page.goto("/products");
    await expect(page.locator("html")).toHaveClass(new RegExp(`\\b${theme}\\b`));
    for (const width of [320,390,768,1024,1440]) {
      await page.setViewportSize({width,height:850});
      await expect(page.getByRole("table")).toBeVisible();
      await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
      await expect.poll(() => page.getByRole("button",{name:"Hide statistics"}).evaluate(button => {
        const actions = button.parentElement?.parentElement;
        return actions ? Math.abs(actions.getBoundingClientRect().right - button.getBoundingClientRect().right) : Infinity;
      })).toBeLessThan(2);
      const toggleBox = await page.getByRole("button",{name:"Hide statistics"}).boundingBox();
      const exportBox = await page.getByRole("button",{name:"Import",exact:true}).boundingBox();
      expect(Math.abs(toggleBox!.y - exportBox!.y)).toBeLessThan(2);
      await shot(page,info,`${theme==="dark"?"30":"29"}-${theme}-${width}`);
      if (width === 390 || width === 768) {
        await page.goto("/products/stock?mode=batch");
        await expect(page.getByRole("heading",{name:"Batch preview"})).toBeVisible();
        await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
        await shot(page,info,`31-batch-${theme}-${width}`);
        await page.goto("/products");
        await expect(page.getByRole("table")).toBeVisible();
      }
    }
  }
  const context=await page.context().browser()!.newContext();
  try {
    const staff=await context.newPage();
    await signIn(staff,"STAFF");
    await staff.goto("/products");
    await expect(staff).toHaveURL(/\/dashboard/);
    await staff.goto("/sales/new");
    await expect(staff.getByRole("button",{name:"Check Record"})).toBeVisible();
  } finally { await context.close(); }
});

test("restored original cost is visible in authenticated inventory movement history", async ({ page }, info) => {
  test.skip(!process.env.INVENTORY_RETURN_COST_PRODUCT || info.project.name !== "desktop", "Uses persisted return cost evidence.");
  await signIn(page, "ADMIN");
  await page.goto(`/products/${process.env.INVENTORY_RETURN_COST_PRODUCT}?tab=movements&type=RETURN_RESTOCK`);
  await expect(page.getByRole("cell",{name:"Return Restoration",exact:true}).first()).toBeVisible();
  await page.getByRole("button",{name:"View movement"}).first().click();
  await expect(page.getByText("Movement cost",{exact:true})).toBeVisible();
  await expect(page.getByText(/LKR (700.01|1,400.02)/).first()).toBeVisible();
  await shot(page, info,"38-original-return-cost");
});

