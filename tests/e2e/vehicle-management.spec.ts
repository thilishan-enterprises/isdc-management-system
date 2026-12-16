import { mkdir } from "node:fs/promises";
import path from "node:path";
import pg from "pg";
import { expect, test, type Locator, type Page } from "@playwright/test";

const admin = process.env.RETURNS_E2E_VEHICLE_ADMIN;
const staff = process.env.RETURNS_E2E_VEHICLE_STAFF;
const password = process.env.RETURNS_E2E_VEHICLE_PASSWORD;
const vehicleId = process.env.RETURNS_E2E_VEHICLE_ID;
const employeeId = process.env.RETURNS_E2E_VEHICLE_EMPLOYEE_ID;
const employeeName = process.env.RETURNS_E2E_VEHICLE_EMPLOYEE_NAME;
const reconciliationVehicleId = process.env.RETURNS_E2E_VEHICLE_RECONCILIATION_ID;
const reconciliationVehicleName = process.env.RETURNS_E2E_VEHICLE_RECONCILIATION_NAME;
const assignmentVehicleId = process.env.RETURNS_E2E_VEHICLE_ASSIGNMENT_ID;
const assignmentVehicleName = process.env.RETURNS_E2E_VEHICLE_ASSIGNMENT_NAME;
const financeProductName = process.env.RETURNS_E2E_VEHICLE_FINANCE_PRODUCT_NAME;
const collectionDay = process.env.RETURNS_E2E_VEHICLE_COLLECTION_DAY;
const individualSaleId = process.env.RETURNS_E2E_VEHICLE_INDIVIDUAL_SALE_ID;
const individualBill = process.env.RETURNS_E2E_VEHICLE_INDIVIDUAL_BILL;
const batchSaleAId = process.env.RETURNS_E2E_VEHICLE_BATCH_SALE_A_ID;
const batchBillA = process.env.RETURNS_E2E_VEHICLE_BATCH_BILL_A;
const batchSaleBId = process.env.RETURNS_E2E_VEHICLE_BATCH_SALE_B_ID;
const batchBillB = process.env.RETURNS_E2E_VEHICLE_BATCH_BILL_B;
const databaseUrl = process.env.TEST_DATABASE_URL;
const evidenceDir = path.resolve(process.env.VEHICLE_EVIDENCE_DIR ?? "test-results/vehicle-premium-ui-enhancement");

if (!admin || !staff || !password || !vehicleId || !employeeId || !employeeName || !reconciliationVehicleId || !reconciliationVehicleName || !assignmentVehicleId || !assignmentVehicleName || !financeProductName || !collectionDay || !individualSaleId || !individualBill || !batchSaleAId || !batchBillA || !batchSaleBId || !batchBillB || !databaseUrl) {
  throw new Error("Run Vehicle browser acceptance through the disposable Vehicle review harness.");
}

async function signIn(page: Page, username: string) {
  await page.goto("/login");
  if (username === staff) await page.getByText("Staff", { exact: true }).click();
  await page.getByLabel("Username", { exact: true }).fill(username);
  await page.getByLabel("Password", { exact: true }).fill(password!);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/dashboard/);
}

async function openVehiclesFromSidebar(page: Page) {
  if ((page.viewportSize()?.width ?? 1440) < 768) {
    await page.goto("/vehicles");
    return;
  }
  await page.getByRole("link", { name: "Vehicles" }).click();
}

async function screenshot(page: Page, name: string) {
  await page.locator("[data-sonner-toast]").last().waitFor({ state: "hidden", timeout: 5000 }).catch(() => undefined);
  await mkdir(evidenceDir, { recursive: true });
  await page.screenshot({ path: path.join(evidenceDir, name), fullPage: true, animations: "disabled" });
}

const browserMessages = new WeakMap<Page, { errors: string[]; warnings: string[]; pageErrors: string[]; notFound: string[] }>();
test.beforeEach(async ({ page }) => {
  const messages = { errors: [] as string[], warnings: [] as string[], pageErrors: [] as string[], notFound: [] as string[] };
  browserMessages.set(page, messages);
  page.on("console", message => {
    if (message.type() === "error") messages.errors.push(message.text());
    if (message.type() === "warning") messages.warnings.push(message.text());
  });
  page.on("pageerror", error => messages.pageErrors.push(error.message));
  page.on("response", response => { if (response.status() === 404) messages.notFound.push(response.url()); });
});
test.afterEach(async ({ page }, testInfo) => {
  const messages = browserMessages.get(page) ?? { errors: [], warnings: [], pageErrors: [], notFound: [] };
  await testInfo.attach("browser-console-diagnostics", { body: JSON.stringify(messages, null, 2), contentType: "application/json" });
  if (messages.errors.length || messages.warnings.length || messages.pageErrors.length || messages.notFound.length) console.log(`[browser diagnostics ${testInfo.project.name}] ${JSON.stringify(messages)}`);
  expect(messages.pageErrors, "uncaught browser exceptions").toEqual([]);
});

