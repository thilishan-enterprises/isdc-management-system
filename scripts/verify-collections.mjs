import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

export async function prepareCollections(db, adminId) {
  await db.query(`
    INSERT INTO "Employee"(id,"fullName","updatedAt") VALUES
      ('collection-collector','Test Collector',now()), ('collection-salesperson','Test Salesperson',now());
    INSERT INTO "Customer"(id,"fullName",nic,mobile,"additionalMobile",address,"updatedAt")
      VALUES ('collection-customer','Collection Example','812345678901','0714441122','0724443344','Synthetic',now());
    INSERT INTO "Sale"(id,"billNumber","customerId","salesEmployeeId","saleDate","totalAmount","advancePayment","updatedAt")
      SELECT 'collection-sale-'||i, (8800+i)::text, 'collection-customer',
        CASE WHEN i=1 THEN 'collection-salesperson' ELSE 'collection-collector' END,
        '2024-01-01',90000,20000,now() FROM generate_series(1,40) i;
    INSERT INTO "Installment"(id,"saleId","installmentNumber","dueDate","scheduledAmount","updatedAt")
      SELECT 'collection-installment-'||i||'-'||n, 'collection-sale-'||i, n,
        date '2024-01-01' + n * 30, CASE WHEN n=4 THEN 10000 ELSE 20000 END,now()
      FROM generate_series(1,40) i CROSS JOIN generate_series(1,4) n;
  `);
  await db.query(`
    INSERT INTO "SaleCancellation"(id,"saleId",reason,"requestedByUserId","originalSaleStatus","originalSaleUpdatedAt","grossReceivedSnapshot","updatedAt")
    SELECT 'collection-blocked',id,'Synthetic', $1,status,"updatedAt",20000,now() FROM "Sale" WHERE id='collection-sale-40'
  `, [adminId]);
  return { collector: "collection-collector", browserBill: "8801", batchFirst: 8802, batchLast: 8821, day: "2024-02-01" };
}

