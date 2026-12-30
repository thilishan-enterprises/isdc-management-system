import { expect, test, type Page } from "@playwright/test";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

const output = process.env.SALE_AUDIT_OUTPUT;
if (!output) throw new Error("SALE_AUDIT_OUTPUT must point to the isolated audit evidence directory.");

function createPerformanceRecorder(page: Page) {
  const requests: Array<{ method: string; path: string; startedAt: number; finishedAt?: number; status?: number; failed?: boolean }> = [];
  const byRequest = new Map<object, (typeof requests)[number]>();
  page.on("request", request => {
    const entry = { method: request.method(), path: new URL(request.url()).pathname, startedAt: performance.now() };
    requests.push(entry);
    byRequest.set(request, entry);
  });
  page.on("response", response => {
    const entry = byRequest.get(response.request());
    if (entry) entry.status = response.status();
  });
  page.on("requestfinished", request => {
    const entry = byRequest.get(request);
    if (entry) entry.finishedAt = performance.now();
  });
  page.on("requestfailed", request => {
    const entry = byRequest.get(request);
    if (entry) { entry.finishedAt = performance.now(); entry.failed = true; }
  });
  const steps: Array<{ name: string; elapsedMs: number; networkRequests: number; actionRequests: number }> = [];
  return {
    async measure<T>(name: string, action: () => Promise<T>) {
      const requestIndex = requests.length;
      const startedAt = performance.now();
      const result = await action();
      const stepRequests = requests.slice(requestIndex);
      steps.push({
        name,
        elapsedMs: Number((performance.now() - startedAt).toFixed(1)),
        networkRequests: stepRequests.length,
        actionRequests: stepRequests.filter(request => request.method === "POST" && request.path === "/sales/new").length,
      });
      return result;
    },
    snapshot() {
      const durations = requests.flatMap(request => request.finishedAt === undefined ? [] : [request.finishedAt - request.startedAt]).sort((a, b) => a - b);
      const actionDurations = requests.filter(request => request.method === "POST" && request.path === "/sales/new" && request.finishedAt !== undefined)
        .map(request => request.finishedAt! - request.startedAt).sort((a, b) => a - b);
      const percentile = (values: number[], fraction: number) => values.length ? Number(values[Math.min(values.length - 1, Math.floor((values.length - 1) * fraction))].toFixed(1)) : null;
      return {
        serverMode: "next dev via the disposable harness; development compilation is included in cold navigation and excluded from warm interaction timings",
        steps,
        network: {
          requestCount: requests.length,
          failedRequests: requests.filter(request => request.failed).length,
          methodsAndPaths: requests.map(({ method, path, status, failed }) => ({ method, path, status, failed: Boolean(failed) })),
          durationMs: { p50: percentile(durations, 0.5), p95: percentile(durations, 0.95), max: durations.length ? Number(durations.at(-1)!.toFixed(1)) : null },
          serverActionPostCount: actionDurations.length,
          serverActionDurationMs: { p50: percentile(actionDurations, 0.5), p95: percentile(actionDurations, 0.95), max: actionDurations.length ? Number(actionDurations.at(-1)!.toFixed(1)) : null },
        },
      };
    },
  };
}

async function shot(page: Page, folder: string, name: string, fullPage = false) {
  const width = page.viewportSize()?.width;
  const viewportFolder = width === 390 ? "mobile" : width === 768 ? "tablet" : "desktop";
  const dir = path.join(output!, viewportFolder, folder);
  await mkdir(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, `${name}.png`), fullPage, animations: "disabled", caret: "initial" });
}

async function writeLayoutNotes(page: Page, viewportFolder: string) {
  const measured = await page.evaluate(() => {
    const form = document.querySelector("form.space-y-4");
    const sections = Array.from(document.querySelectorAll<HTMLElement>("div.space-y-4.px-4.py-3"));
    const field = document.querySelector<HTMLElement>("#saleDate")?.parentElement;
    const controls = ["#saleDate", "#salesEmployeeId", "#area"].map(selector => {
      const element = document.querySelector<HTMLElement>(selector);
      if (!element) return { selector, absent: true };
      const rect = element.getBoundingClientRect();
      return { selector, className: element.className, x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.round(rect.height) };
    });
    return {
      formClass: form?.getAttribute("class") ?? null,
      formGap: form ? getComputedStyle(form).rowGap : null,
      sectionContentClasses: sections.map(element => element.className),
      sectionContentPadding: sections.map(element => getComputedStyle(element).padding),
      saleControlGridClass: document.querySelector("#saleDate")?.closest(".grid")?.getAttribute("class") ?? null,
      fieldWrapperClass: field?.className ?? null,
      fieldGap: field ? getComputedStyle(field).rowGap : null,
      controls,
    };
  });
  await mkdir(output!, { recursive: true });
  await writeFile(path.join(output!, `layout-notes-${viewportFolder}.json`), JSON.stringify(measured, null, 2));
}

function watchHydration(page: Page) {
  const warnings: string[] = [];
  const pageErrors: string[] = [];
  page.on("console", message => {
    if (/hydration|did not match|server html|text content does not match/i.test(message.text())) {
      warnings.push(`${message.type()}: ${message.text()}`);
    }
  });
  page.on("pageerror", error => pageErrors.push(error.message));
  return { warnings, pageErrors };
}

async function expectNoPageOverflow(page: Page) {
  const widths = await page.evaluate(() => ({
    viewport: document.documentElement.clientWidth,
    document: document.documentElement.scrollWidth,
    appViewport: document.querySelector<HTMLElement>("[data-app-scroll-container]")?.clientWidth ?? 0,
    appContent: document.querySelector<HTMLElement>("[data-app-scroll-container]")?.scrollWidth ?? 0,
  }));
  expect(widths.document, `document overflow: ${JSON.stringify(widths)}`).toBeLessThanOrEqual(widths.viewport);
  expect(widths.appContent, `application content overflow: ${JSON.stringify(widths)}`).toBeLessThanOrEqual(widths.appViewport + 1);
}

