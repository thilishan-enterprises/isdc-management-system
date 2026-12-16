import { expect, test } from "@playwright/test";

test("authorized financial reports show credits and completed settlement evidence", async ({ page }, info) => {
  test.skip(!process.env.EMPLOYEE_COMMISSION_E2E, "Uses a verified disposable settlement fixture.");
  await page.goto("/login");
  await page.getByText("Staff", { exact: true }).click();
  await page.getByLabel("Username", { exact: true }).fill(process.env.RETURNS_E2E_STAFF!);
  await page.getByLabel("Password", { exact: true }).fill(process.env.RETURNS_E2E_PASSWORD!);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).not.toHaveURL(/\/login/);

  const shot = (name: string) => page.screenshot({
    path: info.outputPath(name + ".png"),
    animations: "disabled",
    fullPage: name === "refinement-daily-commission-report",
  });
  await page.goto("/sales/employee-commissions?day=2026-01-20");
  await expect(page.getByRole("heading", { name: "Daily commission overview" })).toBeVisible();
  if (info.project.name === "mobile") {
    await page.getByRole("button", { name: "Toggle Sidebar" }).first().click();
    await expect(page.getByRole("link", { name: "Employees", exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "Employees", exact: true })).toHaveAttribute("data-active", "");
    await expect(page.getByRole("link", { name: "Customer Base", exact: true })).not.toHaveAttribute("data-active");
    await shot("refinement-staff-commission-navigation");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("link", { name: "Employees", exact: true })).toBeHidden();
  }
  if (info.project.name !== "mobile") {
    await expect(page.getByRole("link", { name: "Employees", exact: true })).toHaveAttribute("data-active", "");
    await expect(page.getByRole("link", { name: "Customer Base", exact: true })).not.toHaveAttribute("data-active");
  }
  await expect(page.getByRole("row").filter({ hasText: "Registration Employee B" })).toContainText("Manual exception");
  await shot("settlement-overview");
  await shot("refinement-staff-commission-navigation");
  await page.getByRole("link", { name: "Registration Employee B" }).click();
  await expect(page.getByText("Automatic settlement is blocked for this date.")).toBeVisible();
  await expect(page.getByText("Assumption reversal")).toHaveCount(2);
  await shot("assumption-correction");
  if (info.project.name === "desktop") {
    await page.goto("/sales/employee-commissions?day=2026-01-23");
    await expect(page.getByRole("row").filter({ hasText: "Registration Employee B" })).toContainText("Assumed settled");
    await shot("automatic-settlement-indicator");
    await page.getByRole("button", { name: "Switch to dark mode" }).click();
    await expect(page.locator("html")).toHaveClass(/dark/);
    await shot("settlement-overview-dark");
    await page.getByRole("button", { name: "Switch to light mode" }).click();
    await page.goto("/sales/employee-commissions?employee=registration-employee-b&day=2026-01-22");
    await expect(page.getByText("Automatic settlement is blocked for this date.")).toBeVisible();
    await shot("unpaid-settlement-exception");
    await page.setViewportSize({ width: 1440, height: 1600 });
    await page.goto("/sales/employee-commissions?employee=registration-employee-a&day=2026-01-15");
    await expect(page.getByRole("heading", { name: /^Sales / })).toBeVisible();
    await expect(page.getByRole("heading", { name: /^Driver / })).toBeVisible();
    await expect(page.getByRole("heading", { name: /^Collections / })).toBeVisible();
    await shot("combined-daily-commission");
    await shot("refinement-daily-commission-report");
    await page.setViewportSize({ width: 1440, height: 900 });
    const collectionEvidence = page.locator("section").filter({ has: page.getByRole("heading", { name: /^Collections / }) }).locator("details").first();
    await collectionEvidence.locator("summary").filter({ hasText: "50.00 commission" }).click();
    await expect(collectionEvidence).toHaveAttribute("open", "");
    await expect(collectionEvidence.locator("p").nth(1)).toContainText("Entry expenses");
    await shot("daily-collection-commission");
    await page.getByText(/Commission known · LKR/).click();
    await shot("daily-sales-commission");
    await page.getByText("Correct commission", { exact: true }).first().click();
    await expect(page.getByLabel("Corrected commission (LKR)")).toBeVisible();
    await shot("individual-commission-correction");
    await page.getByText("Record combined payment", { exact: true }).click();
    const combinedForm = page.locator("details[open]").filter({ has: page.getByText("Record combined payment", { exact: true }) });
    await combinedForm.getByRole("textbox", { name: /^Amount \(LKR\)/ }).fill("2200");
    await combinedForm.getByRole("button", { name: "Review payment", exact: true }).click();
    const combined = page.getByRole("alertdialog");
    await expect(combined).toContainText(/2026-01-15.*2,100\.00/);
    await expect(combined).toContainText(/2026-01-24.*100\.00/);
    await shot("combined-commission-payment-preview");
    await combined.getByRole("button", { name: "Cancel", exact: true }).click();
  }

  await page.goto("/sales/employee-commissions?employee=registration-employee-a&day=2026-01-16");
  await expect(page.getByText("Known earned", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("Credit applied", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("Confirmed payments", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("Remaining payable", { exact: true }).first()).toBeVisible();
  await expect(page.getByText(/3,000\.00/).first()).toBeVisible();
  await shot("credit-and-payment-history");
  await shot("driver-daily-commission");
  await page.goto("/sales/employee-commissions?employee=registration-employee-c&day=2026-01-17");
  await expect(page.getByText("Confirmed payments", { exact: true }).first()).toBeVisible();
  await expect(page.getByText(/500\.00/).first()).toBeVisible();
  await expect(page.getByText(/1,500\.00/).first()).toBeVisible();
  await shot("partial-commission-payment");
  await page.getByText("Record daily payment", { exact: true }).filter({ visible: true }).click();
  await page.getByRole("textbox", { name: /^Amount \(LKR\)/ }).fill("750");
  await page.getByRole("button", { name: "Review payment", exact: true }).click();
  await expect(page.getByRole("alertdialog")).toContainText("2026-01-17 · LKR 750.00");
  await shot("daily-payment-allocation-preview");
  await page.getByRole("alertdialog").getByRole("button", { name: "Cancel", exact: true }).click();
  if (info.project.name === "desktop") {
    await page.getByRole("button", { name: "Switch to dark mode" }).click();
    await expect(page.locator("html")).toHaveClass(/dark/);
    await shot("commission-history-dark");
  }
  const unauthorized = await page.context().newPage();
  await unauthorized.goto("/employees/registration-employee-a?tab=personal");
  await expect(unauthorized).toHaveURL(/\/dashboard/);
});
