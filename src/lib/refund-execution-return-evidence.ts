import { createHash } from "node:crypto";
import type { Prisma } from "@/generated/prisma/client";

type ReturnItemEvidence = {
  id: string;
  quantity: number;
  returnPlanItems: Array<{
    id: string; status: string; type: string; quantity: number; updatedAt: Date;
    settlementId: string | null; approvedAt: Date | null; approvedByUserId: string | null;
  }>;
  returnReceiptItems: Array<{
    id: string; quantity: number; receipt: { finalizedAt: Date | null };
    inspections: Array<{
      id: string; quantity: number; outcome: string;
      inspection: { finalizedAt: Date | null; saleReturn: { cancellationId: string } };
    }>;
  }>;
  returnDispositions: Array<{
    id: string; type: string; quantity: number; inspectionItemId: string | null;
    planItemId: string | null; settlementId: string | null; approvedByUserId: string | null;
    approvedAt: Date | null; sourceIssueMovementId: string | null; updatedAt: Date;
  }>;
};

export function evaluateRefundReturnEvidence(items: ReturnItemEvidence[], cancellationId: string, settlementId: string) {
  const unresolvedItems = items.flatMap(item => {
    const confirmed = item.returnPlanItems.filter(plan => plan.status === "CONFIRMED");
    const expected = confirmed.filter(plan => plan.type === "RETURN_EXPECTED");
    const retained = confirmed.filter(plan => plan.type === "RETAINED_BY_CUSTOMER");
    const dispositionsByInspection = new Map(item.returnDispositions.map(row => [row.inspectionItemId, row]));
    const dispositionsByPlan = new Map(item.returnDispositions.map(row => [row.planItemId, row]));
    const matched = new Set<string>();
    let retainedQuantity = 0;
    for (const plan of retained) {
      const row = dispositionsByPlan.get(plan.id);
      if (row?.type === "RETAINED_BY_CUSTOMER" && row.quantity === plan.quantity &&
          plan.settlementId === settlementId && row.settlementId === settlementId &&
          plan.approvedAt && row.approvedAt && plan.approvedByUserId &&
          row.approvedByUserId === plan.approvedByUserId) {
        retainedQuantity += row.quantity;
        matched.add(row.id);
      }
    }
    let received = 0;
    let resolvedReturns = 0;
    let balanced = true;
    for (const receipt of item.returnReceiptItems) {
      if (!receipt.receipt.finalizedAt) {
        balanced = false;
        continue;
      }
      received += receipt.quantity;
      let inspected = 0;
      for (const inspection of receipt.inspections) {
        const row = dispositionsByInspection.get(inspection.id);
        if (!inspection.inspection.finalizedAt || inspection.inspection.saleReturn.cancellationId !== cancellationId ||
            !row || row.quantity !== inspection.quantity) continue;
        const matchesOutcome =
          (inspection.outcome === "RESTOCKABLE" && row.type === "RETURNED_RESTOCKABLE" && row.sourceIssueMovementId !== null) ||
          (inspection.outcome === "NOT_RESTOCKABLE" && row.type === "RETURNED_NOT_RESTOCKABLE");
        if (!matchesOutcome) continue;
        inspected += row.quantity;
        matched.add(row.id);
      }
      if (inspected !== receipt.quantity) balanced = false;
      resolvedReturns += Math.min(inspected, receipt.quantity);
    }
    const expectedQuantity = expected.reduce((total, plan) => total + plan.quantity, 0);
    const resolved = retainedQuantity + resolvedReturns;
    const complete = balanced && expectedQuantity === received && resolved === item.quantity &&
      matched.size === item.returnDispositions.length &&
      confirmed.every(plan => plan.type !== "MISSING_UNRESOLVED") &&
      item.returnPlanItems.every(plan => plan.status !== "DRAFT") &&
      retained.reduce((total, plan) => total + plan.quantity, 0) === retainedQuantity;
    return complete ? [] : [{ saleItemId: item.id, unresolvedQuantity: Math.max(0, item.quantity - resolved) }];
  });
  const digest = createHash("sha256").update(JSON.stringify({ version: 1, cancellationId, settlementId, items })).digest("hex");
  return { resolved: items.length > 0 && unresolvedItems.length === 0, unresolvedItems, digest };
}

export async function readRefundReturnEvidence(
  tx: Prisma.TransactionClient,
  { saleId, cancellationId, settlementId }: { saleId: string; cancellationId: string; settlementId: string },
) {
  const scoped = { saleReturn: { cancellationId } };
  const items = await tx.saleItem.findMany({
    where: { saleId }, orderBy: { id: "asc" },
    select: {
      id: true, quantity: true,
      returnPlanItems: {
        where: scoped, orderBy: { id: "asc" },
        select: { id: true, status: true, type: true, quantity: true, updatedAt: true, settlementId: true,
          approvedAt: true, approvedByUserId: true },
      },
      returnReceiptItems: {
        where: { receipt: scoped }, orderBy: { id: "asc" },
        select: { id: true, quantity: true, receipt: { select: { finalizedAt: true } },
          inspections: { orderBy: { id: "asc" }, select: { id: true, quantity: true, outcome: true,
            inspection: { select: { finalizedAt: true, saleReturn: { select: { cancellationId: true } } } } } } },
      },
      returnDispositions: {
        where: scoped, orderBy: { id: "asc" },
        select: { id: true, type: true, quantity: true, inspectionItemId: true, planItemId: true,
          settlementId: true, approvedByUserId: true, approvedAt: true, sourceIssueMovementId: true, updatedAt: true },
      },
    },
  });
  return evaluateRefundReturnEvidence(items, cancellationId, settlementId);
}