test("ADMIN completes Vehicle navigation, registration, editing, maintenance and expense workflows", async ({ page }, testInfo) => {
  await signIn(page, admin!);
  await openVehiclesFromSidebar(page);
  await expect(page.getByRole("heading", { name: "Vehicles", level: 1 })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Vehicle Overview" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Register Vehicle" }).first()).toBeVisible();
  await expect(page.getByRole("region", { name: "Vehicle comparison table" })).toBeVisible();
  const comparison = page.getByRole("region", { name: "Vehicle comparison table" });
  await expect(comparison.getByRole("rowheader", { name: "Registration Number" })).toBeVisible();
  await expect(comparison.getByRole("link", { name: "Vehicle Acceptance Opening" })).toBeVisible();
  const mobileProject = testInfo.project.name === "mobile";
  await page.setViewportSize(mobileProject ? { width: 390, height: 844 } : { width: 1366, height: 768 });
  await screenshot(page, `overview-${testInfo.project.name}.png`);
  const statsToggle = page.getByRole("button", { name: "Hide statistics" });
  await statsToggle.click();
  await screenshot(page, `overview-statistics-hidden-${testInfo.project.name}.png`);
  await page.getByRole("button", { name: "Show statistics" }).click();
  await page.getByRole("button", { name: "Filters" }).click();
  await screenshot(page, `overview-filter-popover-${testInfo.project.name}.png`);
  await page.getByRole("combobox", { name: "Inactive vehicles" }).click();
  await page.getByRole("option", { name: "Include inactive", exact: true }).click();
  await expect.poll(() => new URL(page.url()).searchParams.get("inactive")).toBe("1");
  await screenshot(page, `overview-inactive-filter-${testInfo.project.name}.png`);
  await page.getByRole("button", { name: "Reset" }).click();
  await page.keyboard.press("Escape");
  await comparison.evaluate(element => { element.scrollLeft = 0; });
  const monthSelect = page.getByRole("combobox", { name: "Expense and assignment period month" });
  const yearSelect = page.getByRole("combobox", { name: "Expense and assignment period year" });
  await expect(monthSelect).toBeVisible();
  await monthSelect.click();
  await screenshot(page, `overview-month-picker-open-${testInfo.project.name}.png`);
  await page.keyboard.press("Escape");
  const currentPeriod = new URL(page.url()).searchParams.get("month") ?? new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Colombo", year: "numeric", month: "2-digit" }).format(new Date());
  const currentMonth = Number(currentPeriod.slice(5));
  const currentYear = Number(currentPeriod.slice(0, 4));
  const previousMonth = new Date(Date.UTC(currentYear, currentMonth - 2, 1));
  if (previousMonth.getUTCFullYear() !== currentYear) {
    await yearSelect.click();
    await page.getByRole("option", { name: String(previousMonth.getUTCFullYear()), exact: true }).filter({ visible: true }).click();
    await expect.poll(() => new URL(page.url()).searchParams.get("month")).toBe(`${previousMonth.getUTCFullYear()}-${String(currentMonth).padStart(2, "0")}`);
  }
  const monthLabel = new Intl.DateTimeFormat("en", { month: "short", timeZone: "UTC" }).format(previousMonth);
  await monthSelect.click();
  await page.getByRole("option", { name: monthLabel, exact: true }).filter({ visible: true }).click();
  const previousPeriod = `${previousMonth.getUTCFullYear()}-${String(previousMonth.getUTCMonth() + 1).padStart(2, "0")}`;
  await expect.poll(() => new URL(page.url()).searchParams.get("month")).toBe(previousPeriod);
  await screenshot(page, `overview-previous-month-${testInfo.project.name}.png`);
  if (previousMonth.getUTCFullYear() !== currentYear) {
    await yearSelect.click();
    await page.getByRole("option", { name: String(currentYear), exact: true }).filter({ visible: true }).click();
    await expect.poll(() => new URL(page.url()).searchParams.get("month")).toBe(`${currentYear}-${String(previousMonth.getUTCMonth() + 1).padStart(2, "0")}`);
  }
  const currentMonthLabel = new Intl.DateTimeFormat("en", { month: "short", timeZone: "UTC" }).format(new Date(Date.UTC(currentYear, currentMonth - 1, 1)));
  await monthSelect.click();
  await page.getByRole("option", { name: currentMonthLabel, exact: true }).filter({ visible: true }).click();
  const overflow = await comparison.evaluate(element => element.scrollWidth > element.clientWidth);
  expect(overflow).toBe(true);
  await comparison.evaluate(element => { element.scrollLeft = element.scrollWidth; });
  await screenshot(page, `overview-horizontal-${testInfo.project.name}.png`);

  await page.getByRole("link", { name: "Vehicle Directory" }).click();
  await expect(page.getByRole("heading", { name: "Vehicle Directory" })).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "Search records" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Register Vehicle" })).toBeVisible();
  await screenshot(page, `directory-${testInfo.project.name}.png`);
  if (!mobileProject) {
    const fixtureDb = new pg.Client({ connectionString: databaseUrl });
    await fixtureDb.connect();
    try {
      const timestamp = Date.now();
      for (let index = 1; index <= 12; index++) {
        const registration = `UI-${index}-${timestamp}`;
        await fixtureDb.query('INSERT INTO "Vehicle" (id,name,"registrationNumber","registrationNormalized","isActive",version,"createdAt","updatedAt") VALUES ($1,$2,$3,$4,$5,0,NOW(),NOW())', [`ui-review-${index}-${timestamp}`, `Browser Pagination ${index}`, registration, registration.replace(/\s/g, "").toUpperCase(), index !== 12]);
      }
    } finally { await fixtureDb.end(); }
    await page.goto("/vehicles/directory?size=10");
    await expect(page.getByText("Page 1 of 2", { exact: true })).toBeVisible();
    await screenshot(page, "directory-page-1-desktop.png");
    await page.getByRole("link", { name: "Next page" }).click();
    await expect(page.getByText("Page 2 of 2", { exact: true })).toBeVisible();
    await screenshot(page, "directory-page-2-desktop.png");
    await page.goto("/vehicles/directory?status=INACTIVE");
    await expect(page.getByRole("link", { name: /Browser Pagination 12/ })).toBeVisible();
    await screenshot(page, "directory-filtered-desktop.png");
    await page.getByRole("textbox", { name: "Search records" }).fill("Browser Pagination 12");
    await expect.poll(() => new URL(page.url()).searchParams.get("q")).toBe("Browser Pagination 12");
    await expect(page.getByRole("link", { name: /Browser Pagination 12/ })).toBeVisible();
    await screenshot(page, "directory-search-desktop.png");
  }

  await page.getByRole("link", { name: "Register Vehicle" }).first().click();
  await expect(page.getByRole("heading", { name: "Register Vehicle" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Vehicles", level: 1 })).toBeVisible();
  await screenshot(page, `register-form-${testInfo.project.name}.png`);
  const suffix = `${Date.now()}-${Math.floor(Math.random() * 100000)}`;
  const registeredName = `Browser Vehicle ${testInfo.project.name} ${suffix}`;
  const registration = `VH-${suffix}`;
  await page.getByLabel("Vehicle name").fill(registeredName);
  await page.getByLabel("Registration number").fill(registration);
  await page.getByRole("button", { name: "Register Vehicle" }).last().click();
  await expect(page.getByRole("heading", { name: registeredName })).toBeVisible();
  await expect(page.getByRole("region", { name: "Vehicle identity and actions" })).toContainText(registration);
  await screenshot(page, `vehicle-details-${testInfo.project.name}.png`);
    await expect(page.getByRole("heading", { name: "Driver History" })).toBeVisible();
    const detailTabs = page.getByRole("navigation", { name: "Vehicle details" });
    await detailTabs.getByRole("link", { name: "Information" }).click();
    await expect(page.getByRole("heading", { name: "Vehicle Information" })).toBeVisible();
    await expect(page.getByText("Vehicle registered", { exact: true }).first()).toBeVisible();
    await screenshot(page, `vehicle-information-${testInfo.project.name}.png`);

  await page.getByRole("button", { name: "Edit Vehicle" }).click();
  const editDialog = page.getByRole("dialog");
  await editDialog.getByLabel("Vehicle name").fill(`${registeredName} edited`);
    await editDialog.getByRole("button", { name: "Save Changes" }).click();
  await expect(page.getByRole("heading", { name: `${registeredName} edited` })).toBeVisible();
  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    const edited = await client.query('SELECT id,name,"registrationNumber" FROM "Vehicle" WHERE "registrationNormalized"=$1', [registration.replace(/\s/g, "").toUpperCase()]);
    expect(edited.rows).toHaveLength(1);
    expect(edited.rows[0]).toMatchObject({ id: expect.any(String), name: `${registeredName} edited`, registrationNumber: registration });
    const createdVehicleId = edited.rows[0].id as string;
    await detailTabs.getByRole("link", { name: "Maintenance" }).click();
    await expect(page.getByRole("heading", { name: "Maintenance History" })).toBeVisible();
    await page.goBack();
    await expect(page.getByRole("heading", { name: "Vehicle Information" })).toBeVisible();
    await page.goForward();
    await expect(page.getByRole("heading", { name: "Maintenance History" })).toBeVisible();
    await screenshot(page, `maintenance-section-${testInfo.project.name}.png`);

    await page.setViewportSize(mobileProject ? { width: 390, height: 620 } : { width: 1366, height: 600 });
    await page.getByRole("button", { name: "Record Maintenance" }).click();
    const maintenance = page.getByRole("dialog");
    await expect(maintenance.getByRole("button", { name: "Record Maintenance" })).toBeInViewport();
    await screenshot(page, `maintenance-dialog-short-${testInfo.project.name}.png`);
    await maintenance.locator("#maintenance-date").click();
    await screenshot(page, `maintenance-calendar-open-${testInfo.project.name}.png`);
    await maintenance.getByRole("textbox", { name: "Date (YYYY-MM-DD)" }).fill("2026-11-22");
    await maintenance.getByRole("button", { name: "Set date" }).click();
    const serviceDescription = `Browser acceptance service ${testInfo.project.name}`;
    await maintenance.getByLabel("Description").fill(serviceDescription);
    await maintenance.getByLabel("Cost (LKR)").fill("1250.00");
    await expect(maintenance.getByText("2027-02-22")).toBeVisible();
    await screenshot(page, `maintenance-calculation-${testInfo.project.name}.png`);
    await maintenance.getByRole("button", { name: "Record Maintenance" }).click();
    await expect(page.getByRole("cell", { name: serviceDescription, exact: true })).toBeVisible();
    const savedMaintenance = await client.query('SELECT "vehicleId",cost::text,"scheduledNextDate"::text FROM "VehicleMaintenance" WHERE "vehicleId"=$1 AND description=$2', [createdVehicleId, serviceDescription]);
    expect(savedMaintenance.rows).toEqual([{ vehicleId: createdVehicleId, cost: "1250.00", scheduledNextDate: "2027-02-22" }]);
    await screenshot(page, `maintenance-history-${testInfo.project.name}.png`);

    const maintenanceCountBeforeSchedule = (await client.query('SELECT count(*)::int AS n FROM "VehicleMaintenance" WHERE "vehicleId"=$1', [createdVehicleId])).rows[0].n;
    await page.getByRole("button", { name: "Schedule service" }).click();
    const schedule = page.getByRole("dialog");
    await schedule.locator("#reschedule-date").click();
    await schedule.getByRole("textbox", { name: "Date (YYYY-MM-DD)" }).fill("2027-06-30");
    await schedule.getByRole("button", { name: "Set date" }).click();
    await schedule.getByLabel("Reason for schedule change").fill("Browser acceptance reschedule after service planning");
    await screenshot(page, `maintenance-reschedule-form-${testInfo.project.name}.png`);
    await schedule.getByRole("button", { name: "Save Schedule" }).click();
    await expect(page.getByRole("region", { name: "Vehicle summary" }).getByText("30 Jun 2027", { exact: true })).toBeVisible();
    const scheduled = await client.query('SELECT to_char(v."lastMaintenanceDate",\'YYYY-MM-DD\') AS "lastMaintenanceDate",v."nextMaintenanceDate"::text,(SELECT count(*)::int FROM "VehicleMaintenance" m WHERE m."vehicleId"=v.id) AS maintenance_count,(SELECT count(*)::int FROM "VehicleMaintenanceSchedule" s WHERE s."vehicleId"=v.id AND s.reason LIKE \'%reschedule after service planning%\') AS schedule_evidence FROM "Vehicle" v WHERE v.id=$1', [createdVehicleId]);
    expect(scheduled.rows[0]).toMatchObject({ lastMaintenanceDate: "2026-11-22", nextMaintenanceDate: "2027-06-30", maintenance_count: maintenanceCountBeforeSchedule, schedule_evidence: 1 });
    await screenshot(page, `maintenance-rescheduled-${testInfo.project.name}.png`);

    await page.getByRole("link", { name: "Expenses" }).click();
    await screenshot(page, `expenses-section-${testInfo.project.name}.png`);
    await page.getByRole("button", { name: /Record Expense/ }).click();
    const expense = page.getByRole("dialog");
    const fuelDescription = `Browser acceptance fuel ${testInfo.project.name}`;
    await expense.getByLabel("Amount (LKR)").fill("500.00");
    await expense.getByLabel("Description").fill(fuelDescription);
    await screenshot(page, `expense-form-${testInfo.project.name}.png`);
    await expense.getByRole("button", { name: "Record Expense" }).click();
    await expect(page.getByRole("cell", { name: fuelDescription, exact: true })).toBeVisible();
    expect((await client.query('SELECT amount::text FROM "VehicleExpense" WHERE "vehicleId"=$1 AND description=$2', [createdVehicleId, fuelDescription])).rows).toEqual([{ amount: "500.00" }]);
    await screenshot(page, `expense-history-${testInfo.project.name}.png`);

    await page.getByRole("link", { name: "Driver History" }).click();
    await screenshot(page, `driver-history-section-${testInfo.project.name}.png`);
    await page.getByRole("button", { name: "Assign Driver" }).click();
    const driverDialog = page.getByRole("dialog");
    await driverDialog.getByRole("combobox", { name: /Employee: Select employee/ }).click();
    await page.getByRole("combobox", { name: "Search employees" }).fill(employeeName!);
    await page.getByRole("option", { name: employeeName!, exact: true }).click();
    await expect(driverDialog.getByText(/Assignment preview/)).toBeVisible();
    await expect(driverDialog.getByText(/configured commission rules|daily Driver duty already exists/)).toBeVisible();
    await screenshot(page, `driver-assignment-${testInfo.project.name}.png`);
    await driverDialog.getByRole("button", { name: "Assign Driver" }).click();
    await expect(page.getByRole("heading", { name: "Driver History" })).toBeVisible();
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Colombo" }).format(new Date());
    expect((await client.query('SELECT count(*)::int AS n FROM "VehicleDriverDay" WHERE "vehicleId"=$1 AND "employeeId"=$2 AND day=$3 AND "isActive"', [createdVehicleId, employeeId, today])).rows[0].n).toBe(1);
    expect((await client.query('SELECT count(*)::int AS n FROM "EmployeeDriverDay" WHERE "employeeId"=$1 AND day=$2 AND assigned', [employeeId, today])).rows[0].n).toBe(1);
    await screenshot(page, `driver-history-${testInfo.project.name}.png`);
  } finally {
    await client.end();
  }

  await page.evaluate(() => localStorage.setItem("theme", "dark"));
  await page.reload();
  await expect(page.getByRole("heading", { name: `${registeredName} edited` })).toBeVisible();
  await screenshot(page, `details-dark-${testInfo.project.name}.png`);
  if (mobileProject) {
    await page.setViewportSize({ width: 320, height: 780 });
    await page.reload();
    await expect(page.getByRole("heading", { name: `${registeredName} edited` })).toBeVisible();
    await screenshot(page, "details-320-mobile.png");
  } else {
    for (const viewport of [{ width: 768, height: 900 }, { width: 1440, height: 600 }, { width: 1920, height: 1080 }]) {
      await page.setViewportSize(viewport);
      await page.reload();
      await expect(page.getByRole("heading", { name: `${registeredName} edited` })).toBeVisible();
      const pageOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
      expect(pageOverflow).toBe(false);
      if (viewport.width === 1440) await screenshot(page, "details-1440x600-desktop.png");
    }
  }
});

