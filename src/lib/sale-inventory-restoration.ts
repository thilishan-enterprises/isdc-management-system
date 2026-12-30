import "server-only";

import { createHash } from "node:crypto";
import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { acquireSaleLifecycleLock } from "@/lib/sale-lifecycle-lock";
import { changeCost, costPoolSelect, restoredCost } from "@/lib/inventory-cost";
import { lockInventoryProducts } from "@/lib/inventory-lock";
import type { ReturnActor, ReturnResult } from "@/lib/sale-return-management";

const MAX_REASON = 2_000;

class RestorationError extends Error {
  constructor(public code: string, message: string) { super(message); }
}

const fail = (code: string, message: string): never => { throw new RestorationError(code, message); };
const validId = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0 && value.length <= 100;
const expectedDate = (value: unknown) => {
  if (typeof value !== "string") return null;
  const parsed = new Date(value);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString() === value ? parsed : null;
};
const normalizeReason = (value: unknown) => typeof value === "string" && value.trim().length > 0 && value.trim().length <= MAX_REASON ? value.trim() : null;
const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

export type RestoreInventoryInput = {
  saleId: string;
  cancellationId: string;
  expectedCancellationUpdatedAt: string;
  dispositionIds: string[];
  idempotencyKey: string;
  reason: string;
};

export type RestorationBlockCode =
  | "ALREADY_RESTORED" | "NOT_RESTOCKABLE" | "UNFINALIZED_RECEIPT"
  | "UNFINALIZED_INSPECTION" | "INSPECTION_NOT_RESTOCKABLE" | "MISSING_SALE_ISSUE"
  | "AMBIGUOUS_SALE_ISSUE" | "MISSING_PRODUCT" | "MISSING_PRODUCT_BRAND"
  | "INVENTORY_OWNERSHIP_MISMATCH" | "NO_ORIGINAL_STOCK_DEDUCTION";

type Candidate = {
  id: string; quantity: number; type: string; saleItemId: string; originalProductId: string;
  originalProductBrandId: string | null; originalProductName: string; originalBrandName: string | null;
  sourceIssueMovementId: string | null; inventoryMovement: { id: string; quantity: number } | null;
  inspectionItem: null | { outcome: string; quantity: number; inspection: { finalizedAt: Date | null }; receiptItem: { receipt: { finalizedAt: Date | null } } };
  sourceIssueMovement: null | { id: string; type: string; saleId: string | null; saleItemId: string | null; productId: string; productBrandId: string | null; productNameSnapshot: string; productBrandIdSnapshot: string | null; brandNameSnapshot: string | null };
  saleItem: { saleId: string; stockDeducted: boolean };
};

function blockReason(candidate: Candidate, destination: { product: { id: string } | null; brand: { productId: string } | null }): { code: RestorationBlockCode; message: string } | null {
  if (candidate.inventoryMovement) return { code: "ALREADY_RESTORED", message: "Inventory was already restored for this disposition." };
  if (candidate.type !== "RETURNED_RESTOCKABLE") return { code: "NOT_RESTOCKABLE", message: "Only confirmed restockable goods can be restored." };
  if (!candidate.saleItem.stockDeducted) return { code: "NO_ORIGINAL_STOCK_DEDUCTION",
    message: "This sale did not deduct stock. Review whether the physical count already includes the returned item before recording any separate inventory correction." };
  if (!candidate.inspectionItem?.receiptItem.receipt.finalizedAt) return { code: "UNFINALIZED_RECEIPT", message: "Finalized physical receipt evidence is required." };
  if (!candidate.inspectionItem.inspection.finalizedAt) return { code: "UNFINALIZED_INSPECTION", message: "Finalized inspection evidence is required." };
  if (candidate.inspectionItem.outcome !== "RESTOCKABLE" || candidate.inspectionItem.quantity !== candidate.quantity) return { code: "INSPECTION_NOT_RESTOCKABLE", message: "The exact source inspection is not restockable." };
  const issue = candidate.sourceIssueMovement;
  if (!issue) return { code: "MISSING_SALE_ISSUE", message: "Verified SALE_ISSUE provenance is missing." };
  if (issue.type !== "SALE_ISSUE" || issue.saleId !== candidate.saleItem.saleId || issue.saleItemId !== candidate.saleItemId) return { code: "AMBIGUOUS_SALE_ISSUE", message: "Historical inventory provenance does not uniquely match this Sale item." };
  if (issue.productId !== candidate.originalProductId || issue.productBrandId !== candidate.originalProductBrandId) return { code: "INVENTORY_OWNERSHIP_MISMATCH", message: "The original inventory identity does not match the issue ledger." };
  if (!destination.product) return { code: "MISSING_PRODUCT", message: "The original Product destination no longer exists." };
  if (candidate.originalProductBrandId) {
    if (!destination.brand) return { code: "MISSING_PRODUCT_BRAND", message: "The original ProductBrand destination no longer exists." };
    if (destination.brand.productId !== destination.product.id) return { code: "INVENTORY_OWNERSHIP_MISMATCH", message: "The original ProductBrand no longer belongs to the Product." };
  }
  return null;
}

