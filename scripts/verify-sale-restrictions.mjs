import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

export async function verifySaleRestrictions({ db, admin, staff, adminId, staffId, actions, collections, cancel, fixture }) {
  const id = index => `collection-sale-${index}`;
  await db.query(`INSERT INTO "Product"(id,name,price,"salesCommission","stockInitialized","updatedAt")
    VALUES ('restriction-commission-product','Synthetic commission evidence',1000,1000,false,NOW());
    INSERT INTO "SaleItem"(id,"saleId","productId","productName",quantity,"unitPrice","lineTotal","createdAt")
      SELECT 'restriction-commission-item',id,'restriction-commission-product','Synthetic commission evidence',2,1000,2000,NOW()
      FROM "Sale" WHERE id='collection-sale-22';
    INSERT INTO "EmployeeCommissionSource"(id,"employeeId","saleItemId","businessDate","postedAt","productName",quantity,"unitCommission",amount)
      SELECT 'restriction-commission-source',"salesEmployeeId",i.id,"saleDate",NOW(),i."productName",i.quantity,1000,2000
      FROM "SaleItem" i JOIN "Sale" s ON s.id=i."saleId" WHERE i.id='restriction-commission-item'`);
  const originalCommissionSource = (await db.query(`SELECT * FROM "EmployeeCommissionSource" WHERE id='restriction-commission-source'`)).rows;
  const review = async index => (await actions("getSaleRestrictions", [id(index)], staff)).value.sale;
  async function command(index, action) {
    const sale = await review(index);
    return { saleId: sale.id, action, reviewedAmount: sale.outstanding, revision: sale.revision,
      requestKey: randomUUID(), reason: "Management decision", explanation: "Synthetic reviewed restriction." };
  }
  const apply = (input, jar = admin) => actions("saveSaleRestriction", [input], jar);
  const pay = (entries, jar = admin) => collections("saveCollections", [{ kind: entries.length === 1 ? "INDIVIDUAL" : "BATCH",
    requestKey: randomUUID(), day: fixture.day, employeeId: fixture.collector, entries }], jar);
  async function entry(index, amount = "100.00") {
    const sale = await review(index);
    return { saleId: sale.id, revision: sale.revision, amount, method: "CASH", notes: "" };
  }
  async function counts() {
    return (await db.query(`SELECT
      (SELECT count(*)::int FROM "Payment") AS payments,
      (SELECT count(*)::int FROM "PaymentAllocation") AS allocations,
      (SELECT count(*)::int FROM "SaleRefund") AS refunds,
      (SELECT count(*)::int FROM "InventoryMovement") AS movements,
      (SELECT sum(amount)::text FROM "Payment" WHERE status='POSTED') AS collected
    `)).rows[0];
  }
  const historyBefore = await counts();
  const original = (await db.query('SELECT * FROM "Installment" WHERE "saleId"=$1 ORDER BY "installmentNumber"', [id(22)])).rows;
  const staleRow = await entry(22);
  const unrelated = await entry(23);
  const suspend = await command(22, "SUSPEND");
  assert.equal((await apply(suspend, staff)).value.success, true);
  assert.deepEqual((await apply(suspend, staff)).value, (await apply(suspend, staff)).value);
  assert.equal((await apply(await command(22, "SUSPEND"))).value.success, false);
  assert.equal((await review(22)).status, "ACTIVE");
  assert.equal((await review(22)).suspended, true);
  assert.equal((await pay([staleRow])).value.success, false);
  assert.equal((await pay([unrelated, staleRow])).value.saleId, id(22));
  assert.equal((await review(23)).outstanding, 7000000);
  assert.equal((await apply(await command(22, "RESUME"))).value.success, true);
  assert.equal((await apply(await command(22, "SUSPEND"))).value.success, true);
  assert.equal((await apply(await command(22, "RESUME"), staff)).value.success, true);
  assert.deepEqual(await counts(), historyBefore);
  assert.deepEqual((await db.query('SELECT * FROM "Installment" WHERE "saleId"=$1 ORDER BY "installmentNumber"', [id(22)])).rows, original);
  assert.equal((await pay([await entry(22, "20000.00")], staff)).value.success, true);
  const afterFinalPayment = await counts();
  const write = await command(22, "WRITE_OFF");
  assert.equal(write.reviewedAmount, 5000000);
  const writeResult = await apply(write);
  assert.equal(writeResult.value.success, true);
  assert.deepEqual((await apply(write)).value, writeResult.value);
  assert.equal((await apply(await command(22, "RESUME"), staff)).value.success, false);
  assert.equal((await apply(await command(22, "WRITE_OFF"), staff)).value.success, false);
  assert.equal((await pay([await entry(22)])).value.success, false);
  assert.equal((await pay([unrelated, await entry(22)])).value.saleId, id(22));
  assert.deepEqual(await counts(), afterFinalPayment);
  assert.deepEqual((await db.query(`SELECT * FROM "EmployeeCommissionSource" WHERE id='restriction-commission-source'`)).rows, originalCommissionSource);
  const audits = (await db.query(`SELECT e.action, e."actorId",e."writtenOffAmount"::text,
    EXISTS(SELECT 1 FROM "AuditLog" a WHERE a."afterData"->>'eventId'=e.id AND a."userId"=e."actorId") AS audited
    FROM "CollectionRestrictionEvent" e WHERE "saleId"=$1 ORDER BY "createdAt", id`, [id(22)])).rows;
  assert.deepEqual(audits.map(row => [row.action, row.actorId, row.writtenOffAmount, row.audited]), [
    ["SUSPEND", staffId, null, true], ["RESUME", adminId, null, true],
    ["SUSPEND", adminId, null, true], ["RESUME", staffId, null, true], ["WRITE_OFF", adminId, "50000.00", true],
  ]);
  await assert.rejects(db.query('UPDATE "CollectionRestrictionEvent" SET reason=$1 WHERE id=$2', ["Edited", writeResult.value.id]), { code: "23514" });
  await assert.rejects(db.query('UPDATE "Sale" SET status=\'ACTIVE\' WHERE id=$1', [id(22)]), { code: "23514" });

  const staleBatch = [await entry(23), await entry(24)];
  assert.equal((await apply(await command(24, "SUSPEND"), staff)).value.success, true);
  assert.equal((await apply(await command(24, "WRITE_OFF"), staff)).value.success, true);
  assert.equal((await pay(staleBatch)).value.saleId, id(24));
  assert.equal((await review(23)).outstanding, 7000000);
  const fullPayReview = await command(25, "WRITE_OFF");
  assert.equal((await pay([await entry(25, "70000.00")])).value.success, true);
  assert.equal((await apply(fullPayReview)).value.success, false);
  assert.equal((await apply(await command(40, "WRITE_OFF"))).value.success, false);
  assert.equal((await cancel(id(26))).value.success, true);
  assert.equal((await apply(await command(26, "SUSPEND"))).value.success, false);
  const authorization = await command(23, "SUSPEND");
  assert.equal((await apply(authorization, null)).value.success, false);
  await db.query('UPDATE "User" SET "isActive"=false WHERE id=$1', [staffId]);
  try { assert.equal((await apply(authorization, staff)).value.success, false); }
  finally { await db.query('UPDATE "User" SET "isActive"=true WHERE id=$1', [staffId]); }

  const staleWrite = await command(27, "WRITE_OFF");
  assert.equal((await pay([await entry(27)])).value.success, true);
  assert.match((await apply(staleWrite)).value.error, /changed/i);
  for (const [index, operation] of [[28, "SUSPEND"], [29, "WRITE_OFF"]]) {
    const payment = await entry(index);
    const restriction = await command(index, operation);
    const results = await Promise.all([pay([payment]), apply(restriction, staff)]);
    assert.equal(results.filter(result => result.value.success).length, 1);
  }
  const sameWrite = await command(30, "WRITE_OFF");
  const dup = await Promise.all([apply(sameWrite), apply(sameWrite)]);
  assert.deepEqual(dup[0].value, dup[1].value);
  assert.equal(dup[0].value.success, true);
  const cancelRace = await command(31, "WRITE_OFF");
  const cancelled = await Promise.all([cancel(id(31)), apply(cancelRace, staff)]);
  assert.equal(cancelled.filter(result => result.value.success).length, 1);
  const simultaneous = await Promise.all([apply(await command(32, "SUSPEND")), apply(await command(32, "RESUME"), staff)]);
  assert.equal(simultaneous.filter(result => result.value.success).length, 1);
  assert.equal((await review(32)).suspended, true);

  const rollback = await command(33, "WRITE_OFF");
  await db.query(`CREATE FUNCTION test_restriction_audit_failure() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN IF NEW.action='SALE_COLLECTION_WRITE_OFF' AND NEW."entityId"='collection-sale-33' THEN
      RAISE EXCEPTION 'Synthetic audit failure'; END IF; RETURN NEW; END $$;
    CREATE TRIGGER test_restriction_audit_failure BEFORE INSERT ON "AuditLog" FOR EACH ROW EXECUTE FUNCTION test_restriction_audit_failure();`);
  try {
    assert.equal((await apply(rollback)).value.success, false);
    assert.equal((await review(33)).status, "ACTIVE");
    assert.equal((await db.query('SELECT count(*)::int FROM "CollectionRestrictionEvent" WHERE "saleId"=$1', [id(33)])).rows[0].count, 0);
  } finally { await db.query('DROP TRIGGER test_restriction_audit_failure ON "AuditLog"; DROP FUNCTION test_restriction_audit_failure()'); }
  console.log("PASS restriction transactions, lifecycle races, replay, immutable audit and preserved financial records");
}
