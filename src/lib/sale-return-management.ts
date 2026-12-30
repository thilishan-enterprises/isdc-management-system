import "server-only";

import { createHash } from "node:crypto";
import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { acquireSaleLifecycleLock } from "@/lib/sale-lifecycle-lock";
import { calculateSaleReturnProgress } from "@/lib/sale-return-progress";

export type ReturnActor = { actorId: string; approvedById?: string };
export type ReturnResult<T = Record<string, never>> =
  | ({ success: true; replayed?: boolean } & T)
  | { success: false; error: string; code?: string };

const PLAN_TYPES = new Set(["RETURN_EXPECTED", "RETAINED_BY_CUSTOMER", "MISSING_UNRESOLVED"]);
const INSPECTION_OUTCOMES = new Set(["RESTOCKABLE", "NOT_RESTOCKABLE"]);
const MAX_REASON = 2_000;

class ReturnError extends Error {
  constructor(public code: string, message: string) { super(message); }
}

function fail(code: string, message: string): never { throw new ReturnError(code, message); }
function validId(value: unknown): value is string { return typeof value === "string" && value.trim().length > 0 && value.length <= 100; }
function validKey(value: unknown): value is string { return typeof value === "string" && value.trim().length > 0 && value.length <= 70; }
function text(value: unknown, max = MAX_REASON) {
  if (value == null || value === "") return null;
  if (typeof value !== "string") return null;
  const normalized = value.trim();
  return normalized && normalized.length <= max ? normalized : null;
}
function positiveInt(value: unknown): value is number { return Number.isSafeInteger(value) && Number(value) > 0; }
function expectedDate(value: unknown) {
  if (typeof value !== "string") return null;
  const parsed = new Date(value);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString() === value ? parsed : null;
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.entries(value as Record<string, unknown>).filter(([, item]) => item !== undefined).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => `${JSON.stringify(key)}:${canonical(item ?? null)}`).join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

export function returnPayloadDigest(value: unknown) {
  return createHash("sha256").update(canonical(value)).digest("hex");
}

async function serializable<T>(operation: (tx: Prisma.TransactionClient) => Promise<T>) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return await prisma.$transaction(operation, {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
        maxWait: 5_000,
        timeout: 15_000,
      });
    } catch (error) {
      const code = typeof error === "object" && error && "code" in error ? error.code : undefined;
      if ((code === "P2034" || code === "P2002") && attempt < 2) continue;
      throw error;
    }
  }
  throw new Error("SALE_RETURN_RETRY_EXHAUSTED");
}

async function workflow(tx: Prisma.TransactionClient, input: { saleId: string; cancellationId: string; expectedCancellationUpdatedAt: Date }) {
  await acquireSaleLifecycleLock(tx, input.saleId);
  const cancellation = await tx.saleCancellation.findFirst({
    where: { id: input.cancellationId, saleId: input.saleId },
    select: {
      id: true, status: true, updatedAt: true, approvedByUserId: true,
      sale: { select: { id: true, status: true } },
      settlement: { select: { id: true, status: true, approvedRetainedAmount: true } },
      productReturn: { select: { id: true, updatedAt: true } },
    },
  });
  if (!cancellation || cancellation.updatedAt.getTime() !== input.expectedCancellationUpdatedAt.getTime()) fail("STALE_WORKFLOW", "Reload the cancellation workflow before continuing.");
  if (cancellation.status !== "SETTLEMENT_PENDING" || !cancellation.approvedByUserId || !cancellation.settlement) fail("INELIGIBLE_CANCELLATION", "Return evidence requires an approved cancellation in settlement planning.");
  if (!cancellation.sale || !new Set(["ACTIVE", "PAID"]).has(cancellation.sale.status)) fail("INELIGIBLE_SALE", "This Sale is not eligible for return management.");
  return cancellation;
}

async function ensureReturn(tx: Prisma.TransactionClient, cancellationId: string, actorId: string) {
  return tx.saleReturn.upsert({
    where: { cancellationId },
    update: {},
    create: { cancellationId, requestedByUserId: actorId },
    select: { id: true, updatedAt: true },
  });
}

