import { expect, test, type Page, type TestInfo } from "@playwright/test";

const fixture = process.env.RESTRICTIONS_E2E ? JSON.parse(process.env.RESTRICTIONS_E2E) : null;

async function login(page: Page, role: "ADMIN" | "STAFF") {
  await page.goto("/login");
  if (role === "STAFF") await page.getByText("Staff", { exact: true }).click();
  await page.getByLabel("Username", { exact: true }).fill(process.env[`RETURNS_E2E_${role}`]!);
  await page.getByLabel("Password", { exact: true }).fill(process.env.RETURNS_E2E_PASSWORD!);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).not.toHaveURL(/\/login/);
}

async function shot(page: Page, info: TestInfo, name: string) {
  await page.screenshot({ path: info.outputPath(`${name}.png`), animations: "disabled" });
}

async function openAction(page: Page, name: string) {
  await page.getByRole("button", { name: "Collection actions" }).click();
  await page.getByRole("menuitem", { name, exact: true }).click();
  return page.getByRole("alertdialog", { name, exact: true });
}

async function fillReason(page: Page, dialog: ReturnType<Page["getByRole"]>) {
  await dialog.getByLabel("Reason", { exact: false }).click();
  await page.getByRole("option", { name: "Management decision", exact: true }).click();
  await dialog.getByLabel("Supporting explanation").fill("Synthetic reviewed collection decision.");
}

async function bill(page: Page, value: string, restricted = false) {
  if (restricted) await page.getByRole("checkbox", { name: "Search suspended and written-off bills" }).check();
  await page.getByRole("combobox", { name: "Find a bill" }).fill(value);
  return page.getByRole("option", { name: new RegExp(`Bill ${value}`) });
}

test("a suspension invalidates a pending batch without dropping its other entries", async ({ page }, info) => {
  test.skip(!fixture || info.project.name !== "desktop", "Uses two synthetic batch bills once.");
  await login(page, "ADMIN");
  await page.goto("/collections/batch");
  await page.getByLabel("Collected by").filter({ visible: true }).click();
  await page.getByRole("option", { name: "Test Collector" }).click();
  for (const number of ["8803", "8804"]) {
    await (await bill(page, number)).click();
    await page.getByLabel("Actual amount (LKR)").fill("10");
    await page.getByRole("button", { name: "Add to Batch" }).click();
  }
  await page.getByRole("button", { name: "Review Batch" }).click();
  const competing = await page.context().newPage();
  try {
    await competing.goto("/collections?mode=record&record=collection-sale-3");
    const suspend = await openAction(competing, "Suspend Collections");
    await fillReason(competing, suspend);
    await suspend.getByRole("button", { name: "Suspend Collections" }).click();
    await expect(competing.getByText("Outstanding debt LKR 70,000.00")).toBeVisible();
  } finally {
    await competing.close();
  }
  await page.getByRole("button", { name: "Confirm & Save Batch" }).click();
  await expect(page.getByRole("alert").filter({ hasText: /8803.*suspended/i })).toBeVisible();
  await expect(page.getByLabel("Batch summary").getByText("2 payments", { exact: true })).toBeVisible();
  await shot(page, info, "13-stale-batch");
  await page.getByRole("button", { name: "Return to editing" }).click();
  await page.getByRole("row").filter({ hasText: "8803" }).getByRole("button", { name: "Remove", exact: true }).click();
  await expect(page.getByRole("row").filter({ hasText: "8804" })).toBeVisible();
});

