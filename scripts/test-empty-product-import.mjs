import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { copyFile, mkdir, unlink } from "node:fs/promises";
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
let container, db, server, browser, testConfig, proxy;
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
    await copyFile(resolve(cwd, "tsconfig.json"), path, constants.COPYFILE_EXCL);
    testConfig = path;
    env.ISDC_ISOLATED_RETURNS_REVIEW = "1";
  }
  const prisma = resolve(root, "node_modules/prisma/build/index.js");
  for (const operation of expected === 33 ? ["migrate", "generate"] : ["migrate"]) {
    execFileSync(process.execPath, [prisma, operation, ...(operation === "migrate" ? ["deploy"] : []), "--config", "prisma7.config.ts"],
      { cwd, env, stdio: "ignore", timeout: 120_000 });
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
  if (bulk) {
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
    await page.getByText("98 rows · 0 with errors", { exact: true }).waitFor();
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
        await page.getByLabel("Choose workbook").setInputFiles({ name: "commission-rates.xlsx",
          mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: Buffer.from(await updates.xlsx.writeBuffer()) });
        await page.getByRole("button", { name: "Validate & preview" }).click();
        await page.getByText("Proposed (LKR)", { exact: true }).waitFor();
        await page.screenshot({ path: resolve(evidence, "existing-catalogue-commission-preview.png"), animations: "disabled" });
        await page.getByRole("button", { name: "Review update" }).click();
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
      await page.getByText("98 rows · 0 with errors", { exact: true }).waitFor();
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
    await page.getByText("3 rows · 0 with errors", { exact: true }).waitFor();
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
    console.log(`PASS ${expected} migrations: actual template, dev server, empty catalog, read-only preview, new brands/categories, costs, explicit zero, atomic posting, duplicate prevention, buying price error.`);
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
  if (testConfig) await unlink(testConfig);
}
