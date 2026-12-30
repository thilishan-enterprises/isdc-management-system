import { expect, test, type Page } from "@playwright/test";

const runId = process.env.ISDC_BATCH_RUN_ID;
if (!runId || !/^[a-f0-9]{12}$/.test(runId)) throw new Error("Batch C requires the disposable harness run identity.");
// Keep room for the highest offset while satisfying the application's four-digit bill rule.
const billBase = 1000 + (Number.parseInt(runId.slice(0, 8), 16) % 6990);
const billFor = (offset: number) => String(billBase + offset);

async function login(page: Page) {
  await page.goto("/login");
  await page.getByText("Staff", { exact: true }).click();
  await page.getByLabel("Username", { exact: true }).fill(process.env.RETURNS_E2E_STAFF!);
  await page.getByLabel("Password", { exact: true }).fill(process.env.RETURNS_E2E_PASSWORD!);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/dashboard/);
}

async function readRegistrationIdentity(page: Page) {
  return page.evaluate(() => {
    const tabStorageKey = Array.from({ length: sessionStorage.length }, (_, index) => sessionStorage.key(index))
      .find(key => key?.startsWith("sale-registration-tab:"));
    if (!tabStorageKey) return null;
    const actorId = tabStorageKey.split(":")[1];
    const contextId = sessionStorage.getItem(tabStorageKey);
    if (!actorId || !contextId) return null;
    const storageKey = `sale-registration-request:${actorId}:${contextId}`;
    const requestKey = localStorage.getItem(storageKey);
    if (!requestKey) return null;
    return {
      actorId,
      contextId,
      requestKey,
      storageKey,
      unresolvedMarker: sessionStorage.getItem(`${storageKey}:uncertain`),
    };
  });
}

async function setDate(page: Page, selector: string, day: string) {
  await page.locator(selector).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByPlaceholder("YYYY-MM-DD").last().fill(day);
  await dialog.getByRole("button", { name: "Set date", exact: true }).click();
}

async function verifyCustomer(page: Page) {
  await page.getByRole("button", { name: "Check Record", exact: true }).click();
  const recordDialog = page.getByRole("dialog");
  const recheckButton = page.getByRole("button", { name: "Recheck Record", exact: true });
  await expect.poll(async () => await recordDialog.isVisible().catch(() => false) ? "dialog" : await recheckButton.isVisible().catch(() => false) ? "verified" : null).not.toBeNull();
  if (await recordDialog.isVisible()) {
    await recordDialog.getByText("This is a genuinely new customer", { exact: true }).click();
    await recordDialog.getByRole("button", { name: /Use (new )?customer and continue/ }).click();
    await expect(recordDialog).toBeHidden();
  }
  await expect(recheckButton).toBeVisible();
}

