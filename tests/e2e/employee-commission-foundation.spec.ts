import { expect, test } from "@playwright/test";
import ExcelJS from "exceljs";

test("staff can edit the per-unit rate without inventory cost access", async ({ page }, info) => {
  test.skip(!process.env.EMPLOYEE_COMMISSION_E2E || info.project.name !== "desktop",
    "Requires the isolated authenticated commission fixture.");
  await page.goto("/login");
  await page.getByText("Staff", { exact: true }).click();
  await page.getByLabel("Username", { exact: true }).fill(process.env.RETURNS_E2E_STAFF!);
  await page.getByLabel("Password", { exact: true }).fill(process.env.RETURNS_E2E_PASSWORD!);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).not.toHaveURL(/\/login/);
  await page.goto("/sales/product-commissions?q=Commission+unknown");
  await expect(page.getByRole("heading", { name: "Product Commissions" })).toBeVisible();
  await expect(page.getByText(/buying price|inventory valuation/i)).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("refinement-product-commissions-directory.png"), animations: "disabled" });
  await page.getByRole("button", { name: "Unbranded · LKR 100.00" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await page.screenshot({ path: info.outputPath("staff-product-commission.png"), animations: "disabled" });
  await dialog.getByLabel("Commission per unit (LKR)").fill("175.25");
  await dialog.getByLabel("Reason").fill("Browser commission update");
  await dialog.getByRole("button", { name: "Save commission" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("button", { name: "Unbranded · LKR 175.25" })).toBeVisible();
  await page.goto("/sales/employee-commissions?employee=registration-employee-a&day=2026-01-15");
  await expect(page.getByText("1 unresolved sale item")).toBeVisible();
  await page.screenshot({ path: info.outputPath("unknown-sales-commission.png"), animations: "disabled" });
  await page.getByText(/Commission unknown · Unresolved/).click();
  await page.getByText("Resolve commission", { exact: true }).click();
  await expect(page.getByLabel("Corrected commission (LKR)")).toBeVisible();
  await page.screenshot({ path: info.outputPath("resolve-unknown-commission.png"), animations: "disabled" });
  await page.goto("/sales/employee-commissions?employee=registration-employee-a&day=2026-01-15");
  await expect(page.getByRole("heading", { name: "Daily commission overview" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Commissions", exact: true })).toBeVisible();
  await page.screenshot({ path: info.outputPath("refinement-staff-commission-workspace.png"), animations: "disabled" });
  await page.goto("/sales/product-commissions/workbook");
  await expect(page.getByRole("heading", { name: "Update catalogue commissions" })).toBeVisible();
  const template = await page.request.get("/sales/product-commissions/workbook/template");
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(Uint8Array.from(await template.body()).buffer as ArrayBuffer);
  workbook.worksheets[0].addRow(["Commission known", "", "275.00"]);
  const buffer = Buffer.from(await workbook.xlsx.writeBuffer());
  await page.locator('input[type="file"]').setInputFiles({ name: "commission-refinement.xlsx",
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer });
  await page.getByRole("button", { name: "Validate & preview" }).click();
  await expect(page.getByRole("table")).toContainText("Commission known");
  await expect(page.getByText("Matched items")).toBeVisible();
  await page.screenshot({ path: info.outputPath("refinement-commission-workbook-preview.png"), animations: "disabled" });
  await page.goto("/sales/product-commissions/workbook/history");
  await expect(page.getByRole("heading", { name: /Workbook history|Commission workbook history/i })).toBeVisible();
  await page.screenshot({ path: info.outputPath("refinement-commission-workbook-history.png"), animations: "disabled" });
});

test("administrator can view commission settings and activation status", async ({ page }, info) => {
  test.skip(!process.env.EMPLOYEE_COMMISSION_E2E || info.project.name !== "desktop",
    "Requires the isolated authenticated commission fixture.");
  await page.goto("/login");
  await page.getByLabel("Username", { exact: true }).fill(process.env.RETURNS_E2E_ADMIN!);
  await page.getByLabel("Password", { exact: true }).fill(process.env.RETURNS_E2E_PASSWORD!);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).not.toHaveURL(/\/login/);
  await page.goto("/sales/employee-commissions?day=2026-01-15");
  await expect(page.getByRole("heading", { name: "Daily commission overview" })).toBeVisible();
  await page.screenshot({ path: info.outputPath("refinement-admin-commission-overview.png"), animations: "disabled" });
  await page.goto("/employees/commissions/settings");
  await expect(page.getByLabel("Collection commission (%)")).toHaveValue("12.50");
  await expect(page.getByRole("heading", { name: "Automatic daily settlement" })).toBeVisible();
  await page.screenshot({ path: info.outputPath("commission-settings.png"), animations: "disabled" });
  await page.getByRole("button", { name: "Switch to dark mode" }).click();
  await expect(page.locator("html")).toHaveClass(/dark/);
  await page.screenshot({ path: info.outputPath("commission-settings-dark.png"), animations: "disabled" });
});
