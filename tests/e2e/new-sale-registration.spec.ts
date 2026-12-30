import { expect, test, type Page, type TestInfo } from "@playwright/test";

async function select(page: Page, selector: string, name: string) {
  await page.locator(selector).click();
  await page.getByRole("option", { name, exact: true }).click();
  await expect(page.locator(selector)).toContainText(name);
}

async function createArea(page: Page, value: string) {
  await page.locator("#area").click();
  await page.getByRole("combobox", { name: "Search collection areas" }).fill(value);
  const create = page.getByRole("option", { name: `Create area: ${value}`, exact: true });
  const existing = page.getByRole("option", { name: value, exact: true });
  await expect(create.or(existing).first()).toBeVisible();
  if (await create.isVisible()) await create.click();
  else await existing.click();
  await expect(page.locator("#area")).toContainText(value);
}

async function date(page: Page, selector: string, value: string) {
  await page.locator(selector).click();
  const picker = page.locator('[data-slot="popover-content"][data-open]');
  await picker.getByPlaceholder("YYYY-MM-DD").fill(value);
  await picker.getByRole("button", { name: "Set date", exact: true }).click();
}

async function shot(page: Page, info: TestInfo, name: string) {
  await page.screenshot({ path: info.outputPath(name + ".png"), animations: "disabled" });
}

test("allows guarantor details to change after Check Record and registers the final value", async ({ page }, info) => {
  test.skip(process.env.ISDC_GUARANTOR_ONLY !== "true", "Requires the focused disposable guarantor fixture.");
  test.setTimeout(65_000);
  const bill = process.env.SALE_GUARANTOR_BILL!;
  await page.goto("/login");
  await page.getByText("Staff", { exact: true }).click();
  await page.getByLabel("Username", { exact: true }).fill(process.env.RETURNS_E2E_STAFF!);
  await page.getByLabel("Password", { exact: true }).fill(process.env.RETURNS_E2E_PASSWORD!);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  await page.goto("/sales/new");
  await verifyCustomer(page, bill, info);

  const recheck = page.getByRole("button", { name: "Recheck Record", exact: true });
  const guarantor = page.locator("#guarantorDetails");
  const additionalDetails = page.locator("details").filter({ has: guarantor });
  if (!(await additionalDetails.evaluate((element) => (element as HTMLDetailsElement).open))) {
    await additionalDetails.locator("summary").click();
  }
  await expect(guarantor).toBeEnabled();
  await guarantor.fill("Temporary guarantor details");
  await expect(recheck).toBeVisible();
  await guarantor.fill("");
  await expect(recheck).toBeVisible();
  await guarantor.fill("Final guarantor details");
  await expect(recheck).toBeVisible();

  await select(page, "#draftProductId", "Synthetic Registration Product");
  await page.getByRole("button", { name: "Add product", exact: true }).click();
  await date(page, "#saleDate", process.env.SALE_GUARANTOR_SALE_DATE!);
  await date(page, "#firstInstallmentDate", process.env.SALE_GUARANTOR_FIRST_DATE!);
  await page.locator("#advancePayment").fill("0");
  await page.locator("#monthlyInstallmentAmount").fill("250");
  await select(page, "#salesEmployeeId", "Synthetic Eligible Driver");
  await page.getByRole("button", { name: "Register sale", exact: true }).click();
  await expect(page.locator("[data-sonner-toast]").filter({ hasText: `Bill #${bill}` })).toBeVisible();
});

