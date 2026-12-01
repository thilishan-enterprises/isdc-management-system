import assert from "node:assert/strict";
import process from "node:process";
import { Client } from "pg";
import { validateCiDatabaseConfiguration } from "./ci-database-safety.mjs";
import "dotenv/config";

const url = process.env.TEST_DATABASE_URL;
if (!url || url === process.env.DATABASE_URL) throw new Error("A distinct TEST_DATABASE_URL is required.");
const parsed = new URL(url);
const database = decodeURIComponent(parsed.pathname.slice(1));
if (process.env.CI === "true") validateCiDatabaseConfiguration(process.env);
else if (!new Set(["127.0.0.1", "localhost", "[::1]"]).has(parsed.hostname)) throw new Error("Disposable loopback PostgreSQL is required.");

const db = new Client({ connectionString: url });
const suffix = `${process.pid}-${Date.now()}`;
const id = (value) => `${value}-${suffix}`;
const digest = "a".repeat(64);
let savepoint = 0;

async function expectError(operation, constraint, code = "23514") {
  const name = `expected_${++savepoint}`;
  await db.query(`SAVEPOINT ${name}`);
  try {
    await assert.rejects(operation(), (error) => {
      assert.equal(error.code, code);
      if (constraint) assert.equal(error.constraint, constraint);
      return true;
    });
  } finally {
    await db.query(`ROLLBACK TO SAVEPOINT ${name}`);
    await db.query(`RELEASE SAVEPOINT ${name}`);
  }
}