async function verifyRenderedSpacing(page: Page, viewportFolder: string) {
  const geometry = await page.evaluate(() => {
    const sectionNames = ["Customer & Bill Information", "Products", "Payment Plan", "Sale & Collection Details"];
    const cards = sectionNames.map(name => {
      const card = Array.from(document.querySelectorAll<HTMLElement>(".shadow-sm"))
        .find(element => Array.from(element.querySelectorAll("h2")).some(heading => heading.textContent?.trim() === name));
      if (!card) return { name, missing: true };
      const rect = card.getBoundingClientRect();
      return { name, top: rect.top, bottom: rect.bottom };
    });
    const selectorGrid = document.querySelector<HTMLElement>("#area")?.closest(".grid");
    const controlMetrics = ["saleDate", "salesEmployeeId", "area"].map(id => {
      const control = document.getElementById(id);
      const label = document.querySelector<HTMLElement>(`label[for="${id}"]`);
      if (!control || !label) return { id, missing: true };
      const controlRect = control.getBoundingClientRect();
      const labelRect = label.getBoundingClientRect();
      return {
        id,
        height: controlRect.height,
        labelGap: controlRect.top - labelRect.bottom,
        x: controlRect.x,
        y: controlRect.y,
        width: controlRect.width,
      };
    });
    const saleGroup = document.querySelector<HTMLElement>('fieldset[aria-label="Sale and collection details"]');
    const additionalGroup = document.querySelector<HTMLElement>('fieldset[aria-label="Verified customer details"]');
    const saleRect = saleGroup?.getBoundingClientRect();
    const additionalRect = additionalGroup?.getBoundingClientRect();
    const duty = document.querySelector<HTMLElement>('label[for="driver-duty"]');
    const dutyHeading = document.querySelector<HTMLElement>('[data-testid="driver-duty-heading"]');
    const vehicleLabel = document.querySelector<HTMLElement>('label[for="driver-vehicle"]');
    const vehicle = document.getElementById("driver-vehicle");
    const dutyRect = duty?.getBoundingClientRect();
    const dutyHeadingRect = dutyHeading?.getBoundingClientRect();
    const vehicleLabelRect = vehicleLabel?.getBoundingClientRect();
    const vehicleRect = vehicle?.getBoundingClientRect();
    const app = document.querySelector<HTMLElement>("[data-app-scroll-container]");
    const sectionGaps = cards.slice(1).map((card, index) => ({
      from: cards[index].name,
      to: card.name,
      pixels: typeof cards[index].bottom === "number" && typeof card.top === "number" ? card.top - cards[index].bottom : null,
    }));
    return {
      sectionGaps,
      saleFieldsGrid: selectorGrid ? {
        className: selectorGrid.className,
        columnGap: getComputedStyle(selectorGrid).columnGap,
        rowGap: getComputedStyle(selectorGrid).rowGap,
      } : null,
      controlMetrics,
      saleToAdditionalGap: saleRect && additionalRect ? additionalRect.top - saleRect.bottom : null,
      driverToVehicle: dutyRect && vehicleRect ? {
        horizontalGap: vehicleRect.left - dutyRect.right,
        verticalGap: vehicleRect.top - dutyRect.bottom,
        dutyHeadingTop: dutyHeadingRect?.top ?? null,
        vehicleLabelTop: vehicleLabelRect?.top ?? null,
        dutyControlTop: dutyRect.top,
        vehicleControlTop: vehicleRect.top,
        dutyControlHeight: dutyRect.height,
        vehicleControlHeight: vehicleRect.height,
      } : null,
      formClasses: document.querySelector("form")?.className ?? null,
      cardContentClasses: Array.from(document.querySelectorAll<HTMLElement>("div.space-y-4.px-4.py-3"))
        .map(element => element.className),
      appScroll: app ? { clientWidth: app.clientWidth, scrollWidth: app.scrollWidth, clientHeight: app.clientHeight } : null,
    };
  });

  for (const gap of geometry.sectionGaps) {
    expect(gap.pixels, `${gap.from} to ${gap.to} rendered section spacing`).toBeCloseTo(16, 0);
  }
  expect(geometry.saleToAdditionalGap, "Sale details to Additional Details spacing").toBeCloseTo(16, 0);
  expect(geometry.saleFieldsGrid?.columnGap).toBe("12px");
  expect(geometry.saleFieldsGrid?.rowGap).toBe("12px");
  for (const control of geometry.controlMetrics) {
    expect(control.height, `${control.id} control height`).toBe(36);
    expect(control.labelGap, `${control.id} label-to-control spacing`).toBeCloseTo(6, 0);
  }
  expect(geometry.driverToVehicle).not.toBeNull();
  if (geometry.driverToVehicle) {
    if (viewportFolder === "mobile") {
      expect(geometry.driverToVehicle.vehicleLabelTop).toBeGreaterThan(geometry.driverToVehicle.dutyHeadingTop ?? 0);
    } else {
      expect(Math.abs((geometry.driverToVehicle.vehicleLabelTop ?? 0) - (geometry.driverToVehicle.dutyHeadingTop ?? 0))).toBeLessThan(3);
      expect(Math.abs(geometry.driverToVehicle.vehicleControlTop - geometry.driverToVehicle.dutyControlTop)).toBeLessThan(3);
      expect(geometry.driverToVehicle.horizontalGap).toBeCloseTo(12, 0);
    }
    expect(geometry.driverToVehicle.dutyControlHeight).toBe(36);
    expect(geometry.driverToVehicle.vehicleControlHeight).toBe(36);
  }

  await mkdir(output!, { recursive: true });
  await writeFile(path.join(output!, `layout-geometry-${viewportFolder}.json`), JSON.stringify(geometry, null, 2));
}

