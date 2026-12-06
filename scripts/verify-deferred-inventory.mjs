import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import ExcelJS from "exceljs";

export async function verifyDeferredInventory({ db, admin, staff, inventory, catalogue, prepareSale, readSale, request, restoreExample, overlapWrites }) {
  const day = "2024-02-01";
  const one = async (sql, params = []) => (await db.query(sql, params)).rows[0];
  const product = id => one('SELECT "stockInitialized","stockQuantity","inventoryCostKnown","knownInventoryCost"::text AS cost,"updatedAt" FROM "Product" WHERE id=$1', [id]);
  const save = (body, jar = admin) => inventory("saveInventory", [{ key: randomUUID(), ...body }], jar);
  const register = (name, variants) => save({ kind: "REGISTER", product: { name, categoryId: "", variants } });
  const item = (overrides = {}) => ({ brandId: "", buyingPrice: "", quantity: "", price: "10500", threshold: "", ...overrides });
  const deferred = (await register("Deferred Rice Cooker", [item()])).value;
  assert.equal(deferred?.success, true, deferred?.error);
  const id = deferred.result.productId;
  const { rows: brands } = await db.query(`INSERT INTO "Brand"(id,name,"updatedAt")
    VALUES ('deferred-brand-a','Deferred brand A',now()),('deferred-brand-b','Deferred brand B',now()) RETURNING id`);
  const branded = (await register("Deferred variants", [item({ brandId: brands[0].id }),
    item({ brandId: brands[1].id, quantity: "0", buyingPrice: "7500" })])).value;
  assert.equal(branded?.success, true, branded?.error);
  assert.deepEqual((await db.query('SELECT "stockInitialized","stockQuantity" FROM "ProductBrand" WHERE "productId"=$1 ORDER BY "brandId"', [branded.result.productId])).rows,
    [{ stockInitialized: false, stockQuantity: 0 }, { stockInitialized: true, stockQuantity: 0 }]);
  const discovered = (await catalogue("searchSaleCatalogue", ["brand", "Deferred brand", undefined, undefined, branded.result.productId], staff)).value;
  assert.deepEqual(discovered.map(row => row.value), [brands[0].id]);

  const template = await request("/products/export?scope=template", admin);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(Buffer.from(await template.arrayBuffer()));
  assert.match(workbook.getWorksheet("Instructions").getRow(3).getCell(1).text, /Product Name.*Selling Price/);
  const previewInput = { kind: "PRODUCT_IMPORT", day, filename: "synthetic-deferred.xlsx", rows: [
    { row: 2, values: ["Imported deferred", "", "", "", "10500", "", ""], formula: false },
    { row: 3, values: ["Imported confirmed zero", "", "", "", "10500", "0", ""], formula: false },
    { row: 4, values: ["Imported uncosted stock", "", "", "", "10500", "2", ""], formula: false },
  ] };
  const bad = structuredClone(previewInput);
  bad.rows[0].values[3] = "0";
  const invalid = (await inventory("previewProductImport", [bad], admin)).value;
  assert.match(invalid.rows[0].error, /Buying Price.*leave blank/);
  assert.equal(invalid.rows[0].row, 2);
  assert.equal((await one('SELECT count(*) FROM "Product" WHERE name LIKE $1', ["Imported %"])).count, "0");
  const preview = (await inventory("previewProductImport", [previewInput], admin)).value;
  assert.ok(preview.success && preview.rows.every(row => !row.error));
  const key = randomUUID();
  const imported = (await inventory("confirmProductImport", [previewInput, preview.token, key], admin)).value;
  assert.equal(imported?.success, true, imported?.error);
  assert.equal((await inventory("confirmProductImport", [previewInput, preview.token, key], admin)).value.id, imported.id);
  const zero = await one('SELECT id FROM "Product" WHERE name=$1', ["Imported confirmed zero"]);
  const unknownCost = await one('SELECT id FROM "Product" WHERE name=$1', ["Imported uncosted stock"]);
  assert.equal((await catalogue("resolveSaleProduct", [zero.id], staff)).value, null);
  const available = (await catalogue("resolveSaleProduct", [id], staff)).value;
  assert.equal(available.stock.quantity, null);
  assert.equal(Object.hasOwn(available.stock, "averageCost"), false);

  const historical = await prepareSale(id, 3);
  assert.ok((await historical.post()).response.headers.get("x-action-redirect"));
  const issue = async bill => one(`SELECT i.quantity,i."stockDeducted",s."totalAmount"::text AS total,
    m."movementCost"::text AS cost,m.id AS movement FROM "Sale" s JOIN "SaleItem" i ON i."saleId"=s.id
    LEFT JOIN "InventoryMovement" m ON m."saleItemId"=i.id AND m.type='SALE_ISSUE' WHERE s."billNumber"=$1`, [bill]);
  const historicalEvidence = { quantity: 3, stockDeducted: false, total: "31500.00", cost: null, movement: null };
  assert.deepEqual(await issue(historical.bill), historicalEvidence);
  assert.equal((await product(id)).stockInitialized, false);
  assert.equal((await save({ kind: "RECEIPT", day, entries: [{ productId: id, variantId: null, stock: 0,
    version: (await product(id)).updatedAt.toISOString(), quantity: "1", buyingPrice: "7500" }] })).value.success, false);

  const edit = (await save({ kind: "ITEM", productId: id, variantId: null, version: (await product(id)).updatedAt.toISOString(),
    price: "10500", threshold: "0", active: true, buyingReference: "7500" })).value;
  assert.equal(edit.success, true);
  const nextDeferred = await prepareSale(id, 3);
  assert.ok((await nextDeferred.post()).response.headers.get("x-action-redirect"));
  assert.equal((await issue(nextDeferred.bill)).cost, null);
  await restoreExample(nextDeferred.bill, true);
  assert.equal((await product(id)).stockInitialized, false);
  const terms = { kind: "STOCK_INITIALIZATION", productId: id, variantId: null, version: (await product(id)).updatedAt.toISOString(),
    quantity: "50", unitCost: "7500", day, reason: "Verified physical count after earlier sales" };
  assert.equal((await save(terms, staff)).value.success, false);
  assert.equal((await save({ ...terms, version: "stale" })).value.success, false);
  await assert.rejects(db.query('UPDATE "Product" SET "stockInitialized"=true WHERE id=$1', [id]), { code: "23514" });
  const confirmed = await save(terms);
  assert.equal(confirmed.value?.success, true, confirmed.value?.error);
  assert.deepEqual(confirmed.value.result.stockInitialization, { variantId: null, previousStock: null, stock: 50, unitCost: "7500.00",
    inventoryValue: "375000.00", day, reason: terms.reason });
  assert.equal((await product(id)).stockQuantity, 50);
  assert.equal((await save(terms)).value.success, false);
  assert.deepEqual(await issue(historical.bill), historicalEvidence);
  await restoreExample(historical.bill, true);
  assert.equal((await product(id)).stockQuantity, 50);

  const tracked = await prepareSale(id, 2);
  assert.ok((await tracked.post()).response.headers.get("x-action-redirect"));
  assert.equal((await issue(tracked.bill)).cost, "15000.00");
  const saleDetails = async (bill, jar) => readSale((await one('SELECT id FROM "Sale" WHERE "billNumber"=$1', [bill])).id, jar);
  const trackedDetails = (await saleDetails(tracked.bill, admin)).value.sale.items[0];
  assert.equal(trackedDetails.originalGrossProfit, "6000.00");
  assert.equal((await saleDetails(historical.bill, admin)).value.sale.items[0].originalGrossProfit, null);
  assert.equal(Object.hasOwn((await saleDetails(tracked.bill, staff)).value.sale.items[0], "recordedCost"), false);
  assert.equal((await product(id)).cost, "360000.00");
  assert.equal((await product(id)).stockQuantity, 48);
  const receiptEntry = { productId: id, variantId: null, stock: 48,
    version: (await product(id)).updatedAt.toISOString(), quantity: "2", buyingPrice: "8500" };
  const deferredReceiptId = (await one('SELECT id FROM "Product" WHERE name=$1', ["Imported deferred"])).id;
  const failedBatch = await save({ kind: "RECEIPT", day, entries: [receiptEntry, { ...receiptEntry,
    productId: deferredReceiptId, stock: 0, version: (await product(deferredReceiptId)).updatedAt.toISOString() }] });
  assert.match(failedBatch.value.error, /Initialize physical stock/);
  assert.equal((await product(id)).stockQuantity, 48);
  assert.equal((await product(id)).cost, "360000.00");
  assert.equal((await save({ kind: "RECEIPT", day, entries: [receiptEntry] })).value.success, true);
  assert.equal((await product(id)).cost, "377000.00");
  assert.equal((await save({ kind: "ADJUSTMENT", direction: "OUT", reason: "Physical correction", notes: "Reviewed physical difference",
    day, entries: [{ ...receiptEntry, stock: 50, quantity: "1", version: (await product(id)).updatedAt.toISOString() }] })).value.success, true);
  assert.equal((await product(id)).cost, "369460.00");
  const tooMany = await prepareSale(id, 50);
  assert.match((await tooMany.post()).value.error, /stock/i);
  assert.equal(await issue(tooMany.bill), undefined);
  const zeroSale = await prepareSale(zero.id, 1);
  assert.match((await zeroSale.post()).value.error, /stock/i);
  const unknownSale = await prepareSale(unknownCost.id, 1);
  assert.ok((await unknownSale.post()).response.headers.get("x-action-redirect"));
  assert.equal((await issue(unknownSale.bill)).cost, null);
  assert.equal((await issue(unknownSale.bill)).stockDeducted, true);

  const newPool = async name => (await register(name, [item()])).value.result.productId;
  for (const [quantity, expected] of [["0", true], ["7", false]]) {
    const productId = await newPool("Deferred initialize " + quantity);
    const result = (await save({ ...terms, productId, quantity, unitCost: "", version: (await product(productId)).updatedAt.toISOString() })).value;
    assert.equal(result?.success, true, result?.error);
    assert.equal((await product(productId)).inventoryCostKnown, expected);
    if (!expected) {
      assert.equal((await save({ kind: "COST_INITIALIZATION", productId, variantId: null,
        version: (await product(productId)).updatedAt.toISOString(), stock: 7, declaredCost: "500",
        reason: "Reviewed opening cost evidence", attested: true })).value.success, true);
      assert.equal((await product(productId)).cost, "3500.00");
    }
  }
  const concurrentId = await newPool("Deferred concurrent count");
  const concurrentSale = await prepareSale(concurrentId, 1);
  const concurrently = { ...terms, productId: concurrentId, quantity: "2", version: (await product(concurrentId)).updatedAt.toISOString() };
  const [init, sold] = await overlapWrites({ triggerTable: "Product", field: "stockInitialized", target: concurrentId,
    first: () => save(concurrently), second: concurrentSale.post });
  assert.equal(init.value?.success, true, init.value?.error);
  assert.ok(sold.response.headers.get("x-action-redirect"), sold.value?.error);
  assert.equal((await product(concurrentId)).stockQuantity, 1);
  assert.equal((await issue(concurrentSale.bill)).stockDeducted, true);

  const csv = await request("/products/export?scope=products&stock=unknown", admin);
  assert.match(await csv.text(), /Imported deferred[^\r\n]*"Not recorded"/);
  const xlsx = await request("/products/export?scope=products&stock=unknown&format=xlsx", admin);
  const exported = new ExcelJS.Workbook();
  await exported.xlsx.load(Buffer.from(await xlsx.arrayBuffer()));
  const row = exported.worksheets[0].getRows(2, exported.worksheets[0].rowCount - 1)
    .find(record => record.getCell(2).text === "Imported deferred");
  assert.equal(row.getCell(6).text, "");
  assert.equal((await request("/products/export?scope=products", staff)).status, 403);
  console.log("PASS deferred inventory authenticated import, sales, initialization, concurrency, returns, and exports");
}
