import { expect, test, type Locator, type Page, type TestInfo } from "@playwright/test";

async function login(page: Page, role: "ADMIN" | "STAFF") {
  await page.goto("/login");
  if (role === "STAFF") await page.getByText("Staff", { exact: true }).click();
  await page.getByLabel("Username", { exact: true }).fill(process.env[`RETURNS_E2E_${role}`]!);
  await page.getByLabel("Password", { exact: true }).fill(process.env.RETURNS_E2E_PASSWORD!);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).not.toHaveURL(/\/login/);
}

async function visit(page: Page, name: string) {
  const fixtures = JSON.parse(process.env.RETURNS_E2E_FINANCIAL ?? "{}");
  if (!fixtures[name]) throw new Error("Missing refund browser fixture.");
  await page.goto(`/sales/${fixtures[name]}/cancel`);
  await page.getByRole("navigation", { name: "Cancellation stages" }).getByRole("button", { name: /Customer Refund/ }).click();
  const panel = page.getByRole("region", { name: "Customer Refund", exact: true });
  await expect(panel.getByRole("button", { name: "Refresh financial data" })).toBeVisible();
  return panel;
}

async function capture(page: Page, info: TestInfo, name: string) {
  const path = info.outputPath(`${name}.png`);
  await page.screenshot({ path, animations: "disabled" });
  await info.attach(name, { path, contentType: "image/png" });
}

async function dialog(page: Page, scope: Locator, button: string, title = button) {
  if (button === "Authorize Alternative Recipient" && !(await scope.getByRole("button", { name: button, exact: true }).isVisible())) await scope.getByText("Alternative recipients", { exact: true }).click();
  await scope.getByRole("button", { name: button, exact: true }).click();
  const popup = page.getByRole("dialog", { name: title, exact: true });
  await expect(popup).toBeVisible();
  return popup;
}

async function record(panel: Locator, amount: RegExp, status: string) {
  const row = panel.getByRole("region", { name: "Refund plans" }).locator("details").filter({
    has: panel.page().locator("summary").filter({ hasText: amount }).filter({ hasText: status }),
  });
  const header = row.locator(":scope > summary");
  if (await row.getAttribute("open") === null) await header.click();
  return row;
}

