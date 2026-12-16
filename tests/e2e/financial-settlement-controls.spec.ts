import { expect, test, type Page, type TestInfo } from "@playwright/test";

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
  if (!fixtures[name]) throw new Error("Missing disposable browser fixture.");
  await page.goto(`/sales/${fixtures[name]}/cancel`);
  await page.getByRole("navigation", { name: "Cancellation stages" }).getByRole("button", { name: /Financial Settlement/ }).click();
  const panel = page.getByRole("region", { name: "Financial Settlement", exact: true });
  await expect(panel.getByRole("button", { name: "Refresh financial data" })).toBeVisible();
  return panel;
}

async function capture(page: Page, info: TestInfo, name: string) {
  const path = info.outputPath(`${name}.png`);
  await page.screenshot({ path, animations: "disabled" });
  await info.attach(name, { path, contentType: "image/png" });
}

async function dialog(page: Page, button: string) {
  await page.getByRole("region", { name: "Financial Settlement", exact: true }).getByRole("button", { name: button, exact: true }).click();
  const popup = page.getByRole("dialog", { name: button, exact: true });
  await expect(popup).toBeVisible();
  return popup;
}

test("ADMIN initializes, proposes, approves, amends and discards through real settlement controls", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Write workflow runs once per disposable fixture.");
  test.setTimeout(120_000);
  await login(page, "ADMIN");
  let panel = await visit(page, "d2Initial");
  let popup = await dialog(page, "Prepare refund calculation");
  await capture(page, info, "01-initialize-confirmation");

  // Commit the real request, then drop its browser response. The retry must replay the same command.
  const routeUrl = page.url();
  let firstIntent: string | null = null;
  await page.route(routeUrl, async route => {
    if (route.request().method() !== "POST") return route.continue();
    firstIntent = route.request().postData();
    const response = await route.fetch({ maxRedirects: 0 });
    expect(response.ok()).toBe(true);
    await route.abort("failed");
  }, { times: 1 });
  await popup.getByRole("button", { name: "Initialize draft" }).dblclick();
  await expect(popup.getByRole("alert")).toContainText("outcome is uncertain");
  const retry = page.waitForRequest(request => request.method() === "POST" && request.url() === routeUrl);
  await popup.getByRole("button", { name: "Retry same submission" }).click();
  expect(firstIntent).toBeTruthy();
  expect((await retry).postData()).toBe(firstIntent);
  await expect(panel.getByRole("region", { name: "Initial financial draft" })).toBeVisible();

  popup = await dialog(page, "Set amount to keep");
  const amount = popup.getByLabel("Amount business will keep (LKR)");
  await amount.fill("1.001");
  await popup.getByRole("button", { name: "Save proposal" }).click();
  await expect(amount).toHaveAttribute("aria-invalid", "true");
  await expect(amount).toBeFocused();
  await amount.fill("1");
  await popup.getByRole("button", { name: "Save proposal" }).click();
  await expect(popup.getByLabel("Retention reason")).toHaveAttribute("aria-invalid", "true");
  await expect(popup.getByLabel("Supporting reference")).toHaveAttribute("aria-invalid", "true");
  await capture(page, info, "positive-retention-requirements");
  await amount.fill("0");
  await expect.poll(() => page.evaluate(() => {
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  })).toBe(true);
  await expect(amount).toHaveValue("0");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Discard unsaved changes?" })).toBeVisible();
  await page.getByRole("button", { name: "Keep editing" }).click();
  await expect(amount).toHaveValue("0");
  await capture(page, info, "02-initial-proposal");
  await popup.getByRole("button", { name: "Save proposal" }).click();
  await expect(popup).toBeHidden();
  await expect.poll(() => page.evaluate(() => window.dispatchEvent(new Event("beforeunload", { cancelable: true })))).toBe(true);
  await expect(panel.getByRole("region", { name: "Current financial approval" })).toHaveCount(0);
  popup = await dialog(page, "Approve Settlement");
  await expect(popup.getByText("Persisted proposed retention", { exact: true })).toBeVisible();
  await expect(popup.getByText("Not required", { exact: true })).toHaveCount(2);
  await capture(page, info, "03-initial-approval");
  // Drop only the authorized read after successful approval, then recover it via the panel.
  let posts = 0;
  const failRead = async (route: import("@playwright/test").Route) => {
    if (route.request().method() === "POST" && ++posts === 2) await route.abort("failed");
    else await route.continue();
  };
  await page.route(routeUrl, failRead);
  await popup.getByRole("button", { name: "Approve settlement" }).click();
  await expect(panel.getByRole("alert")).toContainText("operation was saved");
  await page.unroute(routeUrl, failRead);
  await panel.getByRole("button", { name: "Retry financial read" }).click();
  await expect(panel.getByRole("region", { name: "Current financial approval" })).toBeVisible();
  await expect(panel.getByRole("button", { name: "Request settlement change" })).toBeEnabled();
  await capture(page, info, "04-approved-open-amendment");

  panel = await visit(page, "d2Amendment");
  const open = async () => {
    const editor = await dialog(page, "Request settlement change");
    await editor.getByLabel("Amendment reason").fill("Synthetic D.2 amendment");
    return editor;
  };
  popup = await open();
  await capture(page, info, "05-open-amendment");
  await popup.getByRole("button", { name: "Create amendment draft" }).click();
  await expect(panel.getByRole("region", { name: "Open amendment" })).toBeVisible();
  await expect(panel.getByRole("region",{name:"Open amendment"})).toBeVisible();
  popup = await dialog(page, "Propose Terms");
  await popup.getByLabel("Amount business will keep (LKR)").fill("65.30");
  await popup.getByRole("button", { name: "Save amendment proposal" }).click();
  await expect(popup.getByLabel("Retention reason")).toHaveAttribute("aria-invalid", "true");
  await popup.getByLabel("Retention reason").fill("Reviewed synthetic retention");
  await popup.getByLabel("Supporting reference").fill("D2-AGREEMENT");
  await capture(page, info, "06-amendment-proposal");
  await popup.getByRole("button", { name: "Save amendment proposal" }).click();
  await expect(panel.getByRole("table", { name: "Current and proposed financial terms" })).toBeVisible();
  popup = await dialog(page, "Approve Amendment");
  await expect(popup.getByText(/unused refund plans.*superseded/)).toBeVisible();
  await capture(page, info, "07-amendment-approval");
  await popup.getByRole("button", { name: "Approve amendment" }).click();
  await expect(panel.getByRole("region", { name: "Current financial approval" }).getByText(/LKR\s*65\.30/)).toBeVisible();
  await page.getByRole("navigation", { name: "Cancellation stages" }).getByRole("button", { name: "Customer Refund", exact: true }).click();
  await expect(page.getByRole("region",{name:"Customer Refund",exact:true}).getByText(/Reserved LKR\s*0\.00/)).toBeVisible();
  await expect(page.getByRole("region", { name: "Refund plans" }).locator("summary").filter({ hasText: "Superseded" })).toHaveCount(1);
  await page.getByRole("navigation", { name: "Cancellation stages" }).getByRole("button", { name: "Financial Settlement", exact: true }).click();
  await capture(page, info, "09-updated-approval");

  for (const proposed of [false, true]) {
    popup = await open();
    await popup.getByRole("button", { name: "Create amendment draft" }).click();
    if (proposed) {
      popup = await dialog(page, "Propose Terms");
      await popup.getByLabel("Amount business will keep (LKR)").fill("0");
      await popup.getByRole("button", { name: "Save amendment proposal" }).click();
      await expect(popup).toBeHidden();
    }
    popup = await dialog(page, "Discard Amendment");
    await popup.getByLabel("Discard reason").fill(proposed ? "Discard proposed synthetic terms" : "Discard unproposed synthetic draft");
    if (!proposed) await capture(page, info, "08-discard-amendment");
    await popup.getByRole("button", { name: "Discard draft" }).click();
    await expect(panel.getByRole("region", { name: "Open amendment" })).toHaveCount(0);
    await expect(panel.getByRole("region", { name: "Current financial approval" }).getByText(/LKR\s*65\.30/)).toBeVisible();
  }
  panel = await visit(page, "d2Stale");
  await expect(panel.getByText(/open amendment snapshot/)).toBeVisible();
  await page.getByRole("button", { name: "Switch to dark mode" }).click();
  popup = await dialog(page, "Discard Amendment");
  await popup.getByLabel("Discard reason").fill("Discard stale synthetic draft");
  await capture(page, info, "12-dark-discard-confirmation");
  await popup.getByRole("button", { name: "Discard draft" }).click();
  await expect(panel.getByRole("region", { name: "Open amendment" })).toHaveCount(0);
});

