import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { readFile } from "node:fs/promises";

async function signIn(page: Page, role = "ADMIN") {
  await page.goto("/login");
  if (role === "STAFF") await page.getByText("Staff", { exact: true }).click();
  await page.getByLabel("Username", { exact: true }).fill(process.env[`RETURNS_E2E_${role}`]!);
  await page.getByLabel("Password", { exact: true }).fill(process.env.RETURNS_E2E_PASSWORD!);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).not.toHaveURL(/\/login/);
}
async function shot(page: Page, info: TestInfo, name: string) {
  await expect(page.getByRole("status").filter({ hasText: /^Loading/i })).toHaveCount(0);
  await page.screenshot({ path: info.outputPath(name + ".png"), animations: "disabled", caret: "initial" });
}
const region = (page: Page) => page.getByRole("region", { name: "Selected record actions" });
const row = (page: Page, name: string) => page.getByRole("row").filter({ has: page.getByRole("link", {name, exact:true}) });

test("directory selection uses the Sales table header and preserves the workspace", async ({page}, info) => {
  test.skip(!process.env.INVENTORY_E2E || info.project.name !== "desktop", "Uses authenticated inventory fixtures.");
  test.setTimeout(90_000);
  await signIn(page);
  await page.goto("/products?q=Visual+Item&size=10");
  await expect(row(page,"Visual Item 01")).toBeVisible();
  await shot(page, info, "01-products-directory");
  await row(page,"Visual Item 01").getByRole("checkbox").check();
  await expect(region(page).getByText("1 selected")).toBeVisible();
  await expect(region(page).getByRole("link",{name:"View"}).locator("svg")).toBeVisible();
  await expect(region(page).getByRole("button",{name:"Edit"}).locator("svg")).toBeVisible();
  await region(page).getByRole("button",{name:"Edit"}).click();
  await expect(page.getByRole("dialog",{name:"Edit Product"})).toBeVisible();
  await expect(page.getByLabel("Product name")).toHaveValue("Visual Item 01");
  await page.getByRole("dialog",{name:"Edit Product"}).getByRole("button",{name:"Cancel"}).click();
  await expect(page.getByRole("dialog",{name:"Edit Product"})).toHaveCount(0);
  await expect(region(page).getByRole("button",{name:"Deactivate"}).locator("svg")).toBeVisible();
  await expect(region(page).locator("..").getByRole("table")).toBeVisible();
  await expect(page.getByText("Available stock units",{exact:true})).toBeVisible();
  await expect(page.getByRole("textbox",{name:"Search records"})).toHaveValue("Visual Item");
  await expect(page.getByRole("button",{name:/^Filters/})).toBeVisible();
  await shot(page,info,"02-products-single");
  await page.getByRole("link",{name:"Next page"}).click();
  await expect(page).toHaveURL(/page=2/);
  await page.getByRole("link",{name:"Next page"}).click();
  await expect(page).toHaveURL(/page=3/);
  await row(page,"Visual Item 22").getByRole("checkbox").check();
  await expect(region(page).getByText("2 selected")).toBeVisible();
  await expect(region(page).getByRole("button",{name:"Edit"})).toHaveCount(0);
  await shot(page,info,"03-products-multiple");
  await page.getByRole("textbox",{name:"Search records"}).fill("Visual Item 21");
  await expect(page).toHaveURL(/q=Visual\+Item\+21/);
  await expect(row(page,"Visual Item 21")).toBeVisible();
  await page.getByRole("button",{name:/^Filters/}).click();
  await page.locator('[aria-label^="Category:"]:visible').click();
  await page.getByRole("option",{name:"Visual Category",exact:true}).click();
  await page.getByRole("button",{name:"Apply filters"}).click();
  await expect(page).toHaveURL(/category=Visual/);
  await expect(region(page).getByText("2 selected")).toBeVisible();
  await region(page).getByRole("button",{name:"Export Selected"}).click();
  const exportReady = page.waitForEvent("download");
  await page.getByRole("menuitem",{name:"Download CSV"}).click();
  const csv = await readFile(await (await exportReady).path(),"utf8");
  expect(csv).toContain("Visual Item 01");
  expect(csv).toContain("Visual Item 22");
  expect(csv).not.toContain("Visual Item 21");
  await region(page).getByRole("button",{name:"Clear all selected records"}).click();
  await expect(region(page)).toHaveCount(0);
  await row(page,"Visual Item 21").getByRole("link",{name:"Visual Item 21"}).click();
  await page.getByRole("link",{name:"Products directory"}).click();
  await expect(page).toHaveURL(/q=Visual\+Item\+21/);
  await expect(page).toHaveURL(/category=Visual/);
  for (const [scope,name,number] of [["brands","Visual Brand A","05"],["categories","Visual Category","06"]]) {
    await page.goto("/products/" + scope);
    await row(page,name).getByRole("checkbox").check();
    const edit = region(page).getByRole("button",{name:"Edit",exact:true});
    await expect(edit).toBeVisible();
    await edit.click();
    const label = scope === "brands" ? "Brand" : "Category";
    const dialog = page.getByRole("dialog",{name:`Edit ${label}`});
    await expect(dialog.getByLabel(`${label} name`)).toHaveValue(name);
    await dialog.getByRole("button",{name:"Cancel"}).click();
    await expect(dialog).toHaveCount(0);
    await shot(page,info,number + "-" + scope + "-selection");
    const detailsHref = await row(page,name).getByRole("link",{name,exact:true}).getAttribute("href");
    expect(detailsHref).toBeTruthy();
    await page.goto(detailsHref!);
    await expect(page.getByRole("heading",{name,level:2})).toBeVisible();
    await page.getByRole("button",{name:`Edit ${scope === "brands" ? "brand" : "category"}: ${name}`,exact:true}).click();
    const detailDialog = page.getByRole("dialog",{name:`Edit ${label}`});
    await expect(detailDialog.getByLabel(`${label} name`)).toHaveValue(name);
    await detailDialog.getByRole("button",{name:"Cancel"}).click();
    const legacyEditUrl = new URL(page.url());
    legacyEditUrl.searchParams.set("edit","1");
    await page.goto(legacyEditUrl.toString());
    const legacyDialog = page.getByRole("dialog",{name:`Edit ${label}`});
    await expect(legacyDialog.getByLabel(`${label} name`)).toHaveValue(name);
    await legacyDialog.getByRole("button",{name:"Cancel"}).click();
    await expect(page).not.toHaveURL(/(?:\?|&)edit=1(?:&|$)/);
  }
  const bill = process.env.INVENTORY_COST_REVIEW_BILL;
  if (bill) {
    await page.goto("/sales?q=" + encodeURIComponent(bill));
    await page.getByRole("row").filter({has:page.getByRole("cell",{name:bill,exact:true})}).getByRole("checkbox").check();
    await expect(region(page).getByText("1 selected")).toBeVisible();
    await shot(page,info,"04-sales-reference");
    await page.goto("/customers");
    await page.getByRole("checkbox",{name:/Select row/}).first().check();
    await expect(region(page).getByText("1 selected")).toBeVisible();
  }
});