async function itemSnapshot(tx: Prisma.TransactionClient, saleId: string, saleItemId: string) {
  const item = await tx.saleItem.findFirst({
    where: { id: saleItemId, saleId },
    select: {
      id: true, quantity: true, productId: true, productBrandId: true, productName: true, stockDeducted: true,
      productBrand: { select: { brand: { select: { name: true } } } },
      inventoryMovements: { where: { type: "SALE_ISSUE" }, take: 2, select: { id: true, productId: true, productBrandId: true, productNameSnapshot: true, brandNameSnapshot: true } },
    },
  });
  if (!item) fail("CROSS_SALE_ITEM", "A selected item does not belong to this Sale.");
  const issue = item.inventoryMovements.length === 1 ? item.inventoryMovements[0] : null;
  return {
    ...item,
    originalProductId: issue?.productId ?? item.productId,
    originalProductBrandId: issue?.productBrandId ?? item.productBrandId,
    originalProductName: issue?.productNameSnapshot ?? item.productName,
    originalBrandName: issue?.brandNameSnapshot ?? item.productBrand?.brand.name ?? null,
    sourceIssueMovementId: issue?.id ?? null,
  };
}

function auditData(input: { saleId: string; cancellationId: string; saleReturnId: string; evidenceId: string; idempotencyKey?: string; details?: Record<string, unknown> }) {
  return { saleId: input.saleId, cancellationId: input.cancellationId, saleReturnId: input.saleReturnId, evidenceId: input.evidenceId, idempotencyKey: input.idempotencyKey ?? null, ...input.details };
}

export type PlanInput = {
  saleId: string; cancellationId: string; expectedCancellationUpdatedAt: string;
  saleItemId: string; type: string; quantity: number; reason?: string;
  idempotencyKey: string;
};

export async function createDraftReturnPlan(input: PlanInput, actor: ReturnActor): Promise<ReturnResult<{ planId: string }>> {
  const expected = expectedDate(input.expectedCancellationUpdatedAt);
  const reason = text(input.reason);
  if (!expected || !validId(input.saleId) || !validId(input.cancellationId) || !validId(input.saleItemId) || !validKey(input.idempotencyKey) || !PLAN_TYPES.has(input.type) || !positiveInt(input.quantity)) return { success: false, error: "Return plan details are invalid.", code: "VALIDATION" };
  if (input.type !== "RETURN_EXPECTED" && !reason) return { success: false, error: "A meaningful reason is required.", code: "VALIDATION" };
  const digest = returnPayloadDigest({ operation: "PLAN_CREATE", saleId: input.saleId, cancellationId: input.cancellationId, saleItemId: input.saleItemId, type: input.type, quantity: input.quantity, reason });
  try {
    return await serializable(async (tx) => {
      const current = await tx.saleReturnPlanItem.findUnique({ where: { idempotencyKey: input.idempotencyKey }, select: { id: true, payloadDigest: true, saleReturn: { select: { cancellationId: true } } } });
      if (current) {
        if (current.saleReturn.cancellationId !== input.cancellationId || current.payloadDigest !== digest) fail("IDEMPOTENCY_CONFLICT", "This idempotency key was already used for different plan data.");
        return { success: true, replayed: true, planId: current.id };
      }
      const cancellation = await workflow(tx, { saleId: input.saleId, cancellationId: input.cancellationId, expectedCancellationUpdatedAt: expected });
      const productReturn = cancellation.productReturn ?? await ensureReturn(tx, cancellation.id, actor.actorId);
      const item = await itemSnapshot(tx, input.saleId, input.saleItemId);
      const plan = await tx.saleReturnPlanItem.create({ data: {
        saleReturnId: productReturn.id, saleItemId: item.id, type: input.type as "RETURN_EXPECTED" | "RETAINED_BY_CUSTOMER" | "MISSING_UNRESOLVED", quantity: input.quantity,
        reason, plannedByUserId: actor.actorId, idempotencyKey: input.idempotencyKey, payloadDigest: digest,
        originalProductId: item.originalProductId, originalProductBrandId: item.originalProductBrandId,
        originalProductName: item.originalProductName, originalBrandName: item.originalBrandName,
      }, select: { id: true } });
      await tx.auditLog.create({ data: { userId: actor.actorId, action: "SALE_RETURN_PLAN_CREATED", entityType: "SaleReturnPlanItem", entityId: plan.id, reason: reason ?? "Draft return plan created", afterData: auditData({ saleId: input.saleId, cancellationId: cancellation.id, saleReturnId: productReturn.id, evidenceId: plan.id, idempotencyKey: input.idempotencyKey, details: { saleItemId: item.id, type: input.type, quantity: input.quantity, status: "DRAFT" } }) } });
      return { success: true, planId: plan.id };
    });
  } catch (error) { return domainFailure(error, "Unable to create the return plan."); }
}

