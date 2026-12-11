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
- generic [ref=f3e1]:
  - generic [ref=f3e2]:
    - generic [ref=f3e5]:
      - generic [ref=f3e7]:
        - img "ISDC Manager Logo" [ref=f3e9]
        - generic [ref=f3e10]:
          - generic [ref=f3e11]: ISDC Manager
          - generic [ref=f3e12]: Installment Management
      - generic [ref=f3e13]:
        - generic [ref=f3e14]:
          - generic [ref=f3e15]: Overview
          - list [ref=f3e17]:
            - listitem [ref=f3e18]:
              - link "Dashboard" [ref=f3e19] [cursor=pointer]:
                - /url: /dashboard
        - generic [ref=f3e26]:
          - generic [ref=f3e27]: Management
          - list [ref=f3e29]:
            - listitem [ref=f3e30]:
              - link "Add New Sale" [ref=f3e31] [cursor=pointer]:
                - /url: /sales/new
            - listitem [ref=f3e35]:
              - link "Collections" [ref=f3e36] [cursor=pointer]:
                - /url: /collections
            - listitem [ref=f3e44]:
              - link "Customer Base" [ref=f3e45] [cursor=pointer]:
                - /url: /sales
            - listitem [ref=f3e51]:
              - link "Products" [ref=f3e52] [cursor=pointer]:
                - /url: /products
            - listitem [ref=f3e58]:
              - link "Employees" [ref=f3e59] [cursor=pointer]:
                - /url: /employees
            - listitem [ref=f3e65]:
              - link "Vehicles" [ref=f3e66] [cursor=pointer]:
                - /url: /vehicles
            - listitem [ref=f3e71]:
              - link "Users" [ref=f3e72] [cursor=pointer]:
                - /url: /users
            - listitem [ref=f3e86]:
              - link "Customers" [ref=f3e87] [cursor=pointer]:
                - /url: /customers
        - generic [ref=f3e93]:
          - generic [ref=f3e94]: System
          - list [ref=f3e96]:
            - listitem [ref=f3e97]:
              - link "Settings" [ref=f3e98] [cursor=pointer]:
                - /url: /settings
      - generic [ref=f3e104]:
        - generic [ref=f3e105]: A
        - generic [ref=f3e106]:
          - generic [ref=f3e107]: admin-user-29936-6
          - generic [ref=f3e108]: Administrator
      - button "Toggle Sidebar" [ref=f3e109]
    - main [ref=f3e110]:
      - generic [ref=f3e111]:
        - button "Toggle Sidebar" [ref=f3e112] [cursor=pointer]
        - separator [ref=f3e114]
        - generic [ref=f3e115]:
          - heading "New Sale Registration" [level=1] [ref=f3e117]
          - paragraph [ref=f3e118]: Register a customer purchase and configure its installment plan.
        - button "Switch to dark mode" [ref=f3e119] [cursor=pointer]
        - button "Open account menu" [ref=f3e122] [cursor=pointer]:
          - generic [ref=f3e123]: A
          - generic [ref=f3e125]: admin-user-29936-6
      - main [ref=f3e126]:
        - generic [ref=f3e127]:
          - group [ref=f3e129]:
            - generic [ref=f3e130]:
              - generic [ref=f3e131]:
                - generic [ref=f3e133]:
                  - generic [ref=f3e140]:
                    - heading "Customer & Bill Information" [level=2] [ref=f3e141]
                    - paragraph [ref=f3e142]: Enter the customer's details and sale reference.
                  - generic [ref=f3e143]:
                    - generic [ref=f3e144]:
                      - generic [ref=f3e145]:
                        - text: Bill Number
                        - generic [ref=f3e146]: "*"
                      - textbox "Bill Number *" [ref=f3e147]:
                        - /placeholder: e.g. 0001
                        - text: "9191"
                    - generic [ref=f3e148]:
                      - generic [ref=f3e149]:
                        - text: Customer Name
                        - generic [ref=f3e150]: "*"
                      - textbox "Customer Name *" [ref=f3e151]:
                        - /placeholder: Full name as on NIC
                        - text: Registration Browser 9191
                    - generic [ref=f3e152]:
                      - generic [ref=f3e153]:
                        - text: Address
                        - generic [ref=f3e154]: "*"
                      - textbox "Address *" [ref=f3e155]:
                        - /placeholder: Residential address
                        - text: Synthetic address
                    - generic [ref=f3e156]:
                      - generic [ref=f3e157]:
                        - text: NIC Number
                        - generic [ref=f3e158]: "*"
                      - textbox "NIC Number *" [ref=f3e159]:
                        - /placeholder: 9 or 12 digit NIC number
                        - text: "420000009191"
                    - generic [ref=f3e160]:
                      - generic [ref=f3e161]:
                        - text: Primary Mobile
                        - generic [ref=f3e162]: "*"
                      - textbox "Primary Mobile *" [ref=f3e163]:
                        - /placeholder: Main contact number
                        - text: "0710009191"
                    - generic [ref=f3e164]:
                      - generic [ref=f3e165]: Additional Mobile
                      - textbox "Additional Mobile" [ref=f3e166]:
                        - /placeholder: Alternative number
                  - generic [ref=f3e167]:
                    - status [ref=f3e172]: No matching customer records found. You may proceed with the new sale registration.
                    - button "Recheck Record" [ref=f3e173] [cursor=pointer]
                - generic [ref=f3e175]:
                  - generic [ref=f3e176]:
                    - generic [ref=f3e182]:
                      - heading "Products" [level=2] [ref=f3e183]
                      - paragraph [ref=f3e184]: Select products, quantities and selling prices.
                    - generic [ref=f3e185]: 1 Selected
                  - region "Product entry" [ref=f3e186]:
                    - generic [ref=f3e187]:
                      - generic [ref=f3e188]:
                        - generic [ref=f3e189]: Category
                        - 'combobox "Category: Select category" [ref=f3e190] [cursor=pointer]':
                          - generic [ref=f3e191]: Select category
                        - textbox [aria-hidden] [ref=f3e194]
                      - generic [ref=f3e195]:
                        - generic [ref=f3e196]:
                          - text: Product
                          - generic [ref=f3e197]: "*"
                        - 'combobox "Product: Select product" [ref=f3e198] [cursor=pointer]':
                          - generic [ref=f3e199]: Select product
                        - textbox [aria-hidden] [ref=f3e202]
                      - generic [ref=f3e203]:
                        - generic [ref=f3e204]: Brand
                        - 'combobox "Brand: Select brand" [ref=f3e205] [cursor=pointer]':
                          - generic [ref=f3e206]: Select brand
                        - textbox [aria-hidden] [ref=f3e209]
                    - generic [ref=f3e210]:
                      - generic [ref=f3e211]:
                        - generic [ref=f3e212]:
                          - text: Unit Price (LKR)
                          - generic [ref=f3e213]: "*"
                        - generic [ref=f3e214]:
                          - button "Decrease unit price by LKR 50" [disabled]
                          - spinbutton "Unit Price (LKR) *" [disabled]
                          - button "Increase unit price by LKR 50" [disabled]
                      - generic [ref=f3e215]:
                        - generic [ref=f3e216]:
                          - text: Quantity
                          - generic [ref=f3e217]: "*"
                        - generic [ref=f3e218]:
                          - button "Decrease product quantity" [disabled]
                          - spinbutton "Quantity *" [disabled]: "1"
                          - button "Increase product quantity" [disabled]
                      - generic [ref=f3e219]:
                        - paragraph [ref=f3e220]: Total
                        - paragraph [ref=f3e221]: —
                      - generic [ref=f3e222]:
                        - button "Add product" [disabled]
                  - generic [ref=f3e223]:
                    - generic [ref=f3e224]:
                      - generic [ref=f3e225]: Product
                      - generic [ref=f3e226]: Qty
                      - generic [ref=f3e227]: Unit Price
                      - generic [ref=f3e228]: Subtotal
                    - generic [ref=f3e230]:
                      - generic [ref=f3e231]:
                        - paragraph [ref=f3e232]: Registration Product
                        - paragraph [ref=f3e233]: Registration Brand
                      - generic [ref=f3e235]:
                        - button "Decrease quantity for Registration Product" [disabled]
                        - spinbutton "Quantity" [ref=f3e236]: "1"
                        - button "Increase quantity for Registration Product" [ref=f3e237] [cursor=pointer]
                      - generic [ref=f3e239]:
                        - button "Decrease unit price for Registration Product by LKR 50" [ref=f3e240] [cursor=pointer]
                        - spinbutton "Unit Price (LKR)" [ref=f3e241]: "1200"
                        - button "Increase unit price for Registration Product by LKR 50" [ref=f3e242] [cursor=pointer]
                      - generic [ref=f3e243]: LKR 1,200.00
                      - button "Remove Registration Product" [ref=f3e246] [cursor=pointer]
                    - generic [ref=f3e247]:
                      - generic [ref=f3e248]: 1 Total Units
                      - generic [ref=f3e249]: "Products Total: LKR 1,200.00"
                - generic [ref=f3e251]:
                  - generic [ref=f3e257]:
                    - heading "Payment Plan" [level=2] [ref=f3e258]
                    - paragraph [ref=f3e259]: Set the down payment and installment schedule.
                  - generic [ref=f3e260]:
                    - generic [ref=f3e261]:
                      - generic [ref=f3e262]:
                        - text: Down Payment (LKR)
                        - generic [ref=f3e263]: "*"
                      - generic [ref=f3e264]:
                        - button "Decrease advance payment by LKR 100" [ref=f3e265] [cursor=pointer]
                        - spinbutton "Down Payment (LKR) *" [ref=f3e266]: "300"
                        - button "Increase advance payment by LKR 100" [ref=f3e267] [cursor=pointer]
                    - generic [ref=f3e268]:
                      - generic [ref=f3e269]:
                        - text: Monthly Installment (LKR)
                        - generic [ref=f3e270]: "*"
                      - generic [ref=f3e271]:
                        - button "Decrease monthly installment by LKR 500" [ref=f3e272] [cursor=pointer]
                        - spinbutton "Monthly Installment (LKR) *" [ref=f3e273]: "300"
                        - button "Increase monthly installment by LKR 500" [ref=f3e274] [cursor=pointer]
                    - generic [ref=f3e275]:
                      - generic [ref=f3e276]:
                        - text: First Installment Date
                        - generic [ref=f3e277]: "*"
                      - button "First Installment Date *" [ref=f3e278] [cursor=pointer]:
                        - generic [ref=f3e279]: 15 Feb 2024
                  - generic [ref=f3e280]:
                    - generic [ref=f3e281]:
                      - generic [ref=f3e282]: Installment Schedule Preview
                      - generic [ref=f3e286]: 3 Monthly Payments
                    - generic [ref=f3e287]:
                      - generic [ref=f3e288]:
                        - paragraph [ref=f3e289]: Total installments
                        - paragraph [ref=f3e290]: "3"
                      - generic [ref=f3e291]:
                        - paragraph [ref=f3e292]: Regular Payment
                        - paragraph [ref=f3e293]: LKR 300.00
                        - paragraph [ref=f3e294]: × 3 payments
                - generic [ref=f3e296]:
                  - generic [ref=f3e301]:
                    - heading "Sale & Collection Details" [level=2] [ref=f3e302]
                    - paragraph [ref=f3e303]: Sales date, responsible employee and collection information.
                  - generic [ref=f3e304]:
                    - generic [ref=f3e305]:
                      - generic [ref=f3e306]:
                        - text: Sales Date
                        - generic [ref=f3e307]: "*"
                      - button "Sales Date *" [ref=f3e308] [cursor=pointer]:
                        - generic [ref=f3e309]: 15 Jan 2024
                    - generic [ref=f3e310]:
                      - generic [ref=f3e311]:
                        - text: Salesman
                        - generic [ref=f3e312]: "*"
                      - combobox "Salesman *" [ref=f3e313] [cursor=pointer]:
                        - generic [ref=f3e314]: Registration Employee B
                        - img [aria-hidden]: ▼
                      - textbox [aria-hidden] [ref=f3e315]: registration-employee-b
                      - generic [ref=f3e316]:
                        - checkbox "Also assign Driver duty for this date" [ref=f3e317]
                        - text: Also assign Driver duty for this date
                      - generic [ref=f3e319]:
                        - generic [ref=f3e320]: Vehicle (optional)
                        - 'combobox "Vehicle: Continue without a vehicle" [ref=f3e321] [cursor=pointer]':
                          - generic [ref=f3e322]: Continue without a vehicle
                        - textbox [aria-hidden] [ref=f3e325]
                        - paragraph [ref=f3e326]: Maintenance dates show warnings only; they do not block an assignment.
                    - generic [ref=f3e327]:
                      - generic [ref=f3e328]: Collection Area
                      - 'combobox "Collection Area: Select or create an area" [expanded] [ref=f3e329] [cursor=pointer]':
                        - generic [ref=f3e330]: Select or create an area
                      - dialog [ref=f3e335]:
                        - combobox "Search collection areas" [expanded] [active] [ref=f3e337]: South route
                        - status [ref=f3e338]
                        - listbox [ref=f3e339]:
                          - 'option "Create area: South route" [ref=f3e340]'
                      - textbox [aria-hidden] [ref=f3e344]
                    - generic [ref=f3e346]:
                      - generic [ref=f3e347]: Location Directions / Notes
                      - textbox "Location Directions / Notes" [ref=f3e348]:
                        - /placeholder: Optional directions or useful notes for the collection team
                    - generic [ref=f3e350]:
                      - generic [ref=f3e351]: Guarantor Contact Details
                      - textbox "Guarantor Contact Details" [ref=f3e352]:
                        - /placeholder: Name, mobile number and address (optional)
              - complementary [ref=f3e353]:
                - generic [ref=f3e354]:
                  - generic [ref=f3e360]:
                    - heading "Sale Summary" [level=2] [ref=f3e361]
                    - paragraph [ref=f3e362]: Live payment breakdown
                  - generic [ref=f3e363]:
                    - generic [ref=f3e364]:
                      - generic [ref=f3e365]:
                        - generic [ref=f3e366]:
                          - paragraph [ref=f3e367]: Products
                          - paragraph [ref=f3e368]: 1 units total
                        - generic [ref=f3e369]:
                          - paragraph [ref=f3e370]: Registration Product - Registration Brand
                          - paragraph [ref=f3e371]: × 1
                      - generic [ref=f3e373]:
                        - generic [ref=f3e374]: Sale amount
                        - generic [ref=f3e375]: LKR 1,200.00
                      - generic [ref=f3e376]:
                        - generic [ref=f3e377]: Down payment
                        - generic [ref=f3e378]: − LKR 300.00
                    - generic [ref=f3e379]:
                      - paragraph [ref=f3e380]: Outstanding balance
                      - paragraph [ref=f3e381]: LKR 900.00
                    - generic [ref=f3e383]:
                      - paragraph [ref=f3e384]: Regular Payment
                      - paragraph [ref=f3e385]: LKR 300.00
                      - paragraph [ref=f3e386]: × 3 payments
                    - paragraph [ref=f3e388]: Sale details are ready to submit.
                    - generic [ref=f3e392]:
                      - button "Register sale" [ref=f3e393] [cursor=pointer]
                      - button "Cancel" [ref=f3e394] [cursor=pointer]
                    - paragraph [ref=f3e395]: Product stock will be validated and updated when the sale is registered.
          - generic [ref=f3e397]:
            - generic [ref=f3e402]:
              - heading "Recent sales" [level=2] [ref=f3e403]
              - paragraph [ref=f3e404]: Select a sale to view its complete details.
            - table [ref=f3e406]:
              - rowgroup [ref=f3e407]:
                - row [ref=f3e408]:
                  - columnheader "Bill No." [ref=f3e409]
                  - columnheader "Customer Name" [ref=f3e410]
                  - columnheader "Sale Total" [ref=f3e411]
                  - columnheader "Down Payment" [ref=f3e412]
                  - columnheader "Balance" [ref=f3e413]
                  - columnheader "First Installment" [ref=f3e414]
                  - columnheader "Sales Date" [ref=f3e415]
                  - columnheader "Salesman" [ref=f3e416]
              - rowgroup [ref=f3e417]:
                - row "View sale 9968 for Synthetic legacy customer" [ref=f3e418] [cursor=pointer]:
                  - cell "9968" [ref=f3e419]
                  - cell "Synthetic legacy customer" [ref=f3e420]
                  - cell "LKR 100.00" [ref=f3e421]
                  - cell "LKR 0.00" [ref=f3e422]
                  - cell "LKR 99.00" [ref=f3e423]
                  - cell "N/A" [ref=f3e424]
                  - cell "Dec 08, 2026" [ref=f3e425]
                  - cell "N/A" [ref=f3e426]
                - row "View sale 9979 for Synthetic legacy customer" [ref=f3e427] [cursor=pointer]:
                  - cell "9979" [ref=f3e428]
                  - cell "Synthetic legacy customer" [ref=f3e429]
                  - cell "LKR 100.00" [ref=f3e430]
                  - cell "LKR 100.00" [ref=f3e431]
                  - cell "LKR 0.00" [ref=f3e432]
                  - cell "N/A" [ref=f3e433]
                  - cell "Dec 08, 2026" [ref=f3e434]
                  - cell "N/A" [ref=f3e435]
                - row "View sale 9978 for Synthetic legacy customer" [ref=f3e436] [cursor=pointer]:
                  - cell "9978" [ref=f3e437]
                  - cell "Synthetic legacy customer" [ref=f3e438]
                  - cell "LKR 100.00" [ref=f3e439]
                  - cell "LKR 100.00" [ref=f3e440]
                  - cell "LKR 0.00" [ref=f3e441]
                  - cell "N/A" [ref=f3e442]
                  - cell "Dec 08, 2026" [ref=f3e443]
                  - cell "N/A" [ref=f3e444]
                - row "View sale 9977 for Synthetic legacy customer" [ref=f3e445] [cursor=pointer]:
                  - cell "9977" [ref=f3e446]
                  - cell "Synthetic legacy customer" [ref=f3e447]
                  - cell "LKR 100.00" [ref=f3e448]
                  - cell "LKR 100.00" [ref=f3e449]
                  - cell "LKR 0.00" [ref=f3e450]
                  - cell "N/A" [ref=f3e451]
                  - cell "Dec 08, 2026" [ref=f3e452]
                  - cell "N/A" [ref=f3e453]
                - row "View sale 9976 for Synthetic legacy customer" [ref=f3e454] [cursor=pointer]:
                  - cell "9976" [ref=f3e455]
                  - cell "Synthetic legacy customer" [ref=f3e456]
                  - cell "LKR 100.00" [ref=f3e457]
                  - cell "LKR 100.00" [ref=f3e458]
                  - cell "LKR 0.00" [ref=f3e459]
                  - cell "N/A" [ref=f3e460]
                  - cell "Dec 08, 2026" [ref=f3e461]
                  - cell "N/A" [ref=f3e462]
                - row "View sale 9975 for Synthetic legacy customer" [ref=f3e463] [cursor=pointer]:
                  - cell "9975" [ref=f3e464]
                  - cell "Synthetic legacy customer" [ref=f3e465]
                  - cell "LKR 100.00" [ref=f3e466]
                  - cell "LKR 100.00" [ref=f3e467]
                  - cell "LKR 0.00" [ref=f3e468]
                  - cell "N/A" [ref=f3e469]
                  - cell "Dec 08, 2026" [ref=f3e470]
                  - cell "N/A" [ref=f3e471]
                - row "View sale 9974 for Synthetic legacy customer" [ref=f3e472] [cursor=pointer]:
                  - cell "9974" [ref=f3e473]
                  - cell "Synthetic legacy customer" [ref=f3e474]
                  - cell "LKR 100.00" [ref=f3e475]
                  - cell "LKR 100.00" [ref=f3e476]
                  - cell "LKR 0.00" [ref=f3e477]
                  - cell "N/A" [ref=f3e478]
                  - cell "Dec 08, 2026" [ref=f3e479]
                  - cell "N/A" [ref=f3e480]
                - row "View sale 9973 for Synthetic legacy customer" [ref=f3e481] [cursor=pointer]:
                  - cell "9973" [ref=f3e482]
                  - cell "Synthetic legacy customer" [ref=f3e483]
                  - cell "LKR 100.00" [ref=f3e484]
                  - cell "LKR 100.00" [ref=f3e485]
                  - cell "LKR 0.00" [ref=f3e486]
                  - cell "N/A" [ref=f3e487]
                  - cell "Dec 08, 2026" [ref=f3e488]
                  - cell "N/A" [ref=f3e489]
                - row "View sale 9972 for Synthetic legacy customer" [ref=f3e490] [cursor=pointer]:
                  - cell "9972" [ref=f3e491]
                  - cell "Synthetic legacy customer" [ref=f3e492]
                  - cell "LKR 100.00" [ref=f3e493]
                  - cell "LKR 100.00" [ref=f3e494]
                  - cell "LKR 0.00" [ref=f3e495]
                  - cell "N/A" [ref=f3e496]
                  - cell "Dec 08, 2026" [ref=f3e497]
                  - cell "N/A" [ref=f3e498]
                - row "View sale 9971 for Synthetic legacy customer" [ref=f3e499] [cursor=pointer]:
                  - cell "9971" [ref=f3e500]
                  - cell "Synthetic legacy customer" [ref=f3e501]
                  - cell "LKR 100.00" [ref=f3e502]
                  - cell "LKR 100.00" [ref=f3e503]
                  - cell "LKR 0.00" [ref=f3e504]
                  - cell "N/A" [ref=f3e505]
                  - cell "Dec 08, 2026" [ref=f3e506]
                  - cell "N/A" [ref=f3e507]
  - region "Notifications alt+T"
  - alert [ref=f3e508]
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