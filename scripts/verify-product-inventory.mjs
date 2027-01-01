import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

export async function verifyProductInventory({ db, admin, staff, actions, fetchExport, prepareSale, restoreCostExample, day, lifecycleSafety, readSale }) {
  const post = async (input, jar = admin) => {
    if ("entries" in input) {
      const entries = await Promise.all(input.entries.map(async row => {
        const target = row.variantId ? "ProductBrand" : "Product";
        const current = await one(`SELECT "updatedAt" FROM "${target}" WHERE id=$1`, [row.variantId ?? row.productId]);
        return { buyingPrice: "800", version: current?.updatedAt.toISOString(), ...row };
      }));
      input = { ...input, entries };
    }
    return actions("saveInventory", [{ key: randomUUID(), ...input }], jar);
  };
  const field = (overrides = {}) => ({ brandId: "", price: "1200.50", buyingPrice: "700", quantity: "5", threshold: "3", ...overrides });
  const register = (name, overrides = {}) => ({kind:"REGISTER", product:{name,categoryId:"",variants:[field()], ...overrides}});
  const one = async (sql,args=[]) => (await db.query(sql,args)).rows[0];
  assert.equal((await post(register("No anonymous inventory"), null)).value.success,false);
  assert.equal((await post(register("No staff inventory"), staff)).value.success,false);
  assert.deepEqual((await actions("searchInventory", ["Inventory"], staff)).value, []);
  assert.equal((await actions("refreshStockReview", [["any-product"]], staff)).value, null);
  assert.equal((await post(register("Invalid amount",{variants:[field({price:"1.001"})]}))).value.success,false);
  const original = await post(register("Test Inventory Chair"));
  assert.equal(original.value.success,true, JSON.stringify(original.value));
  const productId=original.value.result.productId;
  const brandIds = [randomUUID(), randomUUID()];
  await db.query(`INSERT INTO "Brand" (id,name,"updatedAt") VALUES ($1,'Batch registration brand A',now()),($2,'Batch registration brand B',now())`, brandIds);
  const brandedRegistration = await post(register("Batched branded registration", { variants: [
    field({ brandId: brandIds[0], quantity: "2" }),
    field({ brandId: brandIds[1], quantity: "0" }),
  ] }));
  assert.equal(brandedRegistration.value.success, true, JSON.stringify(brandedRegistration.value));
  const brandedProductId = brandedRegistration.value.result.productId;
  assert.deepEqual(await one('SELECT "stockQuantity","stockInitialized" FROM "Product" WHERE id=$1', [brandedProductId]),
    { stockQuantity: 0, stockInitialized: true });
  assert.deepEqual((await db.query('SELECT "stockQuantity","stockInitialized" FROM "ProductBrand" WHERE "productId"=$1 ORDER BY "stockQuantity" DESC', [brandedProductId])).rows,
    [{ stockQuantity: 2, stockInitialized: true }, { stockQuantity: 0, stockInitialized: true }]);
  assert.equal((await one('SELECT count(*)::int AS n FROM "ProductPriceChange" WHERE "productId"=$1', [brandedProductId])).n, 4);
  assert.equal((await one('SELECT count(*)::int AS n FROM "InventoryMovement" WHERE "productId"=$1 AND type=$2', [brandedProductId, "OPENING_STOCK"])).n, 1);
  assert.equal((await post(register(" test   inventory CHAIR "))).value.success,false);
  await assert.rejects(db.query('UPDATE "Product" SET "knownInventoryCost"=3 WHERE id=$1',[productId]),{code:"23514"});
  const opening=await one('SELECT type,"previousStock","resultingStock",quantity FROM "InventoryMovement" WHERE "productId"=$1',[productId]);
  assert.deepEqual(opening,{type:"OPENING_STOCK",previousStock:0,resultingStock:5,quantity:5});
  const receipt={kind:"RECEIPT",key:randomUUID(),day,entries:[{productId,variantId:null,stock:5,quantity:"4"}]};
  const repeated=await Promise.all([post(receipt),post(receipt)]);
  assert.ok(repeated.every(row=>row.value.success));
  assert.equal(repeated[0].value.id,repeated[1].value.id);
  assert.equal((await one('SELECT "stockQuantity" FROM "Product" WHERE id=$1',[productId])).stockQuantity,9);
  assert.equal((await post({...receipt,key:randomUUID()})).value.success,false);
  assert.deepEqual(await one('SELECT "knownInventoryCost"::text,"buyingPrice"::text,price::text FROM "Product" WHERE id=$1',[productId]),
    {knownInventoryCost:"6700.00",buyingPrice:"800.00",price:"1200.50"});
  const legacy = await one(`INSERT INTO "Product"(id,name,price,"stockQuantity","updatedAt")
    VALUES($1,'Uncosted Legacy Inventory',75000,12,now()) RETURNING id,"updatedAt"`,[randomUUID()]);
  await assert.rejects(db.query('UPDATE "Product" SET "stockQuantity"=13 WHERE id=$1',[legacy.id]),{code:"23514"});
  const initialization = {kind:"COST_INITIALIZATION", productId:legacy.id,variantId:null,stock:12,
    version:legacy.updatedAt.toISOString(),declaredCost:"50000",reason:"Reviewed legacy cost evidence",attested:true};
  assert.equal((await post(initialization, staff)).value.success,false);
  assert.equal((await post(initialization)).value.success,true);
  assert.deepEqual(await one('SELECT "knownInventoryCost"::text,"buyingPrice"::text,price::text,"stockQuantity" FROM "Product" WHERE id=$1',[legacy.id]),
    {knownInventoryCost:"600000.00",buyingPrice:null,price:"75000.00",stockQuantity:12});
  assert.equal((await one('SELECT count(*)::int AS count FROM "InventoryMovement" WHERE "productId"=$1',[legacy.id])).count,0);
  const adjustment={kind:"ADJUSTMENT",direction:"OUT",day,reason:"Physical count correction",notes:"Synthetic reviewed adjustment",
    entries:[{productId,variantId:null,stock:9,quantity:"2"}]};
  assert.equal((await post(adjustment)).value.success,true);
  assert.equal((await post({...adjustment,entries:[{...adjustment.entries[0],stock:7,quantity:"8"}]})).value.success,false);
  const current=await one('SELECT "updatedAt" FROM "Product" WHERE id=$1',[productId]);
  const pricing={kind:"ITEM",productId,variantId:null,version:current.updatedAt.toISOString(),price:"900.25",threshold:"2",active:true,reason:"Synthetic price revision"};
  assert.equal((await post(pricing)).value.success,true);
  assert.equal((await post({...pricing,price:"120.20"})).value.success,false);
  const history=await one('SELECT "previousPrice"::text,"newPrice"::text FROM "ProductPriceChange" WHERE "productId"=$1 AND "priceType"=$2 AND "previousPrice" IS NOT NULL',[productId, "SELLING"]);
  assert.deepEqual(history,{previousPrice:"1200.50",newPrice:"900.25"});
  await assert.rejects(db.query('DELETE FROM "ProductPriceChange" WHERE "productId"=$1',[productId]),{code:"23514"});
  const stockImport={kind:"STOCK_IMPORT",filename:"synthetic-stock.xlsx",day,rows:[{row:2,values:["Test Inventory Chair","","2","800","","Receipt reference"],formula:false}]};
  const productImport={kind:"PRODUCT_IMPORT",filename:"synthetic-products.xlsx",day,rows:[
    {row:2,values:["Imported Washer","Imported Brand One","Imported Category","500","899.99","3","1"],formula:false},
    {row:3,values:["Imported Washer","Imported Brand Two","Imported Category","600","999.99","0","1"],formula:false},
  ]};
  for (const input of [stockImport, productImport]) {
    const before=await one('SELECT count(*)::int AS n FROM "InventoryCommand"');
    const preview=await actions("previewProductImport",[input],admin);
    assert.equal(preview.value.success,true,JSON.stringify(preview.value));
    assert.ok(preview.value.rows.every(row=>!row.error));
    assert.deepEqual(await one('SELECT count(*)::int AS n FROM "InventoryCommand"'),before);
    const key=randomUUID();
    assert.equal((await actions("confirmProductImport",[input,preview.value.token,key],staff)).value.success,false);
    assert.equal((await actions("confirmProductImport",[input,preview.value.token.replace(/[\da-f]$/,(digit)=>digit==="f"?"e":"f"),key],admin)).value.success,false);
    const [accepted, duplicate]=await Promise.all([
      actions("confirmProductImport",[input,preview.value.token,key],admin),
      actions("confirmProductImport",[input,preview.value.token,key],admin),
    ]);
    assert.equal(accepted.value.success,true,JSON.stringify(accepted.value));
    assert.equal(duplicate.value.id,accepted.value.id);
    assert.equal((await actions("confirmProductImport",[input,preview.value.token,key],admin)).value.id,accepted.value.id);
  }
  assert.equal((await one('SELECT "stockQuantity" FROM "Product" WHERE id=$1',[productId])).stockQuantity,9);
  const variantCount=await one('SELECT count(*)::int AS n FROM "ProductBrand" v JOIN "Product" p ON p.id=v."productId" WHERE p.name=$1',["Imported Washer"]);
  assert.equal(variantCount.n,2);
  const blank=await post(register("Test Inventory Empty",{variants:[field({quantity:"0"})]}));
  assert.equal(blank.value.success,true);
  const batch={kind:"RECEIPT",day,entries:[{productId,variantId:null,stock:9,quantity:"1"},
    {productId:blank.value.result.productId,variantId:null,stock:123,quantity:"1"}]};
  assert.equal((await post(batch)).value.success,false);
  assert.equal((await one('SELECT "stockQuantity" FROM "Product" WHERE id=$1',[productId])).stockQuantity,9);
  const raceSale = await prepareSale(productId, null, 2);
  const [received, saleResult] = await Promise.all([
    post({kind:"RECEIPT",day,entries:[{productId,variantId:null,stock:9,quantity:"1"}]}),
    raceSale.post(),
  ]);
  assert.equal(saleResult.response.ok, true, `Concurrent synthetic sale request failed: ${JSON.stringify(saleResult.value)}`);
  assert.ok(await one('SELECT id FROM "Sale" WHERE "billNumber"=$1',[raceSale.bill]));
  const expectedStock = 7 + Number(received.value.success);
  assert.equal((await one('SELECT "stockQuantity" FROM "Product" WHERE id=$1',[productId])).stockQuantity,expectedStock);
  const [increase, decrease] = await Promise.all([
    post({kind:"RECEIPT",day,entries:[{productId,variantId:null,stock:expectedStock,quantity:"3"}]}),
    post({...adjustment,entries:[{productId,variantId:null,stock:expectedStock,quantity:"2"}]}),
  ]);
  assert.equal(Number(increase.value.success) + Number(decrease.value.success),1);
  const updatedStock = expectedStock + (increase.value.success ? 3 : -2);
  assert.equal((await one('SELECT "stockQuantity" FROM "Product" WHERE id=$1',[productId])).stockQuantity,updatedStock);
  const stalePreview = await actions("previewProductImport",[stockImport],admin);
  assert.equal(stalePreview.value.success,true);
  assert.equal((await post({kind:"RECEIPT",day,entries:[{productId,variantId:null,stock:updatedStock,quantity:"1"}]})).value.success,true);
  assert.equal((await actions("confirmProductImport",[stockImport,stalePreview.value.token,randomUUID()],admin)).value.success,false);
  const competing = await post(register("Competing Sales Item", { variants: [field({ quantity: "3" })] }));
  assert.equal(competing.value.success, true);
  const competingId = competing.value.result.productId;
  const firstSale = await prepareSale(competingId, null, 2);
  const secondSale = await prepareSale(competingId, null, 2);
  await Promise.all([firstSale.post(), secondSale.post()]);
  assert.equal((await one('SELECT count(*)::int AS n FROM "Sale" WHERE "billNumber"=ANY($1::text[])', [[firstSale.bill, secondSale.bill]])).n, 1);
  assert.equal((await one('SELECT "stockQuantity" FROM "Product" WHERE id=$1', [competingId])).stockQuantity, 1);
  const lastSale = await prepareSale(competingId, null, 1);
  const [lastAdjustment] = await Promise.all([
    post({ ...adjustment, entries: [{ productId: competingId, variantId: null, stock: 1, quantity: "1" }] }),
    lastSale.post(),
  ]);
  const lastSalePosted = Boolean(await one('SELECT id FROM "Sale" WHERE "billNumber"=$1', [lastSale.bill]));
  assert.equal(Number(lastAdjustment.value.success) + Number(lastSalePosted), 1);
  assert.equal((await one('SELECT "stockQuantity" FROM "Product" WHERE id=$1', [competingId])).stockQuantity, 0);
  const movements = (await db.query('SELECT "previousStock","resultingStock" FROM "InventoryMovement" WHERE "productId"=$1 ORDER BY "postingOrder"',[productId])).rows;
  assert.ok(movements.every((row,index)=>index===0 || row.previousStock===movements[index-1].resultingStock));
  const inactive = await one(`SELECT p.id AS "productId",v.id AS "variantId", b.id, b.name, b."updatedAt"
    FROM "ProductBrand" v JOIN "Product" p ON p.id=v."productId" JOIN "Brand" b ON b.id=v."brandId"
    WHERE p.name='Imported Washer' AND b.name='Imported Brand One'`);
  assert.equal((await post({kind:"BRAND",id:inactive.id,name:inactive.name,version:inactive.updatedAt.toISOString(),active:false,reason:"Synthetic retirement"})).value.success,true);
  const blocked = await prepareSale(inactive.productId,inactive.variantId,1);
  assert.equal((await blocked.post()).value.error,"product-brand");
  assert.equal(await one('SELECT id FROM "Sale" WHERE "billNumber"=$1',[blocked.bill]),undefined);
  assert.equal((await fetchExport("/products/export?scope=products&format=csv",staff)).status,403);
  for (const path of ["/products/export?scope=movements&format=xlsx", "/products/export?scope=prices&format=csv", "/products/export?scope=template&kind=STOCK_IMPORT"]) {
    assert.equal((await fetchExport(path, staff)).status, 403);
  }
  const protectedKeys = /\b(?:knownInventoryCost|buyingReference|buyingPrice|averageCost|recordedCost|originalGrossProfit|movementCost|purchaseUnitCost)\b/;
  for (const path of ["/sales/new", "/sales", "/customers", "/collections", "/collections/batch", "/dashboard", "/sales/exports"]) {
    const response = await fetchExport(path, staff);
    assert.equal(response.status, 200, path);
    assert.equal(protectedKeys.test(await response.text()), false, `Protected inventory fields in STAFF response for ${path}`);
  }
  const csv=await fetchExport("/products/export?scope=products&format=csv&q=Test%20Inventory%20Chair",admin);
  assert.equal(csv.status,200);
  assert.match(await csv.text(),/Test Inventory Chair/);
  const workbook = await fetchExport("/products/export?scope=products&format=xlsx",admin);
  assert.equal(workbook.status, 200);
  assert.equal(Buffer.from(await workbook.arrayBuffer()).subarray(0, 2).toString(), "PK");
  assert.equal((await fetchExport("/products/export?scope=template&kind=PRODUCT_IMPORT",admin)).status,200);
  const example = await post(register("Weighted Cost Example", { variants: [field({ quantity: "10", buyingPrice: "85000", price: "120000" })] }));
  assert.equal(example.value.success, true);
  const exampleId = example.value.result.productId;
  const exampleState = () => one(`SELECT "stockQuantity" AS stock,"knownInventoryCost"::text AS cost,"inventoryCostKnown",
    "buyingPrice"::text AS buying, price::text,"updatedAt" FROM "Product" WHERE id=$1`, [exampleId]);
  const assertExample = async (stock, cost, buying, price) => {
    const current = await exampleState();
    assert.deepEqual([current.stock, current.cost, current.buying, current.price], [stock, cost, buying, price]);
    return current;
  };
  const exampleReceipt = async (stock, quantity, buyingPrice, extra = {}) => assert.equal((await post({
    kind: "RECEIPT", day, entries: [{ productId: exampleId, variantId: null, stock, quantity, buyingPrice, newSellingPrice: extra.newSellingPrice }],
    ...(extra.day ? { day: extra.day } : {}),
  })).value.success, true);
  await assertExample(10, "850000.00", null, "120000.00");
  await exampleReceipt(10, "5", "95000");
  const exampleVersion = await assertExample(15, "1325000.00", "95000.00", "120000.00");
  assert.equal((await post({kind:"ITEM", productId:exampleId,variantId:null,version:exampleVersion.updatedAt.toISOString(),
    price:"130000", threshold:"3",active:true})).value.success,true);
  await assertExample(15, "1325000.00", "95000.00", "130000.00");
  const exampleSale = await prepareSale(exampleId, null, 3, "130000");
  await exampleSale.post();
  await assertExample(12, "1060000.00", "95000.00", "130000.00");
  const issue = () => one(`SELECT m."movementCost"::text AS cost, s."totalAmount"::text AS sale,
    (s."totalAmount" - m."movementCost")::text AS profit FROM "InventoryMovement" m JOIN "Sale" s ON s.id=m."saleId"
    WHERE s."billNumber"=$1`,[exampleSale.bill]);
  const expectedIssue = {cost:"265000.00", sale:"390000.00", profit:"125000.00"};
  assert.deepEqual(await issue(), expectedIssue);
  await exampleReceipt(12, "8", "100000", {day:"2024-01-15",newSellingPrice:"90000"});
  await assertExample(20, "1860000.00", "100000.00", "90000.00");
  assert.deepEqual(await issue(), expectedIssue);
  const latestReceipt = await one(`SELECT "businessDate"::date::text AS day,"movementCost"::text AS cost
    FROM "InventoryMovement" WHERE "productId"=$1 ORDER BY "postingOrder" DESC LIMIT 1`,[exampleId]);
  assert.deepEqual(latestReceipt,{day:"2024-01-15",cost:"800000.00"});
  await restoreCostExample(exampleSale.bill);
  await assertExample(23, "2125000.00", "100000.00", "90000.00");
  assert.deepEqual(await issue(), expectedIssue);
  assert.equal((await post({...adjustment, entries:[{productId:exampleId,variantId:null,stock:23,quantity:"23"}]})).value.success,true);
  await assertExample(0, "0.00", "100000.00", "90000.00");
  await exampleReceipt(0, "4", "110000");
  await assertExample(4, "440000.00", "110000.00", "90000.00");
  assert.equal((await post({...adjustment, direction:"IN",
    entries:[{productId:exampleId,variantId:null,stock:4,quantity:"1",correctionBasis:"UNKNOWN"}]})).value.success,true);
  const mixed = await assertExample(5, "440000.00", "110000.00", "90000.00");
  assert.equal(mixed.inventoryCostKnown, false);
  assert.equal((await post({kind:"RECEIPT", day, entries:[
    {productId:exampleId,variantId:null,stock:5,quantity:"1",buyingPrice:"110000"},
  ]})).value.success,false);
  assert.equal((await post({kind:"COST_INITIALIZATION", productId:exampleId,variantId:null,stock:5,
    version:mixed.updatedAt.toISOString(),declaredCost:"95000",reason:"Reviewed cost for one previously unknown unit",attested:true})).value.success,true);
  assert.equal((await assertExample(5, "535000.00", "110000.00", "90000.00")).inventoryCostKnown,true);
  console.log("PASS exact posted cost examples, backdated ordering and immutable original sale cost");
  if (lifecycleSafety) {
    for (const scope of ["product", "variant", "brand"]) {
      for (const order of ["sale-first", "deactivation-first"]) {
        const label = `${scope} ${order}`;
        const brand = await post({kind:"BRAND", name:`Safety ${label}`, active:true});
        assert.equal(brand.value.success, true);
        const brandId = (await one('SELECT id FROM "Brand" WHERE name=$1', [`Safety ${label}`])).id;
        const created = await post(register(`Safety stock ${label}`, {variants:[field({brandId: scope === "product" ? "" : brandId})]}));
        assert.equal(created.value.success, true);
        const id = created.value.result.productId;
        const variant = await one('SELECT id FROM "ProductBrand" WHERE "productId"=$1', [id]);
        const table = scope === "product" ? "Product" : scope === "variant" ? "ProductBrand" : "Brand";
        const target = scope === "product" ? id : scope === "variant" ? variant.id : brandId;
        const sale = await prepareSale(id, variant?.id ?? null, 2);
        const deactivate = async () => {
          const entry = await one(`SELECT * FROM "${table}" WHERE id=$1`, [target]);
          const common = { active:false, reason:"Synthetic lifecycle concurrency", version:entry.updatedAt.toISOString() };
          return post(scope === "product" ? {...common, kind:"PRODUCT_STATUS", productId:id} :
            scope === "variant" ? {...common, kind:"ITEM", productId:id, variantId:target, price:"1200.50", threshold:"3"} :
            {...common, kind:"BRAND", id:target, name:entry.name});
        };
        const counts = () => one(`SELECT
          (SELECT count(*)::int FROM "Sale") sales,
          (SELECT count(*)::int FROM "SaleItem") items,
          (SELECT count(*)::int FROM "Customer") customers,
          (SELECT count(*)::int FROM "Installment") installments,
          (SELECT count(*)::int FROM "Payment") payments,
          (SELECT count(*)::int FROM "InventoryMovement" WHERE type='SALE_ISSUE') issues`);
        const before = await counts();
        const firstSale = order === "sale-first";
        const [saleResult, lifecycleResult] = await lifecycleSafety({
          table, target, stockTable: variant ? "ProductBrand" : "Product", stockId: variant?.id ?? id,
          firstSale, sale: sale.post, deactivate,
        });
        assert.ok([200, 303].includes(saleResult.response.status), label);
        assert.equal(lifecycleResult.response.status, 200, label);
        assert.equal(lifecycleResult.value.success, true, label);
        const booked = await one('SELECT id FROM "Sale" WHERE "billNumber"=$1', [sale.bill]);
        assert.equal(Boolean(booked), firstSale, label);
        if (booked) {
          assert.deepEqual(await one('SELECT "previousStock","resultingStock",quantity FROM "InventoryMovement" WHERE "saleId"=$1', [booked.id]),
            {previousStock:5,resultingStock:3,quantity:2}, label);
          const details = await readSale(booked.id);
          assert.equal(details.response.status, 200, label);
          assert.equal(details.value.success, true, label);
          assert.equal(details.value.sale.billNumber, sale.bill, label);
        } else {
          assert.match(saleResult.value.error, /^product(?:-brand)?$/, label);
          assert.deepEqual(await counts(), before, label);
        }
        assert.equal((await one(`SELECT "isActive" FROM "${table}" WHERE id=$1`, [target])).isActive,false,label);
        assert.equal((await one(`SELECT "stockQuantity" FROM "${variant ? "ProductBrand" : "Product"}" WHERE id=$1`,[variant?.id ?? id])).stockQuantity,firstSale ? 3 : 5,label);
        console.log("PASS concurrent lifecycle", label);
      }
    }
  }
  console.log("PASS Products registration, duplicate prevention, stock accounting, immutable price evidence, authorization, signed imports, replay and rollback");
}

