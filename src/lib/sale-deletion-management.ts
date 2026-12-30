import { createHash } from "node:crypto";
import type { Prisma } from "@/generated/prisma/client";
import { acquireSaleLifecycleLock } from "@/lib/sale-lifecycle-lock";

export type SaleDeletionPaymentEvidence = {
  paymentId: string;
  kind: "RECONCILED" | "VERIFIED_REFUND";
  reference?: string;
};

export type SaleDeletionInput = {
  saleId: string;
  requestKey: string;
  expectedUpdatedAt: string;
  reviewDigest: string;
  reason?: string;
  paymentEvidence: SaleDeletionPaymentEvidence[];
  advanceEvidence?: { kind: "RECONCILED" | "VERIFIED_REFUND"; reference?: string };
  inventoryCorrectionReference?: string;
};

const saleDeletionInclude = {
  identity: { select: { id: true } },
  customer: { select: { id: true, fullName: true, nic: true, mobile: true, additionalMobile: true, address: true, area: true } },
  customerSnapshot: { select: { fullName: true, nic: true, mobile: true, additionalMobile: true, address: true, area: true, guarantorDetails: true } },
  items: { orderBy: [{ createdAt: "asc" }, { id: "asc" }], include: {
    commissionSources: { select: { id: true, employeeId: true, quantity: true, amount: true, postedAt: true } },
    inventoryMovements: { orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: { id: true, type: true, direction: true, quantity: true, originatingEventKey: true } },
    returnDispositions: { select: { id: true, type: true, quantity: true, createdAt: true } },
  } },
  inventoryMovements: { orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: {
    id: true, saleItemId: true, type: true, direction: true, quantity: true, originatingEventKey: true,
  } },
  payments: { orderBy: [{ paymentDate: "asc" }, { id: "asc" }], select: {
    id: true, collectionBatchId: true, amount: true, status: true, paymentDate: true, method: true, collectedById: true,
    allocations: { select: { id: true, installmentId: true, amount: true } },
  } },
  cancellations: { orderBy: [{ createdAt: "asc" }, { id: "asc" }], include: {
    settlement: { include: { refunds: { select: {
      id: true, status: true, amount: true, reference: true, paidAt: true, confirmedByUserId: true,
      reversals: { select: { id: true } },
    } } } },
    productReturn: { include: { receipts: { include: { items: { select: { id: true, saleItemId: true, quantity: true } } } },
      inspections: { select: { id: true, finalizedAt: true, items: { select: { id: true, receiptItemId: true, quantity: true, outcome: true } } } },
      dispositions: { select: { id: true, type: true, quantity: true, inspectionItemId: true } },
      planItems: { select: { id: true, type: true, status: true, quantity: true } } } },
  } },
  vehicleAssociation: { include: { events: { orderBy: [{ sequence: "asc" }, { id: "asc" }] } } },
} satisfies Prisma.SaleInclude;

export type SaleDeletionPlan = {
  saleId: string;
  billNumber: string;
  expectedUpdatedAt: string;
  reviewDigest: string;
  status: string;
  totalAmount: string;
  advancePayment: string;
  paymentCount: number;
  postedPaymentTotal: string;
  postedPayments: Array<{ id: string; amount: string; date: string; method: string | null }>;
  advanceNeedsEvidence: boolean;
  returnCount: number;
  settlementCount: number;
  commissionSourceCount: number;
  inventoryMovementCount: number;
  vehicleEventCount: number;
  unallocatedVerifiedRefundCount: number;
  verifiedRefundEvidence: Array<{ reference: string; amount: string; refundId: string }>;
  blockers: string[];
};

const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const money = (value: Prisma.Decimal) => value.toFixed(2);

type SaleDeletionRecord = Prisma.SaleGetPayload<{ include: typeof saleDeletionInclude }>;

