import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

export async function verifyDraftPersistence({ application, password, sql, posting }) {
  const {
    saveUserDraft, readUserDraft, listUserDrafts, discardUserDraft,
    cleanExpiredDrafts, lockDraftForPosting, retireUserDraft,
  } = await import("../src/lib/user-drafts.ts");
  const { protectedSignIn } = await import("../src/lib/sign-in-security.ts");
  const { terminateBrowserSession, readBrowserSession } = await import("../src/lib/browser-session.ts");
  const { encodeDraftPayload } = await import("../src/lib/draft-payload.ts");
  const login = async (name, role) => {
    const actor = await protectedSignIn(name, password, role, new Headers());
    assert.ok(actor);
    return actor;
  };
  const admin = await login("Admin", "ADMIN");
  const staff = await login("Staff", "STAFF");
  const restricted = await login("Restricted", "STAFF");
  const initial = { fullName: "Synthetic customer", nic: "", mobile: "", additionalMobile: "", address: "",
    area: "", guarantorDetails: "", notes: "" };
  const sample = (id = randomUUID(), version = 0, payload = initial) => ({ id, version, schemaVersion: 1, workflow: "CUSTOMER", payload });
  const financialState = async () => (await sql.query(`SELECT
    (SELECT COUNT(*) FROM "Customer") AS customers,
    (SELECT COUNT(*) FROM "Sale") AS sales,
    (SELECT COUNT(*) FROM "Payment") AS payments,
    (SELECT COUNT(*) FROM "PaymentAllocation") AS allocations,
    (SELECT COUNT(*) FROM "Installment") AS installments,
    (SELECT COUNT(*) FROM "InventoryMovement") AS inventory,
    (SELECT COUNT(*) FROM "EmployeeCollectionCommission") AS commissions,
    (SELECT COUNT(*) FROM "EmployeeAttendance") AS attendance,
    (SELECT COUNT(*) FROM "EmployeeCommissionPayment") AS settlement,
    (SELECT COUNT(*) FROM "VehicleExpense") AS expenses,
    (SELECT COUNT(*) FROM "AuditLog") AS audit`)).rows;
  const snapshot = await financialState();
  const { rows: indexes } = await sql.query(`SELECT indexname FROM pg_indexes
    WHERE schemaname = 'public' AND tablename = 'UserDraft' ORDER BY indexname COLLATE "C"`);
  assert.deepEqual(indexes.map(row => row.indexname), [
    "UserDraft_closedAt_expiresAt_idx", "UserDraft_pkey", "UserDraft_userId_closedAt_savedAt_idx",
  ]);
  const { rows: constraints } = await sql.query(`SELECT pg_get_constraintdef(oid) AS definition FROM pg_constraint
    WHERE conrelid = 'public."UserDraft"'::regclass`);
  assert.ok(constraints.some(row => row.definition === 'PRIMARY KEY ("userId", id)'));
  assert.ok(constraints.some(row => row.definition.includes('REFERENCES "User"(id) ON UPDATE CASCADE ON DELETE RESTRICT')));
  assert.ok(constraints.some(row => row.definition.includes('"schemaVersion" > 0')));
  assert.ok(constraints.some(row => row.definition.includes('"payload" IS NOT NULL') || row.definition.includes('payload IS NOT NULL')));
  const longText = "ක".repeat(1000);
  const many = {
    day: "2025-01-01", employee: "staff-employee", vehicleId: "", saleId: null, billNumber: "", revision: "",
    amount: "", method: "CASH", notes: "", editing: null, recordingMode: "MULTIPLE", expense: { amount: "", description: "" },
    entries: Array.from({ length: 100 }, () => ({ key: randomUUID(), saleId: "synthetic", billNumber: "9988",
      amount: "1.00", method: "CASH", notes: longText, revision: "a".repeat(64), expense: { amount: "1.00", description: longText } })),
  };
  assert.ok(Buffer.byteLength(encodeDraftPayload("COLLECTION", many)) > 512 * 1024);
  const tooLarge = "\u0001".repeat(1000);
  assert.equal(encodeDraftPayload("COLLECTION", { ...many, entries: many.entries.map(entry =>
    ({ ...entry, notes: tooLarge, expense: { amount: "1.00", description: tooLarge } })) }), null);
  const largeDraft = { id: randomUUID(), version: 0, schemaVersion: 1, workflow: "COLLECTION", payload: many };
  assert.ok((await saveUserDraft(staff, largeDraft)).ok);
  assert.deepEqual((await readUserDraft(staff, largeDraft.id, "COLLECTION")).payload.entries, many.entries);
  assert.ok((await discardUserDraft(staff, { id: largeDraft.id, version: 1 })).ok);
  const first = sample();
  assert.equal((await saveUserDraft(restricted, first)).reason, "session");
  assert.equal((await saveUserDraft(staff, { ...first, workflow: "CREDENTIALS" })).reason, "invalid");
  assert.equal((await saveUserDraft(staff, { ...first, schemaVersion: 2 })).reason, "invalid");
  assert.equal((await saveUserDraft(staff, sample(undefined, 0, { ...initial, password: "forbidden" }))).reason, "invalid");
  const beforeSession = await readBrowserSession(staff);
  const duplicate = await Promise.all([saveUserDraft(staff, first), saveUserDraft(staff, first)]);
  assert.ok(duplicate.every(result => result.ok && result.draft.version === 1 && result.draft.id === first.id));
  assert.deepEqual(await readBrowserSession(staff), beforeSession);
  await application.employee.update({ where: { id: staff.employeeId }, data: { isActive: false } });
  assert.equal((await saveUserDraft(staff, first)).reason, "session");
  await application.employee.update({ where: { id: staff.employeeId }, data: { isActive: true } });
  assert.equal(await readUserDraft(admin, first.id, "CUSTOMER"), null);
  assert.equal((await discardUserDraft(admin, { id: first.id, version: 1 })).reason, "unavailable");
  assert.equal((await saveUserDraft(admin, { ...first, version: 1 })).reason, "unavailable");
  assert.ok((await saveUserDraft(admin, sample(first.id, 0, { ...initial, fullName: "Different synthetic owner" }))).ok);
  assert.deepEqual((await readUserDraft(staff, first.id, "CUSTOMER")).payload, initial);
  assert.ok((await discardUserDraft(admin, { id: first.id, version: 1 })).ok);
  const prior = await readUserDraft(staff, first.id, "CUSTOMER");
  assert.deepEqual(prior.payload, initial);
  assert.equal(+prior.expiresAt - +prior.savedAt, 604800000);
  assert.equal((await listUserDrafts(staff)).length, 1);
  assert.equal(+(await readUserDraft(staff, first.id, "CUSTOMER")).expiresAt, +prior.expiresAt);
  const changed = sample(first.id, 1, { ...initial, notes: "Updated synthetic note" });
  assert.equal((await saveUserDraft(staff, changed)).draft.version, 2);
  assert.equal((await saveUserDraft(staff, sample(first.id, 1, { ...initial, notes: "Stale update" }))).reason, "conflict");
  assert.equal((await saveUserDraft(staff, changed)).draft.version, 2);
  assert.equal((await discardUserDraft(staff, { id: first.id, version: 1 })).reason, "conflict");
  await application.user.update({ where: { id: staff.id }, data: { username: "Renamed staff" } });
  assert.equal((await readUserDraft(staff, first.id, "CUSTOMER")).version, 2);
  await application.user.update({ where: { id: staff.id }, data: { username: "Staff" } });

  await assert.rejects(application.$transaction(async tx => {
    const draft = await lockDraftForPosting(tx, staff, "CUSTOMER", { id: first.id, version: 2 });
    await retireUserDraft(tx, draft, "synthetic-rollback");
    throw new Error("Synthetic transaction rollback");
  }), /Synthetic transaction rollback/);
  assert.equal((await readUserDraft(staff, first.id, "CUSTOMER")).version, 2);
  await application.$transaction(async tx => {
    const draft = await lockDraftForPosting(tx, staff, "CUSTOMER", { id: first.id, version: 2 });
    await retireUserDraft(tx, draft, "synthetic-success");
  });
  assert.equal(await readUserDraft(staff, first.id, "CUSTOMER"), null);
  assert.equal((await saveUserDraft(staff, first)).reason, "unavailable");
  await application.$transaction(async tx => {
    assert.equal((await lockDraftForPosting(tx, staff, "CUSTOMER", { id: first.id, version: 2 })).receipt, "synthetic-success");
  });
  const capped = await Promise.all(Array.from({ length: 21 }, () => saveUserDraft(admin, sample())));
  assert.equal(capped.filter(result => result.ok).length, 20);
  assert.equal(capped.filter(result => result.reason === "capacity").length, 1);
  const active = await listUserDrafts(admin);
  const expired = active.slice(0, 2);
  const fixture = new Date("2001-01-01T00:00:00Z");
  await application.userDraft.updateMany({ where: { id: { in: expired.map(row => row.id) } },
    data: { createdAt: new Date("2000-12-25T00:00:00Z"), savedAt: new Date("2000-12-25T00:00:00Z"), expiresAt: fixture } });
  assert.equal(await cleanExpiredDrafts(1, new Date(+fixture - 1)), 0);
  assert.equal((await listUserDrafts(admin)).length, 18);
  assert.equal((await saveUserDraft(admin, sample(expired[0].id, 1))).reason, "expired");
  assert.equal(await cleanExpiredDrafts(1, fixture), 1);
  assert.equal(await cleanExpiredDrafts(4, fixture), 1);
  assert.equal(await cleanExpiredDrafts(4, fixture), 0);
  for (const row of await listUserDrafts(admin)) {
    assert.ok((await discardUserDraft(admin, row)).ok);
    assert.equal((await saveUserDraft(admin, sample(row.id))).reason, "unavailable");
  }
  await terminateBrowserSession(staff.sessionKey);
  assert.equal((await saveUserDraft(staff, sample())).reason, "session");
  assert.deepEqual(await financialState(), snapshot);
  console.log("PASS draft ownership, authentication, replay, stale revisions, concurrent capacity, expiry, cleanup, posting lock rollback and unchanged financial counts.");

  if (posting) {
    const { postCollections, readCollectionSale } = await import("../src/lib/collections.ts");
    const { collectionDay } = await import("../src/lib/collection-money.ts");
    let actor = await login("Staff", "STAFF");
    const customer = await application.customer.create({ data: {
      fullName: "Synthetic collection account", nic: "200000000042", mobile: "0771000042", address: "Synthetic address",
    } });
    const product = await application.product.create({ data: { name: "Synthetic Collection Product", price: 1000 } });
    const sale = await application.sale.create({ data: {
      billNumber: "988842", customerId: customer.id, saleDate: new Date("2025-01-01"), totalAmount: 1000,
      installments: { create: { installmentNumber: 1, dueDate: new Date("2025-02-01"), scheduledAmount: 1000 } },
      items: { create: { productId: product.id, productName: product.name, quantity: 1, unitPrice: 1000,
        lineTotal: 1000, stockDeducted: false } },
    } });
    const day = collectionDay();
    const employeeId = actor.employeeId;
    const expense = { amount: "", description: "" };
    let paymentCount = 0;
    for (const kind of ["INDIVIDUAL", "MULTI_PAYMENT", "BATCH"]) {
      const current = await readCollectionSale(sale.id, day);
      const entry = { saleId: sale.id, amount: "15.00", method: "CASH", notes: "Synthetic payment",
        revision: current.revision };
      const multiple = kind === "MULTI_PAYMENT";
      const batch = kind === "BATCH";
      const entries = multiple ? [{ ...entry, day, employeeId }, { ...entry, amount: "10.00", day, employeeId }] : [entry];
      const command = { requestKey: randomUUID(), kind, day, employeeId, entries, ...(batch ? { sharedExpense: expense } : {}) };
      const input = {
        id: randomUUID(), version: 0, schemaVersion: 1, workflow: batch ? "BATCH" : "COLLECTION",
        payload: { day, employee: employeeId, vehicleId: "", saleId: null, billNumber: "", revision: "",
          amount: "", method: "CASH", notes: "", editing: null,
          entries: entries.map(payment => ({ ...payment, key: randomUUID(), billNumber: sale.billNumber })),
          ...(batch ? { sharedExpense: expense } : { recordingMode: multiple ? "MULTIPLE" : "SINGLE", expense }) },
      };
      const saved = await saveUserDraft(actor, input);
      assert.ok(saved.ok);
      assert.equal(await application.payment.count(), paymentCount);
      const ref = { id: input.id, version: 1 };
      const attached = { actor, ref };
      const wrong = await postCollections(actor.id, { ...command, entries: entries.map(row => ({ ...row, amount: "16.00" })) }, attached);
      assert.equal(wrong.success, false);
      assert.equal((await readUserDraft(actor, input.id, input.workflow)).version, 1);
      const posted = await postCollections(actor.id, command, attached);
      assert.equal(posted.success, true, posted.error);
      paymentCount += entries.length;
      assert.equal(await application.payment.count(), paymentCount);
      assert.equal(await readUserDraft(actor, input.id, input.workflow), null);
      assert.deepEqual(await postCollections(actor.id, { ...command, requestKey: randomUUID() }, attached), posted);
      assert.equal(await application.payment.count(), paymentCount);
      assert.equal((await saveUserDraft(actor, input)).reason, "unavailable");
      await terminateBrowserSession(actor.sessionKey);
      assert.equal((await postCollections(actor.id, command, attached)).success, false);
      actor = await login("Staff", "STAFF");
      assert.deepEqual(await postCollections(actor.id, command, { actor, ref }), posted);
      assert.equal(await application.payment.count(), paymentCount);
    }
    const settings = await application.employeeCommissionSettings.findUniqueOrThrow({ where: { id: 1 } });
    const employeeDay = "2025-01-02";
    const current = await readCollectionSale(sale.id, employeeDay);
    const originalRate = settings.driverDailyAmount.toFixed(2);
    const originalCollectionRate = settings.collectionRate.toFixed(2);
    const command = {
      requestKey: randomUUID(), kind: "INDIVIDUAL", day: employeeDay, employeeId,
      driverDecision: "assign", reviewedDriverRate: originalRate, reviewedCollectionRate: originalCollectionRate,
      entries: [{ saleId: sale.id, amount: "10.00", method: "CASH", notes: "Synthetic driver preview", revision: current.revision }],
    };
    const priorCommissions = await application.employeeCollectionCommission.findMany({
      orderBy: { batchId: "asc" }, select: { batchId: true, rate: true, amount: true, settingsVersion: true },
    });
    const evidenceTables = [
      "Customer", "Sale", "SaleItem", "Product", "ProductBrand", "InventoryMovement", "Payment", "PaymentAllocation",
      "Installment", "EmployeeCollectionCommission", "EmployeeDriverDay", "EmployeeAttendance",
      "EmployeeCommissionPayment", "EmployeeCommissionAdjustment", "SaleCorrection", "SaleScheduleRevision",
    ];
    const financialEvidence = async () => Object.fromEntries((await sql.query(evidenceTables.map(table => `
      SELECT '${table}' AS name,
        md5(COALESCE(string_agg(to_jsonb(record)::text, E'\\n' ORDER BY to_jsonb(record)::text), '')) AS digest
      FROM "${table}" record
    `).join(" UNION ALL "))).rows.map(row => [row.name, row.digest]));
    const previousEvidence = await financialEvidence();
    await application.employeeCommissionSettings.update({ where: { id: 1 }, data: {
      driverDailyAmount: "3000.00", collectionRate: "20.00", version: { increment: 1 },
    } });
    const staleCollection = await postCollections(actor.id, command);
    assert.deepEqual(staleCollection.rateChange, { field: "collection", previous: originalCollectionRate, current: "20.00" });
    command.reviewedCollectionRate = "20.00";
    const staleDriver = await postCollections(actor.id, command);
    assert.deepEqual(staleDriver.rateChange, { field: "driver", previous: originalRate, current: "3000.00" });
    assert.equal(await application.payment.count(), paymentCount);
    assert.equal(await application.employeeDriverDay.count(), 0);
    command.reviewedDriverRate = "3000.00";
    await application.employeeCommissionSettings.update({ where: { id: 1 },
      data: { driverDailyAmount: "3200.00", version: { increment: 1 } } });
    const staleAgain = await postCollections(actor.id, command);
    assert.deepEqual(staleAgain.rateChange, { field: "driver", previous: "3000.00", current: "3200.00" });
    assert.deepEqual(await financialEvidence(), previousEvidence);
    command.reviewedDriverRate = "3200.00";
    const approved = await postCollections(actor.id, command);
    assert.equal(approved.success, true, approved.error);
    paymentCount++;
    const earning = await application.employeeDriverDay.findFirstOrThrow({ where: { employeeId } });
    assert.equal(earning.amount.toFixed(2), "3200.00");
    const approvedRate = await application.employeeCollectionCommission.findUniqueOrThrow({ where: { batchId: approved.id } });
    assert.equal(approvedRate.rate.toFixed(2), "20.00");
    assert.equal(approvedRate.amount.toFixed(2), "2.00");
    assert.deepEqual(await application.employeeCollectionCommission.findMany({
      where: { batchId: { in: priorCommissions.map(row => row.batchId) } }, orderBy: { batchId: "asc" },
      select: { batchId: true, rate: true, amount: true, settingsVersion: true },
    }), priorCommissions);
    await application.employeeCommissionSettings.update({ where: { id: 1 },
      data: { driverDailyAmount: "3400.00", version: { increment: 1 } } });
    const after = await readCollectionSale(sale.id, employeeDay);
    const repeat = await postCollections(actor.id, {
      ...command, requestKey: randomUUID(), entries: command.entries.map(row => ({ ...row, revision: after.revision })),
    });
    assert.equal(repeat.success, true, repeat.error);
    paymentCount++;
    assert.equal(await application.employeeDriverDay.count(), 1);
    assert.equal((await application.employeeDriverDay.findFirstOrThrow({ where: { employeeId } })).amount.toFixed(2), "3200.00");
    assert.equal(await application.paymentAllocation.count(), paymentCount);
    console.log("PASS backdated posting-time rates, stale Collection and repeated Driver quote rejection, unchanged posted evidence and Driver deduplication.");

    let releaseWriter;
    let signalLocked;
    const release = new Promise(done => { releaseWriter = done; });
    const locked = new Promise(done => { signalLocked = done; });
    const afterRepeat = await readCollectionSale(sale.id, employeeDay);
    const writer = application.$transaction(async tx => {
      await tx.employeeCommissionSettings.update({ where: { id: 1 },
        data: { collectionRate: "21.00", version: { increment: 1 } } });
      signalLocked();
      await release;
    }, { timeout: 15_000 });
    await Promise.race([locked, writer]);
    const competing = postCollections(actor.id, {
      ...command, requestKey: randomUUID(), entries: command.entries.map(row => ({ ...row, revision: afterRepeat.revision })),
    });
    let waiting = false;
    try {
      const deadline = Date.now() + 5_000;
      while (!waiting && Date.now() < deadline) {
        const { rows } = await sql.query(`SELECT EXISTS (SELECT 1 FROM pg_stat_activity
          WHERE pid <> pg_backend_pid() AND wait_event_type = 'Lock'
          AND query LIKE '%EmployeeCommissionSettings%FOR SHARE%') AS waiting`);
        waiting = rows[0].waiting;
        if (!waiting) await new Promise(done => setTimeout(done, 25));
      }
    } finally {
      releaseWriter();
    }
    await writer;
    const concurrent = await competing;
    assert.ok(waiting, "The posting must wait behind the settings update.");
    assert.deepEqual(concurrent.rateChange, { field: "collection", previous: "20.00", current: "21.00" });
    assert.equal(await application.payment.count(), paymentCount);
    console.log("PASS a concurrent rate update serializes with financial posting and forces re-review.");

    const sharedDay = "2025-01-03";
    const raceBills = await Promise.all(["988843", "988844"].map(billNumber => application.sale.create({ data: {
      billNumber, customerId: customer.id, saleDate: new Date("2025-01-01"), totalAmount: 1000,
      installments: { create: { installmentNumber: 1, dueDate: new Date("2025-02-01"), scheduledAmount: 1000 } },
      items: { create: { productId: product.id, productName: product.name, quantity: 1, unitPrice: 1000,
        lineTotal: 1000, stockDeducted: false } },
    } })));
    const raceQuotes = await Promise.all(raceBills.map(bill => readCollectionSale(bill.id, sharedDay)));
    const race = await Promise.all(raceQuotes.map(bill => postCollections(actor.id, {
      ...command, requestKey: randomUUID(), day: sharedDay, reviewedCollectionRate: "21.00", reviewedDriverRate: "3400.00",
      entries: [{ ...command.entries[0], saleId: bill.id, revision: bill.revision }],
    })));
    assert.ok(race.every(result => result.success), JSON.stringify(race));
    const raceEarnings = await application.employeeDriverDay.findMany({ where: { employeeId, day: new Date(sharedDay) } });
    assert.deepEqual(raceEarnings.map(row => row.amount.toFixed(2)), ["3400.00"]);
    assert.equal(await application.payment.count(), paymentCount + 2);
    assert.equal(await application.paymentAllocation.count(), paymentCount + 2);
    console.log("PASS concurrent Collection postings on separate bills create two receipts and one Driver earning.");
    console.log("PASS actual isolated Single, Multiple and Batch Collection posting, wrong-draft rejection, retirement, replay after reauthentication and allocation counts.");
  }
}
