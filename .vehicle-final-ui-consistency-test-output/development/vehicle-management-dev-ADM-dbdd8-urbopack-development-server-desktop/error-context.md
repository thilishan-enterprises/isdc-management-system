# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: vehicle-management-dev.spec.ts >> ADMIN reviews Vehicle screens and dialogs in the Turbopack development server
- Location: tests\e2e\vehicle-management-dev.spec.ts:25:1

# Error details

```
Test timeout of 45000ms exceeded.
```

```
Error: locator.check: Test timeout of 45000ms exceeded.
Call log:
  - waiting for getByRole('checkbox', { name: /^Select row / }).nth(1)

```

# Page snapshot

```yaml
- generic [ref=e1]:
  - generic [ref=e2]:
    - generic [ref=e5]:
      - generic [ref=e7]:
        - img "ISDC Manager Logo" [ref=e9]
        - generic [ref=e10]:
          - generic [ref=e11]: ISDC Manager
          - generic [ref=e12]: Installment Management
      - generic [ref=e13]:
        - generic [ref=e14]:
          - generic [ref=e15]: Overview
          - list [ref=e17]:
            - listitem [ref=e18]:
              - link "Dashboard" [ref=e19] [cursor=pointer]:
                - /url: /dashboard
        - generic [ref=e26]:
          - generic [ref=e27]: Management
          - list [ref=e29]:
            - listitem [ref=e30]:
              - link "Add New Sale" [ref=e31] [cursor=pointer]:
                - /url: /sales/new
            - listitem [ref=e35]:
              - link "Collections" [ref=e36] [cursor=pointer]:
                - /url: /collections
            - listitem [ref=e44]:
              - link "Customer Base" [ref=e45] [cursor=pointer]:
                - /url: /sales
            - listitem [ref=e51]:
              - link "Products" [ref=e52] [cursor=pointer]:
                - /url: /products
            - listitem [ref=e58]:
              - link "Employees" [ref=e59] [cursor=pointer]:
                - /url: /employees
            - listitem [ref=e65]:
              - link "Vehicles" [ref=e66] [cursor=pointer]:
                - /url: /vehicles
            - listitem [ref=e71]:
              - link "Users" [ref=e72] [cursor=pointer]:
                - /url: /users
            - listitem [ref=e86]:
              - link "Customers" [ref=e87] [cursor=pointer]:
                - /url: /customers
        - generic [ref=e93]:
          - generic [ref=e94]: System
          - list [ref=e96]:
            - listitem [ref=e97]:
              - link "Settings" [ref=e98] [cursor=pointer]:
                - /url: /settings
      - generic [ref=e104]:
        - generic [ref=e105]: A
        - generic [ref=e106]:
          - generic [ref=e107]: admin-user-34524-6
          - generic [ref=e108]: Administrator
      - button "Toggle Sidebar" [ref=e109]
    - main [ref=e110]:
      - generic [ref=e111]:
        - button "Toggle Sidebar" [ref=e112] [cursor=pointer]
        - separator [ref=e114]
        - generic [ref=e115]:
          - heading "Vehicles" [level=1] [ref=e117]
          - paragraph [ref=e118]: Manage vehicle records used by the business.
        - button "Switch to dark mode" [ref=e119] [cursor=pointer]
        - button "Open account menu" [ref=e122] [cursor=pointer]:
          - generic [ref=e123]: A
          - generic [ref=e125]: admin-user-34524-6
      - main [ref=e126]:
        - generic [ref=e127]:
          - navigation "Vehicles" [ref=e129]:
            - link "Overview" [ref=e130] [cursor=pointer]:
              - /url: /vehicles
            - link "Vehicle Directory" [ref=e134] [cursor=pointer]:
              - /url: /vehicles/directory
            - link "Maintenance" [ref=e138] [cursor=pointer]:
              - /url: /vehicles/maintenance
          - generic [ref=e143]:
            - generic [ref=e144]:
              - textbox "Search records" [ref=e147]:
                - /placeholder: Search vehicle name or registration...
              - generic [ref=e148]:
                - button "Filters" [ref=e149] [cursor=pointer]
                - link "Register Vehicle" [ref=e150] [cursor=pointer]:
                  - /url: /vehicles/new
            - generic [ref=e151]:
              - generic [ref=e152]:
                - region "Selected record actions" [ref=e153]:
                  - generic [ref=e154]:
                    - generic [ref=e155]: 1 selected
                    - button "Clear all selected records" [ref=e156] [cursor=pointer]
                  - generic [ref=e160]:
                    - link "View vehicle" [ref=e161] [cursor=pointer]:
                      - /url: /vehicles/vehicle-dev-ui-34524-10?back=%2Fvehicles%2Fdirectory
                      - text: View
                    - button "Edit" [ref=e165] [cursor=pointer]
                    - button "Deactivate" [ref=e166] [cursor=pointer]
                - region "Table records" [ref=e167]:
                  - table [ref=e168]:
                    - rowgroup [ref=e169]:
                      - row [ref=e170]:
                        - columnheader "Select all rows on this page" [ref=e171]:
                          - checkbox "Select all rows on this page" [checked] [ref=e172] [cursor=pointer]
                        - columnheader "Vehicle" [ref=e173]
                        - columnheader "Registration Number" [ref=e174]
                        - columnheader "Vehicle Type" [ref=e175]
                        - columnheader "Last Maintenance" [ref=e176]
                        - columnheader "Next Maintenance" [ref=e177]
                        - columnheader "Maintenance Status" [ref=e178]
                        - columnheader "Vehicle Status" [ref=e179]
                    - rowgroup [ref=e180]:
                      - row [ref=e181] [cursor=pointer]:
                        - cell [ref=e182]:
                          - checkbox "Select row vehicle-dev-ui-34524-10" [checked] [active] [ref=e183]
                        - cell [ref=e184]:
                          - link "Vehicle Development Review" [ref=e185]:
                            - /url: /vehicles/vehicle-dev-ui-34524-10?back=%2Fvehicles%2Fdirectory
                        - cell "DEV-plate-34524-11" [ref=e186]
                        - cell "Van" [ref=e187]
                        - cell "Not recorded" [ref=e188]
                        - cell "Not scheduled" [ref=e189]
                        - cell "Not scheduled" [ref=e190]
                        - cell "Active" [ref=e192]
              - generic [ref=e194]:
                - generic [ref=e195]:
                  - paragraph [ref=e196]:
                    - text: Showing
                    - generic [ref=e197]: 1–1
                    - text: of 1 records
                  - generic [ref=e198]:
                    - generic [ref=e199]: Rows per page
                    - generic [ref=e200]:
                      - combobox "Rows per page" [ref=e201] [cursor=pointer]:
                        - generic [ref=e202]: "25"
                        - img [aria-hidden]: ▼
                      - textbox [aria-hidden] [ref=e203]: "25"
                - generic [ref=e204]: Page 1 of 1
  - region "Notifications alt+T"
  - button "Open Next.js Dev Tools" [ref=e217] [cursor=pointer]
  - alert [ref=e221]: Vehicles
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
  22  |   await page.screenshot({ path: path.join(evidenceDir, name), fullPage: true });
  23  | }
  24  | 
  25  | test("ADMIN reviews Vehicle screens and dialogs in the Turbopack development server", async ({ page }) => {
  26  |   const errors: string[] = [];
  27  |   const warnings: string[] = [];
  28  |   const pageErrors: string[] = [];
  29  |   page.on("console", message => {
  30  |     if (message.type() === "error") errors.push(message.text());
  31  |     if (message.type() === "warning") warnings.push(message.text());
  32  |   });
  33  |   page.on("pageerror", error => pageErrors.push(error.message));
  34  | 
  35  |   await signIn(page, admin);
  36  |   if ((page.viewportSize()?.width ?? 1440) < 768) await page.goto("/vehicles");
  37  |   else await page.getByRole("link", { name: "Vehicles" }).click();
  38  |   await expect(page.getByRole("heading", { name: "Vehicles", level: 1 })).toBeVisible();
  39  |   await expect(page.getByRole("heading", { name: "Vehicle Overview" })).toHaveCount(0);
  40  |   await screenshot(page, "dev-overview.png");
  41  |   await page.getByRole("button", { name: "Hide statistics" }).click();
  42  |   await screenshot(page, "dev-overview-statistics-hidden.png");
  43  |   await page.getByRole("button", { name: "Show statistics" }).click();
  44  |   await page.getByRole("navigation", { name: "Vehicles" }).getByRole("link", { name: "Vehicle Directory" }).click();
  45  |   await expect(page.getByRole("heading", { name: "Vehicle Directory" })).toHaveCount(0);
  46  |   await screenshot(page, "dev-directory.png");
  47  |   const rowSelections = page.getByRole("checkbox", { name: /^Select row / });
  48  |   await rowSelections.nth(0).check();
  49  |   const selection = page.getByRole("region", { name: "Selected record actions" });
  50  |   await expect(selection).toContainText("1 selected");
  51  |   await expect(selection.getByRole("link", { name: "View vehicle" })).toBeVisible();
  52  |   await expect(selection.getByRole("button", { name: "Edit" })).toBeVisible();
  53  |   await screenshot(page, "dev-directory-single-selection.png");
> 54  |   await rowSelections.nth(1).check();
      |                              ^ Error: locator.check: Test timeout of 45000ms exceeded.
  55  |   await expect(selection).toContainText("2 selected");
  56  |   await expect(selection.getByRole("link", { name: "View vehicle" })).toHaveCount(0);
  57  |   await screenshot(page, "dev-directory-multiple-selection.png");
  58  |   await page.getByRole("button", { name: "Clear all selected records" }).click();
  59  | 
  60  |   await page.goto(`/vehicles/${vehicleId}?section=information`);
  61  |   await expect(page.getByRole("heading", { name: "Vehicle Information" })).toBeVisible();
  62  |   await expect(page.getByRole("navigation", { name: "Vehicles" }).getByRole("link", { name: "Vehicle Directory" })).toHaveAttribute("aria-current", "page");
  63  |   await screenshot(page, "dev-vehicle-information.png");
  64  |   const detailsTabs = page.getByRole("navigation", { name: "Vehicle details" });
  65  |   await detailsTabs.getByRole("link", { name: "Maintenance" }).click();
  66  |   await expect(page.getByRole("heading", { name: "Maintenance History" })).toBeVisible();
  67  |   await screenshot(page, "dev-maintenance-section.png");
  68  | 
  69  |   await page.setViewportSize({ width: 390, height: 600 });
  70  |   await page.getByRole("button", { name: "Record Maintenance" }).click();
  71  |   const maintenance = page.getByRole("dialog");
  72  |   await expect(maintenance.getByRole("button", { name: "Record Maintenance" })).toBeInViewport();
  73  |   await screenshot(page, "dev-maintenance-dialog-mobile-short.png");
  74  |   await maintenance.locator("#maintenance-date").click();
  75  |   await expect(page.getByRole("textbox", { name: "Date (YYYY-MM-DD)" })).toBeVisible();
  76  |   await screenshot(page, "dev-maintenance-calendar-open.png");
  77  |   await page.keyboard.press("Escape");
  78  |   await maintenance.getByRole("button", { name: "Close" }).click();
  79  |   await expect(page.getByRole("dialog")).toHaveCount(0);
  80  | 
  81  |   await detailsTabs.getByRole("link", { name: "Driver History" }).click();
  82  |   await expect(page.getByRole("heading", { name: "Driver History" })).toBeVisible();
  83  |   await page.getByRole("button", { name: "Assign Driver" }).click();
  84  |   const assignment = page.getByRole("dialog");
  85  |   await expect(assignment.getByLabel("Assignment date")).toBeVisible();
  86  |   await screenshot(page, "dev-driver-assignment-dialog-mobile-short.png");
  87  |   await assignment.getByRole("button", { name: "Close" }).click();
  88  |   await page.keyboard.press("Escape");
  89  | 
  90  |   await detailsTabs.getByRole("link", { name: "Expenses" }).click();
  91  |   await expect(page.getByText("Fuel expenses", { exact: true })).toBeVisible();
  92  |   await screenshot(page, "dev-expenses-section-mobile.png");
  93  |   await page.evaluate(() => localStorage.setItem("theme", "dark"));
  94  |   await page.reload();
  95  |   await expect(page.getByRole("heading", { name: "Vehicle Expenses" })).toBeVisible();
  96  |   await screenshot(page, "dev-expenses-dark-mobile.png");
  97  | 
  98  |   await page.setViewportSize({ width: 1440, height: 600 });
  99  |   const pageOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  100 |   expect(pageOverflow).toBe(false);
  101 |   await screenshot(page, "dev-expenses-short-desktop.png");
  102 | 
  103 |   await test.info().attach("development-browser-diagnostics", { body: JSON.stringify({ errors, warnings, pageErrors }, null, 2), contentType: "application/json" });
  104 |   expect(pageErrors).toEqual([]);
  105 |   console.log(`[vehicle dev browser diagnostics] ${JSON.stringify({ errors, warnings, pageErrors })}`);
  106 | });
  107 | 
  108 | test("STAFF reviews Vehicle Details in the Turbopack development server", async ({ page }) => {
  109 |   await signIn(page, staff);
  110 |   await page.goto(`/vehicles/${vehicleId}?section=drivers`);
  111 |   await expect(page.getByRole("heading", { name: "Vehicle Development Review" })).toBeVisible();
  112 |   await expect(page.getByRole("heading", { name: "Driver History" })).toBeVisible();
  113 |   await screenshot(page, "dev-staff-details.png");
  114 | });
  115 | 
```