import { expect, test, type Locator, type Page, type TestInfo } from "@playwright/test";

const runId = process.env.ISDC_SALE_UI_RUN_ID;
if (!runId || !/^[a-f0-9]{12}$/.test(runId)) throw new Error("Recovery checks require a disposable harness identity.");

async function login(page: Page) {
  await page.goto("/login");
  await page.getByText("Administrator", { exact: true }).click();
  await page.getByLabel("Username", { exact: true }).fill(process.env.RETURNS_E2E_ADMIN!);
  await page.getByLabel("Password", { exact: true }).fill(process.env.RETURNS_E2E_PASSWORD!);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/dashboard/);
}

async function setDate(page: Page, selector: string, value: string) {
  await page.locator(selector).click();
  const picker = page.locator('[data-slot="popover-content"][data-open]').last();
  await picker.getByPlaceholder("YYYY-MM-DD").fill(value);
  await picker.getByRole("button", { name: "Set date", exact: true }).click();
}

async function capture(page: Page, info: TestInfo, name: string) {
  await page.screenshot({ path: info.outputPath(name), fullPage: true, animations: "disabled" });
}

async function assertNoOwnershipWarning(page: Page) {
  await expect(page.getByRole("heading", { name: "Sale form already open", exact: true })).toHaveCount(0);
  await expect(page.getByText(/submission ownership.*preparing|preparing submission ownership/i)).toHaveCount(0);
}

