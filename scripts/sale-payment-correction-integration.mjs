import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { applySalePaymentCorrectionInTransaction } = require("../src/lib/sale-payment-correction.ts");
const { prisma } = require("../src/lib/prisma.ts");

export async function runSalePaymentCorrectionIntegration({ createForm, submit, saleFor, testCase, staffLogin, adminLogin, employeeId, baseDate, dateAdd }) {
  const register = async offset => {
    const fixture = await createForm(staffLogin.jar, { saleDate: dateAdd(baseDate, offset) });
    const result = await submit(staffLogin.jar, fixture);
    assert.ok(result.response.headers.get("x-action-redirect"), JSON.stringify(result.value));
    const sale = await saleFor(fixture.billNumber);
    assert.ok(sale);
    return { ...fixture, saleId: sale.id };
  };
  const getSale = saleId => prisma.sale.findUniqueOrThrow({ where: { id: saleId }, select: { id: true, updatedAt: true, status: true, advancePayment: true, totalAmount: true } });
  const apply = (command, actorId = staffLogin.userId, approvedByUserId = adminLogin.userId) => prisma.$transaction(
    tx => applySalePaymentCorrectionInTransaction(tx, { actorId, approvedByUserId, evidenceVerified: true }, command),
    { isolationLevel: "ReadCommitted", timeout: 45_000 },
  );
  const paymentCommand = (saleId, date, requestKey = randomUUID()) => ({ saleId, requestKey, expectedUpdatedAt: "", reason: "Synthetic payment correction integration test",
    kind: "ADD_PAYMENT", payment: { amount: "100.00", date, collectorEmployeeId: employeeId, method: "CASH", notes: "Synthetic receipt evidence" },
    evidence: { kind: "RECEIPT", reference: `SYN-RECEIPT-${requestKey}` } });
  const snapshot = async saleId => {
    const [sale, payments, installments, corrections, adjustments, batches, commissionRows, audits] = await Promise.all([
      prisma.sale.findUniqueOrThrow({ where: { id: saleId }, select: { status: true, updatedAt: true, advancePayment: true } }),
      prisma.payment.findMany({ where: { saleId }, orderBy: { createdAt: "asc" }, select: { id: true, status: true, amount: true, commissionAmount: true, collectionBatchId: true, allocations: { select: { installmentId: true, amount: true } } } }),
      prisma.installment.findMany({ where: { saleId, scheduleCurrent: true }, orderBy: { installmentNumber: "asc" }, select: { installmentNumber: true, scheduledAmount: true } }),
      prisma.saleCorrection.count({ where: { saleId } }),
      prisma.employeeCommissionAdjustment.count({ where: { correction: { saleId } } }),
      prisma.collectionBatch.count({ where: { payments: { some: { saleId } } } }),
      prisma.employeeCollectionCommission.count({ where: { batch: { payments: { some: { saleId } } } } }),
      prisma.auditLog.count({ where: { entityType: "Payment", entityId: { in: (await prisma.payment.findMany({ where: { saleId }, select: { id: true } })).map(row => row.id) } } }),
    ]);
    return { sale, payments, installments, corrections, adjustments, batches, commissionRows, audits };
  };

  const advanceSale = await register(0);
  await testCase("down-payment correction revises schedule, records evidence and replays without duplicate writes", async () => {
    const current = await getSale(advanceSale.saleId);
    const command = { saleId: current.id, requestKey: randomUUID(), expectedUpdatedAt: current.updatedAt.toISOString(), reason: "Correct recorded advance from verified receipt",
      kind: "ADVANCE", nextAdvance: "100.00", monthlyAmount: "250.00", firstDueDate: dateAdd(advanceSale.saleDate, 30), evidence: { kind: "RECEIPT", reference: "SYN-ADVANCE-RECEIPT" } };
    const first = await apply(command); assert.equal(first.success, true, JSON.stringify(first));
    const after = await snapshot(current.id); assert.equal(after.sale.advancePayment.toFixed(2), "100.00"); assert.equal(after.corrections, 1); assert.equal(after.installments.reduce((sum, row) => sum + Number(row.scheduledAmount), 0), 900);
    const replay = await apply(command); assert.equal(replay.success, true); assert.equal(replay.replayed, true);
    assert.equal((await snapshot(current.id)).corrections, 1);
  });
  await testCase("payment-plan replan reconciles the existing schedule without changing receipts", async () => {
    const current = await getSale(advanceSale.saleId);
    const before = await snapshot(current.id);
    const result = await apply({ saleId: current.id, requestKey: randomUUID(), expectedUpdatedAt: current.updatedAt.toISOString(),
      reason: "Adjust synthetic installment terms", kind: "REPLAN", monthlyAmount: "300.00", firstDueDate: dateAdd(advanceSale.saleDate, 30) });
    assert.equal(result.success, true, JSON.stringify(result));
    const after = await snapshot(current.id);
    assert.equal(after.sale.advancePayment.toFixed(2), before.sale.advancePayment.toFixed(2));
    assert.deepEqual(after.payments, before.payments);
    assert.equal(after.installments.reduce((sum, row) => sum + Number(row.scheduledAmount), 0), 900);
    assert.equal(after.corrections, before.corrections + 1);
  });

  const addSale = await register(1);
  let addedPaymentId;
  await testCase("recorded payment uses production allocation and commission path; exact replay is idempotent", async () => {
    const current = await getSale(addSale.saleId); const command = paymentCommand(current.id, addSale.saleDate); command.expectedUpdatedAt = current.updatedAt.toISOString();
    const result = await apply(command); assert.equal(result.success, true, JSON.stringify(result)); addedPaymentId = result.paymentId;
    const after = await snapshot(current.id); const payment = after.payments.find(row => row.id === addedPaymentId);
    assert.equal(after.sale.status, "ACTIVE"); assert.equal(payment.status, "POSTED"); assert.equal(payment.allocations.reduce((sum, row) => sum + Number(row.amount), 0), 100);
    assert.equal(after.commissionRows, 1); assert.equal(after.batches, 1); assert.equal(after.corrections, 1);
    const replay = await apply(command); assert.equal(replay.success, true); assert.equal(replay.replayed, true);
    const conflict = await apply({ ...command, payment: { ...command.payment, amount: "101.00" } });
    assert.equal(conflict.success, false); assert.equal(conflict.code, "IDEMPOTENCY_CONFLICT");
    assert.equal((await snapshot(current.id)).payments.length, 1);
  });

  const reverseSale = await register(2);
  const settlementEmployee = await prisma.employee.create({ data: { fullName: "Synthetic isolated settlement employee", joiningDate: new Date(`${baseDate}T00:00:00.000Z`) } });
  await testCase("posted payment reversal preserves original payment, adjusts collection commission and schedule", async () => {
    const initial = await getSale(reverseSale.saleId); const add = paymentCommand(initial.id, reverseSale.saleDate); add.expectedUpdatedAt = initial.updatedAt.toISOString();
    add.payment.collectorEmployeeId = settlementEmployee.id;
    const posted = await apply(add); assert.equal(posted.success, true, JSON.stringify(posted));
    const current = await getSale(initial.id); const original = await prisma.payment.findUniqueOrThrow({ where: { id: posted.paymentId }, select: { updatedAt: true } });
    const commission = await prisma.payment.findUniqueOrThrow({ where: { id: posted.paymentId }, select: { commissionAmount: true, collectionBatchId: true } });
    const collectionSource = await prisma.employeeCollectionCommission.findUniqueOrThrow({ where: { batchId: commission.collectionBatchId }, select: { amount: true } });
    const assumedAmount = collectionSource.amount.plus(commission.commissionAmount);
    const commissionDate = new Date(`${reverseSale.saleDate}T00:00:00.000Z`);
    await prisma.employeeCommissionPayment.create({ data: { employeeId: settlementEmployee.id, kind: "AUTOMATIC", requestKey: randomUUID(),
      amount: assumedAmount, allocations: { create: { businessDate: commissionDate, amount: assumedAmount } } } });
    const reverse = { saleId: current.id, requestKey: randomUUID(), expectedUpdatedAt: current.updatedAt.toISOString(), reason: "Reverse synthetic incorrectly recorded payment",
      kind: "REVERSE_PAYMENT", paymentId: posted.paymentId, expectedPaymentUpdatedAt: original.updatedAt.toISOString(), monthlyAmount: "250.00",
      firstDueDate: dateAdd(reverseSale.saleDate, 30), evidence: { kind: "RECORDING_ERROR", reference: "SYN-RECORDING-ERROR-1" } };
    const result = await apply(reverse); assert.equal(result.success, true, JSON.stringify(result));
    const after = await snapshot(current.id); assert.equal(after.payments.length, 1); assert.equal(after.payments[0].status, "VOIDED");
    const collectionAdjustment = await prisma.employeeCommissionAdjustment.findUniqueOrThrow({ where: { requestKey: reverse.requestKey } });
    assert.equal(collectionAdjustment.sourceType, "COLLECTIONS");
    assert.equal(collectionAdjustment.sourceId, after.payments[0].collectionBatchId);
    assert.equal(collectionAdjustment.correctionId, null);
    assert.equal(collectionAdjustment.amount.toFixed(2), collectionSource.amount.minus(commission.commissionAmount).toFixed(2));
    assert.equal(after.sale.status, "ACTIVE"); assert.equal(after.installments.reduce((sum, row) => sum + Number(row.scheduledAmount), 0), 1000);
    assert.equal(after.audits >= 2, true);
    const settlement = await prisma.$queryRaw`SELECT COALESCE(sum(a.amount),0)::text AS amount,
      count(*) FILTER (WHERE p.kind='REVERSE_ASSUMPTION')::int AS reversals
      FROM "EmployeeCommissionPaymentAllocation" a JOIN "EmployeeCommissionPayment" p ON p.id=a."paymentId"
      WHERE p."employeeId"=${settlementEmployee.id} AND a."businessDate"=${commissionDate}::date`;
    assert.equal(Number(settlement[0].amount), Number(collectionAdjustment.amount)); assert.equal(settlement[0].reversals, 1);
  });

  const replaceSale = await register(3);
  await testCase("posted-payment replacement appends a new payment and preserves the voided original", async () => {
    const initial = await getSale(replaceSale.saleId); const add = paymentCommand(initial.id, replaceSale.saleDate); add.expectedUpdatedAt = initial.updatedAt.toISOString();
    const posted = await apply(add); assert.equal(posted.success, true, JSON.stringify(posted));
    const current = await getSale(initial.id); const original = await prisma.payment.findUniqueOrThrow({ where: { id: posted.paymentId }, select: { updatedAt: true } });
    const command = { saleId: current.id, requestKey: randomUUID(), expectedUpdatedAt: current.updatedAt.toISOString(), reason: "Replace synthetic payment with verified receipt amount",
      kind: "REPLACE_PAYMENT", paymentId: posted.paymentId, expectedPaymentUpdatedAt: original.updatedAt.toISOString(), monthlyAmount: "250.00",
      firstDueDate: dateAdd(replaceSale.saleDate, 30), payment: { amount: "120.00", date: replaceSale.saleDate, collectorEmployeeId: employeeId, method: "BANK_TRANSFER", notes: "Synthetic replacement receipt" },
      evidence: { kind: "RECEIPT", reference: "SYN-REPLACEMENT-RECEIPT" } };
    const result = await apply(command); assert.equal(result.success, true, JSON.stringify(result));
    const after = await snapshot(current.id); assert.equal(after.payments.length, 2); assert.equal(after.payments.find(row => row.id === posted.paymentId).status, "VOIDED");
    assert.equal(after.payments.find(row => row.id === result.replacementPaymentId).status, "POSTED");
    const collectionAdjustment = await prisma.employeeCommissionAdjustment.findUniqueOrThrow({ where: { requestKey: command.requestKey } });
    assert.equal(collectionAdjustment.sourceType, "COLLECTIONS"); assert.equal(collectionAdjustment.correctionId, null);
    assert.equal(after.sale.status, "ACTIVE");
  });

  const authSale = await register(4);
  await testCase("unauthorized approver and stale sale/payment versions reject without writes", async () => {
    const current = await getSale(authSale.saleId); const command = paymentCommand(current.id, authSale.saleDate); command.expectedUpdatedAt = current.updatedAt.toISOString();
    const denied = await apply(command, staffLogin.userId, staffLogin.userId); assert.equal(denied.success, false); assert.equal(denied.code, "FORBIDDEN");
    const unverifiedEvidence = await prisma.$transaction(tx => applySalePaymentCorrectionInTransaction(tx,
      { actorId: staffLogin.userId, approvedByUserId: adminLogin.userId, evidenceVerified: false }, command));
    assert.equal(unverifiedEvidence.success, false); assert.equal(unverifiedEvidence.code, "EVIDENCE");
    const stale = await apply({ ...command, requestKey: randomUUID(), expectedUpdatedAt: new Date(0).toISOString() }); assert.equal(stale.success, false); assert.equal(stale.code, "STALE");
    const posted = await apply(command); assert.equal(posted.success, true, JSON.stringify(posted));
    const afterPost = await getSale(current.id); const payment = await prisma.payment.findUniqueOrThrow({ where: { id: posted.paymentId }, select: { updatedAt: true } });
    const stalePayment = await apply({ saleId: current.id, requestKey: randomUUID(), expectedUpdatedAt: afterPost.updatedAt.toISOString(), reason: "Reject stale payment correction", kind: "REVERSE_PAYMENT",
      paymentId: posted.paymentId, expectedPaymentUpdatedAt: new Date(0).toISOString(), monthlyAmount: "250.00", firstDueDate: dateAdd(authSale.saleDate, 30),
      evidence: { kind: "RECORDING_ERROR", reference: "SYN-STALE-PAYMENT" } });
    assert.equal(stalePayment.success, false); assert.equal(stalePayment.code, "STALE"); assert.ok(payment.updatedAt);
    const final = await snapshot(current.id); assert.equal(final.payments.length, 1); assert.equal(final.corrections, 1);
  });

  const rollbackSale = await register(5);
  await testCase("caller-owned transaction rollback removes every payment correction write", async () => {
    const current = await getSale(rollbackSale.saleId); const before = await snapshot(current.id); const command = paymentCommand(current.id, rollbackSale.saleDate); command.expectedUpdatedAt = current.updatedAt.toISOString();
    await assert.rejects(prisma.$transaction(async tx => {
      const result = await applySalePaymentCorrectionInTransaction(tx, { actorId: staffLogin.userId, approvedByUserId: adminLogin.userId, evidenceVerified: true }, command);
      assert.equal(result.success, true, JSON.stringify(result)); throw new Error("injected caller rollback");
    }, { timeout: 45_000 }), /injected caller rollback/);
    const after = await snapshot(current.id); assert.equal(after.payments.length, before.payments.length); assert.equal(after.corrections, before.corrections);
    assert.equal(after.batches, before.batches); assert.equal(after.commissionRows, before.commissionRows); assert.equal(after.sale.updatedAt.toISOString(), before.sale.updatedAt.toISOString());
  });

  const concurrentSale = await register(6);
  await testCase("concurrent identical request keys serialize to one correction and one payment", async () => {
    const current = await getSale(concurrentSale.saleId); const command = paymentCommand(current.id, concurrentSale.saleDate); command.expectedUpdatedAt = current.updatedAt.toISOString();
    const outcomes = await Promise.all([apply(command), apply(command)]);
    assert.equal(outcomes.every(result => result.success), true, JSON.stringify(outcomes));
    assert.equal(outcomes.filter(result => result.replayed).length, 1);
    const after = await snapshot(current.id); assert.equal(after.payments.length, 1); assert.equal(after.corrections, 1);
  });

  const conflictingSale = await register(7);
  await testCase("concurrent conflicting payloads for one request key create only the winning correction", async () => {
    const current = await getSale(conflictingSale.saleId); const command = paymentCommand(current.id, conflictingSale.saleDate); command.expectedUpdatedAt = current.updatedAt.toISOString();
    const conflict = { ...command, payment: { ...command.payment, amount: "101.00" }, evidence: { kind: "RECEIPT", reference: "SYN-CONCURRENT-CONFLICT" } };
    const outcomes = await Promise.all([apply(command), apply(conflict)]);
    assert.equal(outcomes.filter(result => result.success).length, 1); assert.equal(outcomes.filter(result => !result.success && result.code === "IDEMPOTENCY_CONFLICT").length, 1);
    const after = await snapshot(current.id); assert.equal(after.payments.length, 1); assert.equal(after.corrections, 1);
  });

  await prisma.$disconnect();
}
