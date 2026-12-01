import { expect, test, type Page } from "@playwright/test";

async function select(page: Page, selector: string, name: string) {
  await page.locator(selector).click();
  await page.getByRole("option", { name, exact: true }).click();
  await expect(page.locator(selector)).toContainText(name);
}

async function date(page: Page, selector: string, value: string) {
  await page.locator(selector).click();
  const picker = page.locator('[data-slot="popover-content"][data-open]');
  await picker.getByPlaceholder("YYYY-MM-DD").fill(value);
  await picker.getByRole("button", { name: "Set date", exact: true }).click();
}

test("registers with an explicitly selected active salesman", async ({ page }, info) => {
  test.skip(!process.env.SALE_REGISTRATION_E2E, "Requires disposable registration fixtures.");
  test.setTimeout(65_000);
  page.setDefaultTimeout(12_000);
  const admin = info.project.name === "desktop";
  const role = admin ? "ADMIN" : "STAFF";
  const bill = admin ? "9191" : "9192";
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.name));
  page.on("console", message => {
    if (/hydration|unique.*key.*prop|client.query.*already executing|unstable value.*crypto|blocking route/i.test(message.text())) errors.push(message.text().match(/unstable value.*while prerendering/i)?.[0] ?? message.type());
  });
  await page.goto("/login");
  await page.getByLabel("Username").fill(process.env[`RETURNS_E2E_${role}`]!);
  await page.getByLabel("Password").fill(process.env.RETURNS_E2E_PASSWORD!);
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
  const devTools = page.locator("nextjs-portal");
  await expect(devTools.getByRole("button", { name: "Open issues overlay" })).toHaveCount(0);
  for (const [id, value] of Object.entries({
    billNumber: bill, fullName: `Registration Browser ${bill}`, address: "Synthetic address",
    nic: `42000000${bill}`, mobile: `071000${bill}`,
  })) await page.locator(`#${id}`).fill(value);
  await page.getByRole("button", { name: "Check Record", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Check Customer Records" })).toBeVisible();
  const newCustomer = page.getByRole("radio", { name: /This is a genuinely new customer/ });
  if (await newCustomer.isVisible()) await newCustomer.check();
  await page.getByRole("button", { name: "Confirm & Continue" }).click();
  await select(page, "#draftProductId", "Registration Product");
  await select(page, "#draftProductBrandId", "Registration Brand");
  await page.locator("#draftUnitPrice").fill("1200");
  await page.getByRole("button", { name: "Add product" }).click();
  await date(page, "#saleDate", "2024-01-15");
  if (admin) {
    await date(page, "#firstInstallmentDate", "2024-02-15");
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
  for (const [id, value] of Object.entries({ area: "South route", guarantorDetails: "Synthetic guarantor", notes: "Synthetic notes" })) {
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
    await expect(page.locator("#area")).toHaveValue("South route");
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
    await page.goto("/sales?q=9968");
    const historical = page.getByRole("row").filter({ has: page.getByText("9968", { exact: true }) });
    await expect(historical).toBeVisible();
    await historical.click();
    await expect(page.getByRole("dialog").getByText("Salesman", { exact: true })).toBeVisible();
  }
  expect(errors).toEqual([]);
});