async function verifyCustomer(page: Page) {
  await page.getByRole("button", { name: "Check Record", exact: true }).last().click();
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

test("New Sale recovers ownership across navigation and refresh without changing request identity", async ({ page }, info) => {
  test.setTimeout(120_000);
  await login(page);
  await page.goto("/sales/new");
  await expect(page.locator("#billNumber").last()).toBeVisible();
  const bill = String(7000 + Number.parseInt(runId.slice(0, 6), 16) % 2000);
  await page.locator("#billNumber").last().fill(bill);
  await page.locator("#fullName").last().fill(`Synthetic Navigation Customer ${runId}`);
  await page.locator("#address").last().fill("Synthetic recovery fixture address");
  await page.locator("#nic").last().fill("998877665544");
  await page.locator("#mobile").last().fill("0708123491");
  await page.getByRole("button", { name: "Check Record", exact: true }).last().click();
  await expect(page.getByRole("button", { name: "Recheck Record", exact: true })).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "Customer record verified" })).toBeVisible();
  await page.locator("#draftCategoryId").click();
  await page.getByRole("option", { name: "Recovery Category", exact: true }).click();
  await page.locator("#draftProductId").click();
  await page.getByRole("combobox", { name: "Search products", exact: true }).fill("Recovery Product");
  await page.getByRole("option", { name: "Recovery Product", exact: true }).click();
  await page.locator("#draftQuantity").fill("1");
  await page.getByRole("button", { name: "Add product", exact: true }).click();

  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Colombo", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  const due = new Date(`${today}T00:00:00Z`);
  due.setUTCDate(due.getUTCDate() + 30);
  await setDate(page, "#saleDate", today);
  await setDate(page, "#firstInstallmentDate", due.toISOString().slice(0, 10));
  await page.locator("#salesEmployeeId").click();
  await page.getByRole("option", { name: "Audit Salesperson", exact: true }).click();
  await page.locator("#advancePayment").fill("0");
  await page.locator("#monthlyInstallmentAmount").fill("300");
  await expect(page.getByRole("button", { name: "Register sale", exact: true })).toBeEnabled();
  await expectReachable(page.getByRole("button", { name: "Register sale", exact: true }), "New Sale registration action");
  await expect(page.locator("#billNumber").last()).toHaveValue(bill);
  const documentSize = await page.evaluate(() => ({ width: innerWidth, documentWidth: document.documentElement.scrollWidth }));
  expect(documentSize.documentWidth).toBeLessThanOrEqual(documentSize.width + 1);
  await expect(page.getByRole("status").filter({ hasText: "Draft saved at" })).toBeVisible({ timeout: 20_000 });

  const initial = await page.evaluate(() => {
    const actor = document.querySelector<HTMLElement>("[data-registration-actor]")?.dataset.registrationActor;
    const keys = Object.keys(localStorage).filter(key => key.startsWith("sale-registration-request:"));
    const requestKey = keys.map(key => localStorage.getItem(key)).find(Boolean) ?? "";
    const sessionKey = Object.keys(sessionStorage).find(key => key.startsWith("sale-registration-tab:")) ?? "";
    return { actor, requestKey, sessionKey, contextId: sessionKey ? sessionStorage.getItem(sessionKey) : null, url: location.href };
  });
  expect(initial.requestKey).toMatch(/^[a-f0-9-]{36}$/i);
  expect(initial.contextId).toMatch(/^[a-f0-9-]{36}$/i);
  const draftId = new URL(initial.url).searchParams.get("draft");
  expect(draftId).toBeTruthy();
  await capture(page, info, `sale-before-navigation-${info.project.name}.png`);

  await page.goto("/dashboard");
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`/sales/new\\?draft=${draftId}`));
  await expect(page.locator("#billNumber").last()).toHaveValue(bill);
  await assertNoOwnershipWarning(page);
  await page.getByRole("button", { name: "Check Record", exact: true }).last().click();
  await expect(page.getByRole("button", { name: "Recheck Record", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Register sale", exact: true })).toBeEnabled({ timeout: 15_000 });
  await capture(page, info, `sale-after-back-navigation-${info.project.name}.png`);

  const draftVersion = new URL(initial.url).searchParams.get("revision");
  await page.reload();
  await expect(page.locator("#billNumber").last()).toHaveValue(bill, { timeout: 20_000 });
  expect((await page.locator("#fullName").last().inputValue()).trim().toLocaleLowerCase()).toBe(
    `Synthetic Navigation Customer ${runId}`.toLocaleLowerCase(),
  );
  await expect(page.locator("#address").last()).toHaveValue("Synthetic recovery fixture address");
  await expect(page.locator("#nic").last()).toHaveValue("998877665544");
  await expect(page.locator("#mobile").last()).toHaveValue("0708123491");
  await expect(page.getByRole("status").filter({ hasText: "Draft saved at" })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole("button", { name: "Register sale", exact: true })).toBeDisabled();
  await expect(page).toHaveURL(new RegExp(`/sales/new\\?draft=${draftId}`));
  await assertNoOwnershipWarning(page);
  const restored = await page.evaluate(() => {
    const keys = Object.keys(localStorage).filter(key => key.startsWith("sale-registration-request:"));
    const requestKey = keys.map(key => localStorage.getItem(key)).find(Boolean) ?? "";
    const sessionKey = Object.keys(sessionStorage).find(key => key.startsWith("sale-registration-tab:")) ?? "";
    return { requestKey, contextId: sessionKey ? sessionStorage.getItem(sessionKey) : null };
  });
  expect(restored).toEqual({ requestKey: initial.requestKey, contextId: initial.contextId });
  await capture(page, info, `sale-after-confirmed-reload-${info.project.name}.png`);

  await page.goto(`/sales/new?draft=${draftId}${draftVersion ? `&revision=${draftVersion}` : ""}`);
  await expect(page.locator("#billNumber").last()).toHaveValue(bill);
  await expect(page.getByRole("status").filter({ hasText: "Draft saved at" })).toBeVisible({ timeout: 20_000 });
  await assertNoOwnershipWarning(page);
  await page.getByRole("button", { name: "Check Record", exact: true }).last().click();
  await expect(page.getByRole("button", { name: "Recheck Record", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Register sale", exact: true })).toBeEnabled({ timeout: 15_000 });

  const marker = await page.evaluate(() => {
    const contextKey = Object.keys(sessionStorage).find(key => key.startsWith("sale-registration-tab:")) ?? "";
    const contextId = contextKey ? sessionStorage.getItem(contextKey) ?? "" : "";
    const requestStorageKey = Object.keys(localStorage).find(key => key.startsWith("sale-registration-request:") && key.endsWith(`:${contextId}`)) ?? "";
    return { contextId, requestStorageKey, requestKey: requestStorageKey ? localStorage.getItem(requestStorageKey) ?? "" : "" };
  });
  expect(marker.requestKey).toBe(initial.requestKey);
  await page.evaluate(({ contextId, requestStorageKey, requestKey, draftId }) => {
    const uncertainKey = `${requestStorageKey}:uncertain`;
    sessionStorage.setItem(uncertainKey, JSON.stringify({ contextId, key: requestKey, fingerprint: "0".repeat(64), draftId, draftVersion: 1 }));
    window.dispatchEvent(new CustomEvent("isdc-sale-session-value", { detail: uncertainKey }));
  }, { ...marker, draftId });
  await page.reload();
  await expect(page.locator("#billNumber").last()).toHaveValue(bill);
  await expect(page.getByText(/prior submission outcome is unresolved and these sale details changed/i)).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole("button", { name: "Register sale", exact: true })).toBeDisabled();
  const unresolvedIdentity = await page.evaluate(() => {
    const contextKey = Object.keys(sessionStorage).find(key => key.startsWith("sale-registration-tab:")) ?? "";
    const contextId = contextKey ? sessionStorage.getItem(contextKey) ?? "" : "";
    const requestStorageKey = Object.keys(localStorage).find(key => key.startsWith("sale-registration-request:") && key.endsWith(`:${contextId}`)) ?? "";
    return { contextId, requestKey: requestStorageKey ? localStorage.getItem(requestStorageKey) ?? "" : "", unresolved: requestStorageKey ? sessionStorage.getItem(`${requestStorageKey}:uncertain`) : null };
  });
  expect(unresolvedIdentity.contextId).toBe(marker.contextId);
  expect(unresolvedIdentity.requestKey).toBe(marker.requestKey);
  expect(unresolvedIdentity.unresolved).toBeTruthy();
  await capture(page, info, `sale-after-unresolved-reload-${info.project.name}.png`);
});

test("discarding an ordinary sale draft leaves a clean form with safe ownership recovery", async ({ context, page }, info) => {
  test.setTimeout(120_000);
  await login(page);
  await page.goto("/sales/new");
  const draftBill = String(9000 + Number.parseInt(runId.slice(0, 4), 16) % 900);
  await page.locator("#billNumber").fill(draftBill);
  await page.locator("#fullName").fill(`Synthetic discard recovery ${runId}`);
  await page.locator("#address").fill("Disposable draft recovery address");
  await page.locator("#nic").fill("998877665512");
  await page.locator("#mobile").fill("0708123492");
  await expect(page.getByRole("status").filter({ hasText: "Draft saved at" })).toBeVisible({ timeout: 20_000 });
  const identity = await page.evaluate(() => {
    const tabKey = Array.from({ length: sessionStorage.length }, (_, index) => sessionStorage.key(index)).find(key => key?.startsWith("sale-registration-tab:"));
    if (!tabKey) throw new Error("Registration tab identity missing");
    const contextId = sessionStorage.getItem(tabKey);
    if (!contextId) throw new Error("Registration context missing");
    const actorId = tabKey.split(":")[1];
    const requestStorageKey = `sale-registration-request:${actorId}:${contextId}`;
    return { tabKey, contextId, requestStorageKey, requestKey: localStorage.getItem(requestStorageKey), uncertain: sessionStorage.getItem(`${requestStorageKey}:uncertain`) };
  });
  expect(identity.uncertain).toBeNull();

  const duplicate = await context.newPage();
  await duplicate.goto("/sales/new");
  await expect(duplicate.locator("#billNumber").last()).toBeVisible();
  await duplicate.waitForFunction(() => Array.from({ length: sessionStorage.length }, (_, index) => sessionStorage.key(index)).some(key => key?.startsWith("sale-registration-tab:")));
  const duplicateTabKey = await duplicate.evaluate(() => Array.from({ length: sessionStorage.length }, (_, index) => sessionStorage.key(index)).find(key => key?.startsWith("sale-registration-tab:")));
  if (!duplicateTabKey) throw new Error("Duplicate tab identity missing");
  await duplicate.evaluate(({ tabKey, contextId, requestStorageKey }) => {
    sessionStorage.setItem(tabKey, contextId);
    window.dispatchEvent(new CustomEvent("isdc-sale-session-value", { detail: tabKey }));
    window.dispatchEvent(new CustomEvent("isdc-sale-registration-key", { detail: requestStorageKey }));
  }, { tabKey: duplicateTabKey, contextId: identity.contextId, requestStorageKey: identity.requestStorageKey });
  await duplicate.getByRole("heading", { name: "Sale form already open", exact: true }).waitFor();
  await capture(duplicate, info, `discard-recovery-owner-warning-${info.project.name}.png`);

  await duplicate.goto("/dashboard?recoverDrafts=1");
  const recovery = duplicate.getByRole("alertdialog");
  await expect(recovery.getByRole("heading", { name: "Resume unfinished work", exact: true })).toBeVisible();
  const savedDraft = recovery.getByText(draftBill, { exact: false }).locator("xpath=..");
  await savedDraft.getByRole("button", { name: "Discard", exact: true }).click();
  await expect(recovery.getByRole("heading", { name: "Discard draft?", exact: true })).toBeVisible();
  await recovery.getByRole("button", { name: "Discard draft", exact: true }).click();
  await expect(recovery.getByText(draftBill, { exact: false })).toHaveCount(0);
  await recovery.getByRole("button", { name: "Continue to Dashboard", exact: true }).click();

  await duplicate.goto("/sales/new");
  await expect(duplicate.getByRole("heading", { name: "Sale form already open", exact: true })).toBeVisible();
  await expect(duplicate.getByText("This registration is active in another tab. Continue there or start a separate sale.", { exact: true })).toBeVisible();
  await expect(duplicate.getByRole("button", { name: "Try again", exact: true })).toBeVisible();
  await expect(duplicate.getByRole("button", { name: "Start new sale", exact: true })).toBeVisible();
  await duplicate.getByRole("button", { name: "Start new sale", exact: true }).click();
  await expect(duplicate.getByRole("heading", { name: "Sale form already open", exact: true })).toHaveCount(0);
  await expect(duplicate.locator("#billNumber")).toHaveValue("");
  await expect(duplicate.locator("#fullName")).toHaveValue("");
  const nextIdentity = await duplicate.evaluate(tabKey => {
    const contextId = sessionStorage.getItem(tabKey)!;
    const actorId = tabKey.split(":")[1];
    return { contextId, requestKey: localStorage.getItem(`sale-registration-request:${actorId}:${contextId}`) };
  }, duplicateTabKey);
  expect(nextIdentity.contextId).not.toBe(identity.contextId);
  expect(nextIdentity.requestKey).not.toBe(identity.requestKey);
  await expect(duplicate.getByRole("button", { name: "Register sale", exact: true })).toBeDisabled();
  await capture(duplicate, info, `discard-recovery-clean-form-${info.project.name}.png`);
  await duplicate.close();
});

async function expectReachable(locator: Locator, label: string) {
  await locator.scrollIntoViewIfNeeded();
  await expect(locator).toBeVisible();
  const box = await locator.boundingBox();
  expect(box, `${label} should have a rendered box`).not.toBeNull();
  const viewport = locator.page().viewportSize();
  expect(box!.y, `${label} should be reachable within the viewport`).toBeGreaterThanOrEqual(0);
  expect(box!.y + box!.height, `${label} should fit within the viewport after scrolling`).toBeLessThanOrEqual(viewport!.height + 1);
}

test("report and employee directory bottom controls remain reachable across the application", async ({ page }, info) => {
  test.setTimeout(60_000);
  await login(page);
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Colombo", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  const fromDate = new Date(`${today}T00:00:00Z`);
  fromDate.setUTCDate(fromDate.getUTCDate() - 30);
  await page.goto(`/reports?category=vehicle-expense&groupBy=sale-association&dateBasis=recorded&from=${fromDate.toISOString().slice(0, 10)}&to=${today}`);
  await expect(page.getByRole("heading", { name: "Vehicle & Expense" })).toBeVisible();
  const reportBottom = page.getByRole("heading", { name: "Sale vehicle association events" });
  await expectReachable(reportBottom, "sale association report table");
  const reportPageSize = page.getByRole("combobox", { name: "Rows per page" }).last();
  await expectReachable(reportPageSize, "report rows-per-page control");
  await capture(page, info, `report-bottom-${info.project.name}.png`);

  await page.goto("/employees");
  await expect(page.getByRole("link", { name: "Add Employee", exact: true })).toBeVisible();
  const directoryPageSize = page.getByRole("combobox", { name: "Rows per page" }).last();
  await expectReachable(directoryPageSize, "employee directory rows-per-page control");
  await expectReachable(page.getByRole("link", { name: "Add Employee", exact: true }), "employee directory primary action");
  await capture(page, info, `employee-directory-bottom-${info.project.name}.png`);

  const dimensions = await page.evaluate(() => ({ width: innerWidth, documentWidth: document.documentElement.scrollWidth }));
  expect(dimensions.documentWidth).toBeLessThanOrEqual(dimensions.width + 1);
});

test("cancelled reload keeps entered details and confirmed reload resets them", async ({ page }) => {
  test.setTimeout(30_000);
  await login(page);
  await page.goto("/sales/new");
  await page.locator("#billNumber").last().fill("8871");
  await page.locator("#fullName").last().fill("Synthetic Reload Cancellation Customer");
  await expect(page.getByRole("status").filter({ hasText: "Unsaved changes" })).toBeVisible();
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));

  const cancelDialogEvent = page.waitForEvent("dialog", { timeout: 8_000 });
  const cancelledReload = page.reload({ timeout: 12_000 }).catch(() => undefined);
  const cancelDialog = await cancelDialogEvent;
  expect(cancelDialog.type()).toBe("beforeunload");
  await cancelDialog.dismiss();
  await cancelledReload;
  await expect(page.locator("#billNumber").last()).toHaveValue("8871");
  await expect(page.locator("#fullName").last()).toHaveValue("Synthetic Reload Cancellation Customer");

  await page.locator("#address").last().fill("Synthetic details kept after cancelling reload");
  await expect(page.getByRole("status").filter({ hasText: "Unsaved changes" })).toBeVisible();
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  const confirmDialogEvent = page.waitForEvent("dialog", { timeout: 8_000 });
  const navigation = page.reload({ waitUntil: "domcontentloaded", timeout: 12_000 });
  const confirmDialog = await confirmDialogEvent;
  expect(confirmDialog.type()).toBe("beforeunload");
  await confirmDialog.accept();
  await navigation;
  await expect(page.locator("#billNumber").last()).toHaveValue("");
  await expect(page.locator("#fullName").last()).toHaveValue("");
  await expect(page.locator("#address").last()).toHaveValue("");
  await expect(page.getByRole("button", { name: "Register sale", exact: true })).toBeDisabled();
});

test("sale fields stay locked until customer approval and Cancel confirms before discarding", async ({ page }) => {
  await login(page);
  await page.goto("/sales/new");
  await expect(page.getByLabel("Monthly Installment (LKR)", { exact: true })).toBeVisible();
  await expect(page.getByLabel("First Installment Date", { exact: true })).toBeVisible();
  await expect(page.locator("#area")).toBeDisabled();
  await expect(page.locator("#saleDate")).toBeDisabled();
  await expect(page.locator("#salesEmployeeId")).toBeDisabled();
  await expect(page.locator("#draftCategoryId")).toBeDisabled();
  await expect(page.locator("#driver-duty")).toHaveCount(0);
  await expect(page.locator("#driver-vehicle")).toHaveCount(0);

  await page.locator("#billNumber").last().fill("8874");
  await page.locator("#fullName").last().fill("Synthetic Cancel Confirmation Customer");
  await page.locator("#address").last().fill("Synthetic approval gate address");
  await page.locator("#nic").last().fill("998877665574");
  await page.locator("#mobile").last().fill("0708128874");
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  const confirmation = page.getByRole("alertdialog");
  await expect(confirmation.getByRole("heading", { name: "Discard this sale?" })).toBeVisible();
  await expect(confirmation).toContainText("Your unsaved changes will be lost.");
  await confirmation.getByRole("button", { name: "Continue Editing", exact: true }).click();
  await expect(page.locator("#billNumber").last()).toHaveValue("8874");
  await expect(page.locator("#fullName").last()).toHaveValue("Synthetic Cancel Confirmation Customer");
  await expect(page.locator("#draftCategoryId")).toBeDisabled();

  await page.getByRole("button", { name: "Check Record", exact: true }).click();
  const customerDialog = page.getByRole("dialog");
  if (await customerDialog.isVisible().catch(() => false)) {
    await customerDialog.getByText("This is a genuinely new customer", { exact: true }).click();
    await customerDialog.getByRole("button", { name: /Use (new )?customer and continue/ }).click();
  }
  await expect(page.getByRole("button", { name: "Recheck Record", exact: true })).toBeVisible();
  await expect(page.locator("#saleDate")).toBeEnabled();
  await expect(page.locator("#salesEmployeeId")).toBeEnabled();
  await expect(page.locator("#draftCategoryId")).toBeEnabled();
  await expect(page.locator("#driver-duty")).toHaveCount(0);
  await expect(page.locator("#driver-vehicle")).toHaveCount(0);

  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await confirmation.getByRole("button", { name: "Discard Sale", exact: true }).click();
  await expect(page).toHaveURL(/\/dashboard(?:\?.*)?$/);
});

test("resumed sale draft restores editable sale fields and still requires customer verification", async ({ page }, info) => {
  test.setTimeout(60_000);
  const resumedBill = info.project.name === "mobile" ? "8878" : info.project.name === "tablet" ? "8879" : "8877";
  await login(page);
  await page.goto("/sales/new");
  await page.locator("#billNumber").last().fill(resumedBill);
  await page.locator("#fullName").last().fill("Synthetic Resumed Draft Customer");
  await page.locator("#address").last().fill("Synthetic resumed draft address");
  await page.locator("#nic").last().fill(`99000000${resumedBill}`);
  await page.locator("#mobile").last().fill(`0708${resumedBill}00`);
  await page.getByRole("button", { name: "Save Draft", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Draft saved at" })).toBeVisible({ timeout: 20_000 });

  await page.goto("/dashboard");
  await page.getByRole("button", { name: "Open account menu" }).click();
  await page.getByRole("menuitem", { name: "My Drafts", exact: true }).click();
  const drafts = page.getByRole("alertdialog");
  await expect(drafts).toContainText(`New Sale Registration · Bill ${resumedBill}`);
  const targetDraft = drafts.getByText(`New Sale Registration · Bill ${resumedBill}`, { exact: true }).locator("xpath=..");
  await targetDraft.getByRole("button", { name: "Resume", exact: true }).click();
  await expect(page).toHaveURL(/\/sales\/new\?draft=/);
  await expect(page.locator("#billNumber").last()).toHaveValue(resumedBill);
  await expect(page.locator("#salesEmployeeId")).toBeDisabled();
  await expect(page.locator("#area")).toBeDisabled();
  await expect(page.locator("#draftCategoryId")).toBeDisabled();
  const ownershipWarning = page.getByRole("heading", { name: "Sale form already open", exact: true });
  if (await ownershipWarning.isVisible().catch(() => false)) {
    await page.getByRole("button", { name: "Try again", exact: true }).click();
    await expect(ownershipWarning).toHaveCount(0, { timeout: 15_000 });
  }
  await verifyCustomer(page);
  await expect(page.locator("#salesEmployeeId")).toBeEnabled();
  await expect(page.locator("#draftCategoryId")).toBeEnabled();
  await expect(page.getByRole("button", { name: "Register sale", exact: true })).toBeDisabled();
  await expect(page.getByRole("status").filter({ hasText: "Verify the customer and bill again" })).toBeVisible();
});

test("changing Collection Area after verification does not require re-verification", async ({ page }) => {
  await login(page);
  await page.goto("/sales/new");
  await page.locator("#billNumber").last().fill("8876");
  await page.locator("#fullName").last().fill(`Synthetic Area Check ${runId}`);
  await page.locator("#address").last().fill("Synthetic collection area check address");
  await page.locator("#nic").last().fill("990000008876");
  await page.locator("#mobile").last().fill("0708128876");
  await page.getByRole("button", { name: "Check Record", exact: true }).last().click();
  await expect(page.getByRole("button", { name: "Recheck Record", exact: true })).toBeVisible();
  await expect(page.locator("#area")).toBeEnabled();

  await page.locator("#area").click();
  await page.getByRole("combobox", { name: "Search collection areas", exact: true }).fill("Audit Area Direct Edit");
  await page.getByRole("option", { name: "Create area: Audit Area Direct Edit", exact: true }).click();
  await expect(page.locator("#area")).toContainText("Audit Area Direct Edit");
  await expect(page.locator("#area")).toBeEnabled();
  await expect(page.getByRole("button", { name: "Recheck Record", exact: true })).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "Customer record verified" })).toBeVisible();
  await expect(page.locator("#salesEmployeeId")).toBeEnabled();
  await expect(page.locator("#saleDate")).toBeEnabled();
  await expect(page.getByRole("button", { name: "Register sale", exact: true })).toBeDisabled();
});

