# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: new-sale-registration.spec.ts >> registers with an explicitly selected active salesman
- Location: tests\e2e\new-sale-registration.spec.ts:70:1

# Error details

```
TimeoutError: locator.click: Timeout 12000ms exceeded.
Call log:
  - waiting for getByRole('option', { name: 'South route', exact: true })

```

# Page snapshot

```yaml
- generic [ref=f1e1]:
  - main [ref=f1e3]:
    - generic [ref=f1e4]:
      - button "Toggle Sidebar" [ref=f1e5] [cursor=pointer]
      - separator [ref=f1e7]
      - heading "New Sale Registration" [level=1] [ref=f1e10]
      - button "Switch to dark mode" [ref=f1e11] [cursor=pointer]
      - button "Open account menu" [ref=f1e14] [cursor=pointer]:
        - generic [ref=f1e15]: S
    - main [ref=f1e17]:
      - generic [ref=f1e18]:
        - group [ref=f1e20]:
          - generic [ref=f1e21]:
            - generic [ref=f1e22]:
              - generic [ref=f1e24]:
                - generic [ref=f1e31]:
                  - heading "Customer & Bill Information" [level=2] [ref=f1e32]
                  - paragraph [ref=f1e33]: Enter the customer's details and sale reference.
                - generic [ref=f1e34]:
                  - generic [ref=f1e35]:
                    - generic [ref=f1e36]:
                      - text: Bill Number
                      - generic [ref=f1e37]: "*"
                    - textbox "Bill Number *" [ref=f1e38]:
                      - /placeholder: e.g. 0001
                      - text: "9192"
                  - generic [ref=f1e39]:
                    - generic [ref=f1e40]:
                      - text: Customer Name
                      - generic [ref=f1e41]: "*"
                    - textbox "Customer Name *" [ref=f1e42]:
                      - /placeholder: Full name as on NIC
                      - text: Registration Browser 9192
                  - generic [ref=f1e43]:
                    - generic [ref=f1e44]:
                      - text: Address
                      - generic [ref=f1e45]: "*"
                    - textbox "Address *" [ref=f1e46]:
                      - /placeholder: Residential address
                      - text: Synthetic address
                  - generic [ref=f1e47]:
                    - generic [ref=f1e48]:
                      - text: NIC Number
                      - generic [ref=f1e49]: "*"
                    - textbox "NIC Number *" [ref=f1e50]:
                      - /placeholder: 9 or 12 digit NIC number
                      - text: "420000009192"
                  - generic [ref=f1e51]:
                    - generic [ref=f1e52]:
                      - text: Primary Mobile
                      - generic [ref=f1e53]: "*"
                    - textbox "Primary Mobile *" [ref=f1e54]:
                      - /placeholder: Main contact number
                      - text: "0710009192"
                  - generic [ref=f1e55]:
                    - generic [ref=f1e56]: Additional Mobile
                    - textbox "Additional Mobile" [ref=f1e57]:
                      - /placeholder: Alternative number
                - generic [ref=f1e58]:
                  - status [ref=f1e63]: No matching customer records found. You may proceed with the new sale registration.
                  - button "Recheck Record" [ref=f1e64] [cursor=pointer]
              - generic [ref=f1e66]:
                - generic [ref=f1e67]:
                  - generic [ref=f1e73]:
                    - heading "Products" [level=2] [ref=f1e74]
                    - paragraph [ref=f1e75]: Select products, quantities and selling prices.
                  - generic [ref=f1e76]: 1 Selected
                - region "Product entry" [ref=f1e77]:
                  - generic [ref=f1e78]:
                    - generic [ref=f1e79]:
                      - generic [ref=f1e80]: Category
                      - 'combobox "Category: Select category" [ref=f1e81] [cursor=pointer]':
                        - generic [ref=f1e82]: Select category
                      - textbox [aria-hidden] [ref=f1e85]
                    - generic [ref=f1e86]:
                      - generic [ref=f1e87]:
                        - text: Product
                        - generic [ref=f1e88]: "*"
                      - 'combobox "Product: Select product" [ref=f1e89] [cursor=pointer]':
                        - generic [ref=f1e90]: Select product
                      - textbox [aria-hidden] [ref=f1e93]
                    - generic [ref=f1e94]:
                      - generic [ref=f1e95]: Brand
                      - 'combobox "Brand: Select brand" [ref=f1e96] [cursor=pointer]':
                        - generic [ref=f1e97]: Select brand
                      - textbox [aria-hidden] [ref=f1e100]
                  - generic [ref=f1e101]:
                    - generic [ref=f1e102]:
                      - generic [ref=f1e103]:
                        - text: Unit Price (LKR)
                        - generic [ref=f1e104]: "*"
                      - generic [ref=f1e105]:
                        - button "Decrease unit price by LKR 50" [disabled]
                        - spinbutton "Unit Price (LKR) *" [disabled]
                        - button "Increase unit price by LKR 50" [disabled]
                    - generic [ref=f1e106]:
                      - generic [ref=f1e107]:
                        - text: Quantity
                        - generic [ref=f1e108]: "*"
                      - generic [ref=f1e109]:
                        - button "Decrease product quantity" [disabled]
                        - spinbutton "Quantity *" [disabled]: "1"
                        - button "Increase product quantity" [disabled]
                    - generic [ref=f1e110]:
                      - paragraph [ref=f1e111]: Total
                      - paragraph [ref=f1e112]: —
                    - generic [ref=f1e113]:
                      - button "Add product" [disabled]
                - generic [ref=f1e114]:
                  - generic [ref=f1e116]:
                    - generic [ref=f1e117]:
                      - paragraph [ref=f1e118]: Registration Product
                      - paragraph [ref=f1e119]: Registration Brand
                    - generic [ref=f1e120]:
                      - generic [ref=f1e121]: Quantity
                      - generic [ref=f1e122]:
                        - button "Decrease quantity for Registration Product" [disabled]
                        - spinbutton "Quantity" [ref=f1e123]: "1"
                        - button "Increase quantity for Registration Product" [ref=f1e124] [cursor=pointer]
                    - generic [ref=f1e125]:
                      - generic [ref=f1e126]: Unit Price (LKR)
                      - generic [ref=f1e127]:
                        - button "Decrease unit price for Registration Product by LKR 50" [ref=f1e128] [cursor=pointer]
                        - spinbutton "Unit Price (LKR)" [ref=f1e129]: "1200"
                        - button "Increase unit price for Registration Product by LKR 50" [ref=f1e130] [cursor=pointer]
                    - generic [ref=f1e131]:
                      - generic [ref=f1e132]: Subtotal
                      - generic [ref=f1e133]: LKR 1,200.00
                    - button "Remove Registration Product" [ref=f1e135] [cursor=pointer]
                  - generic [ref=f1e136]:
                    - generic [ref=f1e137]: 1 Total Units
                    - generic [ref=f1e138]: "Products Total: LKR 1,200.00"
              - generic [ref=f1e140]:
                - generic [ref=f1e146]:
                  - heading "Payment Plan" [level=2] [ref=f1e147]
                  - paragraph [ref=f1e148]: Set the down payment and installment schedule.
                - generic [ref=f1e149]:
                  - generic [ref=f1e150]:
                    - generic [ref=f1e151]:
                      - text: Down Payment (LKR)
                      - generic [ref=f1e152]: "*"
                    - generic [ref=f1e153]:
                      - button "Decrease advance payment by LKR 100" [ref=f1e154] [cursor=pointer]
                      - spinbutton "Down Payment (LKR) *" [ref=f1e155]: "1200"
                      - button "Increase advance payment by LKR 100" [disabled]
                  - generic [ref=f1e156]:
                    - generic [ref=f1e157]: Monthly Installment (LKR)
                    - generic [ref=f1e158]:
                      - button "Decrease monthly installment by LKR 500" [disabled]
                      - spinbutton "Monthly Installment (LKR)" [disabled]
                      - button "Increase monthly installment by LKR 500" [disabled]
                  - generic [ref=f1e159]:
                    - generic [ref=f1e160]: First Installment Date
                    - button "First Installment Date" [disabled]:
                      - generic: Select first installment date
                - generic [ref=f1e162]:
                  - generic [ref=f1e163]: Installment Schedule Preview
                  - generic [ref=f1e167]: Fully Paid Upfront
              - generic [ref=f1e169]:
                - generic [ref=f1e174]:
                  - heading "Sale & Collection Details" [level=2] [ref=f1e175]
                  - paragraph [ref=f1e176]: Sales date, responsible employee and collection information.
                - generic [ref=f1e177]:
                  - generic [ref=f1e178]:
                    - generic [ref=f1e179]:
                      - text: Sales Date
                      - generic [ref=f1e180]: "*"
                    - button "Sales Date *" [ref=f1e181] [cursor=pointer]:
                      - generic [ref=f1e182]: 15 Jan 2024
                  - generic [ref=f1e183]:
                    - generic [ref=f1e184]:
                      - text: Salesman
                      - generic [ref=f1e185]: "*"
                    - combobox "Salesman *" [ref=f1e186] [cursor=pointer]:
                      - generic [ref=f1e187]: Registration Employee C
                      - img [aria-hidden]: ▼
                    - textbox [aria-hidden] [ref=f1e188]: registration-employee-c
                    - generic [ref=f1e189]:
                      - checkbox "Also assign Driver duty for this date" [ref=f1e190]
                      - text: Also assign Driver duty for this date
                    - generic [ref=f1e192]:
                      - generic [ref=f1e193]: Vehicle (optional)
                      - 'combobox "Vehicle: Continue without a vehicle" [ref=f1e194] [cursor=pointer]':
                        - generic [ref=f1e195]: Continue without a vehicle
                      - textbox [aria-hidden] [ref=f1e198]
                      - paragraph [ref=f1e199]: Maintenance dates show warnings only; they do not block an assignment.
                  - generic [ref=f1e200]:
                    - generic [ref=f1e201]: Collection Area
                    - 'combobox "Collection Area: Select or create an area" [expanded] [ref=f1e202] [cursor=pointer]':
                      - generic [ref=f1e203]: Select or create an area
                    - dialog [ref=f1e208]:
                      - combobox "Search collection areas" [expanded] [active] [ref=f1e210]: South route
                      - status [ref=f1e211]
                      - listbox [ref=f1e212]:
                        - 'option "Create area: South route" [ref=f1e213]'
                    - textbox [aria-hidden] [ref=f1e217]
                  - generic [ref=f1e219]:
                    - generic [ref=f1e220]: Location Directions / Notes
                    - textbox "Location Directions / Notes" [ref=f1e221]:
                      - /placeholder: Optional directions or useful notes for the collection team
                  - generic [ref=f1e223]:
                    - generic [ref=f1e224]: Guarantor Contact Details
                    - textbox "Guarantor Contact Details" [ref=f1e225]:
                      - /placeholder: Name, mobile number and address (optional)
            - complementary [ref=f1e226]:
              - generic [ref=f1e227]:
                - generic [ref=f1e233]:
                  - heading "Sale Summary" [level=2] [ref=f1e234]
                  - paragraph [ref=f1e235]: Live payment breakdown
                - generic [ref=f1e236]:
                  - generic [ref=f1e237]:
                    - generic [ref=f1e238]:
                      - generic [ref=f1e239]:
                        - paragraph [ref=f1e240]: Products
                        - paragraph [ref=f1e241]: 1 units total
                      - generic [ref=f1e242]:
                        - paragraph [ref=f1e243]: Registration Product - Registration Brand
                        - paragraph [ref=f1e244]: × 1
                    - generic [ref=f1e246]:
                      - generic [ref=f1e247]: Sale amount
                      - generic [ref=f1e248]: LKR 1,200.00
                    - generic [ref=f1e249]:
                      - generic [ref=f1e250]: Down payment
                      - generic [ref=f1e251]: − LKR 1,200.00
                  - generic [ref=f1e252]:
                    - paragraph [ref=f1e253]: Outstanding balance
                    - paragraph [ref=f1e254]: LKR 0.00
                  - paragraph [ref=f1e256]: Sale details are ready to submit.
                  - generic [ref=f1e260]:
                    - button "Register sale" [ref=f1e261] [cursor=pointer]
                    - button "Cancel" [ref=f1e262] [cursor=pointer]
                  - paragraph [ref=f1e263]: Product stock will be validated and updated when the sale is registered.
        - generic [ref=f1e265]:
          - generic [ref=f1e270]:
            - heading "Recent sales" [level=2] [ref=f1e271]
            - paragraph [ref=f1e272]: Select a sale to view its complete details.
          - table [ref=f1e274]:
            - rowgroup [ref=f1e275]:
              - row [ref=f1e276]:
                - columnheader "Bill No." [ref=f1e277]
                - columnheader "Customer Name" [ref=f1e278]
                - columnheader "Sale Total" [ref=f1e279]
                - columnheader "Down Payment" [ref=f1e280]
                - columnheader "Balance" [ref=f1e281]
                - columnheader "First Installment" [ref=f1e282]
                - columnheader "Sales Date" [ref=f1e283]
                - columnheader "Salesman" [ref=f1e284]
            - rowgroup [ref=f1e285]:
              - row "View sale 9968 for Synthetic legacy customer" [ref=f1e286] [cursor=pointer]:
                - cell "9968" [ref=f1e287]
                - cell "Synthetic legacy customer" [ref=f1e288]
                - cell "LKR 100.00" [ref=f1e289]
                - cell "LKR 0.00" [ref=f1e290]
                - cell "LKR 99.00" [ref=f1e291]
                - cell "N/A" [ref=f1e292]
                - cell "Dec 08, 2026" [ref=f1e293]
                - cell "N/A" [ref=f1e294]
              - row "View sale 9979 for Synthetic legacy customer" [ref=f1e295] [cursor=pointer]:
                - cell "9979" [ref=f1e296]
                - cell "Synthetic legacy customer" [ref=f1e297]
                - cell "LKR 100.00" [ref=f1e298]
                - cell "LKR 100.00" [ref=f1e299]
                - cell "LKR 0.00" [ref=f1e300]
                - cell "N/A" [ref=f1e301]
                - cell "Dec 08, 2026" [ref=f1e302]
                - cell "N/A" [ref=f1e303]
              - row "View sale 9978 for Synthetic legacy customer" [ref=f1e304] [cursor=pointer]:
                - cell "9978" [ref=f1e305]
                - cell "Synthetic legacy customer" [ref=f1e306]
                - cell "LKR 100.00" [ref=f1e307]
                - cell "LKR 100.00" [ref=f1e308]
                - cell "LKR 0.00" [ref=f1e309]
                - cell "N/A" [ref=f1e310]
                - cell "Dec 08, 2026" [ref=f1e311]
                - cell "N/A" [ref=f1e312]
              - row "View sale 9977 for Synthetic legacy customer" [ref=f1e313] [cursor=pointer]:
                - cell "9977" [ref=f1e314]
                - cell "Synthetic legacy customer" [ref=f1e315]
                - cell "LKR 100.00" [ref=f1e316]
                - cell "LKR 100.00" [ref=f1e317]
                - cell "LKR 0.00" [ref=f1e318]
                - cell "N/A" [ref=f1e319]
                - cell "Dec 08, 2026" [ref=f1e320]
                - cell "N/A" [ref=f1e321]
              - row "View sale 9976 for Synthetic legacy customer" [ref=f1e322] [cursor=pointer]:
                - cell "9976" [ref=f1e323]
                - cell "Synthetic legacy customer" [ref=f1e324]
                - cell "LKR 100.00" [ref=f1e325]
                - cell "LKR 100.00" [ref=f1e326]
                - cell "LKR 0.00" [ref=f1e327]
                - cell "N/A" [ref=f1e328]
                - cell "Dec 08, 2026" [ref=f1e329]
                - cell "N/A" [ref=f1e330]
              - row "View sale 9975 for Synthetic legacy customer" [ref=f1e331] [cursor=pointer]:
                - cell "9975" [ref=f1e332]
                - cell "Synthetic legacy customer" [ref=f1e333]
                - cell "LKR 100.00" [ref=f1e334]
                - cell "LKR 100.00" [ref=f1e335]
                - cell "LKR 0.00" [ref=f1e336]
                - cell "N/A" [ref=f1e337]
                - cell "Dec 08, 2026" [ref=f1e338]
                - cell "N/A" [ref=f1e339]
              - row "View sale 9974 for Synthetic legacy customer" [ref=f1e340] [cursor=pointer]:
                - cell "9974" [ref=f1e341]
                - cell "Synthetic legacy customer" [ref=f1e342]
                - cell "LKR 100.00" [ref=f1e343]
                - cell "LKR 100.00" [ref=f1e344]
                - cell "LKR 0.00" [ref=f1e345]
                - cell "N/A" [ref=f1e346]
                - cell "Dec 08, 2026" [ref=f1e347]
                - cell "N/A" [ref=f1e348]
              - row "View sale 9973 for Synthetic legacy customer" [ref=f1e349] [cursor=pointer]:
                - cell "9973" [ref=f1e350]
                - cell "Synthetic legacy customer" [ref=f1e351]
                - cell "LKR 100.00" [ref=f1e352]
                - cell "LKR 100.00" [ref=f1e353]
                - cell "LKR 0.00" [ref=f1e354]
                - cell "N/A" [ref=f1e355]
                - cell "Dec 08, 2026" [ref=f1e356]
                - cell "N/A" [ref=f1e357]
              - row "View sale 9972 for Synthetic legacy customer" [ref=f1e358] [cursor=pointer]:
                - cell "9972" [ref=f1e359]
                - cell "Synthetic legacy customer" [ref=f1e360]
                - cell "LKR 100.00" [ref=f1e361]
                - cell "LKR 100.00" [ref=f1e362]
                - cell "LKR 0.00" [ref=f1e363]
                - cell "N/A" [ref=f1e364]
                - cell "Dec 08, 2026" [ref=f1e365]
                - cell "N/A" [ref=f1e366]
              - row "View sale 9971 for Synthetic legacy customer" [ref=f1e367] [cursor=pointer]:
                - cell "9971" [ref=f1e368]
                - cell "Synthetic legacy customer" [ref=f1e369]
                - cell "LKR 100.00" [ref=f1e370]
                - cell "LKR 100.00" [ref=f1e371]
                - cell "LKR 0.00" [ref=f1e372]
                - cell "N/A" [ref=f1e373]
                - cell "Dec 08, 2026" [ref=f1e374]
                - cell "N/A" [ref=f1e375]
  - region "Notifications alt+T"
  - alert [ref=f1e376]
```

