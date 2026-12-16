import { expect, test } from "@playwright/test";
import ExcelJS from "exceljs";
import { createRequire } from "node:module";

const load = createRequire(process.cwd() + "/package.json");
const Zip = createRequire(load.resolve("exceljs"))("jszip");
const product = ["Product Name", "Brand", "Category", "Selling Price", "Opening Stock", "Low Stock Threshold"];
const receipt = ["Product Name", "Brand", "Received Quantity", "Reference or Notes"];
const productRow = ["Synthetic Upload", "", "", 12, 1, 0];
const receiptRow = ["Visual Item 01", "", 1, ""];

async function workbook(headers: string[], rows: ExcelJS.CellValue[][]) {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet("Inventory");
  sheet.addRow(headers);
  for (const row of rows) sheet.addRow(row);
  return Buffer.from(await book.xlsx.writeBuffer());
}

for (const kind of ["product", "receipt"]) {
  test(`rejects malformed ${kind} workbooks without committing`, async ({ page }, info) => {
    test.skip(!process.env.INVENTORY_E2E || info.project.name !== "desktop", "Runs in the isolated desktop inventory harness.");
    test.setTimeout(120_000);
    const stock = kind === "receipt";
    const headers = stock ? receipt : product;
    const row = stock ? receiptRow : productRow;
    await page.goto("/login");
    await page.getByLabel("Username", { exact: true }).fill(process.env.RETURNS_E2E_ADMIN!);
    await page.getByLabel("Password", { exact: true }).fill(process.env.RETURNS_E2E_PASSWORD!);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page).not.toHaveURL(/\/login/);
    await page.goto(stock ? "/products/import?kind=stock" : "/products/import");
    await page.waitForLoadState("networkidle");
    const validate = page.getByRole("button", { name: "Validate & preview" });
    const confirm = page.getByRole("button", { name: "Review and import" });
    async function upload(name: string, buffer: Buffer) {
      await page.locator('input[type="file"]').setInputFiles({ name, buffer, mimeType: "application/octet-stream" });
    }
    const valid = await workbook(headers, [row]);
    for (const [name, buffer, error] of [
      ["not-excel.csv", valid, /Choose an .xlsx workbook/],
      ["corrupted.xlsx", valid.subarray(0, 40), /malformed/],
      ["empty.xlsx", await workbook(headers, []), /no data rows/],
      ["missing.xlsx", await workbook(headers.slice(0, -1), [row.slice(0, -1)]), /supplied Excel template/],
      ["duplicate-header.xlsx", await workbook(headers.map((header, index) => index === 1 ? headers[0] : header), [row]), /supplied Excel template/],
      ["oversized.xlsx", Buffer.alloc(5 * 1024 * 1024 + 1), /at most 5 MB/],
      ["too-many-rows.xlsx", await workbook(headers, Array.from({ length: 2001 }, () => row)), /worksheet dimensions/],
    ] as const) {
      await test.step(name, async () => {
        await upload(name, buffer);
        await expect(page.getByRole("alert").filter({ hasText: error })).toBeVisible();
        await expect(validate).toHaveCount(0);
      });
    }
    for (const entry of ["xl/vbaProject.bin", "xl/externalLinks/externalLink1.xml", "../unsafe.xml", "oversized.xml"]) {
      await test.step(entry, async () => {
        const zip = await Zip.loadAsync(valid);
        zip.file(entry, entry === "oversized.xml" ? Buffer.alloc(40 * 1024 * 1024 + 1) : "synthetic", { createFolders: false });
        await upload("unsafe.xlsx", await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" }));
        await expect(page.getByRole("alert").filter({ hasText: /malformed or exceeds safe/ })).toBeVisible();
        await expect(validate).toHaveCount(0);
      });
    }
    const change = (index: number, value: ExcelJS.CellValue) => row.map((entry, i) => i === index ? value : entry);
    const quantity = stock ? 2 : 4;
    const cases: { name: string; rows: ExcelJS.CellValue[][]; error: RegExp }[] = [
      { name: "formula", rows: [change(quantity, { formula: "1+1", result: 2 })], error: /unsupported spreadsheet data or formula/i },
      { name: "invalid number", rows: [change(quantity, "many")], error: /valid whole quantity/ },
      { name: "fractional", rows: [change(quantity, 1.5)], error: /valid whole quantity/ },
      { name: "negative", rows: [change(quantity, -1)], error: /valid whole quantity/ },
      { name: "excessive", rows: [change(quantity, 2147483648)], error: /outside the supported range/ },
      { name: "duplicate rows", rows: [row, row], error: /Duplicate product and brand/ },
    ];
    if (stock) cases.push({ name: "inactive target", rows: [change(0, "Visual Item 22")], error: /inactive/ });
    else cases.push(
      { name: "precision", rows: [change(3, 2.345)], error: /at most two decimal places/ },
      { name: "existing identity", rows: [change(0, "visual  item 01")], error: /Product already exists/ },
      { name: "mixed identity", rows: [row, change(1, "Visual Brand A")], error: /Mixed or excessive product variants/ },
      { name: "conflicting categories", rows: [change(1, "Visual Brand A"), ["Synthetic Upload", "Visual Brand B", "Other", 12, 1, 0]], error: /Conflicting categories/ },
    );
    for (const { name, rows, error } of cases) {
      await test.step(name, async () => {
        await upload(name + ".xlsx", await workbook(headers, rows));
        await validate.click();
        await expect(page.getByRole("cell", { name: error }).first()).toBeVisible();
        await expect(confirm).toBeDisabled();
      });
    }
  });
}
