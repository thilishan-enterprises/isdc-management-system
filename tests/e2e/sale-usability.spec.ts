import { expect, test, type Page, type TestInfo } from "@playwright/test";

type ProfileFixture = {
  id: string;
  customerId: string;
  originalName: string;
  nic: string;
  originalMobile: string;
  originalAddress: string;
  enteredName: string;
  enteredMobile: string;
  enteredAddress: string;
  productName: string;
  categoryName: string;
  updateProfile: boolean;
  role: "ADMIN" | "STAFF";
  bill: string;
};

const fixtures = JSON.parse(process.env.ISDC_SALE_USABILITY_FIXTURES ?? "[]") as ProfileFixture[];
if (fixtures.length !== 7) throw new Error("Sale usability checks require seven disposable customer fixtures.");

async function login(page: Page, role: "ADMIN" | "STAFF") {
  await page.goto("/login");
  await page.getByText(role === "ADMIN" ? "Administrator" : "Staff", { exact: true }).click();
  await page.getByLabel("Username", { exact: true }).fill(role === "ADMIN" ? process.env.RETURNS_E2E_ADMIN! : process.env.RETURNS_E2E_STAFF!);
  await page.getByLabel("Password", { exact: true }).fill(process.env.RETURNS_E2E_PASSWORD!);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/dashboard/);
}

async function setDate(page: Page, selector: string, day: string) {
  await page.locator(selector).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByPlaceholder("YYYY-MM-DD").last().fill(day);
  // A just-closed responsive date popover can remain mounted during its exit
  // transition. The active picker is the last matching dialog/button.
  await dialog.getByRole("button", { name: "Set date", exact: true }).last().click();
}

async function capture(page: Page, info: TestInfo, name: string) {
  await page.screenshot({ path: info.outputPath(name), fullPage: true, animations: "disabled" });
}

function billInput(page: Page) {
  return page.locator("#billNumber").last();
}

