import { expect, test, type Locator, type Page, type TestInfo } from "@playwright/test";

async function visit(page: Page, role: "ADMIN" | "STAFF", fixture = "execution") {
  await page.goto("/login");
  if (role === "STAFF") await page.getByText("Staff", { exact: true }).click();
  await page.getByLabel("Username", { exact: true }).fill(process.env[`RETURNS_E2E_${role}`]!);
  await page.getByLabel("Password", { exact: true }).fill(process.env.RETURNS_E2E_PASSWORD!);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).not.toHaveURL(/\/login/);
  const fixtures = JSON.parse(process.env.RETURNS_E2E_FINANCIAL ?? "{}");
  expect(fixtures[fixture]).toBeTruthy();
  await page.goto(`/sales/${fixtures[fixture]}/cancel`);
  await page.getByRole("navigation", { name: "Cancellation stages" }).getByRole("button", { name: /Customer Refund/ }).click();
  return page.getByRole("region", { name: "Customer Refund", exact: true });
}

async function expand(details: Locator) {
  if (await details.getAttribute("open") === null) await details.locator(":scope > summary").click();
}

async function refund(panel: Locator, amount: string) {
  const row = panel.getByRole("region", { name: "Refund plans" }).locator("details").filter({
    has: panel.page().locator("summary strong").getByText(`LKR ${amount}`, { exact: true }),
  });
  await expand(row);
  return row;
}

async function open(row: Locator, name: string, title = name) {
  await expand(row);
  const action = row.getByRole("button", { name, exact: true });
  if (!await action.isVisible()) {
    for (const summary of ["Other refund actions", "Execution, recovery and incident history"]) {
      const disclosure = row.locator("details").filter({ has: row.page().locator("summary").getByText(summary, { exact: true }) });
      if (await disclosure.count()) await expand(disclosure);
      if (await action.isVisible()) break;
    }
  }
  await action.click();
  return row.page().getByRole("dialog", { name: title, exact: true });
}

async function evidence(dialog: Locator) {
  await dialog.getByLabel("Protected evidence reference").fill("synthetic-browser-proof");
  const reason = dialog.getByLabel("Reason", { exact: true });
  if (await reason.count()) await reason.fill("Reviewed synthetic evidence");
}

async function save(dialog: Locator, name: string) {
  const response = dialog.page().waitForResponse(res => res.url().endsWith("/sales/refund-execution") && res.request().method() === "POST");
  await dialog.getByRole("button", { name, exact: true }).click();
  const result = await response;
  expect(result.status(), JSON.stringify(await result.json())).toBe(200);
  await expect(dialog).toBeHidden();
}

async function prepare(row: Locator) {
  if (await row.getByRole("button", { name: "Approve one-attempt Returns exception" }).count()) {
    const exception = await open(row, "Approve one-attempt Returns exception");
    await evidence(exception);
    await save(exception, "Approve one-attempt Returns exception");
  }
}

async function movement(dialog: Locator) {
  await evidence(dialog);
  const localTime = await dialog.page().evaluate(() => {
    const now = new Date();
    return new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, -1);
  });
  await dialog.getByLabel("Actual movement date and time").fill(localTime);
  await dialog.getByRole("checkbox").check();
}

async function capture(page: Page, info: TestInfo, name: string) {
  const path = info.outputPath(`${name}.png`);
  await page.screenshot({ path, animations: "disabled" });
  await info.attach(name, { path, contentType: "image/png" });
}