test("a write-off review can refresh after a separate collection changes the balance", async ({ page }, info) => {
  test.skip(!fixture || info.project.name !== "desktop", "Uses one synthetic review bill once.");
  await login(page, "ADMIN");
  const url = "/collections?mode=record&record=collection-sale-5";
  await page.goto(url);
  const write = await openAction(page, "Write Off Sale");
  await fillReason(page, write);
  const competing = await page.context().newPage();
  try {
    await competing.goto(url);
    await competing.getByLabel("Collected by").filter({ visible: true }).click();
    await competing.getByRole("option", { name: "Test Collector" }).click();
    await competing.getByLabel("Actual amount (LKR)").fill("100");
    await competing.getByRole("button", { name: "Review Collection" }).click();
    await competing.getByRole("button", { name: "Confirm & Save Collection" }).click();
    await expect(competing.locator("[data-sonner-toast]").filter({ hasText: "Collection recorded" })).toBeVisible();
  } finally {
    await competing.close();
  }
  await write.getByRole("button", { name: "Confirm Write Off" }).click();
  await expect(write.getByRole("alert")).toContainText("The sale changed");
  await write.getByRole("button", { name: "Refresh balance" }).click();
  await expect(write.getByText("Write off LKR 69,900.00", { exact: true })).toBeVisible();
  await expect(write.getByLabel("Supporting explanation")).toHaveValue("Synthetic reviewed collection decision.");
  await shot(page, info, "16-refreshed-write-off-review");
});

test("ADMIN suspends from Sales and posts a separate final payment before write-off", async ({ page }, info) => {
  test.skip(!fixture || info.project.name !== "desktop", "Uses the synthetic ADMIN sale once.");
  test.setTimeout(95_000);
  const failures: string[] = [];
  page.on("pageerror", error => failures.push(error.name));
  page.on("console", message => { if (/hydration|unique.*key.*prop|client.query.*already executing/i.test(message.text())) failures.push(message.type()); });
  await login(page, "ADMIN");
  await page.goto("/sales?q=8801");
  await page.getByRole("row").filter({ has: page.getByText("8801", { exact: true }) }).click();
  await expect(page.getByRole("dialog").getByRole("button", { name: "Collection actions" })).toBeVisible();
  await shot(page, info, "01-sale-actions");
  const suspend = await openAction(page, "Suspend Collections");
  await expect(suspend.getByRole("button", { name: "Suspend Collections" })).toBeDisabled();
  await fillReason(page, suspend);
  await shot(page, info, "02-suspend");
  await suspend.getByRole("button", { name: "Suspend Collections" }).click();
  await expect(page.locator("[data-sonner-toast]").filter({ hasText: "Collections suspended" })).toBeVisible();
  await expect(page.getByText("Outstanding debt LKR 70,000.00")).toBeVisible();
  await shot(page, info, "03-suspended");
  await page.goto("/collections?mode=record");
  const suspended = await bill(page, "8801", true);
  await expect(suspended).toContainText("Collections Suspended");
  await shot(page, info, "04-restricted-picker");
  await suspended.click();
  await expect(page.getByLabel("Actual amount (LKR)")).toHaveCount(0);
  const resume = await openAction(page, "Resume Collections");
  await fillReason(page, resume);
  await shot(page, info, "05-resume");
  await resume.getByRole("button", { name: "Resume Collections" }).click();
  await expect(page.locator("[data-sonner-toast]").filter({ hasText: "Collections resumed" })).toBeVisible();
  await expect(page.getByLabel("Actual amount (LKR)")).toBeVisible();
  await shot(page, info, "06-resumed");
  await page.getByLabel("Collected by").filter({ visible: true }).click();
  await page.getByRole("option", { name: "Test Collector" }).click();
  await page.getByLabel("Actual amount (LKR)").fill("20000");
  await page.getByRole("button", { name: "Collection actions" }).click();
  await page.getByRole("menuitem", { name: "Write Off Sale", exact: true }).click();
  await page.getByRole("alertdialog", { name: "Unsaved changes" }).getByRole("button", { name: "Stay on Page" }).click();
  await expect(page.getByLabel("Actual amount (LKR)")).toHaveValue("20000");
  await page.getByRole("button", { name: "Review Collection" }).click();
  await page.getByRole("button", { name: "Confirm & Save Collection" }).click();
  await expect(page.locator("[data-sonner-toast]").filter({ hasText: "Collection recorded" })).toBeVisible();
  await shot(page, info, "08-final-payment");
  await page.goto("/collections?mode=record&record=collection-sale-1");
  const write = await openAction(page, "Write Off Sale");
  await expect(write.getByText("Write off LKR 50,000.00", { exact: true })).toBeVisible();
  await fillReason(page, write);
  await shot(page, info, "07-write-off-review");
  await write.getByRole("button", { name: "Confirm Write Off" }).click();
  await expect(page.locator("[data-sonner-toast]").filter({ hasText: "Sale written off" })).toBeVisible();
  await expect(page.getByText("Written-off amount LKR 50,000.00", { exact: true })).toBeVisible();
  await expect(page.getByText("Collectible balance LKR 0.00", { exact: true })).toBeVisible();
  await expect(page.getByLabel("Actual amount (LKR)")).toHaveCount(0);
  await shot(page, info, "09-written-off");
  await shot(page, info, "10-written-off-financial-breakdown");
  await page.getByText("Collection restriction history", { exact: true }).click();
  await expect(page.getByText("Synthetic reviewed collection decision.", { exact: false })).toHaveCount(3);
  await shot(page, info, "11-history-and-financial-breakdown");
  await page.goto("/sales?status=WRITTEN_OFF");
  await expect(page.getByRole("row").filter({ has: page.getByText("8801", { exact: true }) })).toBeVisible();
  await shot(page, info, "12-written-off-filter");
  const csv = await page.request.get("/sales/exports?status=WRITTEN_OFF&q=8801");
  expect(csv.ok()).toBe(true);
  const exported = await csv.text();
  expect(exported).toContain('"Collection Status","Recorded Write-off Amount","Collectible Balance"');
  expect(exported).toContain('"Written Off","50000.00","0.00"');
  const legacy = await page.request.get("/sales/exports?status=WRITTEN_OFF&q=9968");
  expect(await legacy.text()).toContain('"Written Off","","0.00"');
  await page.goto("/dashboard");
  for (const label of ["Collectible outstanding", "Suspended outstanding debt", "Recorded write-offs"]) {
    await expect(page.getByText(label, { exact: true })).toBeVisible();
  }
  expect(failures).toEqual([]);
});