export type PlanMutationInput = { saleId: string; cancellationId: string; expectedCancellationUpdatedAt: string; planId: string; expectedPlanUpdatedAt: string; quantity?: number; reason?: string; type?: string };

export async function updateDraftReturnPlan(input: PlanMutationInput, actor: ReturnActor): Promise<ReturnResult<{ planId: string }>> {
  const expectedCancellation = expectedDate(input.expectedCancellationUpdatedAt), expectedPlan = expectedDate(input.expectedPlanUpdatedAt);
  const reason = text(input.reason);
  if (!expectedCancellation || !expectedPlan || !validId(input.saleId) || !validId(input.cancellationId) || !validId(input.planId) || !input.type || !PLAN_TYPES.has(input.type) || !positiveInt(input.quantity) || (input.type !== "RETURN_EXPECTED" && !reason)) return { success: false, error: "Updated plan details are invalid.", code: "VALIDATION" };
  try {
    return await serializable(async (tx) => {
      const cancellation = await workflow(tx, { saleId: input.saleId, cancellationId: input.cancellationId, expectedCancellationUpdatedAt: expectedCancellation });
      const plan = await tx.saleReturnPlanItem.findFirst({ where: { id: input.planId, saleReturn: { cancellationId: cancellation.id } }, select: { id: true, status: true, updatedAt: true, type: true, quantity: true, reason: true } });
      if (!plan || plan.status !== "DRAFT" || plan.updatedAt.getTime() !== expectedPlan.getTime()) fail("STALE_PLAN", "Reload the draft plan before changing it.");
      await tx.saleReturnPlanItem.update({ where: { id: plan.id }, data: { type: input.type as "RETURN_EXPECTED" | "RETAINED_BY_CUSTOMER" | "MISSING_UNRESOLVED", quantity: input.quantity, reason } });
      await tx.auditLog.create({ data: { userId: actor.actorId, action: "SALE_RETURN_PLAN_UPDATED", entityType: "SaleReturnPlanItem", entityId: plan.id, reason: reason ?? "Draft return plan updated", beforeData: { type: plan.type, quantity: plan.quantity, reason: plan.reason }, afterData: { type: input.type, quantity: input.quantity, reason } } });
      return { success: true, planId: plan.id };
    });
  } catch (error) { return domainFailure(error, "Unable to update the draft plan."); }
}

export async function confirmReturnPlan(input: PlanMutationInput, actor: ReturnActor): Promise<ReturnResult<{ planId: string }>> {
  return transitionPlan(input, actor, "CONFIRM");
}
export async function voidReturnPlan(input: PlanMutationInput, actor: ReturnActor): Promise<ReturnResult<{ planId: string }>> {
  return transitionPlan(input, actor, "VOID");
}