function buildSaleDeletionPlan(sale: SaleDeletionRecord): SaleDeletionPlan {
  const postedPayments = sale.payments.filter(payment => payment.status === "POSTED").map(payment => ({
    id: payment.id, amount: money(payment.amount), date: payment.paymentDate.toISOString().slice(0, 10), method: payment.method,
  }));
  const returns = sale.cancellations.flatMap(cancellation => cancellation.productReturn ? [cancellation.productReturn] : []);
  const settlements = sale.cancellations.flatMap(cancellation => cancellation.settlement ? [cancellation.settlement] : []);
  const returnReceiptItems = returns.flatMap(returnRecord => returnRecord.receipts.flatMap(receipt => receipt.items.map(item => ({
    receiptId: receipt.id, id: item.id, saleItemId: item.saleItemId, quantity: item.quantity,
  }))));
  const canonicalState = {
    id: sale.id, billNumber: sale.billNumber, status: sale.status, updatedAt: sale.updatedAt.toISOString(),
    totalAmount: money(sale.totalAmount), advancePayment: money(sale.advancePayment), saleDate: sale.saleDate.toISOString(),
    customer: sale.customerSnapshot ?? sale.customer,
    items: sale.items.map(item => ({ id: item.id, productId: item.productId, productBrandId: item.productBrandId,
      productName: item.productName, quantity: item.quantity, unitPrice: money(item.unitPrice), lineTotal: money(item.lineTotal),
      effective: item.effective, commissionSources: item.commissionSources.map(source => ({ id: source.id, employeeId: source.employeeId,
        quantity: source.quantity, amount: source.amount?.toFixed(2) ?? null, postedAt: source.postedAt.toISOString() })),
      movements: item.inventoryMovements.map(movement => ({ id: movement.id, type: movement.type, direction: movement.direction,
        quantity: movement.quantity, key: movement.originatingEventKey })),
      returnDispositions: item.returnDispositions.map(row => ({ id: row.id, type: row.type, quantity: row.quantity })) })),
    inventoryMovements: sale.inventoryMovements.map(movement => ({ id: movement.id, saleItemId: movement.saleItemId,
      type: movement.type, direction: movement.direction, quantity: movement.quantity, eventKey: movement.originatingEventKey })),
    payments: sale.payments.map(payment => ({ id: payment.id, amount: money(payment.amount), status: payment.status,
      paymentDate: payment.paymentDate.toISOString(), method: payment.method, collectorId: payment.collectedById,
      allocations: payment.allocations.map(row => ({ id: row.id, installmentId: row.installmentId, amount: money(row.amount) })) })),
    cancellations: sale.cancellations.map(cancellation => ({ id: cancellation.id, status: cancellation.status,
      updatedAt: cancellation.updatedAt.toISOString(), settlement: cancellation.settlement ? {
        id: cancellation.settlement.id, status: cancellation.settlement.status, updatedAt: cancellation.settlement.updatedAt.toISOString(),
        reservationEpoch: cancellation.settlement.reservationEpoch.toString(), currentApprovedRevisionId: cancellation.settlement.currentApprovedRevisionId,
        refunds: cancellation.settlement.refunds.map(refund => ({ id: refund.id, status: refund.status, amount: money(refund.amount),
          reference: refund.reference, paidAt: refund.paidAt?.toISOString() ?? null, confirmedByUserId: refund.confirmedByUserId,
          reversalIds: refund.reversals.map(reversal => reversal.id) })) } : null,
      return: cancellation.productReturn ? { id: cancellation.productReturn.id, status: cancellation.productReturn.status,
        updatedAt: cancellation.productReturn.updatedAt.toISOString(), receiptIds: cancellation.productReturn.receipts.map(receipt => receipt.id),
        dispositionIds: cancellation.productReturn.dispositions.map(row => row.id),
        planItems: cancellation.productReturn.planItems.map(item => ({ id: item.id, type: item.type, status: item.status, quantity: item.quantity })),
        inspectionEvidence: cancellation.productReturn.inspections.map(inspection => ({ id: inspection.id,
          items: inspection.items.map(item => ({ id: item.id, receiptItemId: item.receiptItemId, quantity: item.quantity, outcome: item.outcome })) })) } : null })),
    vehicle: sale.vehicleAssociation ? { id: sale.vehicleAssociation.id, version: sale.vehicleAssociation.version,
      events: sale.vehicleAssociation.events.map(event => ({ id: event.id, sequence: event.sequence, eventType: event.eventType,
        sourceType: event.driverSourceType, sourceId: event.driverSourceId, sourceDayId: event.vehicleDriverDayId })) } : null,
  };
  const blockers: string[] = [];
  if (sale.cancellations.some(row => !["COMPLETED", "REJECTED", "ABANDONED"].includes(row.status))) blockers.push("Resolve the active cancellation workflow before deletion.");
  if (settlements.some(row => row.status !== "COMPLETED")) blockers.push("Complete every cancellation settlement before deletion.");
  if (returns.some(row => row.status !== "COMPLETED")) blockers.push("Complete the existing physical-return workflow before deletion.");
  if (returns.some(row => row.dispositions.some(disposition => disposition.type === "MISSING_UNRESOLVED") ||
      row.planItems.some(item => item.type === "MISSING_UNRESOLVED" && item.status !== "VOIDED"))) {
    blockers.push("Resolve every missing or unaccounted returned item before deletion.");
  }
  const hasUnreconciledReceipt = returns.some(returnRecord => {
    const finalInspectionItems = returnRecord.inspections.filter(row => row.finalizedAt).flatMap(row => row.items);
    return returnRecord.receipts.some(receipt => receipt.items.some(receiptItem => {
      const inspections = finalInspectionItems.filter(item => item.receiptItemId === receiptItem.id);
      const inspectedQuantity = inspections.reduce((sum, item) => sum + item.quantity, 0);
      return inspectedQuantity !== receiptItem.quantity || inspections.some(item => {
        const disposition = returnRecord.dispositions.find(row => row.inspectionItemId === item.id);
        return !disposition || disposition.quantity !== item.quantity || disposition.type === "MISSING_UNRESOLVED" ||
          (item.outcome === "RESTOCKABLE" && disposition.type !== "RETURNED_RESTOCKABLE") ||
          (item.outcome === "NOT_RESTOCKABLE" && disposition.type !== "RETURNED_NOT_RESTOCKABLE");
      });
    }));
  });
  if (hasUnreconciledReceipt) blockers.push("Every received return item needs a finalized inspection and matching inventory disposition.");
  const postedPaymentTotalCents = sale.payments.filter(row => row.status === "POSTED")
    .reduce((sum, row) => sum + BigInt(row.amount.toFixed(2).replace(".", "")), BigInt(0));
  const postedPaymentTotal = `${postedPaymentTotalCents / BigInt(100)}.${String(postedPaymentTotalCents % BigInt(100)).padStart(2, "0")}`;
  // The current schema records receipts and allocations, but has no authoritative
  // persisted reconciliation record tying a payment or advance to a verified
  // refund/settlement. A UI-selected RECONCILED value is only an assertion and
  // must not authorize physical deletion on its own.
  if (postedPayments.length > 0) {
    blockers.push("Posted payments cannot be deleted until persisted reconciliation evidence is available for each payment.");
  }
  if (sale.advancePayment.greaterThan(0)) {
    blockers.push("The down payment cannot be deleted until persisted reconciliation evidence is available for the advance.");
  }
  const verifiedRefundEvidence = settlements.flatMap(settlement => settlement.status === "COMPLETED"
    ? settlement.refunds.filter(refund => refund.status === "PAID" && refund.paidAt && refund.confirmedByUserId &&
      refund.reference?.trim() && refund.reversals.length === 0)
      .map(refund => ({ refundId: refund.id, reference: refund.reference!.trim(), amount: money(refund.amount) }))
    : []);
  const reconciliationState = { sale: canonicalState, returnReceiptItems };
  return {
    saleId: sale.id,
    billNumber: sale.billNumber,
    expectedUpdatedAt: sale.updatedAt.toISOString(),
    reviewDigest: digest(reconciliationState),
    status: sale.status,
    totalAmount: money(sale.totalAmount),
    advancePayment: money(sale.advancePayment),
    paymentCount: sale.payments.length,
    postedPaymentTotal,
    postedPayments,
    advanceNeedsEvidence: sale.advancePayment.greaterThan(0),
    returnCount: returnReceiptItems.length,
    settlementCount: settlements.length,
    commissionSourceCount: sale.items.reduce((sum, item) => sum + item.commissionSources.length, 0),
    inventoryMovementCount: sale.inventoryMovements.length,
    vehicleEventCount: sale.vehicleAssociation?.events.length ?? 0,
    // SaleRefund currently links to a cancellation settlement, not to a particular
    // Payment or the advance. Do not expose settlement-wide evidence as if it were
    // allocated to each individual obligation.
    unallocatedVerifiedRefundCount: verifiedRefundEvidence.length,
    verifiedRefundEvidence,
    blockers,
  };
}

