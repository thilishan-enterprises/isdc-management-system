import { expect, test, type Page } from "@playwright/test";
import { Client } from "pg";

const viewports = [
  { name: "desktop", width: 1440, height: 900 },
  { name: "laptop", width: 1280, height: 800 },
  { name: "tablet", width: 768, height: 1024 },
  { name: "mobile", width: 390, height: 844 },
] as const;

type DashboardFixture = {
  customerCount: number;
  activeSaleCount: number;
  salesAmount: string;
  collectionsAmount: string;
  outstandingAmount: string;
  productQuantity: number;
  lossAmount: string;
  monthlyCollections: string;
  months: Array<{ label: string; sales: string; collections: string; writeOffs: string }>;
};

async function readSyntheticDashboardFixture(): Promise<DashboardFixture> {
  const connectionString = process.env.TEST_DATABASE_URL;
  if (!connectionString) throw new Error("The isolated E2E test database URL was not provided by the harness.");
  const client = new Client({ connectionString });
  await client.connect();
  try {
    const { rows: [metrics] } = await client.query(`
      WITH paid AS (
        SELECT "saleId", sum(amount) AS total FROM "Payment" WHERE status='POSTED' GROUP BY "saleId"
      ), allocated AS (
        SELECT a."installmentId", sum(a.amount) AS total, bool_and(p."saleId"=i."saleId") AS valid
        FROM "PaymentAllocation" a JOIN "Payment" p ON p.id=a."paymentId" AND p.status='POSTED'
        JOIN "Installment" i ON i.id=a."installmentId" GROUP BY a."installmentId"
      ), schedule AS (
        SELECT i."saleId", sum(i."scheduledAmount"-coalesce(a.total,0)) AS outstanding,
          bool_and(i."scheduledAmount">=coalesce(a.total,0) AND coalesce(a.valid,true)) AS valid
        FROM "Installment" i LEFT JOIN allocated a ON a."installmentId"=i.id
        WHERE i."scheduleCurrent" GROUP BY i."saleId"
      ), eligible AS (
        SELECT s.id, schedule.outstanding, s."collectionSuspendedAt" IS NOT NULL AS suspended,
          EXISTS (SELECT 1 FROM "SaleCancellation" c WHERE c."saleId"=s.id
            AND c.status IN ('REQUESTED','APPROVED','SETTLEMENT_PENDING')) AS "cancellationActive"
        FROM "Sale" s JOIN schedule ON schedule."saleId"=s.id LEFT JOIN paid ON paid."saleId"=s.id
        WHERE s.status='ACTIVE' AND schedule.valid AND schedule.outstanding>0
          AND schedule.outstanding=s."totalAmount"-s."advancePayment"-coalesce(paid.total,0)
      ), month_range AS (
        SELECT date_trunc('month',now() AT TIME ZONE 'Asia/Colombo')::date AS current_month
      ), months AS (
        SELECT generate_series(current_month - interval '11 months',current_month,interval '1 month')::date AS month
        FROM month_range
      )
      SELECT
        (SELECT count(*)::int FROM "Customer") AS "customerCount",
        (SELECT count(*)::int FROM "Sale" WHERE status='ACTIVE') AS "activeSaleCount",
        (SELECT coalesce(sum("totalAmount"),0)::text FROM "Sale" WHERE status IN ('ACTIVE','PAID','WRITTEN_OFF')) AS "salesAmount",
        (SELECT coalesce(sum(amount),0)::text FROM "Payment" WHERE status='POSTED') AS "collectionsAmount",
        (SELECT (coalesce(sum(outstanding) FILTER (WHERE NOT suspended AND NOT "cancellationActive"),0)
          + coalesce(sum(outstanding) FILTER (WHERE suspended),0))::text FROM eligible) AS "outstandingAmount",
        (SELECT coalesce(sum(i.quantity),0)::int FROM "SaleItem" i JOIN "Sale" s ON s.id=i."saleId"
          WHERE i.effective AND s.status IN ('ACTIVE','PAID','WRITTEN_OFF')) AS "productQuantity",
        (SELECT coalesce(sum("writtenOffAmount"),0)::text FROM "CollectionRestrictionEvent"
          WHERE action='WRITE_OFF' AND "writtenOffAmount" IS NOT NULL) AS "lossAmount",
        (SELECT coalesce(sum(p.amount),0)::text FROM "Payment" p CROSS JOIN month_range m WHERE p.status='POSTED'
          AND date_trunc('month',(p."paymentDate" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Colombo')=m.current_month) AS "monthlyCollections"
    `);
    const { rows: months } = await client.query(`
      WITH month_range AS (SELECT date_trunc('month',now() AT TIME ZONE 'Asia/Colombo')::date AS current_month),
      months AS (SELECT generate_series(current_month - interval '11 months',current_month,interval '1 month')::date AS month FROM month_range)
      SELECT to_char(m.month,'YYYY-MM') AS key,
        coalesce((SELECT sum(s."totalAmount") FROM "Sale" s WHERE s.status IN ('ACTIVE','PAID','WRITTEN_OFF')
          AND date_trunc('month',(s."saleDate" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Colombo')=m.month),0)::text AS sales,
        coalesce((SELECT sum(p.amount) FROM "Payment" p WHERE p.status='POSTED'
          AND date_trunc('month',(p."paymentDate" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Colombo')=m.month),0)::text AS collections,
        coalesce((SELECT sum(w."writtenOffAmount") FROM "CollectionRestrictionEvent" w WHERE w.action='WRITE_OFF'
          AND w."writtenOffAmount" IS NOT NULL
          AND date_trunc('month',(w."createdAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Colombo')=m.month),0)::text AS "writeOffs"
      FROM months m ORDER BY m.month
    `);
    const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    return {
      ...metrics,
      months: months.map(row => {
        const [year, month] = row.key.split("-").map(Number);
        const isCurrent = row.key === new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Colombo", year: "numeric", month: "2-digit" }).format(new Date());
        return { label: `${monthNames[month - 1]} ${String(year).slice(-2)}${isCurrent ? "*" : ""}`,
          sales: row.sales, collections: row.collections, writeOffs: row.writeOffs };
      }),
    };
  } finally {
    await client.end();
  }
}