async function transaction<T>(operation: (tx: Prisma.TransactionClient) => Promise<T>) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return await prisma.$transaction(operation, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, maxWait: 5_000, timeout: 15_000 });
    } catch (error) {
      const code = typeof error === "object" && error && "code" in error ? error.code : undefined;
      if ((code === "P2034" || code === "P2002") && attempt < 2) continue;
      throw error;
    }
  }
  throw new Error("SALE_RESTORATION_RETRY_EXHAUSTED");
}

export async function restoreSaleReturnInventory(input: RestoreInventoryInput, actor: ReturnActor): Promise<ReturnResult<{ movementIds: string[]; restoredQuantity: number }>> {
  const expected = expectedDate(input.expectedCancellationUpdatedAt);
  const reason = normalizeReason(input.reason);
  const dispositionIds = Array.isArray(input.dispositionIds) ? [...new Set(input.dispositionIds)].sort() : [];
  if (!expected || !validId(input.saleId) || !validId(input.cancellationId) || !validId(input.idempotencyKey) || dispositionIds.length === 0 || dispositionIds.length > 100 || dispositionIds.some((id) => !validId(id)) || !reason) {
    return { success: false, error: "Inventory restoration details are invalid.", code: "VALIDATION" };
  }
  const payloadDigest = digest({ saleId: input.saleId, cancellationId: input.cancellationId, dispositionIds, reason, actorId: actor.actorId, approvedById: actor.approvedById ?? actor.actorId });
  try {
    return await transaction(async (tx) => {
      await acquireSaleLifecycleLock(tx, input.saleId);
      const cancellation = await tx.saleCancellation.findFirst({
        where: { id: input.cancellationId, saleId: input.saleId },
        select: { id: true, status: true, updatedAt: true, approvedByUserId: true, sale: { select: { status: true } }, settlement: { select: { id: true } }, productReturn: { select: { id: true } } },
      });
      if (!cancellation || cancellation.updatedAt.getTime() !== expected.getTime()) throw new RestorationError("STALE_WORKFLOW", "Reload the cancellation workflow before restoring inventory.");
      if (cancellation.status !== "SETTLEMENT_PENDING" || !cancellation.approvedByUserId || !cancellation.settlement || !cancellation.productReturn || !cancellation.sale || !["ACTIVE", "PAID"].includes(cancellation.sale.status)) throw new RestorationError("INELIGIBLE_CANCELLATION", "This cancellation is not eligible for inventory restoration.");
      const saleReturnId = cancellation.productReturn.id;

      const replayAudit = await tx.auditLog.findFirst({ where: { action: "SALE_RETURN_STOCK_RESTORED", entityType: "InventoryRestoration", entityId: input.idempotencyKey }, select: { afterData: true } });
      if (replayAudit) {
        const data = replayAudit.afterData as Record<string, unknown> | null;
        if (!data || data.payloadDigest !== payloadDigest) throw new RestorationError("IDEMPOTENCY_CONFLICT", "This restoration key was already used for a different request.");
        return { success: true, replayed: true, movementIds: Array.isArray(data.movementIds) ? data.movementIds.filter((id): id is string => typeof id === "string") : [], restoredQuantity: typeof data.restoredQuantity === "number" ? data.restoredQuantity : 0 };
      }

      const rows = await tx.saleReturnDisposition.findMany({
        where: { id: { in: dispositionIds }, saleReturnId },
        orderBy: { id: "asc" },
        select: {
          id: true, quantity: true, type: true, saleItemId: true, originalProductId: true, originalProductBrandId: true, originalProductName: true, originalBrandName: true, sourceIssueMovementId: true,
          inventoryMovement: { select: { id: true, quantity: true } }, saleItem: { select: { saleId: true, stockDeducted: true } },
          sourceIssueMovement: { select: { quantity: true, movementCost: true, id: true, type: true, saleId: true, saleItemId: true, productId: true, productBrandId: true, productNameSnapshot: true, productBrandIdSnapshot: true, brandNameSnapshot: true } },
          inspectionItem: { select: { outcome: true, quantity: true, inspection: { select: { finalizedAt: true } }, receiptItem: { select: { receipt: { select: { finalizedAt: true } } } } } },
        },
      });
      if (rows.length !== dispositionIds.length) fail("CROSS_SALE_REFERENCE", "One or more selected dispositions do not belong to this return.");
      if (rows.some((row) => row.inventoryMovement)) fail("RESTORATION_CONFLICT", "A selected disposition has already been restored. Reload and select only eligible goods.");

      const productIds = [...new Set(rows.map((row) => row.originalProductId))].sort();
      await lockInventoryProducts(tx, productIds);
      const brandIds = [...new Set(rows.map((row) => row.originalProductBrandId).filter((id): id is string => Boolean(id)))].sort();
      const products = await tx.product.findMany({ where: { id: { in: productIds } }, select: { id: true, ...costPoolSelect } });
      const brands = await tx.productBrand.findMany({ where: { id: { in: brandIds } }, select: { id: true, productId: true, ...costPoolSelect } });
      const productById = new Map(products.map((item) => [item.id, item]));
      const brandById = new Map(brands.map((item) => [item.id, item]));
      for (const row of rows) {
        const blocked = blockReason(row as Candidate, { product: productById.get(row.originalProductId) ?? null, brand: row.originalProductBrandId ? brandById.get(row.originalProductBrandId) ?? null : null });
        if (blocked) fail(blocked.code, blocked.message);
      }

      const priorRestorations = await tx.inventoryMovement.groupBy({
        by: ["saleItemId"],
        where: { type: "RETURN_RESTOCK", saleItemId: { in: rows.map(row => row.saleItemId) } },
        _sum: { quantity: true },
      });
      const returned = new Map(priorRestorations.map(row => [row.saleItemId, row._sum.quantity ?? 0]));
      const movementIds: string[] = [];
      const stockChanges: Array<{ productId: string; productBrandId: string | null; previousStock: number; newStock: number }> = [];
      const balances = new Map<string, Parameters<typeof changeCost>[0]>();
      for (const row of rows) {
        const issue = row.sourceIssueMovement!;
        const destination = `${row.originalProductId}:${row.originalProductBrandId ?? "base"}`;
        const pool = balances.get(destination) ?? (row.originalProductBrandId
          ? brandById.get(row.originalProductBrandId) : productById.get(row.originalProductId));
        if (!pool) throw new RestorationError("MISSING_PRODUCT", "The original inventory destination no longer exists.");
        const previousStock = pool.stockQuantity;
        const alreadyReturned = returned.get(row.saleItemId) ?? 0;
        const originalCost = issue.movementCost === null ? null
          : restoredCost(issue.movementCost, issue.quantity, alreadyReturned, row.quantity);
        returned.set(row.saleItemId, alreadyReturned + row.quantity);
        const cost = changeCost(pool, row.quantity, originalCost, originalCost === null ? "UNKNOWN" : "ORIGINAL_SALE");
        const resultingStock = cost.balance.stockQuantity;
        balances.set(destination, cost.balance);
        if (row.originalProductBrandId) {
          await tx.productBrand.update({ where: { id: row.originalProductBrandId }, data: cost.balance });
        } else {
          await tx.product.update({ where: { id: row.originalProductId }, data: cost.balance });
        }
        stockChanges.push({ productId: row.originalProductId, productBrandId: row.originalProductBrandId, previousStock, newStock: resultingStock });
        const movement = await tx.inventoryMovement.create({ data: {
          productId: row.originalProductId, productBrandId: row.originalProductBrandId,
          productNameSnapshot: issue.productNameSnapshot, productBrandIdSnapshot: issue.productBrandIdSnapshot,
          brandNameSnapshot: issue.brandNameSnapshot, type: "RETURN_RESTOCK", direction: "IN", quantity: row.quantity,
          previousStock, resultingStock, ...cost.evidence,
          saleId: input.saleId, saleItemId: row.saleItemId, returnDispositionId: row.id, actorUserId: actor.actorId,
          reason, originatingEventKey: `sale-return-restock:${row.id}`,
        }, select: { id: true } });
        movementIds.push(movement.id);
      }
      const restoredQuantity = rows.reduce((total, row) => total + row.quantity, 0);
      await tx.auditLog.create({ data: {
        userId: actor.actorId, action: "SALE_RETURN_STOCK_RESTORED", entityType: "InventoryRestoration", entityId: input.idempotencyKey, reason,
        afterData: { saleId: input.saleId, cancellationId: input.cancellationId, saleReturnId, dispositionIds, saleItemIds: [...new Set(rows.map((row) => row.saleItemId))], movementIds, restoredQuantity, stockChanges, actorUserId: actor.actorId, approvedByUserId: actor.approvedById ?? actor.actorId, idempotencyKey: input.idempotencyKey, payloadDigest },
      } });
      return { success: true, movementIds, restoredQuantity };
    });
  } catch (error) {
    if (error instanceof RestorationError) return { success: false, error: error.message, code: error.code };
    console.error("Sale return inventory restoration failed.");
    return { success: false, error: "Unable to restore inventory. Please try again." };
  }
}