async function fillSale(page: Page, bill: string, duty: boolean, withVehicle = true, dateOffset = Number(bill) - billBase) {
  await page.goto("/sales/new");
  await expect(page.locator("#billNumber")).toBeVisible();
  await page.locator("#billNumber").fill(bill);
  await page.locator("#fullName").fill(`Synthetic Batch C ${bill}`);
  await page.locator("#address").fill("Disposable browser test address");
  const identityNumber = Array.from(bill).reduce((value, char) => (value * 31 + char.charCodeAt(0)) % 10_000_000, 731_119);
  await page.locator("#nic").fill(String(4_000_000_000 + identityNumber).padStart(12, "0"));
  await page.locator("#mobile").fill(`071${String(identityNumber).padStart(7, "0")}`);
  await verifyCustomer(page);
  await page.locator("#area").click();
  await page.getByRole("combobox", { name: "Search collection areas" }).fill("Audit South");
  await page.getByRole("option", { name: "Audit South", exact: true }).click();
  await expect(page.getByRole("button", { name: "Recheck Record", exact: true })).toBeVisible();

  await page.locator("#draftCategoryId").click();
  await page.getByRole("option", { name: "Audit Category", exact: true }).click();
  await page.locator("#draftProductId").click();
  await page.getByRole("combobox", { name: "Search products" }).fill("Audit Product");
  await page.getByRole("option", { name: "Audit Product", exact: true }).click();
  await page.locator("#draftQuantity").fill("1");
  await page.getByRole("button", { name: "Add product", exact: true }).click();

  const saleDay = new Date();
  saleDay.setUTCDate(saleDay.getUTCDate() + dateOffset);
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Colombo", year: "numeric", month: "2-digit", day: "2-digit" }).format(saleDay);
  const due = new Date(`${today}T00:00:00Z`); due.setUTCDate(due.getUTCDate() + 30);
  await setDate(page, "#saleDate", today);
  await setDate(page, "#firstInstallmentDate", due.toISOString().slice(0, 10));
  await page.locator("#salesEmployeeId").click();
  await page.getByRole("option", { name: "Audit Salesperson", exact: true }).click();
  const dutyBox = page.getByLabel("Assign Driver duty for this date", { exact: true });
  if (duty) await dutyBox.check();
  else await expect(dutyBox).not.toBeChecked();
  if (withVehicle) {
    await page.locator("#driver-vehicle").click();
    await page.getByRole("option", { name: /Audit Van/ }).click();
  } else {
    await expect(page.locator("#driver-vehicle")).toBeEnabled();
    await expect(page.locator("#driver-vehicle")).toContainText("No vehicle selected");
  }
  await page.locator("#advancePayment").fill("0");
  await page.locator("#monthlyInstallmentAmount").fill("300");
  const submit = page.getByRole("button", { name: "Register sale", exact: true });
  try {
    await expect(submit).toBeEnabled();
  } catch (error) {
    const details = await page.evaluate(() => ({
      fields: Array.from(document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input,textarea")).map(input => ({ id: input.id, value: input.value, checked: input instanceof HTMLInputElement ? input.checked : undefined, disabled: input.disabled })),
      alerts: Array.from(document.querySelectorAll('[role="alert"],[role="status"]')).map(element => element.textContent?.trim()),
      products: Array.from(document.querySelectorAll("form table, form [data-slot='card']")).map(element => element.textContent?.trim()).filter(Boolean).slice(-8),
    }));
    throw new Error(`Register remained disabled: ${JSON.stringify(details)}\n${String(error)}`);
  }
}

async function submitVehicleDutySale(page: Page, bill: string, duty: boolean, withVehicle = true) {
  await login(page);
  await fillSale(page, bill, duty, withVehicle);
  await page.locator("[data-app-scroll-container]").evaluate(element => {
    const content = element as HTMLElement;
    content.scrollTop = content.scrollHeight;
  });
  if (duty) await page.locator("form").evaluate((form: HTMLFormElement) => { form.requestSubmit(); form.requestSubmit(); });
  else await page.getByRole("button", { name: "Register sale", exact: true }).click();
  await expect(page).toHaveURL(/\/sales\/new\?reset=/, { timeout: 30_000 });
  await expect(page.getByText("Sale Registered Successfully", { exact: true })).toBeVisible();
  await expect.poll(() => page.locator("[data-app-scroll-container]").evaluate(element => (element as HTMLElement).scrollTop)).toBeLessThanOrEqual(2);
}

test("submits vehicle selected with driver duty OFF", async ({ page }) => {
  test.setTimeout(120_000);
  await submitVehicleDutySale(page, billFor(1), false);
});

test("submits vehicle selected with driver duty ON and ignores duplicate submits", async ({ page }) => {
  test.setTimeout(120_000);
  await submitVehicleDutySale(page, billFor(2), true);
});

test("submits with driver duty OFF and no vehicle", async ({ page }) => {
  test.setTimeout(120_000);
  await submitVehicleDutySale(page, billFor(6), false, false);
});

test("submits with driver duty ON and no vehicle", async ({ page }) => {
  test.setTimeout(120_000);
  await submitVehicleDutySale(page, billFor(7), true, false);
});

test("a NOT_FOUND resolution after an interrupted dispatch preserves the request key", async ({ page }) => {
  test.setTimeout(90_000);
  await login(page);
  await fillSale(page, billFor(5), false);
  const identityBefore = await page.evaluate(() => {
    const tabKey = Array.from({ length: sessionStorage.length }, (_, index) => sessionStorage.key(index)).find(key => key?.startsWith("sale-registration-tab:"));
    if (!tabKey) throw new Error("Registration context missing");
    const context = sessionStorage.getItem(tabKey)!;
    const keyName = `sale-registration-request:${tabKey.split(":")[1]}:${context}`;
    return { keyName, requestKey: localStorage.getItem(keyName) };
  });
  let intercepted!: () => void;
  const dispatchSeen = new Promise<void>(resolve => { intercepted = resolve; });
  await page.route("**/sales/new", async route => {
    if (route.request().method() === "POST" && route.request().headers()["next-action"]) {
      intercepted();
      await route.abort("failed");
    } else await route.continue();
  });
  await page.getByRole("button", { name: "Register sale", exact: true }).click();
  await dispatchSeen;
  await page.waitForTimeout(500);
  await page.reload();
  await expect(page.locator("#billNumber")).toBeVisible();
  const identityAfter = await page.evaluate(keyName => localStorage.getItem(keyName), identityBefore.keyName);
  expect(identityAfter).toBe(identityBefore.requestKey);
});

test("restores a saved synthetic draft and submits it once", async ({ page }) => {
  test.setTimeout(120_000);
  await login(page);
  const bill = billFor(3);
  await fillSale(page, bill, false);
  await page.getByRole("button", { name: "Save Draft", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Draft saved at" })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByLabel("Assign Driver duty for this date", { exact: true })).not.toBeChecked();
  await expect(page.locator("#driver-vehicle")).toContainText("Audit Van");
  await page.goto("/dashboard");
  await page.getByRole("button", { name: "Open account menu" }).click();
  await page.getByRole("menuitem", { name: "Sign out", exact: true }).click();
  await expect(page).toHaveURL(/\/login/);
  await login(page);
  await page.goto("/dashboard");
  await page.getByRole("button", { name: "Open account menu" }).click();
  await page.getByRole("menuitem", { name: "My Drafts", exact: true }).click();
  const draftDialog = page.getByRole("alertdialog");
  const draftTitle = `New Sale Registration · Bill ${bill}`;
  await expect(draftDialog).toContainText(draftTitle);
  const savedDraft = draftDialog.getByText(draftTitle, { exact: true }).locator("xpath=..");
  await savedDraft.getByRole("button", { name: "Resume", exact: true }).click();
  await expect(page).toHaveURL(/\/sales\/new\?draft=/);
  await expect(page.locator("#billNumber").last()).toHaveValue(bill);
  await expect(page.locator("#draftCategoryId")).toBeDisabled();
  await expect(page.locator("#saleDate")).toBeDisabled();
  await expect(page.locator("#driver-vehicle")).toBeDisabled();
  // Draft restoration deliberately clears customer verification; the test re-verifies the restored identity.
  await verifyCustomer(page);
  await expect(page.locator("#draftCategoryId")).toBeEnabled();
  await expect(page.locator("#saleDate")).toBeEnabled();
  await expect(page.locator("#driver-vehicle")).toBeEnabled();
  await expect(page.getByLabel("Assign Driver duty for this date", { exact: true })).not.toBeChecked();
  await expect(page.locator("#driver-vehicle")).toContainText("Audit Van");
  await page.locator("#advancePayment").fill("100");
  await page.getByRole("button", { name: "Save Draft", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Draft saved at" })).toBeVisible({ timeout: 20_000 });
  await page.goto("/dashboard");
  await page.getByRole("button", { name: "Open account menu" }).click();
  await page.getByRole("menuitem", { name: "My Drafts", exact: true }).click();
  const editedDrafts = page.getByRole("alertdialog");
  const editedDraft = editedDrafts.getByText(draftTitle, { exact: true }).locator("xpath=..");
  await editedDraft.getByRole("button", { name: "Resume", exact: true }).click();
  await expect(page).toHaveURL(/\/sales\/new\?draft=/);
  await expect(page.locator("#billNumber").last()).toHaveValue(bill);
  await expect(page.locator("#advancePayment")).toHaveValue("100");
  await expect(page.locator("#draftCategoryId")).toBeDisabled();
  const restoredOwnershipWarning = page.getByRole("heading", { name: "Sale form already open", exact: true });
  if (await restoredOwnershipWarning.isVisible().catch(() => false)) {
    await page.getByRole("button", { name: "Try again", exact: true }).click();
    await expect(restoredOwnershipWarning).toHaveCount(0, { timeout: 15_000 });
  }
  await verifyCustomer(page);
  await expect(page.locator("#draftCategoryId")).toBeEnabled();
  const duplicateWarning = page.getByRole("heading", { name: "Sale form already open", exact: true });
  if (await duplicateWarning.isVisible().catch(() => false)) {
    await page.getByRole("button", { name: "Try again", exact: true }).click();
    await expect(duplicateWarning).toHaveCount(0, { timeout: 15_000 });
  }
  const registerButton = page.getByRole("button", { name: "Register sale", exact: true });
  await expect(registerButton).toBeEnabled({ timeout: 15_000 });
  await registerButton.click();
  await expect(page).toHaveURL(/\/sales\/new\?reset=/, { timeout: 30_000 });
});

test("refresh after a delayed committed response resolves the receipt and opens a fresh request context", async ({ page }) => {
  test.setTimeout(120_000);
  await login(page);
  const bill = billFor(4);
  await fillSale(page, bill, false);
  await page.waitForFunction(() => Array.from({ length: sessionStorage.length }, (_, index) => sessionStorage.key(index))
    .some(key => key?.startsWith("sale-registration-tab:")));
  const originalIdentity = await readRegistrationIdentity(page);
  expect(originalIdentity).not.toBeNull();
  let reached!: () => void;
  let release!: () => void;
  const responseHeld = new Promise<void>(resolve => { reached = resolve; });
  const releaseResponse = new Promise<void>(resolve => { release = resolve; });
  let registrationActionId: string | undefined;
  let registrationDispatchCount = 0;
  let resolutionResponseStatus: number | undefined;
  let resolveResolutionResponse!: () => void;
  const resolutionResponseReceived = new Promise<void>(resolve => { resolveResolutionResponse = resolve; });
  await page.route("**/sales/new", async route => {
    const request = route.request();
    if (request.method() !== "POST" || !request.headers()["next-action"]) return route.continue();
    const actionId = request.headers()["next-action"];
    registrationActionId ??= actionId;
    if (actionId !== registrationActionId) {
      const response = await route.fetch();
      resolutionResponseStatus = response.status();
      resolveResolutionResponse();
      return route.fulfill({ response });
    }
    registrationDispatchCount += 1;
    const response = await route.fetch();
    reached();
    await releaseResponse;
    try { await route.fulfill({ response }); } catch { /* Refresh may close the original action response. */ }
  });
  await page.getByRole("button", { name: "Register sale", exact: true }).click();
  await responseHeld;
  await expect.poll(() => page.evaluate(storageKey => sessionStorage.getItem(`${storageKey}:uncertain`), originalIdentity!.storageKey)).not.toBeNull();
  await page.reload();
  release();
  await resolutionResponseReceived;
  expect(resolutionResponseStatus).toBe(200);
  await expect.poll(() => readRegistrationIdentity(page), { timeout: 30_000 }).not.toEqual(originalIdentity);
  const freshIdentity = await readRegistrationIdentity(page);
  expect(freshIdentity).not.toBeNull();
  expect(freshIdentity!.contextId).not.toBe(originalIdentity!.contextId);
  expect(freshIdentity!.requestKey).not.toBe(originalIdentity!.requestKey);
  expect(freshIdentity!.unresolvedMarker).toBeNull();
  expect(registrationDispatchCount).toBe(1);
  await expect(page.getByText(/previous submission with this request identity|prior submission outcome is unresolved/i)).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Sale form already open", exact: true })).toHaveCount(0);
  await expect(page.getByRole("status").filter({ hasText: "Preparing registration ownership" })).toHaveCount(0);
  await expect(page.locator("#billNumber")).toHaveValue("");
  await expect(page.getByRole("button", { name: "Register sale", exact: true })).toBeDisabled();
});

test("duplicated same-request tab cannot submit under the original tab's request identity", async ({ context, page }) => {
  test.setTimeout(90_000);
  await login(page);
  await page.goto("/sales/new");
  await expect(page.locator("#billNumber")).toBeVisible();
  await page.waitForFunction(() => Array.from({ length: sessionStorage.length }, (_, index) => sessionStorage.key(index)).some(key => key?.startsWith("sale-registration-tab:")));
  const identity = await page.evaluate(() => {
    const tabKey = Array.from({ length: sessionStorage.length }, (_, index) => sessionStorage.key(index)).find(key => key?.startsWith("sale-registration-tab:"));
    if (!tabKey) throw new Error("Registration tab identity missing");
    const context = sessionStorage.getItem(tabKey);
    if (!context) throw new Error("Registration context missing");
    const key = localStorage.getItem(`sale-registration-request:${tabKey.split(":")[1]}:${context}`);
    if (!key) throw new Error("Registration request identity missing");
    return { tabKey, context, actor: tabKey.split(":")[1], key };
  });
  const second = await context.newPage();
  await second.goto("/sales/new");
  await expect(second.locator("#billNumber")).toBeVisible();
  await second.waitForFunction(() => Array.from({ length: sessionStorage.length }, (_, index) => sessionStorage.key(index)).some(key => key?.startsWith("sale-registration-tab:")));
  await second.evaluate(({ actor, key }) => {
    const tabKey = Array.from({ length: sessionStorage.length }, (_, index) => sessionStorage.key(index)).find(value => value?.startsWith("sale-registration-tab:"));
    if (!tabKey) throw new Error("Second tab identity missing");
    const context = sessionStorage.getItem(tabKey)!;
    localStorage.setItem(`sale-registration-request:${actor}:${context}`, key);
    window.dispatchEvent(new CustomEvent("isdc-sale-registration-key", { detail: `sale-registration-request:${actor}:${context}` }));
  }, { actor: identity.actor, key: identity.key });
  await expect(second.getByRole("heading", { name: "Sale form already open", exact: true })).toBeVisible();
  await expect(second.getByRole("button", { name: "Register sale", exact: true })).toBeDisabled();
  await second.close();
});
