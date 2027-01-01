import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { copyFile, mkdir, readFile, unlink } from "node:fs/promises";
import { constants } from "node:fs";
import { resolve } from "node:path";
import { connect, createServer } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import bcrypt from "bcryptjs";
import ExcelJS from "exceljs";
import { Client } from "pg";
import { chromium } from "@playwright/test";

const cwd = resolve(process.argv[2] ?? ".");
const expected = Number(process.argv[3] ?? 33);
const mode = process.argv[4] ?? "normal";
const port = Number(process.argv[5] ?? 3456);
const root = process.cwd();
const tag = randomBytes(6).toString("hex");
const name = "isdc-empty-product-import-" + tag;
const database = "import_test_" + tag;
const password = randomBytes(24).toString("hex");
const origin = "http://127.0.0.1:" + port;
const docker = (...args) => execFileSync("docker", args, { encoding: "utf8", timeout: 60_000, windowsHide: true });
const tables = ["Product", "ProductBrand", "Brand", "ProductCategory", "InventoryMovement", "ImportJob", "InventoryCommand", "ProductPriceChange"];
let container, db, server, browser, testConfig, ownsTestConfig = false, proxy;
const sockets = new Set();
const bulk = mode === "bulk-baseline" || mode === "bulk";
try {
  container = docker("run", "--rm", "-d", "--name", name, "-p", "127.0.0.1::5432",
    "-e", "POSTGRES_USER=import_test", "-e", "POSTGRES_DB=" + database, "-e", "POSTGRES_PASSWORD=" + password, "postgres:16").trim();
  assert.match(container, /^[a-f0-9]{64}$/);
  const [identity] = JSON.parse(docker("inspect", container));
  assert.equal(identity.Name, "/" + name);
  assert.equal(identity.Config.Image, "postgres:16");
  const [binding] = identity.NetworkSettings.Ports["5432/tcp"];
  assert.equal(binding.HostIp, "127.0.0.1");
  const url = "postgresql://import_test:" + password + "@127.0.0.1:" + binding.HostPort + "/" + database;
  for (let i = 0; i < 30; i++) {
    const candidate = new Client({ connectionString: url, connectionTimeoutMillis: 1000 });
    try { await candidate.connect(); db = candidate; break; }
    catch { await candidate.end(); await delay(500); }
  }
  assert.ok(db);
  assert.deepEqual((await db.query(`SELECT current_database() AS db,current_user AS actor,
    current_setting('server_version_num')::int BETWEEN 160000 AND 169999 AS pg16`)).rows[0], { db: database, actor: "import_test", pg16: true });
  const env = { ...process.env, DATABASE_URL: url, AUTH_SECRET: randomBytes(32).toString("hex"),
    AUTH_TRUST_HOST: "true", REFUND_CASH_COMMANDS_ENABLED: "false", NODE_ENV: "development" };
  if (cwd === root) {
    const path = resolve(cwd, "tsconfig.isolated-returns-review.json");
    try {
      await copyFile(resolve(cwd, "tsconfig.json"), path, constants.COPYFILE_EXCL);
      testConfig = path;
      ownsTestConfig = true;
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
      const existing = JSON.parse(await readFile(path, "utf8"));
      assert.ok(existing.include?.includes(".next/isolated-returns-review/types/**/*.ts"),
        "the existing isolated Next config must target the disposable test build");
    }
    env.ISDC_ISOLATED_RETURNS_REVIEW = "1";
  }
  const prisma = resolve(root, "node_modules/prisma/build/index.js");
  for (const operation of expected === 33 ? ["migrate", "generate"] : ["migrate"]) {
    execFileSync(process.execPath, [prisma, operation, ...(operation === "migrate" ? ["deploy"] : []), "--config", "prisma7.config.ts"],
      { cwd, env, stdio: "ignore", timeout: 120_000 });
  }
  async function runCatalogDeletionTests() {
    const fixtures = {
      eligible: "delete_eligible_product",
      cancel: "delete_cancel_product",
      sale: "delete_sale_product",
      movement: "delete_movement_product",
      price: "delete_price_product",
      stock: "delete_stock_product",
      variantProduct: "delete_variant_product",
      variantBrand: "delete_variant_brand",
      linkedBrand: "delete_linked_brand",
      browseBrand: "delete_browse_brand",
      linkedCategory: "delete_linked_category",
      linkedCategoryProduct: "delete_category_product",
      rollback: "delete_rollback_product",
      concurrent: "delete_concurrent_product",
      concurrentCommand: "delete_concurrent_command",
      unusedCategory: "delete_unused_category",
    };
    const insertProduct = async (id, extra = {}) => {
      await db.query(`INSERT INTO "Product" (id,name,price,"stockQuantity","stockInitialized","inventoryCostKnown","knownInventoryCost","openingBaseline","buyingPrice","buyingReference", "categoryId","updatedAt")
        VALUES ($1,$2,100,$3,$4,$5,$6,$7,$8,$9,$10,now())`, [id, id, extra.stock ?? 0,
        extra.initialized ?? false, extra.costKnown ?? false, extra.cost ?? 0, extra.baseline ?? null,
        extra.buyingPrice ?? null, extra.buyingReference ?? null, extra.categoryId ?? null]);
    };
    const insertCommand = async (id, actorId = "import-test-admin") => {
      await db.query(`INSERT INTO "InventoryCommand" (id,"actorId",key,digest,kind,result)
        VALUES ($1,$2,$3,$4,'DELETE_TEST','{}'::jsonb)`, [id, actorId, randomBytes(16).toString("hex"), "a".repeat(64)]);
    };
    const detailPath = (kind, id) => kind === "PRODUCT" ? "/products/" + id
      : `/products/${kind === "BRAND" ? "brands" : "categories"}?record=${encodeURIComponent(id)}`;
    const openDelete = async (kind, id, name = id) => {
      await page.goto(detailPath(kind, id));
      const buttonName = kind === "PRODUCT" ? `Delete product: ${name}` : `Delete ${kind.toLowerCase()}: ${name}`;
      await page.getByRole("button", { name: buttonName, exact: true }).click();
      const dialog = page.getByRole("alertdialog");
      await dialog.waitFor();
      await dialog.getByText(name, { exact: true }).waitFor();
      await page.waitForFunction(() => {
        const text = document.querySelector('[role="alertdialog"]')?.textContent ?? "";
        return text.includes("No protected linked records were found") || text.includes("Deletion is blocked");
      });
      return dialog;
    };
    const confirm = async dialog => {
      const requestPromise = page.waitForRequest(request => request.method() === "POST" && Boolean(request.headers()["next-action"]));
      await dialog.getByRole("button", { name: "Delete Permanently", exact: true }).click();
      return requestPromise;
    };

    await insertProduct(fixtures.eligible);
    await insertProduct(fixtures.cancel);
    await insertProduct(fixtures.sale);
    await insertProduct(fixtures.movement);
    await insertProduct(fixtures.price);
    await insertProduct(fixtures.stock, { stock: 3, initialized: true });
    await insertProduct(fixtures.variantProduct);
    await db.query(`INSERT INTO "Brand" (id,name,"updatedAt") VALUES ($1,'Deletion variant brand',now()),($2,'Deletion linked brand',now()),($3,'Deletion browse brand',now())`,
      [fixtures.variantBrand, fixtures.linkedBrand, fixtures.browseBrand]);
    await db.query(`INSERT INTO "ProductBrand" (id,"productId","brandId",price,"updatedAt") VALUES ('delete_unused_variant',$1,$2,100,now()),('delete_linked_variant',$3,$4,100,now())`,
      [fixtures.variantProduct, fixtures.variantBrand, fixtures.eligible, fixtures.linkedBrand]);
    const linkedCategoryId = fixtures.linkedCategory;
    await db.query(`INSERT INTO "ProductCategory" (id,name,"updatedAt") VALUES ($1,'Deletion linked category',now())`, [linkedCategoryId]);
    await db.query(`INSERT INTO "ProductCategory" (id,name,"updatedAt") VALUES ($1,'Deletion unused category',now())`, [fixtures.unusedCategory]);
    await insertProduct(fixtures.linkedCategoryProduct, { categoryId: linkedCategoryId });
    await db.query(`INSERT INTO "ProductBrand" (id,"productId","brandId",price,"updatedAt")
      VALUES ('delete_blocked_brand_variant',$1,$2,100,now())`, [fixtures.linkedCategoryProduct, fixtures.linkedBrand]);
    await db.query("BEGIN");
    try {
      await db.query(`INSERT INTO "Customer" (id,"fullName",nic,mobile,address,"updatedAt")
        VALUES ('delete_test_customer','Deletion Test Customer','DEL-TEST-NIC','0770000001','Disposable test address',now())`);
      await db.query(`INSERT INTO "Sale" (id,"billNumber","customerId","totalAmount","updatedAt")
        VALUES ('delete_test_sale','DELETE-TEST-1','delete_test_customer',100,now())`);
      await db.query(`INSERT INTO "SaleItem" (id,"saleId","productId","productName",quantity,"unitPrice","lineTotal")
        VALUES ('delete_test_sale_item','delete_test_sale',$1,'Protected sale product',1,100,100)`, [fixtures.sale]);
      await db.query("COMMIT");
    } catch (error) {
      await db.query("ROLLBACK");
      throw error;
    }
    await db.query(`INSERT INTO "InventoryMovement" (id,"productId","productNameSnapshot",type,direction,quantity,"previousStock","resultingStock","actorUserId",reason,"originatingEventKey")
      VALUES ('delete_test_movement',$1,'Protected movement product','MANUAL_ADJUSTMENT','IN',1,0,1,'import-test-admin','Deletion safeguard test','delete-test-movement')`, [fixtures.movement]);
    await insertCommand("delete_test_price_command");
    await db.query(`INSERT INTO "ProductPriceChange" (id,"productId","commandId","newPrice")
      VALUES ('delete_test_price_history',$1,'delete_test_price_command',101)`, [fixtures.price]);

    const duplicateKeyWarnings = [];
    page.on("console", message => {
      if (/Encountered two children with the same key|unique.*key.*prop/i.test(message.text())) duplicateKeyWarnings.push(message.text());
    });
    page.on("pageerror", error => {
      if (/Encountered two children with the same key|unique.*key.*prop/i.test(error.message)) duplicateKeyWarnings.push(error.message);
    });
    const selectCycle = async (route, ids) => {
      await page.goto(route);
      const first = page.getByRole("checkbox", { name: `Select row ${ids[0]}`, exact: true });
      await first.check();
      await first.uncheck();
      await first.check();
      await page.getByRole("checkbox", { name: `Select row ${ids[1]}`, exact: true }).check();
      const region = page.getByRole("region", { name: "Selected record actions" });
      await region.getByText("2 selected", { exact: true }).waitFor();
      await region.getByRole("button", { name: "Clear all selected records" }).click();
      await region.waitFor({ state: "detached" });
    };
    await selectCycle("/products?q=delete_", [fixtures.eligible, fixtures.cancel]);
    await selectCycle("/products/brands?q=Deletion", [fixtures.variantBrand, fixtures.linkedBrand]);
    await selectCycle("/products/categories?q=Deletion", [fixtures.unusedCategory, fixtures.linkedCategory]);
    await page.goto(`/products/brands?record=${fixtures.browseBrand}`);
    await page.getByRole("button", { name: "Add Product", exact: true }).click();
    await page.getByRole("radio", { name: /Existing Product/ }).click();
    await page.locator("#brand-existing-product").click();
    await page.getByRole("option", { name: fixtures.eligible, exact: true }).waitFor();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Cancel", exact: true }).click();
    await page.goto("/products?q=delete_");
    await page.getByRole("button", { name: /^Filters/ }).click();
    await page.getByRole("button", { name: "Apply filters", exact: true }).click();
    await page.waitForFunction(() => !document.querySelector('[data-slot="popover-content"]'));
    assert.deepEqual(duplicateKeyWarnings, []);

    const cancelDialog = await openDelete("PRODUCT", fixtures.cancel);
    await cancelDialog.getByRole("button", { name: "Cancel", exact: true }).click();
    assert.equal((await db.query('SELECT count(*)::int AS n FROM "Product" WHERE id=$1', [fixtures.cancel])).rows[0].n, 1);
    assert.equal((await db.query(`SELECT count(*)::int AS n FROM "InventoryCommand" WHERE kind='PRODUCT_DELETE' AND reference=$1`, [fixtures.cancel])).rows[0].n, 0);

    const eligibleDialog = await openDelete("PRODUCT", fixtures.eligible);
    assert.equal(await eligibleDialog.getByRole("button", { name: "Delete Permanently" }).isDisabled(), false);
    const eligibleActionRequest = await confirm(eligibleDialog);
    await page.waitForURL(url => url.pathname === "/products");
    assert.equal((await db.query('SELECT count(*)::int AS n FROM "Product" WHERE id=$1', [fixtures.eligible])).rows[0].n, 0);
    assert.equal((await db.query('SELECT count(*)::int AS n FROM "ProductBrand" WHERE id=\'delete_linked_variant\'')).rows[0].n, 0);
    assert.equal((await db.query(`SELECT count(*)::int AS n FROM "AuditLog" WHERE "entityType"='Product' AND "entityId"=$1 AND action='PRODUCT_PERMANENTLY_DELETED'`, [fixtures.eligible])).rows[0].n, 1);
    assert.equal((await db.query(`SELECT count(*)::int AS n FROM "InventoryCommand" WHERE kind='PRODUCT_DELETE' AND reference=$1`, [fixtures.eligible])).rows[0].n, 1);
    const replayHeaders = Object.fromEntries(Object.entries(await eligibleActionRequest.allHeaders()).filter(([name]) =>
      ["accept", "content-type", "next-action", "next-router-state-tree", "origin", "rsc"].includes(name)));
    const replay = await page.request.post(eligibleActionRequest.url(), { headers: replayHeaders, data: eligibleActionRequest.postDataBuffer() });
    assert.equal(replay.status(), 200);
    assert.match(await replay.text(), /"replayed":true/);
    assert.equal((await db.query(`SELECT count(*)::int AS n FROM "AuditLog" WHERE "entityType"='Product' AND "entityId"=$1 AND action='PRODUCT_PERMANENTLY_DELETED'`, [fixtures.eligible])).rows[0].n, 1);

    await db.query(`INSERT INTO "Employee" (id,"fullName","updatedAt") VALUES ('import-test-employee','Deletion Test Staff',now())`);
    await db.query(`INSERT INTO "User" (id,username,"passwordHash",role,"employeeId","updatedAt")
      VALUES ('import-test-staff','import_test_staff',$1,'STAFF','import-test-employee',now())`, [await bcrypt.hash(loginPassword, 8)]);
    const staffContext = await browser.newContext({ baseURL: origin });
    const staffPage = await staffContext.newPage();
    await staffPage.goto("/login");
    await staffPage.getByText("Staff", { exact: true }).click();
    await staffPage.getByLabel("Username", { exact: true }).fill("import_test_staff");
    await staffPage.getByLabel("Password", { exact: true }).fill(loginPassword);
    await staffPage.getByRole("button", { name: "Sign in" }).click();
    await staffPage.waitForURL(url => url.pathname !== "/login");
    const staffDelete = await staffPage.request.post(eligibleActionRequest.url(), {
      headers: replayHeaders,
      data: eligibleActionRequest.postDataBuffer(),
    });
    assert.equal(staffDelete.status(), 200);
    assert.match(await staffDelete.text(), /Administrator access is required/);
    await staffContext.close();

    for (const [id, phrase] of [
      [fixtures.sale, /sale item/], [fixtures.movement, /stock movement/], [fixtures.price, /price-history/],
      [fixtures.stock, /Stock remains on hand/],
    ]) {
      const blocked = await openDelete("PRODUCT", id);
      assert.match(await blocked.textContent(), phrase);
      assert.equal(await blocked.getByRole("button", { name: "Delete Permanently" }).isDisabled(), true);
      await blocked.getByRole("button", { name: "Cancel", exact: true }).click();
      assert.equal((await db.query('SELECT count(*)::int AS n FROM "Product" WHERE id=$1', [id])).rows[0].n, 1);
    }
    const safeVariantProduct = await openDelete("PRODUCT", fixtures.variantProduct);
    await confirm(safeVariantProduct);
    await page.waitForURL(url => url.pathname === "/products");
    assert.equal((await db.query('SELECT count(*)::int AS n FROM "ProductBrand" WHERE id=\'delete_unused_variant\'')).rows[0].n, 0);
    const blockedBrand = await openDelete("BRAND", fixtures.linkedBrand, "Deletion linked brand");
    assert.match(await blockedBrand.textContent(), /product variant/);
    await blockedBrand.getByRole("button", { name: "Cancel", exact: true }).click();
    const blockedCategory = await openDelete("CATEGORY", fixtures.linkedCategory, "Deletion linked category");
    assert.match(await blockedCategory.textContent(), /product\(s\) are assigned/);
    await blockedCategory.getByRole("button", { name: "Cancel", exact: true }).click();

    const safeBrand = await openDelete("BRAND", fixtures.variantBrand, "Deletion variant brand");
    const brandRequest = await confirm(safeBrand);
    await page.waitForURL(url => url.pathname === "/products/brands" && !url.searchParams.has("record"));
    assert.equal((await db.query('SELECT count(*)::int AS n FROM "Brand" WHERE id=$1', [fixtures.variantBrand])).rows[0].n, 0);
    assert.ok(brandRequest.postDataBuffer());
    const categoryDialog = await openDelete("CATEGORY", fixtures.unusedCategory, "Deletion unused category");
    await confirm(categoryDialog);
    await page.waitForURL(url => url.pathname === "/products/categories" && !url.searchParams.has("record"));
    assert.equal((await db.query('SELECT count(*)::int AS n FROM "ProductCategory" WHERE id=$1', [fixtures.unusedCategory])).rows[0].n, 0);

    await insertProduct(fixtures.rollback);
    await db.query(`CREATE FUNCTION fail_product_delete_test() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'Synthetic deletion failure'; END $$;
      CREATE TRIGGER fail_product_delete_test BEFORE DELETE ON "Product" FOR EACH ROW EXECUTE FUNCTION fail_product_delete_test();`);
    const rollbackDialog = await openDelete("PRODUCT", fixtures.rollback);
    await confirm(rollbackDialog);
    await rollbackDialog.getByText(/Could not confirm the operation/).waitFor();
    assert.equal((await db.query('SELECT count(*)::int AS n FROM "Product" WHERE id=$1', [fixtures.rollback])).rows[0].n, 1);
    assert.equal((await db.query('SELECT count(*)::int AS n FROM "ProductBrand" WHERE "productId"=$1', [fixtures.rollback])).rows[0].n, 0);
    assert.equal((await db.query(`SELECT count(*)::int AS n FROM "InventoryCommand" WHERE kind='PRODUCT_DELETE' AND reference=$1`, [fixtures.rollback])).rows[0].n, 0);
    await db.query(`DROP TRIGGER fail_product_delete_test ON "Product"; DROP FUNCTION fail_product_delete_test();`);

    await insertProduct(fixtures.concurrent);
    await insertCommand(fixtures.concurrentCommand);
    const blocker = new Client({ connectionString: url });
    await blocker.connect();
    await blocker.query("BEGIN");
    await blocker.query('SELECT id FROM "Product" WHERE id=$1 FOR KEY SHARE', [fixtures.concurrent]);
    await blocker.query(`INSERT INTO "ProductPriceChange" (id,"productId","commandId","newPrice") VALUES ('delete_concurrent_price',$1,$2,101)`,
      [fixtures.concurrent, fixtures.concurrentCommand]);
    const concurrentDialog = await openDelete("PRODUCT", fixtures.concurrent);
    const concurrentRequestPromise = page.waitForRequest(request => request.method() === "POST" && Boolean(request.headers()["next-action"]));
    await concurrentDialog.getByRole("button", { name: "Delete Permanently" }).click();
    const concurrentRequest = await concurrentRequestPromise;
    let locked = false;
    for (let attempt = 0; attempt < 300 && !locked; attempt++) {
      locked = Boolean((await db.query(`SELECT 1 FROM pg_stat_activity WHERE datname=current_database()
        AND wait_event_type='Lock' AND query ILIKE '%FOR UPDATE%' LIMIT 1`)).rowCount);
      if (!locked) await delay(20);
    }
    assert.equal(locked, true, "deletion must wait for an in-flight dependent reference transaction");
    await blocker.query("COMMIT");
    await blocker.end();
    await concurrentDialog.getByText(/price-history|protected record was linked/i).waitFor();
    assert.ok(concurrentRequest.postDataBuffer());
    assert.equal((await db.query('SELECT count(*)::int AS n FROM "Product" WHERE id=$1', [fixtures.concurrent])).rows[0].n, 1);
    assert.equal((await db.query('SELECT count(*)::int AS n FROM "ProductPriceChange" WHERE id=\'delete_concurrent_price\'')).rows[0].n, 1);

    const evidence = await db.query(`SELECT
      (SELECT count(*)::int FROM "SaleItem" WHERE id='delete_test_sale_item') AS sale,
      (SELECT count(*)::int FROM "InventoryMovement" WHERE id='delete_test_movement') AS movement,
      (SELECT count(*)::int FROM "ProductPriceChange" WHERE id IN ('delete_test_price_history','delete_concurrent_price')) AS prices`);
    assert.deepEqual(evidence.rows[0], { sale: 1, movement: 1, prices: 2 });
    console.log("PASS catalogue deletion: eligible product and unused variant, safe brand/category removal, cancel, idempotent replay, staff denial, sale/movement/price/stock and taxonomy blocks, atomic rollback, concurrent dependent history, and evidence preservation.");
  }
  if (bulk) {
    proxy = createServer(client => {
      const databaseSocket = connect({ host: "127.0.0.1", port: Number(binding.HostPort) });
      for (const socket of [client, databaseSocket]) {
        sockets.add(socket);
        socket.setNoDelay(true);
        socket.on("error", () => { client.destroy(); databaseSocket.destroy(); });
        socket.on("close", () => { sockets.delete(socket); client.destroy(); databaseSocket.destroy(); });
      }
      // Preserve protocol byte order and add 45 ms in each direction without changing query semantics.
      client.on("data", chunk => setTimeout(() => databaseSocket.write(chunk), 45));
      databaseSocket.on("data", chunk => setTimeout(() => client.write(chunk), 45));
    });
    await new Promise((resolve, reject) => proxy.once("error", reject).listen(0, "127.0.0.1", resolve));
    const appUrl = new URL(url);
    appUrl.port = String(proxy.address().port);
    env.DATABASE_URL = appUrl.toString();
  }
  const counts = async () => (await db.query("SELECT " + tables.map(table => `(SELECT count(*)::int FROM "${table}") AS "${table}"`).join(","))).rows[0];
  const empty = Object.fromEntries(tables.map(table => [table, 0]));
  assert.deepEqual(await counts(), empty);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM "_prisma_migrations" WHERE finished_at IS NOT NULL')).rows[0].n, expected);
  const loginPassword = randomBytes(16).toString("hex");
  await db.query(`INSERT INTO "User"(id,username,"passwordHash",role,"updatedAt")
    VALUES ('import-test-admin','import_test_admin',$1,'ADMIN',now())`, [await bcrypt.hash(loginPassword, 8)]);
  server = spawn(process.execPath, [resolve(root, "node_modules/next/dist/bin/next"), "dev", "-H", "127.0.0.1", "-p", String(port)],
    { cwd, env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true, detached: process.platform !== "win32" });
  const diagnostics = [];
  for (const stream of [server.stdout, server.stderr]) stream.on("data", buffer => {
    const text = buffer.toString();
    if (/body.exceed|body size|HTTP 413/i.test(text)) diagnostics.push("server action body limit");
    const expired = text.match(/(?:Transaction already closed: )?A (?:query|commit) cannot be executed on an expired transaction\. The timeout for this transaction was \d+ ms, however \d+ ms passed since the start of the transaction\.\s*Consider increasing the interactive transaction timeout or doing less work in the transaction\./i)?.[0];
    if (expired) { diagnostics.push(expired); console.log(expired); }
    if (/Fatal|panic|Error:/i.test(text)) console.log(text.replace(/postgres(?:ql)?:\/\/\S+/g, "[redacted]").slice(0, 500));
  });
  let ready = false;
  for (let i = 0; i < 40 && !ready; i++) {
    try { ready = (await fetch(origin + "/login", { signal: AbortSignal.timeout(5000) })).ok; } catch {}
    if (!ready) await delay(500);
  }
  assert.ok(ready);
  browser = await chromium.launch({ channel: "chrome" });
  const page = await browser.newPage({ baseURL: origin });
  page.setDefaultTimeout(15000);
  await page.goto("/login");
  await page.getByLabel("Username", { exact: true }).fill("import_test_admin");
  await page.getByLabel("Password", { exact: true }).fill(loginPassword);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL(url => url.pathname !== "/login");
  const template = await page.request.get("/products/export?scope=template");
  assert.equal(template.status(), 200);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(await template.body());
  const sheet = workbook.getWorksheet("Inventory");
  sheet.getRow(2).values = ["Import Chair", "", "Living Room", 125, 200, 4, 1];
  sheet.getRow(3).values = ["Import Washer", "North", "Laundry", 800, 1200, 2, 1];
  sheet.getRow(4).values = ["Import Washer", "South", "Laundry", 850, 1250, 0, 1];
  const upload = async () => {
    await page.goto("/products/import");
    await page.getByRole("button", { name: "Choose file" }).waitFor();
    await page.waitForLoadState("networkidle");
    await page.locator('input[type="file"]').setInputFiles({ name: "synthetic.xlsx",
      mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: Buffer.from(await workbook.xlsx.writeBuffer()) });
  };
  const validate = async () => {
    try { await page.getByRole("button", { name: "Validate & preview" }).click(); }
    catch (error) {
      console.log("Workbook UI alerts:", await page.getByRole("alert").allTextContents());
      throw error;
    }
  };
  if (mode === "catalog-deletion") {
    await runCatalogDeletionTests();
  } else if (bulk) {
    const catalogue = starting => {
      for (let index = 0; index < 98; index++) {
        const productIndex = index < 42 ? index : 42 + Math.floor((index - 42) / 2);
        const brand = index < 42 ? "" : index % 2 ? "South" : "North";
        const deferred = expected !== 33 && index === 0;
        sheet.getRow(index + 2).values = [starting + productIndex, brand, "Category " + (productIndex % 8),
          deferred ? "" : 125, 230, deferred ? "" : index % 3, 1,
          ...(expected >= 36 ? [index === 0 ? "" : index % 2 ? "0" : "20.01"] : [])];
      }
    };
    const confirm = async () => {
      await page.getByRole("button", { name: "Review and import" }).click();
      const request = page.waitForRequest(request => request.method() === "POST" && new URL(request.url()).pathname === "/products/import");
      const start = performance.now();
      await page.getByRole("alertdialog").getByRole("button", { name: "Confirm import" }).click();
      return { request: await request, start };
    };
    catalogue("Bulk product ");
    await upload();
    await validate();
    await page.getByText("Rows checked", { exact: true }).waitFor();
    assert.equal(await page.locator("dt").filter({ hasText: "Rows checked" }).locator("xpath=following-sibling::dd[1]").textContent(), "98");
    assert.equal(await page.locator("dt").filter({ hasText: "Rows with errors" }).locator("xpath=following-sibling::dd[1]").textContent(), "0");
    const evidence = resolve(root, "test-results", "employee-commission-workbook");
    if (expected >= 38) {
      await mkdir(evidence, { recursive: true });
      await page.screenshot({ path: resolve(evidence, "product-import-preview.png"), animations: "disabled" });
    }
    assert.deepEqual(await counts(), empty);
    const first = await confirm();
    if (mode === "bulk-baseline") {
      await page.getByText(/Could not confirm the operation|did not confirm the import in time/).waitFor({ timeout: 60_000 });
      assert.ok(diagnostics.some(line => line.includes("timeout for this transaction was 30000 ms")));
      assert.deepEqual(await counts(), empty);
      console.log("PASS sequential 98-row import expired with full rollback after " + Math.round(performance.now() - first.start) + " ms.");
    } else {
      await page.getByText("Import committed", { exact: true }).waitFor({ timeout: 60_000 });
      const elapsed = Math.round(performance.now() - first.start);
      assert.ok(elapsed < 30_000, "Optimized import should finish inside the original deadline.");
      const posted = await counts();
      assert.deepEqual(posted, { Product: 70, ProductBrand: 56, Brand: 2, ProductCategory: 8, InventoryMovement: 65, ImportJob: 0,
        InventoryCommand: 1, ProductPriceChange: 195 });
      console.log("PASS product import: 98 synthetic rows at 90 ms simulated RTT. Confirmation " + elapsed + " ms.");
      const deferred = (await db.query('SELECT "stockInitialized","inventoryCostKnown","buyingReference" FROM "Product" WHERE name=$1', ["Bulk product 0"])).rows[0];
      assert.deepEqual(deferred, { stockInitialized: false, inventoryCostKnown: false, buyingReference: null });
      const stock = (await db.query(`SELECT sum(quantity)::int AS units,sum("movementCost")::text AS cost
        FROM "InventoryMovement" WHERE type='OPENING_STOCK'`)).rows[0];
      assert.deepEqual(stock, { units: 97, cost: "12125.00" });
      if (expected >= 35) {
        const names = await db.query('SELECT name FROM "Product" ORDER BY "registrationOrder"');
        assert.deepEqual(names.rows.map(row => row.name), Array.from({ length: 70 }, (_, i) => "Bulk product " + i));
      }
      if (expected >= 36) {
        const commission = await db.query(`SELECT "salesCommission"::text AS amount FROM "Product"
          WHERE name IN ('Bulk product 0','Bulk product 1','Bulk product 2') ORDER BY name`);
        assert.deepEqual(commission.rows.map(row => row.amount), [null, "0.00", "20.01"]);
        const variants = await db.query(`SELECT v."salesCommission"::text AS amount FROM "ProductBrand" v
          JOIN "Product" p ON p.id=v."productId" JOIN "Brand" b ON b.id=v."brandId"
          WHERE p.name='Bulk product 42' ORDER BY b.name`);
        assert.deepEqual(variants.rows.map(row => row.amount), ["20.01", "0.00"]);
      }
      const replay = await page.request.post("/products/import", {
        headers: Object.fromEntries(Object.entries(await first.request.allHeaders()).filter(([name]) =>
          ["accept", "content-type", "next-action", "next-router-state-tree", "origin"].includes(name))),
        data: first.request.postDataBuffer(),
      });
      assert.equal(replay.status(), 200);
      assert.match(await replay.text(), /"replayed":true/);
      assert.deepEqual(await counts(), posted);
      if (expected >= 38) {
        const updateTemplate = await page.request.get("/sales/product-commissions/workbook/template");
        assert.equal(updateTemplate.status(), 200);
        const updates = new ExcelJS.Workbook();
        await updates.xlsx.load(await updateTemplate.body());
        const commissionSheet = updates.getWorksheet("Commissions");
        for (let index = 0; index < 98; index++) {
          const productIndex = index < 42 ? index : 42 + Math.floor((index - 42) / 2);
          commissionSheet.addRow(["Bulk product " + productIndex, index < 42 ? "" : index % 2 ? "South" : "North",
            index % 2 ? "15.00" : "30.00"]);
        }
        await page.goto("/sales/product-commissions/workbook");
        await page.locator('input[type="file"]').setInputFiles({ name: "commission-rates.xlsx",
          mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: Buffer.from(await updates.xlsx.writeBuffer()) });
        await page.getByRole("button", { name: "Validate & preview" }).click();
        await page.getByRole("columnheader", { name: "Proposed commission", exact: true }).waitFor();
        await page.screenshot({ path: resolve(evidence, "existing-catalogue-commission-preview.png"), animations: "disabled" });
        await page.getByRole("button", { name: "Confirm update", exact: true }).click();
        const updateStart = performance.now();
        await page.getByRole("alertdialog").getByRole("button", { name: "Confirm update" }).click();
        await page.getByText("Updated 98 commission rates.", { exact: true }).waitFor({ timeout: 30_000 });
        const after = { ...posted, InventoryCommand: posted.InventoryCommand + 1 };
        assert.deepEqual(await counts(), after);
        const updatedStock = (await db.query(`SELECT sum(quantity)::int AS units,sum("movementCost")::text AS cost
          FROM "InventoryMovement" WHERE type='OPENING_STOCK'`)).rows[0];
        assert.deepEqual(updatedStock, stock);
        console.log("PASS commission-only 98-row update at 90 ms simulated RTT. Confirmation " + Math.round(performance.now() - updateStart) + " ms.");
        await page.goto("/sales/product-commissions/workbook/history");
        await page.getByText("commission-rates.xlsx", { exact: true }).waitFor();
        await page.screenshot({ path: resolve(evidence, "catalogue-commission-update-history.png"), animations: "disabled" });
        await page.goto("/products?q=Bulk+product");
        await page.getByRole("columnheader", { name: "Commission / unit" }).waitFor();
        await page.screenshot({ path: resolve(evidence, "products-commission-column.png"), animations: "disabled" });
        await page.goto("/products/new");
        await page.getByText("Sales commission per unit (LKR)", { exact: true }).waitFor();
        await page.screenshot({ path: resolve(evidence, "product-registration-commission.png"), animations: "disabled" });
        await page.goto("/sales/product-commissions?q=Bulk+product+42");
        await page.getByRole("button", { name: "North · LKR 30.00" }).click();
        await page.getByRole("dialog").waitFor();
        await page.screenshot({ path: resolve(evidence, "brand-commission-edit.png"), animations: "disabled" });
      }
      const rollbackBaseline = await counts();

      await db.query(`CREATE FUNCTION fail_bulk_import_test() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN RAISE EXCEPTION 'Synthetic failure after bulk writes' USING ERRCODE='23514'; END $$;
        CREATE TRIGGER fail_bulk_import_test BEFORE INSERT ON "InventoryCommand" FOR EACH ROW EXECUTE FUNCTION fail_bulk_import_test();`);
      catalogue("Rollback product ");
      await upload();
      await validate();
      await page.getByText("Rows checked", { exact: true }).waitFor();
      assert.equal(await page.locator("dt").filter({ hasText: "Rows checked" }).locator("xpath=following-sibling::dd[1]").textContent(), "98");
      assert.equal(await page.locator("dt").filter({ hasText: "Rows with errors" }).locator("xpath=following-sibling::dd[1]").textContent(), "0");
      await confirm();
      await page.getByText(/Could not confirm the operation/).waitFor({ timeout: 30_000 });
      assert.deepEqual(await counts(), rollbackBaseline);
      console.log("PASS optimized 98-row import at 90 ms simulated RTT, exact counts and deferred state, idempotent replay, late-failure rollback. Confirmation " + elapsed + " ms.");
    }
  } else if (mode === "payload-baseline" || mode === "payload-guarded") {
    for (let index = 2; index <= 1801; index++) {
      sheet.getRow(index).values = Array.from({ length: 7 }, () => "x".repeat(800));
    }
    await upload();
    if (mode === "payload-baseline") {
      const statuses = [];
      page.on("response", result => {
        if (result.request().method() === "POST" && new URL(result.url()).pathname === "/products/import") statuses.push(result.status());
      });
      await validate();
      await page.getByText("Unable to validate the workbook.", { exact: true }).waitFor();
      assert.ok(diagnostics.includes("server action body limit"));
      assert.ok(statuses.every(status => status >= 400));
      console.log("PASS reproduced the original generic message for an oversized decoded worksheet. Server body limit logged. Browser status: " +
        (statuses.join(", ") || "connection ended before a response."));
    } else {
      await page.getByText(/worksheet is too large to preview after extraction/).waitFor();
      assert.equal(await page.getByRole("button", { name: "Validate & preview" }).count(), 0);
      console.log("PASS oversized decoded worksheet rejected before calling the server action.");
    }
    assert.deepEqual(await counts(), empty);
  } else {
    await upload();
    await validate();
    const checkedRows = page.getByText("Rows checked", { exact: true }).locator("xpath=..");
    await checkedRows.getByText("3", { exact: true }).waitFor();
    const readyRows = page.getByText("Ready to import", { exact: true }).locator("xpath=..");
    await readyRows.getByText("3", { exact: true }).waitFor();
    const errorRows = page.getByText("Rows with errors", { exact: true }).locator("xpath=..");
    await errorRows.getByText("0", { exact: true }).waitFor();
    await page.getByText(/New brand.*New category/).first().waitFor();
    assert.deepEqual(await counts(), empty);
    await page.getByRole("button", { name: "Review and import" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Confirm import" }).click();
    await page.getByText("Import committed", { exact: true }).waitFor();
    const posted = await counts();
    assert.deepEqual(posted, { Product: 2, ProductBrand: 2, Brand: 2, ProductCategory: 2, InventoryMovement: 2, ImportJob: 0,
      InventoryCommand: 1, ProductPriceChange: 6 });
    const cost = await db.query(`SELECT name AS item,"stockQuantity" AS stock,"knownInventoryCost"::text AS cost FROM "Product" WHERE name='Import Chair'
      UNION ALL SELECT b.name,p."stockQuantity",p."knownInventoryCost"::text FROM "ProductBrand" p JOIN "Brand" b ON b.id=p."brandId" ORDER BY 1`);
    assert.deepEqual(cost.rows, [{ item: "Import Chair", stock: 4, cost: "500.00" }, { item: "North", stock: 2, cost: "1600.00" },
      { item: "South", stock: 0, cost: "0.00" }]);
    await upload();
    await validate();
    await page.getByText(/Product already exists/).first().waitFor();
    assert.deepEqual(await counts(), posted);
    sheet.getRow(2).values = ["Synthetic invalid", "", "", 0, 200, 4, 1];
    if (expected > 33) {
      sheet.getRow(3).values = ["Invalid selling price", "", "", 100, -50, 4, 1];
      sheet.getRow(4).values = ["Invalid stock", "", "", 100, 200, "2.5", 1];
      sheet.getRow(5).values = ["Mixed structure", "", "", 100, 200, 0, 1];
      sheet.getRow(6).values = ["Mixed structure", "Synthetic brand", "", 100, 200, 0, 1];
      sheet.getRow(7).values = ["Duplicate variant", "Synthetic brand", "", 100, 200, 0, 1];
      sheet.getRow(8).values = ["Duplicate variant", "Synthetic brand", "", 100, 200, 0, 1];
      sheet.getRow(9).values = ["", "", "", 100, 200, 0, 1];
      sheet.getRow(10).values = ["Formula example", "", "", 100, { formula: "1+1", result: 2 }, 0, 1];
    }
    await upload();
    await validate();
    await page.getByText(/positive buying price|leave blank if the actual price is unknown/i).waitFor();
    if (expected > 33) {
      for (const [index, description] of [
        [3, /Selling Price:/], [4, /Opening Stock:/], [5, /Brand: use one unbranded row/],
        [7, /duplicate combination on row 8/], [9, /Product Name:/], [10, /Formulas are unsupported/],
      ]) {
        await page.getByRole("row").filter({ has: page.getByRole("cell", { name: String(index), exact: true }) })
          .getByText(description).waitFor();
      }
    }
    assert.deepEqual(await counts(), posted);
    await page.goto("/products/stock");
    const stockPicker = page.locator("#inventory-search");
    await stockPicker.click();
    const browsedStockItem = page.getByRole("option").filter({ hasText: "Import Chair" }).first();
    await browsedStockItem.waitFor();
    await browsedStockItem.click();
    await page.getByText("Selected inventory item").waitFor();
    assert.match(await page.locator("body").innerText(), /Import Chair/);
    await page.getByRole("button", { name: "Change item" }).click();
    await stockPicker.click();
    const stockSearch = page.getByRole("combobox", { name: "Search products and brands" });
    await stockSearch.fill("Import Washer");
    const searchedVariant = page.getByRole("option").filter({ hasText: "Import Washer" }).first();
    await searchedVariant.waitFor();
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await page.getByText("Selected inventory item").waitFor();
    assert.match(await page.locator("#stock-quantity").count().then(() => page.locator("body").innerText()), /Import Washer/);

    await page.goto("/products?direction=oldest&page=1");
    await page.getByRole("link", { name: "Add Product" }).click();
    const formPane = page.locator("[data-product-form-scroll]");
    const summaryPane = page.locator("[data-product-summary-scroll]");
    const checkRegistrationLayout = async () => {
      await formPane.waitFor();
      await summaryPane.waitFor();
      const formBox = await formPane.boundingBox();
      const summaryBox = await summaryPane.boundingBox();
      assert.ok(formBox && summaryBox);
      assert.ok(Math.abs(formBox.y - summaryBox.y) <= 1, `form top ${formBox.y} should align with summary top ${summaryBox.y}`);
      assert.ok(summaryBox.height <= formBox.height, `summary should fit its content instead of stretching to the form height (${summaryBox.height} > ${formBox.height})`);
      assert.equal(await page.getByRole("navigation", { name: "Inventory views" }).getByRole("link").count(), 5);
      const nav = page.getByRole("navigation", { name: "Inventory views" });
      const navTop = (await nav.boundingBox()).y;
      const summaryTop = summaryBox.y;
      const scrollState = await formPane.evaluate(element => {
        element.scrollTop = element.scrollHeight;
        return { top: element.scrollTop, client: element.clientHeight, height: element.scrollHeight };
      });
      if (scrollState.height > scrollState.client) assert.ok(scrollState.top > 0, "registration form should scroll independently on desktop");
      assert.equal((await nav.boundingBox()).y, navTop, "Products tabs must remain fixed while the form scrolls");
      assert.equal((await summaryPane.boundingBox()).y, summaryTop, "Registration summary must remain stationary while the form scrolls");
    };
    await checkRegistrationLayout();
    const productStructure = page.getByRole("radiogroup", { name: "Product structure" });
    await productStructure.getByText("With Brands").click();
    await checkRegistrationLayout();
    await productStructure.getByText("Without Brands").click();
    await checkRegistrationLayout();
    await page.reload();
    await checkRegistrationLayout();
    await page.getByRole("link", { name: "Products directory" }).click();
    await page.getByRole("link", { name: "Add Product" }).click();
    await checkRegistrationLayout();

    await page.goto("/products/stock?mode=adjust");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.locator("#inventory-date").click();
    const calendar = page.locator('[data-slot="calendar"]');
    await calendar.waitFor();
    await page.waitForFunction(() => {
      const element = document.querySelector('[data-slot="calendar"]');
      if (!element) return false;
      const width = Number.parseFloat(getComputedStyle(element).width);
      return Math.abs(element.getBoundingClientRect().width - width) < 1;
    });
    const calendarStart = await calendar.boundingBox();
    assert.ok(calendarStart);
    assert.equal(await calendar.locator(".rdp-week").count(), 6, "calendar should reserve six weeks");
    const previousMonth = page.getByRole("button", { name: "Go to the Previous Month" });
    for (let month = 0; month < 11; month++) {
      await previousMonth.click();
      const box = await calendar.boundingBox();
      assert.ok(box);
      assert.ok(Math.abs(box.width - calendarStart.width) <= 1, `calendar width should not jump between months (${calendarStart.width} to ${box.width}, step ${month})`);
      assert.ok(Math.abs(box.height - calendarStart.height) <= 2, `calendar height should remain fixed between months (${calendarStart.height} to ${box.height}, step ${month})`);
      assert.equal(await calendar.locator(".rdp-week").count(), 6);
    }
    await page.keyboard.press("Escape");

    await page.goto("/products?q=Modal");
    const importMenu = page.getByRole("button", { name: "Import" });
    await importMenu.click();
    await page.getByRole("menuitem", { name: "Import products", exact: true }).click();
    const productImportDialog = page.getByRole("dialog");
    await productImportDialog.getByRole("heading", { name: "Import Products" }).waitFor();
    await productImportDialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await page.waitForURL(url => url.pathname === "/products" && url.searchParams.get("q") === "Modal");
    await productImportDialog.waitFor({ state: "detached" });

    await page.getByRole("button", { name: "Import" }).click();
    await page.getByRole("menu").waitFor();
    await page.getByRole("menuitem", { name: "Import products", exact: true }).click();
    const modalTemplateResponse = await page.request.get("/products/export?scope=template");
    const modalWorkbook = new ExcelJS.Workbook();
    await modalWorkbook.xlsx.load(await modalTemplateResponse.body());
    const modalSheet = modalWorkbook.getWorksheet("Inventory");
    modalSheet.getRow(2).values = ["Modal Product", "", "Modal Category", 800, 1200, 1, 1, ""];
    for (let row = 3; row < 12; row++) modalSheet.getRow(row).values = [];
    await productImportDialog.locator('input[type="file"]').setInputFiles({
      name: "modal-products.xlsx",
      mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      buffer: Buffer.from(await modalWorkbook.xlsx.writeBuffer()),
    });
    await productImportDialog.getByRole("button", { name: "Validate & preview" }).click();
    await productImportDialog.getByText("Rows checked", { exact: true }).waitFor();
    await productImportDialog.getByRole("button", { name: "Review and import" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Confirm import" }).click();
    await productImportDialog.getByRole("heading", { name: "Import completed" }).waitFor();
    assert.match(await productImportDialog.innerText(), /Products\s+1/);
    assert.equal(await productImportDialog.locator('input[type="file"]').count(), 0, "completed import should hide the workbook upload interface");
    assert.equal(await productImportDialog.locator("table").count(), 0, "completed import should hide the preview table");
    await productImportDialog.getByRole("button", { name: "Import Another" }).click();
    await productImportDialog.getByRole("heading", { name: "Select workbook" }).waitFor();
    assert.equal(await productImportDialog.locator('input[type="file"]').count(), 1);
    await productImportDialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await page.waitForURL(url => url.pathname === "/products" && url.searchParams.get("q") === "Modal");
    await productImportDialog.waitFor({ state: "detached" });
    await page.getByRole("link", { name: "Modal Product", exact: true }).waitFor();

    await page.getByRole("button", { name: "Import" }).click();
    await page.getByRole("menuitem", { name: "Import stock receipts", exact: true }).click();
    const receiptImportDialog = page.getByRole("dialog");
    await receiptImportDialog.getByRole("heading", { name: "Import Stock Receipts" }).waitFor();
    const receiptTemplateResponse = await page.request.get("/products/export?scope=template&kind=STOCK_IMPORT");
    const receiptWorkbook = new ExcelJS.Workbook();
    await receiptWorkbook.xlsx.load(await receiptTemplateResponse.body());
    receiptWorkbook.getWorksheet("Inventory").getRow(2).values = ["Modal Product", "", 2, 850, "", "Synthetic modal receipt"];
    await receiptImportDialog.locator('input[type="file"]').setInputFiles({
      name: "modal-receipt.xlsx",
      mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      buffer: Buffer.from(await receiptWorkbook.xlsx.writeBuffer()),
    });
    await receiptImportDialog.getByRole("button", { name: "Validate & preview" }).click();
    await receiptImportDialog.getByText("Rows checked", { exact: true }).waitFor();
    await receiptImportDialog.getByRole("button", { name: "Review and import" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Confirm import" }).click();
    await receiptImportDialog.getByRole("heading", { name: "Import completed" }).waitFor();
    assert.match(await receiptImportDialog.innerText(), /Received units\s+2/);
    assert.equal(await receiptImportDialog.locator('input[type="file"]').count(), 0);
    assert.equal(await receiptImportDialog.locator("table").count(), 0);
    await receiptImportDialog.getByRole("button", { name: "Done", exact: true }).click();
    await page.waitForURL(url => url.pathname === "/products" && url.searchParams.get("q") === "Modal");
    console.log(`PASS ${expected} migrations: product registration and workbook preview/import plus stock-item browsing, searching, selection, and keyboard navigation.`);
  }
} finally {
  await browser?.close();
  if (server?.pid && server.exitCode === null) {
    if (process.platform === "win32") {
      try { execFileSync("taskkill.exe", ["/PID", String(server.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true }); } catch {}
    } else {
      try { process.kill(-server.pid, "SIGTERM"); } catch {}
    }
  }
  await db?.end();
  for (const socket of sockets) socket.destroy();
  if (proxy) await new Promise(resolve => proxy.close(resolve));
  if (container && /^[a-f0-9]{64}$/.test(container)) docker("stop", container);
  if (ownsTestConfig) await unlink(testConfig);
}
