import { mkdir } from "node:fs/promises";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";

const admin = process.env.RETURNS_E2E_VEHICLE_ADMIN!;
const staff = process.env.RETURNS_E2E_VEHICLE_STAFF!;
const password = process.env.RETURNS_E2E_VEHICLE_PASSWORD!;
const vehicleId = process.env.RETURNS_E2E_VEHICLE_DEV_ID!;
const evidenceDir = path.resolve(process.env.VEHICLE_EVIDENCE_DIR ?? ".vehicle-premium-dev-evidence");

async function signIn(page: Page, username: string) {
  await page.goto("/login");
  if (username === staff) await page.getByText("Staff", { exact: true }).click();
  await page.getByLabel("Username", { exact: true }).fill(username);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/dashboard/);
}

async function screenshot(page: Page, name: string) {
  await page.locator("[data-sonner-toast]").last().waitFor({ state: "hidden", timeout: 5000 }).catch(() => undefined);
  await mkdir(evidenceDir, { recursive: true });
  const project = test.info().project.name;
  await page.screenshot({ path: path.join(evidenceDir, `${project}-${name}`), fullPage: true, animations: "disabled", style: "nextjs-portal { display: none !important; }" });
}

test("ADMIN reviews Vehicle screens and dialogs in the Turbopack development server", async ({ page }) => {
  const errors: string[] = [];
  const warnings: string[] = [];
  const pageErrors: string[] = [];
  page.on("console", message => {
    if (message.type() === "error") errors.push(message.text());
    if (message.type() === "warning") warnings.push(message.text());
  });
  page.on("pageerror", error => pageErrors.push(error.message));

  await signIn(page, admin);
  if ((page.viewportSize()?.width ?? 1440) < 768) await page.goto("/vehicles");
  else await page.getByRole("link", { name: "Vehicles" }).click();
  await expect(page.getByRole("heading", { name: "Vehicles", level: 1 })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Vehicle Overview" })).toHaveCount(0);
  await screenshot(page, "dev-overview.png");
  await page.getByRole("button", { name: "Filters" }).click();
  await expect(page.getByRole("combobox", { name: "Inactive vehicles" })).toBeVisible();
  await screenshot(page, "dev-overview-filter-popover.png");
  await page.keyboard.press("Escape");
  await page.getByRole("combobox", { name: "Expense and assignment period month" }).click();
  await expect(page.getByRole("option", { name: "Dec", exact: true })).toBeVisible();
  await screenshot(page, "dev-overview-month-picker-open.png");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Hide statistics" }).click();
  await screenshot(page, "dev-overview-statistics-hidden.png");
  await page.getByRole("button", { name: "Show statistics" }).click();
  await page.getByRole("navigation", { name: "Vehicles" }).getByRole("link", { name: "Vehicle Directory" }).click();
  await expect(page.getByRole("heading", { name: "Vehicle Directory" })).toHaveCount(0);
  await screenshot(page, "dev-directory.png");
  const rowSelections = page.getByRole("checkbox", { name: /^Select row / });
  await rowSelections.nth(0).check();
  const selection = page.getByRole("region", { name: "Selected record actions" });
  await expect(selection).toContainText("1 selected");
  await expect(selection.getByRole("link", { name: "View vehicle" })).toBeVisible();
  await expect(selection.getByRole("button", { name: "Edit" })).toBeVisible();
  await screenshot(page, "dev-directory-single-selection.png");
  await page.getByRole("button", { name: "Filters" }).click();
  await expect(page.getByRole("combobox", { name: "Vehicle status" })).toBeVisible();
  await screenshot(page, "dev-directory-filters-while-selected.png");
  await page.keyboard.press("Escape");
  await selection.getByRole("button", { name: "Edit" }).click();
  const edit = page.getByRole("dialog");
  await expect(edit.getByRole("heading", { name: "Edit Vehicle" })).toBeVisible();
  await screenshot(page, "dev-directory-edit-dialog.png");
  await edit.getByRole("button", { name: "Close" }).click();
  await selection.getByRole("button", { name: "Deactivate" }).click();
  const lifecycle = page.getByRole("alertdialog");
  await lifecycle.getByLabel("Reason").fill("Development browser review only");
  await screenshot(page, "dev-directory-lifecycle-confirmation.png");
  await lifecycle.getByRole("button", { name: "Cancel" }).click();
  await rowSelections.nth(1).check();
  await expect(selection).toContainText("2 selected");
  await expect(selection.getByRole("link", { name: "View vehicle" })).toHaveCount(0);
  await screenshot(page, "dev-directory-multiple-selection.png");
  const mobileProject = (page.viewportSize()?.width ?? 1440) < 768;
  if (mobileProject) await page.goto("/products");
  else await page.getByRole("link", { name: "Products", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Products", level: 1 })).toBeVisible();
  await expect(page.getByRole("region", { name: "Selected record actions" })).toHaveCount(0);
  if (mobileProject) await page.goto("/vehicles/directory");
  else {
    await page.getByRole("link", { name: "Vehicles", exact: true }).click();
    await page.getByRole("navigation", { name: "Vehicles" }).getByRole("link", { name: "Vehicle Directory" }).click();
  }
  await expect(page.getByRole("region", { name: "Selected record actions" })).toContainText("2 selected");
  await page.getByRole("button", { name: "Clear all selected records" }).click();
  await page.getByRole("link", { name: "Register Vehicle" }).click();
  const registerButton = page.getByRole("button", { name: "Register Vehicle" });
  await expect(registerButton).toBeVisible();
  await screenshot(page, "dev-register-form.png");
  if ((page.viewportSize()?.width ?? 1440) < 768) {
    await registerButton.scrollIntoViewIfNeeded();
    await expect(registerButton).toBeInViewport();
    await screenshot(page, "dev-register-form-lower-controls.png");
  }

  await page.goto(`/vehicles/${vehicleId}?section=information`);
  await expect(page.getByRole("heading", { name: "Vehicle Information" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Vehicles" }).getByRole("link", { name: "Vehicle Directory" })).toHaveAttribute("aria-current", "page");
  await screenshot(page, "dev-vehicle-information.png");
  const detailsTabs = page.getByRole("navigation", { name: "Vehicle details" });
  await detailsTabs.getByRole("link", { name: "Maintenance" }).click();
  await expect(page.getByRole("heading", { name: "Maintenance History" })).toBeVisible();
  await screenshot(page, "dev-maintenance-section.png");
  await page.getByRole("button", { name: "Schedule service" }).click();
  const schedule = page.getByRole("dialog");
  await expect(schedule.getByRole("heading", { name: "Schedule Maintenance" })).toBeVisible();
  await screenshot(page, "dev-maintenance-schedule-dialog.png");
  await schedule.getByRole("button", { name: "Close" }).click();
  await page.getByRole("button", { name: "Record Maintenance" }).click();
  const calculatedMaintenance = page.getByRole("dialog");
  await expect(calculatedMaintenance.getByText(/Calculated next date:/)).toBeVisible();
  await screenshot(page, "dev-maintenance-calculated-next-date.png");
  await calculatedMaintenance.getByRole("button", { name: "Close" }).click();

  await page.setViewportSize({ width: 390, height: 600 });
  await page.getByRole("button", { name: "Record Maintenance" }).click();
  const maintenance = page.getByRole("dialog");
  await expect(maintenance.getByRole("button", { name: "Record Maintenance" })).toBeInViewport();
  await screenshot(page, "dev-maintenance-dialog-mobile-short.png");
  await maintenance.locator("#maintenance-date").click();
  await expect(page.getByRole("textbox", { name: "Date (YYYY-MM-DD)" })).toBeVisible();
  await screenshot(page, "dev-maintenance-calendar-open.png");
  await page.keyboard.press("Escape");
  await maintenance.getByRole("button", { name: "Close" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await detailsTabs.getByRole("link", { name: "Driver History" }).click();
  await expect(page.getByRole("heading", { name: "Driver History" })).toBeVisible();
  await page.getByRole("button", { name: "Assign Driver" }).click();
  const assignment = page.getByRole("dialog");
  await expect(assignment.getByLabel("Assignment date")).toBeVisible();
  await screenshot(page, "dev-driver-assignment-dialog-mobile-short.png");
  await assignment.getByRole("button", { name: "Close" }).click();
  await page.keyboard.press("Escape");

  await detailsTabs.getByRole("link", { name: "Expenses" }).click();
  await expect(page.getByText("Fuel expenses", { exact: true })).toBeVisible();
  await screenshot(page, "dev-expenses-section-mobile.png");
  await page.getByRole("button", { name: "Record Expense" }).click();
  const expense = page.getByRole("dialog");
  await expect(expense.getByRole("heading", { name: "Record Vehicle Expense" })).toBeVisible();
  await screenshot(page, "dev-expense-dialog-mobile.png");
  await expense.getByRole("button", { name: "Close" }).click();
  await page.evaluate(() => localStorage.setItem("theme", "dark"));
  await page.reload();
  await expect(page.getByRole("heading", { name: "Vehicle Expenses" })).toBeVisible();
  await screenshot(page, "dev-expenses-dark-mobile.png");

  await page.setViewportSize({ width: 1440, height: 600 });
  const pageOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  expect(pageOverflow).toBe(false);
  await screenshot(page, "dev-expenses-short-desktop.png");

  await test.info().attach("development-browser-diagnostics", { body: JSON.stringify({ errors, warnings, pageErrors }, null, 2), contentType: "application/json" });
  expect(pageErrors).toEqual([]);
  console.log(`[vehicle dev browser diagnostics] ${JSON.stringify({ errors, warnings, pageErrors })}`);
});

test("STAFF reviews Vehicle Details in the Turbopack development server", async ({ page }) => {
  await signIn(page, staff);
  await page.goto(`/vehicles/${vehicleId}?section=drivers`);
  await expect(page.getByRole("heading", { name: "Vehicle Development Review" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Driver History" })).toBeVisible();
  await screenshot(page, "dev-staff-details.png");
});
