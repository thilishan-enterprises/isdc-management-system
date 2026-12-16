import { expect, test } from "@playwright/test";

import { writeFile } from "node:fs/promises";

test("guided stage navigation protects drafts and fits four widths in light and dark mode", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "This test explicitly covers all four viewport widths.");
  await page.goto("/login");
  await page.getByLabel("Username", { exact: true }).fill(process.env.RETURNS_E2E_ADMIN!);
  await page.getByLabel("Password", { exact: true }).fill(process.env.RETURNS_E2E_PASSWORD!);
  await page.getByRole("button", {name:"Sign in"}).click();
  await expect(page).not.toHaveURL(/\/login/);
  const fixture=JSON.parse(process.env.RETURNS_E2E_FINANCIAL!);
  await page.goto(`/sales/${fixture.approved}/cancel`);
  const stages=page.getByRole("navigation",{name:"Cancellation stages"});
  const customerBase = page.getByRole("link", { name: "Customer Base", exact: true });
  await expect(customerBase).toBeVisible();
  await expect(customerBase.and(page.locator("[data-active]"))).toHaveCount(0);
  const returns=stages.getByRole("button",{name:"Product Returns",exact:true});
  const settlement=stages.getByRole("button",{name:"Financial Settlement",exact:true});
  const refund=stages.getByRole("button",{name:"Customer Refund",exact:true});
  await returns.click();
  const arrange = page.getByRole("button", { name: "Arrange returns", exact: true });
  await arrange.click();
  const reason=page.getByPlaceholder("Reason / arrangement");
  await reason.fill("Unsaved synthetic draft");
  await settlement.click();
  const unsaved=page.getByRole("alertdialog",{name:"Unsaved changes"});
  await unsaved.getByRole("button",{name:"Stay on Page"}).click();
  await expect(reason).toHaveValue("Unsaved synthetic draft");
  await settlement.click();
  await unsaved.getByRole("button",{name:"Discard & Leave"}).click();
  await expect(settlement).toHaveAttribute("aria-current","step");
  await expect(reason).toHaveCount(0);
  await returns.click();
  await expect(reason).toBeHidden();
  await arrange.click();
  await expect(reason).toHaveValue("");
  await refund.click();
  await expect(page.getByRole("region",{name:"Customer Refund",exact:true})).toBeVisible();
  await page.setViewportSize({width:1440,height:1000});
  const measurements: Record<string, number> = {};
  for (const name of ["Financial Settlement","Customer Refund","Complete Cancellation"]) {
    await stages.getByRole("button",{name,exact:true}).click();
    measurements[name] = await page.locator('[data-slot="sidebar-inset"]').evaluate(shell => shell.scrollHeight);
  }
  await writeFile(info.outputPath("guided-desktop-scroll-heights.json"), JSON.stringify(measurements, null, 2));
  await refund.click();

  for (const theme of ["light","dark"]) {
    if (theme==="dark") await page.getByRole("button",{name:"Switch to dark mode"}).click();
    await expect(page.locator("html")).toHaveClass(new RegExp(`\\b${theme}\\b`));
    for (const width of [320,390,768,1440]) {
      await page.setViewportSize({width,height:900});
      await expect.poll(()=>page.evaluate(()=>{
        const shell=document.querySelector('[data-slot="sidebar-inset"]')!;
        return document.documentElement.scrollWidth<=window.innerWidth && shell.scrollWidth<=shell.clientWidth;
      })).toBe(true);
      if (width === 768) {
        await expect.poll(() => stages.evaluate(element =>
          getComputedStyle(element).gridTemplateColumns.split(" ").length
        )).toBe(3);
      }
      await page.screenshot({path:info.outputPath(`guided-refund-${theme}-${width}.png`),animations:"disabled"});
    }
  }
  await stages.getByRole("button",{name:"Complete Cancellation",exact:true}).click();
  const completion=page.getByRole("region",{name:"Cancellation completion",exact:true});
  await expect(completion.getByText("Outstanding requirements")).toBeVisible();
  await completion.getByRole("button",{name:"Product Returns",exact:true}).first().click();
  await expect(returns).toHaveAttribute("aria-current","step");
});