async function loadSaleDeletionState(tx: Prisma.TransactionClient, saleId: string) {
  const sale = await tx.sale.findUnique({ where: { id: saleId }, include: saleDeletionInclude });
  if (!sale || sale.identity?.id !== sale.id) return null;
  return { sale, plan: buildSaleDeletionPlan(sale) };
}

export async function readSaleDeletionPlan(tx: Prisma.TransactionClient, saleId: string): Promise<SaleDeletionPlan | null> {
  return (await loadSaleDeletionState(tx, saleId))?.plan ?? null;
}

export function validateSaleDeletionEvidence(plan: SaleDeletionPlan, input: SaleDeletionInput) {
  const required = new Set(plan.postedPayments.map(payment => payment.id));
  const submitted = new Set<string>();
  for (const evidence of input.paymentEvidence) {
    if (!required.has(evidence.paymentId) || submitted.has(evidence.paymentId) ||
        !["RECONCILED", "VERIFIED_REFUND"].includes(evidence.kind)) {
      throw new Error("Payment reconciliation evidence is incomplete or inconsistent.");
    }
    if (evidence.kind === "VERIFIED_REFUND") throw new Error("A refund cannot be applied to this payment without a persisted payment allocation.");
    submitted.add(evidence.paymentId);
  }
  if (submitted.size !== required.size) throw new Error("Reconcile every posted payment or record its verified refund before deletion.");
  if (plan.advanceNeedsEvidence && (!input.advanceEvidence || !["RECONCILED", "VERIFIED_REFUND"].includes(input.advanceEvidence.kind))) {
    throw new Error("Reconcile the down payment or record its verified refund before deletion.");
  }
  if (input.advanceEvidence?.kind === "VERIFIED_REFUND") throw new Error("A refund cannot be applied to the down payment without a persisted advance allocation.");
  if ((input.inventoryCorrectionReference?.length ?? 0) > 200) throw new Error("Inventory evidence reference is too long.");
  if (plan.blockers.length) throw new Error(plan.blockers[0]);
}

