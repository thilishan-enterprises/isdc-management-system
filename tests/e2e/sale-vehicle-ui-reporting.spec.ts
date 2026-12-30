import { expect, test, type Page, type TestInfo } from "@playwright/test";

const runId = process.env.ISDC_SALE_UI_RUN_ID;
if (!runId || !/^[a-f0-9]{12}$/.test(runId))
  throw new Error(
    "SaleVehicle UI reporting checks require the disposable run identity.",
  );
const billBase = 1000 + (Number.parseInt(runId.slice(0, 8), 16) % 6000);
const descriptiveBill = String(billBase + 10);
const linkedBill = String(billBase + 11);
const unassociatedBill = String(billBase + 12);
const vehicleALabel = `Synthetic Registration Vehicle A · REG-A-${runId.toUpperCase()}`;
const vehicleBLabel = `Synthetic Registration Vehicle B · REG-B-${runId.toUpperCase()}`;

async function login(page: Page, role: "ADMIN" | "STAFF") {
  await page.goto("/login");
  await page
    .getByText(role === "ADMIN" ? "Administrator" : "Staff", { exact: true })
    .click();
  await page
    .getByLabel("Username", { exact: true })
    .fill(
      role === "ADMIN"
        ? process.env.RETURNS_E2E_ADMIN!
        : process.env.RETURNS_E2E_STAFF!,
    );
  await page
    .getByLabel("Password", { exact: true })
    .fill(process.env.RETURNS_E2E_PASSWORD!);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/dashboard/);
}

async function openSale(page: Page, bill: string) {
  await page.goto(`/sales?q=${encodeURIComponent(bill)}&searchMode=bill`);
  const row = page.getByRole("row").filter({ hasText: bill }).first();
  await expect(row).toBeVisible();
  await row.click();
  await expect(
    page.getByRole("heading", { name: `Bill ${bill}`, exact: true }),
  ).toBeVisible();
  const association = page
    .locator("details")
    .filter({ hasText: "Sale vehicle association" });
  await expect(association).toHaveCount(1);
  await expect
    .poll(() => association.evaluate((element) => (element as HTMLDetailsElement).open))
    .toBe(false);
  await association.locator("summary").click();
  await expect(
    page.getByRole("region", { name: "Sale vehicle association" }),
  ).toBeVisible();
}

async function capture(page: Page, testInfo: TestInfo, name: string) {
  await page.screenshot({
    path: testInfo.outputPath(name),
    fullPage: true,
    animations: "disabled",
  });
}

function confirmationDialog(
  page: Page,
  operation: "Change" | "Remove" | "Reactivate",
) {
  return page
    .getByRole("dialog")
    .filter({
      has: page.getByRole("heading", {
        name: `Confirm ${operation}`,
        exact: true,
      }),
    });
}

test("ADMIN Sale Details supports confirmed lifecycle operations and shows history", async ({
  page,
}, testInfo) => {
  test.setTimeout(90_000);
  await login(page, "ADMIN");
  await openSale(page, descriptiveBill);
  const panel = page.getByRole("region", { name: "Sale vehicle association" });
  await expect(panel).toContainText(
    testInfo.project.name === "desktop" ? vehicleALabel : vehicleBLabel,
  );
  await expect(panel).toContainText("Active association");
  await expect(panel).toContainText("distinct from driver duty");
  await expect(
    panel.getByRole("button", { name: "Change vehicle" }),
  ).toBeVisible();

  if (testInfo.project.name === "desktop") {
    await panel.getByRole("button", { name: "Change vehicle" }).click();
    const confirmation = confirmationDialog(page, "Change");
    await expect(confirmation).toContainText("Current version 1");
    await expect(
      confirmation.getByRole("button", { name: "Confirm association update" }),
    ).toBeDisabled();
    await capture(page, testInfo, "sale-vehicle-confirmation-validation.png");
    await confirmation
      .getByLabel("Sale association vehicle")
      .selectOption({ label: vehicleBLabel });
    await confirmation
      .getByLabel("Sale association reason")
      .fill("Synthetic browser vehicle change");
    await confirmation
      .getByRole("button", { name: "Confirm association update" })
      .click();
    await expect(confirmation).toBeHidden();
    await expect(panel).toContainText("Changed · sequence 2");
    await expect(panel).toContainText(vehicleBLabel);

    await panel.getByRole("button", { name: "Remove association" }).click();
    const removal = confirmationDialog(page, "Remove");
    await removal
      .getByLabel("Sale association reason")
      .fill("Synthetic browser removal");
    await removal
      .getByRole("button", { name: "Confirm association update" })
      .click();
    await expect(panel).toContainText("Removed · sequence 3");
    await expect(panel).toContainText("Removed association");

    await panel.getByRole("button", { name: "Reactivate association" }).click();
    const reactivation = confirmationDialog(page, "Reactivate");
    await reactivation
      .getByLabel("Sale association reason")
      .fill("Synthetic browser reactivation");
    await reactivation
      .getByRole("button", { name: "Confirm association update" })
      .click();
    await expect(panel).toContainText("Reactivated · sequence 4");
    await expect(panel).toContainText("Active association");
  }
  await capture(page, testInfo, `sale-details-${testInfo.project.name}.png`);
});