async function verifyCustomer(page: Page, bill: string, info: TestInfo) {
  for (const [id, value] of Object.entries({
    billNumber: bill, fullName: `Registration Browser ${bill}`, address: "Synthetic address",
    nic: `42000000${bill}`, mobile: `071000${bill}`,
  })) await page.locator(`#${id}`).fill(value);
  await page.getByRole("button", { name: "Check Record", exact: true }).click();
  await expect(page.locator("#fullName")).toHaveValue(`Registration Browser ${bill}`);
  const dialog = page.getByRole("dialog", { name: "Check Customer Records" });
  const noMatch = page.getByRole("status").filter({ hasText: "Customer record verified" });
  await expect(dialog.or(noMatch)).toBeVisible();
  if (await dialog.isVisible()) {
    await shot(page, info, "00-matching-customer-modal");
    const newCustomer = page.getByRole("radio", { name: /This is a genuinely new customer/ });
    if (await newCustomer.isVisible()) await newCustomer.check();
    await page.getByRole("button", { name: /Use (new )?customer and continue/ }).click();
  }
}

test("opens a matched customer's latest bill read-only in the record check dialog", async ({ page }) => {
  test.skip(!process.env.SALE_REGISTRATION_E2E, "Requires the isolated New Sale registration fixture.");
  await page.goto("/login");
  await page.getByText("Admin", { exact: true }).click();
  await page.getByLabel("Username", { exact: true }).fill(process.env.RETURNS_E2E_ADMIN!);
  await page.getByLabel("Password", { exact: true }).fill(process.env.RETURNS_E2E_PASSWORD!);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).not.toHaveURL(/\/login/);
  await page.goto("/sales/new");
  for (const [id, value] of Object.entries({
    billNumber: "9193",
    fullName: "Registration Browser 9191",
    address: "Synthetic address",
    nic: "420000009191",
    mobile: "0710009191",
  })) await page.locator(`#${id}`).fill(value);
  await page.getByRole("button", { name: "Check Record", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Check Customer Records" });
  await expect(dialog).toBeVisible();
  const latestBill = dialog.getByRole("button", { name: "9191", exact: true });
  await expect(latestBill).toBeVisible();
  await latestBill.click();
  await expect(dialog.getByRole("region", { name: "Details for bill 9191" })).toBeVisible();
  await expect(dialog.getByRole("heading", { name: "Bill 9191", exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "Close bill details", exact: true }).click();
  await expect(dialog.getByRole("heading", { name: "Bill 9191", exact: true })).toHaveCount(0);
  await expect(page).toHaveURL(/\/sales\/new$/);
  await dialog.getByRole("button", { name: "Back to Form", exact: true }).click();
  await expect(dialog).toHaveCount(0);
});

test("shows a Driver suggestion, a deliberate override and already assigned state", async ({ page }, info) => {
  test.skip(!process.env.SALE_DRIVER_E2E || info.project.name !== "desktop", "Requires disposable Driver fixtures.");
  await page.goto("/login");
  await page.getByText("Staff", { exact: true }).click();
  await page.getByLabel("Username", { exact: true }).fill(process.env.RETURNS_E2E_STAFF!);
  await page.getByLabel("Password", { exact: true }).fill(process.env.RETURNS_E2E_PASSWORD!);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).not.toHaveURL(/\/login/);
  await page.goto("/sales/new");
  await verifyCustomer(page, "9193", info);
  await date(page, "#saleDate", "2026-01-15");
  await select(page, "#salesEmployeeId", "Registration Employee A");
  const driver = page.getByRole("checkbox", { name: "Also assign Driver duty for this date" });
  await expect(driver).toBeChecked();
  await shot(page, info, "sale-driver-suggestion");
  await driver.uncheck();
  await expect(driver).not.toBeChecked();
  await shot(page, info, "sale-driver-override");
  await date(page, "#saleDate", "2026-01-16");
  await expect(page.getByText("Driver is already assigned for this date.")).toBeVisible();
  await expect(driver).toHaveCount(0);
  await shot(page, info, "sale-driver-already-assigned");
});

test("registers with an explicitly selected active salesman", async ({ page }, info) => {
  test.skip(!process.env.SALE_REGISTRATION_E2E, "Requires disposable registration fixtures.");
  test.setTimeout(65_000);
  page.setDefaultTimeout(12_000);
  const admin = info.project.name === "desktop";
  const role = admin ? "ADMIN" : "STAFF";
  test.skip(Boolean(process.env.SALE_SELECTION_BEFORE) && !admin, "The baseline uses the desktop layout.");
  const bill = admin ? "9191" : "9192";
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.name));
  page.on("console", message => {
    if (/hydration|unique.*key.*prop|client.query.*already executing|unstable value.*crypto|blocking route/i.test(message.text())) errors.push(message.text().match(/unstable value.*while prerendering/i)?.[0] ?? message.type());
  });
  await page.goto("/login");
  if (role === "STAFF") await page.getByText("Staff", { exact: true }).click();
  await page.getByLabel("Username", { exact: true }).fill(process.env[`RETURNS_E2E_${role}`]!);
  await page.getByLabel("Password", { exact: true }).fill(process.env.RETURNS_E2E_PASSWORD!);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).not.toHaveURL(/\/login/);
  if (admin) {
    await page.goto("/sales");
    const newSale = page.getByRole("link", { name: "Add New Sale", exact: true });
    await newSale.click();
    await expect(page).toHaveURL(/\/sales\/new$/);
    await expect(page.locator("#billNumber")).toBeVisible();
    await page.reload();
    await expect(page.locator("#billNumber")).toBeVisible();
    await page.goto("/sales");
    await newSale.click();
  } else await page.goto("/sales/new");
  await expect(page.locator("#billNumber")).toBeVisible();
  await expect(page.locator("#advancePayment")).toHaveValue("");
  await expect(page.locator("#monthlyInstallmentAmount")).toHaveValue("");
  await expect(page.locator("#draftQuantity")).toHaveValue("1");
  if (!admin) {
    const customerSearch = page.getByRole("combobox", { name: "Find Existing Customer: Search before entering customer details" });
    await customerSearch.click();
    const query = page.getByRole("combobox", { name: "Name, NIC, mobile, bill or address" });
    const customerOption = page.getByRole("option").filter({ hasText: "Registration Browser 9191" });
    for (const lookup of ["420000009191", "0710009191", "Synthetic address", "9191"]) {
      await query.fill(lookup);
      await expect(customerOption).toBeVisible();
    }
    await shot(page, info, "existing-customer-lookup-results");
    await customerOption.click();
    await expect(page.locator("#fullName")).toHaveValue("Registration Browser 9191");
    await expect(page.locator("#nic")).toHaveValue("420000009191");
    await expect(page.locator("#mobile")).toHaveValue("0710009191");
    await expect(page.locator("#billNumber")).toHaveValue("");
    await expect(page.locator("#area")).toContainText("Select or create an area");
    await expect(page.locator("#guarantorDetails")).toHaveValue("");
    await shot(page, info, "existing-customer-selected-autofill");
    await page.getByRole("button", { name: "Change Customer" }).click();
    await expect(page.locator("#fullName")).toHaveValue("");
    await page.locator("#fullName").fill("Registration Browser");
    const liveSuggestion = page.getByRole("button").filter({ hasText: "Registration Browser 9191" });
    await expect(liveSuggestion).toBeVisible();
    await expect(liveSuggestion).toContainText("NIC: 420000009191");
    await expect(liveSuggestion).toContainText("Mobile: 0710009191");
    await expect(liveSuggestion).toContainText("Bills: 9191");
    await liveSuggestion.press("Enter");
    await expect(page.locator("#fullName")).toHaveValue("Registration Browser 9191");
    await expect(page.locator("#billNumber")).toHaveValue("");
    await page.getByRole("button", { name: "Change Customer" }).click();
  }
  const devTools = page.locator("nextjs-portal");
  await expect(devTools.getByRole("button", { name: "Open issues overlay" })).toHaveCount(0);
  const entry = page.getByRole("region", { name: "Product entry" });
  const selectors = ["#draftCategoryId", "#draftProductId", "#draftProductBrandId"].map(id => page.locator(id));
  const draftControls = [
    page.locator("#draftUnitPrice"),
    page.locator("#draftQuantity"),
    entry.getByRole("button", { name: "Add product" }),
  ];
  const visibilityReview = Boolean(process.env.SALE_VISIBILITY_E2E);
  if (visibilityReview && !admin) {
    await page.setViewportSize({ width: 390, height: 1000 });
    await page.getByRole("button", { name: "Switch to dark mode" }).click();
    await expect(page.locator("html")).toHaveClass(/\bdark\b/);
  }
  const initialEntry = visibilityReview ? await entry.elementHandle() : null;
  const beforeSize = await initialEntry?.evaluate(el => [el.clientWidth, el.clientHeight]);
  if (visibilityReview) {
    for (const control of [...selectors, ...draftControls]) {
      await expect(control).toBeVisible();
      await expect(control).toBeDisabled();
    }
    await expect(entry.getByText("Line total", { exact: true })).toBeVisible();
    await expect(page.getByText("No products added", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Register sale", exact: true })).toBeDisabled();
    let searchRequests = 0;
    const countProductSearch = (request: import("@playwright/test").Request) => {
      if (new URL(request.url()).pathname === "/sales/new" && request.method() === "POST") searchRequests++;
    };
    page.on("request", countProductSearch);
    for (const selector of selectors) await selector.click({ force: true });
    await expect(page.getByRole("listbox")).toHaveCount(0);
    expect(searchRequests).toBe(0);
    page.off("request", countProductSearch);
    await entry.evaluate(el => el.closest('[data-slot="card"]')?.scrollIntoView({ block: "center" }));
    await shot(page, info, `before-verification-${role.toLowerCase()}`);
  }
  await verifyCustomer(page, bill, info);
  const noMatchNotice = page.getByRole("status").filter({ hasText: "No matching customer records found. You may proceed with the new sale registration." });
  if (await noMatchNotice.isVisible()) await shot(page, info, "00-no-match-verification");
  if (visibilityReview) {
    for (const selector of selectors) await expect(selector).toBeEnabled();
    for (const control of draftControls) await expect(control).toBeDisabled();
    expect(await initialEntry?.evaluate(el => el.isConnected)).toBe(true);
    expect(await entry.evaluate(el => [el.clientWidth, el.clientHeight])).toEqual(beforeSize);
    await entry.evaluate(el => el.closest('[data-slot="card"]')?.scrollIntoView({ block: "center" }));
    await shot(page, info, `after-verification-${role.toLowerCase()}`);
  }
  if (process.env.SALE_SELECTION_BEFORE) {
    await expect(page.locator("#draftBrandDisplay")).toHaveAttribute("placeholder", "Select product first");
    await page.locator("#draftProductId").scrollIntoViewIfNeeded();
    await page.screenshot({ path: info.outputPath("00-before-product-selection.png") });
    return;
  }
  await select(page, "#draftProductId", "Registration Product");
  await select(page, "#draftProductBrandId", "Registration Brand");
  await page.locator("#draftUnitPrice").fill("1200");
  if (process.env.SALE_SELECTION_E2E) {
    const warning = page.getByText(/Selling price is below the recorded average inventory cost/);
    if (admin) await expect(warning).toBeVisible();
    else {
      await expect(warning).toHaveCount(0);
      expect(await page.content()).not.toMatch(/knownInventoryCost|averageCost|buyingReference|grossProfit/i);
    }
    await shot(page, info, admin ? "17-admin-branded-selection" : "17-staff-branded-selection");
  }
  await page.getByRole("button", { name: "Add product" }).click();
  await page.getByRole("button", { name:/Increase unit price for Registration Product by LKR 50/ }).click();
  await expect(page.locator('[id^="price-"]').first()).toHaveValue("1250");
  await page.getByRole("button", { name:/Decrease unit price for Registration Product by LKR 50/ }).click();
  await expect(page.getByRole("button", { name:/Decrease quantity for Registration Product/ })).toBeDisabled();
  await expect(page.locator('[id^="quantity-"]').first()).toHaveValue("1");
  await page.getByRole("button", { name:/Increase quantity for Registration Product/ }).click();
  await expect(page.locator('[id^="quantity-"]').first()).toHaveValue("2");
  await page.getByRole("button", { name:/Decrease quantity for Registration Product/ }).click();
  await date(page, "#saleDate", "2024-01-15");
  if (admin) {
    await date(page, "#firstInstallmentDate", "2024-02-15");
    await page.getByRole("button", { name:"Increase advance payment by LKR 100" }).click();
    await expect(page.locator("#advancePayment")).toHaveValue("100");
    await page.getByRole("button", { name:"Decrease advance payment by LKR 100" }).click();
    await expect(page.locator("#advancePayment")).toHaveValue("0");
    await page.getByRole("button", { name:"Increase monthly installment by LKR 500" }).click();
    await expect(page.locator("#monthlyInstallmentAmount")).toHaveValue("500");
    await page.getByRole("button", { name:"Decrease monthly installment by LKR 500" }).click();
    await expect(page.locator("#monthlyInstallmentAmount")).toHaveValue("0");
    await page.locator("#advancePayment").fill("300");
    await page.locator("#monthlyInstallmentAmount").fill("300");
  } else {
    await page.locator("#advancePayment").fill("1200");
    await expect(page.locator("#firstInstallmentDate")).toBeDisabled();
  }
  const register = page.getByRole("button", { name: "Register sale", exact: true });
  await register.click();
  const required = page.getByText("Select a salesman to register this sale.", { exact: true });
  await expect(required).toBeVisible();
  await expect(page.locator("#salesEmployeeId")).toBeFocused();
  await page.screenshot({ path: info.outputPath("03-mandatory-salesman.png") });
  await page.locator("#salesEmployeeId").click();
  const options = page.getByRole("option");
  for (const suffix of ["A", "B", "C"]) await expect(options.filter({ hasText: `Registration Employee ${suffix}` })).toBeVisible();
  await expect(options.filter({ hasText: "Disabled Employee" })).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("01-active-salesmen.png") });
  await options.filter({ hasText: "Registration Employee A" }).click();
  await expect(page.locator("#salesEmployeeId")).toContainText("Registration Employee A");
  await select(page, "#salesEmployeeId", "Registration Employee C");
  if (admin) await select(page, "#salesEmployeeId", "Registration Employee B");
  const chosen = admin ? "Registration Employee B" : "Registration Employee C";
  await page.screenshot({ path: info.outputPath("02-salesman-selected.png") });
  await createArea(page, "South route");
  for (const [id, value] of Object.entries({ guarantorDetails: "Synthetic guarantor", notes: "Synthetic notes" })) {
    const field = page.locator(`#${id}`);
    await field.pressSequentially(value);
    await expect(field).toBeFocused();
    await expect(field).toHaveValue(value);
  }
  await expect(page.locator("#salesEmployeeId")).toContainText(chosen);
  await expect(page.locator("#saleDate")).toBeEnabled();
  if (admin) {
    await date(page, "#saleDate", "2024-01-16");
    await date(page, "#firstInstallmentDate", "2024-02-16");
    const advance = page.locator("#advancePayment");
    await advance.fill("1500");
    await expect(register).toBeDisabled();
    await expect(page.locator("#salesEmployeeId")).toContainText(chosen);
    await expect(page.locator("#area")).toContainText("South route");
    await advance.fill("");
    await advance.pressSequentially("300");
    await expect(advance).toBeFocused();
    const monthly = page.locator("#monthlyInstallmentAmount");
    await monthly.fill("");
    await monthly.pressSequentially("300");
    await expect(monthly).toBeFocused();
    await expect(page.getByText("3 Monthly Payments", { exact: true })).toBeVisible();
  }
  await page.screenshot({ path: info.outputPath("04-completed-sale-details.png") });
  let release!: () => void;
  const waiting = new Promise<void>(resolve => { release = resolve; });
  let submissions = 0;
  await page.route("**/sales/new", async route => {
    if (route.request().method() !== "POST") return route.continue();
    submissions++;
    await waiting;
    await route.continue();
  });
  try {
    await register.click();
    await expect(page.getByRole("button", { name: "Registering sale..." })).toBeDisabled();
    await expect(page.locator("#area")).toBeDisabled();
    await page.locator("form").filter({ has: page.locator("#salesEmployeeId") }).dispatchEvent("submit");
  } finally { release(); }
  await expect(page.locator("[data-sonner-toast]").filter({ hasText: `Bill #${bill}` })).toBeVisible();
  expect(submissions).toBe(1);
  await expect(page.locator("#billNumber")).toHaveValue("");
  await expect(page.locator("#advancePayment")).toHaveValue("");
  await expect(page.locator("#monthlyInstallmentAmount")).toHaveValue("");
  await expect(page.locator("#draftQuantity")).toHaveValue("1");
  await expect(page.locator("main.relative")).toHaveJSProperty("scrollTop", 0);
  await shot(page, info, "06-success-toast-reset-at-top");
  await page.waitForTimeout(5500);
  await expect(page.locator("[data-sonner-toast]").filter({ hasText: `Bill #${bill}` })).toBeVisible();
  await page.getByRole("row", { name: new RegExp(`View sale ${bill}`) }).click();
  await expect(page.getByRole("dialog").getByText(chosen, { exact: true })).toBeVisible();
  await page.screenshot({ path: info.outputPath("05-persisted-salesman.png") });
  if (admin) {
    await page.goto("/collections?mode=record");
    await page.getByRole("combobox", { name: "Find a bill" }).fill(bill);
    await page.getByRole("option", { name: /Bill 9191/ }).click();
    await expect(page.locator("#advancePayment")).toHaveCount(0);
    await select(page, "#collection-employee", "Registration Employee A");
    await expect(page.getByLabel("Actual amount (LKR)")).toBeEditable();
    await page.goto("/collections/batch");
    await select(page, "#collection-employee", "Registration Employee A");
    await page.getByRole("combobox", { name: "Find a bill" }).fill(bill);
    await expect(page.getByRole("option", { name: /Bill 9191/ })).toBeVisible();
    await page.getByRole("checkbox", { name: "Only sales assigned to selected salesman" }).check();
    await expect(page.getByText("No matching sales assigned to this salesman. Try searching all eligible sales.")).toBeVisible();
    await select(page, "#collection-employee", "Registration Employee B");
    await expect(page.getByRole("option", { name: /Bill 9191/ })).toBeVisible();
    await page.goto(`/sales?q=${bill}`);
    const historical = page.getByRole("row").filter({ has: page.getByText(bill, { exact: true }) });
    await expect(historical).toBeVisible();
    await historical.click();
    await expect(page.getByRole("dialog").getByText("Salesman", { exact: true })).toBeVisible();
  }
  expect(errors).toEqual([]);
});

