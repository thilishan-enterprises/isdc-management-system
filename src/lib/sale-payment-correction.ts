import { createHash } from "node:crypto";
import { Prisma } from "@/generated/prisma/client";
import { assertSaleFinancialMutationAllowed } from "@/lib/sale-cancellation";
import { allocateCollection, collectionCents, collectionDate, collectionDay, collectionDecimal } from "@/lib/collection-money";
import { reconcileCollectionExpenses } from "@/lib/collection-expenses";
import { lockCommissionRates } from "@/lib/commission-settings";
import { commissionBalances, monetaryCents, remainingSettlementAssumption, reverseSettlementAssumption } from "@/lib/employee-commission-balances";
import { commissionDifference, lockEmployeeCommission } from "@/lib/employee-commission-adjustment";
import { withinEmployment } from "@/lib/employee-dates";
import { readCollectionSale } from "@/lib/collections";
import { acquireSaleLifecycleLock } from "@/lib/sale-lifecycle-lock";
import { planCorrectedInstallments } from "@/lib/sale-correction-core";
import { salePaymentEvidenceAllows, validateSalePaymentCorrectionCommand, type SalePaymentCorrectionCommand, type SalePaymentEntry } from "@/lib/sale-payment-correction-core";

export type { SalePaymentCorrectionCommand, SalePaymentEvidence, SalePaymentEntry } from "@/lib/sale-payment-correction-core";

export type SalePaymentCorrectionAuthorization = {
  actorId: string;
  /** Must be supplied from the existing authorizeCustomerMutation result for STAFF, or the actor for ADMIN. */
  approvedByUserId: string;
  /** Explicit server-validated attestation that the approver inspected all receipt/refund references in this command. */
  evidenceVerified: boolean;
};

export type SalePaymentCorrectionResult =
  | { success: true; correctionId: string; sequence: number; replayed: boolean; paymentId?: string; replacementPaymentId?: string }
  | { success: false; code: "VALIDATION" | "FORBIDDEN" | "NOT_FOUND" | "STALE" | "INELIGIBLE" | "EVIDENCE" | "IDEMPOTENCY_CONFLICT" | "FINANCIAL"; error: string };

const failure = (code: Extract<SalePaymentCorrectionResult, { success: false }>['code'], error: string): SalePaymentCorrectionResult => ({ success: false, code, error });