async function verifyRecipient(popup: Locator, originalPrefix?: string) {
  const option = await popup.getByLabel("Refund recipient").locator("option:checked").textContent();
  const name = originalPrefix ? option?.slice(originalPrefix.length) : option?.split(" \u00b7 ")[0];
  expect(name).toBeTruthy();
  const recipient = popup.getByText("Selected recipient:", { exact: false });
  await expect(recipient.locator("strong")).toHaveText(name!);
  expect(await recipient.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
}

async function chooseAuthorized(popup: Locator, name: string) {
  await popup.getByLabel("Refund recipient").selectOption({ label: name });
  await expect(popup.getByLabel("Refund method")).toHaveAttribute("readonly", "");
}

test("ADMIN plans, authorizes, withdraws and replaces refunds through authenticated controls", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "One ADMIN mutation run per disposable fixture.");
  test.setTimeout(90_000);
  await login(page, "ADMIN");
  const panel = await visit(page, "d3Admin");
  const create = panel.getByRole("button", { name: "Create Refund Plan" });
  await create.scrollIntoViewIfNeeded();
  await capture(page, info, "01-refund-plans-action");
  let popup = await dialog(page, panel, "Create Refund Plan");
  const amount = popup.getByLabel("Refund amount (LKR)");
  const submit = popup.getByRole("button", { name: "Create Refund Plan", exact: true });
  for (const value of ["0", "-1", "1.001", "1e2", "560.00"]) {
    await amount.fill(value);
    await submit.click();
    await expect(amount).toHaveAttribute("aria-invalid", "true");
  }
  await amount.fill("10.25");
  await popup.getByLabel("Refund recipient").selectOption("alternative");
  await submit.click();
  await expect(popup.getByLabel("Refund recipient")).toHaveAttribute("aria-invalid", "true");
  await expect(popup.getByLabel("Refund purpose")).toHaveAttribute("aria-invalid", "true");
  await popup.getByLabel("Refund recipient").selectOption("original");
  await popup.getByLabel("Refund purpose").fill("Synthetic cash refund");
  await expect(popup.getByText(/LKR\s*549\.60/)).toBeVisible();
  await expect(popup.getByLabel("Refund recipient").locator('option[value="original"]')).toHaveText(/Original sale customer: .+/);
  await expect(popup.getByText(/Recipient source:/)).toBeVisible();
  await capture(page, info, "02-original-customer-dialog");

  const url = page.url();
  let sent: string | null = null;
  await page.route(url, async route => {
    sent = route.request().postData();
    const committed = await route.fetch();
    expect(committed.ok()).toBe(true);
    await route.abort("failed");
  }, { times: 1 });
  await submit.dblclick();
  await expect(popup.getByRole("alert")).toContainText("outcome is uncertain");
  await expect(amount).toBeDisabled();
  const retry = page.waitForRequest(request => request.url() === url && request.method() === "POST");
  await popup.getByRole("button", { name: "Retry same submission" }).click();
  expect((await retry).postData()).toBe(sent);
  await expect(panel.getByText(/1 active plan \u00b7 Reserved LKR\s*10\.25/)).toBeVisible();
  await capture(page, info, "05-created-reservations");
  popup = await dialog(page, panel, "Create Refund Plan");
  await popup.getByLabel("Refund amount (LKR)").fill("20.10");
  await popup.getByLabel("Refund method").selectOption("BANK_TRANSFER");
  await popup.getByLabel("Refund purpose").fill("Synthetic bank plan");
  await popup.getByRole("button", { name: "Create Refund Plan" }).click();
  await expect(panel.getByText(/Reserved LKR\s*30\.35/)).toBeVisible();

  async function authorize(value: string, name: string) {
    const authorization = await dialog(page, panel, "Authorize Alternative Recipient");
    await authorization.getByLabel("Refund amount (LKR)").fill(value);
    await authorization.getByLabel("Refund method").selectOption("BANK_TRANSFER");
    await authorization.getByLabel("Alternative recipient name").fill(name);
    await authorization.getByLabel("Authorization reason").fill("Synthetic authorization evidence");
    return authorization;
  }
  popup = await authorize("15.25", "Synthetic Alternative");
  await capture(page, info, "03-authorize-recipient");
  await popup.getByRole("button", { name: "Authorize recipient", exact: true }).click();
  await expect(popup).toBeHidden();
  await expect(panel.getByText(/Reserved LKR\s*30\.35/)).toBeVisible();
  popup = await dialog(page, panel, "Create Refund Plan");
  const alternative = await popup.getByLabel("Refund recipient").locator("option").filter({ hasText: "Synthetic Alternative" }).textContent();
  await chooseAuthorized(popup, alternative!);
  await expect(popup.getByLabel("Refund amount (LKR)")).toHaveAttribute("readonly", "");
  await popup.getByLabel("Refund purpose").fill("Authorized synthetic refund");
  await capture(page, info, "04-use-alternative-authorization");
  await popup.getByRole("button", { name: "Create Refund Plan" }).click();
  await expect(panel.getByText(/Reserved LKR\s*45\.60/)).toBeVisible();
  await expect(panel.getByRole("region", { name: "Recipient authorizations" }).getByText("Consumed", { exact: true })).toBeVisible();

  let row = await record(panel, /20\.10/, "Planned");
  popup = await dialog(page, row, "Withdraw Plan", "Withdraw Refund Plan");
  await popup.getByRole("button", { name: "Withdraw Plan", exact: true }).click();
  await expect(popup.getByLabel("Withdrawal reason")).toHaveAttribute("aria-invalid", "true");
  await popup.getByLabel("Withdrawal reason").fill("Synthetic withdrawal");
  await capture(page, info, "06-withdraw-confirmation");
  let posts = 0;
  const dropRead = async (route: import("@playwright/test").Route) => {
    if (route.request().method() === "POST" && ++posts === 2) await route.abort("failed");
    else await route.continue();
  };
  await page.route(url, dropRead);
  await popup.getByRole("button", { name: "Withdraw Plan", exact: true }).click();
  await expect(panel.getByRole("alert")).toContainText("operation was saved");
  await expect(create).toBeDisabled();
  await page.unroute(url, dropRead);
  await panel.getByRole("button", { name: "Retry financial read" }).click();
  row = await record(panel, /20\.10/, "Withdrawn");
  await expect(row.getByRole("button", { name: /Withdraw Plan|Replace Plan/ })).toHaveCount(0);
  await capture(page, info, "07-withdrawn-history");

  row = await record(panel, /10\.25/, "Planned");
  popup = await dialog(page, row, "Replace Plan", "Replace Refund Plan");
  await popup.getByLabel("Replacement amount (LKR)").fill("544.60");
  await popup.getByLabel("Replacement purpose").fill("Synthetic exact-capacity replacement");
  await popup.getByRole("button", { name: "Replace Plan" }).click();
  await expect(popup.getByLabel("Replacement reason")).toHaveAttribute("aria-invalid", "true");
  await popup.getByLabel("Replacement reason").fill("Replace at full capacity");
  await expect(popup.getByLabel("Refund recipient").locator("option").filter({ hasText: "Synthetic Alternative" })).toHaveCount(0);
  await capture(page, info, "08-replace-capacity-preview");
  await popup.getByRole("button", { name: "Replace Plan" }).click();
  await expect(create).toHaveCount(0);
  await expect(panel.getByText("Available to plan", { exact: true }).locator("..")).toContainText(/LKR\s*0\.00/);
  await expect(panel.getByText("No amount available to plan")).toBeVisible();
  popup = await authorize("100.00", "Synthetic Successor");
  await popup.getByRole("button", { name: "Authorize recipient", exact: true }).click();
  await expect(popup).toBeHidden();
  row = await record(panel, /544\.60/, "Planned");
  popup = await dialog(page, row, "Replace Plan", "Replace Refund Plan");
  const successor = await popup.getByLabel("Refund recipient").locator("option").filter({ hasText: "Synthetic Successor" }).textContent();
  await chooseAuthorized(popup, successor!);
  await popup.getByLabel("Replacement purpose").fill("Synthetic alternative replacement");
  await popup.getByLabel("Replacement reason").fill("Replace at reduced capacity");
  await popup.getByRole("button", { name: "Replace Plan" }).click();
  await expect(panel.getByText(/Reserved LKR\s*115\.25/)).toBeVisible();
  row = await record(panel, /544\.60/, "Superseded");
  await row.getByText("Refund record details").click();
  await expect(row.getByText("Replaced by refund", { exact: true })).toBeVisible();
  await capture(page, info, "09-replacement-history");
  const frozen = await visit(page, "amendment");
  await expect(frozen.getByRole("button", { name: /Create Refund Plan|Authorize Alternative Recipient|Withdraw Plan|Replace Plan/ })).toHaveCount(0);
  await expect(frozen.getByText("Amendment in progress",{exact:true})).toBeVisible();
  await capture(page, info, "10-amendment-block");
  const stale = await visit(page, "stale");
  await expect(stale.getByRole("button", { name: "Create Refund Plan" })).toHaveCount(0);
  const unsupported = await visit(page, "unsupported");
  await expect(unsupported.getByRole("button", { name: "Create Refund Plan" })).toHaveCount(0);
  await expect(unsupported.getByText(/unversioned records/)).toBeVisible();
  const later = await visit(page, "superseded");
  await later.getByText("Alternative recipients", { exact: true }).click();
  await expect(later.getByText(/0 active plans \u00b7 Reserved LKR\s*0\.00/)).toBeVisible();
  await expect(later.getByText("Unused · prior approval")).toBeVisible();
  popup = await dialog(page, later, "Create Refund Plan");
  await expect(popup.getByLabel("Refund recipient").locator("option").filter({ hasText: "Synthetic Prior Approval" })).toHaveCount(0);
});