function dashboardMoney(value: string) {
  return `LKR ${new Intl.NumberFormat("en-LK", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(value))}`;
}

function chartMoney(value: string) {
  return `LKR ${new Intl.NumberFormat("en-LK", { maximumFractionDigits: 0 }).format(Math.round(Number(value)))}`;
}

async function signIn(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Username", { exact: true }).fill(process.env.RETURNS_E2E_ADMIN!);
  await page.getByLabel("Password", { exact: true }).fill(process.env.RETURNS_E2E_PASSWORD!);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/dashboard/);
}

test("dashboard renders without browser errors across responsive layouts and themes", async ({ page }, testInfo) => {
  const expected = await readSyntheticDashboardFixture();
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  const hydrationWarnings: string[] = [];
  const layoutShifts: number[] = [];
  let phase = "before sign-in";

  page.on("console", message => {
    if (message.type() !== "error") return;
    const value = message.text();
    consoleErrors.push(value);
    if (/hydration|did not match|server html|text content does not match/i.test(value)) hydrationWarnings.push(value);
  });
  page.on("pageerror", error => pageErrors.push(`${phase} | ${page.url()}\n${error.message}\n${error.stack ?? ""}`));
  await page.addInitScript(() => {
    const observer = new PerformanceObserver(entries => {
      for (const entry of entries.getEntries() as (PerformanceEntry & { value?: number; hadRecentInput?: boolean })[]) {
        if (!entry.hadRecentInput) (window as Window & { __dashboardLayoutShifts?: number[] }).__dashboardLayoutShifts?.push(entry.value ?? 0);
      }
    });
    (window as Window & { __dashboardLayoutShifts?: number[] }).__dashboardLayoutShifts = [];
    observer.observe({ type: "layout-shift", buffered: true });
  });

  await signIn(page);
  phase = "authenticated dashboard loaded";

  for (const theme of ["light", "dark"] as const) {
    phase = `${theme} theme`;
    if (theme === "dark") await page.getByRole("button", { name: /Switch to dark mode/i }).click();
    await expect(page.getByRole("region", { name: "Welcome" })).toBeVisible();
    await expect(page.locator("html")).toHaveClass(theme === "dark" ? /dark/ : /(?:^|\s)light(?:\s|$)/);

    for (const viewport of viewports) {
      phase = `${viewport.name} ${theme}`;
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await expect(page.getByRole("region", { name: "Business performance metrics" })).toBeVisible();
      const cards = page.getByRole("region", { name: "Business performance metrics" }).locator(":scope > a");
      await expect(cards).toHaveCount(9);
      const kpis: Array<[string, string]> = [
        ["Total customers", new Intl.NumberFormat("en-LK").format(expected.customerCount)],
        ["Active sales", new Intl.NumberFormat("en-LK").format(expected.activeSaleCount)],
        ["Total sales amount", dashboardMoney(expected.salesAmount)],
        ["Total collections", dashboardMoney(expected.collectionsAmount)],
        ["Outstanding balance", dashboardMoney(expected.outstandingAmount)],
        ["Products sold", new Intl.NumberFormat("en-LK").format(expected.productQuantity)],
        ["Total loss amount", dashboardMoney(expected.lossAmount)],
        ["Loss product count", "Not tracked"],
        ["Monthly collections", dashboardMoney(expected.monthlyCollections)],
      ];
      for (const [label, value] of kpis) await expect(cards.filter({ hasText: label })).toContainText(value);
      await expect(page.getByText("Welcome back,", { exact: false })).toBeVisible();
      await expect(page.getByText("Monthly sales and collections", { exact: true })).toBeVisible();
      await expect(page.getByText("Recorded write-offs", { exact: true })).toBeVisible();
      await expect(page.getByText("Recent collections", { exact: true })).toBeVisible();

      const cardLayout = await cards.evaluateAll(elements => {
        const rects = elements.map(element => element.getBoundingClientRect());
        return rects.map(rect => ({ top: Math.round(rect.top), height: Math.round(rect.height) }));
      });
      const rows = new Map<number, number[]>();
      for (const rect of cardLayout) rows.set(rect.top, [...(rows.get(rect.top) ?? []), rect.height]);
      for (const heights of rows.values()) expect(new Set(heights).size, `${viewport.name} ${theme}: card heights within each row`).toBe(1);

      const cardColors = await cards.evaluateAll(elements => elements.map(element => {
        const accent = element.querySelector(".absolute.inset-x-0");
        const icon = element.querySelector(".size-9");
        return {
          accent: accent ? getComputedStyle(accent).backgroundColor : "missing",
          icon: icon ? getComputedStyle(icon).color : "missing",
        };
      }));
      expect(cardColors.every(color => color.accent !== "missing" && color.icon !== "missing")).toBe(true);
      expect(new Set(cardColors.map(color => color.accent)).size).toBe(9);
      expect(new Set(cardColors.map(color => color.icon)).size).toBe(9);

      const overflow = await page.evaluate(() => ({ viewport: document.documentElement.clientWidth, document: document.documentElement.scrollWidth }));
      expect(overflow.document, `${viewport.name} ${theme}: document horizontal overflow`).toBeLessThanOrEqual(overflow.viewport);
      const chartImages = page.getByRole("img", { name: /monthly sales and posted collections|monthly explicitly recorded sale write-off amounts/i });
      const chartCount = await chartImages.count();
      if (chartCount) {
        for (let index = 0; index < chartCount; index += 1) {
          await expect(chartImages.nth(index).locator("svg")).toBeVisible();
        }
      } else {
        await expect(page.getByText(/No sales or collections in this period|No recorded write-offs in this period/)).toHaveCount(2);
      }
      const monthlyBars = page.locator('div[role="img"][aria-label^="Grouped monthly sales"] svg g[aria-label]');
      const monthlyBarLabels = await monthlyBars.evaluateAll(elements => elements.map(element => element.getAttribute("aria-label")));
      expect(monthlyBarLabels).toHaveLength(24);
      for (const month of expected.months) {
        expect(monthlyBarLabels).toContain(`${month.label} sales: ${chartMoney(month.sales)}`);
        expect(monthlyBarLabels).toContain(`${month.label} collections: ${chartMoney(month.collections)}`);
      }
      const writeOffTotal = expected.months.reduce((sum, month) => sum + Number(month.writeOffs), 0);
      if (writeOffTotal > 0) {
        const writeOffBars = page.locator('div[role="img"][aria-label^="Monthly explicitly recorded"] svg g[aria-label]');
        const writeOffLabels = await writeOffBars.evaluateAll(elements => elements.map(element => element.getAttribute("aria-label")));
        expect(writeOffLabels).toHaveLength(12);
        for (const month of expected.months) expect(writeOffLabels).toContain(`${month.label} recorded write-offs: ${chartMoney(month.writeOffs)}`);
      } else {
        await expect(page.getByText("No recorded write-offs in this period.", { exact: true })).toBeVisible();
      }
      if (Number(expected.collectionsAmount) > 0) await expect(page.getByText("No posted collections yet.", { exact: true })).toHaveCount(0);
      else await expect(page.getByText("No posted collections yet.", { exact: true })).toBeVisible();

      const layoutShiftValues = await page.evaluate(() => (window as Window & { __dashboardLayoutShifts?: number[] }).__dashboardLayoutShifts ?? []);
      layoutShifts.push(...layoutShiftValues);
      await page.screenshot({ path: testInfo.outputPath(`dashboard-${viewport.name}-${theme}.png`), fullPage: true, animations: "disabled" });
    }
  }

  expect(hydrationWarnings, "hydration-related browser console errors").toEqual([]);
  expect(pageErrors, "uncaught browser exceptions").toEqual([]);
  expect(consoleErrors, "browser console errors").toEqual([]);
  expect(layoutShifts.reduce((sum, value) => sum + value, 0), "cumulative layout shift during settled viewport/theme checks").toBeLessThan(0.1);
});