async function transitionPlan(input: PlanMutationInput, actor: ReturnActor, operation: "CONFIRM" | "VOID"): Promise<ReturnResult<{ planId: string }>> {
  const expectedCancellation = expectedDate(input.expectedCancellationUpdatedAt), expectedPlan = expectedDate(input.expectedPlanUpdatedAt), reason = text(input.reason);
  if (!expectedCancellation || !expectedPlan || !validId(input.saleId) || !validId(input.cancellationId) || !validId(input.planId) || (operation === "VOID" && !reason)) return { success: false, error: "Plan transition details are invalid.", code: "VALIDATION" };
  try {
    return await serializable(async (tx) => {
      const cancellation = await workflow(tx, { saleId: input.saleId, cancellationId: input.cancellationId, expectedCancellationUpdatedAt: expectedCancellation });
      const plan = await tx.saleReturnPlanItem.findFirst({ where: { id: input.planId, saleReturn: { cancellationId: cancellation.id } }, select: { id: true, status: true, type: true, updatedAt: true, saleReturnId: true, confirmedByUserId: true, voidedByUserId: true, voidReason: true } });
      if (!plan) fail("PLAN_NOT_FOUND", "Return plan not found.");
      const authorityId = actor.approvedById ?? actor.actorId;
      if (operation === "CONFIRM" && plan.status === "CONFIRMED") {
        if (plan.confirmedByUserId !== authorityId) fail("REPLAY_CONFLICT", "This plan was confirmed by a different authorized user.");
        return { success: true, replayed: true, planId: plan.id };
      }
      if (operation === "VOID" && plan.status === "VOIDED") {
        if (plan.voidedByUserId !== authorityId || plan.voidReason !== reason) fail("REPLAY_CONFLICT", "This plan was already voided with different authorization or correction details.");
        return { success: true, replayed: true, planId: plan.id };
      }
      if (plan.updatedAt.getTime() !== expectedPlan.getTime()) fail("STALE_PLAN", "Reload the plan before continuing.");
      if (operation === "CONFIRM") {
        if (plan.status !== "DRAFT") fail("INVALID_PLAN_STATE", "Only draft plans can be confirmed.");
        if (plan.type === "RETAINED_BY_CUSTOMER") fail("RETAINED_APPROVAL_REQUIRED", "Customer-retained goods require the separate ADMIN approval action.");
        await tx.saleReturnPlanItem.update({ where: { id: plan.id }, data: { status: "CONFIRMED", confirmedByUserId: actor.approvedById ?? actor.actorId, confirmedAt: new Date() } });
      } else {
        if (plan.status !== "CONFIRMED") fail("INVALID_PLAN_STATE", "Only confirmed plans can be voided.");
        await tx.saleReturnPlanItem.update({ where: { id: plan.id }, data: { status: "VOIDED", voidedByUserId: actor.approvedById ?? actor.actorId, voidedAt: new Date(), voidReason: reason } });
      }
      await tx.auditLog.create({ data: { userId: actor.actorId, action: operation === "CONFIRM" ? "SALE_RETURN_PLAN_CONFIRMED" : "SALE_RETURN_PLAN_VOIDED", entityType: "SaleReturnPlanItem", entityId: plan.id, reason: reason ?? "Return plan confirmed", beforeData: { status: plan.status }, afterData: { status: operation === "CONFIRM" ? "CONFIRMED" : "VOIDED", approvedByUserId: actor.approvedById ?? actor.actorId } } });
      return { success: true, planId: plan.id };
    });
  } catch (error) { return domainFailure(error, `Unable to ${operation === "CONFIRM" ? "confirm" : "void"} the plan.`); }
}

export type ReceiptInput = { saleId: string; cancellationId: string; expectedCancellationUpdatedAt: string; idempotencyKey: string; reference?: string; notes?: string; items: Array<{ saleItemId: string; quantity: number }> };
export async function recordReturnReceipt(input: ReceiptInput, actor: ReturnActor): Promise<ReturnResult<{ receiptId: string }>> {
  const expected = expectedDate(input.expectedCancellationUpdatedAt), reference = text(input.reference, 200), notes = text(input.notes);
  const items = normalizeItems(input.items, "saleItemId");
  if (!expected || !validId(input.saleId) || !validId(input.cancellationId) || !validKey(input.idempotencyKey) || !items) return { success: false, error: "Receipt details are invalid.", code: "VALIDATION" };
  const digest = returnPayloadDigest({ operation: "RECEIPT", saleId: input.saleId, cancellationId: input.cancellationId, reference, notes, items });
  try {
    return await serializable(async (tx) => {
      const replay = await tx.saleReturnReceipt.findUnique({ where: { idempotencyKey: input.idempotencyKey }, select: { id: true, payloadDigest: true, saleReturn: { select: { cancellationId: true } } } });
      if (replay) {
        if (replay.saleReturn.cancellationId !== input.cancellationId || replay.payloadDigest !== digest) fail("IDEMPOTENCY_CONFLICT", "This receipt key was already used for different data.");
        return { success: true, replayed: true, receiptId: replay.id };
      }
      const cancellation = await workflow(tx, { saleId: input.saleId, cancellationId: input.cancellationId, expectedCancellationUpdatedAt: expected });
      if (!cancellation.productReturn) fail("RETURN_NOT_PLANNED", "Create and confirm a return plan first.");
      const snapshots = await Promise.all(items.map((entry) => itemSnapshot(tx, input.saleId, entry.saleItemId)));
      const now = new Date();
      const receipt = await tx.saleReturnReceipt.create({ data: { saleReturnId: cancellation.productReturn.id, receivedByUserId: actor.actorId, receivedAt: now, reference, notes, idempotencyKey: input.idempotencyKey, payloadDigest: digest }, select: { id: true } });
      for (let index = 0; index < items.length; index += 1) {
        const entry = items[index], snapshot = snapshots[index];
        await tx.saleReturnReceiptItem.create({ data: { receiptId: receipt.id, saleItemId: entry.saleItemId, quantity: entry.quantity, originalProductId: snapshot.originalProductId, originalProductBrandId: snapshot.originalProductBrandId, originalProductName: snapshot.originalProductName, originalBrandName: snapshot.originalBrandName, idempotencyKey: `${input.idempotencyKey}:item:${index}`, payloadDigest: returnPayloadDigest({ ...entry, index }) } });
      }
      await tx.saleReturnReceipt.update({ where: { id: receipt.id }, data: { finalizedByUserId: actor.actorId, finalizedAt: now } });
      await tx.auditLog.create({ data: { userId: actor.actorId, action: "SALE_RETURN_RECEIPT_RECORDED", entityType: "SaleReturnReceipt", entityId: receipt.id, reason: notes ?? "Physical return receipt recorded", afterData: auditData({ saleId: input.saleId, cancellationId: cancellation.id, saleReturnId: cancellation.productReturn.id, evidenceId: receipt.id, idempotencyKey: input.idempotencyKey, details: { items } }) } });
      return { success: true, receiptId: receipt.id };
    });
  } catch (error) { return domainFailure(error, "Unable to record the receipt batch."); }
}