test("variant pricing and inventory cost use compact reviewed dialogs", async ({page}, info) => {
  test.skip(!process.env.INVENTORY_E2E || info.project.name !== "desktop", "Uses authenticated inventory fixtures.");
  test.setTimeout(120_000);
  const warnings: string[] = [];
  page.on("pageerror", error => warnings.push(error.message));
  page.on("console", message => {
    if (/unique.*key.*prop|hydration|nativeButton|MenuGroupContext|client.query.*already executing/i.test(message.text())) {
      const lines = message.text().split("\n");
      warnings.push([new URL(page.url()).pathname, lines[0], ...lines.filter(line => /^\s*[+\-]\s+\w+=/.test(line))].join("\n"));
    }
  });
  await signIn(page);
  await page.goto("/products/polish-washer");
  const manage = page.getByRole("button",{name:"Manage Visual Brand A"});
  await expect(manage).toBeVisible();
  await expect(page.getByText("Price, threshold and status")).toHaveCount(0);
  await shot(page,info,"07-brand-inventory");
  await manage.click();
  await expect(page.getByRole("menuitem",{name:"Edit variant"})).toBeVisible();
  await shot(page,info,"08-variant-menu");
  await page.getByRole("menuitem",{name:"Edit variant"}).click();
  let dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading",{name:"Edit brand variant"})).toBeVisible();
  await expect(dialog.getByLabel("Proposed selling price")).toBeFocused();
  await shot(page,info,"09-edit-variant");
  await dialog.getByRole("button",{name:"Cancel"}).click();
  await expect(dialog).toHaveCount(0);
  await expect(manage).toBeFocused();
  await manage.click();
  await page.getByRole("menuitem",{name:"Initialize inventory cost"}).click();
  await dialog.getByLabel("Reviewed unit cost (LKR)").fill("500");
  await dialog.getByLabel("Reason",{exact:true}).fill("Reviewed synthetic supplier evidence");
  await dialog.getByText("I reviewed the stock quantity and supporting cost evidence.").click();
  await shot(page,info,"11-cost-initialization");
  await dialog.getByRole("button",{name:"Review initialization"}).click();
  await expect(dialog.getByText("Resulting inventory cost: LKR 1,500.00")).toBeVisible();
  await shot(page,info,"12-cost-review");
  await dialog.getByRole("button",{name:"Back to form"}).click();
  await expect(dialog.getByLabel("Reviewed unit cost (LKR)")).toHaveValue("500");
  const concurrent = await page.context().newPage();
  try {
    await concurrent.goto("/products/polish-washer");
    await concurrent.getByRole("button",{name:"Manage Visual Brand A"}).click();
    await concurrent.getByRole("menuitem",{name:"Edit variant"}).click();
    await concurrent.getByRole("dialog").getByLabel("Low-stock threshold").fill("4");
    await concurrent.getByRole("button",{name:"Review changes"}).click();
    await concurrent.getByRole("button",{name:"Save changes"}).click();
    await expect(concurrent.getByRole("dialog")).toHaveCount(0);
  } finally { await concurrent.close(); }
  await dialog.getByRole("button",{name:"Review initialization"}).click();
  await dialog.getByRole("button",{name:"Record reviewed cost"}).click();
  await expect(dialog.getByRole("alert")).toContainText("Stock changed since review");
  await dialog.getByRole("button",{name:"Refresh reviewed inventory"}).click();
  await expect(dialog.getByLabel("Reviewed unit cost (LKR)")).toHaveValue("500");
  await dialog.getByText("I reviewed the stock quantity and supporting cost evidence.").click();
  await dialog.getByRole("button",{name:"Review initialization"}).click();
  await dialog.getByRole("button",{name:"Record reviewed cost"}).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("cell",{name:"LKR 1,500.00",exact:true})).toBeVisible();
  await manage.click();
  await expect(page.getByRole("menuitem",{name:"Initialize inventory cost"})).toHaveCount(0);
  await shot(page,info,"13-fully-costed-variant");
  await page.getByRole("menuitem",{name:"Edit variant"}).click();
  dialog = page.getByRole("dialog");
  await dialog.getByLabel("Proposed selling price").fill("400");
  await expect(dialog.getByText("Below average cost")).toBeVisible();
  await shot(page,info,"10-below-cost-warning");
  await dialog.getByLabel("Low-stock threshold").fill("-1");
  await dialog.getByRole("button",{name:"Review changes"}).click();
  await dialog.getByRole("button",{name:"Save changes"}).click();
  await expect(dialog.getByRole("alert")).toBeVisible();
  await dialog.getByRole("button",{name:"Back to form"}).click();
  await expect(dialog.getByLabel("Proposed selling price")).toHaveValue("400");
  await dialog.getByLabel("Low-stock threshold").fill("2");
  await dialog.getByRole("button",{name:"Review changes"}).click();
  await dialog.getByRole("button",{name:"Save changes"}).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("cell",{name:"LKR 400.00",exact:true})).toBeVisible();
  await manage.click();
  await page.getByRole("menuitem",{name:"Adjust stock"}).click();
  await page.locator("#stock-quantity").fill("1");
  await page.getByLabel("Cost basis").selectOption("UNKNOWN");
  await page.locator("#inventory-reason").click();
  await page.getByRole("option",{name:"Physical count correction"}).click();
  await page.getByLabel(/Notes/).fill("Synthetic additional unit with incomplete cost");
  await page.getByRole("button",{name:"Review Stock In"}).click();
  await page.getByRole("button",{name:"Post stock"}).click();
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await page.goto("/products/polish-washer");
  await manage.click();
  await page.getByRole("menuitem",{name:"Resolve inventory cost"}).click();
  await expect(dialog.getByText("Existing known cost: LKR 1,500.00")).toBeVisible();
  await dialog.getByLabel("Total missing cost (LKR)").fill("400");
  await expect(dialog.getByText("Resulting inventory cost: LKR 1,900.00")).toBeVisible();
  await dialog.getByLabel("Reason",{exact:true}).fill("Reviewed evidence for the additional unit");
  await dialog.getByText("I reviewed the stock quantity and supporting cost evidence.").click();
  await shot(page,info,"19-mixed-cost-resolution");
  await dialog.getByRole("button",{name:"Review initialization"}).click();
  await dialog.getByRole("button",{name:"Record reviewed cost"}).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("cell",{name:"LKR 1,900.00",exact:true})).toBeVisible();
  await page.goto("/products/visual-inventory-1");
  await expect(page.getByRole("button",{name:"Manage Visual Item 01"})).toBeVisible();
  await shot(page,info,"14-unbranded-details");
  await page.getByRole("button",{name:"Manage Visual Item 01"}).click();
  await page.getByRole("menuitem",{name:"Edit stock item"}).click();
  await page.getByRole("dialog").getByLabel("Proposed selling price").fill("620");
  await page.getByRole("dialog").getByRole("button",{name:"Cancel"}).click();
  await page.getByRole("button",{name:"Stay on Page"}).click();
  await expect(page.getByRole("dialog").getByLabel("Proposed selling price")).toHaveValue("620");
  await page.getByRole("dialog").getByRole("button",{name:"Cancel"}).click();
  await page.getByRole("button",{name:/Discard/}).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByRole("link",{name:"Products directory"}).click();
  await expect(page).toHaveURL(/\/products$/);
  await page.goto("/products/new");
  await expect(page.getByRole("link",{name:"Products directory"})).toBeVisible();
  await shot(page,info,"15-right-aligned-back");
  expect(warnings).toEqual([]);
});