test("genuine duplicated request identity stays blocked until its original owner releases it", async ({ page, context }) => {
  test.setTimeout(60_000);
  await login(page);
  await page.goto("/sales/new");
  await expect(page.locator("#billNumber").last()).toBeVisible();
  await page.waitForFunction(() => {
    const sessionKey = Object.keys(sessionStorage).find(key => key.startsWith("sale-registration-tab:")) ?? "";
    const contextId = sessionKey ? sessionStorage.getItem(sessionKey) ?? "" : "";
    const requestKey = Object.keys(localStorage).find(key => key.startsWith("sale-registration-request:") && key.endsWith(`:${contextId}`));
    return /^[a-f0-9-]{36}$/i.test(contextId) && Boolean(requestKey && localStorage.getItem(requestKey));
  });
  const identity = await page.evaluate(() => {
    const sessionKey = Object.keys(sessionStorage).find(key => key.startsWith("sale-registration-tab:")) ?? "";
    const contextId = sessionKey ? sessionStorage.getItem(sessionKey) ?? "" : "";
    const requestStorageKey = Object.keys(localStorage).find(key => key.startsWith("sale-registration-request:") && key.endsWith(`:${contextId}`)) ?? "";
    return { sessionKey, contextId, requestStorageKey, requestKey: requestStorageKey ? localStorage.getItem(requestStorageKey) ?? "" : "" };
  });
  expect(identity.contextId).toMatch(/^[a-f0-9-]{36}$/i);
  expect(identity.requestKey).toMatch(/^[a-f0-9-]{36}$/i);

  const duplicate = await context.newPage();
  await duplicate.goto("/sales/new");
  await expect(duplicate.locator("#billNumber").last()).toBeVisible();
  await duplicate.evaluate(({ sessionKey, contextId }) => sessionStorage.setItem(sessionKey, contextId), identity);
  await duplicate.reload();
  await expect(duplicate.getByRole("heading", { name: "Sale form already open", exact: true })).toBeVisible({ timeout: 15_000 });
  await expect(duplicate.getByRole("button", { name: "Register sale", exact: true })).toBeDisabled();

  await page.close();
  await duplicate.getByRole("button", { name: "Try again", exact: true }).click();
  await expect(duplicate.getByRole("heading", { name: "Sale form already open", exact: true })).toHaveCount(0, { timeout: 15_000 });
  await duplicate.close();
});