async function login(page: Page, role: "ADMIN" | "STAFF") {
  await page.goto("/login");
  await page.getByText(role === "ADMIN" ? "Administrator" : "Staff", { exact: true }).click();
  await page.getByLabel("Username", { exact: true }).fill(process.env[`RETURNS_E2E_${role}`]!);
  await page.getByLabel("Password", { exact: true }).fill(process.env.RETURNS_E2E_PASSWORD!);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/dashboard/);
  const dashboard = page.getByRole("heading", { name: "Dashboard", exact: true });
  const resumeDialog = page.getByRole("alertdialog", { name: "Resume unfinished work" });
  const recoveryPromptRequested = await page.evaluate(() => new URL(location.href).searchParams.get("recoverDrafts") === "1");
  if (recoveryPromptRequested) {
    await expect(resumeDialog).toBeVisible();
    await resumeDialog.getByRole("button", { name: "Continue to Dashboard", exact: true }).click();
    await expect(page).toHaveURL(url => url.pathname === "/dashboard" && url.searchParams.get("recoverDrafts") !== "1");
    await expect(resumeDialog).toHaveCount(0);
  }
  await expect(dashboard).toBeVisible();
}

async function openSearch(page: Page, selector: string, searchName: string, query: string, name: string) {
  const trigger = page.locator(selector);
  await expect(trigger).toBeEnabled();
  await trigger.click();
  const input = page.getByRole("combobox", { name: searchName });
  await expect(input).toBeVisible();
  await expect(page.getByRole("option").first()).toBeVisible();
  await shot(page, "products", `${name}-browse`);
  await input.fill(query);
  await expect(page.getByRole("option").first()).toBeVisible();
  await shot(page, "products", `${name}-search`);
  await page.keyboard.press("Escape");
}

async function openRecentSale(page: Page, bill: string, customerName: RegExp) {
  const accessibleName = new RegExp(`View sale ${bill} for`);
  const compactRecord = page.getByRole("button", { name: accessibleName });
  if (await compactRecord.isVisible()) {
    await expect(compactRecord).toContainText(customerName);
    await compactRecord.click();
    return;
  }
  const tableRecord = page.getByRole("row", { name: accessibleName });
  await expect(tableRecord).toContainText(customerName);
  await tableRecord.click();
}

test("diagnose New Sale hydration without screenshot capture", async ({ page }, info) => {
  test.setTimeout(60_000);
  const diagnostics = watchHydration(page);
  await page.route("**/api/drafts", route => route.fulfill({
    status: 503,
    contentType: "application/json",
    body: JSON.stringify({ ok: false, reason: "network" }),
  }));
  await login(page, info.project.name === "desktop" ? "ADMIN" : "STAFF");
  await page.goto("/sales/new");
  await expect(page.locator("#billNumber").last()).toBeVisible();
  await expect(page.locator("#area")).toBeDisabled();
  await expect(page.getByRole("region", { name: "Product entry" }).getByText("Total", { exact: true })).toHaveCount(0);
  await page.waitForTimeout(750);
  await mkdir(output!, { recursive: true });
  await writeFile(path.join(output!, `hydration-no-screenshot-${info.project.name}.json`), JSON.stringify(diagnostics, null, 2));
  console.log(`[hydration without screenshot: ${info.project.name}] ${JSON.stringify(diagnostics)}`);
});

