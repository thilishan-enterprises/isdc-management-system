import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { validateDisposableDatabaseTarget } from "./database-target-safety.mjs";
import "tsx/cjs";

const targetText = process.env.DATABASE_URL;
const expectedDatabase = process.env.ISDC_EXPECTED_TEST_DATABASE;
assert.ok(targetText && expectedDatabase, "The verified disposable database environment is required.");
const target = new URL(targetText);
assert.equal(target.hostname, "127.0.0.1");
assert.equal(decodeURIComponent(target.pathname.slice(1)), expectedDatabase);
validateDisposableDatabaseTarget(targetText, { expectedDatabase, expectedPort: Number(target.port) });
assert.equal(process.env.TEST_DATABASE_URL, undefined);
const client = new Client({ connectionString: targetText, connectionTimeoutMillis: 5000, query_timeout: 15_000 });
const require = createRequire(import.meta.url);
const { saleVehicleOperationDigest } = require("../src/lib/sale-vehicle-management.ts");
let passed = 0;
async function check(label, run) {
  await run();
  passed += 1;
  process.stdout.write(`PASS ${label}\n`);
}
async function rejected(label, run, codes) {
  let error;
  try { await run(); } catch (caught) { error = caught; }
  assert.ok(error, `${label}: operation unexpectedly succeeded`);
  if (codes) assert.ok(codes.includes(error.code), `${label}: unexpected SQLSTATE ${error.code}: ${error.message}`);
  passed += 1;
  process.stdout.write(`PASS ${label} (SQLSTATE ${error.code ?? "unknown"})\n`);
}
async function rollbackRejected(label, run, codes) {
  await client.query("BEGIN");
  try { await rejected(label, run, codes); } finally { await client.query("ROLLBACK"); }
}