test("unresolved registration evidence keeps the duplicate-context recovery action locked", async ({ page, context }, info) => {
  test.setTimeout(60_000);
  await login(page);
  await page.goto("/sales/new");
  await expect(page.locator("#billNumber").last()).toBeVisible();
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
  await expect(duplicate.locator("#billNumber").last()).toBeVisible();
  await duplicate.waitForFunction(() => Array.from({ length: sessionStorage.length }, (_, index) => sessionStorage.key(index)).some(key => key?.startsWith("sale-registration-tab:")));
  const duplicateTabKey = await duplicate.evaluate(() => Array.from({ length: sessionStorage.length }, (_, index) => sessionStorage.key(index)).find(key => key?.startsWith("sale-registration-tab:")));
  if (!duplicateTabKey) throw new Error("Duplicate tab identity missing");
  await duplicate.evaluate(({ tabKey, contextId, storageKey, requestKey }) => {
    sessionStorage.setItem(tabKey, contextId);
    sessionStorage.setItem(`${storageKey}:uncertain`, JSON.stringify({ contextId, key: requestKey, fingerprint: "synthetic-unresolved", draftId: null, draftVersion: null }));
    window.dispatchEvent(new CustomEvent("isdc-sale-session-value", { detail: tabKey }));
    window.dispatchEvent(new CustomEvent("isdc-sale-session-value", { detail: `${storageKey}:uncertain` }));
  }, { tabKey: duplicateTabKey, contextId: identity.contextId, storageKey: identity.storageKey, requestKey: identity.requestKey });
  await expect(duplicate.getByText(/prior submission outcome is unresolved/i)).toBeVisible();
  await expect(duplicate.getByRole("heading", { name: "Sale form already open", exact: true })).toHaveCount(0);
  await expect(duplicate.getByRole("button", { name: "Start new sale", exact: true })).toHaveCount(0);
  await capture(duplicate, info, `unresolved-ownership-protection-${info.project.name}.png`);
  const unchanged = await duplicate.evaluate(({ tabKey, storageKey }) => ({
    contextId: sessionStorage.getItem(tabKey),
    requestKey: localStorage.getItem(storageKey),
    marker: sessionStorage.getItem(`${storageKey}:uncertain`),
  }), { tabKey: duplicateTabKey, storageKey: identity.storageKey });
  expect(unchanged.contextId).toBe(identity.contextId);
  expect(unchanged.requestKey).toBe(identity.requestKey);
  expect(unchanged.marker).toContain(identity.requestKey);
  await duplicate.close();
});