export type InspectionInput = { saleId: string; cancellationId: string; expectedCancellationUpdatedAt: string; idempotencyKey: string; notes?: string; items: Array<{ receiptItemId: string; quantity: number; outcome: string; conditionFinding: string }> };
export async function recordReturnInspection(input: InspectionInput, actor: ReturnActor): Promise<ReturnResult<{ inspectionId: string }>> {
  const expected = expectedDate(input.expectedCancellationUpdatedAt), notes = text(input.notes);
  const items = Array.isArray(input.items) ? input.items.map((item) => ({ receiptItemId: item.receiptItemId, quantity: item.quantity, outcome: item.outcome, conditionFinding: text(item.conditionFinding) })).sort((a, b) => a.receiptItemId.localeCompare(b.receiptItemId) || a.outcome.localeCompare(b.outcome)) : [];
  if (!expected || !validId(input.saleId) || !validId(input.cancellationId) || !validKey(input.idempotencyKey) || items.length === 0 || items.some((item) => !validId(item.receiptItemId) || !positiveInt(item.quantity) || !INSPECTION_OUTCOMES.has(item.outcome) || !item.conditionFinding)) return { success: false, error: "Inspection details are invalid.", code: "VALIDATION" };
  const digest = returnPayloadDigest({ operation: "INSPECTION", saleId: input.saleId, cancellationId: input.cancellationId, notes, items });
  try {
    return await serializable(async (tx) => {
      const replay = await tx.saleReturnInspection.findUnique({ where: { idempotencyKey: input.idempotencyKey }, select: { id: true, payloadDigest: true, saleReturn: { select: { cancellationId: true } } } });
      if (replay) {
        if (replay.saleReturn.cancellationId !== input.cancellationId || replay.payloadDigest !== digest) fail("IDEMPOTENCY_CONFLICT", "This inspection key was already used for different data.");
        return { success: true, replayed: true, inspectionId: replay.id };
      }
      const cancellation = await workflow(tx, { saleId: input.saleId, cancellationId: input.cancellationId, expectedCancellationUpdatedAt: expected });
      if (!cancellation.productReturn) fail("RETURN_NOT_PLANNED", "Return evidence was not found.");
      const sources = await tx.saleReturnReceiptItem.findMany({ where: { id: { in: items.map((item) => item.receiptItemId) }, receipt: { saleReturnId: cancellation.productReturn.id, finalizedAt: { not: null } } }, select: { id: true } });
      if (sources.length !== new Set(items.map((item) => item.receiptItemId)).size) fail("INVALID_RECEIPT_SOURCE", "Inspection requires finalized receipt evidence from this return.");
      const now = new Date();
      const inspection = await tx.saleReturnInspection.create({ data: { saleReturnId: cancellation.productReturn.id, inspectedByUserId: actor.actorId, inspectedAt: now, notes, idempotencyKey: input.idempotencyKey, payloadDigest: digest }, select: { id: true } });
      for (let index = 0; index < items.length; index += 1) {
        const entry = items[index];
        await tx.saleReturnInspectionItem.create({ data: { inspectionId: inspection.id, receiptItemId: entry.receiptItemId, quantity: entry.quantity, outcome: entry.outcome as "RESTOCKABLE" | "NOT_RESTOCKABLE", conditionFinding: entry.conditionFinding!, idempotencyKey: `${input.idempotencyKey}:item:${index}`, payloadDigest: returnPayloadDigest({ ...entry, index }) } });
      }
      await tx.saleReturnInspection.update({ where: { id: inspection.id }, data: { finalizedByUserId: actor.actorId, finalizedAt: now } });
      await tx.auditLog.create({ data: { userId: actor.actorId, action: "SALE_RETURN_INSPECTION_RECORDED", entityType: "SaleReturnInspection", entityId: inspection.id, reason: notes ?? "Physical return inspection recorded", afterData: auditData({ saleId: input.saleId, cancellationId: cancellation.id, saleReturnId: cancellation.productReturn.id, evidenceId: inspection.id, idempotencyKey: input.idempotencyKey, details: { items } }) } });
      return { success: true, inspectionId: inspection.id };
    });
  } catch (error) { return domainFailure(error, "Unable to record the inspection batch."); }
}