function digest(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function signedMoney(cents: number) {
  const sign = cents < 0 ? "-" : "";
  const absolute = Math.abs(cents);
  return `${sign}${Math.trunc(absolute / 100)}.${String(absolute % 100).padStart(2, "0")}`;
}

function statusAfterReceipts(total: number, advance: number, posted: number) {
  return total - advance - posted <= 0 ? "PAID" as const : "ACTIVE" as const;
}

async function verifyActor(tx: Prisma.TransactionClient, authorization: SalePaymentCorrectionAuthorization) {
  const actor = await tx.user.findUnique({ where: { id: authorization.actorId }, select: { id: true, role: true, isActive: true, employee: { select: { isActive: true } } } });
  const approver = await tx.user.findUnique({ where: { id: authorization.approvedByUserId }, select: { id: true, role: true, isActive: true, employee: { select: { isActive: true } } } });
  const active = (user: typeof actor) => Boolean(user?.isActive && (!user.employee || user.employee.isActive));
  if (!actor || !active(actor) || (actor.role !== "ADMIN" && actor.role !== "STAFF") || !approver || !active(approver) || approver.role !== "ADMIN") return false;
  if (actor.role === "ADMIN" && actor.id !== approver.id) return false;
  if (actor.role === "STAFF" && actor.id === approver.id) return false;
  return true;
}

async function validateEmployeeForDate(tx: Prisma.TransactionClient, employeeId: string, date: Date) {
  const employee = await tx.employee.findUnique({ where: { id: employeeId }, select: {
    id: true, isActive: true, joiningDate: true, resignationDate: true,
    employmentPeriods: { select: { startsOn: true, endsOn: true } },
  } });
  return Boolean(employee?.isActive && withinEmployment(collectionDay(date), employee));
}

async function createCorrection(tx: Prisma.TransactionClient, actorId: string, sale: {
  id: string; updatedAt: Date; billNumber: string;
}, command: SalePaymentCorrectionCommand, requestDigest: string, beforeData: Prisma.InputJsonValue,
afterData: Prisma.InputJsonValue, impact: Prisma.InputJsonValue) {
  const sequence = (await tx.saleCorrection.aggregate({ where: { saleId: sale.id }, _max: { sequence: true } }))._max.sequence ?? 0;
  return tx.saleCorrection.create({ data: {
    saleId: sale.id, saleIdentityId: sale.id, actorId, sequence: sequence + 1,
    requestKey: command.requestKey, requestDigest, reason: command.reason.trim(), beforeData, afterData, impact,
  }, select: { id: true, sequence: true } });
}

async function reviseScheduleInTransaction(tx: Prisma.TransactionClient, sale: {
  id: string; installments: Array<{ id: string; installmentNumber: number; dueDate: Date; scheduledAmount: Prisma.Decimal;
    allocations: Array<{ amount: Prisma.Decimal; payment: { status: string } }> }>;
}, correctionId: string, outstandingCents: number, monthlyAmount: string, firstDueDate: string) {
  const maxInstallment = (await tx.installment.aggregate({ where: { saleId: sale.id }, _max: { installmentNumber: true } }))._max.installmentNumber ?? 0;
  const schedule = planCorrectedInstallments({ currentInstallments: maxInstallment ? [{ installmentNumber: maxInstallment }] : [],
    outstanding: collectionDecimal(outstandingCents), monthlyAmount, firstDueDate });
  const before = sale.installments.map(row => ({ id: row.id, installmentNumber: row.installmentNumber,
    dueDate: row.dueDate.toISOString().slice(0, 10), scheduledAmount: row.scheduledAmount.toFixed(2),
    allocations: row.allocations.map(allocation => ({ amount: allocation.amount.toFixed(2), status: allocation.payment.status })) }));
  const revision = (await tx.saleScheduleRevision.aggregate({ where: { saleId: sale.id }, _max: { revision: true } }))._max.revision ?? 0;
  await tx.saleScheduleRevision.create({ data: {
    saleId: sale.id, saleIdentityId: sale.id, correctionId, revision: revision + 1, effectiveAt: new Date(),
    beforeData: { installments: before } as Prisma.InputJsonValue,
    afterData: { monthlyAmount, firstDueDate: schedule[0]?.dueDate ?? null, installments: schedule } as Prisma.InputJsonValue,
  } });
  await tx.installment.updateMany({ where: { saleId: sale.id, scheduleCurrent: true }, data: { scheduleCurrent: false } });
  if (schedule.length) await tx.installment.createMany({ data: schedule.map(row => ({
    saleId: sale.id, saleIdentityId: sale.id, installmentNumber: row.installmentNumber,
    dueDate: new Date(`${row.dueDate}T00:00:00.000Z`), scheduledAmount: row.scheduledAmount, scheduleCurrent: true,
  })) });
  return { schedule, before };
}

async function commissionAdjustmentForReversal(tx: Prisma.TransactionClient, input: {
  actorId: string; requestKey: string; reason: string; batchId: string; employeeId: string;
  businessDate: Date; paymentCommission: Prisma.Decimal;
}) {
  await lockEmployeeCommission(tx, input.employeeId);
  const source = await tx.employeeCollectionCommission.findUnique({ where: { batchId: input.batchId }, select: { amount: true, employeeId: true, businessDate: true } });
  if (!source || source.employeeId !== input.employeeId || +source.businessDate !== +input.businessDate) throw new Error("The original collection commission source is inconsistent.");
  const latest = await tx.employeeCommissionAdjustment.findFirst({ where: { sourceType: "COLLECTIONS", sourceId: input.batchId }, orderBy: { revision: "desc" } });
  const priorAmount = latest?.amount ?? source.amount;
  const nextAmount = priorAmount.minus(input.paymentCommission);
  if (nextAmount.lt(0)) throw new Error("The payment commission exceeds its recorded collection commission source.");
  const adjustment = await tx.employeeCommissionAdjustment.create({ data: {
    employeeId: input.employeeId, businessDate: source.businessDate, sourceType: "COLLECTIONS", sourceId: input.batchId,
    revision: (latest?.revision ?? 0) + 1, priorAmount, amount: nextAmount,
    difference: commissionDifference(nextAmount, priorAmount), actorId: input.actorId,
    requestKey: input.requestKey, reason: input.reason.trim(),
  } });
  if (adjustment.difference.lt(0)) {
    const assumed = await remainingSettlementAssumption(tx, input.employeeId, source.businessDate);
    if (assumed > BigInt(0)) {
      const balance = (await commissionBalances(input.employeeId, tx)).find(row => +row.businessDate === +source.businessDate);
      if (balance?.unpaid.lt(0)) {
        const excess = -monetaryCents(balance.unpaid);
        await reverseSettlementAssumption(tx, input.employeeId, source.businessDate, excess < assumed ? excess : assumed, input.actorId, input.reason.trim());
      }
    }
  }
}

async function postReplacementPayment(tx: Prisma.TransactionClient, actorId: string, saleId: string, payment: SalePaymentEntry,
  requestKey: string, requestDigest: string) {
  const paymentDate = collectionDate(payment.date)!;
  if (payment.date > collectionDay()) throw new Error("The payment date cannot be in the future.");
  const saleView = await readCollectionSale(saleId, payment.date, tx);
  if (!saleView?.eligible) throw new Error("The sale is not eligible for another payment.");
  if (payment.date < saleView.saleDay) throw new Error("The payment date cannot be earlier than the sale date.");
  const amount = collectionCents(payment.amount)!;
  if (amount > saleView.outstanding) throw new Error("The replacement payment exceeds the reconciled outstanding balance.");
  const allocation = allocateCollection(saleView.installments, amount);
  if (allocation.unapplied !== 0) throw new Error("The current installment schedule cannot allocate the full payment.");
  if (!await validateEmployeeForDate(tx, payment.collectorEmployeeId, paymentDate)) throw new Error("Select an active collector employed on the payment date.");
  await lockEmployeeCommission(tx, payment.collectorEmployeeId);
  const rates = await lockCommissionRates(tx);
  const totals = reconcileCollectionExpenses([{ gross: amount, expense: 0 }], 0, rates.collectionRate.toFixed(2));
  if (!totals) throw new Error("The replacement payment commission could not be calculated.");
  const batch = await tx.collectionBatch.create({ data: {
    collectionDate: paymentDate, enteredByUserId: actorId, kind: "INDIVIDUAL", requestKey,
    requestDigest: requestDigest.slice(0, 64), notes: payment.notes?.trim() || null,
  }, select: { id: true } });
  await tx.employeeCollectionCommission.create({ data: {
    batchId: batch.id, employeeId: payment.collectorEmployeeId, businessDate: new Date(payment.date + "T00:00:00Z"), postedAt: new Date(),
    gross: collectionDecimal(totals.gross), entryExpenses: "0.00", sharedExpense: "0.00", sharedDescription: null,
    net: collectionDecimal(totals.net), rate: rates.collectionRate, amount: totals.allocations[0], settingsVersion: rates.version,
  } });
  const row = await tx.payment.create({ data: {
    saleId, collectionBatchId: batch.id, collectedById: payment.collectorEmployeeId, paymentDate,
    amount: new Prisma.Decimal(collectionDecimal(amount)), method: payment.method, notes: payment.notes?.trim() || null,
    commissionRate: rates.collectionRate, commissionAmount: totals.allocations[0], collectionExpense: "0.00",
    allocations: { createMany: { data: allocation.allocations.map(item => ({ installmentId: item.id, amount: collectionDecimal(item.applied) })) } },
  }, select: { id: true } });
  await tx.auditLog.create({ data: { userId: actorId, action: "COLLECTION_POSTED", entityType: "Payment", entityId: row.id,
    afterData: { saleId, batchId: batch.id, collectorId: payment.collectorEmployeeId, day: payment.date, method: payment.method,
      amount: collectionDecimal(amount), source: "SALE_EDIT_PAYMENT_CORRECTION", requestKey } } });
  return { paymentId: row.id, amount: collectionDecimal(amount), batchId: batch.id, commission: totals.allocations[0], allocations: allocation.allocations.map(item => ({ installmentId: item.id, amount: collectionDecimal(item.applied) })) };
}

/**
 * Applies one payment-family correction inside a caller-owned transaction.
 * It deliberately does not open/commit a transaction, so a future unified
 * Sale Edit command can roll back metadata, products, schedule, payment,
 * commission, receipt evidence and audit together.
 * The caller must authenticate the session and obtain staff approval through
 * the existing authorizeCustomerMutation mechanism before passing this value.
 */
export async function applySalePaymentCorrectionInTransaction(
  tx: Prisma.TransactionClient,
  authorization: SalePaymentCorrectionAuthorization,
  command: SalePaymentCorrectionCommand,
): Promise<SalePaymentCorrectionResult> {
  if (!validateSalePaymentCorrectionCommand(command)) return failure("VALIDATION", "Payment correction details are invalid.");
  try {
    await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtext('sale-correction-request'), hashtext(${authorization.actorId + ":" + command.requestKey}))`;
    if (!await verifyActor(tx, authorization)) return failure("FORBIDDEN", "Active administrator authorization is required.");
    const normalized = { ...command, reason: command.reason.trim(), ...("evidence" in command && command.evidence ? { evidence: { ...command.evidence, reference: command.evidence.reference.trim() } } : {}) };
    const requestDigest = digest({ authorization: { actorId: authorization.actorId, approvedByUserId: authorization.approvedByUserId }, command: normalized });
    const replay = await tx.saleCorrection.findUnique({ where: { actorId_requestKey: { actorId: authorization.actorId, requestKey: command.requestKey } }, select: { id: true, saleId: true, requestDigest: true, sequence: true } });
    if (replay) return replay.saleId === command.saleId && replay.requestDigest === requestDigest
      ? { success: true, correctionId: replay.id, sequence: replay.sequence, replayed: true }
      : failure("IDEMPOTENCY_CONFLICT", "This correction identity was already used for another request.");
    await acquireSaleLifecycleLock(tx, command.saleId);
    await tx.$queryRaw`SELECT id FROM "Sale" WHERE id=${command.saleId} FOR UPDATE`;
    const sale = await tx.sale.findUnique({ where: { id: command.saleId }, select: {
      id: true, billNumber: true, status: true, saleDate: true, updatedAt: true, totalAmount: true, advancePayment: true,
      payments: { where: { status: "POSTED" }, orderBy: { id: "asc" }, select: { id: true, amount: true, updatedAt: true, paymentDate: true, method: true, notes: true, collectedById: true, collectionBatchId: true, commissionAmount: true, commissionRate: true, allocations: { select: { installmentId: true, amount: true } } } },
      installments: { where: { scheduleCurrent: true }, orderBy: [{ installmentNumber: "asc" }, { id: "asc" }], select: { id: true, installmentNumber: true, dueDate: true, scheduledAmount: true, allocations: { select: { amount: true, payment: { select: { status: true } } } } } },
    } });
    if (!sale) return failure("NOT_FOUND", "Sale not found.");
    if (sale.updatedAt.toISOString() !== command.expectedUpdatedAt) return failure("STALE", "Sale changed after review. Reload and try again.");
    if (sale.status !== "ACTIVE" && sale.status !== "PAID") return failure("INELIGIBLE", "Only active or paid sales can receive a payment correction.");
    try { await assertSaleFinancialMutationAllowed(tx, sale.id); } catch { return failure("INELIGIBLE", "Sale cancellation or financial restrictions block this correction."); }
    const postedTotal = sale.payments.reduce((sum, row) => sum + (collectionCents(row.amount.toFixed(2)) ?? 0), 0);
    let before: Record<string, unknown> = { saleId: sale.id, billNumber: sale.billNumber, advancePayment: sale.advancePayment.toFixed(2), postedTotal: collectionDecimal(postedTotal) };
    let after: Record<string, unknown> = {};
    let impact: Record<string, unknown> = {};
    let newPaymentId: string | undefined;
    let replacementPaymentId: string | undefined;
    if (command.kind === "REPLAN") {
      const scheduleRemaining = sale.installments.reduce((sum, installment) => {
        const applied = installment.allocations.reduce((allocationSum, allocation) => allocation.payment.status === "POSTED"
          ? allocationSum + (collectionCents(allocation.amount.toFixed(2)) ?? 0) : allocationSum, 0);
        const scheduled = collectionCents(installment.scheduledAmount.toFixed(2)) ?? 0;
        if (applied > scheduled) throw new Error("Current installment allocations exceed the scheduled amount.");
        return sum + scheduled - applied;
      }, 0);
      const outstanding = collectionCents(sale.totalAmount.toFixed(2))! - collectionCents(sale.advancePayment.toFixed(2))! - postedTotal;
      if (scheduleRemaining !== outstanding) return failure("FINANCIAL", "The current installment schedule does not reconcile. Resolve the schedule before changing payment terms.");
      const schedule = planCorrectedInstallments({ currentInstallments: sale.installments.map(row => ({ installmentNumber: row.installmentNumber })),
        outstanding: collectionDecimal(outstanding), monthlyAmount: command.monthlyAmount, firstDueDate: command.firstDueDate });
      const correction = await createCorrection(tx, authorization.actorId, sale, command, requestDigest,
        { installments: sale.installments.map(row => ({ installmentNumber: row.installmentNumber, dueDate: row.dueDate.toISOString().slice(0, 10), scheduledAmount: row.scheduledAmount.toFixed(2) })) } as Prisma.InputJsonValue,
        { monthlyAmount: command.monthlyAmount, firstDueDate: schedule[0]?.dueDate ?? null, installments: schedule } as Prisma.InputJsonValue,
        { outstanding: collectionDecimal(outstanding) } as Prisma.InputJsonValue);
      await reviseScheduleInTransaction(tx, sale, correction.id, outstanding, command.monthlyAmount, command.firstDueDate);
      await tx.auditLog.create({ data: { userId: authorization.actorId, action: "SALE_PAYMENT_PLAN_CORRECTED", entityType: "SaleCorrection", entityId: correction.id,
        reason: command.reason.trim(), afterData: { monthlyAmount: command.monthlyAmount, firstDueDate: schedule[0]?.dueDate ?? null, verifiedByUserId: authorization.approvedByUserId } } });
      return { success: true, correctionId: correction.id, sequence: correction.sequence, replayed: false };
    }
    if (command.kind === "ADVANCE") {
      const current = collectionCents(sale.advancePayment.toFixed(2))!;
      const next = collectionCents(command.nextAdvance)!;
      const delta = next - current;
      if (delta === 0) return failure("VALIDATION", "Enter a different down-payment amount.");
      if (!salePaymentEvidenceAllows(command.evidence.kind, delta > 0 ? "INCREASE" : "DECREASE")) return failure("EVIDENCE", "Advance changes require a matching verified receipt, refund, or recording-error reference.");
      if (command.evidence.kind !== "RECORDING_ERROR" && !authorization.evidenceVerified) return failure("EVIDENCE", "An authorized administrator must verify the receipt or refund evidence.");
      if (next + postedTotal > collectionCents(sale.totalAmount.toFixed(2))!) return failure("FINANCIAL", "Advance and posted receipts exceed the sale total. Reconcile the excess first.");
      const scheduleRemaining = sale.installments.reduce((sum, installment) => {
        const applied = installment.allocations.reduce((allocationSum, allocation) => allocation.payment.status === "POSTED"
          ? allocationSum + (collectionCents(allocation.amount.toFixed(2)) ?? 0) : allocationSum, 0);
        const scheduled = collectionCents(installment.scheduledAmount.toFixed(2)) ?? 0;
        if (applied > scheduled) throw new Error("Current installment allocations exceed the scheduled amount.");
        return sum + scheduled - applied;
      }, 0);
      const currentOutstanding = collectionCents(sale.totalAmount.toFixed(2))! - current - postedTotal;
      if (scheduleRemaining !== currentOutstanding) return failure("FINANCIAL", "The current installment schedule does not reconcile. Resolve the schedule before correcting the down payment.");
      const proposedOutstanding = collectionCents(sale.totalAmount.toFixed(2))! - next - postedTotal;
      const schedule = planCorrectedInstallments({ currentInstallments: sale.installments.map(row => ({ installmentNumber: row.installmentNumber })),
        outstanding: collectionDecimal(proposedOutstanding), monthlyAmount: command.monthlyAmount, firstDueDate: command.firstDueDate });
      const currentSchedule = sale.installments.map(row => ({ id: row.id, installmentNumber: row.installmentNumber,
        dueDate: row.dueDate.toISOString().slice(0, 10), scheduledAmount: row.scheduledAmount.toFixed(2),
        allocations: row.allocations.map(allocation => ({ amount: allocation.amount.toFixed(2), status: allocation.payment.status })) }));
      before = { ...before, installments: currentSchedule, evidence: command.evidence };
      after = { advancePayment: collectionDecimal(next), installments: schedule, evidence: command.evidence };
      impact = { advanceDelta: signedMoney(delta), receivedBefore: collectionDecimal(current + postedTotal), receivedAfter: collectionDecimal(next + postedTotal), outstandingBefore: collectionDecimal(currentOutstanding), outstandingAfter: collectionDecimal(proposedOutstanding) };
      const correction = await createCorrection(tx, authorization.actorId, sale, command, requestDigest, before as Prisma.InputJsonValue, after as Prisma.InputJsonValue, impact as Prisma.InputJsonValue);
      const revision = (await tx.saleScheduleRevision.aggregate({ where: { saleId: sale.id }, _max: { revision: true } }))._max.revision ?? 0;
      await tx.saleScheduleRevision.create({ data: {
        saleId: sale.id, saleIdentityId: sale.id, correctionId: correction.id, revision: revision + 1, effectiveAt: new Date(),
        beforeData: { installments: currentSchedule } as Prisma.InputJsonValue,
        afterData: { monthlyAmount: command.monthlyAmount, firstDueDate: schedule[0]?.dueDate ?? null, installments: schedule } as Prisma.InputJsonValue,
      } });
      await tx.installment.updateMany({ where: { saleId: sale.id, scheduleCurrent: true }, data: { scheduleCurrent: false } });
      if (schedule.length) await tx.installment.createMany({ data: schedule.map(row => ({
        saleId: sale.id, saleIdentityId: sale.id, installmentNumber: row.installmentNumber,
        dueDate: new Date(`${row.dueDate}T00:00:00.000Z`), scheduledAmount: row.scheduledAmount, scheduleCurrent: true,
      })) });
      await tx.sale.update({ where: { id: sale.id }, data: { advancePayment: collectionDecimal(next), status: statusAfterReceipts(collectionCents(sale.totalAmount.toFixed(2))!, next, postedTotal) } });
      await tx.auditLog.create({ data: { userId: authorization.actorId, action: "SALE_ADVANCE_CORRECTED", entityType: "SaleCorrection", entityId: correction.id,
        reason: command.reason.trim(), beforeData: before as Prisma.InputJsonValue, afterData: { ...after, verifiedByUserId: authorization.approvedByUserId } as Prisma.InputJsonValue } });
      return { success: true, correctionId: correction.id, sequence: correction.sequence, replayed: false };
    }
    let originalPayment: (typeof sale.payments)[number] | null = null;
    if (command.kind === "REVERSE_PAYMENT" || command.kind === "REPLACE_PAYMENT") {
      originalPayment = sale.payments.find(row => row.id === command.paymentId) ?? null;
      if (!originalPayment) return failure("NOT_FOUND", "Posted payment not found for this sale.");
      if (originalPayment.updatedAt.toISOString() !== command.expectedPaymentUpdatedAt) return failure("STALE", "Payment changed after review. Reload and try again.");
    }
    const paymentToCorrect = originalPayment;
    if (command.kind === "ADD_PAYMENT" && (command.evidence.kind !== "RECEIPT" || !authorization.evidenceVerified)) return failure("EVIDENCE", "A new recorded payment requires an administrator-verified receipt reference.");
    if (command.kind === "REVERSE_PAYMENT") {
      const expectedEvidence = command.evidence.kind === "REFUND" ? "DECREASE" : command.evidence.kind === "RECORDING_ERROR" ? "NONE" : "INCREASE";
      if (expectedEvidence === "INCREASE") return failure("EVIDENCE", "Payment reversal cannot use receipt evidence.");
      if (command.evidence.kind === "REFUND" && !authorization.evidenceVerified) return failure("EVIDENCE", "An authorized administrator must verify the refund evidence.");
      if (!paymentToCorrect) return failure("NOT_FOUND", "Posted payment not found for this sale.");
      const correction = await createCorrection(tx, authorization.actorId, sale, command, requestDigest,
        { paymentId: paymentToCorrect.id, status: "POSTED", amount: paymentToCorrect.amount.toFixed(2), allocations: paymentToCorrect.allocations.map(row => ({ installmentId: row.installmentId, amount: row.amount.toFixed(2) })), evidence: command.evidence } as Prisma.InputJsonValue,
        { paymentId: paymentToCorrect.id, status: "VOIDED", amount: paymentToCorrect.amount.toFixed(2), evidence: command.evidence, verifiedByUserId: authorization.approvedByUserId } as Prisma.InputJsonValue,
        { reversedAmount: paymentToCorrect.amount.toFixed(2), evidenceKind: command.evidence.kind } as Prisma.InputJsonValue);
      const collectorIds = [paymentToCorrect.collectedById].sort();
      for (const employeeId of collectorIds) await lockEmployeeCommission(tx, employeeId);
      await commissionAdjustmentForReversal(tx, { actorId: authorization.actorId, requestKey: command.requestKey,
        reason: command.reason, batchId: paymentToCorrect.collectionBatchId, employeeId: paymentToCorrect.collectedById,
        businessDate: new Date(collectionDay(paymentToCorrect.paymentDate) + "T00:00:00Z"), paymentCommission: paymentToCorrect.commissionAmount });
      const changed = await tx.payment.updateMany({ where: { id: paymentToCorrect.id, saleId: sale.id, status: "POSTED", updatedAt: paymentToCorrect.updatedAt }, data: { status: "VOIDED" } });
      if (changed.count !== 1) throw new Error("Payment changed during correction; transaction must roll back.");
      const nextPosted = postedTotal - (collectionCents(paymentToCorrect.amount.toFixed(2)) ?? 0);
      await reviseScheduleInTransaction(tx, sale, correction.id,
        collectionCents(sale.totalAmount.toFixed(2))! - collectionCents(sale.advancePayment.toFixed(2))! - nextPosted,
        command.monthlyAmount, command.firstDueDate);
      await tx.sale.update({ where: { id: sale.id }, data: { status: statusAfterReceipts(collectionCents(sale.totalAmount.toFixed(2))!, collectionCents(sale.advancePayment.toFixed(2))!, nextPosted) } });
      await tx.auditLog.create({ data: { userId: authorization.actorId, action: "SALE_PAYMENT_REVERSED", entityType: "SaleCorrection", entityId: correction.id, reason: command.reason.trim(),
        afterData: { paymentId: paymentToCorrect.id, amount: paymentToCorrect.amount.toFixed(2), evidence: command.evidence, verifiedByUserId: authorization.approvedByUserId } } });
      await tx.auditLog.create({ data: { userId: authorization.actorId, action: "COLLECTION_PAYMENT_VOIDED", entityType: "Payment", entityId: paymentToCorrect.id,
        reason: command.reason.trim(), beforeData: { status: "POSTED", amount: paymentToCorrect.amount.toFixed(2) },
        afterData: { status: "VOIDED", correctionId: correction.id, evidence: command.evidence } } });
      return { success: true, correctionId: correction.id, sequence: correction.sequence, replayed: false, paymentId: paymentToCorrect.id };
    }
    if (command.kind === "REPLACE_PAYMENT") {
      if (!paymentToCorrect) return failure("NOT_FOUND", "Posted payment not found for this sale.");
      const oldAmount = collectionCents(paymentToCorrect.amount.toFixed(2))!;
      const nextAmount = collectionCents(command.payment.amount)!;
      const direction = nextAmount > oldAmount ? "INCREASE" : nextAmount < oldAmount ? "DECREASE" : "NONE";
      if (direction === "NONE" && command.evidence?.kind !== "RECORDING_ERROR") return failure("EVIDENCE", "A non-cash payment correction requires verified recording-error evidence.");
      if (direction !== "NONE" && (!command.evidence || !salePaymentEvidenceAllows(command.evidence.kind, direction))) return failure("EVIDENCE", "The amount change requires matching verified receipt, refund, or recording-error evidence.");
      if (direction !== "NONE" && command.evidence?.kind !== "RECORDING_ERROR" && !authorization.evidenceVerified) return failure("EVIDENCE", "An authorized administrator must verify the receipt or refund evidence.");
      const correction = await createCorrection(tx, authorization.actorId, sale, command, requestDigest,
        { paymentId: paymentToCorrect.id, status: "POSTED", amount: paymentToCorrect.amount.toFixed(2), date: collectionDay(paymentToCorrect.paymentDate), method: paymentToCorrect.method, collectorEmployeeId: paymentToCorrect.collectedById, allocations: paymentToCorrect.allocations.map(row => ({ installmentId: row.installmentId, amount: row.amount.toFixed(2) })) } as Prisma.InputJsonValue,
        { paymentId: paymentToCorrect.id, status: "VOIDED", replacement: command.payment, evidence: command.evidence ?? null, verifiedByUserId: authorization.approvedByUserId } as Prisma.InputJsonValue,
        { oldAmount: paymentToCorrect.amount.toFixed(2), newAmount: command.payment.amount, cashDelta: signedMoney(nextAmount - oldAmount) } as Prisma.InputJsonValue);
      for (const employeeId of [...new Set([paymentToCorrect.collectedById, command.payment.collectorEmployeeId])].sort()) await lockEmployeeCommission(tx, employeeId);
      await commissionAdjustmentForReversal(tx, { actorId: authorization.actorId, requestKey: command.requestKey,
        reason: command.reason, batchId: paymentToCorrect.collectionBatchId, employeeId: paymentToCorrect.collectedById,
        businessDate: new Date(collectionDay(paymentToCorrect.paymentDate) + "T00:00:00Z"), paymentCommission: paymentToCorrect.commissionAmount });
      const changed = await tx.payment.updateMany({ where: { id: paymentToCorrect.id, saleId: sale.id, status: "POSTED", updatedAt: paymentToCorrect.updatedAt }, data: { status: "VOIDED" } });
      if (changed.count !== 1) throw new Error("Payment changed during correction; transaction must roll back.");
      await reviseScheduleInTransaction(tx, sale, correction.id,
        collectionCents(sale.totalAmount.toFixed(2))! - collectionCents(sale.advancePayment.toFixed(2))! - (postedTotal - oldAmount),
        command.monthlyAmount, command.firstDueDate);
      await tx.sale.update({ where: { id: sale.id }, data: { status: "ACTIVE" } });
      const posted = await postReplacementPayment(tx, authorization.actorId, sale.id, command.payment, command.requestKey, requestDigest);
      replacementPaymentId = posted.paymentId;
      const replacementCents = collectionCents(command.payment.amount)!;
      const nextPosted = postedTotal - oldAmount + replacementCents;
      await tx.sale.update({ where: { id: sale.id }, data: { status: statusAfterReceipts(collectionCents(sale.totalAmount.toFixed(2))!, collectionCents(sale.advancePayment.toFixed(2))!, nextPosted) } });
      await tx.auditLog.create({ data: { userId: authorization.actorId, action: "SALE_PAYMENT_REPLACED", entityType: "SaleCorrection", entityId: correction.id,
        reason: command.reason.trim(), afterData: { originalPaymentId: paymentToCorrect.id, replacementPaymentId, evidence: command.evidence ?? null, verifiedByUserId: authorization.approvedByUserId } } });
      await tx.auditLog.create({ data: { userId: authorization.actorId, action: "COLLECTION_PAYMENT_VOIDED", entityType: "Payment", entityId: paymentToCorrect.id,
        reason: command.reason.trim(), beforeData: { status: "POSTED", amount: paymentToCorrect.amount.toFixed(2) },
        afterData: { status: "VOIDED", correctionId: correction.id, replacementPaymentId, evidence: command.evidence ?? null } } });
      return { success: true, correctionId: correction.id, sequence: correction.sequence, replayed: false, paymentId: paymentToCorrect.id, replacementPaymentId };
    }
    if (command.kind === "ADD_PAYMENT") {
      const payment = await postReplacementPayment(tx, authorization.actorId, sale.id, command.payment, command.requestKey, requestDigest);
      newPaymentId = payment.paymentId;
      after = payment;
      impact = { addedPaymentAmount: payment.amount, receiptReference: command.evidence.reference };
    }
    const correction = await createCorrection(tx, authorization.actorId, sale, command, requestDigest,
      { ...before, operation: command.kind } as Prisma.InputJsonValue,
      { ...after, verifiedByUserId: authorization.approvedByUserId, evidence: command.evidence } as Prisma.InputJsonValue,
      impact as Prisma.InputJsonValue);
    const addedCents = collectionCents(command.payment.amount)!;
    await tx.sale.update({ where: { id: sale.id }, data: { status: statusAfterReceipts(collectionCents(sale.totalAmount.toFixed(2))!, collectionCents(sale.advancePayment.toFixed(2))!, postedTotal + addedCents) } });
    await tx.auditLog.create({ data: { userId: authorization.actorId, action: "SALE_PAYMENT_ADDED", entityType: "SaleCorrection", entityId: correction.id,
      reason: command.reason.trim(), afterData: { paymentId: newPaymentId, amount: command.payment.amount, evidence: command.evidence, verifiedByUserId: authorization.approvedByUserId } } });
    return { success: true, correctionId: correction.id, sequence: correction.sequence, replayed: false, paymentId: newPaymentId };
  } catch (error) {
    // The caller owns the transaction. Never swallow an error after writes;
    // doing so could let a composite edit commit a partial correction.
    throw error;
  }
}
