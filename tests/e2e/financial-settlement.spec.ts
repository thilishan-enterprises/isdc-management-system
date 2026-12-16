import { expect, test, type Page, type TestInfo } from "@playwright/test";

function syntheticSale(name: string) {
  const fixtures = JSON.parse(process.env.RETURNS_E2E_FINANCIAL ?? "{}") as Record<string, string>;
  if (!fixtures[name]) throw new Error("Financial browser fixture is missing.");
  return fixtures[name];
}

async function signIn(page: Page, role: "ADMIN" | "STAFF") {
  await page.goto("/login");
  if (role === "STAFF") await page.getByText("Staff", { exact: true }).click();
  await page.getByLabel("Username", { exact: true }).fill(process.env[`RETURNS_E2E_${role}`]!);
  await page.getByLabel("Password", { exact: true }).fill(process.env.RETURNS_E2E_PASSWORD!);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).not.toHaveURL(/\/login/);
}

async function open(page: Page, name: string) {
  await page.goto(`/sales/${syntheticSale(name)}/cancel`);
  await chooseStage(page, "Financial Settlement");
  const workspace = page.getByRole("region", { name: "Financial Settlement", exact: true });
  await expect(workspace.getByRole("button", { name: "Refresh financial data" })).toBeVisible();
  return workspace;
}

async function screenshot(workspace: Awaited<ReturnType<typeof open>>, info: TestInfo, name: string) {
  const path = info.outputPath(`${name}.png`);
  // Expand the application scroll container for this capture so a tall panel isn't clipped by the sticky header.
  const style = await workspace.page().addStyleTag({ content: `
    [data-slot="sidebar-wrapper"], [data-slot="sidebar-inset"] { height: auto !important; overflow: visible !important; }
    [data-slot="sidebar-inset"] > header { position: static !important; }
  ` });
  try {
    await workspace.screenshot({ path, animations: "disabled" });
  } finally {
    await style.evaluate(element => element.parentNode?.removeChild(element));
  }
  await info.attach(name, { path, contentType: "image/png" });
}

async function viewportScreenshot(workspace: Awaited<ReturnType<typeof open>>, info: TestInfo) {
  await workspace.evaluate(element => {
    const inset = element.closest('[data-slot="sidebar-inset"]');
    if (!inset) throw new Error("Missing application scroll container.");
    const headerHeight = inset.querySelector("header")?.getBoundingClientRect().height ?? 0;
    inset.scrollTop += element.getBoundingClientRect().top - inset.getBoundingClientRect().top - headerHeight - 12;
  });
  const name = `normal-${info.project.name}-viewport`;
  const path = info.outputPath(`${name}.png`);
  await workspace.page().screenshot({ path, animations: "disabled" });
  await info.attach(name, { path, contentType: "image/png" });
}

async function expectNoHorizontalOverflow(page: Page) {
  await expect.poll(() => page.evaluate(() => {
    const inset = document.querySelector('[data-slot="sidebar-inset"]');
    return document.documentElement.scrollWidth <= window.innerWidth && Boolean(inset && inset.scrollWidth <= inset.clientWidth);
  })).toBe(true);
}


async function chooseStage(page: Page, name: string) {
  await page.getByRole("navigation", { name: "Cancellation stages" }).getByRole("button", { name: new RegExp(name) }).click();
}

test("approved settlement and refund history are readable in their separate stages", async ({ page }, info) => {
  const staff = info.project.name === "mobile";
  await signIn(page, staff ? "STAFF" : "ADMIN");
  const settlement = await open(page, "approved");
  const approval = settlement.getByRole("region", { name: "Current financial approval" });
  await expect(approval).toBeVisible();
  await expect(settlement.getByText(/LKR\s*559\.85/).first()).toBeVisible();
  const details = approval.locator("summary").filter({ hasText: "Approval Details" });
  await details.focus();
  await page.keyboard.press("Enter");
  await expect(approval.getByText("Captured advance", { exact: true })).toBeVisible();
  await page.keyboard.press("Space");
  await expect(approval.getByText("Captured advance", { exact: true })).toBeHidden();
  await screenshot(settlement, info, "approved-settlement");
  const refresh = settlement.getByRole("button", { name: "Refresh financial data" });
  const response = page.waitForResponse(res => res.request().method() === "POST" && res.url().includes("/cancel"));
  await refresh.click();
  expect((await response).status()).toBe(200);
  await expect(refresh).toBeEnabled();

  await chooseStage(page, "Customer Refund");
  const refund = page.getByRole("region", { name: "Customer Refund", exact: true });
  await expect(settlement).toHaveCount(0);
  await expect(refund.getByText("Available to plan", { exact: true }).locator("..")).toContainText(/LKR\s*520\.00/);
  const plans = refund.getByRole("region", { name: "Refund plans" });
  await expect(plans.locator("summary").filter({ hasText: "Planned" })).toHaveCount(2);
  const replaced = plans.locator("summary").filter({ hasText: "Superseded" });
  await replaced.click();
  await replaced.locator("..").getByText("Refund record details").click();
  await expect(plans.getByText("Replaced by refund", { exact: true })).toBeVisible();
  await refund.getByText("Alternative recipients", { exact: true }).click();
  await expect(refund.locator("details").filter({ has: page.getByText("Alternative recipients", { exact: true }) }).getByText("Synthetic Recipient", { exact: true })).toBeVisible();
  if (staff) {
    await expect(refund.getByRole("button", { name: "Create Refund Plan" })).toBeVisible();
    await expect(refund.getByRole("button", { name: "Authorize Alternative Recipient" })).toHaveCount(0);
  }
  await expectNoHorizontalOverflow(page);
  await viewportScreenshot(refund,info);
});

test("stale evidence and an open amendment still block new refund planning", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "One read per lifecycle fixture.");
  await signIn(page,"ADMIN");
  let settlement = await open(page,"uninitialized");
  await expect(settlement.getByRole("button",{name:"Prepare refund calculation"})).toBeVisible();
  settlement = await open(page,"amendment");
  await expect(settlement.getByRole("table",{name:"Current and proposed financial terms"})).toBeVisible();
  await settlement.getByText("Settlement history",{exact:true}).click();
  const history = settlement.getByRole("region",{name:"Revision history"});
  await history.locator("summary").filter({hasText:"Discarded"}).click();
  await expect(history.getByText("Synthetic abandoned proposal")).toBeVisible();
  await chooseStage(page,"Customer Refund");
  const refund = page.getByRole("region",{name:"Customer Refund",exact:true});
  await expect(refund.getByText("Amendment in progress",{exact:true})).toBeVisible();
  await expect(refund.getByRole("button",{name:"Create Refund Plan"})).toHaveCount(0);
  settlement = await open(page,"stale");
  await expect(settlement.getByLabel("Financial warnings").getByText(/Financial evidence changed since approval/)).toBeVisible();
  const path = page.url();
  await page.route(path, async route => {
    if (route.request().method()==="POST") await route.abort("failed");
    else await route.continue();
  },{times:1});
  await settlement.getByRole("button",{name:"Refresh financial data"}).click();
  await expect(settlement.getByRole("alert")).toHaveText("Unable to load the settlement. Please try again.");
  await settlement.getByRole("button",{name:"Retry financial read"}).click();
  await expect(settlement.getByRole("region",{name:"Current financial approval"})).toBeVisible();
  await chooseStage(page,"Customer Refund");
  await expect(refund.getByText("Financial evidence requires review",{exact:true})).toBeVisible();
  await expect(refund.getByText("Available to plan",{exact:true}).locator("..")).toContainText("Unavailable");
});