export type DispositionInput = { saleId: string; cancellationId: string; expectedCancellationUpdatedAt: string; inspectionItemId: string; idempotencyKey: string; reason?: string };
export async function createInspectedDisposition(input: DispositionInput, actor: ReturnActor): Promise<ReturnResult<{ dispositionId?: string; unresolvedProvenance?: boolean }>> {
  const expected = expectedDate(input.expectedCancellationUpdatedAt), reason = text(input.reason);
  if (!expected || !validId(input.saleId) || !validId(input.cancellationId) || !validId(input.inspectionItemId) || !validKey(input.idempotencyKey)) return { success: false, error: "Disposition details are invalid.", code: "VALIDATION" };
  const digest = returnPayloadDigest({ operation: "DISPOSITION", saleId: input.saleId, cancellationId: input.cancellationId, inspectionItemId: input.inspectionItemId, reason });
  try {
    return await serializable(async (tx) => {
      const replay = await tx.saleReturnDisposition.findUnique({ where: { idempotencyKey: input.idempotencyKey }, select: { id: true, payloadDigest: true, saleReturn: { select: { cancellationId: true } } } });
      if (replay) {
        if (replay.saleReturn.cancellationId !== input.cancellationId || replay.payloadDigest !== digest) fail("IDEMPOTENCY_CONFLICT", "This disposition key was already used for different data.");
        return { success: true, replayed: true, dispositionId: replay.id };
      }
      const cancellation = await workflow(tx, { saleId: input.saleId, cancellationId: input.cancellationId, expectedCancellationUpdatedAt: expected });
      if (!cancellation.productReturn) fail("RETURN_NOT_PLANNED", "Return evidence was not found.");
      const source = await tx.saleReturnInspectionItem.findFirst({ where: { id: input.inspectionItemId, inspection: { saleReturnId: cancellation.productReturn.id, finalizedAt: { not: null } } }, select: { id: true, quantity: true, outcome: true, disposition: { select: { id: true } }, receiptItem: { select: { saleItemId: true } } } });
      if (!source || source.disposition) fail("INVALID_INSPECTION_SOURCE", "This inspection evidence is unavailable or already consumed.");
      const snapshot = await itemSnapshot(tx, input.saleId, source.receiptItem.saleItemId);
      if (source.outcome === "RESTOCKABLE" && !snapshot.sourceIssueMovementId) {
        if (!snapshot.stockDeducted) fail("NO_ORIGINAL_STOCK_DEDUCTION",
          "Receipt and inspection are recorded. Review whether the physical count includes these goods before making a separate inventory correction.");
        return { success: true, unresolvedProvenance: true };
      }
      const disposition = await tx.saleReturnDisposition.create({ data: { saleReturnId: cancellation.productReturn.id, saleItemId: snapshot.id, type: source.outcome === "RESTOCKABLE" ? "RETURNED_RESTOCKABLE" : "RETURNED_NOT_RESTOCKABLE", quantity: source.quantity, reason, inspectionItemId: source.id, idempotencyKey: input.idempotencyKey, payloadDigest: digest, sourceIssueMovementId: snapshot.sourceIssueMovementId, originalProductId: snapshot.originalProductId, originalProductBrandId: snapshot.originalProductBrandId, originalProductName: snapshot.originalProductName, originalBrandName: snapshot.originalBrandName }, select: { id: true } });
      await tx.auditLog.create({ data: { userId: actor.actorId, action: "SALE_RETURN_DISPOSITION_CONFIRMED", entityType: "SaleReturnDisposition", entityId: disposition.id, reason: reason ?? "Returned product disposition confirmed", afterData: auditData({ saleId: input.saleId, cancellationId: cancellation.id, saleReturnId: cancellation.productReturn.id, evidenceId: disposition.id, idempotencyKey: input.idempotencyKey, details: { inspectionItemId: source.id, quantity: source.quantity, outcome: source.outcome, approvedByUserId: actor.approvedById ?? actor.actorId } }) } });
      return { success: true, dispositionId: disposition.id };
    });
  } catch (error) { return domainFailure(error, "Unable to confirm the disposition."); }
}

