import { expect, test, type Page } from "@playwright/test";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

const output = process.env.SALE_MODULE_REVIEW_OUTPUT;
if (!output) throw new Error("SALE_MODULE_REVIEW_OUTPUT must point to the isolated performance output.");
const fixturePrefix = process.env.SALE_PERF_FIXTURE_PREFIX ?? "LOAD";
const fixtureDisplayPrefix = fixturePrefix === "LOAD" ? "Load" : fixturePrefix;
const fixtureBill = (index: number) => `${fixturePrefix}-${String(index).padStart(4, "0")}`;
const fixtureCustomer = (index: number) => `${fixtureDisplayPrefix} Audit Customer ${String(index).padStart(4, "0")}`;
const fixtureProduct = (index: number) => `${fixtureDisplayPrefix} Audit Product ${String(index).padStart(4, "0")}`;
const fixtureSaleId = (index: number) => `${fixturePrefix.toLowerCase()}-audit-sale-${String(index).padStart(4, "0")}`;
const fixtureSalesperson = process.env.SALE_PERF_SALESPERSON ?? "Audit Salesperson";
const fixtureArea = process.env.SALE_PERF_AREA ?? "Audit South";
const fixtureVehicleName = process.env.SALE_PERF_VEHICLE_NAME ?? "Audit Van";
const fixtureVehicleRegistration = process.env.SALE_PERF_VEHICLE_REGISTRATION ?? "AUDIT-001";

type RequestSample = { method: string; started: number; ended?: number; path: string; failed?: boolean };
type Measurement = {
  name: string;
  count: number;
  wallMs: { median: number; p95: number; samples: number[] };
  requestCount: { median: number; p95: number; samples: number[] };
  serverActionCount: { median: number; p95: number; samples: number[] };
  serverActionMs: { median: number | null; p95: number | null; samples: number[] };
  samples: Array<{ startedAt: string; endedAt: string; wallMs: number; requestCount: number; serverActionCount: number; serverActionMs: number[] }>;
};

function summarize(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  const at = (fraction: number) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * fraction) - 1))];
  return { median: Number(at(0.5).toFixed(1)), p95: Number(at(0.95).toFixed(1)), samples: values.map(value => Number(value.toFixed(1))) };
}

function tracker(page: Page) {
  const entries: RequestSample[] = [];
  const byRequest = new Map<object, RequestSample>();
  page.on("request", request => {
    const entry: RequestSample = { method: request.method(), path: new URL(request.url()).pathname, started: performance.now() };
    entries.push(entry);
    byRequest.set(request, entry);
  });
  page.on("requestfinished", request => {
    const entry = byRequest.get(request);
    if (entry) entry.ended = performance.now();
  });
  page.on("requestfailed", request => {
    const entry = byRequest.get(request);
    if (entry) { entry.ended = performance.now(); entry.failed = true; }
  });
  const measurements: Measurement[] = [];
  async function measure(name: string, action: (index: number) => Promise<void>, count = 5) {
    const samples = [];
    const actionDurations: number[] = [];
    const wallDurations: number[] = [];
    const requestCounts: number[] = [];
    const actionCounts: number[] = [];
    for (let index = 0; index < count; index++) {
      const startIndex = entries.length;
      const startedAt = new Date().toISOString();
      const started = performance.now();
      await action(index);
      const selected = entries.slice(startIndex);
      const endedAt = new Date().toISOString();
      const wallMs = performance.now() - started;
      const actionMs = selected.filter(entry => entry.method === "POST" && entry.ended !== undefined).map(entry => entry.ended! - entry.started);
      const requestCount = selected.length;
      const actionCount = selected.filter(entry => entry.method === "POST").length;
      wallDurations.push(wallMs);
      requestCounts.push(requestCount);
      actionCounts.push(actionCount);
      actionDurations.push(...actionMs);
      samples.push({ startedAt, endedAt, wallMs: Number(wallMs.toFixed(1)), requestCount, serverActionCount: actionCount, serverActionMs: actionMs.map(value => Number(value.toFixed(1))) });
    }
    const nextMeasurement: Measurement = {
      name,
      count,
      wallMs: summarize(wallDurations),
      requestCount: summarize(requestCounts),
      serverActionCount: summarize(actionCounts),
      serverActionMs: actionDurations.length ? summarize(actionDurations) : { median: null, p95: null, samples: [] },
      samples,
    };
    const existingIndex = measurements.findIndex(item => item.name === name);
    if (existingIndex < 0) measurements.push(nextMeasurement);
    else {
      const allSamples = [...measurements[existingIndex].samples, ...samples];
      const allActionDurations = allSamples.flatMap(sample => sample.serverActionMs);
      measurements[existingIndex] = {
        name,
        count: allSamples.length,
        wallMs: summarize(allSamples.map(sample => sample.wallMs)),
        requestCount: summarize(allSamples.map(sample => sample.requestCount)),
        serverActionCount: summarize(allSamples.map(sample => sample.serverActionCount)),
        serverActionMs: allActionDurations.length ? summarize(allActionDurations) : { median: null, p95: null, samples: [] },
        samples: allSamples,
      };
    }
  }
  return { measure, measurements };
}