export async function verifyCollections({ db, actions, admin, staff, adminId, staffId, fixture, disabledEmployeeId, cancel }) {
  const saleId = index => `collection-sale-${index}`;
  const review = async index => (await actions("reviewCollectionBill", [saleId(index), fixture.day], staff)).value;
  const entry = async (index, amount, method = "CASH") => ({ saleId: saleId(index), amount, method, notes: "Synthetic collection", revision: (await review(index)).revision });
  const post = (command, jar = admin) => actions("saveCollections", [command], jar);
  const command = (entries, kind = "INDIVIDUAL") => ({ requestKey: randomUUID(), kind, entries, day: fixture.day, employeeId: fixture.collector });
  for (const term of ["8822", "Collection Example", "812345678901", "0714441122", "0724443344"]) {
    const rows = (await actions("searchCollectionBills", [term, "", fixture.day], staff)).value;
    assert.ok(Array.isArray(rows) && rows.length && rows.length <= 20);
  }
  const denied = (await actions("searchCollectionBills", ["8840", "", fixture.day], staff)).value;
  assert.deepEqual(denied, []);
  const first = command([await entry(22, "19000.00")]);
  assert.equal((await post(first)).value.success, true);
  const next = command([await entry(22, "21000.00", "BANK_TRANSFER")]);
  const second = await post(next, staff);
  assert.equal(second.value.success, true);
  assert.deepEqual((await post(next, staff)).value, second.value);
  assert.equal((await post({ ...next, entries: [{ ...next.entries[0], amount: "2.00" }] }, staff)).value.success, false);
  const rows = await db.query(`
    SELECT p.amount::text, p.method, p."collectedById", b."enteredByUserId",
      array_agg(a.amount::text ORDER BY i."installmentNumber") AS allocations
    FROM "Payment" p JOIN "CollectionBatch" b ON b.id=p."collectionBatchId"
    JOIN "PaymentAllocation" a ON a."paymentId"=p.id JOIN "Installment" i ON i.id=a."installmentId"
    WHERE p."saleId"=$1 GROUP BY p.id, b.id ORDER BY p."createdAt"
  `, [saleId(22)]);
  assert.deepEqual(rows.rows.map(row => [row.amount, row.method, row.collectedById, row.enteredByUserId, row.allocations]),
    [["19000.00", "CASH", fixture.collector, adminId, ["19000.00"]],
      ["21000.00", "BANK_TRANSFER", fixture.collector, staffId, ["1000.00", "20000.00"]]]);
  assert.equal((await review(22)).outstanding, 3000000);
  assert.equal((await post(command([await entry(22, "30000.00")]))).value.success, true);
  assert.equal((await review(22)).status, "PAID");
  const invalid = command([await entry(23, "75000.00")]);
  for (const attempted of [
    invalid, { ...invalid, day: "2099-01-01" }, { ...invalid, day: "2023-12-31" },
    { ...invalid, entries: [{ ...invalid.entries[0], amount: "1.123" }] },
    { ...invalid, employeeId: disabledEmployeeId, entries: [{ ...invalid.entries[0], amount: "1.00" }] },
    command([await entry(40, "1.00")]),
  ]) assert.equal((await post(attempted)).value.success, false);
  assert.equal((await post(command([await entry(23, "1.00")]), null)).value.success, false);
  const inactiveCommand = command([await entry(23, "1.00")]);
  await db.query('UPDATE "User" SET "isActive"=false WHERE id=$1', [staffId]);
  try {
    assert.equal((await post(inactiveCommand, staff)).value.success, false);
  } finally {
    await db.query('UPDATE "User" SET "isActive"=true WHERE id=$1', [staffId]);
  }
  const before = await entry(24, "60000.00");
  const after = await entry(25, "10000.00");
  assert.equal((await post(command([await entry(24, "20000.00")]))).value.success, true);
  const stale = command([before, after], "BATCH");
  const staleResult = await post(stale);
  assert.equal(staleResult.value.saleId, saleId(24));
  assert.equal((await review(25)).outstanding, 7000000);
  assert.equal((await db.query('SELECT count(*)::int FROM "CollectionBatch" WHERE "requestKey"=$1', [stale.requestKey])).rows[0].count, 0);
  const rollback = command([await entry(33, "70000.00"), await entry(34, "20000.00")], "BATCH");
  await db.query(`
    CREATE FUNCTION collections_test_reject_second() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF (SELECT "saleId" FROM "Payment" WHERE id=NEW."paymentId")='collection-sale-34'
      THEN RAISE EXCEPTION 'Synthetic allocation failure'; END IF; RETURN NEW; END
    $$;
    CREATE TRIGGER collections_test_reject_second BEFORE INSERT ON "PaymentAllocation"
      FOR EACH ROW EXECUTE FUNCTION collections_test_reject_second();
  `);
  try {
    assert.equal((await post(rollback)).value.success, false);
    assert.equal((await review(33)).status, "ACTIVE");
    assert.equal((await review(33)).outstanding, 7000000);
    assert.equal((await review(34)).outstanding, 7000000);
    assert.equal((await db.query('SELECT count(*)::int FROM "CollectionBatch" WHERE "requestKey"=$1', [rollback.requestKey])).rows[0].count, 0);
  } finally {
    await db.query('DROP TRIGGER collections_test_reject_second ON "PaymentAllocation"; DROP FUNCTION collections_test_reject_second()');
  }
  const raceEntry = await entry(26, "40000.00");
  const a = command([raceEntry, await entry(27, "1.00")], "BATCH");
  const b = command([await entry(28, "1.00"), raceEntry], "BATCH");
  const results = await Promise.all([post(a, staff), post(b, admin)]);
  assert.equal(results.filter(result => result.value.success).length, 1);
  assert.equal((await review(26)).outstanding, 3000000);
  const contender = await entry(29, "50000.00");
  const mixed = await Promise.all([post(command([contender])), post(command([await entry(30, "1.00"), contender], "BATCH"))]);
  assert.equal(mixed.filter(result => result.value.success).length, 1);
  const mixedAmounts = await post(command([await entry(36, "70000.00", "BANK_TRANSFER"), await entry(37, "10000.00")], "BATCH"), staff);
  assert.equal(mixedAmounts.value.success, true);
  assert.equal((await review(36)).status, "PAID");
  assert.equal((await review(37)).outstanding, 6000000);
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Colombo", year: "numeric", month: "2-digit", day: "2-digit" }).format();
  const daily = await post({ ...command([await entry(35, "1.00"), await entry(38, "2.00", "BANK_TRANSFER")], "BATCH"), day: today });
  assert.equal(daily.value.success, true);
  const cancelled = await Promise.all([post(command([await entry(39, "20000.00")])), cancel(saleId(39))]);
  assert.ok(cancelled.some(result => result.value.success));
  assert.equal((await post(command([await entry(39, "60000.00")]))).value.success, false);
  console.log("PASS authenticated Collections allocations, authorization, stale rollback, replay and overlapping writers");
}
