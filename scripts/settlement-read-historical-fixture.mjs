import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFile, mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";

const revisionMigration = "20261125230000_add_sale_settlement_revisions";
export const historicalApprovalScope = {
  saleId: "read-legacy-sale", cancellationId: "read-legacy-cancellation", settlementId: "read-legacy-settlement",
};
export const historicalRefundScope = (kind) => ({
  saleId: `read-history-sale-${kind}`, cancellationId: `read-history-cancel-${kind}`,
  settlementId: `read-history-parent-${kind}`,
});

// The B.2 guard rejects new unversioned approval. Seed this synthetic row before
// deploying that guard, with the complete migration history still applied by Prisma.
export async function migrateWithHistoricalSettlementFixture(db, verifiedTestUrl) {
  const tempRoot = resolve(tmpdir());
  const stage = resolve(await mkdtemp(join(tempRoot, "isdc-read-fixture-")));
  if (dirname(stage) !== tempRoot || !basename(stage).startsWith("isdc-read-fixture-")) {
    throw new Error("Unexpected historical fixture directory.");
  }
  const run = config => execFileSync(process.execPath,
    ["node_modules/prisma/build/index.js", "migrate", "deploy", "--config", config],
    { env: { ...process.env, DATABASE_URL: verifiedTestUrl }, stdio: ["ignore", "pipe", "pipe"], timeout: 120_000 });
  try {
    const source = "prisma/migrations";
    const names = (await readdir(source, { withFileTypes: true })).filter(entry => entry.isDirectory()).map(entry => entry.name).sort();
    const boundary = names.indexOf(revisionMigration);
    if (boundary !== 13) throw new Error("Historical settlement fixture requires exactly thirteen pre-revision migrations.");
    const config = join(stage, "prisma.config.mjs");
    await mkdir(join(stage, "migrations"));
    await copyFile("prisma/schema.prisma", join(stage, "schema.prisma"));
    await copyFile(join(source, "migration_lock.toml"), join(stage, "migrations", "migration_lock.toml"));
    for (const name of names.slice(0, boundary)) {
      await mkdir(join(stage, "migrations", name));
      await copyFile(join(source, name, "migration.sql"), join(stage, "migrations", name, "migration.sql"));
    }
    await writeFile(config, 'export default { schema: "./schema.prisma", migrations: { path: "./migrations" }, datasource: { url: process.env.DATABASE_URL } };\n');
    run(config);
    await db.query(`INSERT INTO "Vehicle" (id,"registrationNumber","vehicleType","lastMaintenanceDate",notes)
      VALUES ('read-legacy-vehicle',' wp pa-0099 ','Van','2024-06-15','Legacy note')`);
    await db.query(`
      BEGIN;
      INSERT INTO "User" (id,username,"passwordHash",role,"isActive","updatedAt")
        VALUES ('read-legacy-admin','Historical approver fixture','disabled-fixture','ADMIN',false,NOW());
      INSERT INTO "Customer" (id,"fullName",nic,mobile,address,"updatedAt")
        VALUES ('read-legacy-customer','Synthetic legacy customer','299999999993','0779999993','Synthetic',NOW());
      INSERT INTO "Sale" (id,"billNumber","customerId","totalAmount","advancePayment","updatedAt")
        VALUES ('read-legacy-sale','9988','read-legacy-customer',200,20,NOW());
      INSERT INTO "SaleCancellation" (id,"saleId",status,reason,"requestedByUserId","approvedByUserId","approvedAt",
        "originalSaleStatus","originalSaleUpdatedAt","grossReceivedSnapshot","updatedAt")
        VALUES ('read-legacy-cancellation','read-legacy-sale','SETTLEMENT_PENDING','Synthetic cancellation',
          'read-legacy-admin','read-legacy-admin',NOW(),'ACTIVE',NOW(),20,NOW());
      INSERT INTO "SaleCancellationSettlement" (id,"cancellationId",status,"grossReceived","approvedRetainedAmount",
        "retentionReason","retentionApprovedByUserId","retentionApprovedAt","updatedAt")
        VALUES ('read-legacy-settlement','read-legacy-cancellation','PENDING_REFUND',20,5,
         'Synthetic historical agreement','read-legacy-admin',NOW(),NOW());
      INSERT INTO "SaleReturn" (id,"cancellationId","requestedByUserId","updatedAt")
        VALUES ('read-legacy-return','read-legacy-cancellation','read-legacy-admin',NOW());
      COMMIT;
    `);
    const guardBoundary = names.indexOf("20261126092000_guard_refund_planning");
    if (guardBoundary !== 16) throw new Error("Historical refund fixture requires exactly sixteen pre-guard migrations.");
    for (const name of names.slice(boundary, guardBoundary)) {
      await mkdir(join(stage, "migrations", name));
      await copyFile(join(source, name, "migration.sql"), join(stage, "migrations", name, "migration.sql"));
    }
    run(config);
    const kinds = ["planned","paid","partial","reversed","invalid","ambiguous","approved-ambiguous",
      "approved-legacy", "approved-failed", "approved-reversed"];
    for (const [index, kind] of kinds.entries()) {
      const { saleId, cancellationId, settlementId } = historicalRefundScope(kind);
      await db.query(`INSERT INTO "Sale" (id,"billNumber","customerId","totalAmount","advancePayment","updatedAt")
        VALUES ($1,$2,'read-legacy-customer',100,100,NOW())`, [saleId,String(9970+index)]);
      await db.query(`INSERT INTO "SaleCancellation" (id,"saleId",status,reason,"requestedByUserId","approvedByUserId",
        "approvedAt","originalSaleStatus","originalSaleUpdatedAt","grossReceivedSnapshot","updatedAt")
        VALUES ($1,$2,'SETTLEMENT_PENDING','Synthetic','read-legacy-admin','read-legacy-admin',NOW(),'ACTIVE',NOW(),100,NOW())`,
      [cancellationId,saleId]);
      await db.query(`INSERT INTO "SaleCancellationSettlement" (id,"cancellationId",status,"grossReceived","completedByUserId","completedAt","updatedAt")
        VALUES ($1,$2,CASE WHEN $3::boolean THEN 'COMPLETED'::"SaleSettlementStatus" ELSE 'DRAFT'::"SaleSettlementStatus" END,
          100,CASE WHEN $3 THEN 'read-legacy-admin' END,CASE WHEN $3 THEN NOW() END,NOW())`,
      [settlementId,cancellationId,kind==="reversed"]);
      if (kind.startsWith("approved-")) {
        const revisionId = kind === "approved-ambiguous" ? "c3-legacy-approved-revision" : `c5-legacy-${kind}`;
        const evidence = { version: 1, saleId, advance: "100.00", payments: [] };
        await db.query("BEGIN");
        try {
          await db.query(`INSERT INTO "SaleSettlementRevision" (id,"settlementId","revisionNumber","advanceSnapshot",
            "postedSnapshot","grossSnapshot","financialEvidence","financialDigest","capturedById","proposedById","updatedAt")
            VALUES ($1,$2,1,100,0,100,$3,$4,'read-legacy-admin','read-legacy-admin',NOW())`,
          [revisionId,settlementId,evidence,createHash("sha256").update(JSON.stringify(evidence)).digest("hex")]);
          await db.query(`UPDATE "SaleSettlementRevision" SET status='APPROVED',version=2,
            "approvedRetainedAmount"=0,"approvedById"='read-legacy-admin',"approvedAt"=NOW() WHERE id=$1`,[revisionId]);
          await db.query(`UPDATE "SaleCancellationSettlement" SET "currentApprovedRevisionId"=$2,
            "retentionApprovedByUserId"='read-legacy-admin',"retentionApprovedAt"=NOW() WHERE id=$1`,[settlementId,revisionId]);
          await db.query("COMMIT");
        } catch (error) { await db.query("ROLLBACK"); throw error; }
      }
      await db.query(`INSERT INTO "SaleRefund" (id,"settlementId",amount,method,recipient,"idempotencyKey","requestedByUserId","updatedAt")
        VALUES ($1::text,$2,$3,'CASH','Synthetic',$1::text,'read-legacy-admin',NOW())`,[`legacy-plan-${kind}`,settlementId,kind==="invalid"?101:7]);
      if (kind === "approved-failed") {
        await db.query(`INSERT INTO "SaleRefund"
          (id,"settlementId",amount,method,recipient,status,"idempotencyKey","requestedByUserId","initiatedAt","failedAt","failureReason","updatedAt")
          VALUES ('c5-historical-failed',$1,4,'CASH','Synthetic','FAILED','c5-historical-failed',
            'read-legacy-admin',NOW(),NOW(),'Synthetic failure after initiation',NOW())`, [settlementId]);
        continue;
      }
      if (kind==="ambiguous" || kind==="approved-ambiguous") {
        await db.query(`INSERT INTO "SaleRefund"
          (id,"settlementId",amount,method,recipient,status,"idempotencyKey","requestedByUserId","failedAt","failureReason","updatedAt")
          VALUES ($2::text,$1,4,'CASH','Synthetic','FAILED',$2::text,
            'read-legacy-admin',NOW(),'Synthetic uncertain initiation',NOW())`,[settlementId,`legacy-ambiguous-${kind}`]);
          if (kind==="approved-ambiguous") {
            await db.query(`INSERT INTO "SaleRefund"
              (id,"settlementId",amount,method,recipient,status,"idempotencyKey","requestedByUserId",
                "confirmedByUserId","initiatedAt","paidAt","updatedAt")
              VALUES ('c4-legacy-paid',$1,2,'CASH','Synthetic','PAID','c4-legacy-paid',
                'read-legacy-admin','read-legacy-admin',NOW(),NOW(),NOW())`,[settlementId]);
          }
        continue;
      }
      if (kind==="planned" || kind==="invalid" || kind==="approved-legacy") continue;
      const refundId = `legacy-paid-${kind}`;
      await db.query(`INSERT INTO "SaleRefund" (id,"settlementId",amount,method,recipient,status,"idempotencyKey","requestedByUserId",
        "confirmedByUserId","initiatedAt","paidAt","updatedAt") VALUES ($1::text,$2,20,'CASH','Synthetic','PAID',$1::text,
        'read-legacy-admin','read-legacy-admin',NOW(),NOW(),NOW())`,[refundId,settlementId]);
      if (kind==="paid") continue;
      await db.query(`INSERT INTO "SaleRefundReversal" (id,"refundId",amount,reason,"idempotencyKey","reversedByUserId","approvedByUserId")
        VALUES ($1::text,$2,$3,'Synthetic',$1::text,'read-legacy-admin','read-legacy-admin')`,
      [`legacy-reversal-${kind}`,refundId,kind==="partial"?8:20]);
      await db.query('UPDATE "SaleRefund" SET status=$2 WHERE id=$1',[refundId,kind==="partial"?"PARTIALLY_REVERSED":"REVERSED"]);
    }
    const collectionBoundary = names.indexOf("20261201120000_add_collection_recording");
    if (collectionBoundary !== 27) throw new Error("Expected the accepted 27-migration collection baseline.");
    for (const name of names.slice(guardBoundary, collectionBoundary)) {
      await mkdir(join(stage, "migrations", name));
      await copyFile(join(source, name, "migration.sql"), join(stage, "migrations", name, "migration.sql"));
    }
    run(config);
    await db.query(`
      INSERT INTO "Employee" (id,"fullName","updatedAt") VALUES ('collection-legacy-employee','Historical collector',NOW());
      INSERT INTO "Sale" (id,"billNumber","customerId","totalAmount","advancePayment","updatedAt")
      VALUES ('collection-legacy-sale','9968','read-legacy-customer',100,0,NOW());
      INSERT INTO "CollectionBatch" (id,"collectionDate","enteredByUserId") VALUES ('collection-legacy-batch','2000-01-01','read-legacy-admin');
      INSERT INTO "Payment" (id,"saleId","collectionBatchId","collectedById",amount,"paymentDate","commissionAmount","updatedAt")
      VALUES ('collection-legacy-payment','collection-legacy-sale','collection-legacy-batch','collection-legacy-employee',1,'2000-01-01',0.1,NOW());
    `);
    const restrictionMigration = names[collectionBoundary + 1];
    if (restrictionMigration !== "20261201180000_add_sale_collection_restrictions") throw new Error("Expected the accepted 28-migration restriction baseline.");
    const collectionMigration = names[collectionBoundary];
    await mkdir(join(stage, "migrations", collectionMigration));
    await copyFile(join(source, collectionMigration, "migration.sql"), join(stage, "migrations", collectionMigration, "migration.sql"));
    run(config);
    await db.query(`UPDATE "Sale" SET status='WRITTEN_OFF' WHERE id='collection-legacy-sale'`);
    await mkdir(join(stage, "migrations", restrictionMigration));
    await copyFile(join(source, restrictionMigration, "migration.sql"), join(stage, "migrations", restrictionMigration, "migration.sql"));
    run(config);
    await db.query(`INSERT INTO "ProductCategory"(id,name,"updatedAt") VALUES ('inventory-legacy-category','Legacy inventory category',NOW());
      INSERT INTO "Brand"(id,name,"updatedAt") VALUES ('inventory-legacy-brand','Legacy inventory brand',NOW());
      INSERT INTO "Product"(id,name,"categoryId",price,"stockQuantity","updatedAt") VALUES
        ('inventory-legacy-product','Legacy Balances','inventory-legacy-category',100,9,NOW()),
        ('inventory-legacy-duplicate',' legacy balances ','inventory-legacy-category',200,11,NOW());
      INSERT INTO "ProductBrand"(id,"productId","brandId",price,"stockQuantity","updatedAt") VALUES
        ('inventory-legacy-variant','inventory-legacy-product','inventory-legacy-brand',300,7,NOW());`);
    const costMigration = "20261203190000_add_inventory_costing";
    const employeeMigration = "20261205100000_add_employee_operations";
    const deferredMigration = "20261206100000_add_deferred_inventory";
    const orderMigration = "20261206110000_add_product_registration_order";
    const commissionMigration = "20261206120000_add_sales_commission_sources";
    const employmentMigration = "20261206130000_add_employee_employment_periods";
    const financialMigration = "20261206140000_add_employee_commission_adjustments";
    const vehicleMigration = "20261207100000_vehicle_management";
    const saleCorrectionMigration = "20261208100000_sale_correction_foundation";
    const collectionAreaMigration = "20261208120000_collection_area_registry";
    const collectionSubmissionMigration = "20261208140000_collection_submission";
    if (names.length < 42 || names[31] !== costMigration || names[32] !== employeeMigration || names[33] !== deferredMigration ||
      names[34] !== orderMigration || names[35] !== commissionMigration || names[36] !== employmentMigration ||
      names[37] !== financialMigration || names[38] !== vehicleMigration || names[39] !== saleCorrectionMigration ||
      names[40] !== collectionAreaMigration || names[41] !== collectionSubmissionMigration) throw new Error("Unexpected migration sequence.");
    for (const name of names.slice(collectionBoundary + 2, 31)) {
      await mkdir(join(stage, "migrations", name));
      await copyFile(join(source, name, "migration.sql"), join(stage, "migrations", name, "migration.sql"));
    }
    run(config);
    const inventorySnapshot = async (afterUpgrade) => {
      const columns = {
        Product: ["buyingPrice", "buyingReference", "knownInventoryCost", "inventoryCostKnown"],
        ProductBrand: ["buyingPrice", "buyingReference", "knownInventoryCost", "inventoryCostKnown"],
        InventoryMovement: ["costBasis", "movementCost", "previousKnownCost", "resultingKnownCost", "previousCostKnown", "resultingCostKnown", "purchaseUnitCost"],
        ProductPriceChange: ["priceType"],
        Sale: [], SaleItem: [], Installment: [], Payment: [], SaleReturnDisposition: [],
      };
      const snapshot = {};
      for (const [table, additions] of Object.entries(columns)) {
        snapshot[table] = (await db.query(`SELECT (to_jsonb(t) - $1::text[])::text AS record FROM "${table}" t ORDER BY id`,
          [afterUpgrade ? additions : []])).rows;
      }
      return snapshot;
    };
    const beforeCosting = await inventorySnapshot(false);
    for (const name of [costMigration]) {
      await mkdir(join(stage, "migrations", name));
      await copyFile(join(source, name, "migration.sql"), join(stage, "migrations", name, "migration.sql"));
    }
    run(config);
    const afterCosting = await inventorySnapshot(true);
    if (JSON.stringify(beforeCosting) !== JSON.stringify(afterCosting)) throw new Error("The costing migration changed historical records.");
    const fabricatedCost = await db.query(`
      SELECT 1 FROM "Product" WHERE "buyingPrice" IS NOT NULL OR "inventoryCostKnown" OR "knownInventoryCost" <> 0
      UNION ALL SELECT 1 FROM "ProductBrand" WHERE "buyingPrice" IS NOT NULL OR "inventoryCostKnown" OR "knownInventoryCost" <> 0
      UNION ALL SELECT 1 FROM "InventoryMovement" WHERE "costBasis" IS NOT NULL OR "movementCost" IS NOT NULL
      LIMIT 1
    `);
    if (fabricatedCost.rowCount) throw new Error("The costing migration fabricated legacy cost evidence.");
    console.log("PASS historical upgrade from 31 to 32 migrations with unchanged inventory and financial records");
    await db.query(`UPDATE "User" SET "employeeId"='collection-legacy-employee' WHERE id='read-legacy-admin';
      UPDATE "Employee" SET "commissionRate"=7.25 WHERE id='collection-legacy-employee'`);
    const employeeSnapshot = async (upgraded) => {
      const snapshot = {};
      for (const table of ["Employee", "User", "Sale", "Payment"]) {
        snapshot[table] = (await db.query(`SELECT (to_jsonb(t) - $1::text[])::text AS record FROM "${table}" t ORDER BY id`,
          [upgraded && table === "Employee" ? ["nic", "additionalMobile", "joiningDate", "resignationDate", "profileVersion"] : []])).rows;
      }
      return snapshot;
    };
    const beforeEmployees = await employeeSnapshot(false);
    await mkdir(join(stage, "migrations", employeeMigration));
    await copyFile(join(source, employeeMigration, "migration.sql"), join(stage, "migrations", employeeMigration, "migration.sql"));
    run(config);
    if (JSON.stringify(beforeEmployees) !== JSON.stringify(await employeeSnapshot(true))) throw new Error("The employee migration changed historical records.");
    const fabricatedEmployees = await db.query(`SELECT 1 FROM "Employee" WHERE "nic" IS NOT NULL OR "joiningDate" IS NOT NULL OR "resignationDate" IS NOT NULL
      UNION ALL SELECT 1 FROM "EmployeeAssignment" UNION ALL SELECT 1 FROM "EmployeeAttendance" LIMIT 1`);
    if (fabricatedEmployees.rowCount) throw new Error("The employee migration fabricated employee history.");
    console.log("PASS upgrade from 32 to 33 with preserved legacy employees, linked users, rates, sales and payments");
    await db.query(`INSERT INTO "Product"(id,name,price,"stockQuantity","updatedAt")
      VALUES ('pre-deferred-known-cost','Previously costed stock',1000,7,now())`);
    await db.query(`BEGIN;
      INSERT INTO "InventoryCommand"(id,"actorId",key,digest,kind,result)
      VALUES ('pre-deferred-cost-command','read-legacy-admin',gen_random_uuid(),'fixture','COST_INITIALIZATION',
        '{"productId":"pre-deferred-known-cost","initialization":{"variantId":null,"stock":7,"previousKnownCost":"0","resultingKnownCost":"3500"}}');
      UPDATE "Product" SET "knownInventoryCost"=3500,"inventoryCostKnown"=true WHERE id='pre-deferred-known-cost';
      COMMIT;`);
    const beforeDeferred = await inventorySnapshot(false);
    await mkdir(join(stage, "migrations", deferredMigration));
    await copyFile(join(source, deferredMigration, "migration.sql"), join(stage, "migrations", deferredMigration, "migration.sql"));
    run(config);
    const afterDeferred = { ...await inventorySnapshot(false) };
    for (const [table, key] of [["Product", "stockInitialized"], ["ProductBrand", "stockInitialized"], ["SaleItem", "stockDeducted"]]) {
      afterDeferred[table] = (await db.query(`SELECT (to_jsonb(t) - $1)::text AS record FROM "${table}" t ORDER BY id`, [key])).rows;
      if ((await db.query(`SELECT 1 FROM "${table}" WHERE NOT "${key}" LIMIT 1`)).rowCount) {
        throw new Error("Deferred inventory migration changed legacy stock-handling state.");
      }
    }
    if (JSON.stringify(beforeDeferred) !== JSON.stringify(afterDeferred)) throw new Error("The deferred inventory migration changed historical records.");
    console.log("PASS 33-to-34 upgrade preserved existing stock, costs, sales and financial evidence");
    const beforeOrdering = await inventorySnapshot(false);
    await mkdir(join(stage, "migrations", orderMigration));
    await copyFile(join(source, orderMigration, "migration.sql"), join(stage, "migrations", orderMigration, "migration.sql"));
    run(config);
    const afterOrdering = await inventorySnapshot(false);
    afterOrdering.Product = (await db.query(`SELECT (to_jsonb(t) - 'registrationOrder')::text AS record FROM "Product" t ORDER BY id`)).rows;
    if (JSON.stringify(beforeOrdering) !== JSON.stringify(afterOrdering) ||
      (await db.query('SELECT 1 FROM "Product" WHERE "registrationOrder" IS NOT NULL LIMIT 1')).rowCount) {
      throw new Error("The ordering migration changed historical inventory or fabricated legacy registration order.");
    }
    console.log("PASS 34-to-35 upgrade preserved inventory and financial records without assigning historical sequence numbers");
    const beforeCommission = await inventorySnapshot(false);
    await mkdir(join(stage, "migrations", commissionMigration));
    await copyFile(join(source, commissionMigration, "migration.sql"), join(stage, "migrations", commissionMigration, "migration.sql"));
    run(config);
    const afterCommission = await inventorySnapshot(false);
    for (const table of ["Product", "ProductBrand"]) {
      afterCommission[table] = (await db.query(`SELECT (to_jsonb(t) - 'salesCommission')::text AS record FROM "${table}" t ORDER BY id`)).rows;
      if ((await db.query(`SELECT 1 FROM "${table}" WHERE "salesCommission" IS NOT NULL LIMIT 1`)).rowCount) {
        throw new Error("Migration fabricated historical commission rates.");
      }
    }
    afterCommission.Payment = (await db.query(`SELECT
      (to_jsonb(t) - 'collectionExpense' - 'expenseDescription')::text AS record FROM "Payment" t ORDER BY id`)).rows;
    if (JSON.stringify(beforeCommission) !== JSON.stringify(afterCommission) ||
      (await db.query('SELECT 1 FROM "EmployeeCommissionSource" LIMIT 1')).rowCount) {
      throw new Error("Commission migration changed historical records or fabricated earnings.");
    }
    console.log("PASS 35-to-36 upgrade preserved historical records and left legacy commissions unknown");
    const beforeEmployment = await employeeSnapshot(false);
    await mkdir(join(stage, "migrations", employmentMigration));
    await copyFile(join(source, employmentMigration, "migration.sql"), join(stage, "migrations", employmentMigration, "migration.sql"));
    run(config);
    const afterEmployment = await employeeSnapshot(false);
    afterEmployment.Employee = (await db.query(`SELECT
      (to_jsonb(e) - 'drivesForSales' - 'drivesForCollections')::text AS record FROM "Employee" e ORDER BY id`)).rows;
    if (JSON.stringify(beforeEmployment) !== JSON.stringify(afterEmployment) ||
      (await db.query(`SELECT 1 FROM "Employee" e LEFT JOIN "EmployeeEmploymentPeriod" p ON p."employeeId"=e.id
        WHERE (e."joiningDate" IS NULL AND p.id IS NOT NULL)
          OR (e."joiningDate" IS NOT NULL AND (p."startsOn" IS DISTINCT FROM e."joiningDate"
             OR p."endsOn" IS DISTINCT FROM e."resignationDate")) LIMIT 1`)).rowCount) {
      throw new Error("Employment upgrade did not preserve existing profiles and known dates.");
    }
    console.log("PASS 36-to-37 employment upgrade preserved legacy profiles and dates");
    const beforeFinance = await inventorySnapshot(false);
    await mkdir(join(stage, "migrations", financialMigration));
    await copyFile(join(source, financialMigration, "migration.sql"), join(stage, "migrations", financialMigration, "migration.sql"));
    run(config);
    if (JSON.stringify(beforeFinance) !== JSON.stringify(await inventorySnapshot(false)) ||
      (await db.query(`SELECT 1 FROM "EmployeeCommissionAdjustment" UNION ALL SELECT 1 FROM "EmployeeCommissionPayment"
        UNION ALL SELECT 1 FROM "EmployeeCommissionDayPolicy" LIMIT 1`)).rowCount) {
      throw new Error("Commission finance upgrade changed inventory or fabricated financial evidence.");
    }
    console.log("PASS 37-to-38 commission finance upgrade preserved records without inventing financial evidence");
    const legacyVehicleBefore = (await db.query(`SELECT id,"registrationNumber","vehicleType","lastMaintenanceDate",notes FROM "Vehicle" WHERE id='read-legacy-vehicle'`)).rows[0];
    await mkdir(join(stage, "migrations", vehicleMigration));
    await copyFile(join(source, vehicleMigration, "migration.sql"), join(stage, "migrations", vehicleMigration, "migration.sql"));
    run(config);
    const legacyVehicleAfter = (await db.query(`SELECT id,"registrationNumber","registrationNormalized",name,"vehicleType","lastMaintenanceDate",notes FROM "Vehicle" WHERE id='read-legacy-vehicle'`)).rows[0];
    if (legacyVehicleAfter.id !== legacyVehicleBefore.id || legacyVehicleAfter.registrationNumber !== "wp pa-0099" ||
      legacyVehicleAfter.registrationNormalized !== "WPPA-0099" || legacyVehicleAfter.name !== "wp pa-0099" ||
      legacyVehicleAfter.vehicleType !== legacyVehicleBefore.vehicleType ||
      legacyVehicleAfter.lastMaintenanceDate.toISOString() !== legacyVehicleBefore.lastMaintenanceDate.toISOString() ||
      legacyVehicleAfter.notes !== legacyVehicleBefore.notes ||
      (await db.query(`SELECT 1 FROM "VehicleDriverDay" UNION ALL SELECT 1 FROM "VehicleMaintenance" UNION ALL SELECT 1 FROM "VehicleExpense" LIMIT 1`)).rowCount) {
      throw new Error("Vehicle upgrade changed legacy identity/details or fabricated vehicle history.");
    }
    console.log("PASS 38-to-39 vehicle upgrade preserved legacy identity and dates without fabricating history");
    const beforeFinancialCorrection = await inventorySnapshot(false);
    await mkdir(join(stage, "migrations", saleCorrectionMigration));
    await copyFile(join(source, saleCorrectionMigration, "migration.sql"), join(stage, "migrations", saleCorrectionMigration, "migration.sql"));
    run(config);
    const afterFinancialCorrection = await inventorySnapshot(false);
    afterFinancialCorrection.Installment = (await db.query(`SELECT (to_jsonb(t) - 'scheduleCurrent')::text AS record FROM "Installment" t ORDER BY id`)).rows;
    if (JSON.stringify(beforeFinancialCorrection) !== JSON.stringify(afterFinancialCorrection) ||
      (await db.query(`SELECT 1 FROM "Installment" WHERE NOT "scheduleCurrent" UNION ALL
        SELECT 1 FROM "SaleCorrection" UNION ALL SELECT 1 FROM "SaleScheduleRevision" LIMIT 1`)).rowCount) {
      throw new Error("Sale Correction migration changed historical financial rows or fabricated correction evidence.");
    }
    console.log("PASS 39-to-40 Sale Correction upgrade preserved historical financial rows and did not fabricate corrections");
    await mkdir(join(stage, "migrations", collectionAreaMigration));
    await copyFile(join(source, collectionAreaMigration, "migration.sql"), join(stage, "migrations", collectionAreaMigration, "migration.sql"));
    run(config);
    if ((await db.query(`SELECT 1 FROM "CollectionArea" LIMIT 1`)).rowCount) {
      throw new Error("Collection Area migration rewrote historical area values into the new registry.");
    }
    console.log("PASS 40-to-41 Collection Area registry migration preserved all historical text without backfill");
    await mkdir(join(stage, "migrations", collectionSubmissionMigration));
    await copyFile(join(source, collectionSubmissionMigration, "migration.sql"), join(stage, "migrations", collectionSubmissionMigration, "migration.sql"));
    run(config);
    if ((await db.query(`SELECT 1 FROM "CollectionSubmission" UNION ALL SELECT 1 FROM "CollectionBatch" WHERE "submissionId" IS NOT NULL LIMIT 1`)).rowCount) {
      throw new Error("Collection submission migration rewrote or fabricated historical receipt identity.");
    }
    console.log("PASS 41-to-42 Collection Submission migration preserved historical collections without fabricated submissions");
    const inventory = await db.query(`SELECT id,"stockQuantity","openingBaseline","lowStockThreshold" FROM "Product"
      WHERE id LIKE 'inventory-legacy-%' UNION ALL SELECT id,"stockQuantity","openingBaseline","lowStockThreshold"
      FROM "ProductBrand" WHERE id='inventory-legacy-variant' ORDER BY id`);
    if (JSON.stringify(inventory.rows.map(row=>[row.id,row.stockQuantity,row.openingBaseline,row.lowStockThreshold])) !==
      JSON.stringify([["inventory-legacy-duplicate",11,11,0],["inventory-legacy-product",9,9,0],["inventory-legacy-variant",7,7,0]])) {
      throw new Error("The inventory cutover changed or fabricated legacy stock balances.");
    }
    const legacySale = await db.query(`
      SELECT status::text, "collectionSuspendedAt",
        (SELECT count(*)::int FROM "CollectionRestrictionEvent" WHERE "saleId"='collection-legacy-sale') AS events
      FROM "Sale" WHERE id='collection-legacy-sale'
    `);
    if (JSON.stringify(legacySale.rows) !== JSON.stringify([{ status: "WRITTEN_OFF", collectionSuspendedAt: null, events: 0 }])) {
      throw new Error("The restrictions migration changed or fabricated historical write-off evidence.");
    }
    const legacy = await db.query(`
      SELECT p.amount::text, p.method, b.kind, b."requestKey" FROM "Payment" p JOIN "CollectionBatch" b
      ON b.id=p."collectionBatchId" WHERE p.id='collection-legacy-payment'
    `);
    if (JSON.stringify(legacy.rows) !== JSON.stringify([{ amount: "1.00", method: null, kind: null, requestKey: null }])) {
      throw new Error("The Collections migration changed historical collection evidence.");
    }
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}