test("STAFF Sale Details exposes association history without lifecycle controls", async ({
  page,
}, testInfo) => {
  await login(page, "STAFF");
  await openSale(page, descriptiveBill);
  const panel = page.getByRole("region", { name: "Sale vehicle association" });
  await expect(panel).toContainText("Association history");
  await expect(
    panel.getByRole("button", {
      name: /Change vehicle|Remove association|Reactivate association/,
    }),
  ).toHaveCount(0);
  await capture(
    page,
    testInfo,
    `staff-sale-details-${testInfo.project.name}.png`,
  );
});

test("registered sale without a vehicle cannot receive a first-time post-registration association", async ({
  page,
}) => {
  await login(page, "ADMIN");
  await openSale(page, unassociatedBill);
  const panel = page.getByRole("region", { name: "Sale vehicle association" });
  await expect(panel).toContainText("No sale vehicle association was recorded");
  await expect(panel).toContainText("cannot be added after registration");
  await expect(
    panel.getByRole("button", {
      name: /Change vehicle|Remove association|Reactivate association/,
    }),
  ).toHaveCount(0);
});

test("vehicle history and report keep sale association and driver-day assignment distinct", async ({
  page,
}, testInfo) => {
  await login(page, "ADMIN");
  await page.goto(
    `/vehicles/${process.env.ISDC_SALE_UI_LINKED_VEHICLE_ID}?section=sale-associations`,
  );
  const historyHeading = page.getByRole("heading", {
    name: "Sale Vehicle Association History",
  });
  await expect(historyHeading).toBeVisible({ timeout: 20_000 });
  await expect(
    page.getByRole("link", { name: `Bill ${linkedBill}`, exact: true }).first(),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: /Open linked driver-day assignment/ }),
  ).toBeVisible();
  await expect(
    page.getByText(/separate from driver-vehicle assignments/).first(),
  ).toBeVisible();
  await capture(
    page,
    testInfo,
    `vehicle-association-history-${testInfo.project.name}.png`,
  );

  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Colombo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
  const from = new Date(`${today}T00:00:00Z`);
  from.setUTCDate(from.getUTCDate() - 30);
  await page.goto(
    `/reports?category=vehicle-expense&groupBy=sale-association&dateBasis=recorded&from=${from.toISOString().slice(0, 10)}&to=${today}`,
  );
  await expect(
    page.getByRole("heading", { name: "Vehicle & Expense" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Sale vehicle association events" }),
  ).toBeVisible();
  await expect(
    page.getByRole("cell", { name: descriptiveBill, exact: true }).first(),
  ).toBeVisible();
  await expect(
    page.getByRole("cell", { name: linkedBill, exact: true }).first(),
  ).toBeVisible();
  await expect(
    page.getByRole("cell", { name: "Linked driver-day assignment", exact: true }).first(),
  ).toBeVisible();
  await capture(
    page,
    testInfo,
    `sale-association-report-${testInfo.project.name}.png`,
  );
});

test("@gate write-disabled server hides sale association mutation controls", async ({
  page,
}, testInfo) => {
  await login(page, "ADMIN");
  await openSale(page, descriptiveBill);
  const panel = page.getByRole("region", { name: "Sale vehicle association" });
  await expect(panel).toContainText("Association history");
  await expect(
    panel.getByRole("button", {
      name: /Change vehicle|Remove association|Reactivate association/,
    }),
  ).toHaveCount(0);
  await capture(
    page,
    testInfo,
    `sale-details-gate-disabled-${testInfo.project.name}.png`,
  );
});