test("mobile STAFF can plan but management and authorization remain ADMIN-only", async ({ page, context }, info) => {
  test.skip(info.project.name !== "mobile", "One STAFF mutation run per disposable fixture.");
  await login(page, "STAFF");
  let panel = await visit(page, "d3Staff");
  await expect(panel.getByRole("button", { name: /Authorize Alternative Recipient|Open Amendment/ })).toHaveCount(0);
  await panel.getByRole("button", { name: "Create Refund Plan" }).scrollIntoViewIfNeeded();
  await capture(page, info, "11-staff-planning");
  let popup = await dialog(page, panel, "Create Refund Plan");
  await expect(popup.getByLabel("Refund amount (LKR)")).toHaveAttribute("inputmode", "decimal");
  await popup.getByLabel("Refund amount (LKR)").fill("12.25");
  await popup.getByLabel("Refund purpose").fill("Synthetic staff cash plan");
  await verifyRecipient(popup, "Original sale customer: ");
  await capture(page, info, "12-mobile-create");
  expect(await popup.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Discard unsaved changes?" })).toBeVisible();
  await page.getByRole("button", { name: "Keep editing" }).click();
  await expect(popup.getByLabel("Refund purpose")).toHaveValue("Synthetic staff cash plan");
  await popup.getByRole("button", { name: "Create Refund Plan" }).click();
  await expect(popup).toBeHidden();
  await expect(panel.getByRole("button", { name: "Create Refund Plan" })).toBeFocused();
  popup = await dialog(page, panel, "Create Refund Plan");
  const option = await popup.getByLabel("Refund recipient").locator("option").filter({ hasText: "Synthetic Staff Recipient" }).textContent();
  await chooseAuthorized(popup, option!);
  await expect(popup.getByLabel("Refund amount (LKR)")).toHaveAttribute("readonly", "");
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 840 });
    await verifyRecipient(popup);
    expect(await popup.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
    if (width === 320) await capture(page, info, "mobile-alternative-recipient");
  }
  await page.setViewportSize({ width: 390, height: 840 });
  await popup.getByLabel("Refund purpose").fill("Synthetic staff authorized plan");
  await popup.getByRole("button", { name: "Create Refund Plan" }).click();
  await expect(panel.getByText(/Reserved LKR\s*42\.25/)).toBeVisible();
  const row = await record(panel, /30\.00/, "Planned");
  await expect(row.getByRole("button", { name: /Withdraw Plan|Replace Plan/ })).toHaveCount(0);
  await context.clearCookies();
  await login(page, "ADMIN");
  panel = await visit(page, "approved");
  popup = await dialog(page, panel, "Authorize Alternative Recipient");
  await capture(page, info, "13-mobile-authorization");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Switch to dark mode" }).click();
  const planned = await record(panel, /30\.05/, "Planned");
  popup = await dialog(page, planned, "Replace Plan", "Replace Refund Plan");
  await verifyRecipient(popup, "Original sale customer: ");
  await capture(page, info, "14-dark-replacement");
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 430 });
    await verifyRecipient(popup, "Original sale customer: ");
    const reason = popup.getByLabel("Replacement reason");
    await reason.focus();
    await expect(reason).toBeInViewport();
    await expect(popup.getByRole("button", { name: "Replace Plan" })).toBeInViewport();
    expect(await popup.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
    const preview = popup.getByText("Remaining available amount", { exact: true });
    await preview.scrollIntoViewIfNeeded();
    await expect(preview).toBeInViewport();
    if (width === 320) await capture(page, info, "15-mobile-replacement-reduced-height");
  }
});

