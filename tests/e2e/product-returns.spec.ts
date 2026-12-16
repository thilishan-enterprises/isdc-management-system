import { expect, test } from "@playwright/test";

for (const role of ["ADMIN", "STAFF"] as const) {
  test(`${role} can sign in and review the completed restoration evidence`, async ({ page, browser }, info) => {
    const user = process.env[`RETURNS_E2E_${role}`];
    const password = process.env.RETURNS_E2E_PASSWORD;
    const saleId = process.env.RETURNS_E2E_SALE_ID;
    if (!user || !password || !saleId) throw new Error("Synthetic fixtures are required.");

    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.name));
    await page.goto("/login");
    if (role === "STAFF") await page.getByText("Staff", { exact: true }).click();
    await page.getByLabel("Username", { exact: true }).fill(user);
    await page.getByLabel("Password", { exact: true }).fill(password);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page).not.toHaveURL(/\/login/);
    console.log(`Chrome ${browser.version()}`);

    await page.goto(`/sales/${encodeURIComponent(saleId)}/cancel`);
    await page.getByRole("navigation", { name: "Cancellation stages" }).getByRole("button", { name: /Product Returns/ }).click();
    // Partial prerendering can briefly retain the hidden streamed copy.
    await expect(page.locator("#product-returns").getByText("Product Returns", { exact: true }).filter({ visible: true })).toBeVisible();
    await expect(page.getByText("Return evidence and restoration history", { exact: true }).filter({ visible: true })).toBeVisible();
    await expect(page.getByText(/Return obligations resolved/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Review restoration" })).toHaveCount(0);
    const theme = page.getByRole("button", { name: /Switch to (light|dark) mode/ });
    if (await theme.isVisible()) {
      if (await page.getByRole("button", { name: "Switch to light mode" }).isVisible()) await theme.click();
      await expect(page.locator("html")).toHaveClass(/\blight\b/);
      await theme.click();
      await expect(page.locator("html")).toHaveClass(/\bdark\b/);
      await expect(page.getByText("Return evidence and restoration history", { exact: true }).filter({ visible: true })).toBeVisible();
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      await page.evaluate(() => window.innerWidth),
    );
    if (role === "ADMIN" && !test.info().project.use.isMobile) {
      for (const viewport of [{ width: 1280, height: 800 }, { width: 768, height: 1024 }]) {
        await page.setViewportSize(viewport);
        await expect(page.getByRole("button", { name: "Back to Sales" })).toBeVisible();
        await expect.poll(() => page.evaluate(() =>
          document.documentElement.scrollWidth - window.innerWidth,
        )).toBeLessThanOrEqual(0);
      }
    }
    if (role === "ADMIN" && !info.project.use.isMobile) {
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.locator("#product-returns").getByText("Product Returns", { exact: true }).filter({ visible: true }).scrollIntoViewIfNeeded();
      const path = info.outputPath("product-returns-dark-comparison.png");
      await page.screenshot({ path, animations: "disabled" });
      await info.attach("product-returns-dark-comparison", { path, contentType: "image/png" });
    }
    expect(pageErrors).toEqual([]);
  });
}