# Test source

```ts
  1   | import { expect, test, type Page, type TestInfo } from "@playwright/test";
  2   | 
  3   | async function select(page: Page, selector: string, name: string) {
  4   |   await page.locator(selector).click();
  5   |   await page.getByRole("option", { name, exact: true }).click();
  6   |   await expect(page.locator(selector)).toContainText(name);
  7   | }
  8   | 
  9   | async function createArea(page: Page, value: string) {
  10  |   await page.locator("#area").click();
  11  |   await page.getByRole("combobox", { name: "Search collection areas" }).fill(value);
  12  |   const create = page.getByRole("option", { name: `Create area: ${value}`, exact: true });
  13  |   if (await create.count()) await create.click();
> 14  |   else await page.getByRole("option", { name: value, exact: true }).click();
      |                                                                     ^ TimeoutError: locator.click: Timeout 12000ms exceeded.
  15  |   await expect(page.locator("#area")).toContainText(value);
  16  | }
  17  | 
  18  | async function date(page: Page, selector: string, value: string) {
  19  |   await page.locator(selector).click();
  20  |   const picker = page.locator('[data-slot="popover-content"][data-open]');
  21  |   await picker.getByPlaceholder("YYYY-MM-DD").fill(value);
  22  |   await picker.getByRole("button", { name: "Set date", exact: true }).click();
  23  | }
  24  | 
  25  | async function shot(page: Page, info: TestInfo, name: string) {
  26  |   await page.screenshot({ path: info.outputPath(name + ".png"), animations: "disabled" });
  27  | }
  28  | 
  29  | async function verifyCustomer(page: Page, bill: string, info: TestInfo) {
  30  |   for (const [id, value] of Object.entries({
  31  |     billNumber: bill, fullName: `Registration Browser ${bill}`, address: "Synthetic address",
  32  |     nic: `42000000${bill}`, mobile: `071000${bill}`,
  33  |   })) await page.locator(`#${id}`).fill(value);
  34  |   await page.getByRole("button", { name: "Check Record", exact: true }).click();
  35  |   await expect(page.locator("#fullName")).toHaveValue(`Registration Browser ${bill}`);
  36  |   const dialog = page.getByRole("dialog", { name: "Check Customer Records" });
  37  |   const noMatch = page.getByRole("status").filter({ hasText: "No matching customer records found. You may proceed with the new sale registration." });
  38  |   await expect(dialog.or(noMatch)).toBeVisible();
  39  |   if (await dialog.isVisible()) {
  40  |     await shot(page, info, "00-matching-customer-modal");
  41  |     const newCustomer = page.getByRole("radio", { name: /This is a genuinely new customer/ });
  42  |     if (await newCustomer.isVisible()) await newCustomer.check();
  43  |     await page.getByRole("button", { name: "Confirm & Continue" }).click();
  44  |   }
  45  | }
  46  | 
  47  | test("shows a Driver suggestion, a deliberate override and already assigned state", async ({ page }, info) => {
  48  |   test.skip(!process.env.SALE_DRIVER_E2E || info.project.name !== "desktop", "Requires disposable Driver fixtures.");
  49  |   await page.goto("/login");
  50  |   await page.getByLabel("Username").fill(process.env.RETURNS_E2E_STAFF!);
  51  |   await page.getByLabel("Password").fill(process.env.RETURNS_E2E_PASSWORD!);
  52  |   await page.getByRole("button", { name: "Sign in" }).click();
  53  |   await expect(page).not.toHaveURL(/\/login/);
  54  |   await page.goto("/sales/new");
  55  |   await verifyCustomer(page, "9193", info);
  56  |   await date(page, "#saleDate", "2026-01-15");
  57  |   await select(page, "#salesEmployeeId", "Registration Employee A");
  58  |   const driver = page.getByRole("checkbox", { name: "Also assign Driver duty for this date" });
  59  |   await expect(driver).toBeChecked();
  60  |   await shot(page, info, "sale-driver-suggestion");
  61  |   await driver.uncheck();
  62  |   await expect(driver).not.toBeChecked();
  63  |   await shot(page, info, "sale-driver-override");
  64  |   await date(page, "#saleDate", "2026-01-16");
  65  |   await expect(page.getByText("Driver is already assigned for this date.")).toBeVisible();
  66  |   await expect(driver).toHaveCount(0);
  67  |   await shot(page, info, "sale-driver-already-assigned");
  68  | });
  69  | 
  70  | test("registers with an explicitly selected active salesman", async ({ page }, info) => {
  71  |   test.skip(!process.env.SALE_REGISTRATION_E2E, "Requires disposable registration fixtures.");
  72  |   test.setTimeout(65_000);
  73  |   page.setDefaultTimeout(12_000);
  74  |   const admin = info.project.name === "desktop";
  75  |   const role = admin ? "ADMIN" : "STAFF";
  76  |   test.skip(Boolean(process.env.SALE_SELECTION_BEFORE) && !admin, "The baseline uses the desktop layout.");
  77  |   const bill = admin ? "9191" : "9192";
  78  |   const errors: string[] = [];
  79  |   page.on("pageerror", error => errors.push(error.name));
  80  |   page.on("console", message => {
  81  |     if (/hydration|unique.*key.*prop|client.query.*already executing|unstable value.*crypto|blocking route/i.test(message.text())) errors.push(message.text().match(/unstable value.*while prerendering/i)?.[0] ?? message.type());
  82  |   });
  83  |   await page.goto("/login");
  84  |   await page.getByLabel("Username").fill(process.env[`RETURNS_E2E_${role}`]!);
  85  |   await page.getByLabel("Password").fill(process.env.RETURNS_E2E_PASSWORD!);
  86  |   await page.getByRole("button", { name: "Sign in" }).click();
  87  |   await expect(page).not.toHaveURL(/\/login/);
  88  |   if (admin) {
  89  |     await page.goto("/sales");
  90  |     const newSale = page.getByRole("link", { name: "Add New Sale", exact: true });
  91  |     await newSale.click();
  92  |     await expect(page).toHaveURL(/\/sales\/new$/);
  93  |     await expect(page.locator("#billNumber")).toBeVisible();
  94  |     await page.reload();
  95  |     await expect(page.locator("#billNumber")).toBeVisible();
  96  |     await page.goto("/sales");
  97  |     await newSale.click();
  98  |   } else await page.goto("/sales/new");
  99  |   await expect(page.locator("#billNumber")).toBeVisible();
  100 |   await expect(page.locator("#advancePayment")).toHaveValue("");
  101 |   await expect(page.locator("#monthlyInstallmentAmount")).toHaveValue("");
  102 |   await expect(page.locator("#draftQuantity")).toHaveValue("1");
  103 |   const devTools = page.locator("nextjs-portal");
  104 |   await expect(devTools.getByRole("button", { name: "Open issues overlay" })).toHaveCount(0);
  105 |   const entry = page.getByRole("region", { name: "Product entry" });
  106 |   const selectors = ["#draftCategoryId", "#draftProductId", "#draftProductBrandId"].map(id => page.locator(id));
  107 |   const draftControls = [
  108 |     page.locator("#draftUnitPrice"),
  109 |     page.locator("#draftQuantity"),
  110 |     entry.getByRole("button", { name: "Add product" }),
  111 |   ];
  112 |   const visibilityReview = Boolean(process.env.SALE_VISIBILITY_E2E);
  113 |   if (visibilityReview && !admin) {
  114 |     await page.setViewportSize({ width: 390, height: 1000 });
```