try {
  await client.connect();
  const identity = (await client.query("SELECT current_database() db,current_user actor,current_setting('server_version_num')::int version")).rows[0];
  assert.equal(identity.db, expectedDatabase);
  assert.equal(identity.actor, "shell_e2e");
  assert.ok(identity.version >= 160000 && identity.version < 170000);
  process.stdout.write(`VERIFIED disposable PostgreSQL 16 database ${identity.db}; no environment fallback.\n`);

  const admin = (await client.query(`SELECT id FROM "User" WHERE username LIKE 'admin-%' AND role='ADMIN' ORDER BY id LIMIT 1`)).rows[0];
  assert.ok(admin?.id, "Synthetic ADMIN fixture is missing.");
  await client.query(`
    INSERT INTO "Employee" (id,"fullName","joiningDate","drivesForSales","drivesForCollections","isActive","updatedAt")
    VALUES ('sv-fixture-employee','Synthetic SaleVehicle Employee','2020-01-01',true,true,true,NOW());
    INSERT INTO "Customer" (id,"fullName",nic,mobile,address,"createdAt","updatedAt")
    VALUES ('sv-fixture-customer','Synthetic SaleVehicle Customer','SV-NIC-001','0710001001','Disposable fixture',NOW(),NOW());
    INSERT INTO "Vehicle" (id,name,"registrationNumber","registrationNormalized","updatedAt")
    VALUES ('sv-fixture-vehicle-a','Synthetic Van A','SV-001','SV-001',NOW()),('sv-fixture-vehicle-b','Synthetic Van B','SV-002','SV-002',NOW());
    INSERT INTO "Sale" (id,"billNumber","customerId","salesEmployeeId","saleDate","totalAmount","advancePayment",status,"createdAt","updatedAt")
    VALUES ('sv-sale-initial','SV-BILL-INITIAL','sv-fixture-customer','sv-fixture-employee',CURRENT_DATE,100,0,'ACTIVE',NOW(),NOW()),
      ('sv-sale-delete','SV-BILL-DELETE','sv-fixture-customer','sv-fixture-employee',CURRENT_DATE,100,0,'ACTIVE',NOW(),NOW()),
      ('sv-sale-associated-active','SV-BILL-ACTIVE','sv-fixture-customer','sv-fixture-employee',CURRENT_DATE,100,0,'ACTIVE',NOW(),NOW()),
      ('sv-sale-associated-inactive','SV-BILL-INACTIVE','sv-fixture-customer','sv-fixture-employee',CURRENT_DATE,100,0,'ACTIVE',NOW(),NOW());
  `);
  await check("every new live Sale receives its stable SaleIdentity through the database trigger", async () => {
    const rows = (await client.query(`SELECT id,"saleId","originalBillNumber" FROM "SaleIdentity"
      WHERE id=ANY($1::text[]) ORDER BY id`, [["sv-sale-initial","sv-sale-delete","sv-sale-associated-active","sv-sale-associated-inactive"]])).rows;
    assert.equal(rows.length, 4);
    assert.ok(rows.every(row => row.id === row.saleId));
    assert.deepEqual(rows.map(row => row.originalBillNumber).sort(), ["SV-BILL-ACTIVE","SV-BILL-DELETE","SV-BILL-INACTIVE","SV-BILL-INITIAL"]);
  });
  const movementTriggerRows = (await client.query(`SELECT t.tgname,p.proname
    FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace
    JOIN pg_proc p ON p.oid=t.tgfoid
    WHERE n.nspname='public' AND c.relname='InventoryMovement' AND NOT t.tgisinternal
      AND t.tgname IN ('InventoryMovement_identity_guard','InventoryMovement_sale_identity_guard','InventoryMovement_immutable_guard')
    ORDER BY t.tgname`)).rows;
  await check("existing inventory provenance and immutability triggers coexist with the distinct sale-identity trigger", async () => {
    assert.deepEqual(movementTriggerRows, [
      { tgname: "InventoryMovement_identity_guard", proname: "validate_inventory_movement_identity" },
      { tgname: "InventoryMovement_immutable_guard", proname: "prevent_immutable_sale_evidence_change" },
      { tgname: "InventoryMovement_sale_identity_guard", proname: "sale_identity_guard_reference" },
    ]);
  });
  await client.query(`INSERT INTO "InventoryMovement" (id,"productId","productNameSnapshot",type,direction,quantity,"saleId","actorUserId",reason,"originatingEventKey")
    VALUES ('sv-inventory-delete','audit-product','Audit Product','MANUAL_ADJUSTMENT','IN',1,'sv-sale-delete',$1,
      'Synthetic immutable sale evidence detach probe','SV-INVENTORY-DELETE')`, [admin.id]);
  await check("new sale-identity trigger backfills the pointer while existing inventory trigger accepts a valid movement", async () => {
    assert.deepEqual((await client.query(`SELECT "saleId","saleIdentityId" FROM "InventoryMovement" WHERE id='sv-inventory-delete'`)).rows[0], {
      saleId: "sv-sale-delete", saleIdentityId: "sv-sale-delete",
    });
  });
  await rollbackRejected("existing inventory trigger still rejects a brand belonging to another product", () => client.query(`
    INSERT INTO "InventoryMovement" (id,"productId","productBrandId","productNameSnapshot","productBrandIdSnapshot","brandNameSnapshot",
      type,direction,quantity,"actorUserId",reason,"originatingEventKey")
    VALUES ('sv-inventory-bad-brand','audit-product-extra','audit-product-brand','Audit Product Extra','audit-product-brand','Audit Brand',
      'MANUAL_ADJUSTMENT','IN',1,$1,'Synthetic invalid brand identity','SV-INVENTORY-BAD-BRAND')`, [admin.id]), ["23514"]);
  await rollbackRejected("inventory evidence cannot detach its live Sale pointer while the Sale exists", () => client.query(`
    UPDATE "InventoryMovement" SET "saleId"=NULL WHERE id='sv-inventory-delete'`), ["55000"]);
  await rollbackRejected("SaleIdentity original bill identity UPDATE is rejected", () => client.query(`UPDATE "SaleIdentity" SET "originalBillNumber"='SV-FORGED' WHERE id='sv-sale-initial'`), ["23514"]);
  await rollbackRejected("SaleIdentity DELETE is rejected", () => client.query(`DELETE FROM "SaleIdentity" WHERE id='sv-sale-initial'`), ["23514"]);
  await rollbackRejected("ordinary SaleIdentity TRUNCATE is rejected by its referencing foreign keys", () => client.query(`TRUNCATE "SaleIdentity"`), ["0A000"]);
  const protectedIdentitySnapshot = (await client.query(`
    SELECT (SELECT count(*)::int FROM "SaleIdentity") identities,
      (SELECT count(*)::int FROM "SaleVehicle") associations,
      (SELECT count(*)::int FROM "SaleVehicleEvent") events,
      (SELECT count(*)::int FROM "SaleRegistrationSubmission") receipts,
      (SELECT count(*)::int FROM "SaleItem") items,
      (SELECT count(*)::int FROM "Payment") payments
  `)).rows[0];
  await rollbackRejected("SaleIdentity TRUNCATE CASCADE reaches the explicit identity protection", () => client.query(`TRUNCATE "SaleIdentity" CASCADE`), ["55000"]);
  await check("rollback-only SaleIdentity TRUNCATE CASCADE leaves identities and dependent historical evidence unchanged", async () => {
    assert.deepEqual((await client.query(`
      SELECT (SELECT count(*)::int FROM "SaleIdentity") identities,
        (SELECT count(*)::int FROM "SaleVehicle") associations,
        (SELECT count(*)::int FROM "SaleVehicleEvent") events,
        (SELECT count(*)::int FROM "SaleRegistrationSubmission") receipts,
        (SELECT count(*)::int FROM "SaleItem") items,
        (SELECT count(*)::int FROM "Payment") payments
    `)).rows[0], protectedIdentitySnapshot);
  });
  await rollbackRejected("physical Sale deletion without a matching tombstone is rejected", () => client.query(`DELETE FROM "Sale" WHERE id='sv-sale-initial'`), ["55000"]);

  const event = async ({ id, parent, sequence, eventType, previousVehicleId, newVehicleId, previousActive, newActive,
    previousLink = null, newLink = "NONE", previousSource = null, correctionId = null }) => client.query(`
    INSERT INTO "SaleVehicleEvent" (id,"saleVehicleId",sequence,"eventType","previousVehicleId","newVehicleId",
      "previousActive","newActive","saleDateAtEvent","previousDriverLinkageState","newDriverLinkageState",
      "previousDriverSourceEventId","actorId",reason,"operationKey","operationDigest","saleCorrectionId")
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,CURRENT_DATE,$9,$10,$11,$12,NULL,$13,repeat('a',64),$14)
  `, [id,parent,sequence,eventType,previousVehicleId,newVehicleId,previousActive,newActive,previousLink,newLink,previousSource,admin.id,`sv-operation-${id}`,correctionId]);
  const createAssociation = async ({ saleId, associationId, active = true, version = 1, vehicleId = "sv-fixture-vehicle-a" }) => {
    await client.query(`INSERT INTO "SaleVehicle" (id,"saleId","vehicleId",active,"createdById","updatedById","updatedAt",version)
      VALUES ($1,$2,$3,$4,$5,$5,NOW(),$6)`, [associationId,saleId,vehicleId,active,admin.id,version]);
  };
  await client.query("BEGIN");
  await createAssociation({ saleId: "sv-sale-initial", associationId: "sv-association-initial" });
  await event({ id: "sv-event-initial", parent: "sv-association-initial", sequence: 1, eventType: "ASSOCIATED",
    previousVehicleId: null, newVehicleId: "sv-fixture-vehicle-a", previousActive: null, newActive: true, newLink: "NONE" });
  await client.query("COMMIT");
  await check("valid initial SaleVehicle and ASSOCIATED event commit atomically", async () => {
    assert.deepEqual((await client.query(`SELECT association.version,event.sequence,event."newDriverLinkageState"::text state
      FROM "SaleVehicle" association JOIN "SaleVehicleEvent" event ON event."saleVehicleId"=association.id
      WHERE association.id='sv-association-initial'`)).rows[0], { version: 1, sequence: 1, state: "NONE" });
  });
  await rollbackRejected("event sequence gap rejected", () => event({ id: "sv-event-gap", parent: "sv-association-initial", sequence: 3,
    eventType: "CHANGED", previousVehicleId: "sv-fixture-vehicle-a", newVehicleId: "sv-fixture-vehicle-b", previousActive: true, newActive: true,
    previousLink: "NONE", newLink: "NONE" }), ["23514"]);
  await rollbackRejected("event source lineage FK rejects a fabricated previous event", () => client.query(`
    INSERT INTO "SaleVehicleEvent" (id,"saleVehicleId",sequence,"eventType","previousVehicleId","newVehicleId","previousActive","newActive",
      "saleDateAtEvent","previousDriverLinkageState","newDriverLinkageState","previousDriverSourceEventId","actorId","operationKey","operationDigest")
    VALUES ('sv-event-lineage','sv-association-initial',2,'CHANGED','sv-fixture-vehicle-a','sv-fixture-vehicle-b',true,true,CURRENT_DATE,'NONE','NONE','not-an-event',$1,'sv-operation-lineage',repeat('b',64))`, [admin.id]), ["23514"]);
  await rollbackRejected("SaleVehicleEvent UPDATE is rejected", () => client.query(`UPDATE "SaleVehicleEvent" SET reason='forged' WHERE id='sv-event-initial'`), ["55000"]);
  await rollbackRejected("SaleVehicleEvent DELETE is rejected", () => client.query(`DELETE FROM "SaleVehicleEvent" WHERE id='sv-event-initial'`), ["55000"]);
  await rollbackRejected("ordinary SaleVehicleEvent TRUNCATE reaches its explicit append-only protection before FK evaluation", () => client.query(`TRUNCATE "SaleVehicleEvent"`), ["55000"]);
  await rollbackRejected("SaleVehicleEvent TRUNCATE CASCADE remains blocked by its append-only protection", () => client.query(`TRUNCATE "SaleVehicleEvent" CASCADE`), ["55000"]);

  const insertReceipt = (id, originalSaleId, saleId, requestKey) => client.query(`INSERT INTO "SaleRegistrationSubmission"
    (id,"actorId","requestKey","payloadVersion","payloadDigest","originalSaleId","saleId")
    VALUES ($1,$2,$3,2,repeat('c',64),$4,$5)`, [id,admin.id,requestKey,originalSaleId,saleId]);
  await rollbackRejected("receipt requires an original live Sale identity", () => insertReceipt("sv-receipt-null", "sv-sale-initial", null, randomUUID()), ["23514"]);
  await rollbackRejected("receipt saleId must match originalSaleId", () => insertReceipt("sv-receipt-mismatch", "sv-sale-initial", "sv-sale-delete", randomUUID()), ["23514"]);
  await insertReceipt("sv-receipt-delete", "sv-sale-delete", "sv-sale-delete", randomUUID());
  await rollbackRejected("receipt identity UPDATE is rejected", () => client.query(`UPDATE "SaleRegistrationSubmission" SET "payloadDigest"=repeat('d',64) WHERE id='sv-receipt-delete'`), ["23514"]);
  await rollbackRejected("unauthorized receipt detachment while Sale exists is rejected", async () => {
    await client.query(`UPDATE "SaleRegistrationSubmission" SET "saleId"=NULL WHERE id='sv-receipt-delete'`);
    await client.query(`SET CONSTRAINTS "SaleRegistrationSubmission_detachment_guard" IMMEDIATE`);
  }, ["23514"]);
  await rollbackRejected("receipt DELETE is rejected", () => client.query(`DELETE FROM "SaleRegistrationSubmission" WHERE id='sv-receipt-delete'`), ["55000"]);
  await rollbackRejected("receipt TRUNCATE is rejected by its explicit immutable-receipt protection", () => client.query(`TRUNCATE "SaleRegistrationSubmission"`), ["55000"]);

  const deletionRequestKey = randomUUID();
  const deletionSale = (await client.query(`SELECT "updatedAt" FROM "Sale" WHERE id='sv-sale-delete'`)).rows[0];
  const movementIds = (await client.query(`SELECT id FROM "InventoryMovement" WHERE "saleId"='sv-sale-delete' ORDER BY id`)).rows.map(row => row.id);
  assert.deepEqual(movementIds, ["sv-inventory-delete"], "The synthetic deletion must have exactly its seeded inventory movement.");
  const insertDeletionTombstone = (movementEvidence) => client.query(`INSERT INTO "SaleDeletionTombstone" (id,"originalSaleId","billNumber","deletedByUserId","approvedByUserId","deletionReason",
    "originalStatus","originalTotalAmount","originalAdvancePayment","paymentCount","postedPaymentTotal","refundCount","settlementCount",
    "writeOffHistoryPresent","inventoryCorrectionVerified","inventoryCorrectionReference","financialEligibilityEvidence","inventoryCorrectionEvidence",
    "requestKey","requestDigest","reconciliationDigest","expectedUpdatedAt","deletionSnapshot")
    VALUES ('sv-tombstone-delete','sv-sale-delete','SV-BILL-DELETE',$1,$1,'Synthetic eligible deletion fixture','ACTIVE',100,0,0,0,0,0,false,true,
      'synthetic-disposable-evidence',jsonb_build_object('verified',true,'verifiedByUserId',$1::text,'payments','[]'::jsonb),
      jsonb_build_object('verifiedByUserId',$1::text,'receiptItems','[]'::jsonb) || $4::jsonb,$2,repeat('d',64),repeat('e',64),$3,'{}'::jsonb)`,
      [admin.id, deletionRequestKey, deletionSale.updatedAt, JSON.stringify(movementEvidence)]);
  const deleteSyntheticSale = () => client.query(`DELETE FROM "Sale" WHERE id='sv-sale-delete'`);

  // A tombstone must enumerate exactly the live sale's persisted inventory movement IDs.
  for (const [label, evidence] of [
    ["missing movementIds", {}],
    ["omitted persisted movement", { movementIds: [] }],
    ["fabricated additional movement", { movementIds: [...movementIds, "sv-nonexistent-movement"] }],
  ]) {
    await client.query("BEGIN");
    try {
      await insertDeletionTombstone(evidence);
      await rejected(`Sale deletion with ${label} is rejected`, deleteSyntheticSale, ["55000"]);
    } finally {
      await client.query("ROLLBACK");
    }
  }
  await check("failed deletion probes keep the original Sale, inventory and receipt attached without a tombstone", async () => {
    assert.equal((await client.query(`SELECT count(*)::int n FROM "Sale" WHERE id='sv-sale-delete'`)).rows[0].n, 1);
    assert.equal((await client.query(`SELECT count(*)::int n FROM "SaleDeletionTombstone" WHERE "originalSaleId"='sv-sale-delete'`)).rows[0].n, 0);
    assert.deepEqual((await client.query(`SELECT "saleId","saleIdentityId" FROM "InventoryMovement" WHERE id='sv-inventory-delete'`)).rows[0], {
      saleId: "sv-sale-delete", saleIdentityId: "sv-sale-delete",
    });
    assert.equal((await client.query(`SELECT "saleId" FROM "SaleRegistrationSubmission" WHERE id='sv-receipt-delete'`)).rows[0].saleId, "sv-sale-delete");
  });

  await client.query("BEGIN");
  try {
    await insertDeletionTombstone({ movementIds });
    await deleteSyntheticSale();
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  }
  await check("eligible Sale deletion detaches live pointers while preserving inventory identity, receipt, and tombstone", async () => {
    assert.equal((await client.query(`SELECT "saleId" FROM "SaleRegistrationSubmission" WHERE id='sv-receipt-delete'`)).rows[0].saleId, null);
    assert.deepEqual((await client.query(`SELECT "saleId","saleIdentityId" FROM "InventoryMovement" WHERE id='sv-inventory-delete'`)).rows[0], {
      saleId: null, saleIdentityId: "sv-sale-delete",
    });
    const tombstone = (await client.query(`SELECT "inventoryCorrectionEvidence" FROM "SaleDeletionTombstone" WHERE "originalSaleId"='sv-sale-delete'`)).rows;
    assert.equal(tombstone.length, 1);
    assert.deepEqual(tombstone[0].inventoryCorrectionEvidence.movementIds, movementIds);
    assert.equal((await client.query(`SELECT count(*)::int n FROM "SaleRegistrationSubmission" WHERE "originalSaleId"='sv-sale-delete'`)).rows[0].n, 1);
    assert.deepEqual((await client.query(`SELECT id,"saleId","originalBillNumber" FROM "SaleIdentity" WHERE id='sv-sale-delete'`)).rows[0], {
      id: "sv-sale-delete", saleId: null, originalBillNumber: "SV-BILL-DELETE",
    });
  });
  await rollbackRejected("deleted bill identity cannot be reused", () => client.query(`INSERT INTO "Sale" (id,"billNumber","customerId","saleDate","totalAmount","advancePayment",status,"createdAt","updatedAt")
    VALUES ('sv-sale-reuse','SV-BILL-DELETE','sv-fixture-customer',CURRENT_DATE,100,0,'ACTIVE',NOW(),NOW())`), ["23505"]);

  for (const [saleId, associationId, active] of [["sv-sale-associated-active","sv-association-active",true], ["sv-sale-associated-inactive","sv-association-inactive",false]]) {
    await client.query("BEGIN");
    await createAssociation({ saleId, associationId });
    await event({ id: `${associationId}-event-1`, parent: associationId, sequence: 1, eventType: "ASSOCIATED", previousVehicleId: null,
      newVehicleId: "sv-fixture-vehicle-a", previousActive: null, newActive: true });
    if (!active) {
      await client.query(`UPDATE "SaleVehicle" SET active=false,version=2 WHERE id=$1`, [associationId]);
      await event({ id: `${associationId}-event-2`, parent: associationId, sequence: 2, eventType: "REMOVED", previousVehicleId: "sv-fixture-vehicle-a",
        newVehicleId: null, previousActive: true, newActive: false, previousLink: "NONE", newLink: "NONE" });
    }
    await client.query("COMMIT");
    await rollbackRejected(`physical deletion of ${active ? "active" : "inactive"} associated Sale without a reconciled tombstone is rejected`, () => client.query(`DELETE FROM "Sale" WHERE id=$1`, [saleId]), ["55000"]);
  }

  const security = (await client.query(`SELECT p.prosecdef security_definer,p.proconfig config,p.proacl acl,pg_get_userbyid(p.proowner) owner,
    has_function_privilege(pg_get_userbyid(p.proowner),p.oid,'EXECUTE') owner_can_execute,
    EXISTS (SELECT 1 FROM aclexplode(COALESCE(p.proacl,acldefault('f',p.proowner))) x WHERE x.grantee=0 AND x.privilege_type='EXECUTE') public_can_execute
    FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='settlement_guard' AND p.proname='complete_sale_cancellation'`)).rows[0];
  await check("cancellation function is SECURITY DEFINER, owner-executable, fixed-search-path and not PUBLIC-executable", async () => {
    assert.equal(security.security_definer, true);
    assert.equal(security.owner_can_execute, true);
    assert.equal(security.public_can_execute, false);
    assert.ok(security.config.some(value => value.includes("search_path=pg_catalog, public, pg_temp")));
  });
  const receiptAcl = (await client.query(`SELECT EXISTS (SELECT 1 FROM aclexplode(COALESCE(c.relacl,acldefault('r',c.relowner))) x
    WHERE x.grantee=0 AND x.privilege_type IN ('SELECT','INSERT','UPDATE','DELETE','TRUNCATE')) public_has_table_privilege
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname='SaleRegistrationSubmission'`)).rows[0];
  await check("registration receipt table grants no mutation or read privileges to PUBLIC", async () => assert.equal(receiptAcl.public_has_table_privilege, false));
  const identityAcl = (await client.query(`SELECT EXISTS (SELECT 1 FROM aclexplode(COALESCE(c.relacl,acldefault('r',c.relowner))) x
    WHERE x.grantee=0 AND x.privilege_type IN ('SELECT','INSERT','UPDATE','DELETE','TRUNCATE')) public_has_table_privilege
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname='SaleIdentity'`)).rows[0];
  await check("SaleIdentity has no direct PUBLIC table privileges", async () => assert.equal(identityAcl.public_has_table_privilege, false));
  await client.query(`CREATE ROLE sv_runtime_probe NOLOGIN`);
  try {
    await client.query(`GRANT USAGE ON SCHEMA settlement_guard TO sv_runtime_probe`);
    await client.query(`GRANT SELECT,INSERT ON "SaleRegistrationSubmission" TO sv_runtime_probe`);
    await client.query(`GRANT SELECT ON "SaleVehicle","SaleVehicleEvent" TO sv_runtime_probe`);
    await client.query(`GRANT EXECUTE ON FUNCTION settlement_guard.complete_sale_cancellation(text,text,text,text,text,text) TO sv_runtime_probe`);
    const runtimeRights = (await client.query(`SELECT has_table_privilege('sv_runtime_probe','public."SaleRegistrationSubmission"','SELECT') can_read_receipt,
      has_table_privilege('sv_runtime_probe','public."SaleRegistrationSubmission"','INSERT') can_insert_receipt,
      has_table_privilege('sv_runtime_probe','public."SaleRegistrationSubmission"','UPDATE') can_update_receipt,
      has_table_privilege('sv_runtime_probe','public."SaleRegistrationSubmission"','DELETE') can_delete_receipt,
      has_table_privilege('sv_runtime_probe','public."SaleRegistrationSubmission"','TRUNCATE') can_truncate_receipt,
      has_function_privilege('sv_runtime_probe','settlement_guard.complete_sale_cancellation(text,text,text,text,text,text)','EXECUTE') can_call_cancellation`)).rows[0];
    await check("simulated restricted runtime role receives only receipt read/insert and cancellation execute", async () => {
      assert.deepEqual(runtimeRights, { can_read_receipt: true, can_insert_receipt: true, can_update_receipt: false,
        can_delete_receipt: false, can_truncate_receipt: false, can_call_cancellation: true });
    });
  } finally {
    await client.query(`DROP OWNED BY sv_runtime_probe`);
    await client.query(`DROP ROLE sv_runtime_probe`);
  }

  const digestVectors = [
    { operationKey: "sv-digest-null", eventType: "CHANGED", saleId: "sale-雪", requestedVehicleId: null, expectedVersion: null, reason: null, authenticatedActorId: "admin-雪", correctionId: null, cancellationId: null },
    { operationKey: "sv-digest-unicode", eventType: "CORRECTED", saleId: "sale-é", requestedVehicleId: "veh-🚚", expectedVersion: 9, reason: "  Correction — 東京  ", authenticatedActorId: "admin-ç", correctionId: "corr-ø", cancellationId: null },
    { operationKey: "sv-digest-escaped", eventType: "REMOVED", saleId: "sale-2", requestedVehicleId: null, expectedVersion: 10, reason: "quotes '\" and slash \\\\; newline\nsecond line", authenticatedActorId: "admin-1", correctionId: null, cancellationId: null },
    { operationKey: "sv-digest-normalized", eventType: "REACTIVATED", saleId: "sale-3", requestedVehicleId: "veh-3", expectedVersion: 2, reason: "  normalized reason  ", authenticatedActorId: "admin-1", correctionId: null, cancellationId: null },
  ];
  for (const [index, vector] of digestVectors.entries()) {
    const tsDigest = saleVehicleOperationDigest(vector);
    const sqlDigest = (await client.query(`SELECT encode(sha256(convert_to('[' || to_json($1::text)::text || ',' || to_json($2::text)::text || ',' ||
      to_json($3::text)::text || ',' || to_json($4::text)::text || ',' || COALESCE(to_json($5::text)::text,'null') || ',' ||
      COALESCE(to_json($6::int)::text,'null') || ',' || COALESCE(to_json(NULLIF(btrim($7::text),''))::text,'null') || ',' ||
      to_json($8::text)::text || ',' || COALESCE(to_json($9::text)::text,'null') || ',' || COALESCE(to_json($10::text)::text,'null') || ']','UTF8')),'hex') AS result_digest`,
      ["SALE_VEHICLE_OPERATION_V1",vector.operationKey,vector.eventType,vector.saleId,vector.requestedVehicleId,vector.expectedVersion,vector.reason,vector.authenticatedActorId,vector.correctionId,vector.cancellationId])).rows[0].result_digest;
    assert.equal(sqlDigest, tsDigest, `Digest vector ${index + 1} differs between PostgreSQL and TypeScript.`);
    passed += 1;
    process.stdout.write(`PASS SQL/TypeScript event digest parity vector ${index + 1}\n`);
  }

  const eventAcl = (await client.query(`SELECT EXISTS (SELECT 1 FROM aclexplode(COALESCE(c.relacl,acldefault('r',c.relowner))) x
    WHERE x.grantee=0 AND x.privilege_type IN ('UPDATE','DELETE','TRUNCATE')) public_can_mutate
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname='SaleVehicleEvent'`)).rows[0];
  await check("SaleVehicleEvent mutation privileges are absent from PUBLIC", async () => assert.equal(eventAcl.public_can_mutate, false));
  process.stdout.write(`RESULT ${passed} PASS, 0 FAIL\n`);
} finally {
  if (client._connected) await client.end();
}
