import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect as baseExpect } from "@playwright/test";

const expect = baseExpect.configure({ timeout: 25_000 });

export async function verifyBusinessReportsBrowser({ browser, origin, password, images, database }) {
  const errors = [];
  let expectedReportFailure = false;
  const watch = (page) => {
    page.on("pageerror", error => errors.push(`pageerror: ${error.message}`));
    page.on("console", message => {
      const handledSyntheticBoundary = expectedReportFailure && message.text().includes('relation "Sale" does not exist') && message.text().includes("handled by the <ErrorBoundaryHandler>");
      const expectedBoundaryLog = expectedReportFailure && message.text().includes("Reports page could not be loaded.");
      if ((message.type() === "error" && !handledSyntheticBoundary && !expectedBoundaryLog) || /controlled input|uncontrolled input/i.test(message.text())) errors.push(`console: ${message.text()}`);
    });
    page.on("requestfailed", request => {
      // Browser-download handoff and page/context teardown intentionally abort their navigation/poll requests.
      if (request.failure()?.errorText !== "net::ERR_ABORTED") errors.push(`requestfailed: ${request.method()} ${request.url()}`);
    });
    page.on("response", response => {
      if (response.status() >= 500 && !(expectedReportFailure && new URL(response.url()).pathname === "/reports")) errors.push(`HTTP ${response.status()}: ${response.url()}`);
    });
  };
  const shot = async (page, name, description) => {
    await page.screenshot({ path: join(images, `${name}.png`), fullPage: true, animations: "disabled" });
    return `- ${name}.png — ${description}`;
  };
  const index = ["# Phase 5C Business Reports synthetic browser review", "", "All data is synthetic. Browser harness uses local fallback fonts only in its temporary copied source; application font configuration was not changed."];
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const admin = await context.newPage();
  admin.setDefaultTimeout(25_000);
  watch(admin);
  await admin.goto(origin + "/");
  await expect(admin).toHaveURL(/\/login(?:\?|$)/);
  await admin.getByRole("radio", { name: "Administrator" }).check();
  await admin.getByLabel("Username", { exact: true }).fill("reportadmin");
  await admin.getByLabel("Password", { exact: true }).fill(password);
  await admin.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(admin).toHaveURL(/\/dashboard$/);
  await admin.goto(origin + "/reports?category=overview&_testLoading=1", { waitUntil: "commit" });
  await expect(admin.getByRole("status").getByText(/Loading report data/)).toBeVisible();
  index.push(await shot(admin, "06-report-loading", "1440Ã—1000, ADMIN, synthetic two-second server delay in temporary browser copy; Reports loading status and skeleton are visible."));
  await expect(admin.getByRole("heading", { name: "Business Overview", exact: true })).toBeVisible();
  await admin.goto(origin + "/reports?category=overview");
  await expect(admin.getByRole("heading", { name: "Business Overview", exact: true })).toBeVisible();
  await admin.goto(origin + "/reports?category=overview");
  await expect(admin.getByRole("heading", { name: "Business Overview", exact: true })).toBeVisible();

  const categoryTitles = ["Business Overview", "Sales Reports", "Collection Reports", "Receivables & Installments", "Employee & Commission", "Inventory", "Vehicle & Expense"];
  for (const title of categoryTitles) {
    const link = admin.getByRole("link", { name: title, exact: true });
    await expect(link).toBeVisible();
    await link.click();
    await expect(admin.getByRole("heading", { name: title, exact: true })).toBeVisible();
    await expect(admin.getByRole("heading", { name: "Reporting basis and completeness" })).toBeVisible();
    if (title === "Receivables & Installments") {
      await expect(admin.getByLabel("Group by")).toHaveValue("aging");
      for (const band of ["Not yet overdue (incl. due today)", "1–30 days overdue", "31–60 days overdue", "61–90 days overdue", "Over 90 days overdue"]) {
        await expect(admin.getByText(band, { exact: false }).first()).toBeVisible();
      }
    }
  }
  await admin.getByRole("link", { name: "Business Overview", exact: true }).click();
  await expect(admin.getByRole("heading", { name: "Business Overview", exact: true })).toBeVisible();
  index.push(await shot(admin, "01-overview-desktop-1440", "1440×1000, ADMIN, light, Business Overview with synthetic current-period metrics."));

  await admin.getByRole("link", { name: "Sales Reports", exact: true }).click();
  await expect(admin.getByRole("heading", { name: "Sales Reports", exact: true })).toBeVisible();
  const fromInput = admin.getByLabel("From date");
  const toInput = admin.getByLabel("To date");
  await fromInput.fill("2026-01-01");
  await expect(fromInput).toHaveValue("2026-01-01");
  await toInput.fill("2026-12-17");
  await expect(toInput).toHaveValue("2026-12-17");
  await admin.locator('select[name="status"]').selectOption("ACTIVE");
  await admin.getByLabel("Bill or customer").fill("RPT-1");
  const submittedFilters = await admin.locator('form[action="/reports"]').evaluate(form => Object.fromEntries(new FormData(form).entries()));
  assert.equal(submittedFilters.from, "2026-01-01", `Native GET form should carry the edited from-date; form data: ${JSON.stringify(submittedFilters)}`);
  await admin.getByRole("button", { name: "Apply filters" }).click();
  await expect(admin).toHaveURL(/category=sales.*from=2026-01-01.*to=2026-12-17.*status=ACTIVE.*query=RPT-1/);
  await expect(admin.getByText("RPT-1", { exact: true })).toBeVisible();
  index.push(await shot(admin, "02-sales-filtered-desktop-1440", "1440×1000, ADMIN, light, persisted date/status/query filters."));
  const downloadPromise = admin.waitForEvent("download");
  await admin.getByRole("link", { name: "Download CSV" }).click();
  const download = await downloadPromise;
  assert.match(download.suggestedFilename(), /^business-report-sales-2026-01-01-2026-12-15\.csv$/);
  const csvResponse = await admin.request.get(origin + "/reports/export?category=sales&from=2026-01-01&to=2026-12-15&status=ACTIVE&query=RPT-1&groupBy=employee");
  assert.equal(csvResponse.status(), 200);
  assert.match(csvResponse.headers()["content-type"], /text\/csv/);
  assert.match(csvResponse.headers()["cache-control"], /no-store/);
  assert.match(await csvResponse.text(), /RPT-1/);

  await admin.setViewportSize({ width: 1080, height: 760 });
  await expect(admin.getByRole("heading", { name: "Sales Reports", exact: true })).toBeVisible();
  assert.ok(await admin.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "1080px report page must not overflow horizontally");
  index.push(await shot(admin, "03-sales-desktop-1080", "1080×760, ADMIN, light, filtered Sales report."));

  const empty = await admin.request.get(origin + "/reports?category=sales&from=2026-01-01&to=2026-12-15&query=NO-SUCH-SYNTHETIC-BILL");
  assert.equal(empty.status(), 200);
  await admin.goto(origin + "/reports?category=sales&from=2026-01-01&to=2026-12-15&query=NO-SUCH-SYNTHETIC-BILL");
  await expect(admin.getByText("No matching records", { exact: true })).toBeVisible();

  for (const width of [360, 390, 430]) {
    const mobileContext = await browser.newContext({ storageState: await context.storageState(), viewport: { width, height: 850 }, isMobile: true, hasTouch: true });
    const mobile = await mobileContext.newPage();
    watch(mobile);
    await mobile.goto(origin + "/reports?category=overview");
    await expect(mobile.getByRole("heading", { name: "Business Overview", exact: true })).toBeVisible();
    assert.ok(await mobile.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${width}px report must not overflow the viewport`);
    await mobile.getByRole("link", { name: "Receivables & Installments", exact: true }).tap();
    await expect(mobile.getByRole("heading", { name: "Receivables & Installments", exact: true })).toBeVisible();
    assert.ok(await mobile.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${width}px receivables report must not overflow the viewport`);
    index.push(await shot(mobile, `04-receivables-mobile-${width}`, `${width}×850, ADMIN, light, Receivables reached through normal touch navigation with aging visible.`));
    if (width === 390) {
      const detailHeading = mobile.getByRole("heading", { name: "Current unpaid installment obligations" });
      await detailHeading.scrollIntoViewIfNeeded();
      await expect(detailHeading).toBeVisible();
      index.push(await shot(mobile, "05-receivables-mobile-390-details", "390×850, ADMIN, light, after vertical scroll to the current obligation table."));
    }
    await mobileContext.close();
  }

  expectedReportFailure = true;
  await database.query('ALTER TABLE "Sale" RENAME TO "Sale__reports_error_test"');
  try {
    await admin.goto(origin + "/reports?category=overview", { waitUntil: "domcontentloaded" });
    await expect(admin.getByRole("heading", { name: "Reports could not be loaded" })).toBeVisible();
    await expect(admin.getByRole("button", { name: "Try again" })).toBeVisible();
  } finally {
    await database.query('ALTER TABLE "Sale__reports_error_test" RENAME TO "Sale"');
    expectedReportFailure = false;
  }

  const staffContext = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const staff = await staffContext.newPage();
  watch(staff);
  await staff.goto(origin + "/login");
  await staff.getByText("Staff", { exact: true }).tap();
  await staff.getByLabel("Username", { exact: true }).fill("Report Staff");
  await staff.getByLabel("Password", { exact: true }).fill(password);
  await staff.getByRole("button", { name: "Sign in", exact: true }).tap();
  await expect(staff).toHaveURL(/\/dashboard$/);
  await staff.goto(origin + "/reports");
  await expect(staff).toHaveURL(/\/dashboard$/);
  assert.match(staff.url(), /\/dashboard$/, "STAFF direct report navigation must be redirected by the server-side ADMIN guard");
  const deniedExport = await staff.request.get(origin + "/reports/export?category=sales");
  assert.equal(deniedExport.status(), 403, "STAFF export endpoint must enforce server-side role permission");
  assert.equal(await staff.getByRole("link", { name: "Reports", exact: true }).count(), 0, "STAFF navigation must not expose Reports");
  await staffContext.close();

  assert.deepEqual(errors, [], errors.join("\n"));
  index.push("", "Authenticated loading and error boundary checks passed. A short delay and a temporary schema fault were applied only to the disposable browser copy/database; the schema was restored before subsequent checks. The development error overlay from the deliberately injected failure was excluded from screenshot evidence.");
  index.push("", "All seven approved report categories navigate to their enabled report pages; Employee & Commission, Inventory, and Vehicle & Expense use synthetic integration fixtures.");
  writeFileSync(join(images, "INDEX.md"), index.join("\n") + "\n");
  await context.close();
}
