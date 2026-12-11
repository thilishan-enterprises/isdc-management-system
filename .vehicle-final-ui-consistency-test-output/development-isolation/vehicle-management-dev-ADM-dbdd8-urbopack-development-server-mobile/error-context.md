# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: vehicle-management-dev.spec.ts >> ADMIN reviews Vehicle screens and dialogs in the Turbopack development server
- Location: tests\e2e\vehicle-management-dev.spec.ts:26:1

# Error details

```
Test timeout of 45000ms exceeded.
```

```
Error: locator.click: Test timeout of 45000ms exceeded.
Call log:
  - waiting for getByRole('link', { name: 'Products', exact: true })

```

# Page snapshot

```yaml
- generic [ref=f1e1]:
  - main [ref=f1e3]:
    - generic [ref=f1e4]:
      - button "Toggle Sidebar" [ref=f1e5] [cursor=pointer]
      - separator [ref=f1e7]
      - heading "Vehicles" [level=1] [ref=f1e10]
      - button "Switch to dark mode" [ref=f1e11] [cursor=pointer]
      - button "Open account menu" [ref=f1e14] [cursor=pointer]:
        - generic [ref=f1e15]: A
    - main [ref=f1e17]:
      - generic [ref=f1e18]:
        - navigation "Vehicles" [ref=f1e20]:
          - link "Overview" [ref=f1e21] [cursor=pointer]:
            - /url: /vehicles
          - link "Vehicle Directory" [ref=f1e25] [cursor=pointer]:
            - /url: /vehicles/directory
          - link "Maintenance" [ref=f1e29] [cursor=pointer]:
            - /url: /vehicles/maintenance
        - generic [ref=f1e34]:
          - generic [ref=f1e35]:
            - textbox "Search records" [ref=f1e38]:
              - /placeholder: Search vehicle name or registration...
            - generic [ref=f1e39]:
              - button "Filters" [ref=f1e40] [cursor=pointer]
              - link "Register Vehicle" [ref=f1e41] [cursor=pointer]:
                - /url: /vehicles/new
          - generic [ref=f1e42]:
            - generic [ref=f1e43]:
              - region "Selected record actions" [ref=f1e44]:
                - generic [ref=f1e45]:
                  - generic [ref=f1e46]: 2 selected
                  - button "Clear all selected records" [ref=f1e47] [cursor=pointer]
              - region "Table records" [ref=f1e51]:
                - table [ref=f1e52]:
                  - rowgroup [ref=f1e53]:
                    - row [ref=f1e54]:
                      - columnheader "Select all rows on this page" [ref=f1e55]:
                        - checkbox "Select all rows on this page" [checked] [ref=f1e56] [cursor=pointer]
                      - columnheader "Vehicle" [ref=f1e57]
                      - columnheader "Registration Number" [ref=f1e58]
                      - columnheader "Vehicle Type" [ref=f1e59]
                      - columnheader "Last Maintenance" [ref=f1e60]
                      - columnheader "Next Maintenance" [ref=f1e61]
                      - columnheader "Maintenance Status" [ref=f1e62]
                      - columnheader "Vehicle Status" [ref=f1e63]
                  - rowgroup [ref=f1e64]:
                    - row [ref=f1e65] [cursor=pointer]:
                      - cell [ref=f1e66]:
                        - checkbox "Select row vehicle-dev-ui-1908-10" [checked] [ref=f1e67]
                      - cell [ref=f1e68]:
                        - link "Vehicle Development Review" [ref=f1e69]:
                          - /url: /vehicles/vehicle-dev-ui-1908-10?back=%2Fvehicles%2Fdirectory
                      - cell "DEV-plate-1908-11" [ref=f1e70]
                      - cell "Van" [ref=f1e71]
                      - cell "Not recorded" [ref=f1e72]
                      - cell "Not scheduled" [ref=f1e73]
                      - cell "Not scheduled" [ref=f1e74]
                      - cell "Active" [ref=f1e76]
                    - row [ref=f1e78] [cursor=pointer]:
                      - cell [ref=f1e79]:
                        - checkbox "Select row vehicle-dev-selection-1908-12" [checked] [active] [ref=f1e80]
                      - cell [ref=f1e81]:
                        - link "Vehicle Development Selection" [ref=f1e82]:
                          - /url: /vehicles/vehicle-dev-selection-1908-12?back=%2Fvehicles%2Fdirectory
                      - cell "DEV-plate-1908-13" [ref=f1e83]
                      - cell "Car" [ref=f1e84]
                      - cell "Not recorded" [ref=f1e85]
                      - cell "Not scheduled" [ref=f1e86]
                      - cell "Not scheduled" [ref=f1e87]
                      - cell "Active" [ref=f1e89]
            - generic [ref=f1e91]:
              - generic [ref=f1e92]:
                - paragraph [ref=f1e93]:
                  - text: Showing
                  - generic [ref=f1e94]: 1–2
                  - text: of 2 records
                - generic [ref=f1e95]:
                  - generic [ref=f1e96]: Rows per page
                  - generic [ref=f1e97]:
                    - combobox "Rows per page" [ref=f1e98] [cursor=pointer]:
                      - generic [ref=f1e99]: "25"
                      - img [aria-hidden]: ▼
                    - textbox [aria-hidden] [ref=f1e100]: "25"
              - generic [ref=f1e101]: Page 1 of 1
  - region "Notifications alt+T"
  - button "Open Next.js Dev Tools" [ref=f1e114] [cursor=pointer]
  - alert [ref=f1e118]: Vehicles
```