test("live customer matches open bill details without losing form search context", async ({ page }, info) => {
  test.setTimeout(60_000);
  await login(page);
  await page.goto("/sales/new");
  await page.locator("#billNumber").fill("8761");
  await page.locator("#fullName").fill("Audit Customer One");
  const matches = page.getByRole("list", { name: "Existing customer suggestions", exact: true });
  await expect(matches).toBeVisible();
  const panel = page.getByText("Possible existing customers", { exact: true }).locator("..");
  await expect(panel).toHaveClass(/border-emerald-300/);
  const match = matches.locator("li").filter({ hasText: "Audit Customer One" }).first();
  await expect(match).toContainText("990000001234");
  await expect(match).toContainText("0719990000");
  const viewBill = match.getByRole("button", { name: "View bill AUDIT-1001 for Audit Customer One", exact: true });
  await expect(viewBill).toBeVisible();
  await capture(page, info, `live-customer-matches-${info.project.name}.png`);
  await viewBill.click();
  const details = page.getByRole("dialog");
  await expect(details.getByRole("heading", { name: "Bill AUDIT-1001", exact: true })).toBeVisible();
  await expect(details).toContainText("Audit Product");
  await capture(page, info, `live-customer-bill-details-${info.project.name}.png`);
  await details.getByRole("button", { name: "Back to customer search", exact: true }).click();
  await expect(page.locator("#billNumber")).toHaveValue("8761");
  await expect(page.locator("#fullName")).toHaveValue("Audit Customer One");
  await expect(matches).toBeVisible();
  await expect(match.getByRole("button", { name: "View bill AUDIT-1001 for Audit Customer One", exact: true })).toBeVisible();
});

