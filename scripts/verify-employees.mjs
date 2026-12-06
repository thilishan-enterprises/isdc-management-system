import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

export async function verifyEmployees({ db, invoke, invokeCommission = invoke, request, admin, adminId, staff }) {
  const form = fields => {
    const result = new FormData();
    for (const [key, value] of Object.entries(fields)) {
      if (Array.isArray(value)) for (const item of value) result.append(key, String(item));
      else result.set(key, String(value));
    }
    return result;
  };
  const run = async (name, fields, jar = admin) => (await invoke(name, [form(fields)], jar)).value;
  const profile = { fullName: "=Synthetic Employee", nic: "123456789v", mobile: "0715567001",
    additionalMobile: "0725567002", address: "Synthetic address", joiningDate: "2024-01-01", resignationDate: "2024-03-01" };
  assert.equal((await run("saveEmployee", { fullName: " " })).ok, false);
  assert.equal((await run("saveEmployee", { fullName: "Invalid", nic: "123" })).ok, false);
  assert.equal((await run("saveEmployee", { fullName: "Name Only Employee" })).ok, false);
  const nameOnly = { id: "legacy-name-only-employee" };
  await db.query(`INSERT INTO "Employee" (id,"fullName","updatedAt") VALUES ($1,'Name Only Employee',NOW())`, [nameOnly.id]);
  const { rows: [minimal] } = await db.query(`SELECT nic,mobile,"additionalMobile",address,"joiningDate","resignationDate","isActive"
    FROM "Employee" WHERE id=$1`, [nameOnly.id]);
  assert.deepEqual(minimal, { nic: null, mobile: null, additionalMobile: null, address: null,
    joiningDate: null, resignationDate: null, isActive: true });
  assert.equal((await run("saveEmployeeAssignment", { employeeId: nameOnly.id, day: "2024-02-01",
    taskTypeId: "employee-task-sales", rate: "0" })).ok, true);
  assert.equal((await run("saveEmployeeAttendance", { employeeId: nameOnly.id, day: "2024-02-01", status: "PRESENT" })).ok, true);
  assert.equal((await run("saveEmployee", { id: nameOnly.id, version: 0, fullName: "Name Only Employee", joiningDate: "2024-02-02" })).ok, false);
  assert.equal((await run("saveEmployee", { id: nameOnly.id, version: 0, fullName: "Name Only Employee", joiningDate: "2024-01-01",
    mobile: "0715567003" })).ok, true);
  assert.equal((await run("saveEmployee", { ...profile, resignationDate: "2023-12-31" })).ok, false);
  const saved = await run("saveEmployee", profile);
  assert.equal(saved.ok, true);
  const id = saved.id;
  const history = { ...profile, fullName: "Employment period fixture", nic: "199900098765", resignationDate: "" };
  const lifecycle = await run("saveEmployee", history);
  assert.equal(lifecycle.ok, true);
  const employment = { id: lifecycle.id, reason: "Synthetic employment change" };
  assert.equal((await run("recordEmploymentChange", { ...employment, version: 0, change: "resign", day: "2024-02-01" })).ok, true);
  assert.equal((await run("recordEmploymentChange", { ...employment, version: 1, change: "rejoin", day: "2024-02-01" })).ok, false);
  assert.equal((await run("recordEmploymentChange", { ...employment, version: 1, change: "rejoin", day: "2024-03-01" })).ok, true);
  assert.deepEqual((await db.query(`SELECT "startsOn"::text AS start,"endsOn"::text AS end FROM "EmployeeEmploymentPeriod"
    WHERE "employeeId"=$1 ORDER BY "startsOn"`, [lifecycle.id])).rows,
    [{ start: "2024-01-01", end: "2024-02-01" }, { start: "2024-03-01", end: null }]);
  await assert.rejects(db.query(`INSERT INTO "EmployeeEmploymentPeriod" (id,"employeeId","startsOn","endsOn")
    VALUES ('synthetic-overlap',$1,'2024-01-15','2024-02-10')`, [lifecycle.id]), { code: "23P01" });
  assert.equal((await run("saveEmployeeAssignment", { employeeId: lifecycle.id, day: "2024-02-15",
    taskTypeId: "employee-task-sales", rate: "0" })).ok, false);
  const driver = { employeeId: lifecycle.id, day: "2024-03-02", taskTypeIds: ["employee-task-driver", "employee-task-sales"] };
  const againstSameDay = await Promise.all([run("addEmployeeAssignments", driver), run("addEmployeeAssignments", driver)]);
  assert.equal(againstSameDay.filter(result => result.ok).length, 1);
  assert.deepEqual((await db.query(`SELECT amount::text,source FROM "EmployeeDriverDay" WHERE "employeeId"=$1`, [lifecycle.id])).rows,
    [{ amount: "2000.00", source: "ASSIGNMENT" }]);
  const { rows: [driverAssignment] } = await db.query(`SELECT id, version FROM "EmployeeAssignment"
    WHERE "employeeId"=$1 AND "taskTypeId"='employee-task-driver'`, [lifecycle.id]);
  assert.equal((await run("saveEmployeeAssignment", { ...driverAssignment, cancel: "1", reason: "Synthetic reassignment review" })).ok, true);
  assert.equal((await run("addEmployeeAssignments", { ...driver, taskTypeIds: ["employee-task-driver"] })).ok, true);
  assert.equal((await db.query(`SELECT count(*)::int AS count FROM "EmployeeDriverDay" WHERE "employeeId"=$1`, [lifecycle.id])).rows[0].count, 1);
  assert.equal((await run("saveEmployee", { ...profile, nic: "123456789X" })).ok, false);
  assert.equal((await run("saveEmployee", { ...profile, id, version: 0, fullName: "=Employee Edited" })).ok, true);
  assert.equal((await run("saveEmployee", { ...profile, id, version: 0 })).ok, false);
  assert.equal((await run("changeEmployeeStatus", { id, version: 1, reason: "Synthetic deactivation" })).ok, true);
  assert.equal((await run("changeEmployeeStatus", { id, version: 2, reason: "Synthetic reactivation" })).ok, true);
  assert.equal((await run("saveEmployeeTask", { name: "Warehouse duty" })).ok, true);
  const task = (await db.query('SELECT id FROM "EmployeeTaskType" WHERE name=$1', ["Warehouse duty"])).rows[0].id;
  assert.equal((await run("saveEmployeeTask", { id: task, version: 0, name: "Updated warehouse duty" })).ok, true);
  assert.equal((await run("saveEmployeeTask", { id: task, version: 1, name: "Updated warehouse duty", toggle: 1, reason: "Synthetic" })).ok, true);
  const day = "2024-02-01";
  const sales = { employeeId: id, day, taskTypeId: "employee-task-sales", rate: "0.00" };
  const coll = { ...sales, taskTypeId: "employee-task-collections", rate: "12.25" };
  assert.equal((await run("saveEmployeeAssignment", { ...sales, taskTypeId: task })).ok, false);
  const [one, two] = await Promise.all([run("saveEmployeeAssignment", sales), run("saveEmployeeAssignment", sales)]);
  assert.equal([one, two].filter(row => row.ok).length, 1);
  assert.equal((await run("saveEmployeeAssignment", coll)).ok, true);
  assert.equal((await run("saveEmployeeAssignment", { ...sales, employeeId: "collection-collector", rate: "5.00" })).ok, true);
  const assignment = (await db.query('SELECT id FROM "EmployeeAssignment" WHERE "employeeId"=$1 AND "taskTypeId"=$2', [id, sales.taskTypeId])).rows[0];
  const edit = { ...sales, id: assignment.id, version: 0, rate: "9.50" };
  assert.equal((await run("saveEmployeeAssignment", edit)).ok, false);
  assert.equal((await run("saveEmployeeAssignment", { ...edit, reason: "Synthetic rate change" })).ok, true);
  assert.equal((await run("saveEmployeeAssignment", { ...edit, reason: "Stale" })).ok, false);
  const rateChange = (await db.query(`SELECT "beforeData"->>'rate' AS before, "afterData"->>'rate' AS after, reason
    FROM "AuditLog" WHERE "entityId"=$1 AND action='ASSIGNMENT_UPDATED'`, [assignment.id])).rows;
  assert.deepEqual(rateChange, [{ before: "0", after: "9.5", reason: "Synthetic rate change" }]);
  const source = (await db.query(`SELECT id,version,"employeeId","taskTypeId" FROM "EmployeeAssignment" WHERE day=$1 AND "cancelledAt" IS NULL ORDER BY "employeeId","taskTypeId"`, [day])).rows;
  const copy = { source: day, day: "2024-02-02", snapshot: JSON.stringify(source.map(row => [row.id, row.version])) };
  assert.equal((await run("copyEmployeeAssignments", copy)).ok, true);
  assert.equal((await run("copyEmployeeAssignments", copy)).ok, true);
  assert.equal((await db.query('SELECT count(*)::int AS count FROM "EmployeeAssignment" WHERE day=$1 AND (rate<>0 OR notes IS NOT NULL)', [copy.day])).rows[0].count, 0);
  assert.equal((await db.query('SELECT count(*)::int AS count FROM "EmployeeAssignment" WHERE day=$1', [copy.day])).rows[0].count, source.length);
  const last = source.at(-1);
  assert.equal((await run("saveEmployeeAssignment", { day: "2024-02-03", employeeId: last.employeeId, taskTypeId: last.taskTypeId, rate: "4" })).ok, true);
  assert.equal((await run("copyEmployeeAssignments", { ...copy, day: "2024-02-03" })).ok, true);
  assert.equal((await db.query('SELECT count(*)::int AS count FROM "EmployeeAssignment" WHERE day=$1', ["2024-02-03"])).rows[0].count, source.length);
  assert.equal((await run("saveEmployeeAssignment", { id: assignment.id, version: 1, cancel: 1, reason: "Wrong task" })).ok, true);
  const attendance = { employeeId: id, day, status: "ABSENT" };
  assert.equal((await run("saveEmployeeAttendance", attendance)).ok, true);
  assert.equal((await run("saveEmployeeAttendance", attendance)).ok, false);
  assert.equal((await run("saveEmployeeAttendance", { ...attendance, status: "LEAVE", version: 0 })).ok, true);
  assert.equal((await run("saveEmployeeAttendance", { ...attendance, reset: 1, version: 0 })).ok, false);
  assert.equal((await run("saveEmployeeAttendance", { ...attendance, reset: 1, version: 1 })).ok, true);
  assert.deepEqual((await db.query(`SELECT version,"resetAt" IS NOT NULL AS reset
    FROM "EmployeeAttendance" WHERE "employeeId"=$1 AND day=$2::date`, [id, day])).rows, [{ version: 2, reset: true }]);
  assert.equal((await run("saveEmployeeAttendance", { employeeId: id, day: "2024-02-02", status: "DAY_OFF" })).ok, true);
  assert.equal((await run("saveEmployee", { ...profile, id, version: 3, joiningDate: "2024-02-03" })).ok, false);

  const { rows: [collectionSource] } = await db.query(`SELECT "batchId", "amount"::text FROM "EmployeeCollectionCommission"
    WHERE "employeeId"='collection-collector' AND "businessDate"='2024-01-10' ORDER BY "postedAt", "batchId" LIMIT 1`);
  assert.ok(collectionSource);
  const correction = new FormData();
  for (const [key, value] of Object.entries({ sourceId: collectionSource.batchId, sourceType: "COLLECTIONS", revision: "0",
    amount: (Number(collectionSource.amount) + 0.1).toFixed(2), reason: "=SUM(1,2)", requestKey: randomUUID() })) correction.set(key, value);
  assert.equal((await invokeCommission("correctCommission", [correction], admin)).value.ok, true);
  assert.deepEqual((await db.query(`SELECT "amount"::text FROM "EmployeeCollectionCommission" WHERE "batchId"=$1`,
    [collectionSource.batchId])).rows, [{ amount: collectionSource.amount }]);
  await db.query("BEGIN");
  try {
    await db.query(`INSERT INTO "EmployeeCommissionPayment"(id,"employeeId",kind,"requestKey","actualDay","postedAt",amount,"actorId",reason) VALUES
    ('export-assumed-settlement','collection-collector','AUTOMATIC',gen_random_uuid(),NULL,'2024-01-11',0.10,NULL,'Synthetic automatic assumption'),
      ('export-assumption-reversal','collection-collector','REVERSE_ASSUMPTION',gen_random_uuid(),NULL,'2024-01-12',-0.05,$1,'Synthetic assumption reversal'),
      ('export-confirmed-payment','collection-collector','MANUAL',gen_random_uuid(),'2024-01-11','2024-01-12',0.10,$1,'Synthetic confirmed payment'),
    ('export-credit-transfer','collection-collector','CREDIT',gen_random_uuid(),NULL,'2024-01-13',0,NULL,'Synthetic credit application')`, [adminId]);
    await db.query(`INSERT INTO "EmployeeCommissionPaymentAllocation"("paymentId","businessDate",amount) VALUES
      ('export-assumed-settlement','2024-01-10',0.10),('export-assumption-reversal','2024-01-10',-0.05),
      ('export-confirmed-payment','2024-01-10',0.10),('export-credit-transfer','2024-01-10',-0.05),
      ('export-credit-transfer','2024-01-11',0.05)`);
    await db.query("COMMIT");
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  }
  const ledgerPath = "/employees/export?scope=commission-ledger&id=collection-collector&month=2024-01&format=csv";
  const ledgerResponse = await request(ledgerPath, {}, admin);
  assert.equal(ledgerResponse.status, 200, await ledgerResponse.clone().text());
  const ledgerCsv = await ledgerResponse.text();
  for (const value of ["Employee", "Activity date", "Posted at", "COLLECTIONS", collectionSource.batchId,
    "Gross collections (LKR)", "Collection expenses (LKR)", "Net commission basis (LKR)", "CORRECTION", "'=SUM(1,2)",
    "CONFIRMED_PAYMENT", "ASSUMED_SETTLEMENT", "ASSUMPTION_REVERSAL", "CREDIT_TRANSFER"]) {
    assert.ok(ledgerCsv.includes(value), `Detailed commission export omitted ${value}`);
  }
  assert.equal(ledgerCsv.includes("NIC"), false);
  const ledgerWorkbook = await request(ledgerPath.replace("format=csv", "format=xlsx"), {}, admin);
  assert.equal(ledgerWorkbook.status, 200);
  const workbookModule = await import("exceljs");
  const workbook = new workbookModule.default.Workbook();
  await workbook.xlsx.load(Buffer.from(await ledgerWorkbook.arrayBuffer()));
  const sheet = workbook.getWorksheet("Employees");
  assert.ok(sheet);
  const headerMap = new Map(sheet.getRow(1).values.slice(1).map((value, index) => [String(value), index + 1]));
  const exportedRows = sheet.getRows(2, sheet.rowCount - 1) ?? [];
  const cell = (row, name) => row.getCell(headerMap.get(name)).value;
  const correctionRow = exportedRows.find(row => cell(row, "Event type") === "CORRECTION");
  const collectionRow = exportedRows.find(row => cell(row, "Event type") === "EARNING" && cell(row, "Source reference") === collectionSource.batchId);
  const { rows: [ledgerBalance] } = await db.query(`WITH earned AS (
    SELECT amount AS value FROM "EmployeeCommissionSource" WHERE "employeeId"='collection-collector' AND "businessDate"='2024-01-10'
    UNION ALL SELECT amount FROM "EmployeeCollectionCommission" WHERE "employeeId"='collection-collector' AND "businessDate"='2024-01-10'
    UNION ALL SELECT amount FROM "EmployeeDriverDay" WHERE "employeeId"='collection-collector' AND day='2024-01-10' AND assigned
    UNION ALL SELECT difference FROM "EmployeeCommissionAdjustment" WHERE "employeeId"='collection-collector' AND "businessDate"='2024-01-10'
  ), paid AS (SELECT a.amount FROM "EmployeeCommissionPaymentAllocation" a JOIN "EmployeeCommissionPayment" p ON p.id=a."paymentId"
    WHERE p."employeeId"='collection-collector' AND a."businessDate"='2024-01-10')
    SELECT ((SELECT sum(value) FROM earned)-(SELECT sum(amount) FROM paid))::numeric(24,2)::text AS outstanding`);
  assert.ok(collectionRow);
  assert.deepEqual(["Original commission (LKR)", "Rate (%)", "Gross collections (LKR)", "Collection expenses (LKR)",
    "Net commission basis (LKR)", "Entry expenses (LKR)", "Shared batch expense (LKR)", "Daily outstanding balance (LKR)"].map(name => cell(collectionRow, name)),
    [collectionSource.amount, "10.00", "25.00", "0.00", "25.00", "0.00", "0.00", ledgerBalance.outstanding]);
  assert.match(String(cell(collectionRow, "Collection entry details (reference; gross; expense; commission)")), /25\.00; 0\.00; 2\.50/);
  assert.ok(correctionRow);
  assert.deepEqual(["Original commission (LKR)", "Correction difference (LKR)", "Corrected commission (LKR)", "Correction reason"].map(name => cell(correctionRow, name)),
    [collectionSource.amount, "0.10", (Number(collectionSource.amount) + 0.1).toFixed(2), "'=SUM(1,2)"]);
  assert.equal(correctionRow?.getCell(headerMap.get("Correction reason")).value, "'=SUM(1,2)");
  assert.equal(correctionRow?.getCell(headerMap.get("Correction reason")).formula, undefined);
  assert.deepEqual(new Set(exportedRows.filter(row => cell(row, "Event type") !== "EARNING" && cell(row, "Event type") !== "CORRECTION")
    .map(row => cell(row, "Event type"))), new Set(["CONFIRMED_PAYMENT", "ASSUMED_SETTLEMENT", "ASSUMPTION_REVERSAL", "CREDIT_TRANSFER"]));
  const summaryResponse = await request(ledgerPath.replace("scope=commission-ledger", "scope=commissions"), {}, admin);
  assert.equal(summaryResponse.status, 200);
  const summaryCsv = await summaryResponse.text();
  for (const value of ["Confirmed payments (LKR)", "Automatic assumptions (LKR)", "Assumption reversals (LKR)", "Credit transfers (signed LKR)"]) {
    assert.ok(summaryCsv.includes(value));
  }
  const paymentExport = await request(ledgerPath.replace("scope=commission-ledger", "scope=commission-payments"), {}, admin);
  assert.equal(paymentExport.status, 200);
  assert.ok((await paymentExport.text()).includes('"Employee","Reference","Kind","Actual payment date"'));
  assert.equal((await request(ledgerPath, {}, staff)).status, 403);
  assert.equal((await request(ledgerPath.replace("format=csv", "format=invalid"), {}, admin)).status, 400);

  const selected = await request("/employees/export", { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ ids: [id], format: "csv" }) }, admin);
  assert.equal(selected.status, 200);
  const csv = await selected.text();
  assert.ok(csv.includes("'=Employee Edited") && !csv.includes("Test Collector"));
  const xlsx = await request("/employees/export?scope=directory&q=Employee%20Edited&format=xlsx", {}, admin);
  assert.equal(xlsx.status, 200);
  assert.equal(Buffer.from(await xlsx.arrayBuffer()).subarray(0, 2).toString(), "PK");
  assert.equal((await request("/employees/export?scope=directory&format=xlsx", {}, staff)).status, 403);
  assert.notEqual((await run("saveEmployeeTask", { name: "Unauthorized task" }, staff))?.ok, true);
  assert.equal((await db.query('SELECT id FROM "EmployeeTaskType" WHERE name=$1', ["Unauthorized task"])).rowCount, 0);
  assert.equal((await run("saveEmployeeAssignment", {
    employeeId: "collection-collector", taskTypeId: "employee-task-collections", day: "2024-01-10", rate: "12.25",
  })).ok, true);

  const financialCounts = async () => (await db.query(`SELECT (SELECT count(*) FROM "Sale") AS sales,
    (SELECT count(*) FROM "Payment") AS payments, (SELECT count(*) FROM "EmployeeAssignment") AS assignments,
    (SELECT count(*) FROM "AuditLog") AS audits`)).rows;
  const before = await financialCounts();
  const commissionView = await request("/employees/" + id + "?tab=commissions&month=2024-02", {}, admin);
  assert.equal(commissionView.status, 200);
  const commissionHtml = await commissionView.text();
  assert.match(commissionHtml, /Recorded commission activity/);
  assert.doesNotMatch(commissionHtml, /Illustrative commission preview|Select illustrative basis|Pending policy/);
  const collectionView = await request("/employees/collection-collector?tab=commissions&month=2024-01", {}, admin);
  assert.equal(collectionView.status, 200);
  assert.match(await collectionView.text(), /Recorded commission activity/);
  assert.deepEqual(await financialCounts(), before);
}

export async function seedEmployeeCollections({ db, invoke, staff }) {
  const rows = [];
  for (const [index, kind] of [[1, "INDIVIDUAL"], [2, "BATCH"]]) {
    const saleId = "collection-sale-" + index;
    const { value: review } = await invoke("reviewCollectionBill", [saleId, "2024-01-10"], staff);
    const { value: saved } = await invoke("saveCollections", [{ kind, requestKey: randomUUID(), employeeId: "collection-collector", day: "2024-01-10",
      entries: [{ saleId, amount: "25.00", notes: "Synthetic employee activity", method: "CASH", revision: review.revision }] }], staff);
    assert.equal(saved.success, true);
    rows.push(saved.id);
  }
  const totals = await db.query(`SELECT count(*)::int AS count,sum(amount)::text AS total FROM "Payment" WHERE "collectionBatchId"=ANY($1::text[])`, [rows]);
  assert.deepEqual(totals.rows, [{ count: 2, total: "50.00" }]);
}