# Test source

```ts
  1   | import { mkdir } from "node:fs/promises";
  2   | import path from "node:path";
  3   | import { expect, test, type Page } from "@playwright/test";
  4   | 
  5   | const admin = process.env.RETURNS_E2E_VEHICLE_ADMIN!;
  6   | const staff = process.env.RETURNS_E2E_VEHICLE_STAFF!;
  7   | const password = process.env.RETURNS_E2E_VEHICLE_PASSWORD!;
  8   | const vehicleId = process.env.RETURNS_E2E_VEHICLE_DEV_ID!;
  9   | const evidenceDir = path.resolve(process.env.VEHICLE_EVIDENCE_DIR ?? ".vehicle-premium-dev-evidence");
  10  | 
  11  | async function signIn(page: Page, username: string) {
  12  |   await page.goto("/login");
  13  |   await page.getByLabel("Username").fill(username);
  14  |   await page.getByLabel("Password").fill(password);
  15  |   await page.getByRole("button", { name: "Sign in" }).click();
  16  |   await expect(page).toHaveURL(/dashboard/);
  17  | }
  18  | 
  19  | async function screenshot(page: Page, name: string) {
  20  |   await page.locator("[data-sonner-toast]").last().waitFor({ state: "hidden", timeout: 5000 }).catch(() => undefined);
  21  |   await mkdir(evidenceDir, { recursive: true });
  22  |   const project = test.info().project.name;
  23  |   await page.screenshot({ path: path.join(evidenceDir, `${project}-${name}`), fullPage: true, animations: "disabled", style: "nextjs-portal { display: none !important; }" });
  24  | }
  25  | 
  26  | test("ADMIN reviews Vehicle screens and dialogs in the Turbopack development server", async ({ page }) => {
  27  |   const errors: string[] = [];
  28  |   const warnings: string[] = [];
  29  |   const pageErrors: string[] = [];
  30  |   page.on("console", message => {
  31  |     if (message.type() === "error") errors.push(message.text());
  32  |     if (message.type() === "warning") warnings.push(message.text());
  33  |   });
  34  |   page.on("pageerror", error => pageErrors.push(error.message));
  35  | 
  36  |   await signIn(page, admin);
  37  |   if ((page.viewportSize()?.width ?? 1440) < 768) await page.goto("/vehicles");
  38  |   else await page.getByRole("link", { name: "Vehicles" }).click();
  39  |   await expect(page.getByRole("heading", { name: "Vehicles", level: 1 })).toBeVisible();
  40  |   await expect(page.getByRole("heading", { name: "Vehicle Overview" })).toHaveCount(0);
  41  |   await screenshot(page, "dev-overview.png");
  42  |   await page.getByRole("combobox", { name: "Expense and assignment period month" }).click();
  43  |   await expect(page.getByRole("option", { name: "Dec", exact: true })).toBeVisible();
  44  |   await screenshot(page, "dev-overview-month-picker-open.png");
  45  |   await page.keyboard.press("Escape");
  46  |   await page.getByRole("button", { name: "Hide statistics" }).click();
  47  |   await screenshot(page, "dev-overview-statistics-hidden.png");
  48  |   await page.getByRole("button", { name: "Show statistics" }).click();
  49  |   await page.getByRole("navigation", { name: "Vehicles" }).getByRole("link", { name: "Vehicle Directory" }).click();
  50  |   await expect(page.getByRole("heading", { name: "Vehicle Directory" })).toHaveCount(0);
  51  |   await screenshot(page, "dev-directory.png");
  52  |   const rowSelections = page.getByRole("checkbox", { name: /^Select row / });
  53  |   await rowSelections.nth(0).check();
  54  |   const selection = page.getByRole("region", { name: "Selected record actions" });
  55  |   await expect(selection).toContainText("1 selected");
  56  |   await expect(selection.getByRole("link", { name: "View vehicle" })).toBeVisible();
  57  |   await expect(selection.getByRole("button", { name: "Edit" })).toBeVisible();
  58  |   await screenshot(page, "dev-directory-single-selection.png");
  59  |   await page.getByRole("button", { name: "Filters" }).click();
  60  |   await expect(page.getByRole("combobox", { name: "Vehicle status" })).toBeVisible();
  61  |   await screenshot(page, "dev-directory-filters-while-selected.png");
  62  |   await page.keyboard.press("Escape");
  63  |   await selection.getByRole("button", { name: "Edit" }).click();
  64  |   const edit = page.getByRole("dialog");
  65  |   await expect(edit.getByRole("heading", { name: "Edit Vehicle" })).toBeVisible();
  66  |   await screenshot(page, "dev-directory-edit-dialog.png");
  67  |   await edit.getByRole("button", { name: "Close" }).click();
  68  |   await selection.getByRole("button", { name: "Deactivate" }).click();
  69  |   const lifecycle = page.getByRole("alertdialog");
  70  |   await lifecycle.getByLabel("Reason").fill("Development browser review only");
  71  |   await screenshot(page, "dev-directory-lifecycle-confirmation.png");
  72  |   await lifecycle.getByRole("button", { name: "Cancel" }).click();
  73  |   await rowSelections.nth(1).check();
  74  |   await expect(selection).toContainText("2 selected");
  75  |   await expect(selection.getByRole("link", { name: "View vehicle" })).toHaveCount(0);
  76  |   await screenshot(page, "dev-directory-multiple-selection.png");
> 77  |   await page.getByRole("link", { name: "Products", exact: true }).click();
      |                                                                   ^ Error: locator.click: Test timeout of 45000ms exceeded.
  78  |   await expect(page.getByRole("heading", { name: "Products", level: 1 })).toBeVisible();
  79  |   await expect(page.getByRole("region", { name: "Selected record actions" })).toHaveCount(0);
  80  |   await page.getByRole("link", { name: "Vehicles", exact: true }).click();
  81  |   await page.getByRole("navigation", { name: "Vehicles" }).getByRole("link", { name: "Vehicle Directory" }).click();
  82  |   await expect(page.getByRole("region", { name: "Selected record actions" })).toContainText("2 selected");
  83  |   await page.getByRole("button", { name: "Clear all selected records" }).click();
  84  | 
  85  |   await page.goto(`/vehicles/${vehicleId}?section=information`);
  86  |   await expect(page.getByRole("heading", { name: "Vehicle Information" })).toBeVisible();
  87  |   await expect(page.getByRole("navigation", { name: "Vehicles" }).getByRole("link", { name: "Vehicle Directory" })).toHaveAttribute("aria-current", "page");
  88  |   await screenshot(page, "dev-vehicle-information.png");
  89  |   const detailsTabs = page.getByRole("navigation", { name: "Vehicle details" });
  90  |   await detailsTabs.getByRole("link", { name: "Maintenance" }).click();
  91  |   await expect(page.getByRole("heading", { name: "Maintenance History" })).toBeVisible();
  92  |   await screenshot(page, "dev-maintenance-section.png");
  93  |   await page.getByRole("button", { name: "Schedule service" }).click();
  94  |   const schedule = page.getByRole("dialog");
  95  |   await expect(schedule.getByRole("heading", { name: "Schedule Maintenance" })).toBeVisible();
  96  |   await screenshot(page, "dev-maintenance-schedule-dialog.png");
  97  |   await schedule.getByRole("button", { name: "Close" }).click();
  98  |   await page.getByRole("button", { name: "Record Maintenance" }).click();
  99  |   const calculatedMaintenance = page.getByRole("dialog");
  100 |   await expect(calculatedMaintenance.getByText(/Calculated next date:/)).toBeVisible();
  101 |   await screenshot(page, "dev-maintenance-calculated-next-date.png");
  102 |   await calculatedMaintenance.getByRole("button", { name: "Close" }).click();
  103 | 
  104 |   await page.setViewportSize({ width: 390, height: 600 });
  105 |   await page.getByRole("button", { name: "Record Maintenance" }).click();
  106 |   const maintenance = page.getByRole("dialog");
  107 |   await expect(maintenance.getByRole("button", { name: "Record Maintenance" })).toBeInViewport();
  108 |   await screenshot(page, "dev-maintenance-dialog-mobile-short.png");
  109 |   await maintenance.locator("#maintenance-date").click();
  110 |   await expect(page.getByRole("textbox", { name: "Date (YYYY-MM-DD)" })).toBeVisible();
  111 |   await screenshot(page, "dev-maintenance-calendar-open.png");
  112 |   await page.keyboard.press("Escape");
  113 |   await maintenance.getByRole("button", { name: "Close" }).click();
  114 |   await expect(page.getByRole("dialog")).toHaveCount(0);
  115 | 
  116 |   await detailsTabs.getByRole("link", { name: "Driver History" }).click();
  117 |   await expect(page.getByRole("heading", { name: "Driver History" })).toBeVisible();
  118 |   await page.getByRole("button", { name: "Assign Driver" }).click();
  119 |   const assignment = page.getByRole("dialog");
  120 |   await expect(assignment.getByLabel("Assignment date")).toBeVisible();
  121 |   await screenshot(page, "dev-driver-assignment-dialog-mobile-short.png");
  122 |   await assignment.getByRole("button", { name: "Close" }).click();
  123 |   await page.keyboard.press("Escape");
  124 | 
  125 |   await detailsTabs.getByRole("link", { name: "Expenses" }).click();
  126 |   await expect(page.getByText("Fuel expenses", { exact: true })).toBeVisible();
  127 |   await screenshot(page, "dev-expenses-section-mobile.png");
  128 |   await page.getByRole("button", { name: "Record Expense" }).click();
  129 |   const expense = page.getByRole("dialog");
  130 |   await expect(expense.getByRole("heading", { name: "Record Vehicle Expense" })).toBeVisible();
  131 |   await screenshot(page, "dev-expense-dialog-mobile.png");
  132 |   await expense.getByRole("button", { name: "Close" }).click();
  133 |   await page.evaluate(() => localStorage.setItem("theme", "dark"));
  134 |   await page.reload();
  135 |   await expect(page.getByRole("heading", { name: "Vehicle Expenses" })).toBeVisible();
  136 |   await screenshot(page, "dev-expenses-dark-mobile.png");
  137 | 
  138 |   await page.setViewportSize({ width: 1440, height: 600 });
  139 |   const pageOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  140 |   expect(pageOverflow).toBe(false);
  141 |   await screenshot(page, "dev-expenses-short-desktop.png");
  142 | 
  143 |   await test.info().attach("development-browser-diagnostics", { body: JSON.stringify({ errors, warnings, pageErrors }, null, 2), contentType: "application/json" });
  144 |   expect(pageErrors).toEqual([]);
  145 |   console.log(`[vehicle dev browser diagnostics] ${JSON.stringify({ errors, warnings, pageErrors })}`);
  146 | });
  147 | 
  148 | test("STAFF reviews Vehicle Details in the Turbopack development server", async ({ page }) => {
  149 |   await signIn(page, staff);
  150 |   await page.goto(`/vehicles/${vehicleId}?section=drivers`);
  151 |   await expect(page.getByRole("heading", { name: "Vehicle Development Review" })).toBeVisible();
  152 |   await expect(page.getByRole("heading", { name: "Driver History" })).toBeVisible();
  153 |   await screenshot(page, "dev-staff-details.png");
  154 | });
  155 | 
```