test("customer verification keeps sale fields editable and makes profile updates explicit", async ({ page }, info) => {
  test.setTimeout(120_000);
  await login(page);
  await page.goto("/sales/new");
  const projectOffset = info.project.name === "tablet" ? 250 : info.project.name === "mobile" ? 500 : 0;
  const bill = String(9000 + Number.parseInt(runId.slice(0, 3), 16) % 400 + projectOffset);
  const enteredName = `Synthetic Updated Profile ${runId}`;
  const enteredArea = `Audit Edit Area ${info.project.name}`;
  await page.locator("#billNumber").fill(bill);
  await page.locator("#fullName").fill(enteredName);
  await page.locator("#address").fill("Synthetic Audit Address Two With A Long Description For Responsive Layout Verification");
  await page.locator("#nic").fill("990000005678");
  await page.locator("#mobile").fill("0719990001");
  await expect(page.locator("#area")).toBeDisabled();
  await page.getByRole("button", { name: "Check Record", exact: true }).click();
  const customerDialog = page.getByRole("dialog");
  const customerName = "Synthetic Customer With An Intentionally Long Name For Responsive Recent Sale Layout Verification";
  await expect(customerDialog.getByRole("radio", { name: customerName, exact: false })).toBeVisible();
  await customerDialog.getByRole("radio", { name: customerName, exact: false }).check();
  await customerDialog.getByText("Keep profile unchanged", { exact: true }).click();
  await customerDialog.getByRole("button", { name: "Use customer and continue", exact: true }).click();
  await expect(customerDialog).toHaveCount(0);
  await expect(page.locator("#billNumber")).toHaveValue(bill);
  await expect(page.locator('input[name="updateCustomerProfile"]')).toHaveValue("0");
  await expect(page.getByRole("button", { name: "Recheck Record", exact: true })).toBeVisible();
  await expect(page.locator("#area")).toBeEnabled();
  await page.locator("#area").click();
  await page.getByRole("combobox", { name: "Search collection areas", exact: true }).fill(enteredArea);
  await page.getByRole("option", { name: `Create area: ${enteredArea}`, exact: true }).click();
  await expect(page.locator("#area")).toContainText(enteredArea);
  await expect(page.locator("#area")).toBeEnabled();
  await expect(page.locator("#area")).toContainText(enteredArea);
  await expect(page.getByRole("button", { name: "Recheck Record", exact: true })).toBeVisible();
  await expect(page.locator("#salesEmployeeId")).toBeEnabled();
  const salespersonBox = await page.locator("#salesEmployeeId").boundingBox();
  const areaBox = await page.locator("#area").boundingBox();
  expect(salespersonBox && areaBox).toBeTruthy();
  expect(Math.abs(salespersonBox!.height - areaBox!.height)).toBeLessThanOrEqual(4);
  if (info.project.name !== "desktop") {
    expect(areaBox!.y).toBeGreaterThan(salespersonBox!.y);
  } else {
    expect(Math.abs(areaBox!.y - salespersonBox!.y)).toBeLessThan(3);
    expect(areaBox!.x).toBeGreaterThan(salespersonBox!.x);
  }
  await expect(page.locator("#driver-duty")).toHaveCount(0);
  await expect(page.locator("#driver-vehicle")).toHaveCount(0);

  await page.locator("#draftCategoryId").click();
  await page.getByRole("option", { name: "Recovery Category", exact: true }).click();
  await page.locator("#draftProductId").click();
  await page.getByRole("combobox", { name: "Search products", exact: true }).fill("Recovery Product");
  await page.getByRole("option", { name: "Recovery Product", exact: true }).click();
  await page.locator("#draftQuantity").fill("1");
  await page.getByRole("button", { name: "Add product", exact: true }).click();
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Colombo", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  const due = new Date(`${today}T00:00:00Z`);
  due.setUTCDate(due.getUTCDate() + 30);
  await setDate(page, "#saleDate", today);
  await setDate(page, "#firstInstallmentDate", due.toISOString().slice(0, 10));
  await page.locator("#salesEmployeeId").click();
  await page.getByRole("option", { name: "Audit Salesperson", exact: true }).click();
  await expect(page.getByLabel("Assign Driver duty for this date", { exact: true })).toBeVisible();
  await expect(page.locator("#driver-vehicle")).toBeVisible();
  await expect(page.getByText("Vehicle selection does not assign driver duty or commission.", { exact: true })).toHaveCount(1);
  await page.locator("#advancePayment").fill("0");
  await page.locator("#monthlyInstallmentAmount").fill("300");
  await expect(page.getByRole("button", { name: "Register sale", exact: true })).toBeEnabled();
  await page.locator("[data-app-scroll-container]").evaluate(element => {
    const content = element as HTMLElement;
    content.scrollTop = content.scrollHeight;
  });
  await capture(page, info, `verified-customer-edit-ready-${info.project.name}.png`);
});