test("capture isolated New Sale UI without posting or saving", async ({ page }, info) => {
  test.setTimeout(120_000);
  const viewportFolder = info.project.name;
  const role = info.project.name === "desktop" ? "ADMIN" : "STAFF";
  const diagnostics = watchHydration(page);
  const performanceRecorder = createPerformanceRecorder(page);

  // New Sale autosaves edits. Return a definite rejected response so audit input can never create a draft.
  await page.route("**/api/drafts", route => route.fulfill({
    status: 503,
    contentType: "application/json",
    body: JSON.stringify({ ok: false, reason: "network" }),
  }));

  await login(page, role);
  await performanceRecorder.measure("cold-new-sale-navigation", async () => {
    await page.goto("/sales/new");
    await expect(page.locator("#billNumber").last()).toBeVisible();
  });
  await performanceRecorder.measure("warm-new-sale-navigation", async () => {
    await page.goto("/sales/new");
    await expect(page.locator("#billNumber").last()).toBeVisible();
  });
  await expect(page.locator("#area")).toBeDisabled();
  await page.waitForTimeout(750);
  await mkdir(output!, { recursive: true });
  await shot(page, viewportFolder, "01-initial-page", true);
  await expectNoPageOverflow(page);

  // Use valid, intentionally unmatched customer data to unlock product and sale controls.
  await page.locator("#billNumber").fill("0001");
  await page.locator("#fullName").fill("Synthetic Audit Unmatched Customer");
  await page.locator("#address").fill("99 Unmatched Demo Lane");
  await page.locator("#nic").fill("990100001234");
  await page.locator("#mobile").fill("0719900000");
  await performanceRecorder.measure("check-record-new-customer", async () => {
    await page.getByRole("button", { name: "Check Record", exact: true }).click();
    await expect(page.getByRole("button", { name: "Recheck Record", exact: true })).toBeVisible();
    await expect(page.getByRole("status").filter({ hasText: "Customer record verified" })).toBeVisible();
  });
  await expect(page.locator("#area")).toBeEnabled();
  await performanceRecorder.measure("collection-area-search-and-select", async () => {
    await page.locator("#area").click();
    await page.getByRole("combobox", { name: "Search collection areas" }).fill("Audit South");
    await page.getByRole("option", { name: "Audit South", exact: true }).click();
  });
  await expect(page.getByRole("button", { name: "Recheck Record", exact: true })).toBeVisible();
  await expect(page.locator("#draftCategoryId")).toBeEnabled();
  await expect(page.locator("#salesEmployeeId")).toBeEnabled();
  await shot(page, "customer", "02-unmatched-record-verification");
  await shot(page, "customer", "02b-full-form-after-check-record", true);

  // Capture the actual customer-record review dialog, then return without
  // choosing a record so this remains a non-mutating visual audit.
  await page.locator("#billNumber").fill("0002");
  await page.locator("#fullName").fill("Audit Customer One");
  await page.locator("#address").fill("Synthetic Audit Address");
  await page.locator("#nic").fill("990000001234");
  await page.locator("#mobile").fill("0719990000");
  await performanceRecorder.measure("check-record-matched-customer", async () => {
    await page.getByRole("button", { name: "Check Record", exact: true }).click();
    await expect(page.getByRole("dialog").filter({ has: page.getByRole("heading", { name: "Review customer match" }) })).toBeVisible();
  });
  const review = page.getByRole("dialog");
  await expect(review.getByRole("heading", { name: "Review customer match" })).toBeVisible();
  await shot(page, "customer", "02c-customer-record-review-dialog", true);
  const relatedBill = review.getByRole("button", { name: /View bill AUDIT-1001 for Audit Customer One/ });
  await performanceRecorder.measure("related-bill-details-open", async () => {
    await relatedBill.click();
    await expect(review.getByRole("heading", { name: "Bill AUDIT-1001", exact: true }).first()).toBeVisible();
    await expect(review.getByText("Purchased products", { exact: true })).toBeVisible();
  });
  await review.getByRole("button", { name: "Back to Customer Records", exact: true }).click();
  await review.getByRole("button", { name: "Back to Form", exact: true }).click();
  await expect(review).toHaveCount(0);

  await page.locator("#billNumber").fill("0001");
  await page.locator("#fullName").fill("Synthetic Audit Unmatched Customer");
  await page.locator("#address").fill("99 Unmatched Demo Lane");
  await page.locator("#nic").fill("990100001234");
  await page.locator("#mobile").fill("0719900000");
  await page.getByRole("button", { name: "Check Record", exact: true }).click();
  await expect(page.getByRole("button", { name: "Recheck Record", exact: true })).toBeVisible();

  await performanceRecorder.measure("unfiltered-product-catalogue-browse-and-pagination", async () => {
    await page.locator("#draftProductId").click();
    const list = page.getByRole("listbox");
    const options = page.getByRole("option");
    await expect(options).toHaveCount(30);
    const productFromAnotherCategory = page.getByRole("option", { name: "Audit Product Extra", exact: true });
    await page.getByRole("combobox", { name: "Search products" }).fill("Audit Product Extra");
    await expect(productFromAnotherCategory).toBeVisible();
    await page.keyboard.press("Escape");

    await page.locator("#draftProductId").click();
    await expect(options).toHaveCount(30);
    const laterPageProduct = page.getByRole("option", { name: "Load Audit Product 0031", exact: true });
    await expect(laterPageProduct).toHaveCount(0);
    await list.evaluate((element) => {
      const scrollable = element as HTMLElement;
      scrollable.scrollTop = scrollable.scrollHeight;
    });
    await expect(laterPageProduct).toBeVisible({ timeout: 10_000 });
    await laterPageProduct.click();
    await expect(page.locator("#draftProductId")).toContainText("Load Audit Product 0031");
  });
  await performanceRecorder.measure("category-search", () => openSearch(page, "#draftCategoryId", "Search categories", "Audit", "03-category"));
  await page.locator("#draftCategoryId").click();
  await page.getByRole("option", { name: "Audit Category", exact: true }).click();
  await page.locator("#draftProductId").click();
  await page.getByRole("combobox", { name: "Search products" }).fill("Audit Product Extra");
  await expect(page.getByRole("status").filter({ hasText: "No sellable products match" })).toBeVisible();
  await page.keyboard.press("Escape");
  await performanceRecorder.measure("large-catalog-product-search-1000-records", async () => {
    await page.locator("#draftProductId").click();
    const input = page.getByRole("combobox", { name: "Search products" });
    await input.fill("Load Audit Product 1000");
    const lastCatalogueProduct = page.getByRole("option", { name: "Load Audit Product 1000", exact: true });
    await expect(lastCatalogueProduct).toBeVisible();
    await shot(page, "products", "04a-large-catalog-search");
    await lastCatalogueProduct.click();
    await expect(page.locator("#draftProductId")).toContainText("Load Audit Product 1000");
  });
  // This visual-only fixture is independent of the product used by registration and edit tests.
  const visualProduct = "Visual Check Product";
  const visualBrand = "Visual Check Brand";
  const visualProductOption = page.getByRole("option", { name: visualProduct, exact: true });
  await performanceRecorder.measure("product-search-and-selection", async () => {
    await openSearch(page, "#draftProductId", "Search products", visualProduct, "04-product");
    await page.locator("#draftProductId").click();
    await page.getByRole("combobox", { name: "Search products" }).fill(visualProduct);
    await expect(visualProductOption).toBeVisible({ timeout: 10_000 });
    await expect.poll(() => page.getByRole("option").count()).toBeLessThanOrEqual(30);
    await visualProductOption.click();
    await expect(page.locator("#draftProductId")).toContainText(visualProduct);
  });
  await expect(page.locator("#draftQuantity")).toBeVisible();
  const productEntry = page.getByRole("region", { name: "Product entry" });
  await performanceRecorder.measure("brand-search", () => openSearch(page, "#draftProductBrandId", "Search brands", visualBrand, "05-brand"));
  await page.locator("#draftProductBrandId").click();
  await page.getByRole("option", { name: visualBrand, exact: true }).click();
  await page.locator("#draftProductId").click();
  await page.getByRole("combobox", { name: "Search products" }).fill(visualProduct);
  await expect(page.getByRole("option")).toHaveCount(1);
  await expect(visualProductOption).toBeVisible();
  await visualProductOption.click();
  await page.locator("#draftQuantity").fill("2");
  await expect(productEntry.getByText("Total", { exact: true })).toBeVisible();
  await expect(productEntry.getByText("LKR 2,400.00", { exact: true })).toBeVisible();
  await shot(page, "products", "06-product-line-ready");
  await performanceRecorder.measure("product-entry-add-and-reset", async () => {
    await page.getByRole("button", { name: "Add product", exact: true }).click();
    await expect(productEntry.getByText("Total", { exact: true })).toHaveCount(0);
  });
  await expect(page.getByRole("region", { name: "Selected products" })).toContainText(visualProduct);
  await shot(page, "products", "07-selected-product", true);

  await page.locator("#nic").fill("");
  await page.locator("#mobile").fill("");
  await performanceRecorder.measure("customer-name-search-and-matches", async () => {
    await page.locator("#fullName").fill("Audit Customer One");
    await expect(page.getByRole("list", { name: "Existing customer suggestions" })).toBeVisible();
  });
  await performanceRecorder.measure("large-customer-search-1000-records", async () => {
    await page.locator("#fullName").fill("Load Audit Customer 1000");
    const suggestions = page.getByRole("list", { name: "Existing customer suggestions" });
    await expect(suggestions).toBeVisible();
    await expect(suggestions).toContainText("Load Audit Customer 1000");
  });
  await page.locator("#fullName").fill("Audit Customer One");
  await expect(page.getByRole("list", { name: "Existing customer suggestions" })).toBeVisible();
  await shot(page, "customer", "08-name-match");
  await page.locator("#fullName").fill("");
  await page.locator("#nic").fill("990000001234");
  await expect(page.getByRole("list", { name: "Existing customer suggestions" })).toBeVisible();
  await shot(page, "customer", "09-nic-match");
  await page.locator("#nic").fill("");
  await page.locator("#mobile").fill("0719990000");
  await expect(page.getByRole("list", { name: "Existing customer suggestions" })).toBeVisible();
  await shot(page, "customer", "10-mobile-match");
  await performanceRecorder.measure("real-time-customer-match-bill-details-open", async () => {
    await page.getByRole("button", { name: "View bill AUDIT-1001 for Audit Customer One", exact: true }).click();
    const customerBill = page.getByRole("dialog");
    await expect(customerBill.getByText("Purchased products", { exact: true })).toBeVisible();
  });
  await page.getByRole("dialog").getByRole("button", { name: "Back to customer search", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await page.locator("#fullName").fill("Synthetic Audit Unmatched Customer");
  await page.locator("#address").fill("99 Unmatched Demo Lane");
  await page.locator("#nic").fill("990100001234");
  await page.locator("#mobile").fill("0719900000");
  await page.getByRole("button", { name: "Check Record", exact: true }).click();
  await expect(page.getByRole("button", { name: "Recheck Record", exact: true })).toBeVisible();

  await page.locator("#saleDate").click();
  await expect(page.getByText("Date (YYYY-MM-DD)")).toBeVisible();
  const saleDay = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Colombo", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(new Date());
  await page.getByPlaceholder("YYYY-MM-DD").fill(saleDay);
  await page.getByRole("button", { name: "Set date", exact: true }).click();
  await shot(page, "sale-collection", "11-sale-date-set");
  await shot(page, "sale-collection", "11b-before-salesperson-selection", true);

  const employeeOption = page.getByRole("option", { name: "Audit Salesperson", exact: true });
  await performanceRecorder.measure("salesperson-dropdown-open", async () => {
    await page.locator("#salesEmployeeId").click();
    await expect(employeeOption).toBeVisible();
  });
  await shot(page, "sale-collection", "12-salesperson-options");
  await performanceRecorder.measure("salesperson-selection", () => employeeOption.click());

  const dateBox = await page.locator("#saleDate").boundingBox();
  const salespersonBox = await page.locator("#salesEmployeeId").boundingBox();
  const areaBox = await page.locator("#area").boundingBox();
  expect(dateBox && salespersonBox && areaBox).toBeTruthy();
  if (info.project.name === "desktop") {
    expect(Math.abs(dateBox!.y - salespersonBox!.y)).toBeLessThan(3);
    expect(Math.abs(salespersonBox!.y - areaBox!.y)).toBeLessThan(3);
    expect(dateBox!.x).toBeLessThan(salespersonBox!.x);
    expect(salespersonBox!.x).toBeLessThan(areaBox!.x);
  } else if (info.project.name === "tablet") {
    expect(Math.abs(dateBox!.y - salespersonBox!.y)).toBeLessThan(3);
    expect(areaBox!.y).toBeGreaterThan(salespersonBox!.y);
  } else {
    expect(dateBox!.y).toBeLessThan(salespersonBox!.y);
    expect(salespersonBox!.y).toBeLessThan(areaBox!.y);
  }

  const duty = page.getByLabel("Assign Driver duty for this date", { exact: true });
  await expect(duty).toBeVisible();
  await shot(page, "sale-collection", "13-driver-duty-off");
  await duty.check();
  await expect(duty).toBeChecked();
  await expect(page.getByText(/Driver duty earning:/)).toBeVisible();
  await shot(page, "sale-collection", "14-driver-duty-on");

  const vehicle = page.locator("#driver-vehicle");
  await expect(vehicle).toBeVisible();
  await performanceRecorder.measure("vehicle-search", async () => {
    await vehicle.click();
    await expect(page.getByRole("combobox", { name: "Search vehicles" })).toBeVisible();
    await expect(page.getByRole("option", { name: /Audit Van/ })).toBeVisible();
  });
  await shot(page, "sale-collection", "15-optional-vehicle-options");
  await performanceRecorder.measure("vehicle-selection", async () => {
    await page.getByRole("option", { name: /Audit Van/ }).click();
    await expect(vehicle).toContainText("Audit Van");
  });
  await shot(page, "sale-collection", "15b-vehicle-selected");
  await vehicle.click();
  await page.getByRole("button", { name: "Clear", exact: true }).click();
  await expect(vehicle).toContainText("No vehicle selected");
  await shot(page, "sale-collection", "15c-vehicle-cleared");
  await duty.uncheck();
  await expect(duty).not.toBeChecked();
  await expect(page.getByText(/Driver duty earning:/)).toHaveCount(0);
  await expect(vehicle).toBeEnabled();
  await shot(page, "sale-collection", "15d-duty-off-vehicle-optional");
  await duty.check();
  await expect(page.getByText(/Driver duty earning:/)).toBeVisible();
  await page.keyboard.press("Escape");

  await page.locator("#area").click();
  await expect(page.getByRole("combobox", { name: "Search collection areas" })).toBeVisible();
  await page.getByRole("combobox", { name: "Search collection areas" }).fill("Audit");
  await expect(page.getByRole("option", { name: "Audit South", exact: true })).toBeVisible();
  await shot(page, "sale-collection", "16-area-search");
  await page.keyboard.press("Escape");
  const additionalDetails = page.locator("details").filter({ has: page.getByText("Additional details", { exact: false }) }).first();
  await additionalDetails.locator("summary").click();
  await expect(page.locator("#guarantorDetails")).toBeVisible();
  await expect(page.locator("#notes")).toBeVisible();
  await shot(page, "sale-collection", "17-additional-details", true);
  await shot(page, "sale-collection", "17b-after-salesperson-selection", true);

  await performanceRecorder.measure("installment-calculation-and-preview", async () => {
    await page.locator("#advancePayment").fill("1000");
    await page.locator("#monthlyInstallmentAmount").fill("3000");
  });
  const firstInstallmentDate = new Date(`${saleDay}T00:00:00Z`);
  firstInstallmentDate.setUTCDate(firstInstallmentDate.getUTCDate() + 30);
  const firstInstallmentDay = firstInstallmentDate.toISOString().slice(0, 10);
  await page.locator("#firstInstallmentDate").click();
  await page.getByPlaceholder("YYYY-MM-DD").fill(firstInstallmentDay);
  await page.getByRole("button", { name: "Set date", exact: true }).click();
  await shot(page, "payment", "18-installment-preview", true);
  await page.locator("#advancePayment").fill("0");
  await page.locator("#monthlyInstallmentAmount").fill("0");

  await page.getByRole("heading", { name: "Recent sales", exact: true }).scrollIntoViewIfNeeded();
  await shot(page, "recent-sales", "19-recent-sales", true);
  const largeSaleCard = page.getByRole("button", { name: /View sale AUDIT-1002 for/ });
  if (await largeSaleCard.isVisible()) {
    await expect(largeSaleCard).toContainText("LKR 987,654,321.09");
  } else {
    const largeSaleRow = page.getByRole("row", { name: /View sale AUDIT-1002 for/ });
    await expect(largeSaleRow).toContainText("LKR 987,654,321.09");
  }
  await expectNoPageOverflow(page);
  await openRecentSale(page, "AUDIT-1002", /Synthetic Customer With An Intentionally Long Name/);
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.getByRole("button", { name: "Close sale details" }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
  await performanceRecorder.measure("recent-sale-details-open", async () => {
    await openRecentSale(page, "AUDIT-1001", /Audit Customer One/);
    await expect(page.getByRole("dialog")).toBeVisible();
  });
  const details = page.getByRole("dialog");
  await expect(details.getByRole("heading", { name: "Bill AUDIT-1001" })).toBeVisible();
  await expect(details.getByText("Purchased products", { exact: true })).toBeVisible();
  await expect(details.locator(".sticky").getByRole("button", { name: "Collection actions" })).toBeVisible();
  const associationDisclosure = details.locator("details").filter({ hasText: "Sale vehicle association" });
  await expect(associationDisclosure).toHaveCount(1);
  expect(await associationDisclosure.evaluate(element => (element as HTMLDetailsElement).open)).toBe(false);
  await associationDisclosure.locator("summary").click();
  await expect(details.getByText("No sale vehicle association was recorded for this sale.", { exact: false })).toBeVisible();
  const productCard = details.locator("article").filter({ hasText: "Long Audit Product Name For Responsive Product Detail Layout" });
  if (await productCard.isVisible()) {
    await expect(productCard.getByRole("heading", { name: "Long Audit Product Name For Responsive Product Detail Layout", exact: true })).toBeVisible();
    await expect(details.locator("article").getByRole("heading", { name: "Audit Product", exact: true })).toBeVisible();
    await expect(productCard).toContainText("Audit Brand With A Long Descriptive Name");
    await expect(productCard).toContainText("LKR 1,234,567.89");
  } else {
    const productTable = details.locator("table").first();
    const standardProductRow = productTable.getByRole("row").nth(1);
    await expect(standardProductRow).toBeVisible();
    await expect(standardProductRow).toContainText("Audit Product");
    const productRow = productTable.getByRole("row").filter({ hasText: "Long Audit Product Name For Responsive Product Detail Layout" });
    await expect(productRow).toContainText("Audit Brand With A Long Descriptive Name");
    await expect(productRow).toContainText("LKR 1,234,567.89");
  }
  const detailBody = details.locator("div.overflow-y-auto").last();
  const detailWidths = await detailBody.evaluate(element => ({ client: element.clientWidth, scroll: element.scrollWidth }));
  expect(detailWidths.scroll, `Sale Details horizontal overflow: ${JSON.stringify(detailWidths)}`).toBeLessThanOrEqual(detailWidths.client);
  await expectNoPageOverflow(page);
  await expect(details.getByRole("button", { name: "Collection actions" })).toBeVisible();
  await details.locator("summary").filter({ hasText: "Installment information" }).click();
  await expect(details.getByRole("cell", { name: "Unpaid", exact: true })).toHaveCount(2);
  await shot(page, "recent-sales", "20-sale-details");
  await page.getByRole("button", { name: "Close sale details" }).click();
  await expect(page.getByRole("dialog")).toBeHidden();

  await page.getByRole("button", { name: "Register sale", exact: true }).scrollIntoViewIfNeeded();
  await expect(page.getByRole("button", { name: "Register sale", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Cancel", exact: true })).toBeVisible();
  await verifyRenderedSpacing(page, viewportFolder);
  await shot(page, "layout", "21-section-spacing-and-bottom-actions", true);

  await page.goto("/sales");
  const directoryBill = page.getByRole("row").filter({ hasText: "AUDIT-1001" });
  await expect(directoryBill).toBeVisible();
  await performanceRecorder.measure("sales-directory-bill-details-open", async () => {
    await directoryBill.click();
    const directoryDetails = page.getByRole("dialog");
    await expect(directoryDetails.getByText("Purchased products", { exact: true })).toBeVisible();
  });
  const directoryDetails = page.getByRole("dialog");
  const directoryHeader = directoryDetails.locator("div.border-b").first();
  await expect(directoryHeader.getByRole("link", { name: "Payment History", exact: true })).toBeVisible();
  await expect(directoryHeader.getByRole("link", { name: "Record Collection", exact: true })).toBeVisible();
  await expect(directoryHeader.getByRole("button", { name: "Collection actions", exact: true })).toBeVisible();
  await expect(directoryDetails.getByRole("button", { name: "Close sale details" })).toBeVisible();
  const directoryAssociation = directoryDetails.locator("details").filter({ hasText: "Sale vehicle association" });
  expect(await directoryAssociation.evaluate(element => (element as HTMLDetailsElement).open)).toBe(false);
  await directoryAssociation.locator("summary").click();
  await expect(directoryDetails.getByText("No sale vehicle association was recorded for this sale.", { exact: false })).toBeVisible();
  await expectNoPageOverflow(page);
  await shot(page, "recent-sales", "22-sales-directory-details-header-and-association");
  await page.getByRole("button", { name: "Close sale details" }).click();

  await writeFile(path.join(output!, `hydration-with-screenshots-${info.project.name}.json`), JSON.stringify(diagnostics, null, 2));
  await writeFile(path.join(output!, `performance-${viewportFolder}.json`), JSON.stringify(performanceRecorder.snapshot(), null, 2));
  await writeLayoutNotes(page, viewportFolder);
  console.log(`[hydration with caret: initial screenshots: ${info.project.name}] ${JSON.stringify(diagnostics)}`);
  expect(diagnostics.warnings, "hydration warnings during screenshots with caret: initial").toEqual([]);
  expect(diagnostics.pageErrors, "runtime errors during screenshot audit").toEqual([]);
  await expectNoPageOverflow(page);
});

test("independent tabs cannot own the same restored request key", async ({ context, page }, info) => {
  test.skip(info.project.name !== "desktop", "The cross-tab lock check runs once in desktop Chromium.");
  test.setTimeout(60_000);
  await page.route("**/api/drafts", route => route.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
  await login(page, "ADMIN");
  await page.goto("/sales/new");
  await expect(page.locator("#billNumber").last()).toBeVisible();
  await page.waitForFunction(() => Array.from({ length: sessionStorage.length }, (_, index) => sessionStorage.key(index))
    .some(key => key?.startsWith("sale-registration-tab:")));
  const firstContext = await page.evaluate(() => {
    const tabKey = Array.from({ length: sessionStorage.length }, (_, index) => sessionStorage.key(index))
      .find(key => key?.startsWith("sale-registration-tab:"));
    if (!tabKey) throw new Error("New Sale tab identity was not initialized.");
    const contextId = sessionStorage.getItem(tabKey);
    if (!contextId) throw new Error("New Sale tab identity is empty.");
    const actorId = tabKey.split(":")[1];
    const requestStorageKey = `sale-registration-request:${actorId}:${contextId}`;
    const requestKey = localStorage.getItem(requestStorageKey);
    if (!requestKey) throw new Error("New Sale request identity was not initialized.");
    return { actorId, contextId, requestKey };
  });

  const second = await context.newPage();
  await second.route("**/api/drafts", route => route.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
  await second.goto("/sales/new");
  await expect(second.locator("#billNumber")).toBeVisible();
  await second.waitForFunction(() => Array.from({ length: sessionStorage.length }, (_, index) => sessionStorage.key(index))
    .some(key => key?.startsWith("sale-registration-tab:")));
  const secondRequestStorageKey = await second.evaluate(() => {
    const tabKey = Array.from({ length: sessionStorage.length }, (_, index) => sessionStorage.key(index))
      .find(key => key?.startsWith("sale-registration-tab:"));
    if (!tabKey) throw new Error("Second New Sale tab identity was not initialized.");
    const contextId = sessionStorage.getItem(tabKey);
    if (!contextId) throw new Error("Second New Sale tab identity is empty.");
    return `sale-registration-request:${tabKey.split(":")[1]}:${contextId}`;
  });
  await second.evaluate(({ storageKey, requestKey }) => {
    localStorage.setItem(storageKey, requestKey);
    window.dispatchEvent(new CustomEvent("isdc-sale-registration-key", { detail: storageKey }));
  }, { storageKey: secondRequestStorageKey, requestKey: firstContext.requestKey });
  await expect(second.getByRole("heading", { name: "Sale form already open", exact: true })).toBeVisible();
  await expect(second.getByText("This registration is active in another tab. Continue there or start a separate sale.", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Sale form already open", exact: true })).toHaveCount(0);
  await second.close();
});

test("unsupported Web Locks fail closed without posting a sale", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "The unsupported-capability check runs once in desktop Chromium.");
  test.setTimeout(60_000);
  await page.addInitScript(() => Object.defineProperty(navigator, "locks", { configurable: true, value: undefined }));
  await page.route("**/api/drafts", route => route.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
  await login(page, "ADMIN");
  await page.goto("/sales/new");
  await expect(page.locator("#billNumber").last()).toBeVisible();
  await page.waitForFunction(() => Array.from({ length: sessionStorage.length }, (_, index) => sessionStorage.key(index))
    .some(key => key?.startsWith("sale-registration-tab:")));
  await expect(page.getByText("This browser cannot confirm registration ownership. Sale submission is unavailable.", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Register sale", exact: true })).toBeDisabled();
});

test("a confirmed completed request clears its marker and prepares a fresh sale context", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "The terminal-receipt identity regression runs once in desktop Chromium.");
  test.setTimeout(60_000);
  const completedKey = process.env.SALE_AUDIT_COMPLETED_REQUEST_KEY;
  expect(completedKey).toMatch(/^[0-9a-f-]{36}$/i);
  await page.route("**/api/drafts", route => route.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
  await login(page, "ADMIN");
  await page.goto("/sales/new");
  await expect(page.locator("#billNumber").last()).toBeVisible();
  await page.waitForFunction(() => Array.from({ length: sessionStorage.length }, (_, index) => sessionStorage.key(index))
    .some(storageKey => storageKey?.startsWith("sale-registration-tab:")));
  const original = await page.evaluate(key => {
    const tabStorageKey = Array.from({ length: sessionStorage.length }, (_, index) => sessionStorage.key(index))
      .find(candidate => candidate?.startsWith("sale-registration-tab:"));
    if (!tabStorageKey) throw new Error("Registration tab context is missing.");
    const contextId = sessionStorage.getItem(tabStorageKey);
    if (!contextId) throw new Error("Registration context ID is missing.");
    const actorId = tabStorageKey.split(":")[1];
    const requestStorageKey = `sale-registration-request:${actorId}:${contextId}`;
    sessionStorage.setItem(`${requestStorageKey}:uncertain`, JSON.stringify({
      contextId, key, fingerprint: "synthetic-stale-completed-marker", draftId: null, draftVersion: null,
    }));
    localStorage.setItem(requestStorageKey, key);
    window.dispatchEvent(new CustomEvent("isdc-sale-registration-key", { detail: requestStorageKey }));
    window.dispatchEvent(new CustomEvent("isdc-sale-session-value", { detail: `${requestStorageKey}:uncertain` }));
    return { tabStorageKey, contextId, requestStorageKey };
  }, completedKey!);

  await expect.poll(() => page.evaluate(storageKey => sessionStorage.getItem(storageKey), original.tabStorageKey))
    .not.toBe(original.contextId);
  await expect(page.getByText(/previous submission with this request identity has already completed/i)).toHaveCount(0);
  await expect(page.getByText(/prior submission outcome is unresolved/i)).toHaveCount(0);
  const markerRemains = await page.evaluate(key => sessionStorage.getItem(`${key}:uncertain`), original.requestStorageKey);
  expect(markerRemains).toBeNull();
});

test("rapid bill changes cannot display a stale details response", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "The delayed-response bill switch runs once in desktop Chromium.");
  test.setTimeout(45_000);
  await login(page, "ADMIN");
  await page.goto("/sales/new");

  let firstActionHeld = false;
  let announceFirstAction!: () => void;
  const firstActionReached = new Promise<void>((resolve) => { announceFirstAction = resolve; });
  let releaseFirstResponse!: () => void;
  const releaseResponse = new Promise<void>((resolve) => { releaseFirstResponse = resolve; });
  let announceFirstResponseFinished!: () => void;
  const firstResponseFinished = new Promise<void>((resolve) => { announceFirstResponseFinished = resolve; });
  const actionRoute = "**/sales/new**";
  await page.route(actionRoute, async (route) => {
    const request = route.request();
    if (firstActionHeld || request.method() !== "POST" || !request.headers()["next-action"]) {
      await route.continue();
      return;
    }
    firstActionHeld = true;
    const response = await route.fetch();
    announceFirstAction();
    await releaseResponse;
    try {
      await route.fulfill({ response });
    } finally {
      announceFirstResponseFinished();
    }
  });

  try {
    await openRecentSale(page, "AUDIT-1001", /Audit Customer One/);
    await firstActionReached;
    const firstDialog = page.getByRole("dialog");
    await expect(firstDialog.getByRole("heading", { name: "Bill AUDIT-1001" })).toBeVisible();
    const secondRecentRow = page.locator('tr[aria-label^="View sale AUDIT-1002 for"]');
    await expect(secondRecentRow).toHaveCount(1);
    // Exercise the existing row handler while the dialog prevents physical background clicks.
    await secondRecentRow.evaluate((element) => element.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    const nextDialog = page.getByRole("dialog");
    await expect(nextDialog.getByRole("heading", { name: "Bill AUDIT-1002" })).toBeVisible();
    releaseFirstResponse();
    await firstResponseFinished;
    await expect(nextDialog.getByText("Purchased products", { exact: true })).toBeVisible({ timeout: 20_000 });
    await expect(nextDialog.getByRole("cell", { name: "Audit High Value Product", exact: true })).toBeVisible();
  } finally {
    releaseFirstResponse();
    await page.unroute(actionRoute);
  }
});