test("ADMIN uses persistent single and multiple Vehicle Directory selection safely", async ({ page }, testInfo) => {
  await signIn(page, admin!);
  await page.evaluate(() => localStorage.removeItem("vehicle-directory-selection"));
  const fixtureDb = new pg.Client({ connectionString: databaseUrl });
  await fixtureDb.connect();
  const suffix = `${Date.now()}-${Math.floor(Math.random() * 100000)}`;
  const query = `Final Selection ${suffix}`;
  const ids: string[] = [];
  try {
    for (let index = 1; index <= 12; index++) {
      const id = `vfsel-${suffix}-${index}`;
      ids.push(id);
      const registration = `FS-${suffix}-${index}`;
      await fixtureDb.query('INSERT INTO "Vehicle" (id,name,"registrationNumber","registrationNormalized","isActive",version,"createdAt","updatedAt") VALUES ($1,$2,$3,$4,true,0,NOW(),NOW())', [id, `${query} ${String(index).padStart(2, "0")}`, registration, registration.replace(/\s/g, "").toUpperCase()]);
    }
  } finally { await fixtureDb.end(); }

  await page.goto(`/vehicles/directory?q=${encodeURIComponent(query)}&size=10`);
  await expect(page.getByRole("heading", { name: "Vehicle Directory" })).toHaveCount(0);
  const rowCheckbox = (id: string) => page.getByRole("checkbox", { name: `Select row ${id}`, exact: true });
  await rowCheckbox(ids[0]).check();
  const selected = page.getByRole("region", { name: "Selected record actions" });
  await expect(selected).toContainText("1 selected");
  await expect(selected.getByRole("link", { name: "View vehicle" })).toBeVisible();
  await expect(selected.getByRole("button", { name: "Edit" })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Search records" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Filters" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Register Vehicle" })).toBeVisible();
  const headerCheckbox = page.getByRole("checkbox", { name: "Select all rows on this page" });
  await expect.poll(() => headerCheckbox.evaluate(element => (element as HTMLInputElement).indeterminate)).toBe(true);
  await screenshot(page, `directory-single-selection-${testInfo.project.name}.png`);
  await page.getByRole("button", { name: "Filters" }).click();
  await expect(page.getByRole("combobox", { name: "Vehicle status" })).toBeVisible();
  await screenshot(page, `directory-filters-while-selected-${testInfo.project.name}.png`);
  await page.getByRole("combobox", { name: "Vehicle status" }).click();
  await page.getByRole("option", { name: "All vehicles", exact: true }).filter({ visible: true }).last().click();
  await expect.poll(() => new URL(page.url()).searchParams.get("status")).toBe("ALL_VEHICLES");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("region", { name: "Selected record actions" })).toContainText("1 selected");
  await page.getByRole("button", { name: "Clear All", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Search records" })).toHaveValue(query);
  await expect(page.getByRole("region", { name: "Selected record actions" })).toContainText("1 selected");

  await selected.getByRole("link", { name: "View vehicle" }).click();
  await expect(page.getByRole("heading", { name: `${query} 01`, level: 2 })).toBeVisible();
  await screenshot(page, `directory-selection-view-${testInfo.project.name}.png`);
  await page.getByRole("region", { name: "Vehicle identity and actions" }).getByRole("link", { name: "Vehicle Directory" }).click();
  await expect(page.getByRole("region", { name: "Selected record actions" })).toContainText("1 selected");
  await page.getByRole("region", { name: "Selected record actions" }).getByRole("button", { name: "Edit" }).click();
  const edit = page.getByRole("dialog");
  await expect(edit.getByRole("heading", { name: "Edit Vehicle" })).toBeVisible();
  await screenshot(page, `directory-selection-edit-${testInfo.project.name}.png`);
  await edit.getByRole("button", { name: "Close" }).click();

  await rowCheckbox(ids[1]).check();
  await expect(selected).toContainText("2 selected");
  await expect(selected.getByRole("link", { name: "View vehicle" })).toHaveCount(0);
  await expect(selected.getByRole("button", { name: "Edit" })).toHaveCount(0);
  await screenshot(page, `directory-multiple-selection-${testInfo.project.name}.png`);
  await page.getByRole("link", { name: "Next page" }).click();
  await expect(page.getByText("Page 2 of 2", { exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Selected record actions" })).toContainText("2 selected");
  await screenshot(page, `directory-selection-page-2-${testInfo.project.name}.png`);
  await rowCheckbox(ids[10]).check();
  await expect(page.getByRole("region", { name: "Selected record actions" })).toContainText("3 selected");
  await page.getByRole("link", { name: "Previous page" }).click();
  await expect(page.getByText("Page 1 of 2", { exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Selected record actions" })).toContainText("3 selected");
  await page.reload();
  await expect(page.getByRole("region", { name: "Selected record actions" })).toContainText("3 selected");
  await screenshot(page, `directory-selection-restored-${testInfo.project.name}.png`);
  await page.getByRole("button", { name: "Clear all selected records" }).click();
  await expect(page.getByRole("region", { name: "Selected record actions" })).toHaveCount(0);
  await expect(headerCheckbox).not.toBeChecked();

  await rowCheckbox(ids[0]).check();
  const selectionActions = page.getByRole("region", { name: "Selected record actions" });
  await selectionActions.getByRole("button", { name: /Deactivate/ }).click();
  let confirmation = page.getByRole("alertdialog");
  await confirmation.getByLabel("Reason").fill("Browser acceptance lifecycle verification");
  await screenshot(page, `directory-deactivate-confirmation-${testInfo.project.name}.png`);
  await confirmation.getByRole("button", { name: "Deactivate", exact: true }).click();
  await expect(page.getByRole("region", { name: "Selected record actions" }).getByRole("button", { name: /Reactivate/ })).toBeVisible();
  await screenshot(page, `directory-reactivate-context-${testInfo.project.name}.png`);
  await page.getByRole("region", { name: "Selected record actions" }).getByRole("button", { name: /Reactivate/ }).click();
  confirmation = page.getByRole("alertdialog");
  await confirmation.getByLabel("Reason").fill("Browser acceptance lifecycle restoration");
  await confirmation.getByRole("button", { name: "Reactivate", exact: true }).click();
  await expect(page.getByRole("region", { name: "Selected record actions" }).getByRole("button", { name: /Deactivate/ })).toBeVisible();
  const verifyDb = new pg.Client({ connectionString: databaseUrl });
  await verifyDb.connect();
  try {
    const result = await verifyDb.query('SELECT "isActive" FROM "Vehicle" WHERE id=$1', [ids[0]]);
    expect(result.rows).toEqual([{ isActive: true }]);
  } finally { await verifyDb.end(); }
  await page.getByRole("button", { name: "Clear all selected records" }).click();
});

test("STAFF can review Vehicle overview, directory, details and histories", async ({ page }, testInfo) => {
  await signIn(page, staff!);
  await openVehiclesFromSidebar(page);
  await expect(page.getByRole("heading", { name: "Vehicles", level: 1 })).toBeVisible();
  await expect(page.getByRole("link", { name: "Vehicle Acceptance Opening" })).toBeVisible();
  await page.getByRole("navigation", { name: "Vehicles" }).getByRole("link", { name: "Vehicle Directory" }).click();
  await expect(page.getByRole("heading", { name: "Vehicle Directory" })).toHaveCount(0);
  await page.getByRole("checkbox", { name: /^Select row / }).first().check();
  const staffActions = page.getByRole("region", { name: "Selected record actions" });
  await expect(staffActions.getByRole("link", { name: "View vehicle" })).toBeVisible();
  await expect(staffActions.getByRole("button", { name: "Edit" })).toBeVisible();
  await expect(staffActions.getByRole("button", { name: /Deactivate/ })).toBeVisible();
  await screenshot(page, `staff-directory-selection-${testInfo.project.name}.png`);
  await page.getByRole("button", { name: "Clear all selected records" }).click();
  await page.getByRole("navigation", { name: "Vehicles" }).getByRole("link", { name: "Overview" }).click();
  await page.getByRole("link", { name: "Vehicle Acceptance Opening" }).click();
  await expect(page.getByRole("heading", { name: "Vehicle Acceptance Opening" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Driver History" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Driver History" })).toBeVisible();
  await screenshot(page, `staff-details-${testInfo.project.name}.png`);
  await page.goto(`/vehicles/${reconciliationVehicleId}?section=expenses&month=2026-11`);
  await expect(page.getByRole("heading", { name: reconciliationVehicleName! })).toBeVisible();
  await expect(page.getByText("LKR 25,000.00", { exact: true }).first()).toBeVisible();
  await expect(page.getByRole("cell", { name: "Individual Collection expense" })).toBeVisible();
  await screenshot(page, `reconciled-financial-details-${testInfo.project.name}.png`);
  await page.goto("/vehicles?month=2026-11");
  const overview = page.getByRole("region", { name: "Vehicle comparison table" });
  const rowWithHeader = (name: string) => overview.getByRole("row").filter({ has: page.getByRole("rowheader", { name }) });
  const fuelRow = rowWithHeader("Fuel Expenses");
  const maintenanceRow = rowWithHeader("Maintenance Costs");
  const totalRow = rowWithHeader("Total Recorded Expenses");
  await expect(fuelRow).toContainText("6,000.00");
  await expect(maintenanceRow).toContainText("18,500.00");
  await expect(totalRow).toContainText("25,000.00");
  await screenshot(page, `reconciled-overview-${testInfo.project.name}.png`);
});

test("ADMIN adds and removes an Employee Daily Assignment vehicle without changing Driver earnings", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "Run the posting workflow once in the desktop project.");
  await signIn(page, admin!);
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Colombo" }).format(new Date());
  await page.goto(`/employees/assignments?day=${today}&employee=${employeeId}`);
  await expect(page.getByRole("heading", { name: "Add assignment" })).toBeVisible();
  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    const before = await client.query('SELECT assigned,amount::text FROM "EmployeeDriverDay" WHERE "employeeId"=$1 AND day=$2', [employeeId, today]);
    expect(before.rows).toHaveLength(1);
    expect(before.rows[0].assigned).toBe(true);
    const selector = page.getByRole("combobox", { name: "Vehicle" });
    await selector.click();
    await page.getByRole("combobox", { name: "Search vehicles" }).fill(assignmentVehicleName!);
    await page.getByRole("option", { name: new RegExp(assignmentVehicleName!, "i") }).click();
    await screenshot(page, "employee-assignment-multiple-vehicles-desktop.png");
    await page.getByRole("button", { name: "Add Assignments" }).click();
    await expect.poll(async () => (await client.query('SELECT count(*)::int AS n FROM "VehicleDriverDay" WHERE "employeeId"=$1 AND "vehicleId"=$2 AND day=$3 AND "isActive"', [employeeId, assignmentVehicleId, today])).rows[0].n).toBe(1);
    const dutyAfterAdd = await client.query('SELECT assigned,amount::text FROM "EmployeeDriverDay" WHERE "employeeId"=$1 AND day=$2', [employeeId, today]);
    expect(dutyAfterAdd.rows).toEqual(before.rows);

    await page.getByRole("group", { name: "Assigned duties" }).getByRole("button", { name: "Remove association" }).last().click();
    await page.getByLabel("Reason for removing vehicle association").fill("Browser acceptance association removal");
    await screenshot(page, "employee-assignment-removal-desktop.png");
    await page.getByRole("button", { name: "Add Assignments" }).click();
    await expect.poll(async () => (await client.query('SELECT count(*)::int AS n FROM "VehicleDriverDay" WHERE "employeeId"=$1 AND "vehicleId"=$2 AND day=$3 AND "isActive"', [employeeId, assignmentVehicleId, today])).rows[0].n).toBe(0);
    const dutyAfterRemoval = await client.query('SELECT assigned,amount::text FROM "EmployeeDriverDay" WHERE "employeeId"=$1 AND day=$2', [employeeId, today]);
    expect(dutyAfterRemoval.rows).toEqual(before.rows);
  } finally {
    await client.end();
  }
});

test("ADMIN submits a Sale with Driver duty and a selected vehicle", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "Run the financial submission once in the desktop project.");
  await signIn(page, admin!);
  await page.goto("/sales/new");
  const suffix = `${Date.now()}`;
  const bill = String(1000 + Number(suffix.slice(-3))).padStart(4, "0");
  await page.getByLabel("Bill Number").fill(bill);
  await page.getByLabel("Customer Name").fill(`Browser Vehicle Customer ${suffix}`);
  await page.getByLabel("Address").fill("Vehicle acceptance browser address");
  await page.getByLabel("NIC Number").fill(String(700000000000 + Number(suffix.slice(-6))));
  await page.getByLabel("Primary Mobile").fill(`071${String(suffix.slice(-7)).padStart(7, "0")}`);
  await page.getByRole("button", { name: "Check Record" }).click();
  await expect(page.getByRole("status").filter({ hasText: "No matching customer records found" })).toBeVisible();

  const product = page.getByRole("combobox", { name: "Product" });
  await product.click();
  await page.getByRole("combobox", { name: "Search products" }).fill(financeProductName!);
  await page.getByRole("option", { name: financeProductName!, exact: true }).click();
  await page.getByRole("button", { name: "Add product" }).click();
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Colombo" }).format(new Date());
  for (const id of ["saleDate", "firstInstallmentDate"]) {
    await page.locator(`#${id}`).click();
    await page.getByRole("textbox", { name: "Date (YYYY-MM-DD)" }).last().fill(today);
    await page.getByRole("button", { name: "Set date" }).last().click();
  }
  await page.getByLabel("Monthly Installment (LKR)").fill("1000");
  await page.getByLabel("Salesman").click();
  await page.getByRole("option", { name: employeeName!, exact: true }).click();
  const driverChoice = page.getByRole("checkbox", { name: "Also assign Driver duty for this date" });
  if (await driverChoice.isVisible().catch(() => false)) await driverChoice.check();
  await page.getByRole("combobox", { name: /^Vehicle:/ }).click();
  await page.getByRole("combobox", { name: "Search vehicles" }).fill(reconciliationVehicleName!);
  await page.getByRole("option", { name: new RegExp(reconciliationVehicleName!, "i") }).click();
  await screenshot(page, "sale-vehicle-submission-desktop.png");
  await page.getByRole("button", { name: "Register sale" }).click();
  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    await expect.poll(async () => (await client.query('SELECT count(*)::int AS n FROM "Sale" WHERE "billNumber"=$1', [bill])).rows[0].n).toBe(1);
    const sale = await client.query('SELECT id,"salesEmployeeId","saleDate"::date::text FROM "Sale" WHERE "billNumber"=$1', [bill]);
    expect(sale.rows[0].salesEmployeeId).toBe(employeeId);
    expect((await client.query('SELECT count(*)::int AS n FROM "VehicleDriverSource" WHERE "sourceType"=\'SALES\' AND "sourceId"=$1 AND "vehicleDayId" IN (SELECT id FROM "VehicleDriverDay" WHERE "vehicleId"=$2 AND "employeeId"=$3 AND day=$4)', [sale.rows[0].id, reconciliationVehicleId, employeeId, today])).rows[0].n).toBe(1);
    expect((await client.query('SELECT count(*)::int AS n FROM "EmployeeDriverDay" WHERE "employeeId"=$1 AND day=$2 AND assigned', [employeeId, today])).rows[0].n).toBe(1);
    expect((await client.query('SELECT amount::text FROM "EmployeeDriverDay" WHERE "employeeId"=$1 AND day=$2 AND assigned', [employeeId, today])).rows[0].amount).toBe("2050.00");
    await screenshot(page, "sale-vehicle-submitted-desktop.png");
  } finally { await client.end(); }
});

test("ADMIN posts vehicle-linked Individual and Batch Collections with fuel expenses", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "Run the financial submission once in the desktop project.");
  await signIn(page, admin!);
  const chooseVehicle = async (combobox: Locator) => {
    await combobox.click();
    await page.getByRole("combobox", { name: "Search vehicles" }).fill(reconciliationVehicleName!);
    await page.getByRole("option", { name: new RegExp(reconciliationVehicleName!, "i") }).click();
  };
  const chooseCollectorAndVehicle = async () => {
    await page.locator("#collection-employee").click();
    await page.getByRole("option", { name: employeeName!, exact: true }).click();
    await chooseVehicle(page.getByRole("combobox", { name: /^Vehicle:/ }));
  };
  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    await page.goto(`/collections?mode=record&record=${encodeURIComponent(individualSaleId!)}`);
    await chooseCollectorAndVehicle();
    const individualExpense = page.locator("details").filter({ hasText: "Collection expense" });
    await individualExpense.getByText("Collection expense", { exact: true }).click();
    await individualExpense.getByLabel("Collection expense (LKR)").fill("100");
    await individualExpense.getByLabel("Expense description").fill("Browser individual vehicle fuel");
    await individualExpense.getByRole("combobox").first().click();
    await page.getByRole("option", { name: "Fuel", exact: true }).click();
    await chooseVehicle(individualExpense.getByRole("combobox", { name: /^Expense vehicle/ }));
    await page.locator("#collection-amount").fill("500");
    await expect(page.getByText("Net collection LKR 400.00 · Commission (10.00%) LKR 40.00")).toBeVisible();
    await page.getByRole("button", { name: "Review Collection" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Confirm & Save Collection" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Collection recorded" })).toBeVisible();
    const individual = await client.query('SELECT p.amount::text,p."collectionExpense"::text,p."collectionExpenseType",p."collectionExpenseVehicleId",p."commissionAmount"::text FROM "Payment" p WHERE p."saleId"=$1', [individualSaleId]);
    expect(individual.rows).toEqual([{ amount: "500.00", collectionExpense: "100.00", collectionExpenseType: "FUEL", collectionExpenseVehicleId: reconciliationVehicleId, commissionAmount: "40.00" }]);
    expect((await client.query('SELECT count(*)::int AS n FROM "VehicleDriverDay" WHERE "employeeId"=$1 AND "vehicleId"=$2 AND day=$3 AND "isActive"', [employeeId, reconciliationVehicleId, collectionDay])).rows[0].n).toBe(1);
    expect((await client.query('SELECT count(*)::int AS n FROM "VehicleDriverSource" WHERE "sourceType"=\'COLLECTION\' AND "sourceId" IN (SELECT "collectionBatchId" FROM "Payment" WHERE "saleId"=$1)', [individualSaleId])).rows[0].n).toBe(1);
    await screenshot(page, "individual-collection-vehicle-success-desktop.png");

    await page.goto("/collections/batch");
    await chooseCollectorAndVehicle();
    const beforeBatchOutstanding = await client.query(`SELECT s.id,
      s."totalAmount"-s."advancePayment"-COALESCE(sum(p.amount) FILTER (WHERE p.status='POSTED'),0) AS outstanding
      FROM "Sale" s LEFT JOIN "Payment" p ON p."saleId"=s.id WHERE s.id=ANY($1::text[])
      GROUP BY s.id`, [[batchSaleAId, batchSaleBId]]);
    const outstandingBySale = new Map(beforeBatchOutstanding.rows.map(row => [row.id, Number(row.outstanding)]));
    const shared = page.locator("details").filter({ hasText: "Shared batch expense" });
    await shared.getByText("Shared batch expense", { exact: true }).click();
    await shared.getByLabel("Shared batch expense (LKR)").fill("100");
    await shared.getByLabel("Expense description").fill("Browser shared vehicle fuel");
    await shared.getByRole("combobox").first().click();
    await page.getByRole("option", { name: "Fuel", exact: true }).click();
    await chooseVehicle(shared.getByRole("combobox", { name: /^Expense vehicle/ }));
    const workspaceBox = await page.getByTestId("collection-entry-workspace").boundingBox();
    const sharedExpenseBox = await page.getByTestId("shared-batch-expenses").boundingBox();
    expect(workspaceBox).not.toBeNull();
    expect(sharedExpenseBox).not.toBeNull();
    expect(sharedExpenseBox!.y).toBeGreaterThanOrEqual(workspaceBox!.y + workspaceBox!.height);
    for (const [index, billNumber] of [batchBillA!, batchBillB!].entries()) {
      await page.getByPlaceholder("Bill number, name, NIC or mobile").fill(billNumber);
      await page.getByRole("option", { name: new RegExp(`Bill ${billNumber}`) }).click();
      if (index === 0) {
        await expect(page.getByLabel("Collection expense (LKR)")).toHaveCount(0);
      }
      await page.locator("#collection-amount").fill("500");
      await page.getByRole("button", { name: "Add to Batch" }).click();
      await expect(page.getByRole("status")).toContainText(`Bill ${billNumber} added`);
    }
    await screenshot(page, "batch-collection-vehicle-review-desktop.png");
    await page.getByRole("button", { name: "Review Batch" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Confirm & Save Batch" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Batch recorded" })).toBeVisible();
    const batch = await client.query(`SELECT b.id,b."sharedExpenseVehicleId",cc.gross::text,cc."entryExpenses"::text,cc."sharedExpense"::text,cc.net::text,cc.amount::text,
      (SELECT count(*)::int FROM "Payment" p WHERE p."collectionBatchId"=b.id) AS payments,
      (SELECT sum(p."collectionExpense")::text FROM "Payment" p WHERE p."collectionBatchId"=b.id) AS payment_expenses
      FROM "CollectionBatch" b JOIN "EmployeeCollectionCommission" cc ON cc."batchId"=b.id
      WHERE b.id=(SELECT "collectionBatchId" FROM "Payment" WHERE "saleId"=$1 LIMIT 1)`, [batchSaleAId]);
    expect(batch.rows[0]).toMatchObject({ sharedExpenseVehicleId: reconciliationVehicleId, gross: "1000.00", entryExpenses: "0.00", sharedExpense: "100.00", net: "900.00", amount: "90.00", payments: 2, payment_expenses: "0.00" });
    const afterBatchOutstanding = await client.query(`SELECT s.id,
      s."totalAmount"-s."advancePayment"-COALESCE(sum(p.amount) FILTER (WHERE p.status='POSTED'),0) AS outstanding
      FROM "Sale" s LEFT JOIN "Payment" p ON p."saleId"=s.id WHERE s.id=ANY($1::text[])
      GROUP BY s.id`, [[batchSaleAId, batchSaleBId]]);
    for (const row of afterBatchOutstanding.rows) {
      expect(Number(row.outstanding)).toBe(outstandingBySale.get(row.id)! - 500);
    }
    expect((await client.query('SELECT count(*)::int AS n FROM "VehicleDriverDay" WHERE "employeeId"=$1 AND "vehicleId"=$2 AND day=$3 AND "isActive"', [employeeId, reconciliationVehicleId, collectionDay])).rows[0].n).toBe(1);
    expect((await client.query('SELECT count(*)::int AS n FROM "VehicleDriverSource" WHERE "sourceType"=\'BATCH\' AND "sourceId"=$1', [batch.rows[0].id])).rows[0].n).toBe(1);
    expect((await client.query('SELECT count(*)::int AS n FROM "EmployeeDriverDay" WHERE "employeeId"=$1 AND day=$2 AND assigned AND amount=2050', [employeeId, collectionDay])).rows[0].n).toBe(1);
    await screenshot(page, "batch-collection-vehicle-success-desktop.png");
  } finally { await client.end(); }
});