test("mobile STAFF reads approval and amendment while ADMIN can review a compact form", async ({ page, context }, info) => {
  test.skip(info.project.name !== "mobile", "This case exercises the mobile workspace.");
  await login(page, "STAFF");
  const panel = await visit(page, "amendment");
  await expect(panel.getByRole("region", { name: "Current financial approval" })).toBeVisible();
  await expect(panel.getByRole("table", { name: "Current and proposed financial terms" })).toBeVisible();
  await expect(panel.getByRole("button", { name: /^(Prepare refund calculation|Set amount to keep|Approve Settlement|Request settlement change|Propose Terms|Approve Amendment|Discard Amendment)$/ })).toHaveCount(0);
  await expect(panel.getByLabel(/administrator password/i)).toHaveCount(0);
  await panel.scrollIntoViewIfNeeded();
  await capture(page, info, "10-staff-read-only");
  await context.clearCookies();
  await login(page, "ADMIN");
  await visit(page, "amendment");
  const popup = await dialog(page, "Propose Terms");
  await expect(popup.getByLabel("Amount business will keep (LKR)")).toHaveAttribute("inputmode", "decimal");
  expect(await popup.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  await capture(page, info, "11-mobile-proposal");
  await page.keyboard.press("Escape");
  await expect(popup).toBeHidden();
  await expect(page.getByRole("button", { name: "Propose Terms", exact: true })).toBeFocused();
  const revoked = await dialog(page, "Propose Terms");
  await revoked.getByLabel("Amount business will keep (LKR)").fill("0");
  await context.clearCookies();
  await revoked.getByRole("button", { name: "Save amendment proposal" }).click();
  await expect(revoked.getByRole("alert")).toContainText("Active administrator access is required");
  await expect(revoked.getByRole("button", { name: "Save amendment proposal" })).toBeDisabled();
});

test("an approval review cannot silently approve a newer positive proposal", async ({ page, context }, info) => {
  test.skip(info.project.name !== "desktop", "Concurrent review uses one disposable write fixture.");
  await login(page, "ADMIN");
  const panel = await visit(page, "d2Conflict");
  const refresh = panel.getByRole("button", { name: "Refresh financial data" });
  let releaseRead!: () => void;
  const readGate = new Promise<void>(resolve => { releaseRead = resolve; });
  const url = page.url();
  await page.route(url, async route => {
    await readGate;
    await route.continue();
  }, { times: 1 });
  try {
    await refresh.click();
    await expect(panel.getByRole("button", { name: "Refreshing financial data" })).toBeDisabled();
    await expect(panel.getByRole("button", { name: "Approve Settlement" })).toBeDisabled();
  } finally {
    releaseRead();
  }
  await expect(refresh).toBeEnabled();
  const oldApproval = await dialog(page, "Approve Settlement");
  await expect(oldApproval.getByText(/LKR\s*40\.15/)).toBeVisible();
  const competingPage = await context.newPage();
  try {
    const competingPanel = await visit(competingPage, "d2Conflict");
    const editor = await dialog(competingPage, "Set amount to keep");
    await editor.getByLabel("Amount business will keep (LKR)").fill("55.75");
    await expect(competingPage.getByRole("button", { name: "Approve Settlement", includeHidden: true })).toBeDisabled();
    await editor.getByRole("button", { name: "Save proposal" }).click();
    await expect(editor).toBeHidden();
    await expect(competingPanel.getByRole("region", { name: "Initial financial draft" }).getByText(/LKR\s*55\.75/)).toBeVisible();
    await oldApproval.getByRole("button", { name: "Approve settlement" }).click();
    await expect(oldApproval.getByRole("alert")).toContainText("check the refreshed financial state");
    await expect(oldApproval.getByRole("button", { name: "Approve settlement" })).toBeDisabled();
    await oldApproval.getByRole("button", { name: "Cancel" }).click();
    await expect(panel.getByRole("region", { name: "Initial financial draft" }).getByText(/LKR\s*55\.75/)).toBeVisible();
    const reviewed = await dialog(page, "Approve Settlement");
    await expect(reviewed.getByText(/LKR\s*55\.75/)).toBeVisible();
    await reviewed.getByRole("button", { name: "Approve settlement" }).click();
    await expect(panel.getByRole("region", { name: "Current financial approval" }).getByText(/LKR\s*55\.75/)).toBeVisible();
  } finally {
    await competingPage.close();
  }
});

test("amendment and predecessor conflicts require a fresh review", async ({ page, context }, info) => {
  test.skip(info.project.name !== "desktop", "Concurrent review uses one disposable write fixture.");
  await login(page, "ADMIN");
  const panel = await visit(page, "d2Race");
  const staleOpen = await dialog(page, "Request settlement change");
  await staleOpen.getByLabel("Amendment reason").fill("Reason entered before current approval changed");
  const editorPage = await context.newPage();
  const approvingPage = await context.newPage();
  try {
    await visit(editorPage, "d2Race");
    const open = await dialog(editorPage, "Request settlement change");
    await open.getByLabel("Amendment reason").fill("Synthetic concurrent amendment");
    await open.getByRole("button", { name: "Create amendment draft" }).click();
    let editor = await dialog(editorPage, "Propose Terms");
    await editor.getByLabel("Amount business will keep (LKR)").fill("0");
    await editor.getByRole("button", { name: "Save amendment proposal" }).click();
    await expect(editor).toBeHidden();
    await visit(approvingPage, "d2Race");
    const staleApproval = await dialog(approvingPage, "Approve Amendment");
    editor = await dialog(editorPage, "Propose Terms");
    await editor.getByLabel("Amount business will keep (LKR)").fill("12.35");
    await editor.getByLabel("Retention reason").fill("Synthetic revised terms");
    await editor.getByLabel("Supporting reference").fill("RACE-AGREEMENT");
    await editor.getByRole("button", { name: "Save amendment proposal" }).click();
    await expect(editor).toBeHidden();
    await staleApproval.getByRole("button", { name: "Approve amendment" }).click();
    await expect(staleApproval.getByRole("alert")).toContainText("check the refreshed financial state");
    await expect(staleApproval.getByRole("button", { name: "Approve amendment" })).toBeDisabled();
    await staleApproval.getByRole("button", { name: "Cancel" }).click();
    const latest = await dialog(approvingPage, "Approve Amendment");
    await expect(latest.getByText(/LKR\s*12\.35/)).toBeVisible();
    await latest.getByRole("button", { name: "Approve amendment" }).click();
    await expect(latest).toBeHidden();
    await staleOpen.getByRole("button", { name: "Create amendment draft" }).click();
    await expect(staleOpen.getByRole("alert")).toContainText("current approval changed");
    await expect(staleOpen.getByLabel("Amendment reason")).toHaveValue("Reason entered before current approval changed");
    await expect(staleOpen.getByRole("button", { name: "Create amendment draft" })).toBeDisabled();
    await staleOpen.getByRole("button", { name: "Cancel" }).click();
    await page.getByRole("button", { name: "Discard changes" }).click();
    await expect(panel.getByRole("region", { name: "Current financial approval" }).getByText(/LKR\s*12\.35/)).toBeVisible();
  } finally {
    await editorPage.close();
    await approvingPage.close();
  }
});
