"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth-guards";
import { authorizeCustomerMutation } from "@/lib/customer-admin-approval";
import {
  approveRetainedGoods,
  confirmReturnPlan,
  createDraftReturnPlan,
  createInspectedDisposition,
  recordReturnInspection,
  recordReturnReceipt,
  updateDraftReturnPlan,
  voidReturnPlan,
  type DispositionInput,
  type InspectionInput,
  type PlanInput,
  type PlanMutationInput,
  type ReceiptInput,
  type RetainedApprovalInput,
  type ReturnActor,
} from "@/lib/sale-return-management";
import { restoreSaleReturnInventory, type RestoreInventoryInput } from "@/lib/sale-inventory-restoration";

type DelegatedInput = { adminPassword?: string };

async function currentActor(): Promise<ReturnActor> {
  const session = await requireUser();
  return { actorId: session.user.id };
}

async function elevatedActor(password?: string): Promise<ReturnActor | null> {
  const session = await requireUser();
  const authorization = await authorizeCustomerMutation(session.user.id, password);
  return authorization
    ? { actorId: authorization.actorId, approvedById: authorization.approvedById }
    : null;
}

function refreshSale(saleId: string) {
  revalidatePath("/sales");
  revalidatePath(`/sales/${saleId}/cancel`);
}

export async function createDraftSaleReturnPlan(input: PlanInput) {
  const result = await createDraftReturnPlan(input, await currentActor());
  if (result.success) refreshSale(input.saleId);
  return result;
}

export async function updateDraftSaleReturnPlan(input: PlanMutationInput) {
  const result = await updateDraftReturnPlan(input, await currentActor());
  if (result.success) refreshSale(input.saleId);
  return result;
}

export async function confirmSaleReturnPlan(input: PlanMutationInput & DelegatedInput) {
  const actor = await elevatedActor(input.adminPassword);
  if (!actor) return { success: false as const, error: "Administrator authorization failed.", code: "AUTHORIZATION" };
  const result = await confirmReturnPlan(input, actor);
  if (result.success) refreshSale(input.saleId);
  return result;
}

export async function voidSaleReturnPlan(input: PlanMutationInput & DelegatedInput) {
  const actor = await elevatedActor(input.adminPassword);
  if (!actor) return { success: false as const, error: "Administrator authorization failed.", code: "AUTHORIZATION" };
  const result = await voidReturnPlan(input, actor);
  if (result.success) refreshSale(input.saleId);
  return result;
}

export async function recordSaleReturnReceipt(input: ReceiptInput) {
  const result = await recordReturnReceipt(input, await currentActor());
  if (result.success) refreshSale(input.saleId);
  return result;
}

export async function recordSaleReturnInspection(input: InspectionInput) {
  const result = await recordReturnInspection(input, await currentActor());
  if (result.success) refreshSale(input.saleId);
  return result;
}

export async function confirmInspectedSaleReturnDisposition(input: DispositionInput & DelegatedInput) {
  const actor = await elevatedActor(input.adminPassword);
  if (!actor) return { success: false as const, error: "Administrator authorization failed.", code: "AUTHORIZATION" };
  const result = await createInspectedDisposition(input, actor);
  if (result.success && result.dispositionId) refreshSale(input.saleId);
  return result;
}

export async function approveCustomerRetainedGoods(input: RetainedApprovalInput) {
  const session = await requireUser();
  if (session.user.role !== "ADMIN") return { success: false as const, error: "An active ADMIN must approve customer-retained goods.", code: "AUTHORIZATION" };
  const authorization = await authorizeCustomerMutation(session.user.id);
  if (!authorization || authorization.actorId !== authorization.approvedById) return { success: false as const, error: "An active ADMIN must approve customer-retained goods.", code: "AUTHORIZATION" };
  const result = await approveRetainedGoods(input, { actorId: authorization.actorId, approvedById: authorization.approvedById });
  if (result.success) refreshSale(input.saleId);
  return result;
}

export async function restoreSaleReturnStock(input: RestoreInventoryInput & DelegatedInput) {
  const actor = await elevatedActor(input.adminPassword);
  if (!actor) return { success: false as const, error: "Administrator authorization failed.", code: "AUTHORIZATION" };
  const result = await restoreSaleReturnInventory(input, actor);
  if (result.success) refreshSale(input.saleId);
  return result;
}