test("ADMIN records cash, physical receipts, bank refunds, recoveries and incident reconciliation", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "The execution fixture is mutated once.");
  test.setTimeout(90_000);
  const panel = await visit(page, "ADMIN");
  const cash = await refund(panel, "12.34");
  await prepare(cash);
  const claim = await open(cash, "Initiate refund");
  await capture(page, info, "cash-initiation-light");
  let calls = 0;
  const countRequest = () => calls++;
  await page.route("**/sales/refund-execution", async route => {
    countRequest();
    await route.continue();
  });
  const claimResponse = page.waitForResponse(response => response.url().endsWith("/sales/refund-execution"));
  await claim.evaluate(form => {
    const submit = form.querySelector("form")!;
    submit.requestSubmit();
    submit.requestSubmit();
  });
  expect((await claimResponse).status()).toBe(200);
  await expect(claim).toBeHidden();
  await page.unroute("**/sales/refund-execution");
  expect(calls).toBe(1);
  const cashConfirmation = await open(cash, "Confirm refund");
  await movement(cashConfirmation);
  await capture(page, info, "cash-confirmation-light");
  await save(cashConfirmation, "Confirm refund");
  await expand(cash.locator("details").filter({ has: page.locator("summary").getByText("Execution, recovery and incident history", { exact: true }) }));
  await expect(cash.getByText(/Generated receipt RF-/)).toBeVisible();

  for (const [amount, cleared] of [["4.11", true], ["8.23", false]] as const) {
    const recovery = await open(cash, "Initiate recovery");
    await evidence(recovery);
    await recovery.getByLabel("Recovery amount").fill(amount);
    await save(recovery, "Initiate recovery");
    const confirm = await open(cash, "Confirm recovery");
    await movement(confirm);
    await save(confirm, "Confirm recovery");
    if (cleared) {
      const clearance = await open(cash, "Clear recovered capacity");
      await evidence(clearance);
      await capture(page, info, "recovered-capacity-clearance-light");
      await save(clearance, "Clear recovered capacity");
      await expect(cash.getByText(/Recovered.*4.11.*Cleared/)).toBeVisible();
    }
  }

  const physical = await refund(panel, "15.62");
  await prepare(physical);
  await save(await open(physical, "Initiate refund"), "Initiate refund");
  const receipt = await open(physical, "Confirm refund");
  await movement(receipt);
  await receipt.getByLabel("Receipt register").selectOption({ label: "browser-receipts" });
  await receipt.getByLabel("Receipt or transfer reference").fill("BROWSER-RECEIPT-1");
  await save(receipt, "Confirm refund");

  const bank = await refund(panel, "17.25");
  await prepare(bank);
  const verify = await open(bank, "Verify bank destination");
  await evidence(verify);
  await verify.getByLabel("Company bank account").selectOption({ label: "browser-bank · ****0016" });
  await verify.getByLabel("Masked destination").fill("XXXX 1234");
  await verify.getByLabel("Verification method").fill("Synthetic beneficiary check");
  await capture(page, info, "bank-destination-review-light");
  await verify.getByLabel("Protected destination token").fill("dest_browser_synthetic_token");
  await save(verify, "Verify bank destination");
  await save(await open(bank, "Initiate refund"), "Initiate refund");
  const incident = await open(bank, "Record incident");
  await evidence(incident);
  await incident.getByLabel("Observed facts").fill("Synthetic transfer needs reconciliation");
  await save(incident, "Record incident");
  const review = await open(bank, "Take incident review");
  await evidence(review);
  await save(review, "Take incident review");
  const confirm = await open(bank, "Reconcile confirmed movement", "Confirm refund");
  await movement(confirm);
  await confirm.getByLabel("Receipt or transfer reference").fill("BROWSER-BANK-1");
  await save(confirm, "Confirm refund");
  await expect(bank.getByText(/disputed movement · resolved/i)).toBeVisible();
  const breakdown = panel.locator("details").filter({ has: page.locator("summary").getByText("Refund accounting details", { exact: true }) });
  await expand(breakdown);
  for (const [label, amount] of [
    ["Confirmed payments to recipients", "45.21"], ["Confirmed money recovered", "12.34"],
    ["Net amount actually refunded", "32.87"], ["Recovered money held for clearance", "8.23"],
    ["Unreserved amount before recovery holds", "526.98"], ["Available to plan", "518.75"],
  ]) {
    await expect(panel.getByText(label, { exact: true }).locator("..")).toContainText(amount);
  }
  await expect(panel.getByText("dest_browser_synthetic_token", { exact: false })).toHaveCount(0);
  await expect(panel.getByText("synthetic-browser-proof", { exact: false })).toHaveCount(0);
  await capture(page, info, "reconciled-bank-and-recovery-light");
});

test("ADMIN records uncertainty, retries verified failure, and regains amendment eligibility", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "The closure fixture is mutated once.");
  const panel = await visit(page, "ADMIN", "executionClosure");
  const cash = await refund(panel, "9.81");
  await prepare(cash);
  await save(await open(cash, "Initiate refund"), "Initiate refund");
  const stale = await open(cash, "Confirm refund");
  await movement(stale);
  const other = await page.context().newPage();
  await other.goto(page.url());
  await other.getByRole("navigation", { name: "Cancellation stages" }).getByRole("button", { name: /Customer Refund/ }).click();
  const current = await refund(other.getByRole("region", { name: "Customer Refund", exact: true }), "9.81");
  const uncertain = await open(current, "Record uncertain outcome");
  await evidence(uncertain);
  await save(uncertain, "Record uncertain outcome");
  await other.close();
  const response = page.waitForResponse(res => res.url().endsWith("/sales/refund-execution"));
  await stale.getByRole("button", { name: "Confirm refund", exact: true }).click();
  expect((await response).status()).toBe(409);
  await expect(stale.getByRole("alert")).toContainText("The reviewed record changed");
  await stale.getByRole("button", { name: "Close", exact: true }).click();
  await stale.getByRole("button", { name: "Discard and close" }).click();
  await expect(cash.getByText(/Movement is uncertain/)).toBeVisible();
  await capture(page, info, "uncertain-refund-visible");
  const verified = await open(cash, "Verify no money moved");
  await evidence(verified);
  await save(verified, "Verify no money moved");
  await prepare(cash);
  await save(await open(cash, "Retry refund"), "Retry refund");
  for (const operation of ["Verify no money moved", "Close failed refund"]) {
    const dialog = await open(cash, operation);
    await evidence(dialog);
    await save(dialog, operation);
  }
  await page.getByRole("navigation", { name: "Cancellation stages" }).getByRole("button", { name: /Financial Settlement/ }).click();
  await expect(page.getByRole("button", { name: /request settlement change/i })).toBeVisible();
});

test("ADMIN review adapts to mobile widths and dark mode, with keyboard dismissal", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "Viewport regression runs once.");
  await page.addInitScript(() => { localStorage.setItem("theme", "dark"); });
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 430 });
    const panel = width === 320 ? await visit(page, "ADMIN", "executionClosure") :
      page.getByRole("region", { name: "Customer Refund", exact: true });
    const row = await refund(panel, "9.81");
    const dialog = await open(row, "Record incident");
    await expect(dialog).toBeVisible();
    expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    expect(await dialog.evaluate(el => el.getBoundingClientRect().bottom <= window.innerHeight)).toBe(true);
    await expect(page.locator("html")).toHaveClass(/dark/);
    if (width === 320 || width === 390 || width === 1440) await capture(page, info, `incident-dark-${width}`);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(row.getByRole("button", { name: "Record incident", exact: true })).toBeFocused();
  }
});

test("STAFF retains refund visibility without execution controls", async ({ page }) => {
  const panel = await visit(page, "STAFF");
  const row = await refund(panel, "12.34");
  await expect(row.getByRole("region", { name: "Refund execution" })).toHaveCount(0);
  await row.getByText("Refund record details").click();
  await expect(row.getByText("Synthetic execution verification")).toBeVisible();
});
