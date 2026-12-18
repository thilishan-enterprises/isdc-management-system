import { expect, test, type Page } from "./app-shell-fixtures";

const adminNavigation = [
  "Dashboard", "Add New Sale", "Collections", "Customer Base", "Products",
  "Employees", "Vehicles", "Users", "Customers", "Reports", "Settings",
];
const staffNavigation = [
  "Dashboard", "Add New Sale", "Collections", "Customer Base", "Employees",
  "Vehicles", "Customers",
];

async function signIn(page: Page, role: "ADMIN" | "STAFF") {
  await page.addInitScript(() => {
    const shifts: number[] = [];
    Object.defineProperty(window, "__shellLayoutShifts", { value: shifts, configurable: false });
    if ("PerformanceObserver" in window && PerformanceObserver.supportedEntryTypes?.includes("layout-shift")) {
      const observer = new PerformanceObserver(entries => {
        for (const entry of entries.getEntries()) {
          const shift = entry as PerformanceEntry & { value?: number; hadRecentInput?: boolean };
          if (!shift.hadRecentInput && typeof shift.value === "number") shifts.push(shift.value);
        }
      });
      observer.observe({ type: "layout-shift", buffered: true });
    }
  });
  await page.goto("/login", { waitUntil: "domcontentloaded" });
  if (role === "STAFF") await page.getByText("Staff", { exact: true }).click();
  await page.getByLabel("Username", { exact: true }).fill(process.env[`RETURNS_E2E_${role}`]!);
  await page.getByLabel("Password", { exact: true }).fill(process.env.RETURNS_E2E_PASSWORD!);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/dashboard/);
}

async function navigationLabels(page: Page) {
  return (await page.locator('[data-sidebar="menu-button"]').allTextContents()).map(label => label.trim());
}

