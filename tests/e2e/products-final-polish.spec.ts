import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { readFile } from "node:fs/promises";

async function signIn(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Username", { exact: true }).fill(process.env.RETURNS_E2E_ADMIN!);
  await page.getByLabel("Password", { exact: true }).fill(process.env.RETURNS_E2E_PASSWORD!);
  await page.getByRole("button", {name:"Sign in"}).click();
  await expect(page).not.toHaveURL(/\/login/);
}

async function shot(page: Page, info: TestInfo, name: string) {
  await page.screenshot({path:info.outputPath(name + ".png"),animations:"disabled",caret:"initial"});
}

const row = (page: Page, name: string) => page.getByRole("row").filter({has:page.getByRole("link",{name,exact:true})});

test("selection preserves controls, reset stays open, and details reconcile", async ({page}, info) => {
  test.skip(!process.env.INVENTORY_E2E || info.project.name !== "desktop", "Uses the isolated desktop fixture.");
  test.setTimeout(90_000);
  page.setDefaultTimeout(12_000);
  const warnings: string[] = [];
  page.on("pageerror", error => warnings.push(error.message));
  page.on("console", message => { if (/hydration|unique.*key.*prop|nativeButton|MenuGroupContext/i.test(message.text())) warnings.push(message.text()); });
  await signIn(page);
  await page.goto("/products?q=Visual+Item");
  const stats = page.getByText("Available stock units",{exact:true}).filter({visible:true});
  const search = page.getByRole("textbox",{name:"Search records"});
  const filters = page.getByRole("button",{name:/^Filters/});
  await expect(stats).toBeVisible();
  await shot(page,info,"01-products");
  await row(page,"Visual Item 01").getByRole("checkbox").check();
  await expect(stats).toBeVisible();
  await expect(search).toHaveValue("Visual Item");
  await expect(filters).toBeVisible();
  await expect(page.getByRole("button",{name:"Deactivate",exact:true})).toBeVisible();
  await expect(page.getByRole("region",{name:"Selected record actions"}).locator("..").getByRole("table")).toBeVisible();
  await shot(page,info,"02-selected-one");
  await page.getByRole("link",{name:"Next page"}).click();
  await row(page,"Visual Item 22").getByRole("checkbox").check();
  await expect(page.getByText("2 selected",{exact:true})).toBeVisible();
  await expect(page.getByRole("link",{name:"Edit",exact:true})).toHaveCount(0);
  await shot(page,info,"03-selected-multiple");
  await page.getByRole("button",{name:"Hide statistics"}).click();
  await expect(stats).toHaveCount(0);
  await search.fill("Visual Item 21");
  await expect(page).toHaveURL(/q=Visual\+Item\+21/);
  await expect(row(page,"Visual Item 21")).toBeVisible();
  await expect(page.getByText("2 selected",{exact:true})).toBeVisible();
  await expect(stats).toHaveCount(0);
  await filters.click();
  await page.locator('[aria-label^="Category:"]:visible').click();
  await page.getByRole("option",{name:"Visual Category",exact:true}).click();
  await page.getByRole("button",{name:"Apply filters"}).click();
  await expect(page).toHaveURL(/category=Visual/);
  await expect(page.getByText("2 selected",{exact:true})).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("button",{name:"Export Selected"}).click();
  const download = page.waitForEvent("download");
  await page.getByRole("menuitem",{name:"Download CSV"}).click();
  const csv = await readFile(await (await download).path(),"utf8");
  expect(csv).toContain("Visual Item 01");
  expect(csv).toContain("Visual Item 22");
  expect(csv).not.toContain("Visual Item 21");
  await page.getByRole("button",{name:"Clear all selected records"}).click();
  await expect(page.getByRole("button",{name:"Export All"})).toBeVisible();
  await expect(stats).toHaveCount(0);
  await page.getByRole("button",{name:"Show statistics"}).click();
  await expect(stats).toBeVisible();

  for (const [scope, name, expected, capture] of [
    ["brands","Visual Brand A","3","04-brand-details"], ["categories","Visual Category","87","05-category-details"],
  ] as const) {
    await page.goto("/products/" + scope);
    await row(page,name).getByRole("checkbox").check();
    await expect(search).toBeVisible();
    await expect(page.getByRole("combobox",{name:"Status"})).toBeVisible();
    await page.getByRole("link",{name:"View",exact:true}).click();
    await expect(page.getByRole("heading",{name,exact:true})).toBeVisible();
    await expect(page.getByText("Available units",{exact:true}).locator("..").locator("dd")).toHaveText(expected);
    await expect(page.getByText("Inactive units",{exact:true}).locator("..").locator("dd")).toHaveText(scope==="brands" ? "0" : "7");
    if (scope === "brands") await expect(row(page,"Visual Washer")).toContainText("LKR 750.00");
    await shot(page,info,capture);
    if (scope === "categories") await page.getByRole("link",{name:"Next page"}).click();
    await row(page,"Visual Washer").getByRole("cell",{name:scope==="brands"?"LKR 750.00":"2 branded variants",exact:true}).click();
    await expect(page.getByRole("heading",{name:"Visual Washer",exact:true})).toBeVisible();
  }

  await page.goto("/products?q=Visual+Washer&status=active&stock=low&brand=Visual+Brand+A&category=Visual+Category&shape=branded&direction=desc&page=2");
  await filters.click();
  await expect(page.getByRole("combobox",{name:"Sort By"})).toContainText("Z–A");
  await shot(page,info,"06-before-clear");
  await page.getByRole("button",{name:"Clear all",exact:true}).click();
  await expect(page.locator('[aria-label="Brand: Any brand"]:visible')).toBeVisible();
  await expect(page.locator('[aria-label="Category: Any category"]:visible')).toBeVisible();
  await expect(page.getByRole("combobox",{name:"Product Structure"})).toContainText("Any structure");
  await expect(page.getByRole("combobox",{name:"Sort By"})).toContainText("A–Z");
  await expect(page).toHaveURL(/\/products\?q=Visual\+Washer$/);
  await shot(page,info,"07-immediately-cleared");
  await page.goBack();
  await expect(page).toHaveURL(/direction=desc/);
  const sort = page.getByRole("combobox",{name:"Sort By"});
  if (!await sort.isVisible()) await filters.click();
  await expect(sort).toContainText("Z–A");
  await page.goForward();
  await expect(page).toHaveURL(/\/products\?q=Visual\+Washer$/);
  if (!await sort.isVisible()) await filters.click();
  await expect(sort).toContainText("A–Z");
  await page.locator('[aria-label="Brand: Any brand"]:visible').click();
  await page.getByPlaceholder("Search brands",{exact:true}).fill("Visual Brand B");
  await page.getByRole("option",{name:"Visual Brand B",exact:true}).click();
  await page.getByRole("combobox",{name:"Sort By"}).click();
  await page.getByRole("option",{name:"Z–A"}).click();
  await page.getByRole("button",{name:"Clear all",exact:true}).click();
  await expect(page.locator('[aria-label="Brand: Any brand"]:visible')).toBeVisible();
  await expect(page.getByRole("combobox",{name:"Sort By"})).toContainText("A–Z");
  await page.keyboard.press("Escape");
  await expect(row(page,"Visual Washer")).toBeVisible();
  await shot(page,info,"08-cleared-results");
  await page.reload();
  await filters.click();
  await expect(page.locator('[aria-label="Brand: Any brand"]:visible')).toBeVisible();
  await page.goto("/products/movements?q=Visual&type=STOCK_IN&from=2024-02-01&to=2024-02-15&page=2");
  await filters.click();
  await expect(page.getByRole("button",{name:"From"})).not.toContainText("Select date");
  await page.getByRole("button",{name:"Clear all",exact:true}).click();
  await expect(page).toHaveURL(/\/products\/movements\?q=Visual$/);
  await expect(page.getByRole("button",{name:"From"})).toContainText("Select date");
  if (process.env.INVENTORY_DEV_MODE !== "true") {
    for (const route of ["customers","sales"]) {
      await page.goto("/" + route);
      const normal = route === "customers" ? page.getByRole("link",{name:"New Customer"}) :
        page.getByRole("link",{name:"Export",exact:true});
      await expect(normal).toBeVisible();
      await page.getByRole("checkbox",{name:/^Select row /}).first().check();
      await expect(search).toBeVisible();
      await expect(normal).toHaveCount(0);
      await expect(page.getByText("1 selected",{exact:true})).toBeVisible();
      await expect(page.getByRole("combobox",{name:route === "customers" ? "Collection Area" : "Sale Status"})).toBeVisible();
      await page.getByRole("button",{name:"Clear all selected records"}).click();
      await expect(normal).toBeVisible();
    }
  }
  expect(warnings).toEqual([]);
});

test("selection toolbar wraps on tablet and mobile", async ({page}, info) => {
  test.skip(!process.env.INVENTORY_E2E || info.project.name !== "mobile", "Uses responsive catalogue fixtures.");
  await signIn(page);
  for (const [width, theme, name] of [[390,"light","09-mobile"],[768,"dark","10-dark-tablet"]] as const) {
    await page.setViewportSize({width,height:850});
    await page.evaluate(value => localStorage.setItem("theme",value),theme);
    await page.goto("/products?q=Visual+Item");
    await row(page,"Visual Item 01").getByRole("checkbox").check();
    await expect(page.getByText("Available stock units",{exact:true}).filter({visible:true})).toBeVisible();
    await expect(page.getByRole("button",{name:"Hide statistics"})).toBeVisible();
    await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    await shot(page,info,name);
  }
});