async function login(page: Page) {
  await page.goto("/login");
  await page.getByText("Administrator", { exact: true }).click();
  await page.getByLabel("Username", { exact: true }).fill(process.env.RETURNS_E2E_ADMIN!);
  await page.getByLabel("Password", { exact: true }).fill(process.env.RETURNS_E2E_PASSWORD!);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/dashboard/);
}

async function waitSales(page: Page, bill?: string) {
  await expect(page.getByRole("region", { name: "Table records" }).getByRole("row").nth(1)).toBeVisible();
  if (bill) await expect(page.getByRole("row").filter({ hasText: bill })).toBeVisible();
}

async function setDate(page: Page, selector: string, value: string) {
  await page.locator(selector).click();
  const picker = page.locator('[data-slot="popover-content"][data-open]').last();
  await picker.getByPlaceholder("YYYY-MM-DD").fill(value);
  await picker.getByRole("button", { name: "Set date", exact: true }).click();
}

test("measure Sales and New Sale on an isolated production build", async ({ page }) => {
  test.setTimeout(600_000);
  page.setDefaultTimeout(15_000);
  const results = tracker(page);
  await page.route("**/api/drafts", route => route.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
  await login(page);

  await results.measure("sales-cold-navigation-with-statistics", async () => {
    await page.goto("/sales", { waitUntil: "domcontentloaded" });
    await waitSales(page);
    await expect(page.getByText("Total Sales", { exact: true })).toBeVisible();
  }, 1);
  await results.measure("sales-warm-navigation-with-statistics", async index => {
    await page.goto(index % 2 ? "/sales?size=25" : "/sales?size=50", { waitUntil: "domcontentloaded" });
    await waitSales(page);
  }, 7);
  await results.measure("sales-hidden-statistics-navigation", async () => {
    await page.goto("/sales?stats=hidden", { waitUntil: "domcontentloaded" });
    await waitSales(page);
  }, 5);
  await results.measure("sales-bill-search", async index => {
    const number = 500 + index;
    await page.goto(`/sales?searchMode=bill&q=${encodeURIComponent(fixtureBill(number))}`, { waitUntil: "domcontentloaded" });
    await waitSales(page, fixtureBill(number));
  }, 7);
  await results.measure("sales-customer-search", async index => {
    const number = 500 + index;
    await page.goto(`/sales?searchMode=customer&q=${encodeURIComponent(fixtureCustomer(number))}`, { waitUntil: "domcontentloaded" });
    await waitSales(page, fixtureBill(number));
  }, 7);
  await results.measure("sales-pagination", async index => {
    await page.goto(`/sales?size=25&page=${index % 2 + 1}`, { waitUntil: "domcontentloaded" });
    await waitSales(page);
  }, 7);

  await results.measure("sale-details-open", async () => {
    await page.goto(`/sales?searchMode=bill&q=${encodeURIComponent(fixtureBill(500))}`, { waitUntil: "domcontentloaded" });
    const row = page.getByRole("row").filter({ hasText: fixtureBill(500) });
    await row.locator('input[type="checkbox"]').check();
    await page.getByRole("region", { name: "Selected record actions" }).getByRole("button", { name: "View", exact: true }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await expect(page.getByRole("dialog").getByText(fixtureCustomer(500), { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Close sale details" }).click();
  }, 5);
  await results.measure("edit-sale-load", async () => {
    await page.goto(`/sales/${fixtureSaleId(500)}/edit`, { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: "Edit Sale" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Save Changes" })).toBeVisible();
  }, 5);
  await results.measure("deletion-review", async () => {
    await page.goto(`/sales?searchMode=bill&q=${encodeURIComponent(fixtureBill(500))}`, { waitUntil: "domcontentloaded" });
    const checkbox = page.locator('input[aria-label^="Select row "]').first();
    await checkbox.check();
    await page.getByRole("button", { name: "Delete", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Permanently delete sale?" })).toBeVisible();
    await page.getByRole("button", { name: "Keep sale" }).click();
  }, 5);

  await results.measure("new-sale-cold-navigation", async () => {
    await page.goto("/sales/new", { waitUntil: "domcontentloaded" });
    await expect(page.locator("#billNumber")).toBeVisible();
  }, 1);
  await results.measure("new-sale-warm-navigation", async () => {
    await page.goto("/sales/new", { waitUntil: "domcontentloaded" });
    await expect(page.locator("#billNumber")).toBeVisible();
  }, 7);
  await results.measure("new-sale-customer-suggestions-1000-records", async index => {
    await page.locator("#fullName").fill(fixtureCustomer(500 + index));
    await expect(page.getByRole("list", { name: "Existing customer suggestions" })).toContainText(`${fixtureDisplayPrefix} Audit Customer`);
  }, 7);

  await page.locator("#billNumber").fill("9901");
  await page.locator("#fullName").fill("Synthetic Performance Guest");
  await page.locator("#address").fill("Synthetic Performance Address");
  await page.locator("#nic").fill("990100001234");
  await page.locator("#mobile").fill("0719900000");
  await results.measure("new-sale-check-record", async index => {
    if (index > 0) {
      await page.locator("#fullName").fill(`Synthetic Performance Guest ${index}`);
      await page.locator("#nic").fill(`99010000123${index}`);
      await page.locator("#mobile").fill(`071990000${index}`);
    }
    const action = page.getByRole("button", { name: /Check Record|Recheck Record/ }).first();
    await action.click();
    await expect(page.getByRole("button", { name: "Recheck Record", exact: true })).toBeVisible();
  }, 5);
  await results.measure("new-sale-catalogue-search-1000-products", async index => {
    await page.locator("#draftProductId").click();
    const input = page.getByRole("combobox", { name: "Search products" });
    await input.fill(fixtureProduct(996 + index));
    await expect(page.getByRole("option", { name: fixtureProduct(996 + index), exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
  }, 5);
  await results.measure("new-sale-collection-area-search", async () => {
    await page.locator("#area").click();
    await page.getByRole("combobox", { name: "Search collection areas" }).fill(fixtureArea);
    await expect(page.getByRole("option", { name: fixtureArea, exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
  }, 5);
  await page.locator("#saleDate").click();
  const saleDay = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Colombo", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(new Date());
  await page.getByPlaceholder("YYYY-MM-DD").fill(saleDay);
  await page.getByRole("button", { name: "Set date", exact: true }).click();
  await page.locator("#salesEmployeeId").click();
  await page.getByRole("option", { name: fixtureSalesperson, exact: true }).click();
  await results.measure("new-sale-vehicle-search", async () => {
    await page.locator("#driver-vehicle").click();
    await expect(page.getByRole("combobox", { name: "Search vehicles" })).toBeVisible();
    await page.getByRole("combobox", { name: "Search vehicles" }).fill(fixtureVehicleRegistration);
    await expect(page.getByRole("option", { name: new RegExp(fixtureVehicleName) })).toBeVisible();
    await page.keyboard.press("Escape");
  }, 5);

  const registrationDay = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Colombo", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(new Date());
  const firstDueDate = new Date(`${registrationDay}T00:00:00.000Z`);
  firstDueDate.setUTCMonth(firstDueDate.getUTCMonth() + 1);
  const firstDueDay = firstDueDate.toISOString().slice(0, 10);
  const registrationBills = Array.from({ length: 5 }, (_, index) => String(9701 + index));
  const registrationNames = ["Aster Quill", "Brass Osprey", "Cedar Galaxy", "Dappled Juniper", "Emerald Finch"];
  for (let index = 0; index < registrationBills.length; index++) {
    const bill = registrationBills[index];
    await page.goto("/sales/new", { waitUntil: "domcontentloaded" });
    await expect(page.locator("#billNumber")).toBeVisible();
    for (const [id, value] of Object.entries({
      billNumber: bill,
      fullName: registrationNames[index],
      address: `Residence of ${registrationNames[index]} at Synthetic Boulevard`,
      nic: `99000090${String(index + 1).padStart(4, "0")}`,
      mobile: `071990${String(index + 1).padStart(4, "0")}`,
    })) await page.locator(`#${id}`).fill(value);
    await page.getByRole("button", { name: "Check Record", exact: true }).click();
    const matchDialog = page.getByRole("dialog", { name: "Review customer match" });
    if (await matchDialog.isVisible()) {
      await matchDialog.locator('input[type="radio"]').last().check({ force: true });
      const confirmCustomer = matchDialog.getByRole("button", { name: "Use new customer and continue", exact: true });
      await expect(confirmCustomer).toBeEnabled();
      await confirmCustomer.click();
    }
    await expect(page.getByRole("button", { name: "Recheck Record", exact: true })).toBeVisible();
    await page.locator("#draftProductId").click();
    await page.getByRole("option", { name: fixtureProduct(1), exact: true }).click();
    await page.getByRole("button", { name: "Add product", exact: true }).click();
    await setDate(page, "#saleDate", registrationDay);
    await setDate(page, "#firstInstallmentDate", firstDueDay);
    await page.locator("#monthlyInstallmentAmount").fill("250");
    await page.locator("#salesEmployeeId").click();
    await page.getByRole("option", { name: fixtureSalesperson, exact: true }).click();
    const driverDuty = page.getByRole("checkbox", { name: "Also assign Driver duty for this date" });
    if (await driverDuty.count() && await driverDuty.isChecked()) await driverDuty.uncheck();
    await expect(page.getByRole("button", { name: "Register sale", exact: true })).toBeEnabled();
    await results.measure("synthetic-sale-registration", async () => {
      await page.getByRole("button", { name: "Register sale", exact: true }).click();
      await expect(page.getByRole("row", { name: new RegExp(`View sale ${bill} for ${registrationNames[index]}`) })).toBeVisible();
    }, 1);
  }

  await page.goto(`/sales?searchMode=bill&q=${encodeURIComponent(registrationBills[0])}`, { waitUntil: "domcontentloaded" });
  const editRow = page.getByRole("row").filter({ hasText: registrationBills[0] });
  await expect(editRow).toBeVisible();
  await editRow.locator('input[type="checkbox"]').check();
  await page.getByRole("region", { name: "Selected record actions" }).getByRole("button", { name: "Edit", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Edit Sale" })).toBeVisible();
  const editUrl = page.url();
  for (let index = 0; index < 5; index++) {
    await page.goto(editUrl, { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: "Edit Sale" })).toBeVisible();
    const additionalDetails = page.locator("details").filter({ hasText: "Guarantor and sale notes" });
    if (!(await additionalDetails.evaluate(element => (element as HTMLDetailsElement).open)))
      await additionalDetails.locator("summary").click();
    await expect(page.locator("#saleNotes")).toBeVisible();
    await page.locator("#saleNotes").fill(`Synthetic performance edit ${index + 1}`);
    await page.getByLabel(/Reason for changes/).fill(`Synthetic performance metadata update ${index + 1}`);
    await results.measure("synthetic-sale-edit-save", async () => {
      await page.getByRole("button", { name: "Save Changes", exact: true }).click();
      await expect(page).toHaveURL(/\/sales(?:\?|$)/);
    }, 1);
  }

  for (let index = 0; index < 5; index++) {
    await page.goto("/sales/review-payment-sale/edit?returnTo=%2Fsales", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: "Edit Sale" })).toBeVisible();
    await page.getByRole("button", { name: "Edit", exact: true }).first().click();
    await page.locator("#payment-correction-amount").fill(String(55 + index));
    await page.locator("#payment-correction-evidence-kind").click();
    await page.getByRole("option", { name: "Verified receipt", exact: true }).click();
    await page.locator("#payment-correction-evidence-reference").fill(`PERF-PAYMENT-RECEIPT-${index + 1}`);
    await page.getByRole("button", { name: "Queue correction", exact: true }).click();
    await page.getByLabel(/Reason for changes/).fill(`Synthetic performance receipt correction ${index + 1}`);
    const evidenceConfirmation = page.getByText("I confirm the authorized administrator inspected every receipt or refund reference in this save.", { exact: true });
    await expect(evidenceConfirmation).toBeVisible();
    await evidenceConfirmation.locator("xpath=..").locator('input[type="checkbox"]').check();
    await results.measure("synthetic-payment-correction-save", async () => {
      await page.getByRole("button", { name: "Save Changes", exact: true }).click();
      const notice = page.getByRole("region", { name: "Notifications alt+T" });
      await expect(notice).toContainText("Sale updated successfully");
      await expect(page).toHaveURL(/\/sales(?:\?|$)/);
    }, 1);
  }

  const deletionBills = [501, 502, 503, 505, 506].map(fixtureBill);
  for (const bill of deletionBills) {
    await page.goto(`/sales?searchMode=bill&q=${encodeURIComponent(bill)}`, { waitUntil: "domcontentloaded" });
    const row = page.getByRole("row").filter({ hasText: bill });
    await expect(row).toBeVisible();
    await row.locator('input[type="checkbox"]').check();
    await page.getByRole("region", { name: "Selected record actions" }).getByRole("button", { name: "Delete", exact: true }).click();
    const dialog = page.getByRole("alertdialog");
    await expect(dialog.getByRole("heading", { name: "Permanently delete sale?" })).toBeVisible();
    await results.measure("synthetic-sale-deletion", async () => {
      await dialog.getByRole("button", { name: "Delete permanently", exact: true }).click();
      await expect(dialog).toBeHidden();
      await expect(page.getByRole("row").filter({ hasText: bill })).toHaveCount(0);
    }, 1);
  }

  const metrics = {
    mode: "Next.js production build and next start; authenticated desktop Chromium; disposable PostgreSQL 16; synthetic scale of 1,000 customers, 1,000 products, and 1,000 sales",
    writeActions: "Synthetic sale registration, metadata edit, and deletion are submitted only to the loopback disposable PostgreSQL database. Draft autosave requests are rejected by the test route.",
    measurements: results.measurements,
  };
  await mkdir(output, { recursive: true });
  await writeFile(path.join(output, "performance-browser.json"), JSON.stringify(metrics, null, 2));
  console.log(`PRODUCTION_PERFORMANCE_RESULTS ${JSON.stringify(metrics.measurements.map(item => ({ name: item.name, wallMs: { median: item.wallMs.median, p95: item.wallMs.p95 }, dbWindow: item.samples.length })) )}`);
});