export type RetainedApprovalInput = { saleId: string; cancellationId: string; expectedCancellationUpdatedAt: string; planId: string; expectedPlanUpdatedAt: string; idempotencyKey: string; arrangement: string; settlementReference: string };
export async function approveRetainedGoods(input: RetainedApprovalInput, actor: ReturnActor): Promise<ReturnResult<{ dispositionId: string }>> {
  const expectedCancellation = expectedDate(input.expectedCancellationUpdatedAt), expectedPlan = expectedDate(input.expectedPlanUpdatedAt), arrangement = text(input.arrangement), settlementReference = text(input.settlementReference, 200);
  if (!expectedCancellation || !expectedPlan || !arrangement || !settlementReference || !validId(input.saleId) || !validId(input.cancellationId) || !validId(input.planId) || !validKey(input.idempotencyKey)) return { success: false, error: "Retained-goods approval details are invalid.", code: "VALIDATION" };
  const digest = returnPayloadDigest({ operation: "RETAINED_APPROVAL", saleId: input.saleId, cancellationId: input.cancellationId, planId: input.planId, arrangement, settlementReference });
  try {
    return await serializable(async (tx) => {
      const replay = await tx.saleReturnDisposition.findUnique({ where: { idempotencyKey: input.idempotencyKey }, select: { id: true, payloadDigest: true, saleReturn: { select: { cancellationId: true } } } });
      if (replay) {
        if (replay.saleReturn.cancellationId !== input.cancellationId || replay.payloadDigest !== digest) fail("IDEMPOTENCY_CONFLICT", "This approval key was already used for different data.");
        return { success: true, replayed: true, dispositionId: replay.id };
      }
      const cancellation = await workflow(tx, { saleId: input.saleId, cancellationId: input.cancellationId, expectedCancellationUpdatedAt: expectedCancellation });
      if (!cancellation.productReturn || !cancellation.settlement) fail("RETURN_NOT_PLANNED", "Return planning was not found.");
      const plan = await tx.saleReturnPlanItem.findFirst({ where: { id: input.planId, saleReturnId: cancellation.productReturn.id }, select: { id: true, status: true, type: true, quantity: true, saleItemId: true, updatedAt: true, disposition: { select: { id: true } } } });
      if (!plan || plan.type !== "RETAINED_BY_CUSTOMER" || plan.disposition) fail("INVALID_RETAINED_PLAN", "Select an unconsumed customer-retained plan.");
      if (plan.status === "DRAFT" && plan.updatedAt.getTime() !== expectedPlan.getTime()) fail("STALE_PLAN", "Reload the retained plan before approval.");
      if (plan.status !== "DRAFT") fail("INVALID_PLAN_STATE", "Only a draft retained plan can be approved.");
      const now = new Date();
      await tx.saleReturnPlanItem.update({ where: { id: plan.id }, data: { status: "CONFIRMED", reason: arrangement, settlementId: cancellation.settlement.id, approvedByUserId: actor.actorId, approvedAt: now, confirmedByUserId: actor.actorId, confirmedAt: now } });
      const snapshot = await itemSnapshot(tx, input.saleId, plan.saleItemId);
      const disposition = await tx.saleReturnDisposition.create({ data: { saleReturnId: cancellation.productReturn.id, saleItemId: plan.saleItemId, type: "RETAINED_BY_CUSTOMER", quantity: plan.quantity, reason: arrangement, settlementReference, approvedByUserId: actor.actorId, approvedAt: now, planItemId: plan.id, settlementId: cancellation.settlement.id, idempotencyKey: input.idempotencyKey, payloadDigest: digest, originalProductId: snapshot.originalProductId, originalProductBrandId: snapshot.originalProductBrandId, originalProductName: snapshot.originalProductName, originalBrandName: snapshot.originalBrandName }, select: { id: true } });
      await tx.auditLog.create({ data: { userId: actor.actorId, action: "SALE_RETURN_RETAINED_APPROVED", entityType: "SaleReturnDisposition", entityId: disposition.id, reason: arrangement, beforeData: { planStatus: "DRAFT" }, afterData: auditData({ saleId: input.saleId, cancellationId: cancellation.id, saleReturnId: cancellation.productReturn.id, evidenceId: disposition.id, idempotencyKey: input.idempotencyKey, details: { planId: plan.id, saleItemId: plan.saleItemId, quantity: plan.quantity, planStatus: "CONFIRMED", approvedByUserId: actor.actorId, settlementId: cancellation.settlement.id } }) } });
      return { success: true, dispositionId: disposition.id };
    });
  } catch (error) { return domainFailure(error, "Unable to approve customer-retained goods."); }
}

