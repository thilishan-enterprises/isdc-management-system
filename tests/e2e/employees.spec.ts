import { expect, test, type Locator, type Page, type TestInfo } from "@playwright/test";
import { writeFile } from "node:fs/promises";

const renderingDiagnostics = new WeakMap<Page, string[]>();

test.beforeEach(({ page }) => {
  const diagnostics: string[] = [];
  renderingDiagnostics.set(page, diagnostics);
  const record = (message: string) => {
    if (/uncached data|blocking route|outside of.*suspense|hydrat(?:ion|ed)|unique .*key.* prop|client\.query\(\) when the client is already executing/i.test(message)) {
      diagnostics.push(message);
    }
  };
  page.on("console", message => record(message.text()));
  page.on("pageerror", error => record(error.message));
});

test.afterEach(({ page }) => {
  expect(renderingDiagnostics.get(page)).toEqual([]);
});

async function openPage(page: Page, path: string) {
  await page.goto(path, { waitUntil: "commit", timeout: 35_000 });
}

async function signIn(page: Page, role: "ADMIN" | "STAFF") {
  await openPage(page, "/login");
  if (role === "STAFF") await page.getByText("Staff", { exact: true }).click();
  await page.getByLabel("Username", { exact: true }).fill(process.env["RETURNS_E2E_" + role]!);
  await page.getByLabel("Password", { exact: true }).fill(process.env.RETURNS_E2E_PASSWORD!);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).not.toHaveURL(/\/login/);
}

async function shot(page: Page, info: TestInfo, name: string) {
  await page.screenshot({ path: info.outputPath(name + ".png"), animations: "disabled", caret: "initial" });
}

async function date(page: Page, label: string, value: string) {
  await page.getByRole("button", { name: new RegExp("^" + label) }).click();
  await page.getByRole("textbox", { name: "Date (YYYY-MM-DD)" }).fill(value);
  await page.getByRole("button", { name: "Set date" }).click();
}

async function selectAttendance(page: Page, row: Locator, label: string) {
  const trigger = row.getByRole("button", { name: /Correct attendance/ });
  if (await trigger.isVisible()) await trigger.click();
  const dialog = page.getByRole("dialog", { name: "Correct attendance" });
  await dialog.getByRole("combobox", { name: "Attendance status" }).click();
  await page.getByRole("option", { name: label, exact: true }).click();
  await dialog.getByLabel("Attendance reason").fill("Synthetic attendance review");
}