test("customer search uses current details, rejects stale suggestions and opens related bills in Sale Details", async ({ page }, info) => {
  test.setTimeout(120_000);
  await login(page);
  await page.goto("/sales/new");
  await page.locator("#billNumber").last().fill("8872");

  let staleSearchStarted = false;
  await page.route("**/sales/new*", async route => {
    const request = route.request();
    const body = request.postData() ?? "";
    if (!staleSearchStarted && request.method() === "POST" && request.headers()["next-action"] && body.includes("Audit Customer One")) {
      staleSearchStarted = true;
      await new Promise(resolve => setTimeout(resolve, 900));
    }
    await route.continue();
  });

  const searchButton = page.getByRole("combobox", { name: /Find an existing customer:/i });
  await searchButton.click();
  const searchInput = page.getByRole("combobox", { name: "Search by name, NIC, mobile, bill or address", exact: true });
  await searchInput.fill("Audit Customer One");
  await expect.poll(() => staleSearchStarted).toBe(true);
  await searchInput.fill("0719990001");
  const customerBOption = page.getByRole("option").filter({ hasText: "0719990001" });
  await expect(customerBOption).toBeVisible();
  await new Promise(resolve => setTimeout(resolve, 1000));
  await expect(customerBOption).toBeVisible();
  await expect(page.getByRole("option", { name: "Audit Customer One", exact: true })).toHaveCount(0);
  await customerBOption.click();
  await expect(page.locator("#mobile").last()).toHaveValue("0719990001");
  await expect(page.locator("#billNumber").last()).toHaveValue("");
  const customerBName = await page.locator("#fullName").last().inputValue();
  await expect(page.getByRole("button", { name: "Change Customer", exact: true })).toBeVisible();

  await searchButton.click();
  await searchInput.fill("0719990000");
  const customerAOption = page.getByRole("option").filter({ hasText: "0719990000" });
  await expect(customerAOption).toBeVisible();
  await page.locator("#billNumber").last().fill("8872");
  await customerAOption.click();
  await expect(page.locator("#fullName").last()).toHaveValue("Audit Customer One");
  await expect(page.locator("#billNumber").last()).toHaveValue("");
  await searchButton.click();
  await searchInput.fill("0719990001");
  await expect(customerBOption).toBeVisible();
  await page.locator("#billNumber").last().fill("8872");
  await customerBOption.click();
  await expect(page.locator("#fullName").last()).toHaveValue(customerBName);
  await expect(page.locator("#billNumber").last()).toHaveValue("");
  await page.locator("#billNumber").last().fill("8872");

  const projectLabel = info.project.name.replace(/\b\w/g, letter => letter.toUpperCase());
  const customerNameSuffix = Number.parseInt(runId.slice(-6), 16);
  const enteredCustomerName = `Synthetic Customer Target ${projectLabel} ${customerNameSuffix}`;
  const historicalCustomerBName = "Synthetic Customer With An Intentionally Long Name For Responsive Recent Sale Layout Verification";
  await page.locator("#fullName").last().fill(enteredCustomerName);
  await expect(page.getByRole("button", { name: "Change Customer", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Check Record", exact: true }).last().click();
  const recordDialog = page.getByRole("dialog").filter({ has: page.getByRole("heading", { name: "Review customer match" }) });
  await expect(recordDialog).toBeVisible();
  const customerDialog = page.getByRole("dialog").last();
  const customerBRadio = customerDialog.getByRole("radio", { name: customerBName, exact: false });
  await expect(customerBRadio).toBeVisible();
  const footerGuidance = customerDialog.getByText("Select the matching customer record to continue.", { exact: true });
  await expect(footerGuidance).toBeVisible();
  const footerBack = customerDialog.getByRole("button", { name: "Back to Form", exact: true });
  const footerConfirm = customerDialog.getByRole("button", { name: "Use customer and continue", exact: true });
  const [guidanceBox, backBox, confirmBox] = await Promise.all([footerGuidance.boundingBox(), footerBack.boundingBox(), footerConfirm.boundingBox()]);
  expect(guidanceBox && backBox && confirmBox).toBeTruthy();
  expect(Math.abs(backBox!.width - confirmBox!.width)).toBeLessThan(3);
  if (info.project.name === "desktop") {
    expect(Math.abs(backBox!.y - confirmBox!.y)).toBeLessThan(3);
    expect(guidanceBox!.x).toBeLessThan(backBox!.x);
  } else {
    expect(backBox!.x).toBeGreaterThanOrEqual(0);
    expect(confirmBox!.x + confirmBox!.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  }
  await expect(customerDialog.getByText("Current profile", { exact: true })).toBeVisible();
  await expect(customerDialog.getByText("Mobile · exact", { exact: true }).first()).toBeVisible();
  await expect(customerDialog.getByText("Historical records", { exact: true })).toBeVisible();
  await expect(customerDialog.getByText("Address · similar", { exact: true }).first()).toBeVisible();
  await customerBRadio.check();
  await expect(customerDialog).toContainText(`Update ${customerBName}'s customer profile?`);

  const billB = customerDialog.getByRole("button", { name: /View bill AUDIT-1002 for/ });
  await expect(billB).toBeVisible();
  await billB.click();
  await expect(customerDialog.getByRole("heading", { name: "Bill AUDIT-1002", exact: true }).first()).toBeVisible();
  await expect(customerDialog.getByText(historicalCustomerBName, { exact: false }).first()).toBeVisible();
  await expect(customerDialog).toContainText("Audit High Value Product");
  await expect(customerDialog).toContainText("Salesperson: Audit Salesperson");
  await expect(customerDialog).toContainText("Sale Total");
  await expect(customerDialog).toContainText("Installment information");
  await expect(customerDialog).toContainText("Outstanding");
  const dialogScroll = await customerDialog.locator("div.overflow-y-auto").first().evaluate(element => ({ scrollHeight: element.scrollHeight, clientHeight: element.clientHeight }));
  expect(dialogScroll.scrollHeight).toBeGreaterThan(dialogScroll.clientHeight);
  const backToCustomerRecords = customerDialog.getByRole("button", { name: "Back to Customer Records", exact: true });
  const backToSaleForm = page.getByRole("dialog").last().getByRole("button", { name: "Back to Form", exact: true });
  await expectReachable(backToCustomerRecords, "related bill return action");
  await expectReachable(backToSaleForm, "related bill return to form action");
  await expect(backToCustomerRecords).toHaveClass(/sm:w-52/);
  await expect(backToSaleForm).toHaveClass(/sm:w-52/);
  await expect(backToCustomerRecords).toHaveClass(/border-blue-600/);
  await expect(backToSaleForm).toHaveClass(/bg-blue-700/);
  const dialogWidth = await page.evaluate(() => ({ width: innerWidth, documentWidth: document.documentElement.scrollWidth }));
  expect(dialogWidth.documentWidth).toBeLessThanOrEqual(dialogWidth.width + 1);
  await capture(page, info, `related-bill-details-${info.project.name}.png`);
  await backToCustomerRecords.click();
  await expect(customerDialog.getByRole("button", { name: /View bill AUDIT-1002 for/ })).toBeVisible();
  await customerDialog.getByText("Update customer profile", { exact: true }).click();
  await expect(customerDialog).toContainText(`Update ${customerBName}'s customer profile?`);
  await customerDialog.getByRole("button", { name: "Use customer and continue", exact: true }).click();
  await expect(customerDialog).toHaveCount(0);
  await expect(page.locator("#fullName").last()).toHaveValue(enteredCustomerName);
  await expect(page.locator('input[name="selectedCustomerId"]')).toHaveValue("audit-customer-two");
  await expect(page.locator('input[name="updateCustomerProfile"]')).toHaveValue("1");
  await expect(page.locator("#billNumber").last()).toHaveValue("8872");
  const collectionArea = page.locator("#area");
  await expect(collectionArea).toBeEnabled();
  await page.locator("summary").filter({ hasText: "Additional details" }).click();
  await expect(page.locator("#guarantorDetails")).toBeEnabled();
  await page.locator("#guarantorDetails").fill("Edited only after selecting profile update");
  await expect(page.getByRole("button", { name: "Register sale", exact: true })).toBeDisabled();

  await page.locator("#billNumber").last().fill("8873");
  await page.locator("#fullName").last().fill("Audit Customer One");
  await page.locator("#address").last().fill("Unique address for Audit Customer One");
  await page.locator("#nic").last().fill("990000001234");
  await page.locator("#mobile").last().fill("0719990000");
  await page.getByRole("button", { name: "Check Record", exact: true }).last().click();
  const nextDialog = page.getByRole("dialog").filter({ has: page.getByRole("heading", { name: "Review customer match" }) });
  await expect(nextDialog).toBeVisible();
  await expect(nextDialog.getByRole("radio", { name: "Audit Customer One", exact: false })).toBeVisible();
  await expect(nextDialog.getByRole("radio", { name: "Select Audit Customer One", exact: true })).toBeVisible();
  await nextDialog.getByRole("radio", { name: "Select Audit Customer One", exact: true }).check();
  await nextDialog.getByRole("button", { name: "Use customer and continue", exact: true }).click();
  await expect(nextDialog).toHaveCount(0);
  await expect(page.locator('input[name="selectedCustomerId"]')).toHaveValue("audit-customer");
  await expect(page.locator("#billNumber").last()).toHaveValue("");
  await expect(page.locator("#area")).toBeEnabled();
  await expect(page.locator("#guarantorDetails")).toBeEnabled();

  await page.locator("#billNumber").last().fill("8874");
  // Match the intended profile by its distinctive full name while the
  // entered address still finds the related long-name profile historically.
  // This keeps unrelated synthetic scale customers out of the result slice.
  await page.locator("#fullName").last().fill("Audit Customer One");
  await page.locator("#address").last().fill("Synthetic Audit Address");
  await page.locator("#nic").last().fill("990000009876");
  await page.locator("#mobile").last().fill("0708123478");
  await page.getByRole("button", { name: "Check Record", exact: true }).last().click();
  const multipleDialog = page.getByRole("dialog").filter({ has: page.getByRole("heading", { name: "Review customer match" }) });
  await expect(multipleDialog).toBeVisible();
  const countLabel = multipleDialog.getByText(/^\d+ matching customers$/, { exact: true });
  await expect(countLabel).toBeVisible();
  const matchingCustomerCount = Number((await countLabel.innerText()).split(" ")[0]);
  expect(matchingCustomerCount).toBeGreaterThanOrEqual(2);
  await expect(multipleDialog.getByRole("radio", { name: "Audit Customer One", exact: false })).toBeVisible();
  await expect(multipleDialog.getByRole("radio", { name: `Select ${historicalCustomerBName}`, exact: true })).toBeVisible();
  await multipleDialog.getByRole("button", { name: "Back to Form", exact: true }).click();

  await page.locator("#billNumber").last().fill("8875");
  await page.locator("#fullName").last().fill(`No Match Recovery ${runId}`);
  await page.locator("#address").last().fill("Unique synthetic recovery address");
  await page.locator("#nic").last().fill("990000009877");
  await page.locator("#mobile").last().fill("0708123479");
  await page.getByRole("button", { name: "Check Record", exact: true }).last().click();
  await expect(page.getByRole("button", { name: "Recheck Record", exact: true })).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "Customer record verified" })).toBeVisible();
  await expect(page.getByText("No matching customer found. You can continue with a new customer.", { exact: true })).toHaveCount(0);
  await expect(page.getByText("No matching customer records found. You can continue with a new sale.", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("dialog").filter({ has: page.getByRole("heading", { name: "Review customer match" }) })).toHaveCount(0);
});