function normalizeItems(items: unknown, key: "saleItemId") {
  if (!Array.isArray(items) || items.length === 0 || items.length > 100) return null;
  const normalized = items.map((raw) => raw as { saleItemId?: unknown; quantity?: unknown }).map((item) => ({ saleItemId: item.saleItemId, quantity: item.quantity })).sort((a, b) => String(a.saleItemId).localeCompare(String(b.saleItemId)));
  if (normalized.some((item) => !validId(item[key]) || !positiveInt(item.quantity)) || new Set(normalized.map((item) => item[key])).size !== normalized.length) return null;
  return normalized as Array<{ saleItemId: string; quantity: number }>;
}

function domainFailure(error: unknown, fallback: string): ReturnResult<never> {
  if (error instanceof ReturnError) return { success: false, error: error.message, code: error.code };
  const constraint = typeof error === "object" && error && "meta" in error && typeof error.meta === "object" && error.meta && "constraint" in error.meta ? String(error.meta.constraint) : "";
  if (constraint.includes("quantity") || constraint.includes("planned")) return { success: false, error: "The requested quantity exceeds the remaining eligible quantity.", code: "QUANTITY_CONFLICT" };
  console.error("Sale return operation failed.");
  return { success: false, error: fallback };
}

export async function getSaleReturnProgress(saleId: string, cancellationId: string, db: Pick<Prisma.TransactionClient, "sale"> = prisma) {
  if (!validId(saleId) || !validId(cancellationId)) return null;
  const sale = await db.sale.findUnique({
    where: { id: saleId },
    select: {
      id: true,
      items: {
        where: { effective: true },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        select: {
          id: true, productName: true, quantity: true,
          returnPlanItems: { where: { saleReturn: { cancellationId } }, select: { status: true, type: true, quantity: true } },
          returnReceiptItems: {
            where: { receipt: { saleReturn: { cancellationId }, finalizedAt: { not: null } } },
            select: {
              quantity: true,
              inspections: {
                where: { inspection: { finalizedAt: { not: null } } },
                select: { quantity: true },
              },
            },
          },
          returnDispositions: { where: { saleReturn: { cancellationId } }, select: { type: true, quantity: true, inventoryMovement: { select: { quantity: true } } } },
        },
      },
    },
  });
  if (!sale) return null;
  return sale.items.map((item) => calculateSaleReturnProgress({
    saleItemId: item.id,
    productName: item.productName,
    soldQuantity: item.quantity,
    plans: item.returnPlanItems,
    receivedQuantities: item.returnReceiptItems.map((receipt) => receipt.quantity),
    inspectedQuantities: item.returnReceiptItems.flatMap((receipt) => receipt.inspections).map((inspection) => inspection.quantity),
    dispositions: item.returnDispositions.map((entry) => ({ type: entry.type, quantity: entry.quantity, restoredQuantity: entry.inventoryMovement?.quantity ?? 0 })),
  }));
}