test("responsive contextual layouts retain contained scrolling and visible modal controls", async ({page}, info) => {
  test.skip(!process.env.INVENTORY_E2E || info.project.name !== "mobile", "Uses authenticated inventory fixtures.");
  test.setTimeout(120_000);
  await signIn(page);
  for (const theme of ["light","dark"]) {
    await page.evaluate(value => localStorage.setItem("theme",value),theme);
    for (const width of [320,390,768,1024,1440]) {
      await page.setViewportSize({width,height:740});
      await page.goto("/products/visual-inventory-1");
      await expect(page.locator("html")).toHaveClass(new RegExp(`\\b${theme}\\b`));
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      if (width === 768) await shot(page,info,`17-tablet-${theme}`);
      await page.getByRole("button",{name:"Manage Visual Item 01"}).click();
      await page.getByRole("menuitem",{name:"Edit stock item"}).click();
      await expect(page.getByRole("dialog").getByRole("button",{name:"Review changes"})).toBeInViewport();
      await shot(page,info,`${theme === "light" ? "16" : "18"}-${theme}-dialog-${width}`);
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toHaveCount(0);
    }
  }
  const context = await page.context().browser()!.newContext();
  try {
    const staff = await context.newPage();
    await signIn(staff,"STAFF");
    await staff.goto("/products/polish-washer");
    await expect(staff).toHaveURL(/\/dashboard/);
  } finally { await context.close(); }
});