await db.connect();
try {
  assert.equal((await db.query(`SELECT current_database() AS value`)).rows[0].value, database);
  const requiredTables = ["SaleReturnPlanItem", "SaleReturnReceipt", "SaleReturnReceiptItem", "SaleReturnInspection", "SaleReturnInspectionItem"];
  assert.equal((await db.query(`SELECT count(*)::int AS count FROM pg_tables WHERE schemaname='public' AND tablename=ANY($1::text[])`, [requiredTables])).rows[0].count, requiredTables.length);

  const admin = id("admin"); const staff = id("staff"); const customer = id("customer");
  const category = id("category"); const product = id("product"); const brand = id("brand"); const productBrand = id("product-brand");
  const sale = id("sale"); const otherSale = id("other-sale");
  const baseItem = id("base-item"); const brandItem = id("brand-item"); const concurrentItem = id("concurrent-item"); const otherItem = id("other-item");
  const cancellation = id("cancellation"); const settlement = id("settlement"); const saleReturn = id("return");

  await db.query("BEGIN");
  await db.query(`INSERT INTO "User" (id,username,"passwordHash",role,"isActive","updatedAt") VALUES ($1,$2,'hash','ADMIN',true,NOW()),($3,$4,'hash','STAFF',true,NOW())`, [admin,id("admin-name"),staff,id("staff-name")]);
  await db.query(`INSERT INTO "Customer" (id,"fullName",nic,mobile,address,"updatedAt") VALUES ($1,'Return Test',$2,$3,'Test',NOW())`, [customer, `9${String(Date.now()).slice(-11)}`, `077${String(Date.now()).slice(-7)}`]);
  await db.query(`INSERT INTO "ProductCategory" (id,name,"updatedAt") VALUES ($1,$2,NOW())`, [category,id("category-name")]);
  await db.query(`INSERT INTO "Product" (id,name,price,"stockQuantity","isActive","categoryId","updatedAt") VALUES ($1,'Base Product',100,5,true,$3,NOW()),($2,'Brand Product',200,0,true,$3,NOW())`, [product,id("brand-product"),category]);
  const brandProduct = id("brand-product");
  await db.query(`UPDATE "Product" SET id=$1 WHERE id=$2`, [brandProduct, brandProduct]);
  await db.query(`INSERT INTO "Brand" (id,name,"updatedAt") VALUES ($1,$2,NOW())`, [brand,id("brand-name")]);
  await db.query(`INSERT INTO "ProductBrand" (id,"productId","brandId",price,"stockQuantity","isActive","updatedAt") VALUES ($1,$2,$3,200,5,true,NOW())`, [productBrand,brandProduct,brand]);
  await db.query(`INSERT INTO "Sale" (id,"billNumber","customerId","totalAmount","advancePayment",status,"updatedAt") VALUES ($1,$2,$3,1000,0,'ACTIVE',NOW()),($4,$5,$3,100,0,'ACTIVE',NOW())`, [sale,String(Date.now()).slice(-4),customer,otherSale,String(Date.now()+1).slice(-4)]);
  await db.query(`INSERT INTO "SaleItem" (id,"saleId","productId","productBrandId","productName",quantity,"unitPrice","lineTotal") VALUES ($1,$4,$5,NULL,'Base Product',4,100,400),($2,$4,$6,$7,'Brand Product',3,200,600),($3,$4,$5,NULL,'Concurrent Product',3,1,3),($8,$9,$5,NULL,'Other Sale',1,100,100)`, [baseItem,brandItem,concurrentItem,sale,product,brandProduct,productBrand,otherItem,otherSale]);
  const baseIssue=id("base-sale-issue");
  await db.query(`INSERT INTO "InventoryMovement" (id,"productId","productNameSnapshot",type,direction,quantity,"saleId","saleItemId","actorUserId",reason,"originatingEventKey") VALUES ($1,$2,'Base Product','SALE_ISSUE','OUT',4,$3,$4,$5,'Original sale issue',$6)`,[baseIssue,product,sale,baseItem,admin,id("base-issue-event")]);
  await db.query(`INSERT INTO "SaleCancellation" (id,"saleId",status,reason,"requestedByUserId","approvedByUserId","approvedAt","originalSaleStatus","originalSaleUpdatedAt","grossReceivedSnapshot","updatedAt") VALUES ($1,$2,'SETTLEMENT_PENDING','Return test',$3,$3,NOW(),'ACTIVE',NOW(),0,NOW())`, [cancellation,sale,admin]);
  await db.query(`INSERT INTO "SaleCancellationSettlement" (id,"cancellationId",status,"grossReceived","updatedAt") VALUES ($1,$2,'DRAFT',0,NOW())`, [settlement,cancellation]);
  await db.query(`INSERT INTO "SaleReturn" (id,"cancellationId",status,"requestedByUserId","updatedAt") VALUES ($1,$2,'REQUESTED',$3,NOW())`, [saleReturn,cancellation,admin]);
  const otherCancellation=id("other-cancellation"), otherSettlement=id("other-settlement");
  await db.query(`INSERT INTO "SaleCancellation" (id,"saleId",status,reason,"requestedByUserId","approvedByUserId","approvedAt","originalSaleStatus","originalSaleUpdatedAt","grossReceivedSnapshot","updatedAt") VALUES ($1,$2,'SETTLEMENT_PENDING','Other return test',$3,$3,NOW(),'ACTIVE',NOW(),0,NOW())`,[otherCancellation,otherSale,admin]);
  await db.query(`INSERT INTO "SaleCancellationSettlement" (id,"cancellationId",status,"grossReceived","updatedAt") VALUES ($1,$2,'DRAFT',0,NOW())`,[otherSettlement,otherCancellation]);

  const basePlan=id("base-plan"), brandPlan=id("brand-plan"), concurrentPlan=id("concurrent-plan"), retainedPlan=id("retained-plan");
  const insertPlan = `INSERT INTO "SaleReturnPlanItem" (id,"saleReturnId","saleItemId",status,type,quantity,reason,"settlementId","approvedByUserId","approvedAt","plannedByUserId","confirmedByUserId","confirmedAt","idempotencyKey","payloadDigest","originalProductId","originalProductBrandId","originalProductName","originalBrandName","updatedAt") VALUES ($1,$2,$3,'CONFIRMED',$4,$5,$6,$7,$8,$9,$10,$10,NOW(),$11,'${digest}',$12,$13,$14,$15,NOW())`;
  await db.query(insertPlan,[basePlan,saleReturn,baseItem,"RETURN_EXPECTED",3,null,null,null,null,admin,id("plan-key-base"),product,null,"Base Product",null]);
  await db.query(insertPlan,[brandPlan,saleReturn,brandItem,"RETURN_EXPECTED",2,null,null,null,null,admin,id("plan-key-brand"),brandProduct,productBrand,"Brand Product",id("brand-name")]);
  await db.query(insertPlan,[concurrentPlan,saleReturn,concurrentItem,"RETURN_EXPECTED",3,null,null,null,null,admin,id("plan-key-concurrent"),product,null,"Concurrent Product",null]);
  await db.query(insertPlan,[retainedPlan,saleReturn,baseItem,"RETAINED_BY_CUSTOMER",1,"Customer arrangement",settlement,admin,new Date(),admin,id("plan-key-retained"),product,null,"Base Product",null]);
  await expectError(() => db.query(insertPlan,[id("over-plan"),saleReturn,baseItem,"MISSING_UNRESOLVED",1,"Missing",null,null,null,admin,id("plan-key-over"),product,null,"Base Product",null]),"SaleReturnPlanItem_sold_quantity_check");
  await expectError(() => db.query(insertPlan,[id("staff-retained"),saleReturn,brandItem,"RETAINED_BY_CUSTOMER",1,"Arrangement",settlement,staff,new Date(),staff,id("plan-key-staff"),brandProduct,productBrand,"Brand Product",id("brand-name")]),"SaleReturnPlanItem_admin_approval_check");
  await expectError(() => db.query(insertPlan,[id("cross-settlement"),saleReturn,brandItem,"RETAINED_BY_CUSTOMER",1,"Arrangement",otherSettlement,admin,new Date(),admin,id("plan-key-cross-settlement"),brandProduct,productBrand,"Brand Product",id("brand-name")]),"SaleReturnPlanItem_settlement_check");

  const correctablePlan=id("correctable-plan");
  await db.query(insertPlan,[correctablePlan,saleReturn,brandItem,"MISSING_UNRESOLVED",1,"Awaiting resolution",null,null,null,admin,id("plan-key-correctable"),brandProduct,productBrand,"Brand Product",id("brand-name")]);
  await db.query(`UPDATE "SaleReturnPlanItem" SET status='VOIDED',"voidedByUserId"=$2,"voidedAt"=NOW(),"voidReason"='Corrected before dependent evidence',"updatedAt"=NOW() WHERE id=$1`,[correctablePlan,admin]);
  await expectError(() => db.query(`UPDATE "SaleReturnPlanItem" SET "voidReason"='Changed' WHERE id=$1`,[correctablePlan]),undefined,"55000");

  const receipt1=id("receipt-1"), receipt2=id("receipt-2");
  await db.query(`INSERT INTO "SaleReturnReceipt" (id,"saleReturnId","receivedByUserId","receivedAt","idempotencyKey","payloadDigest") VALUES ($1,$3,$4,NOW(),$5,'${digest}'),($2,$3,$4,NOW(),$6,'${digest}')`,[receipt1,receipt2,saleReturn,staff,id("receipt-key-1"),id("receipt-key-2")]);
  const baseReceipt1=id("base-receipt-1"), baseReceipt2=id("base-receipt-2"), brandReceipt=id("brand-receipt");
  const insertReceiptItem=`INSERT INTO "SaleReturnReceiptItem" (id,"receiptId","saleItemId",quantity,"originalProductId","originalProductBrandId","originalProductName","originalBrandName","idempotencyKey","payloadDigest") VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'${digest}')`;
  await db.query(insertReceiptItem,[baseReceipt1,receipt1,baseItem,1,product,null,"Base Product",null,id("receipt-item-key-1")]);
  await db.query(insertReceiptItem,[baseReceipt2,receipt2,baseItem,2,product,null,"Base Product",null,id("receipt-item-key-2")]);
  await db.query(insertReceiptItem,[brandReceipt,receipt1,brandItem,1,brandProduct,productBrand,"Brand Product",id("brand-name"),id("receipt-item-key-brand")]);
  await expectError(() => db.query(insertReceiptItem,[id("over-receipt"),receipt2,brandItem,2,brandProduct,productBrand,"Brand Product",id("brand-name"),id("receipt-item-key-over")]),"SaleReturnReceiptItem_planned_quantity_check");
  await expectError(() => db.query(insertReceiptItem,[id("cross-sale"),receipt2,otherItem,1,product,null,"Other Sale",null,id("receipt-item-key-cross")]),"SaleReturnReceiptItem_sale_check");
  const prematureInspection=id("premature-inspection");
  await db.query(`INSERT INTO "SaleReturnInspection" (id,"saleReturnId","inspectedByUserId","inspectedAt","idempotencyKey","payloadDigest") VALUES ($1,$2,$3,NOW(),$4,'${digest}')`,[prematureInspection,saleReturn,admin,id("premature-inspection-key")]);
  await expectError(() => db.query(`INSERT INTO "SaleReturnInspectionItem" (id,"inspectionId","receiptItemId",quantity,outcome,"conditionFinding","idempotencyKey","payloadDigest") VALUES ($1,$2,$3,1,'RESTOCKABLE','Premature',$4,'${digest}')`,[id("premature-inspection-item"),prematureInspection,baseReceipt1,id("premature-inspection-item-key")]),"SaleReturnInspectionItem_receipt_finalized_check");
  await db.query(`DELETE FROM "SaleReturnInspection" WHERE id=$1`,[prematureInspection]);
  await db.query(`UPDATE "SaleReturnReceipt" SET "finalizedByUserId"=$2,"finalizedAt"=NOW() WHERE id=ANY($1::text[])`,[[receipt1,receipt2],staff]);
  await expectError(() => db.query(insertReceiptItem,[id("late-receipt-item"),receipt1,brandItem,1,brandProduct,productBrand,"Brand Product",id("brand-name"),id("receipt-item-key-late")]),undefined,"55000");

  const inspection=id("inspection");
  await db.query(`INSERT INTO "SaleReturnInspection" (id,"saleReturnId","inspectedByUserId","inspectedAt","idempotencyKey","payloadDigest") VALUES ($1,$2,$3,NOW(),$4,'${digest}')`,[inspection,saleReturn,admin,id("inspection-key")]);
  const restockableInspection=id("inspection-restockable"), damagedInspection=id("inspection-damaged"), missingProvenanceInspection=id("inspection-missing-provenance");
  const insertInspectionItem=`INSERT INTO "SaleReturnInspectionItem" (id,"inspectionId","receiptItemId",quantity,outcome,"conditionFinding","idempotencyKey","payloadDigest") VALUES ($1,$2,$3,$4,$5,$6,$7,'${digest}')`;
  await db.query(insertInspectionItem,[restockableInspection,inspection,baseReceipt2,1,"RESTOCKABLE","Sealed and undamaged",id("inspection-item-key-1")]);
  await db.query(insertInspectionItem,[damagedInspection,inspection,baseReceipt2,1,"NOT_RESTOCKABLE","Housing damaged",id("inspection-item-key-2")]);
  await db.query(insertInspectionItem,[missingProvenanceInspection,inspection,brandReceipt,1,"RESTOCKABLE","Physically received; provenance unresolved",id("inspection-item-key-provenance")]);
  await expectError(() => db.query(insertInspectionItem,[id("over-inspection"),inspection,baseReceipt2,1,"RESTOCKABLE","Extra",id("inspection-item-key-over")]),"SaleReturnInspectionItem_received_quantity_check");
  await expectError(() => db.query(`INSERT INTO "SaleReturnDisposition" (id,"saleReturnId","saleItemId",type,quantity,"inspectionItemId","idempotencyKey","payloadDigest","sourceIssueMovementId","originalProductId","originalProductName","updatedAt") VALUES ($1,$2,$3,'RETURNED_RESTOCKABLE',1,$4,$5,'${digest}',$6,$7,'Base Product',NOW())`,[id("premature-disposition"),saleReturn,baseItem,restockableInspection,id("premature-disposition-key"),baseIssue,product]),"SaleReturnDisposition_inspection_check");
  await db.query(`UPDATE "SaleReturnInspection" SET "finalizedByUserId"=$2,"finalizedAt"=NOW() WHERE id=$1`,[inspection,admin]);
  await expectError(() => db.query(insertInspectionItem,[id("late-inspection"),inspection,baseReceipt1,1,"RESTOCKABLE","Late append",id("inspection-item-key-late")]),undefined,"55000");

  const insertDisposition=`INSERT INTO "SaleReturnDisposition" (id,"saleReturnId","saleItemId",type,quantity,reason,"settlementReference","approvedByUserId","approvedAt","inspectionItemId","planItemId","settlementId","idempotencyKey","payloadDigest","sourceIssueMovementId","originalProductId","originalProductBrandId","originalProductName","originalBrandName","updatedAt") VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'${digest}',$14,$15,$16,$17,$18,NOW())`;
  await expectError(() => db.query(insertDisposition,[id("partial-disposition"),saleReturn,brandItem,"RETURNED_RESTOCKABLE",2,"Partial source",null,null,null,missingProvenanceInspection,null,null,id("disposition-key-partial"),null,brandProduct,productBrand,"Brand Product",id("brand-name")]),"SaleReturnDisposition_inspection_check");
  await expectError(() => db.query(insertDisposition,[id("missing-provenance-disposition"),saleReturn,brandItem,"RETURNED_RESTOCKABLE",1,"Missing issue",null,null,null,missingProvenanceInspection,null,null,id("disposition-key-missing-provenance"),null,brandProduct,productBrand,"Brand Product",id("brand-name")]),"SaleReturnDisposition_provenance_check");
  await expectError(() => db.query(insertDisposition,[id("wrong-provenance-disposition"),saleReturn,brandItem,"RETURNED_RESTOCKABLE",1,"Wrong issue",null,null,null,missingProvenanceInspection,null,null,id("disposition-key-wrong-provenance"),baseIssue,brandProduct,productBrand,"Brand Product",id("brand-name")]),"SaleReturnDisposition_inventory_identity_check");
  await expectError(() => db.query(insertDisposition,[id("staff-retained-disposition"),saleReturn,baseItem,"RETAINED_BY_CUSTOMER",1,"Customer arrangement",id("staff-arrangement"),staff,new Date(),null,retainedPlan,settlement,id("disposition-key-staff"),null,product,null,"Base Product",null]),"SaleReturnDisposition_admin_approval_check");
  await db.query(insertDisposition,[id("restockable-disposition"),saleReturn,baseItem,"RETURNED_RESTOCKABLE",1,"Inspected",null,null,null,restockableInspection,null,null,id("disposition-key-restockable"),baseIssue,product,null,"Base Product",null]);
  await db.query(insertDisposition,[id("damaged-disposition"),saleReturn,baseItem,"RETURNED_NOT_RESTOCKABLE",1,"Damaged",null,null,null,damagedInspection,null,null,id("disposition-key-damaged"),null,product,null,"Base Product",null]);
  await db.query(insertDisposition,[id("retained-disposition"),saleReturn,baseItem,"RETAINED_BY_CUSTOMER",1,"Customer arrangement",id("arrangement-reference"),admin,new Date(),null,retainedPlan,settlement,id("disposition-key-retained"),null,product,null,"Base Product",null]);
  const retainedReplay=await db.query(`SELECT "payloadDigest" FROM "SaleReturnDisposition" WHERE "idempotencyKey"=$1`,[id("disposition-key-retained")]);
  assert.equal(retainedReplay.rowCount,1);
  assert.equal(retainedReplay.rows[0].payloadDigest,digest);
  const missingPlan=id("missing-plan");
  await db.query(insertPlan,[missingPlan,saleReturn,brandItem,"MISSING_UNRESOLVED",1,"Unresolved",null,null,null,admin,id("plan-key-missing"),brandProduct,productBrand,"Brand Product",id("brand-name")]);
  await expectError(() => db.query(insertDisposition,[id("conflicting-replay"),saleReturn,brandItem,"MISSING_UNRESOLVED",1,"Different payload",null,null,null,null,missingPlan,null,id("disposition-key-retained"),null,brandProduct,productBrand,"Brand Product",id("brand-name")]),"SaleReturnDisposition_idempotencyKey_key","23505");
  assert.equal((await db.query(`SELECT count(*)::int AS count FROM "InventoryMovement" WHERE type='RETURN_RESTOCK'`)).rows[0].count,0);
  await expectError(() => db.query(`UPDATE "SaleReturnReceipt" SET notes='Changed' WHERE id=$1`,[receipt1]), undefined, "55000");
  await expectError(() => db.query(`DELETE FROM "SaleReturnReceiptItem" WHERE id=$1`,[baseReceipt1]), undefined, "55000");
  await expectError(() => db.query(`UPDATE "SaleReturnInspection" SET notes='Changed' WHERE id=$1`,[inspection]), undefined, "55000");
  await expectError(() => db.query(`UPDATE "SaleReturnInspectionItem" SET "conditionFinding"='Changed' WHERE id=$1`,[restockableInspection]), undefined, "55000");
  await expectError(() => db.query(`DELETE FROM "SaleReturnDisposition" WHERE id=$1`,[id("damaged-disposition")]), undefined, "55000");
  await expectError(() => db.query(`UPDATE "SaleReturnPlanItem" SET reason='Changed' WHERE id=$1`,[retainedPlan]), undefined, "55000");
  await db.query("COMMIT");

  const atomicReceipt=id("atomic-receipt"), atomicReceiptItem=id("atomic-receipt-item");
  await db.query("BEGIN");
  await db.query(`INSERT INTO "SaleReturnReceipt" (id,"saleReturnId","receivedByUserId","receivedAt","idempotencyKey","payloadDigest") VALUES ($1,$2,$3,NOW(),$4,'${digest}')`,[atomicReceipt,saleReturn,staff,id("atomic-receipt-key")]);
  await db.query(insertReceiptItem,[atomicReceiptItem,atomicReceipt,concurrentItem,1,product,null,"Concurrent Product",null,id("atomic-receipt-item-key")]);
  await db.query(`UPDATE "SaleReturnReceipt" SET "finalizedByUserId"=$2,"finalizedAt"=NOW() WHERE id=$1`,[atomicReceipt,staff]);
  await db.query("ROLLBACK");
  assert.equal((await db.query(`SELECT count(*)::int AS count FROM "SaleReturnReceipt" WHERE id=$1`,[atomicReceipt])).rows[0].count,0);

  const concurrentReceipt1=id("concurrent-receipt-1"), concurrentReceipt2=id("concurrent-receipt-2");
  await db.query(`INSERT INTO "SaleReturnReceipt" (id,"saleReturnId","receivedByUserId","receivedAt","idempotencyKey","payloadDigest") VALUES ($1,$3,$4,NOW(),$5,'${digest}'),($2,$3,$4,NOW(),$6,'${digest}')`,[concurrentReceipt1,concurrentReceipt2,saleReturn,staff,id("concurrent-receipt-key-1"),id("concurrent-receipt-key-2")]);
  const c1=new Client({connectionString:url}), c2=new Client({connectionString:url}); await Promise.all([c1.connect(),c2.connect()]);
  const concurrentValues1=[id("concurrent-item-1"),concurrentReceipt1,concurrentItem,2,product,null,"Concurrent Product",null,id("concurrent-item-key-1")];
  const concurrentValues2=[id("concurrent-item-2"),concurrentReceipt2,concurrentItem,2,product,null,"Concurrent Product",null,id("concurrent-item-key-2")];
  const concurrentResults=await Promise.allSettled([c1.query(insertReceiptItem,concurrentValues1),c2.query(insertReceiptItem,concurrentValues2)]);
  await Promise.all([c1.end(),c2.end()]);
  assert.equal(concurrentResults.filter((result)=>result.status==="fulfilled").length,1);
  assert.equal(concurrentResults.filter((result)=>result.status==="rejected" && result.reason?.constraint==="SaleReturnReceiptItem_planned_quantity_check").length,1);
  assert.equal((await db.query(`SELECT COALESCE(SUM(ri.quantity),0)::int AS quantity FROM "SaleReturnReceiptItem" ri JOIN "SaleReturnReceipt" r ON r.id=ri."receiptId" WHERE r."saleReturnId"=$1 AND ri."saleItemId"=$2`,[saleReturn,concurrentItem])).rows[0].quantity,2);
  await db.query(`UPDATE "SaleReturnReceipt" SET "finalizedByUserId"=$2,"finalizedAt"=NOW() WHERE id=ANY($1::text[])`,[[concurrentReceipt1,concurrentReceipt2],staff]);
  const successfulReceiptItem=(await db.query(`SELECT ri.id FROM "SaleReturnReceiptItem" ri JOIN "SaleReturnReceipt" r ON r.id=ri."receiptId" WHERE r."saleReturnId"=$1 AND ri."saleItemId"=$2`,[saleReturn,concurrentItem])).rows[0].id;
  const concurrentInspection1=id("concurrent-inspection-1"), concurrentInspection2=id("concurrent-inspection-2");
  await db.query(`INSERT INTO "SaleReturnInspection" (id,"saleReturnId","inspectedByUserId","inspectedAt","idempotencyKey","payloadDigest") VALUES ($1,$3,$4,NOW(),$5,'${digest}'),($2,$3,$4,NOW(),$6,'${digest}')`,[concurrentInspection1,concurrentInspection2,saleReturn,admin,id("concurrent-inspection-key-1"),id("concurrent-inspection-key-2")]);
  const i1=new Client({connectionString:url}), i2=new Client({connectionString:url}); await Promise.all([i1.connect(),i2.connect()]);
  const concurrentInspectionResults=await Promise.allSettled([
    i1.query(`INSERT INTO "SaleReturnInspectionItem" (id,"inspectionId","receiptItemId",quantity,outcome,"conditionFinding","idempotencyKey","payloadDigest") VALUES ($1,$2,$3,2,'RESTOCKABLE','Concurrent inspection',$4,'${digest}')`,[id("concurrent-inspection-item-1"),concurrentInspection1,successfulReceiptItem,id("concurrent-inspection-item-key-1")]),
    i2.query(`INSERT INTO "SaleReturnInspectionItem" (id,"inspectionId","receiptItemId",quantity,outcome,"conditionFinding","idempotencyKey","payloadDigest") VALUES ($1,$2,$3,2,'RESTOCKABLE','Concurrent inspection',$4,'${digest}')`,[id("concurrent-inspection-item-2"),concurrentInspection2,successfulReceiptItem,id("concurrent-inspection-item-key-2")]),
  ]);
  await Promise.all([i1.end(),i2.end()]);
  assert.equal(concurrentInspectionResults.filter((result)=>result.status==="fulfilled").length,1);
  assert.equal(concurrentInspectionResults.filter((result)=>result.status==="rejected" && result.reason?.constraint==="SaleReturnInspectionItem_received_quantity_check").length,1);
  console.log("PASS durable Sale return evidence PostgreSQL integration tests");
} catch (error) {
  await db.query("ROLLBACK").catch(()=>undefined);
  throw error;
} finally {
  await db.end();
}