test("discovers compatible stock from category, product or brand", async ({ page }, info) => {
  test.skip(!process.env.SALE_SELECTION_E2E || info.project.name !== "desktop", "Uses the isolated catalogue fixture.");
  test.setTimeout(110_000);
  page.setDefaultTimeout(12_000);
  await page.goto("/login");
  await page.getByLabel("Username", { exact: true }).fill(process.env.RETURNS_E2E_ADMIN!);
  await page.getByLabel("Password", { exact: true }).fill(process.env.RETURNS_E2E_PASSWORD!);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).not.toHaveURL(/\/login/);
  await page.goto("/sales/new", { waitUntil: "domcontentloaded" });
  const entry = page.getByRole("region", { name: "Product entry" });
  const add = entry.getByRole("button", { name: "Add product" });
  const clear = entry.getByRole("button", { name: "Clear selection" });
  const product = page.locator("#draftProductId");
  const category = page.locator("#draftCategoryId");
  const brand = page.locator("#draftProductBrandId");
  const price = page.locator("#draftUnitPrice");
  const quantity = page.locator("#draftQuantity");
  const option = (name: string) => page.getByRole("option", { name, exact: true });
  await entry.scrollIntoViewIfNeeded();
  await expect(add).toBeDisabled();
  await expect(quantity).toHaveValue("1");
  await expect(price).toHaveValue("");
  await shot(page, info, "02-initial");
  await verifyCustomer(page, "9193", info);
  for (const [selector, expected, image] of [
    [category, "Registration category", "03-category-search"],
    [product, "Registration Product", "04-product-search"],
    [brand, "Registration Brand", "05-brand-search"],
  ] as const) {
    await selector.click();
    await expect(option(expected)).toBeVisible();
    await shot(page, info, image);
    await page.keyboard.press("Escape");
    await expect(selector).toBeFocused();
  }
  await select(page, "#draftCategoryId", "Registration category");
  await product.click();
  await expect(option("Selection Unbranded")).toBeVisible();
  await expect(option("Selection Single")).toHaveCount(0);
  await shot(page, info, "06-category-first");
  await page.keyboard.press("Escape");
  await select(page, "#draftProductBrandId", "Registration Brand");
  await product.click();
  await expect(option("Registration Product")).toBeVisible();
  await expect(option("Selection Unbranded")).toHaveCount(0);
  await shot(page, info, "09-category-brand");
  await option("Registration Product").click();
  await expect(price).toHaveValue("1000.00");
  await expect(entry.getByText("9 in stock", { exact: true })).toBeVisible();
  await shot(page, info, "10-branded-item");
  await select(page, "#draftCategoryId", "Selection archived category");
  await expect(product).toContainText("Select product");
  await expect(brand).toContainText("Registration Brand");
  await expect(price).toHaveValue("");
  await select(page, "#draftProductId", "Selection Single");
  await expect(price).toHaveValue("1500.00");
  await clear.click();

  await select(page, "#draftProductBrandId", "Registration Brand");
  await category.click();
  await expect(option("Selection archived category")).toBeVisible();
  await expect(option("Selection other category")).toHaveCount(0);
  await shot(page, info, "08-brand-first");
  await option("Registration category").click();
  await select(page, "#draftProductId", "Registration Product");
  await select(page, "#draftProductBrandId", "Other Registration Brand");
  await expect(price).toHaveValue("1100.00");
  await brand.click();
  await page.getByRole("button", { name: "Clear", exact: true }).click();
  await expect(price).toHaveValue("");
  await expect(product).toContainText("Registration Product");
  await clear.click();

  await select(page, "#draftProductId", "Registration Product");
  await expect(category).toContainText("Registration category");
  await expect(entry.getByText("Category (from product)", { exact: true })).toBeVisible();
  await expect(price).toHaveValue("");
  await shot(page, info, "07-product-first");
  await select(page, "#draftProductId", "Selection Single");
  await expect(brand).toContainText("Registration Brand");
  await expect(price).toHaveValue("1500.00");
  await expect(entry.getByText("5 in stock", { exact: true })).toBeVisible();
  await brand.click();
  await expect(option("Registration Brand")).toBeVisible();
  await expect(option("Other Registration Brand")).toHaveCount(0);
  await shot(page, info, "13-single-brand");
  await page.keyboard.press("Escape");
  await select(page, "#draftProductId", "Selection Unbranded");
  await expect(brand).toContainText("Not applicable");
  await expect(price).toHaveValue("600.00");
  await shot(page, info, "11-unbranded");
  await product.click();
  const search = page.getByRole("combobox", { name: "Search products", exact: true });
  await search.fill("Selection");
  await expect(option("Selection Single")).toBeVisible();
  for (const name of ["Selection Inactive Product", "Selection Out of Stock", "Selection Ineligible Parent"]) {
    await expect(option(name)).toHaveCount(0);
  }
  let release!: () => void;
  const heldSearch = new Promise<void>(resolve => { release = resolve; });
  const olderSearch = (request: { method(): string; postData(): string | null }) =>
    request.method() === "POST" && Boolean(request.postData()?.includes("Selection Single"));
  const intercept = async (route: import("@playwright/test").Route) => {
    if (olderSearch(route.request())) await heldSearch;
    await route.continue();
  };
  await page.route("**/sales/new", intercept);
  try {
    const requested = page.waitForRequest(olderSearch, { timeout: 10_000 });
    await search.fill("Selection Single");
    await requested;
    await search.fill("selection-uncategorized");
    await expect(option("Selection Single")).toHaveCount(0);
  } finally {
    release();
  }
  await expect(option("Selection Uncategorized")).toBeVisible();
  await expect(option("Selection Single")).toHaveCount(0);
  await page.unroute("**/sales/new", intercept);
  await search.press("ArrowDown");
  await search.press("Enter");
  await expect(category).toContainText("Uncategorized");
  await expect(price).toHaveValue("500.00");
  await shot(page, info, "12-uncategorized");
  if (process.env.SALE_VISIBILITY_E2E) {
    await createArea(page, "Draft collection area");
    await expect(product).toBeEnabled();
    await expect(price).toHaveValue("500.00");
    await page.locator("#address").fill("Updated synthetic address");
    await expect(product).toBeVisible();
    await expect(product).toBeDisabled();
    await expect(price).toHaveValue("500.00");
    await verifyCustomer(page, "9193", info);
    await expect(product).toBeEnabled();
    await expect(price).toHaveValue("500.00");
  }
  await page.getByRole("link", { name: "Dashboard", exact: true }).click();
  const unsaved = page.getByRole("alertdialog", { name: "Unsaved changes" });
  await expect(unsaved).toBeVisible();
  await unsaved.getByRole("button", { name: "Stay on Page" }).click();
  await expect(price).toHaveValue("500.00");
  await clear.click();
  await expect(product).toBeFocused();
  await shot(page, info, "20-cleared");

  await select(page, "#draftProductId", "Selection Unbranded");
  await quantity.fill("4");
  await expect(add).toBeDisabled();
  await shot(page, info, "14-stock-validation");
  await quantity.fill("2");
  await quantity.press("Enter");
  await expect(product).toBeFocused();
  await select(page, "#draftProductId", "Selection Unbranded");
  await expect(entry.getByText("3 in stock · 2 in draft · 1 remaining")).toBeVisible();
  await price.fill("650");
  await expect(add).toBeDisabled();
  await price.fill("600");
  await add.click();
  await select(page, "#draftProductId", "Selection Single");
  await add.click();
  await expect(page.getByText("2 Selected", { exact: true })).toBeVisible();
  await shot(page, info, "15-multiple-lines");
  await select(page, "#draftProductId", "Selection Uncategorized");
  await clear.click();
  await expect(page.getByText("2 Selected", { exact: true })).toBeVisible();
  await page.screenshot({ path: info.outputPath("16-complete-layout.png"), fullPage: true, animations: "disabled" });
  for (const width of [320, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 920 });
    await entry.scrollIntoViewIfNeeded();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await product.click();
    await expect(option("Selection Single")).toBeVisible();
    await expect(search).toBeInViewport();
    await shot(page, info, `18-layout-${width}`);
    await page.keyboard.press("Escape");
  }
  await page.getByRole("button", { name: "Switch to dark mode" }).click();
  await expect(page.locator("html")).toHaveClass(/\bdark\b/);
  await entry.scrollIntoViewIfNeeded();
  await shot(page, info, "19-dark-theme");
});