async function verifyExistingCustomer(page: Page, fixture: ProfileFixture, info: TestInfo) {
  await billInput(page).fill(fixture.bill);
  await page.locator("#fullName").fill(fixture.enteredName);
  await page.locator("#address").fill(fixture.enteredAddress);
  await page.locator("#nic").fill(fixture.nic);
  await page.locator("#mobile").fill(fixture.enteredMobile);
  await page.getByRole("button", { name: "Check Record", exact: true }).click();
  const dialog = page.getByRole("dialog");
  const reviewHeading = dialog.getByRole("heading", { name: "Review customer match" });
  try {
    await expect(reviewHeading).toBeVisible();
  } catch (error) {
    const state = await page.evaluate(() => ({
      fields: Object.fromEntries(["billNumber", "fullName", "address", "nic", "mobile"].map(id => [id, Array.from(document.querySelectorAll<HTMLInputElement>(`#${id}`)).map(field => ({ value: field.value, disabled: field.disabled, visible: Boolean(field.getClientRects().length) }))])),
      status: Array.from(document.querySelectorAll('[role="status"]')).map(item => item.textContent?.trim()).filter(Boolean),
      alerts: Array.from(document.querySelectorAll('[role="alert"]')).map(item => item.textContent?.trim()).filter(Boolean),
    }));
    throw new Error(`Customer lookup did not open the match dialog for ${fixture.id}: ${JSON.stringify(state)}. ${String(error)}`);
  }
  await dialog.getByLabel(`Select ${fixture.originalName}`, { exact: true }).check();
  await expect(dialog).toContainText("Compare Customer Details");
  await expect(dialog.getByText("Changed", { exact: true }).first()).toBeVisible();
  if (fixture.updateProfile) {
    await dialog.getByLabel("Update customer profile", { exact: true }).check();
    await expect(dialog).toContainText("Earlier bills keep the customer details recorded");
  } else {
    await dialog.getByLabel("Keep profile unchanged", { exact: true }).check();
  }
  if (fixture.role === "STAFF") await dialog.locator("#sale-admin-password").fill(process.env.RETURNS_E2E_PASSWORD!);
  await capture(page, info, `${fixture.id}-customer-match.png`);
  await dialog.getByRole("button", { name: "Use customer and continue", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page.locator("#fullName")).toHaveValue(fixture.enteredName);
  await expect(billInput(page)).toHaveValue(fixture.bill);
}

async function fillAndSubmit(page: Page, fixture: ProfileFixture, info: TestInfo) {
  page.setDefaultTimeout(15_000);
  page.setDefaultNavigationTimeout(30_000);
  await login(page, fixture.role);
  await page.goto("/sales/new");
  await expect(billInput(page)).toBeVisible();
  await verifyExistingCustomer(page, fixture, info);

  await page.locator("#draftCategoryId").click();
  await page.getByRole("option", { name: fixture.categoryName, exact: true }).click();
  await page.locator("#draftProductId").click();
  await page.getByRole("combobox", { name: "Search products" }).fill(fixture.productName);
  await page.getByRole("option", { name: fixture.productName, exact: true }).click();
  await page.locator("#draftQuantity").fill("1");
  await page.getByRole("button", { name: "Add product", exact: true }).click();

  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Colombo", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  const due = new Date(`${today}T00:00:00Z`);
  due.setUTCDate(due.getUTCDate() + 30);
  await setDate(page, "#saleDate", today);
  await setDate(page, "#firstInstallmentDate", due.toISOString().slice(0, 10));
  await expect(page.locator('input[name="saleDate"]')).toHaveValue(today);
  await expect(page.locator('input[name="firstInstallmentDate"]')).toHaveValue(due.toISOString().slice(0, 10));
  await page.locator("#salesEmployeeId").click();
  await page.getByRole("option", { name: "Audit Salesperson", exact: true }).click();
  await expect(page.getByLabel("Assign Driver duty for this date", { exact: true })).not.toBeChecked();
  await expect(page.getByText(/Driver duty earning preview/)).toHaveCount(0);
  await expect(page.getByText("Vehicle (optional)", { exact: true })).toBeVisible();
  await expect(page.getByText("Vehicle selection does not assign driver duty or commission.", { exact: true })).toBeVisible();

  const additional = page.locator("form details").filter({ has: page.getByText("Additional details", { exact: false }) });
  await expect(additional).toBeVisible();
  await additional.locator("summary").click();
  await page.getByLabel("Collection directions and notes", { exact: true }).fill(`Synthetic delivery note ${fixture.id}`);
  await expect(additional).toHaveAttribute("open", "");

  await page.locator("#advancePayment").fill("0");
  await page.locator("#monthlyInstallmentAmount").fill("300");
  await expect(page.getByRole("button", { name: "Register sale", exact: true })).toBeEnabled();
  await capture(page, info, `${fixture.id}-sale-ready.png`);
  await page.getByRole("button", { name: "Register sale", exact: true }).click();
  await expect(page).toHaveURL(/\/sales\/new\?reset=/, { timeout: 30_000 });
}

for (const fixture of fixtures) {
  test(`existing customer profile choice persists for ${fixture.id}`, async ({ page }, info) => {
    test.setTimeout(90_000);
    if (!fixture.id.endsWith(info.project.name)) test.skip();
    await fillAndSubmit(page, fixture, info);
  });
}

test("restored optional values reopen their disclosure and New Sale content remains reachable", async ({ page }, info) => {
  test.setTimeout(90_000);
  await login(page, "ADMIN");
  await page.goto("/sales/new");
  await expect(billInput(page)).toBeVisible();
  await billInput(page).fill(`8${Math.floor(Math.random() * 900) + 100}`);
  await page.locator("#fullName").last().fill("Synthetic Draft Disclosure Customer");
  await page.locator("#address").last().fill("Synthetic draft disclosure address");
  await page.locator("#nic").last().fill("998877665544");
  await page.locator("#mobile").last().fill("0708123491");
  await page.getByRole("button", { name: "Check Record", exact: true }).last().click();
  await expect(page.getByLabel("Collection directions and notes", { exact: true })).toBeEnabled();
  const optional = page.locator("form details").filter({ has: page.getByText("Additional details", { exact: false }) });
  await optional.locator("summary").click();
  await page.getByLabel("Collection directions and notes", { exact: true }).fill("Synthetic draft note restored with disclosure");
  await page.getByLabel("Guarantor details", { exact: true }).fill("Synthetic draft guarantor restored with disclosure");
  await expect(optional).toHaveAttribute("open", "");
  await expect(page.getByRole("status").filter({ hasText: /Draft saved at/ })).toBeVisible({ timeout: 20_000 });
  await capture(page, info, `optional-fields-${info.project.name}.png`);
  await page.reload();
  await expect(billInput(page)).toHaveValue(/8\d{3}/);
  const restored = page.locator("form details").filter({ has: page.getByText("Additional details", { exact: false }) });
  await expect(restored).toHaveAttribute("open", "", { timeout: 15_000 });
  await expect(page.getByLabel("Collection directions and notes", { exact: true })).toHaveValue("Synthetic draft note restored with disclosure");
  await expect(page.getByLabel("Guarantor details", { exact: true })).toHaveValue("Synthetic draft guarantor restored with disclosure");

  const register = page.getByRole("button", { name: "Register sale", exact: true });
  await register.scrollIntoViewIfNeeded();
  const buttonBox = await register.boundingBox();
  expect(buttonBox).not.toBeNull();
  expect(buttonBox!.y + buttonBox!.height).toBeLessThanOrEqual(page.viewportSize()?.height ?? 2000);
  const recentSales = page.getByRole("region", { name: "Recent sales" });
  await recentSales.scrollIntoViewIfNeeded();
  await expect(recentSales).toBeVisible();
  await capture(page, info, `lower-page-reachable-${info.project.name}.png`);
});

test("request ownership can be retried after the original tab closes without replacing unresolved identity", async ({ context, page }, info) => {
  test.setTimeout(90_000);
  await login(page, "ADMIN");
  await page.goto("/sales/new");
  await expect(billInput(page)).toBeVisible();
  await page.waitForFunction(() => Array.from({ length: sessionStorage.length }, (_, index) => sessionStorage.key(index)).some(key => key?.startsWith("sale-registration-tab:")));
  const identity = await page.evaluate(() => {
    const tabKey = Array.from({ length: sessionStorage.length }, (_, index) => sessionStorage.key(index)).find(key => key?.startsWith("sale-registration-tab:"));
    if (!tabKey) throw new Error("Registration context missing");
    const contextId = sessionStorage.getItem(tabKey)!;
    const actorId = tabKey.split(":")[1];
    const storageKey = `sale-registration-request:${actorId}:${contextId}`;
    return { tabKey, contextId, storageKey, requestKey: localStorage.getItem(storageKey)! };
  });
  const duplicate = await context.newPage();
  await duplicate.goto("/sales/new");
  await expect(billInput(duplicate)).toBeVisible();
  await duplicate.evaluate(({ tabKey, contextId, storageKey, requestKey }) => {
    sessionStorage.setItem(tabKey, contextId);
    localStorage.setItem(storageKey, requestKey);
    dispatchEvent(new CustomEvent("isdc-sale-registration-key", { detail: storageKey }));
    dispatchEvent(new CustomEvent("isdc-sale-session-value", { detail: tabKey }));
  }, identity);
  await expect(duplicate.getByRole("heading", { name: "Sale form already open", exact: true })).toBeVisible();
  await expect(duplicate.getByRole("button", { name: "Register sale", exact: true })).toBeDisabled();
  await page.close();
  await duplicate.getByRole("button", { name: "Try again", exact: true }).click();
  await expect(duplicate.getByRole("heading", { name: "Sale form already open", exact: true })).toBeHidden({ timeout: 10_000 });
  const currentIdentity = await duplicate.evaluate(({ tabKey, storageKey }) => ({
    context: sessionStorage.getItem(tabKey), request: localStorage.getItem(storageKey),
  }), identity);
  expect(currentIdentity).toEqual({ context: identity.contextId, request: identity.requestKey });
  await capture(duplicate, info, `ownership-recovered-${info.project.name}.png`);
});

test("a duplicate form can start a separate sale only when no submission is unresolved", async ({ context, page }) => {
  test.setTimeout(60_000);
  await login(page, "STAFF");
  await page.goto("/sales/new");
  await expect(billInput(page)).toBeVisible();
  await page.waitForFunction(() => Array.from({ length: sessionStorage.length }, (_, index) => sessionStorage.key(index)).some(key => key?.startsWith("sale-registration-tab:")));
  const identity = await page.evaluate(() => {
    const tabKey = Array.from({ length: sessionStorage.length }, (_, index) => sessionStorage.key(index)).find(key => key?.startsWith("sale-registration-tab:"));
    if (!tabKey) throw new Error("Registration context missing");
    const contextId = sessionStorage.getItem(tabKey)!;
    const actorId = tabKey.split(":")[1];
    const storageKey = `sale-registration-request:${actorId}:${contextId}`;
    return { tabKey, contextId, storageKey, requestKey: localStorage.getItem(storageKey)! };
  });
  const duplicate = await context.newPage();
  await duplicate.goto("/sales/new");
  await expect(billInput(duplicate)).toBeVisible();
  await duplicate.evaluate(({ tabKey, contextId, storageKey, requestKey }) => {
    sessionStorage.setItem(tabKey, contextId);
    localStorage.setItem(storageKey, requestKey);
    dispatchEvent(new CustomEvent("isdc-sale-registration-key", { detail: storageKey }));
    dispatchEvent(new CustomEvent("isdc-sale-session-value", { detail: tabKey }));
  }, identity);
  await expect(duplicate.getByRole("heading", { name: "Sale form already open", exact: true })).toBeVisible();
  await duplicate.getByRole("button", { name: "Start new sale", exact: true }).click();
  await expect(duplicate.getByRole("heading", { name: "Sale form already open", exact: true })).toBeHidden();
  const next = await duplicate.evaluate(({ tabKey }) => {
    const contextId = sessionStorage.getItem(tabKey)!;
    const actorId = tabKey.split(":")[1];
    return { contextId, requestKey: localStorage.getItem(`sale-registration-request:${actorId}:${contextId}`) };
  }, identity);
  expect(next.contextId).not.toBe(identity.contextId);
  expect(next.requestKey).toBeTruthy();
  expect(next.requestKey).not.toBe(identity.requestKey);
  await expect(duplicate.getByRole("button", { name: "Register sale", exact: true })).toBeDisabled();
  await page.close();
  await duplicate.close();
});

test("a duplicate form cannot change identity while an unresolved marker exists", async ({ context, page }) => {
  test.setTimeout(60_000);
  await login(page, "ADMIN");
  await page.goto("/sales/new");
  await expect(billInput(page)).toBeVisible();
  await page.waitForFunction(() => Array.from({ length: sessionStorage.length }, (_, index) => sessionStorage.key(index)).some(key => key?.startsWith("sale-registration-tab:")));
  const identity = await page.evaluate(() => {
    const tabKey = Array.from({ length: sessionStorage.length }, (_, index) => sessionStorage.key(index)).find(key => key?.startsWith("sale-registration-tab:"));
    if (!tabKey) throw new Error("Registration context missing");
    const contextId = sessionStorage.getItem(tabKey)!;
    const actorId = tabKey.split(":")[1];
    const storageKey = `sale-registration-request:${actorId}:${contextId}`;
    return { tabKey, contextId, storageKey, requestKey: localStorage.getItem(storageKey)! };
  });
  const duplicate = await context.newPage();
  await duplicate.goto("/sales/new");
  await expect(billInput(duplicate)).toBeVisible();
  await duplicate.evaluate(({ tabKey, contextId, storageKey, requestKey }) => {
    sessionStorage.setItem(tabKey, contextId);
    sessionStorage.setItem(`${storageKey}:uncertain`, JSON.stringify({ contextId, key: requestKey, fingerprint: "synthetic-unresolved", draftId: null, draftVersion: null }));
    localStorage.setItem(storageKey, requestKey);
    dispatchEvent(new CustomEvent("isdc-sale-registration-key", { detail: storageKey }));
    dispatchEvent(new CustomEvent("isdc-sale-session-value", { detail: tabKey }));
    dispatchEvent(new CustomEvent("isdc-sale-session-value", { detail: `${storageKey}:uncertain` }));
  }, identity);
  await expect(duplicate.getByText(/prior submission outcome is unresolved/i)).toBeVisible();
  await expect(duplicate.getByRole("button", { name: "Start new sale", exact: true })).toHaveCount(0);
  const current = await duplicate.evaluate(({ tabKey, storageKey }) => ({ context: sessionStorage.getItem(tabKey), request: localStorage.getItem(storageKey) }), identity);
  expect(current).toEqual({ context: identity.contextId, request: identity.requestKey });
  await page.close();
  await duplicate.close();
});