export function saleDeletionRequestDigest(actorId: string, input: SaleDeletionInput) {
  return digest({ actorId, saleId: input.saleId, requestKey: input.requestKey, expectedUpdatedAt: input.expectedUpdatedAt,
    reviewDigest: input.reviewDigest, reason: input.reason?.trim() ?? "",
    paymentEvidence: [...input.paymentEvidence].sort((a, b) => a.paymentId.localeCompare(b.paymentId)).map(row => ({
      paymentId: row.paymentId, kind: row.kind, reference: row.reference?.trim() ?? "",
    })),
    advanceEvidence: input.advanceEvidence ? { kind: input.advanceEvidence.kind, reference: input.advanceEvidence.reference?.trim() ?? "" } : null,
    inventoryCorrectionReference: input.inventoryCorrectionReference?.trim() ?? "" });
}

export async function performSaleDeletionInTransaction(tx: Prisma.TransactionClient, actor: { id: string; approvedById: string }, input: SaleDeletionInput) {
  await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtext('sale-deletion-request'), hashtext(${actor.id + ":" + input.requestKey}))`;
  const requestDigest = saleDeletionRequestDigest(actor.id, input);
  const prior = await tx.saleDeletionTombstone.findUnique({ where: { requestKey: input.requestKey } });
  if (prior) return prior.deletedByUserId === actor.id && prior.requestDigest === requestDigest
    ? { success: true as const, replayed: true, billNumber: prior.billNumber }
    : { success: false as const, error: "This deletion request identity was already used for another operation." };
  const tombstone = await tx.saleDeletionTombstone.findUnique({ where: { originalSaleId: input.saleId } });
  if (tombstone) return { success: false as const, error: "This sale was already deleted under another request identity." };
  await acquireSaleLifecycleLock(tx, input.saleId);
  await tx.$queryRaw`SELECT id FROM "Sale" WHERE id=${input.saleId} FOR UPDATE`;
  const state = await loadSaleDeletionState(tx, input.saleId);
  if (!state) return { success: false as const, error: "Sale or its stable historical identity was not found." };
  const { plan, sale } = state;
  if (plan.expectedUpdatedAt !== input.expectedUpdatedAt || plan.reviewDigest !== input.reviewDigest) {
    return { success: false as const, error: "Sale or reconciliation evidence changed after review. Reload and review deletion again." };
  }
  validateSaleDeletionEvidence(plan, input);
  const financialEvidence = {
    payments: input.paymentEvidence.map(row => {
      const payment = sale.payments.find(candidate => candidate.id === row.paymentId)!;
      return { paymentId: row.paymentId, kind: row.kind, ...(row.reference?.trim() ? { reference: row.reference.trim() } : {}),
        collectionBatchId: payment.collectionBatchId, amount: money(payment.amount), status: payment.status,
        allocationIds: payment.allocations.map(allocation => allocation.id) };
    }),
    advance: plan.advanceNeedsEvidence && input.advanceEvidence
      ? { kind: input.advanceEvidence.kind, ...(input.advanceEvidence.reference?.trim() ? { reference: input.advanceEvidence.reference.trim() } : {}), amount: money(sale.advancePayment) }
      : null,
    verifiedRefundEvidence: plan.verifiedRefundEvidence,
    settlementIds: sale.cancellations.flatMap(row => row.settlement ? [row.settlement.id] : []),
    verifiedByUserId: actor.approvedById,
    verified: true,
    postedEvidencePreserved: true,
  };
  const inventoryEvidence = {
    ...(input.inventoryCorrectionReference?.trim() ? { reference: input.inventoryCorrectionReference.trim().slice(0, 200) } : {}),
    verifiedByUserId: actor.approvedById,
    noAutomaticInventoryMutation: true,
    movementIds: sale.inventoryMovements.map(movement => movement.id),
    completedReturnReceiptIds: sale.cancellations.flatMap(row => row.productReturn?.receipts.map(receipt => receipt.id) ?? []),
    dispositionIds: sale.cancellations.flatMap(row => row.productReturn?.dispositions.map(disposition => disposition.id) ?? []),
    receiptItems: sale.cancellations.flatMap(row => row.productReturn?.receipts.flatMap(receipt => receipt.items.map(item => ({
      id: item.id, receiptId: receipt.id, saleItemId: item.saleItemId, quantity: item.quantity,
    }))) ?? []),
  };
  const deletionSnapshot = {
    saleId: sale.id, billNumber: sale.billNumber, saleDate: sale.saleDate.toISOString(), status: sale.status,
    totalAmount: money(sale.totalAmount), advancePayment: money(sale.advancePayment), notes: sale.notes,
    customer: sale.customerSnapshot ?? sale.customer, salespersonId: sale.salesEmployeeId,
    items: sale.items.map(item => ({ id: item.id, productId: item.productId, productBrandId: item.productBrandId,
      productName: item.productName, quantity: item.quantity, unitPrice: money(item.unitPrice), lineTotal: money(item.lineTotal), effective: item.effective })),
    paymentIds: sale.payments.map(payment => payment.id), identityId: sale.identity?.id,
    vehicleAssociationId: sale.vehicleAssociation?.id ?? null,
  };
  const refundCount = sale.cancellations.reduce((sum, cancellation) => sum + (cancellation.settlement?.refunds.length ?? 0), 0);
  const settlementCount = sale.cancellations.filter(cancellation => cancellation.settlement).length;
  await tx.saleDeletionTombstone.create({ data: {
    originalSaleId: sale.id, billNumber: sale.billNumber, deletedByUserId: actor.id, approvedByUserId: actor.approvedById,
    deletionReason: input.reason?.trim() || null, originalStatus: sale.status, originalTotalAmount: sale.totalAmount,
    originalAdvancePayment: sale.advancePayment, paymentCount: sale.payments.length, postedPaymentTotal: plan.postedPaymentTotal,
    refundCount, settlementCount, writeOffHistoryPresent: sale.status === "WRITTEN_OFF", inventoryCorrectionVerified: true,
    inventoryCorrectionReference: input.inventoryCorrectionReference?.trim() ? input.inventoryCorrectionReference.trim().slice(0, 200) : null,
    financialEligibilityEvidence: financialEvidence as Prisma.InputJsonValue,
    inventoryCorrectionEvidence: inventoryEvidence as Prisma.InputJsonValue,
    requestKey: input.requestKey, requestDigest, reconciliationDigest: plan.reviewDigest,
    expectedUpdatedAt: sale.updatedAt, deletionSnapshot: deletionSnapshot as Prisma.InputJsonValue,
  } });
  await tx.sale.delete({ where: { id: sale.id } });
  await tx.auditLog.create({ data: { userId: actor.id, action: "SALE_PERMANENTLY_DELETED", entityType: "SaleIdentity", entityId: sale.id,
    reason: input.reason?.trim() || null, beforeData: deletionSnapshot as Prisma.InputJsonValue,
    afterData: { tombstoneSaleIdentityId: sale.id, requestKey: input.requestKey, reconciliationDigest: plan.reviewDigest,
      approvedByUserId: actor.approvedById } } });
  return { success: true as const, replayed: false, billNumber: sale.billNumber };
}
