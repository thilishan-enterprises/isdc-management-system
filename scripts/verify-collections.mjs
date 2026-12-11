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

export async function verifyCollections({ db, actions, admin, staff, adminId, staffId, fixture, disabledEmployeeId, cancel, customerDetails }) {
  const saleId = index => `collection-sale-${index}`;
  const review = async (index, day = fixture.day) => (await actions("reviewCollectionBill", [saleId(index), day], staff)).value;
  const entry = async (index, amount, method = "CASH", day = fixture.day) => ({ saleId: saleId(index), amount, method, notes: "Synthetic collection", revision: (await review(index, day)).revision });
  const post = (command, jar = admin) => actions("saveCollections", [command], jar);
  const command = (entries, kind = "INDIVIDUAL", day = fixture.day, employeeId = fixture.collector) =>
    ({ requestKey: randomUUID(), kind, entries, day, employeeId });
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
  const rollbackDay = "2024-02-07";
  const rollback = { ...command([await entry(33, "70000.00", "CASH", rollbackDay), await entry(34, "20000.00", "CASH", rollbackDay)], "BATCH", rollbackDay), driverDecision: "assign" };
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
    assert.equal((await db.query('SELECT count(*)::int FROM "EmployeeCollectionCommission" WHERE "employeeId"=$1 AND "businessDate"=$2',
      [fixture.collector, rollbackDay])).rows[0].count, 0);
    assert.equal((await db.query('SELECT count(*)::int FROM "EmployeeDriverDay" WHERE "employeeId"=$1 AND day=$2',
      [fixture.collector, rollbackDay])).rows[0].count, 0);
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
  const single = { ...await entry(32, "5000.00"), expense: { amount: "1000.00", description: "Synthetic travel" } };
  const beforeExpense = (await review(32)).outstanding;
  const expensed = await post(command([single]), staff);
  assert.equal(expensed.value.success, true);
  assert.equal((await review(32)).outstanding, beforeExpense - 500000);
  const summaries = async id => (await db.query(`SELECT gross::text,"entryExpenses"::text,"sharedExpense"::text,net::text,amount::text
    FROM "EmployeeCollectionCommission" WHERE "batchId"=$1`, [id])).rows;
  assert.deepEqual(await summaries(expensed.value.id), [
    { gross: "5000.00", entryExpenses: "1000.00", sharedExpense: "0.00", net: "4000.00", amount: "400.00" },
  ]);
  const batchWithExpenses = { ...command([
    { ...await entry(32, "5000.00"), expense: { amount: "1000.00", description: "Synthetic travel" } },
    await entry(38, "2000.00", "BANK_TRANSFER"),
  ], "BATCH"), sharedExpense: { amount: "500.00", description: "Synthetic shared trip" } };
  const beforeExpensedBatch = (await review(32)).outstanding;
  const expensedBatch = await post(batchWithExpenses, staff);
  assert.equal(expensedBatch.value.success, true);
  assert.deepEqual(await post(batchWithExpenses, staff).then(result => result.value), expensedBatch.value);
  assert.equal((await review(32)).outstanding, beforeExpensedBatch - 500000);
  assert.deepEqual(await summaries(expensedBatch.value.id), [
    { gross: "7000.00", entryExpenses: "1000.00", sharedExpense: "500.00", net: "5500.00", amount: "550.00" },
  ]);
  assert.deepEqual((await db.query(`SELECT sum(amount)::text AS gross,sum("commissionAmount")::text AS commission
    FROM "Payment" WHERE "collectionBatchId"=$1`, [expensedBatch.value.id])).rows[0], { gross: "7000.00", commission: "550.00" });

  const beforeMultiplePayments = (await review(32)).outstanding;
  const multiplePaymentCommand = { ...command([
    { ...await entry(32, "4000.00", "CASH"), day: fixture.day, employeeId: fixture.collector,
      expense: { amount: "400.00", description: "First payment travel" } },
    { ...await entry(32, "3000.00", "BANK_TRANSFER"), day: fixture.day, employeeId: fixture.collector,
      expense: { amount: "600.00", description: "Second payment travel" } },
  ], "MULTI_PAYMENT") };
  const multiplePaymentResult = await post(multiplePaymentCommand, staff);
  assert.equal(multiplePaymentResult.value.success, true, multiplePaymentResult.value.error);
  assert.deepEqual(await post(multiplePaymentCommand, staff).then(result => result.value), multiplePaymentResult.value);
  assert.equal((await review(32)).outstanding, beforeMultiplePayments - 700000);
  assert.deepEqual((await db.query(`SELECT p.amount::text AS payment_gross,p."collectionExpense"::text AS expense,
      p."commissionAmount"::text AS commission, c.gross::text AS commission_gross,c."entryExpenses"::text,c."sharedExpense"::text,c.net::text,c.amount::text AS commission_summary
    FROM "Payment" p JOIN "CollectionBatch" b ON b.id=p."collectionBatchId"
    JOIN "EmployeeCollectionCommission" c ON c."batchId"=b.id
    WHERE b."submissionId"=$1 ORDER BY p.amount DESC`, [multiplePaymentResult.value.id])).rows,
  [
    { payment_gross: "4000.00", expense: "400.00", commission: "360.00", commission_gross: "4000.00", entryExpenses: "400.00", sharedExpense: "0.00", net: "3600.00", commission_summary: "360.00" },
    { payment_gross: "3000.00", expense: "600.00", commission: "240.00", commission_gross: "3000.00", entryExpenses: "600.00", sharedExpense: "0.00", net: "2400.00", commission_summary: "240.00" },
  ]);
  if (customerDetails) {
    const response = await customerDetails("collection-customer");
    const summary = response.value;
    const { rows: [persisted] } = await db.query(`SELECT
      coalesce(sum(s."advancePayment"+coalesce(p.amount,0)),0)::text AS received,
      coalesce(sum(s."totalAmount"-s."advancePayment"-coalesce(p.amount,0)) FILTER (WHERE s.status='ACTIVE'),0)::text AS outstanding
      FROM "Sale" s LEFT JOIN (SELECT "saleId",sum(amount) amount FROM "Payment" WHERE status='POSTED' GROUP BY "saleId") p ON p."saleId"=s.id
      WHERE s."customerId"='collection-customer'`);
    assert.equal(summary.totalReceived, persisted.received);
    assert.equal(summary.outstandingBalance, persisted.outstanding);
    assert.ok(BigInt(summary.totalReceived.replace('.', '')) > 0n);
  }
  console.log("PASS multiple payments for one bill: LKR 7,000.00 gross debt reduction, LKR 1,000.00 expenses, LKR 6,000.00 net and LKR 600.00 commission");
  const staleRate = { ...command([await entry(32, "1.00")]), reviewedSettingsVersion: 999 };
  assert.match((await post(staleRate, staff)).value.error, /Commission settings changed/);
  await db.query(`UPDATE "Employee" SET "drivesForCollections"=true WHERE id=$1`, [fixture.collector]);
  const withoutDriver = { ...command([await entry(32, "1.00")]), driverDecision: "decline" };
  assert.equal((await post(withoutDriver, staff)).value.success, true);
  assert.equal((await post({ ...command([await entry(32, "1.00")]), driverDecision: "suggested" }, staff)).value.success, true);
  assert.deepEqual((await db.query(`SELECT assigned,amount::text FROM "EmployeeDriverDay" WHERE "employeeId"=$1 AND day=$2`,
    [fixture.collector, fixture.day])).rows, [{ assigned: false, amount: null }]);
  assert.equal((await post({ ...command([await entry(32, "1.00")]), driverDecision: "assign" }, staff)).value.success, true);
  assert.deepEqual((await db.query(`SELECT assigned,amount::text FROM "EmployeeDriverDay" WHERE "employeeId"=$1 AND day=$2`,
    [fixture.collector, fixture.day])).rows, [{ assigned: true, amount: "2000.00" }]);

  const collectionDay = "2024-02-02";
  await db.query('UPDATE "Employee" SET "drivesForCollections"=false WHERE id=$1', [fixture.collector]);
  const preferenceOff = await post({ ...command([await entry(31, "1000.00", "CASH", collectionDay)], "INDIVIDUAL", collectionDay), driverDecision: "suggested" }, staff);
  assert.equal(preferenceOff.value.success, true);
  assert.equal((await db.query('SELECT count(*)::int FROM "EmployeeDriverDay" WHERE "employeeId"=$1 AND day=$2', [fixture.collector, collectionDay])).rows[0].count, 0);

  await db.query('UPDATE "Employee" SET "drivesForCollections"=true WHERE id=$1', [fixture.collector]);
  const dayThree = "2024-02-03";
  const expenseBatch = { ...command([
    { ...await entry(32, "10000.00", "CASH", dayThree), expense: { amount: "1000.00", description: "Synthetic route expense" } },
    await entry(33, "10000.00", "CASH", dayThree), await entry(34, "10000.00", "CASH", dayThree),
  ], "BATCH", dayThree), sharedExpense: { amount: "1000.00", description: "Synthetic shared travel" }, driverDecision: "suggested" };
  const batchResult = await post(expenseBatch, staff);
  assert.equal(batchResult.value.success, true);
  assert.deepEqual((await db.query(`SELECT gross::text,"entryExpenses"::text,"sharedExpense"::text,net::text,rate::text,amount::text
    FROM "EmployeeCollectionCommission" WHERE "batchId"=$1`, [batchResult.value.id])).rows,
    [{ gross: "30000.00", entryExpenses: "1000.00", sharedExpense: "1000.00", net: "28000.00", rate: "10.00", amount: "2800.00" }]);
  assert.deepEqual((await db.query(`SELECT assigned,amount::text FROM "EmployeeDriverDay" WHERE "employeeId"=$1 AND day=$2`,
    [fixture.collector, dayThree])).rows, [{ assigned: true, amount: "2000.00" }]);
  assert.deepEqual((await db.query(`SELECT sum(amount)::text AS total FROM (
    SELECT amount FROM "EmployeeCollectionCommission" WHERE "employeeId"=$1 AND "businessDate"=$2
    UNION ALL SELECT amount FROM "EmployeeDriverDay" WHERE "employeeId"=$1 AND day=$2 AND assigned
  ) daily`, [fixture.collector, dayThree])).rows, [{ total: "4800.00" }]);
  const repeatedBatch = { ...command([await entry(35, "1000.00", "CASH", dayThree)], "BATCH", dayThree), driverDecision: "suggested" };
  const repeated = await post(repeatedBatch, staff);
  assert.equal(repeated.value.success, true);
  assert.deepEqual(await post(repeatedBatch, staff).then(result => result.value), repeated.value);
  assert.deepEqual((await db.query(`SELECT count(*)::int AS count,sum(amount)::text AS total FROM "EmployeeDriverDay"
    WHERE "employeeId"=$1 AND day=$2 AND assigned`, [fixture.collector, dayThree])).rows,
    [{ count: 1, total: "2000.00" }]);

  const dayFour = "2024-02-04";
  const declined = await post({ ...command([await entry(32, "1000.00", "CASH", dayFour)], "INDIVIDUAL", dayFour), driverDecision: "decline" }, staff);
  assert.equal(declined.value.success, true);
  assert.equal((await post({ ...command([await entry(33, "1000.00", "CASH", dayFour)], "BATCH", dayFour), driverDecision: "suggested" }, staff)).value.success, true);
  assert.deepEqual((await db.query(`SELECT assigned,amount FROM "EmployeeDriverDay" WHERE "employeeId"=$1 AND day=$2`,
    [fixture.collector, dayFour])).rows, [{ assigned: false, amount: null }]);

  const dayFive = "2024-02-05";
  assert.equal((await post({ ...command([await entry(34, "1000.00", "CASH", dayFive)], "INDIVIDUAL", dayFive), driverDecision: "suggested" }, staff)).value.success, true);
  assert.equal((await post({ ...command([await entry(32, "1000.00", "CASH", dayFive)], "BATCH", dayFive), driverDecision: "suggested" }, staff)).value.success, true);
  assert.deepEqual((await db.query(`SELECT count(*)::int AS count,sum(amount)::text AS total FROM "EmployeeDriverDay"
    WHERE "employeeId"=$1 AND day=$2 AND assigned`, [fixture.collector, dayFive])).rows,
    [{ count: 1, total: "2000.00" }]);
  console.log("PASS authenticated Collections allocations, authorization, stale rollback, replay and overlapping writers");
}
