import { expect, test, type Page, type TestInfo } from "@playwright/test";

async function open(page: Page, path: string) {
  await page.goto(path, { waitUntil: "commit" });
}

async function shot(page: Page, info: TestInfo, name: string) {
  await page.screenshot({ path: info.outputPath(name + ".png"), animations: "disabled" });
}

test("shared directory layout and catalogue actions", async ({ page }, info) => {
  test.skip(!process.env.SHARED_TABLE_E2E, "Requires the isolated shared table fixture.");
  test.setTimeout(145_000);
  await open(page, "/login");
  await page.getByLabel("Username", { exact: true }).fill(process.env.RETURNS_E2E_ADMIN!);
  await page.getByLabel("Password", { exact: true }).fill(process.env.RETURNS_E2E_PASSWORD!);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).not.toHaveURL(/\/login/);

  const products = "/products?q=Fixture%20catalogue";
  const footer = page.getByRole("combobox", { name: "Rows per page" });
  const records = page.getByRole("region", { name: "Table records" });
  if (info.project.name === "mobile") {
    await open(page, products + "&size=100");
    await expect(records).toBeVisible();
    await expect(footer).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);
    await shot(page, info, "mobile-products");
    await open(page, "/collections?view=payments");
    await expect(footer).toBeVisible();
    await shot(page, info, "mobile-collections");
    return;
  }

  await open(page, "/customers");
  await expect(footer).toBeVisible();
  await shot(page, info, "customers-reference");
  await open(page, products);
  await expect(page.getByText(/Showing\s+1–25 of 123 records/)).toBeVisible();
  await expect(page.getByText("Page 1 of 5")).toBeVisible();
  for (const [index, number] of ["001", "002", "003"].entries()) {
    await expect(records.getByRole("row").nth(index + 1)).toContainText("Fixture catalogue " + number);
  }
  await shot(page, info, "products-registration-order");
  await shot(page, info, "products-footer-and-statistics");
  await page.getByRole("button", { name: "Hide statistics" }).click();
  await expect(page.getByRole("button", { name: "Show statistics" })).toBeVisible();
  await shot(page, info, "products-statistics-hidden");
  const headerY = (await records.getByRole("columnheader").first().boundingBox())!.y;
  await records.hover();
  await page.mouse.wheel(0, 550);
  await expect.poll(() => records.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
  await expect.poll(async () => (await records.getByRole("columnheader").first().boundingBox())!.y).toBeCloseTo(headerY, 0);
  await expect(footer).toBeInViewport();
  await shot(page, info, "products-internal-scrolling");
  await footer.click();
  await shot(page, info, "rows-per-page-picker");
  await page.keyboard.press("Escape");

  for (const size of [10, 25, 50, 100]) {
    await open(page, products + "&size=" + size);
    await expect(page.getByText(new RegExp("Showing\\s+1–" + size + " of 123 records"))).toBeVisible();
  }
  await page.getByRole("link", { name: "Last page" }).click();
  await expect(page.getByText(/Showing\s+101–123 of 123 records/)).toBeVisible();
  await shot(page, info, "products-last-page");
  await page.getByRole("link", { name: "First page" }).click();
  await expect(page.getByText("Page 1 of 2")).toBeVisible();
  await open(page, products + "%2001&page=99");
  await expect(page.getByText(/Showing\s+1–10 of 10 records/)).toBeVisible();
  await shot(page, info, "products-filtered-count");
  await footer.click();
  await page.getByRole("option", { name: "10", exact: true }).click();
  await expect(page).toHaveURL(/size=10/);
  await expect(page.getByText("Page 1 of 1")).toBeVisible();
  await open(page, products + "%20001");
  await expect(page.getByText(/Showing\s+1–1 of 1 record/)).toBeVisible();
  await open(page, products + "&category=Catalogue+fixtures");
  await expect(page.getByText(/Showing\s+1–5 of 5 records/)).toBeVisible();
  await open(page, products + "%20does-not-exist");
  await expect(page.getByText(/Showing\s+0–0 of 0 records/)).toBeVisible();
  await open(page, products + "&size=10");
  await records.getByRole("row").filter({ hasText: "Fixture catalogue 001" }).getByRole("checkbox").check();
  await page.getByRole("link", { name: "Next page" }).click();
  await records.getByRole("row").filter({ hasText: "Fixture catalogue 011" }).getByRole("checkbox").check();
  await expect(page.getByText(/2 selected/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Export Selected" })).toBeVisible();
  await shot(page, info, "products-selection");
  await page.getByRole("button", { name: "Export Selected" }).click();
  const downloaded = page.waitForEvent("download");
  await page.getByRole("menuitem", { name: "Download CSV" }).click();
  await expect((await downloaded).failure()).resolves.toBeNull();

  for (const [path, name] of [
    ["/products/brands", "brands"], ["/products/categories", "categories"],
    ["/products/movements", "stock-movements"], ["/products/import/history", "import-history"],
    ["/collections?view=payments", "collections-history"], ["/collections?view=due", "due-collections"],
    ["/collections?view=batches", "batch-history"], ["/employees", "employees"],
  ]) {
    await open(page, path);
    await expect(footer, path + " should render the shared footer").toBeVisible();
    await shot(page, info, name);
  }

  await open(page, "/products/" + process.env.SHARED_TABLE_PRODUCT);
  await expect(page.locator("[data-directory-workspace]")).toHaveCount(0);
  for (const brand of ["Table Existing", "Table Stocked"]) {
    await page.getByRole("button", { name: "Manage " + brand }).click();
    await page.getByRole("menuitem", { name: "Edit variant" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText("Assigned Brand")).toBeVisible();
    if (brand === "Table Stocked") {
      await expect(dialog.getByText(/stock or operational history/)).toBeVisible();
      await shot(page, info, "brand-restriction");
      await dialog.getByRole("button", { name: "Cancel" }).click();
    } else {
      await shot(page, info, "edit-variant");
      await dialog.getByLabel(/Assigned Brand: Table Existing/i).click();
      await expect(page.getByRole("option", { name: "Table Stocked" })).toHaveCount(0);
      await page.getByRole("option", { name: "Table Replacement" }).click();
      await dialog.getByRole("button", { name: "Review changes" }).click();
      await expect(dialog.getByRole("button", { name: "Save changes" })).toBeDisabled();
      await dialog.getByLabel("Reason").fill("Corrected synthetic label");
      await dialog.getByRole("button", { name: "Save changes" }).click();
      await expect(page.getByRole("button", { name: "Manage Table Replacement" })).toBeVisible();
    }
    await expect(dialog).toBeHidden();
  }
  await open(page, products);
  await expect(footer).toBeVisible();
  await page.getByRole("button", { name: "Switch to dark mode" }).click();
  await expect(page.locator("html")).toHaveClass(/dark/);
  await shot(page, info, "dark-products");
  await page.setViewportSize({ width: 768, height: 900 });
  await expect(footer).toBeInViewport();
  await shot(page, info, "tablet-products");
});