test("administrator manages employee profiles, assignments and activity", async ({ page }, info) => {
  test.skip(!process.env.EMPLOYEE_E2E || info.project.name !== "desktop", "Uses the isolated desktop fixture.");
  test.setTimeout(145_000);
  page.setDefaultTimeout(12_000);
  await signIn(page, "ADMIN");
  await openPage(page, "/employees");
  await expect(page.getByRole("link", { name: "Historical collector", exact: true })).toBeVisible();
  await shot(page, info, "01-employees-directory");
  const search = page.getByRole("textbox", { name: "Search records" });
  await search.fill("Historical collector");
  await expect(page).toHaveURL(/q=Historical/);
  await expect(page.getByRole("link", { name: "Registration Employee A" })).toHaveCount(0);
  await shot(page, info, "02-employee-search");
  const directory = new URL(page.url());
  directory.searchParams.set("page", "1");
  await page.getByRole("row").filter({ hasText: "Historical collector" }).getByRole("link", { name: "Historical collector" }).click();
  await expect(page.getByRole("heading", { name: "Historical collector" })).toBeVisible();
  await page.reload({ waitUntil: "commit" });
  await expect(page.getByRole("heading", { name: "Historical collector" })).toBeVisible();
  await page.getByRole("link", { name: "Employees directory" }).click();
  await expect(page).toHaveURL(directory.toString());
  await page.getByRole("row").filter({ hasText: "Historical collector" }).getByRole("checkbox").check();
  await expect(page.getByRole("button", { name: "Export Selected" })).toBeVisible();
  await shot(page, info, "03-selection");
  await page.getByRole("link", { name: "Add Employee" }).click();
  await expect(page.getByLabel("Full name")).toBeVisible();
  await shot(page, info, "04-registration");
  const register = page.getByRole("button", { name: "Register employee" });
  await expect(register).toBeDisabled();
  await page.getByLabel("Full name").fill("Browser Employee");
  await expect(register).toBeEnabled();
  await page.getByLabel("Primary mobile").fill("0715567010");
  await page.getByLabel("Residential address").fill("Synthetic address");
  await date(page, "Joining date", "2024-01-01");
  await page.getByLabel("NIC number").fill("123");
  await register.click();
  await expect(page.getByText("Enter a valid Sri Lankan NIC.")).toBeVisible();
  await shot(page, info, "05-registration-validation");
  await page.getByLabel("NIC number").fill("199956789013");
  await register.click();
  await expect(page.getByRole("heading", { name: "Browser Employee", exact: true })).toBeVisible();
  const detail = new URL(page.url()).pathname;
  await expect(page.getByRole("link", { name: "Daily Activity" })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("table").locator("tbody tr").last()).toContainText("In progress");
  await shot(page, info, "22-current-month");
  await page.getByRole("table").locator("tbody tr").first().scrollIntoViewIfNeeded();
  await shot(page, info, "26-not-recorded");
  await page.getByRole("link", { name: "Edit Employee" }).click();
  await date(page, "Joining date", "2024-01-01");
  await page.getByRole("textbox", { name: /Residential address/ }).fill("Updated synthetic address");
  await shot(page, info, "06-profile-edit");
  await page.getByRole("button", { name: "Save employee" }).click();
  await expect(page.getByRole("heading", { name: "Browser Employee", exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Personal Information" }).click();
  await page.getByRole("button", { name: "Deactivate employee" }).click();
  const lifecycleDialog = page.getByRole("dialog", { name: "Deactivate employee" });
  await lifecycleDialog.getByLabel("Reason").fill("Synthetic availability review");
  await shot(page, info, "07-lifecycle-confirmation");
  await lifecycleDialog.getByRole("button", { name: "Deactivate employee", exact: true }).click();
  await expect(lifecycleDialog).toBeHidden();
  await expect(page.getByText("Updated synthetic address")).toBeVisible();
  await shot(page, info, "30-personal-information");
  await openPage(page, "/employees/tasks");
  await expect(page.getByRole("table")).toContainText("Other duties");
  await shot(page, info, "08-task-types");
  await page.getByRole("button", { name: "Add task type" }).click();
  const createTaskDialog = page.getByRole("dialog", { name: "Add task type" });
  await createTaskDialog.getByRole("textbox", { name: /Task name/ }).fill("Browser dispatch");
  await shot(page, info, "09-create-task");
  await createTaskDialog.getByRole("button", { name: "Create task type" }).click();
  const taskRow = page.getByRole("row").filter({ hasText: "Browser dispatch" });
  await taskRow.getByRole("button", { name: "Edit" }).click();
  const editTaskDialog = page.getByRole("dialog", { name: "Edit task type" });
  await expect(editTaskDialog.getByRole("button", { name: "Save task type" })).toBeVisible();
  await shot(page, info, "10-edit-task");
  await editTaskDialog.getByRole("button", { name: "Save task type" }).click();
  await expect(editTaskDialog).toBeHidden();

  await openPage(page, "/employees/assignments?day=2024-02-10");
  await expect(page.getByRole("heading", { name: "Add assignment" }).first()).toBeVisible();
  await shot(page, info, "11-assignment-workspace");
  await page.locator("#assignment-employee").click();
  await page.getByRole("option", { name: "Browser Employee" }).click();
  await page.getByRole("checkbox", { name: "Sales", exact: true }).check();
  await page.getByRole("checkbox", { name: "Collections", exact: true }).check();
  await shot(page, info, "14-multi-task-creation");
  await page.getByRole("button", { name: "Add Assignments", exact: true }).click();
  for (const type of ["Sales", "Collections"]) {
    await expect(page.getByRole("row").filter({ hasText: "Browser Employee" }).filter({ hasText: type }).filter({ hasText: "Assigned" })).toBeVisible();
  }
  await shot(page, info, "15-multiple-tasks");
  await page.locator("#assignment-employee").click();
  await page.getByRole("option", { name: "Test Salesperson", exact: true }).click();
  await page.getByRole("checkbox", { name: "Sales", exact: true }).check();
  await page.getByRole("button", { name: "Add Assignments", exact: true }).click();
  await expect(page.getByRole("row").filter({ hasText: "Test Salesperson" }).filter({ hasText: "Assigned" })).toBeVisible();
  const saleAssignment = page.getByRole("row").filter({ hasText: "Browser Employee" }).filter({ hasText: "Sales" }).filter({ hasText: "Assigned" });
  await saleAssignment.getByRole("button", { name: "Edit" }).click();
  const assignmentDialog = page.getByRole("dialog", { name: "Edit assignment" });
  await assignmentDialog.getByLabel(/Task type/).click();
  await page.getByRole("option", { name: "Browser dispatch", exact: true }).click();
  await assignmentDialog.getByLabel("Reason for task correction").fill("Synthetic task correction");
  await shot(page, info, "17-edit-assignment");
  await assignmentDialog.getByRole("button", { name: "Save assignment" }).click();
  await expect(assignmentDialog).toBeHidden();
  await expect(page.getByRole("row").filter({ hasText: "Browser Employee" }).filter({ hasText: "Browser dispatch" })).toBeVisible();
  const attendance = page.getByRole("row").filter({ hasText: "Browser Employee" }).filter({ has: page.getByRole("button", { name: /Correct attendance/ }) });
  await selectAttendance(page, attendance, "Absent");
  await shot(page, info, "20-attendance-entry");
  await page.getByRole("dialog", { name: "Correct attendance" }).getByRole("button", { name: "Save attendance" }).click();
  await expect(attendance.getByText("Absent", { exact: true }).first()).toBeVisible();
  await selectAttendance(page, attendance, "Leave");
  await page.getByRole("dialog", { name: "Correct attendance" }).getByRole("button", { name: "Save attendance" }).click();
  await expect(attendance.getByText("Leave", { exact: true }).first()).toBeVisible();
  await shot(page, info, "21-attendance-correction");
  await openPage(page, "/employees/assignments?day=2024-02-11&source=2024-02-10");
  await expect(page.getByRole("button", { name: "Copy assignments", exact: true })).toBeVisible();
  await shot(page, info, "19-copy-review");

  await openPage(page, detail + "?month=2024-02");
  await expect(page.getByRole("table").locator("tbody tr")).toHaveCount(29);
  await shot(page, info, "23-leap-month");
  const activityDay = page.getByRole("row").filter({ hasText: "2024-02-10" });
  await activityDay.scrollIntoViewIfNeeded();
  await shot(page, info, "25-multiple-daily-tasks");
  await activityDay.getByRole("link", { name: /2024-02-10/ }).click();
  const dailyReport = page.getByRole("dialog", { name: "Daily commission" });
  await expect(dailyReport).toBeVisible();
  await expect(dailyReport.getByText("Leave", { exact: true })).toBeVisible();
  await expect(dailyReport.getByText("Manual override", { exact: true })).toBeVisible();
  await shot(page, info, "24-daily-commission-report");
  await dailyReport.getByRole("button", { name: "Close", exact: true }).click();
  await expect(dailyReport).toBeHidden();
  await page.getByRole("link", { name: "Commissions", exact: true }).last().click();
  await expect(page.getByText("Historical assignment-rate audit")).toBeVisible();
  await expect(page.getByText("Recorded commission activity")).toBeVisible();
  await expect(page.getByText("Illustrative commission preview")).toHaveCount(0);
  await shot(page, info, "31-commission-review");
  await activityDay.scrollIntoViewIfNeeded();
  await shot(page, info, "32-monthly-rates");
  await page.getByText("Historical assignment-rate audit").click();
  await expect(page.getByText(/Synthetic task correction/)).toBeVisible();
  await shot(page, info, "18-rate-history");
  await expect(page.getByText("Illustrative commission preview")).toHaveCount(0);
  await shot(page, info, "33-recorded-commission-activity");
  await openPage(page, "/employees/collection-collector?month=2024-01");
  await expect(page.getByText(/Recorded activity · Sales/)).toBeVisible();
  await shot(page, info, "27-unassigned-activity");
  const detailsNavigation = page.getByRole("navigation", { name: "Employee details" });
  const salesTab = detailsNavigation.getByRole("link", { name: "Sales", exact: true });
  await salesTab.click();
  await expect(salesTab).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("table")).toContainText("8802");
  await shot(page, info, "28-sales-history");
  const collectionsTab = detailsNavigation.getByRole("link", { name: "Collections", exact: true });
  await collectionsTab.click();
  await expect(collectionsTab).toHaveAttribute("aria-current", "page");
  await page.goBack({ waitUntil: "commit" });
  await expect(salesTab).toHaveAttribute("aria-current", "page");
  await page.goForward({ waitUntil: "commit" });
  await expect(collectionsTab).toHaveAttribute("aria-current", "page");
  if (process.env.EMPLOYEE_POSTED_FIXTURE) {
    await expect(page.getByRole("table")).toContainText("8801");
    await expect(page.getByRole("table").locator("tbody tr")).toHaveCount(2);
    await shot(page, info, "29-collections-history");
    await openPage(page, "/employees/collection-collector?tab=commissions&month=2024-01");
    await expect(page.getByText("Recorded commission activity")).toBeVisible();
    await expect(page.getByText("Illustrative commission preview")).toHaveCount(0);
    await shot(page, info, "33-recorded-commission-activity");
  }
});

test("employee views are responsive and STAFF cannot access management", async ({ page }, info) => {
  test.skip(!process.env.EMPLOYEE_E2E || info.project.name !== "mobile", "Uses the isolated mobile fixture.");
  test.setTimeout(115_000);
  page.setDefaultTimeout(12_000);
  await signIn(page, "STAFF");
  await openPage(page, "/employees");
  await expect(page).toHaveURL(/\/dashboard/);
  await openPage(page, "/collections/batch");
  await page.getByLabel("Collected by").click();
  await expect(page.getByRole("option", { name: "Test Collector" })).toBeVisible();
  await page.context().clearCookies();
  await signIn(page, "ADMIN");
  await openPage(page, "/employees/collection-collector?month=2024-01");
  await expect(page.getByRole("table")).toBeVisible();
  for (const width of [320, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await shot(page, info, "34-layout-" + width);
  }
  await page.getByRole("button", { name: "Switch to dark mode" }).click();
  await expect(page.locator("html")).toHaveClass(/\bdark\b/);
  await page.setViewportSize({ width: 390, height: 900 });
  await openPage(page, "/employees/assignments");
  await expect(page.getByRole("heading", { name: "Add assignment" }).first()).toBeVisible();
  await shot(page, info, "36-dark-mode");
  await openPage(page, "/employees/collection-collector?month=2024-01");
  await page.getByRole("link", { name: "Personal Information", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Employment history" })).toBeVisible();
  await shot(page, info, "41-mobile-employee-details");
  await page.getByRole("link", { name: "Daily Activity", exact: true }).click();
  await page.getByRole("link", { name: /2024-01-10/ }).click();
  await expect(page.getByRole("dialog", { name: "Daily commission" })).toBeVisible();
  await shot(page, info, "42-mobile-daily-commission-report");
});

test("client navigation preserves scroll ownership across shared workspaces", async ({ page }, info) => {
  test.skip(!process.env.EMPLOYEE_E2E || info.project.name !== "desktop", "Uses the isolated desktop employee fixture.");
  test.setTimeout(90_000);
  page.setDefaultTimeout(12_000);
  await page.setViewportSize({ width: 1440, height: 600 });
  await signIn(page, "ADMIN");
  const shell = page.locator('[data-slot="sidebar-inset"]');
  await page.getByRole("link", { name: "Employees", exact: true }).click();
  await expect(page).toHaveURL(/\/employees(?:\?|$)/);
  await page.getByRole("link", { name: "Add Employee", exact: true }).click();
  await expect(page.getByRole("button", { name: "Register employee" })).toBeVisible();
  await expect.poll(() => shell.evaluate(element => element.scrollTop)).toBe(0);
  await page.screenshot({ path: info.outputPath("client-nav-employee-registration.png"), animations: "disabled", caret: "initial" });
  await expect(page.getByRole("button", { name: "Register employee" })).toBeVisible();
  await page.getByRole("link", { name: "Employees directory" }).click();
  await expect(page.getByRole("region", { name: "Table records" })).toBeVisible();
  await expect.poll(() => shell.evaluate(element => element.scrollTop)).toBe(0);
  await page.getByRole("link", { name: "Test Collector", exact: false }).click();
  await expect(page.getByRole("table")).toBeVisible();
  await page.getByRole("link", { name: "Edit Employee", exact: true }).click();
  await expect(page.getByRole("button", { name: "Save employee" })).toBeVisible();
  await expect.poll(() => shell.evaluate(element => element.scrollTop)).toBe(0);
  await page.getByRole("link", { name: "Employee details" }).click();
  await expect(page.getByRole("heading", { name: "Test Collector" })).toBeVisible();
  await openPage(page, "/employees/collection-collector?month=2024-01");
  await expect(page.getByRole("table").locator("tbody tr")).toHaveCount(31);
  await page.mouse.move(1100, 500);
  await page.mouse.wheel(0, 2400);
  await expect.poll(() => shell.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
  const before = await shell.evaluate(element => ({ scrollTop: element.scrollTop,
    clientHeight: element.clientHeight, scrollHeight: element.scrollHeight,
    overflowY: getComputedStyle(element).overflowY }));
  await page.screenshot({ path: info.outputPath("client-nav-before-shell-reset.png"), animations: "disabled", caret: "initial" });
  await page.getByRole("link", { name: "Add New Sale", exact: true }).click();
  await expect(page.getByLabel("Bill Number")).toBeVisible();
  const afterNavigation = await shell.evaluate(element => ({ scrollTop: element.scrollTop,
    clientHeight: element.clientHeight, scrollHeight: element.scrollHeight,
    overflowY: getComputedStyle(element).overflowY }));
  console.info("App shell scroll after sidebar navigation to New Sale:", JSON.stringify(afterNavigation));
  await page.screenshot({ path: info.outputPath("client-nav-new-sale-top.png"), animations: "disabled", caret: "initial" });
  await expect.poll(() => shell.evaluate(element => element.scrollTop)).toBe(0);
  await page.mouse.move(1100, 500);
  await page.mouse.wheel(0, 400);
  await expect.poll(() => shell.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
  const saleAction = page.getByRole("button", { name: "Register sale" });
  await expect(saleAction).toBeVisible();
  await expect.poll(async () => {
    const box = await saleAction.boundingBox();
    return box !== null && box.y >= 0 && box.y + box.height <= 600;
  }).toBe(true);
  await page.screenshot({ path: info.outputPath("client-nav-sale-action-reachable.png"), animations: "disabled", caret: "initial" });
  await shell.focus();
  await page.keyboard.press("End");
  await expect.poll(() => shell.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
  await page.keyboard.press("Home");
  await expect.poll(() => shell.evaluate(element => element.scrollTop)).toBe(0);
  console.info("App shell scroll before sidebar navigation:", JSON.stringify(before));
  await page.getByRole("link", { name: "Products", exact: true }).click();
  await expect(page.getByRole("link", { name: "Add Product", exact: true })).toBeVisible();
  await expect.poll(() => shell.evaluate(element => element.scrollTop)).toBe(0);
  await page.getByRole("link", { name: "Employees", exact: true }).click();
  await expect(page.getByRole("region", { name: "Table records" })).toBeVisible();
  await page.getByRole("link", { name: "Test Collector", exact: false }).click();
  await expect(page.getByRole("heading", { name: "Test Collector" })).toBeVisible();
  for (let repeat = 0; repeat < 2; repeat++) {
    await page.getByRole("link", { name: "Daily Assignments", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Add assignment" })).toBeVisible();
    await expect.poll(() => shell.evaluate(element => element.scrollTop)).toBe(0);
    await page.getByRole("link", { name: "Commissions", exact: true }).last().click();
    await expect(page.getByRole("heading", { name: "Daily commission overview" })).toBeVisible();
    await expect.poll(() => shell.evaluate(element => element.scrollTop)).toBe(0);
    await page.getByRole("link", { name: "Daily Assignments", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Add assignment" })).toBeVisible();
    await expect.poll(() => shell.evaluate(element => element.scrollTop)).toBe(0);
  }
  await page.getByRole("button", { name: "Copy from Date" }).click();
  await expect(page.getByRole("dialog", { name: "Copy assignments" })).toBeVisible();
  await page.getByRole("dialog", { name: "Copy assignments" }).getByRole("button", { name: "Close" }).click();
  await page.getByRole("navigation", { name: "Employees" }).getByRole("link", { name: "Employees", exact: true }).click();
  const tableRegion = page.getByRole("region", { name: "Table records" });
  await expect(tableRegion).toBeVisible();
  await expect.poll(() => shell.evaluate(element => element.scrollTop)).toBe(0);
  await expect(tableRegion).toHaveCSS("overflow-y", "auto");
  await page.mouse.move(900, 450);
  await page.mouse.wheel(0, 900);
  await expect.poll(() => tableRegion.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
  await page.screenshot({ path: info.outputPath("client-nav-directory-table-scroll.png"), animations: "disabled", caret: "initial" });
  await expect(page.getByRole("combobox", { name: "Rows per page" })).toBeVisible();
  await page.goBack({ waitUntil: "commit" });
  await expect(page.getByRole("heading", { name: "Add assignment" })).toBeVisible();
  await expect.poll(() => shell.evaluate(element => element.scrollTop)).toBe(0);
  await page.goForward({ waitUntil: "commit" });
  await expect(tableRegion).toBeVisible();
  await expect.poll(() => shell.evaluate(element => element.scrollTop)).toBe(0);

  await page.getByRole("link", { name: "Customer Base", exact: true }).click();
  await expect(page).toHaveURL(/\/sales(?:\?|$)/);
  await expect.poll(() => shell.evaluate(element => element.scrollTop)).toBe(0);
  await page.getByRole("link", { name: "Add New Sale", exact: true }).click();
  await expect(page.getByLabel("Bill Number")).toBeVisible();
  await expect.poll(() => shell.evaluate(element => element.scrollTop)).toBe(0);
  await page.mouse.move(1100, 500);
  await page.mouse.wheel(0, 1800);
  await expect.poll(() => shell.evaluate(element => element.scrollTop)).toBeGreaterThan(0);

  await page.getByRole("link", { name: "Products", exact: true }).click();
  await expect(page.getByRole("link", { name: "Add Product", exact: true })).toBeVisible();
  await expect.poll(() => shell.evaluate(element => element.scrollTop)).toBe(0);
  await page.getByRole("link", { name: "Add Product", exact: true }).click();
  await expect(page.getByRole("button", { name: "Register product" })).toBeVisible();
  await expect.poll(() => shell.evaluate(element => element.scrollTop)).toBe(0);
  await page.getByRole("link", { name: "Products directory" }).click();
  await expect(page.getByRole("region", { name: "Table records" })).toBeVisible();
  await expect.poll(() => shell.evaluate(element => element.scrollTop)).toBe(0);

  await page.getByRole("link", { name: "Collections", exact: true }).click();
  await expect(page.getByRole("link", { name: "Batch Collection", exact: true })).toBeVisible();
  await expect.poll(() => shell.evaluate(element => element.scrollTop)).toBe(0);
  await page.getByRole("link", { name: "Batch Collection", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Batch Collection" })).toBeVisible();
  await expect.poll(() => shell.evaluate(element => element.scrollTop)).toBe(0);
});

test("extended authenticated navigation keeps shared scroll owners and lower content reachable", async ({ page }, info) => {
  test.skip(!process.env.EMPLOYEE_E2E || info.project.name !== "desktop", "Uses the isolated desktop employee fixture.");
  test.setTimeout(180_000);
  page.setDefaultTimeout(12_000);
  await page.setViewportSize({ width: 1440, height: 600 });
  await signIn(page, "ADMIN");
  const shell = page.locator('[data-slot="sidebar-inset"]');
  const paths = ["/employees", "/sales", "/sales/new", "/products", "/products/new", "/collections", "/collections/batch", "/vehicles", "/vehicles/directory", "/vehicles/maintenance"];
  const routeLink = (path: string) => page.locator(`a[href="${path}"], a[href^="${path}?"]`).first();
  const snapshots: Array<{ transition: number; path: string; owner: string | null; metrics: { shellTop: number; shellHeight: number; shellScrollHeight: number; ownerTop: number | null; ownerHeight: number | null; ownerScrollHeight: number | null; overflowY: string | null; lowerReachable: boolean } }> = [];
  for (let transition = 1; transition <= 60; transition += 1) {
    const path = paths[(transition - 1) % paths.length];
    const targetLink = routeLink(path);
    if (!(await targetLink.isVisible().catch(() => false))) {
      const modulePath = path.startsWith("/employees") ? "/employees" : path.startsWith("/sales") ? "/sales"
        : path.startsWith("/products") ? "/products" : path.startsWith("/collections") ? "/collections" : "/vehicles";
      await routeLink(modulePath).click();
    }
    await routeLink(path).click();
    await expect(page.locator("h1").first()).toBeVisible();
    const owner = path === "/sales" || path === "/employees" || path.startsWith("/vehicles/directory") || path === "/vehicles/maintenance"
      ? page.locator('[data-table-scroll-region]').first()
      : shell;
    await expect(owner).toBeVisible();
    const lower = path === "/sales/new" ? page.getByRole("button", { name: "Register sale" })
      : path === "/products/new" ? page.getByRole("button", { name: "Register product" })
      : ["/employees", "/sales", "/products", "/vehicles/directory", "/vehicles/maintenance"].includes(path)
        ? page.getByRole("combobox", { name: "Rows per page" }).last()
        : page.locator("h1").first();
    await lower.scrollIntoViewIfNeeded();
    await expect(lower).toBeVisible();
    const metrics = await page.evaluate((selector) => {
      const shellElement = document.querySelector<HTMLElement>('[data-slot="sidebar-inset"]');
      const target = selector ? document.querySelector<HTMLElement>(selector) : null;
      const box = target?.getBoundingClientRect();
      return { shellTop: shellElement?.scrollTop ?? -1, shellHeight: shellElement?.clientHeight ?? 0,
        shellScrollHeight: shellElement?.scrollHeight ?? 0, ownerTop: target?.scrollTop ?? null,
        ownerHeight: target?.clientHeight ?? null, ownerScrollHeight: target?.scrollHeight ?? null,
        overflowY: target ? getComputedStyle(target).overflowY : null,
        lowerReachable: Boolean(box && box.top >= 0 && box.bottom <= innerHeight + 1) };
    }, await owner.getAttribute("data-table-scroll-region") !== null ? '[data-table-scroll-region]' : '[data-slot="sidebar-inset"]');
    expect(metrics.lowerReachable, `Lower content unreachable at transition ${transition} (${path})`).toBe(true);
    expect(metrics.overflowY, `Scroll owner lost overflow at transition ${transition} (${path})`).toMatch(/auto|scroll/);
    snapshots.push({ transition, path, owner: await owner.getAttribute("data-table-scroll-region") !== null ? "table" : "shell", metrics });
    if (transition === 1 || transition % 20 === 0) await page.screenshot({ path: info.outputPath(`extended-navigation-${String(transition).padStart(2, "0")}.png`), animations: "disabled", caret: "initial" });
  }
  expect(snapshots).toHaveLength(60);
  await writeFile(info.outputPath("extended-navigation-metrics.json"), JSON.stringify(snapshots, null, 2));
  await page.evaluate((value) => { (window as Window & { __scrollRegression?: unknown }).__scrollRegression = value; }, snapshots);
  await page.screenshot({ path: info.outputPath("extended-navigation-final.png"), animations: "disabled", caret: "initial" });
});

test("scroll ownership survives overlay close, viewport changes, browser history and mobile navigation", async ({ page }, info) => {
  test.skip(!process.env.EMPLOYEE_E2E || info.project.name !== "desktop", "Uses the isolated desktop employee fixture.");
  test.setTimeout(120_000);
  page.setDefaultTimeout(12_000);
  await page.setViewportSize({ width: 1366, height: 768 });
  await signIn(page, "ADMIN");
  const shell = page.locator('[data-slot="sidebar-inset"]');
  const checkScroll = async (label: string) => {
    await expect(shell).toBeVisible();
    const state = await page.evaluate(() => ({
      bodyOverflow: getComputedStyle(document.body).overflowY,
      htmlOverflow: getComputedStyle(document.documentElement).overflowY,
      scrollLocked: document.querySelectorAll("[data-scroll-locked]").length,
      visibleDialogs: Array.from(document.querySelectorAll<HTMLElement>("[role='dialog'], [role='alertdialog']"))
        .filter(element => element.getClientRects().length > 0).length,
      shellOverflow: getComputedStyle(document.querySelector<HTMLElement>('[data-slot="sidebar-inset"]')!).overflowY,
      shellHeight: document.querySelector<HTMLElement>('[data-slot="sidebar-inset"]')!.scrollHeight,
      shellClientHeight: document.querySelector<HTMLElement>('[data-slot="sidebar-inset"]')!.clientHeight,
    }));
    expect(state.shellOverflow, label).toMatch(/auto|scroll/);
    expect(state.shellHeight).toBeGreaterThanOrEqual(state.shellClientHeight);
    expect(state.scrollLocked, `${label}: document scroll lock remained after close`).toBe(0);
    expect(state.visibleDialogs, `${label}: modal remained open after close`).toBe(0);
  };

  await openPage(page, "/sales");
  const status = page.getByRole("combobox", { name: "Sale Status" });
  await status.click();
  await expect(page.getByRole("option", { name: "Active", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await checkScroll("after status select close");
  await page.getByRole("button", { name: "Columns" }).click();
  await expect(page.getByRole("menu")).toBeVisible();
  await page.keyboard.press("Escape");
  await checkScroll("after columns menu close");

  await openPage(page, "/employees/assignments?day=2024-01-10");
  await page.getByRole("button", { name: "Copy from Date" }).click();
  await expect(page.getByRole("dialog", { name: "Copy assignments" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Copy assignments" })).toHaveCount(0);
  await checkScroll("after modal Escape");

  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Toggle Sidebar" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.getByRole("link", { name: "Customer Base", exact: true }).click();
  await expect(page).toHaveURL(/\/sales(?:\?|$)/);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await checkScroll("after mobile sidebar navigation");

  await page.setViewportSize({ width: 1440, height: 600 });
  await openPage(page, "/sales/new");
  await expect(page.getByRole("button", { name: "Register sale" })).toBeVisible();
  await page.mouse.move(1100, 500);
  await page.mouse.wheel(0, 900);
  await expect.poll(() => shell.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
  await page.goBack({ waitUntil: "commit" });
  await expect(page).toHaveURL(/\/sales(?:\?|$)/);
  await checkScroll("after browser back");
  await page.goForward({ waitUntil: "commit" });
  await expect(page).toHaveURL(/\/sales\/new(?:\?|$)/);
  await checkScroll("after browser forward");
  await writeFile(info.outputPath("scroll-overlay-lifecycle.json"), JSON.stringify(await page.evaluate(() => (window as Window & { __captureAppLayoutDiagnostics?: () => unknown }).__captureAppLayoutDiagnostics?.() ?? { route: location.pathname }), null, 2));
});

test("employee and commission workspaces follow shared layout standards at release widths", async ({ page }, info) => {
  test.skip(!process.env.EMPLOYEE_E2E || info.project.name !== "desktop", "Uses the isolated desktop employee fixture.");
  test.setTimeout(180_000);
  page.setDefaultTimeout(12_000);
  await signIn(page, "ADMIN");
  const routes = [
    "/employees?q=Test%20Collector",
    "/employees/assignments?day=2024-01-10",
    "/employees/collection-collector?tab=commissions&month=2024-01",
    "/sales/employee-commissions?employee=collection-collector&day=2024-01-10",
    "/employees/commissions/settings",
    "/sales/product-commissions/workbook",
  ];
  for (const route of routes) {
    await openPage(page, route);
    await expect(page.locator("h1").first()).toBeVisible();
    await expect(page.locator("h1")).toHaveCount(1);
    for (const [width, height] of [[320, 844], [390, 844], [768, 900], [1024, 900], [1280, 900], [1366, 768], [1440, 900], [1920, 1080]]) {
      await page.setViewportSize({ width, height });
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    }
  }
  async function reachBottom(locator: Locator, label: string) {
    await page.keyboard.press("End");
    await page.mouse.move(720, Math.min(500, await page.evaluate(() => innerHeight - 24)));
    await page.mouse.wheel(0, 1800);
    await locator.scrollIntoViewIfNeeded();
    await expect(locator).toBeVisible();
    const box = await locator.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.y).toBeGreaterThanOrEqual(0);
    expect(box!.y + box!.height).toBeLessThanOrEqual((await page.evaluate(() => innerHeight)) + 1);
    await page.screenshot({ path: info.outputPath(`premium-bottom-${label}.png`), animations: "disabled", caret: "initial" });
    const layout = await locator.evaluate(element => {
      const ancestors = [];
      for (let node = element; node instanceof HTMLElement; node = node.parentElement!) {
        const style = getComputedStyle(node);
        ancestors.push({ tag: node.tagName.toLowerCase(), role: node.getAttribute("role"), className: String(node.className),
          height: style.height, minHeight: style.minHeight, overflowY: style.overflowY, position: style.position,
          clientHeight: node.clientHeight, scrollHeight: node.scrollHeight, scrollTop: node.scrollTop });
      }
      return { viewport: { width: innerWidth, height: innerHeight }, ancestors };
    });
    await writeFile(info.outputPath(`premium-layout-${label}.json`), JSON.stringify(layout, null, 2));
    await page.keyboard.press("Home");
  }
  await page.setViewportSize({ width: 1366, height: 768 });
  await openPage(page, "/employees/new");
  await reachBottom(page.getByRole("button", { name: "Register employee" }), "registration");
  await page.setViewportSize({ width: 1440, height: 600 });
  await openPage(page, "/employees/collection-collector/edit");
  await reachBottom(page.getByRole("button", { name: "Save employee" }), "employee-edit");
  await openPage(page, "/employees/collection-collector?tab=personal&month=2024-01");
  await reachBottom(page.getByRole("heading", { name: "Employment history" }), "employment-history");
  await openPage(page, "/employees/assignments?day=2024-01-10");
  await reachBottom(page.getByRole("combobox", { name: "Rows per page" }).last(), "assignment-table-footer");
  await page.getByRole("button", { name: "Correct attendance for Test Collector" }).click();
  const attendanceDialog = page.getByRole("dialog", { name: "Correct attendance" });
  await reachBottom(attendanceDialog.getByRole("button", { name: "Save attendance" }), "attendance-dialog");
  await attendanceDialog.getByRole("button", { name: "Close" }).click();
  await page.getByRole("button", { name: "Copy from Date" }).click();
  const copyDialog = page.getByRole("dialog", { name: "Copy assignments" });
  await reachBottom(copyDialog.getByRole("button", { name: "Review copy" }), "copy-dialog");
  await copyDialog.getByRole("button", { name: "Close" }).click();
  await openPage(page, "/employees/commissions/settings");
  await reachBottom(page.getByRole("button", { name: "Save settings" }), "commission-settings");
  await openPage(page, "/sales/product-commissions/workbook");
  await reachBottom(page.getByRole("button", { name: "Confirm update" }), "workbook-update");
  await page.setViewportSize({ width: 390, height: 844 });
  await openPage(page, routes[2]);
  await expect(page.getByRole("button", { name: "Export detailed ledger" })).toBeVisible();
  await shot(page, info, "commission-detailed-ledger-export");
  await page.setViewportSize({ width: 1440, height: 900 });
  await openPage(page, routes[0]);
  const table = page.getByRole("table");
  await expect(table).toBeVisible();
  await expect(table.locator("thead th").first()).toHaveCSS("font-size", "11px");
  await expect(table.locator("thead th").first()).toHaveCSS("font-weight", "600");
  await expect(page.getByText(/Showing 1[–-]1 of 1 records/)).toBeVisible();
  await expect(page.getByText("Page 1 of 1", { exact: true })).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Rows per page" })).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(page.locator(":focus")).toBeVisible();
  await page.getByRole("button", { name: "Switch to dark mode" }).click();
  await expect(page.locator("html")).toHaveClass(/\bdark\b/);
  for (const route of ["/employees/commissions/settings", routes[2], routes[3], routes[5]]) {
    await openPage(page, route);
    await expect(page.locator("html")).toHaveClass(/\bdark\b/);
    await page.setViewportSize({ width: 320, height: 900 });
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
});
