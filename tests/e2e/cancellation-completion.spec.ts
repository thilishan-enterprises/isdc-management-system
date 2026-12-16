import { expect, test, type Page } from "@playwright/test";

async function openCompletion(page: Page, role: "ADMIN" | "STAFF") {
  await page.goto("/login");
  if (role === "STAFF") await page.getByText("Staff", { exact: true }).click();
  await page.getByLabel("Username", { exact: true }).fill(process.env[`RETURNS_E2E_${role}`]!);
  await page.getByLabel("Password", { exact: true }).fill(process.env.RETURNS_E2E_PASSWORD!);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).not.toHaveURL(/\/login/);
  const fixtures = JSON.parse(process.env.RETURNS_E2E_FINANCIAL ?? "{}");
  await page.goto(`/sales/${fixtures.cancellationCompletion}/cancel`);
  await page.getByRole("navigation", { name: "Cancellation stages" }).getByRole("button", { name: /Complete Cancellation/ }).click();
  const completion = page.getByRole("region", { name: "Cancellation completion", exact: true });
  await expect(completion).toBeVisible();
  return completion;
}

test("ADMIN completes cancellation and records a later observation without reopening", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "One terminal write per disposable browser fixture.");
  const completion = await openCompletion(page, "ADMIN");
  await expect(completion.getByText("Ready for completion")).toBeVisible();
  await page.screenshot({path:info.outputPath("10-ready-for-completion.png"),animations:"disabled"});
  await completion.getByRole("button", { name: "Review completion" }).click();
  const confirmation = page.getByRole("alertdialog", { name: "Complete Sale Cancellation?" });
  await expect(confirmation).toBeVisible();
  await page.screenshot({ path: info.outputPath("desktop-completion-confirmation.png"), animations: "disabled" });
  await confirmation.getByRole("button", { name: "Complete Cancellation", exact: true }).click();
  await expect(completion.getByText("Completed · Sale cancelled")).toBeVisible();
  await page.screenshot({ path: info.outputPath("11-completed-cancellation.png"), animations: "disabled" });
  await page.getByRole("navigation", { name: "Cancellation stages" }).getByRole("button", { name: /Product Returns/ }).click();
  await expect(page.getByText("Return obligations resolved. Review the recorded evidence below.")).toBeVisible();
  await page.getByRole("navigation", { name: "Cancellation stages" }).getByRole("button", { name: /Complete Cancellation/ }).click();
  await expect(page.getByRole("button", { name: "Create Refund Plan" })).toHaveCount(0);

  await completion.getByRole("button", { name: "Record observed incident" }).click();
  await completion.getByLabel("Observed outcome").selectOption("RECOVERY");
  await completion.getByLabel("Observed amount (LKR)").fill("12.34");
  const localTime = await page.evaluate(() => {
    const earlier = new Date(Date.now() - 120_000);
    return new Date(earlier.getTime() - earlier.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
  });
  await completion.getByLabel("Observation date and time").fill(localTime);
  await completion.getByLabel("Observed facts").fill("Synthetic recovery reported after closure");
  await completion.getByLabel("Protected evidence reference").fill("secure-synthetic-observation");
  await completion.getByRole("button", { name: "Save observation" }).click();
  await completion.getByText("Post-completion incident history").click();
  await expect(completion.getByText(/Observed recovery.*12.34/)).toBeVisible();
  await expect(completion.getByText("secure-synthetic-observation")).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 680 });
  await page.evaluate(() => localStorage.setItem("theme", "dark"));
  await page.reload();
  await expect(page.locator("html")).toHaveClass(/\bdark\b/);
  await completion.getByText("Post-completion incident history").click();
  await completion.scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath("mobile-dark-completed-incident.png"), animations: "disabled" });
});

test("STAFF can read completed status and Returns history without terminal actions", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "Reads the terminal fixture after the desktop action.");
  const completion = await openCompletion(page, "STAFF");
  await expect(completion.getByText("Completed · Sale cancelled")).toBeVisible();
  await page.screenshot({ path: info.outputPath("11-completed-cancellation.png"), animations: "disabled" });
  await expect(completion.getByRole("button", { name: "Record observed incident" })).toHaveCount(0);
  await expect(completion.getByText("Post-completion incident history")).toHaveCount(0);
  await page.getByRole("navigation", { name: "Cancellation stages" }).getByRole("button", { name: /Product Returns/ }).click();
  await expect(page.getByText("Return obligations resolved. Review the recorded evidence below.")).toBeVisible();
  await page.getByRole("navigation", { name: "Cancellation stages" }).getByRole("button", { name: /Complete Cancellation/ }).click();
});