for (const role of ["ADMIN", "STAFF"] as const) {
  test(`${role} shared shell keeps navigation, controls, and responsive layout consistent`, async ({ page }, info) => {
    test.skip(!process.env.RETURNS_E2E_ADMIN || !process.env.RETURNS_E2E_STAFF, "Uses isolated authenticated E2E accounts.");
    test.setTimeout(60_000);
    const consoleErrors: string[] = [];
    const hydrationWarnings: string[] = [];
    const pageErrors: string[] = [];
    page.on("console", message => {
      const text = message.text();
      if (message.type() === "error") consoleErrors.push(text);
      if (/hydration|did not match|server html|text content does not match/i.test(text)) hydrationWarnings.push(text);
    });
    page.on("pageerror", error => pageErrors.push(error.message));

    await signIn(page, role);
    const expectedNavigation = role === "ADMIN" ? adminNavigation : staffNavigation;
    const mobileProject = info.project.name === "mobile";
    const toggle = page.getByRole("button", { name: "Toggle Sidebar" }).first();

    await expect(page.getByRole("heading", { name: "Dashboard", exact: true })).toBeVisible();
    await expect(toggle).toBeVisible();
    await expect(page.getByRole("button", { name: "Open account menu" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Switch to dark mode" })).toBeVisible();

    if (!mobileProject) {
      await page.screenshot({
        path: info.outputPath(`shell-${role.toLowerCase()}-desktop-light-expanded.png`),
        animations: "disabled",
      });
    }

    if (mobileProject) {
      await page.setViewportSize({ width: 390, height: 844 });
      await toggle.click();
      await expect(page.getByRole("dialog", { name: "Sidebar" })).toBeVisible();
    } else {
      for (const viewport of [
        { width: 1440, height: 900 },
        { width: 1280, height: 800 },
        { width: 768, height: 1024 },
      ]) {
        await page.setViewportSize(viewport);
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        const overflow = await page.evaluate(() => ({
          viewport: document.documentElement.clientWidth,
          document: document.documentElement.scrollWidth,
        }));
        expect(overflow.document).toBeLessThanOrEqual(overflow.viewport);
      }
      const desktopSidebar = page.locator('[data-slot="sidebar"][data-state]').first();
      await expect(desktopSidebar).toHaveAttribute("data-state", "expanded");
      const triggerBox = await toggle.boundingBox();
      expect(triggerBox?.width).toBeGreaterThanOrEqual(40);
      expect(triggerBox?.height).toBeGreaterThanOrEqual(40);
    }

    expect(await navigationLabels(page)).toEqual(expectedNavigation);
    await expect(page.locator('[data-sidebar="menu-button"][aria-current="page"]')).toHaveText("Dashboard");

    if (role === "STAFF") {
      await expect(page.getByRole("link", { name: "Reports", exact: true })).toHaveCount(0);
      await expect(page.getByRole("link", { name: "Settings", exact: true })).toHaveCount(0);
      await expect(page.getByRole("link", { name: "Products", exact: true })).toHaveCount(0);
    } else {
      await expect(page.locator('[data-sidebar="menu-button"]').filter({ hasText: "Reports" })).toBeVisible();
    }

    if (!mobileProject) {
      const desktopSidebar = page.locator('[data-slot="sidebar"][data-state]').first();
      await toggle.click();
      await expect(desktopSidebar).toHaveAttribute("data-state", "collapsed");
      await page.screenshot({
        path: info.outputPath(`shell-${role.toLowerCase()}-desktop-light-collapsed.png`),
        animations: "disabled",
      });
      if (role === "ADMIN") {
        const reports = page.locator('[data-sidebar="menu-button"]').filter({ hasText: "Reports" });
        await reports.focus();
        await expect(page.getByRole("tooltip")).toHaveText("Reports");
        await page.screenshot({ path: info.outputPath("shell-collapsed-sidebar.png"), animations: "disabled" });
      }
      await toggle.click();
      await expect(desktopSidebar).toHaveAttribute("data-state", "expanded");
      await page.setViewportSize({ width: 1440, height: 900 });
    } else {
      const mobileOverflow = await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
      expect(mobileOverflow, "mobile shell must not overflow horizontally").toBe(true);
      await expect(page.getByRole("dialog", { name: "Sidebar" }).getByRole("link", { name: "Dashboard", exact: true })).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog", { name: "Sidebar" })).toHaveCount(0);
      await page.screenshot({
        path: info.outputPath(`shell-${role.toLowerCase()}-mobile-light.png`),
        animations: "disabled",
      });
    }

    await page.getByRole("button", { name: "Switch to dark mode" }).click();
    await expect(page.locator("html")).toHaveClass(/dark/);
    if (!mobileProject) {
      await page.screenshot({
        path: info.outputPath(`shell-${role.toLowerCase()}-desktop-dark-expanded.png`),
        animations: "disabled",
      });
      const desktopSidebar = page.locator('[data-slot="sidebar"][data-state]').first();
      await toggle.click();
      await expect(desktopSidebar).toHaveAttribute("data-state", "collapsed");
      await page.screenshot({
        path: info.outputPath(`shell-${role.toLowerCase()}-desktop-dark-collapsed.png`),
        animations: "disabled",
      });
      await toggle.click();
      await expect(desktopSidebar).toHaveAttribute("data-state", "expanded");
    } else {
      await toggle.click();
      await expect(page.getByRole("dialog", { name: "Sidebar" })).toBeVisible();
      await page.screenshot({
        path: info.outputPath(`shell-${role.toLowerCase()}-mobile-dark-sidebar-open.png`),
        animations: "disabled",
      });
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog", { name: "Sidebar" })).toHaveCount(0);
    }
    await page.getByRole("button", { name: "Switch to light mode" }).click();
    await expect(page.locator("html")).toHaveClass(/light/);

    await page.getByRole("button", { name: "Open account menu" }).click();
    await expect(page.getByRole("menuitem", { name: "My Drafts" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu")).toHaveCount(0);

    expect(consoleErrors).toEqual([]);
    expect(hydrationWarnings).toEqual([]);
    expect(pageErrors).toEqual([]);
    const layoutShift = await page.evaluate(() => {
      const shifts = (window as Window & { __shellLayoutShifts?: number[] }).__shellLayoutShifts ?? [];
      return shifts.reduce((total, value) => total + value, 0);
    });
    expect(layoutShift, "settled shell interactions should avoid visible layout shifts").toBeLessThan(0.1);
  });
}