test("concurrent refund reviews reject changed capacity and a superseded target", async ({ page, context }, info) => {
  test.skip(info.project.name !== "desktop", "The concurrent ADMIN review uses one fixture.");
  await login(page, "ADMIN");
  const panel = await visit(page, "d3Race");
  const competing = await context.newPage();
  try {
    const other = await visit(competing, "d3Race");
    const outdated = await dialog(page, panel, "Create Refund Plan");
    await outdated.getByLabel("Refund amount (LKR)").fill("1.00");
    await outdated.getByLabel("Refund purpose").fill("Would overreserve after a competing plan");
    const full = await dialog(competing, other, "Create Refund Plan");
    await full.getByLabel("Refund amount (LKR)").fill("559.85");
    await full.getByLabel("Refund purpose").fill("Synthetic full reservation");
    await full.getByRole("button", { name: "Create Refund Plan" }).click();
    await expect(full).toBeHidden();
    await outdated.getByRole("button", { name: "Create Refund Plan" }).click();
    await expect(outdated.getByRole("alert")).toContainText("exceeds");
    await expect(outdated.getByRole("button", { name: "Create Refund Plan" })).toBeDisabled();
    await outdated.getByRole("button", { name: "Cancel" }).click();
    await page.getByRole("button", { name: "Discard changes" }).click();
    const staleRecord = await record(panel, /559\.85/, "Planned");
    const staleWithdraw = await dialog(page, staleRecord, "Withdraw Plan", "Withdraw Refund Plan");
    await staleWithdraw.getByLabel("Withdrawal reason").fill("Review opened before replacement");
    const listed = await record(other, /559\.85/, "Planned");
    const replace = await dialog(competing, listed, "Replace Plan", "Replace Refund Plan");
    await replace.getByLabel("Replacement purpose").fill("Synthetic equal replacement");
    await replace.getByLabel("Replacement reason").fill("Prepare stale review conflict");
    await replace.getByRole("button", { name: "Replace Plan" }).click();
    await expect(replace).toBeHidden();
    await staleWithdraw.getByRole("button", { name: "Withdraw Plan" }).click();
    await expect(staleWithdraw.getByRole("alert")).toContainText("not an unused plan");
    await expect(staleWithdraw.getByRole("button", { name: "Withdraw Plan" })).toBeDisabled();
    await staleWithdraw.getByRole("button", { name: "Cancel" }).click();
    await page.getByRole("button", { name: "Discard changes" }).click();
    await expect(panel.getByText(/Reserved LKR\s*559\.85/)).toBeVisible();
  } finally {
    await competing.close();
  }
});