test("STAFF can suspend, resume and write off on mobile without administrator approval", async ({ page }, info) => {
  test.skip(!fixture || info.project.name !== "mobile", "Uses the synthetic STAFF sale once.");
  await login(page, "STAFF");
  await page.goto("/collections?mode=record&record=collection-sale-2");
  const suspend = await openAction(page, "Suspend Collections");
  await fillReason(page, suspend);
  await shot(page, info, "14-staff-suspension");
  await suspend.getByRole("button", { name: "Suspend Collections" }).click();
  await expect(page.getByText("Outstanding debt LKR 70,000.00")).toBeVisible();
  await page.goto("/collections?view=due&period=suspended&q=8802");
  await expect(page.getByRole("link", { name: "Review suspension" })).toBeVisible();
  await shot(page, info, "12b-suspended-filter");
  await page.getByRole("link", { name: "Review suspension" }).click();
  const resume = await openAction(page, "Resume Collections");
  await fillReason(page, resume);
  await resume.getByRole("button", { name: "Resume Collections" }).click();
  await expect(page.getByLabel("Actual amount (LKR)")).toBeVisible();
  const write = await openAction(page, "Write Off Sale");
  await fillReason(page, write);
  await write.getByRole("button", { name: "Confirm Write Off" }).click();
  await expect(page.getByText("Written-off amount LKR 70,000.00", { exact: true })).toBeVisible();
  for (const theme of ["light", "dark"]) {
    await page.evaluate(value => localStorage.setItem("theme", value), theme);
    await page.reload();
    await expect(page.locator("html")).toHaveClass(new RegExp(`\\b${theme}\\b`));
    await expect(page.getByText("Collectible balance LKR 0.00", { exact: true })).toBeVisible();
    for (const width of [320, 390, 768, 1440]) {
      await page.setViewportSize({ width, height: 880 });
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await expect.poll(() => page.getByRole("link", { name: "Batch Collection", exact: true }).evaluate(
        link => link.getBoundingClientRect().right <= innerWidth,
      )).toBe(true);
      await shot(page, info, `15-written-off-${theme}-${width}`);
    }
  }
});
