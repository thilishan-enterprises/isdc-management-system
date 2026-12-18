"use server";

import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth-guards";
import { authorizeCustomerMutation } from "@/lib/customer-admin-approval";
import { acquireSaleLifecycleLock } from "@/lib/sale-lifecycle-lock";
import {
  ACTIVE_CANCELLATION_STATUSES,
  assertSaleFinancialMutationAllowed,
  isCancellationEligibleSaleStatus,
  isSafeToAbandonCancellation,
  normalizeCancellationReason,
} from "@/lib/sale-cancellation";
import {
  hasSaleMetadataCorrection,
  hasSaleMetadataChanged,
  validateSaleMetadataEdit,
  type SaleMetadataEditInput,
} from "./_lib/sale-edit";
import {
  approveCustomerRetainedGoods as approveCustomerRetainedGoodsAction,
  restoreSaleReturnStock as restoreSaleReturnStockAction,
  confirmInspectedSaleReturnDisposition as confirmInspectedSaleReturnDispositionAction,
  confirmSaleReturnPlan as confirmSaleReturnPlanAction,
  createDraftSaleReturnPlan as createDraftSaleReturnPlanAction,
  recordSaleReturnInspection as recordSaleReturnInspectionAction,
  recordSaleReturnReceipt as recordSaleReturnReceiptAction,
  updateDraftSaleReturnPlan as updateDraftSaleReturnPlanAction,
  voidSaleReturnPlan as voidSaleReturnPlanAction,
} from "./return-actions";
import { applySaleCorrection as applySaleCorrectionService, reviewSaleCorrection as reviewSaleCorrectionService } from "@/lib/sale-correction-management";
import { collectionAreaIdentity, normalizeCollectionArea } from "@/lib/collection-area";
import { validateCustomerContact } from "@/lib/customer-contact";
import { customerPhoneOwnershipWhere } from "@/lib/customer-ownership";

export async function createDraftSaleReturnPlan(input: Parameters<typeof createDraftSaleReturnPlanAction>[0]) { return createDraftSaleReturnPlanAction(input); }
export async function updateDraftSaleReturnPlan(input: Parameters<typeof updateDraftSaleReturnPlanAction>[0]) { return updateDraftSaleReturnPlanAction(input); }
export async function confirmSaleReturnPlan(input: Parameters<typeof confirmSaleReturnPlanAction>[0]) { return confirmSaleReturnPlanAction(input); }
export async function voidSaleReturnPlan(input: Parameters<typeof voidSaleReturnPlanAction>[0]) { return voidSaleReturnPlanAction(input); }
export async function recordSaleReturnReceipt(input: Parameters<typeof recordSaleReturnReceiptAction>[0]) { return recordSaleReturnReceiptAction(input); }
export async function recordSaleReturnInspection(input: Parameters<typeof recordSaleReturnInspectionAction>[0]) { return recordSaleReturnInspectionAction(input); }
export async function confirmInspectedSaleReturnDisposition(input: Parameters<typeof confirmInspectedSaleReturnDispositionAction>[0]) { return confirmInspectedSaleReturnDispositionAction(input); }
export async function approveCustomerRetainedGoods(input: Parameters<typeof approveCustomerRetainedGoodsAction>[0]) { return approveCustomerRetainedGoodsAction(input); }
export async function restoreSaleReturnStock(input: Parameters<typeof restoreSaleReturnStockAction>[0]) { return restoreSaleReturnStockAction(input); }

export type SaleMetadataEditResult = {
  success: boolean;
  changed?: boolean;
  error?: string;
};

export async function updateSaleMetadata(
  input: SaleMetadataEditInput,
): Promise<SaleMetadataEditResult> {
  const session = await requireUser();
  const validated = validateSaleMetadataEdit(input);
  if (!validated.success) return validated;

  const authorization = await authorizeCustomerMutation(
    session.user.id,
    validated.data.adminPassword,
  );
  if (!authorization) {
    return { success: false, error: "Administrator authorization failed." };
  }

  try {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        return await prisma.$transaction(
          async (tx) => {
            await acquireSaleLifecycleLock(tx, validated.data.id);
            if (validated.data.billNumber) {
              await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtext('sale-normalized-bill'), hashtext(${validated.data.billNumber.trim()}))`;
            }
            const existing = await tx.sale.findUnique({
              where: { id: validated.data.id },
              select: {
                id: true,
                status: true,
                billNumber: true,
                notes: true,
                salesEmployeeId: true,
                updatedAt: true,
                salesEmployee: { select: { fullName: true } },
                customer: { select: { id: true, fullName: true, nic: true, mobile: true, additionalMobile: true, address: true, area: true, guarantorDetails: true } },
                customerSnapshot: { select: { id: true, fullName: true, nic: true, mobile: true, additionalMobile: true, address: true, area: true, guarantorDetails: true } },
              },
            });
            if (!existing) {
              return { success: false, error: "Sale not found." };
            }
            if (existing.status !== "ACTIVE" && existing.status !== "PAID") {
              return {
                success: false,
                error: "Cancelled or written-off sales cannot be edited.",
              };
            }
            try {
              await assertSaleFinancialMutationAllowed(tx, existing.id);
            } catch (error) {
              if (error instanceof Error && error.message === "SALE_CANCELLATION_ACTIVE") {
                return {
                  success: false,
                  error: "Sale metadata cannot be edited while cancellation is in progress.",
                };
              }
              throw error;
            }
            if (
              existing.updatedAt.getTime() !==
              validated.data.originalUpdatedAt.getTime()
            ) {
              return {
                success: false,
                error:
                  "This sale was modified by another user. Reload it before saving.",
              };
            }

            if (existing.status === "PAID" && validated.data.billNumber !== undefined && validated.data.billNumber !== existing.billNumber) {
              return { success: false, error: "Bill numbers on paid sales cannot be changed because they are historical payment references." };
            }

            if ((validated.data.salesEmployeeId || null) !== existing.salesEmployeeId) {
              return {
                success: false,
                error: "Salesperson changes require a financial correction that reconciles commission entitlement. This change was not applied.",
              };
            }

            let nextEmployee: { id: string; fullName: string } | null = null;
            if (validated.data.salesEmployeeId) {
              nextEmployee =
                validated.data.salesEmployeeId === existing.salesEmployeeId &&
                existing.salesEmployee
                  ? {
                      id: existing.salesEmployeeId,
                      fullName: existing.salesEmployee.fullName,
                    }
                  : await tx.employee.findFirst({
                      where: {
                        id: validated.data.salesEmployeeId,
                        isActive: true,
                      },
                      select: { id: true, fullName: true },
                    });
              if (!nextEmployee) {
                return {
                  success: false,
                  error: "Select an active salesperson.",
                };
              }
            }

            const nextNotes = validated.data.notes || null;
            const nextEmployeeId = nextEmployee?.id ?? null;
            const nextBillNumber = validated.data.billNumber ?? existing.billNumber;
            const storedArea = existing.customerSnapshot
              ? existing.customerSnapshot.area
              : existing.customer.area;
            const requestedArea = validated.data.collectionArea !== undefined
              ? normalizeCollectionArea(validated.data.collectionArea) || null
              : storedArea;
            const nextArea = storedArea && requestedArea &&
                collectionAreaIdentity(storedArea) === collectionAreaIdentity(requestedArea)
              ? storedArea
              : requestedArea;
            const nextGuarantor = validated.data.guarantorDetails !== undefined
              ? validated.data.guarantorDetails || null
              : existing.customerSnapshot
                ? existing.customerSnapshot.guarantorDetails
                : existing.customer.guarantorDetails;
            const currentCustomerDetails = existing.customerSnapshot ?? existing.customer;
            const nextCustomerDetails = {
              fullName: validated.data.customerFullName ?? currentCustomerDetails.fullName,
              nic: validated.data.customerNic ?? currentCustomerDetails.nic,
              mobile: validated.data.customerMobile ?? currentCustomerDetails.mobile,
              additionalMobile: validated.data.customerAdditionalMobile !== undefined
                ? validated.data.customerAdditionalMobile || null
                : currentCustomerDetails.additionalMobile,
              address: validated.data.customerAddress ?? currentCustomerDetails.address,
            };
            const contactValidation = validateCustomerContact({ ...nextCustomerDetails, additionalMobile: nextCustomerDetails.additionalMobile ?? "" });
            const nicChanged = currentCustomerDetails.nic !== nextCustomerDetails.nic;
            const mobileChanged = currentCustomerDetails.mobile !== nextCustomerDetails.mobile;
            const additionalMobileChanged = currentCustomerDetails.additionalMobile !== nextCustomerDetails.additionalMobile;
            if ((nicChanged && contactValidation.nicError) ||
                (mobileChanged && contactValidation.mobileError) ||
                (additionalMobileChanged && contactValidation.additionalMobileError) ||
                ((mobileChanged || additionalMobileChanged) && nextCustomerDetails.additionalMobile === nextCustomerDetails.mobile && Boolean(nextCustomerDetails.additionalMobile))) {
              return { success: false, error: contactValidation.nicError ?? contactValidation.mobileError ?? contactValidation.additionalMobileError ?? "Primary and additional mobile numbers must be different." };
            }
            const currentMetadata = {
              billNumber: existing.billNumber,
              collectionArea: storedArea,
              guarantorDetails: existing.customerSnapshot
                ? existing.customerSnapshot.guarantorDetails
                : existing.customer.guarantorDetails,
              notes: existing.notes,
              salesEmployeeId: existing.salesEmployeeId,
              customerFullName: currentCustomerDetails.fullName,
              customerNic: currentCustomerDetails.nic,
              customerMobile: currentCustomerDetails.mobile,
              customerAdditionalMobile: currentCustomerDetails.additionalMobile,
              customerAddress: currentCustomerDetails.address,
            };
            const nextMetadata = {
              billNumber: nextBillNumber,
              collectionArea: nextArea,
              guarantorDetails: nextGuarantor,
              notes: nextNotes,
              salesEmployeeId: nextEmployeeId,
              customerFullName: nextCustomerDetails.fullName,
              customerNic: nextCustomerDetails.nic,
              customerMobile: nextCustomerDetails.mobile,
              customerAdditionalMobile: nextCustomerDetails.additionalMobile,
              customerAddress: nextCustomerDetails.address,
            };
            const personalDetailsChanged = currentMetadata.customerFullName !== nextCustomerDetails.fullName || currentMetadata.customerNic !== nextCustomerDetails.nic ||
              currentMetadata.customerMobile !== nextCustomerDetails.mobile || currentMetadata.customerAdditionalMobile !== nextCustomerDetails.additionalMobile ||
              currentMetadata.customerAddress !== nextCustomerDetails.address;
            const saleCustomerMetadataChanged = currentMetadata.collectionArea !== nextArea || currentMetadata.guarantorDetails !== nextGuarantor;
            const updateCustomerProfile = validated.data.customerProfileChoice === "profile" && personalDetailsChanged;
            const profile = updateCustomerProfile && existing.customer ? await tx.customer.findUnique({ where: { id: existing.customer.id }, select: { id: true, fullName: true, nic: true, mobile: true, additionalMobile: true, address: true, area: true, guarantorDetails: true, notes: true, updatedAt: true } }) : null;
            if (updateCustomerProfile && (!existing.customer || !profile)) return { success: false, error: "The linked customer profile is no longer available." };
            if (updateCustomerProfile && (!validated.data.expectedCustomerUpdatedAt || profile?.updatedAt.getTime() !== validated.data.expectedCustomerUpdatedAt.getTime())) {
              return { success: false, error: "The customer profile changed since this form was opened. Reload and review the latest details." };
            }
            if (updateCustomerProfile && (nextCustomerDetails.address.length < 3 || nextCustomerDetails.address.length > 500)) {
              return { success: false, error: "Customer profile addresses must be between 3 and 500 characters." };
            }
            const correctionChanged = hasSaleMetadataCorrection(currentMetadata, nextMetadata);
            if (correctionChanged && (validated.data.correctionReason?.trim().length ?? 0) < 5) {
              return { success: false, error: "Enter a correction reason of at least 5 characters." };
            }
            if (!hasSaleMetadataChanged(currentMetadata, nextMetadata)) {
              return { success: true, changed: false };
            }

            if (nextBillNumber !== existing.billNumber) {
              const duplicate = await tx.sale.findFirst({
                where: { id: { not: existing.id }, billNumber: nextBillNumber },
                select: { id: true },
              });
              if (duplicate) return { success: false, error: "That bill number is already registered." };
            }

            const updated = await tx.sale.updateMany({
              where: {
                id: existing.id,
                updatedAt: validated.data.originalUpdatedAt,
                status: { in: ["ACTIVE", "PAID"] },
              },
              data: {
                billNumber: nextBillNumber,
                notes: nextNotes,
                salesEmployeeId: nextEmployeeId,
              },
            });
            if (updated.count !== 1) {
              return {
                success: false,
                error:
                  "This sale was modified by another user. Reload it before saving.",
              };
            }

            const customerSnapshotChanged = !existing.customerSnapshot && (personalDetailsChanged || saleCustomerMetadataChanged) || existing.customerSnapshot && (
              currentMetadata.customerFullName !== nextCustomerDetails.fullName ||
              currentMetadata.customerNic !== nextCustomerDetails.nic ||
              currentMetadata.customerMobile !== nextCustomerDetails.mobile ||
              currentMetadata.customerAdditionalMobile !== nextCustomerDetails.additionalMobile ||
              currentMetadata.customerAddress !== nextCustomerDetails.address ||
              currentMetadata.collectionArea !== nextArea ||
              currentMetadata.guarantorDetails !== nextGuarantor
            );
            if (customerSnapshotChanged && !existing.customerSnapshot) {
              await tx.saleCustomerSnapshot.create({ data: { saleId: existing.id, ...nextCustomerDetails, area: nextArea, guarantorDetails: nextGuarantor } });
            } else if (customerSnapshotChanged && existing.customerSnapshot) {
              const snapshotUpdated = await tx.saleCustomerSnapshot.updateMany({
                where: { id: existing.customerSnapshot.id, saleId: existing.id },
                data: { ...nextCustomerDetails, area: nextArea, guarantorDetails: nextGuarantor },
              });
              if (snapshotUpdated.count !== 1) return { success: false, error: "Sale-time customer details changed concurrently. Reload and try again." };
            }
            if (updateCustomerProfile) {
              if (!profile) return { success: false, error: "The linked customer profile is no longer available." };
              const [nicOwner, phoneOwner] = await Promise.all([
                tx.customer.findFirst({ where: { id: { not: profile.id }, nic: nextCustomerDetails.nic }, select: { id: true } }),
                tx.customerPhone.findFirst({ where: customerPhoneOwnershipWhere([nextCustomerDetails.mobile, nextCustomerDetails.additionalMobile ?? ""], profile.id), select: { id: true } }),
              ]);
              if (nicOwner || phoneOwner) return { success: false, error: "The updated NIC or mobile number already belongs to another customer." };
              const updatedCustomer = await tx.customer.updateMany({
                where: { id: profile.id, updatedAt: profile.updatedAt },
                data: { ...nextCustomerDetails },
              });
              if (updatedCustomer.count !== 1) return { success: false, error: "The customer profile changed during this update. Reload and try again." };
              if (profile.mobile !== nextCustomerDetails.mobile) await tx.customerPhone.upsert({ where: { customerId_type: { customerId: profile.id, type: "PRIMARY" } }, create: { customerId: profile.id, type: "PRIMARY", normalizedPhone: nextCustomerDetails.mobile }, update: { normalizedPhone: nextCustomerDetails.mobile } });
              if (profile.additionalMobile !== nextCustomerDetails.additionalMobile) {
                if (nextCustomerDetails.additionalMobile) await tx.customerPhone.upsert({ where: { customerId_type: { customerId: profile.id, type: "ADDITIONAL" }, }, create: { customerId: profile.id, type: "ADDITIONAL", normalizedPhone: nextCustomerDetails.additionalMobile }, update: { normalizedPhone: nextCustomerDetails.additionalMobile } });
                else await tx.customerPhone.deleteMany({ where: { customerId: profile.id, type: "ADDITIONAL" } });
              }
              await tx.auditLog.create({ data: {
                userId: authorization.actorId, action: "CUSTOMER_UPDATED", entityType: "Customer", entityId: profile.id,
                reason: validated.data.correctionReason || "Customer profile updated from the sale editing workflow",
                beforeData: { fullName: profile.fullName, nic: profile.nic, mobile: profile.mobile, additionalMobile: profile.additionalMobile, address: profile.address },
                afterData: { fullName: nextCustomerDetails.fullName, nic: nextCustomerDetails.nic, mobile: nextCustomerDetails.mobile, additionalMobile: nextCustomerDetails.additionalMobile, address: nextCustomerDetails.address, sourceSaleId: existing.id, approvedByUserId: authorization.approvedById },
              } });
            }
            if (nextArea && currentMetadata.collectionArea !== nextArea) {
              const normalizedArea = collectionAreaIdentity(nextArea);
              await tx.collectionArea.upsert({
                where: { normalizedName: normalizedArea },
                create: { name: nextArea, normalizedName: normalizedArea },
                update: {},
              });
            }

            await tx.auditLog.create({
              data: {
                userId: authorization.actorId,
                action: "SALE_UPDATED",
                entityType: "Sale",
                entityId: existing.id,
                reason: validated.data.correctionReason || (authorization.actorId === authorization.approvedById
                  ? "Sale metadata updated by administrator"
                  : "Sale metadata updated with administrator authorization"),
                beforeData: {
                  billNumber: existing.billNumber,
                  notes: existing.notes,
                  salesEmployeeId: existing.salesEmployeeId,
                  salesEmployeeName: existing.salesEmployee?.fullName ?? null,
                  collectionArea: currentMetadata.collectionArea,
                  guarantorDetails: currentMetadata.guarantorDetails,
                  customerDetails: {
                    fullName: currentMetadata.customerFullName,
                    nic: currentMetadata.customerNic,
                    mobile: currentMetadata.customerMobile,
                    additionalMobile: currentMetadata.customerAdditionalMobile,
                    address: currentMetadata.customerAddress,
                  },
                },
                afterData: {
                  billNumber: nextBillNumber,
                  notes: nextNotes,
                  salesEmployeeId: nextEmployeeId,
                  salesEmployeeName: nextEmployee?.fullName ?? null,
                  collectionArea: nextArea,
                  guarantorDetails: nextGuarantor,
                  customerDetails: nextCustomerDetails,
                  correctionReason: validated.data.correctionReason || null,
                  approvedByUserId: authorization.approvedById,
                },
              },
            });

            return { success: true, changed: true };
          },
          {
            isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
            maxWait: 5000,
            timeout: 15000,
          },
        );
      } catch (error) {
        if (
          typeof error === "object" &&
          error !== null &&
          "code" in error &&
          error.code === "P2034" &&
          attempt < 2
        ) {
          continue;
        }
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
          return { success: false, error: "That bill number is already registered." };
        }
        throw error;
      }
    }
  } catch {
    console.error("Sale metadata update failed.");
  }

  return {
    success: false,
    error: "Unable to update the sale. Please try again.",
  };
}

export async function reviewSaleFinancialCorrection(input: unknown) {
  const session = await requireUser();
  if (session.user.role !== "ADMIN") return { success: false as const, error: "Active administrator access is required." };
  return reviewSaleCorrectionService(session.user.id, input);
}

export async function applySaleFinancialCorrection(input: unknown, stateDigest: unknown, payloadDigest: unknown) {
  const session = await requireUser();
  if (session.user.role !== "ADMIN") return { success: false as const, error: "Active administrator access is required." };
  const result = await applySaleCorrectionService(session.user.id, input, stateDigest, payloadDigest);
  if (result.success) {
    const { revalidatePath } = await import("next/cache");
    revalidatePath(`/sales/${(input as { saleId?: string })?.saleId ?? ""}`);
    revalidatePath("/sales");
    revalidatePath("/collections");
  }
  return result;
}

type CancellationActionResult = {
  success: boolean;
  error?: string;
  cancellationId?: string;
  status?: string;
};

type RequestCancellationInput = {
  saleId: string;
  reason: string;
  originalUpdatedAt: string;
  adminPassword?: string;
};

type TransitionCancellationInput = {
  saleId: string;
  cancellationId: string;
  reason?: string;
  originalUpdatedAt: string;
  adminPassword?: string;
};

function validIdentifier(value: unknown) {
  return typeof value === "string" && value.length > 0 && value.length <= 100;
}

function parseExpectedDate(value: unknown) {
  if (typeof value !== "string") return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) || date.toISOString() !== value ? null : date;
}

async function runCancellationTransaction<T>(
  operation: (tx: Prisma.TransactionClient) => Promise<T>,
) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return await prisma.$transaction(operation, {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
        maxWait: 5_000,
        timeout: 15_000,
      });
    } catch (error) {
      if (
        typeof error === "object" &&
        error !== null &&
        "code" in error &&
        error.code === "P2034" &&
        attempt < 2
      ) continue;
      throw error;
    }
  }
  throw new Error("SALE_CANCELLATION_RETRY_EXHAUSTED");
}

async function grossReceived(tx: Prisma.TransactionClient, saleId: string, advance: Prisma.Decimal) {
  const payments = await tx.payment.aggregate({
    where: { saleId, status: "POSTED" },
    _sum: { amount: true },
  });
  return advance.plus(payments._sum.amount ?? 0);
}

export async function requestSaleCancellation(
  input: RequestCancellationInput,
): Promise<CancellationActionResult> {
  const session = await requireUser();
  const reason = normalizeCancellationReason(input.reason);
  const expected = parseExpectedDate(input.originalUpdatedAt);
  if (!validIdentifier(input.saleId) || !reason || !expected) {
    return { success: false, error: "Enter a valid cancellation reason and reload the sale." };
  }
  const authorization = await authorizeCustomerMutation(session.user.id, input.adminPassword);
  if (!authorization) return { success: false, error: "Administrator authorization failed." };

  try {
    return await runCancellationTransaction(async (tx) => {
      await acquireSaleLifecycleLock(tx, input.saleId);
      const sale = await tx.sale.findUnique({
        where: { id: input.saleId },
        select: { id: true, status: true, updatedAt: true, advancePayment: true },
      });
      if (!sale) return { success: false, error: "Sale not found." };
      if (!isCancellationEligibleSaleStatus(sale.status)) {
        return { success: false, error: "Cancelled or written-off sales cannot be requested for cancellation." };
      }
      if (sale.updatedAt.getTime() !== expected.getTime()) {
        return { success: false, error: "This sale changed after the page was opened. Reload and review it." };
      }
      const active = await tx.saleCancellation.findFirst({
        where: { saleId: sale.id, status: { in: [...ACTIVE_CANCELLATION_STATUSES] } },
        select: { id: true },
      });
      if (active) return { success: false, error: "An active cancellation request already exists for this sale." };
      const gross = await grossReceived(tx, sale.id, sale.advancePayment);
      const cancellation = await tx.saleCancellation.create({
        data: {
          saleId: sale.id,
          reason,
          requestedByUserId: authorization.actorId,
          originalSaleStatus: sale.status,
          originalSaleUpdatedAt: sale.updatedAt,
          grossReceivedSnapshot: gross,
        },
        select: { id: true, status: true },
      });
      await tx.auditLog.create({
        data: {
          userId: authorization.actorId,
          action: "SALE_CANCELLATION_REQUESTED",
          entityType: "SaleCancellation",
          entityId: cancellation.id,
          reason,
          beforeData: { saleId: sale.id, workflowState: null, saleStatus: sale.status },
          afterData: {
            saleId: sale.id,
            workflowState: cancellation.status,
            approvedByUserId: authorization.approvedById,
            grossReceivedSnapshot: gross.toFixed(2),
          },
        },
      });
      return { success: true, cancellationId: cancellation.id, status: cancellation.status };
    });
  } catch {
    console.error("Sale cancellation request failed.");
    return { success: false, error: "Unable to request cancellation. Please try again." };
  }
}

async function requireAdminActor() {
  const session = await requireUser();
  if (session.user.role !== "ADMIN") return null;
  return authorizeCustomerMutation(session.user.id);
}

export async function approveSaleCancellation(
  input: TransitionCancellationInput,
): Promise<CancellationActionResult> {
  const authorization = await requireAdminActor();
  const expected = parseExpectedDate(input.originalUpdatedAt);
  if (!authorization) return { success: false, error: "Active administrator access is required." };
  if (!validIdentifier(input.saleId) || !validIdentifier(input.cancellationId) || !expected) {
    return { success: false, error: "Reload the cancellation request." };
  }
  try {
    return await runCancellationTransaction(async (tx) => {
      await acquireSaleLifecycleLock(tx, input.saleId);
      const cancellation = await tx.saleCancellation.findFirst({
        where: { id: input.cancellationId, saleId: input.saleId },
        select: { id: true, status: true, updatedAt: true },
      });
      if (!cancellation || cancellation.status !== "REQUESTED") {
        return { success: false, error: "Only a current requested cancellation can be approved." };
      }
      if (cancellation.updatedAt.getTime() !== expected.getTime()) {
        return { success: false, error: "This request changed after the page was opened. Reload it." };
      }
      const now = new Date();
      await tx.saleCancellation.update({
        where: { id: cancellation.id },
        data: { status: "APPROVED", approvedByUserId: authorization.approvedById, approvedAt: now },
      });
      await tx.auditLog.create({
        data: {
          userId: authorization.actorId,
          action: "SALE_CANCELLATION_APPROVED",
          entityType: "SaleCancellation",
          entityId: cancellation.id,
          reason: "Cancellation request approved by administrator",
          beforeData: { saleId: input.saleId, workflowState: cancellation.status },
          afterData: { saleId: input.saleId, workflowState: "APPROVED", approvedByUserId: authorization.approvedById },
        },
      });
      return { success: true, cancellationId: cancellation.id, status: "APPROVED" };
    });
  } catch {
    console.error("Sale cancellation approval failed.");
    return { success: false, error: "Unable to approve cancellation. Please try again." };
  }
}

export async function beginSaleCancellationSettlement(
  input: TransitionCancellationInput,
): Promise<CancellationActionResult> {
  const authorization = await requireAdminActor();
  const expected = parseExpectedDate(input.originalUpdatedAt);
  if (!authorization) return { success: false, error: "Active administrator access is required." };
  if (!validIdentifier(input.saleId) || !validIdentifier(input.cancellationId) || !expected) {
    return { success: false, error: "Reload the cancellation request." };
  }
  try {
    return await runCancellationTransaction(async (tx) => {
      await acquireSaleLifecycleLock(tx, input.saleId);
      const cancellation = await tx.saleCancellation.findFirst({
        where: { id: input.cancellationId, saleId: input.saleId },
        select: { id: true, status: true, updatedAt: true, grossReceivedSnapshot: true, settlement: { select: { id: true } } },
      });
      if (!cancellation || cancellation.status !== "APPROVED" || cancellation.updatedAt.getTime() !== expected.getTime()) {
        return { success: false, error: "Reload the approved cancellation before continuing." };
      }
      if (cancellation.settlement) return { success: false, error: "Settlement planning already exists." };
      await tx.saleCancellationSettlement.create({
        data: { cancellationId: cancellation.id, grossReceived: cancellation.grossReceivedSnapshot },
      });
      await tx.saleCancellation.update({ where: { id: cancellation.id }, data: { status: "SETTLEMENT_PENDING" } });
      await tx.auditLog.create({
        data: {
          userId: authorization.actorId,
          action: "SALE_CANCELLATION_SETTLEMENT_PENDING",
          entityType: "SaleCancellation",
          entityId: cancellation.id,
          reason: "Settlement planning opened; no refund or return was performed",
          beforeData: { saleId: input.saleId, workflowState: "APPROVED" },
          afterData: { saleId: input.saleId, workflowState: "SETTLEMENT_PENDING" },
        },
      });
      return { success: true, cancellationId: cancellation.id, status: "SETTLEMENT_PENDING" };
    });
  } catch {
    console.error("Sale cancellation settlement preparation failed.");
    return { success: false, error: "Unable to prepare settlement. Please try again." };
  }
}

export async function rejectSaleCancellation(
  input: TransitionCancellationInput,
): Promise<CancellationActionResult> {
  const authorization = await requireAdminActor();
  const reason = normalizeCancellationReason(input.reason);
  const expected = parseExpectedDate(input.originalUpdatedAt);
  if (!authorization) return { success: false, error: "Active administrator access is required." };
  if (!validIdentifier(input.saleId) || !validIdentifier(input.cancellationId) || !reason || !expected) {
    return { success: false, error: "Enter a rejection reason and reload the request." };
  }
  try {
    return await runCancellationTransaction(async (tx) => {
      await acquireSaleLifecycleLock(tx, input.saleId);
      const cancellation = await tx.saleCancellation.findFirst({ where: { id: input.cancellationId, saleId: input.saleId }, select: { id: true, status: true, updatedAt: true } });
      if (!cancellation || cancellation.status !== "REQUESTED" || cancellation.updatedAt.getTime() !== expected.getTime()) {
        return { success: false, error: "Reload the current requested cancellation." };
      }
      const now = new Date();
      await tx.saleCancellation.update({ where: { id: cancellation.id }, data: { status: "REJECTED", rejectedByUserId: authorization.actorId, rejectedAt: now, rejectionReason: reason } });
      await tx.auditLog.create({ data: { userId: authorization.actorId, action: "SALE_CANCELLATION_REJECTED", entityType: "SaleCancellation", entityId: cancellation.id, reason, beforeData: { saleId: input.saleId, workflowState: "REQUESTED" }, afterData: { saleId: input.saleId, workflowState: "REJECTED" } } });
      return { success: true, cancellationId: cancellation.id, status: "REJECTED" };
    });
  } catch {
    console.error("Sale cancellation rejection failed.");
    return { success: false, error: "Unable to reject cancellation. Please try again." };
  }
}

export async function abandonSaleCancellation(
  input: TransitionCancellationInput,
): Promise<CancellationActionResult> {
  const session = await requireUser();
  const authorization = await authorizeCustomerMutation(session.user.id, input.adminPassword);
  const reason = normalizeCancellationReason(input.reason);
  const expected = parseExpectedDate(input.originalUpdatedAt);
  if (!authorization) return { success: false, error: "Administrator authorization failed." };
  if (!validIdentifier(input.saleId) || !validIdentifier(input.cancellationId) || !reason || !expected) {
    return { success: false, error: "Enter an abandonment reason and reload the request." };
  }
  try {
    return await runCancellationTransaction(async (tx) => {
      await acquireSaleLifecycleLock(tx, input.saleId);
      const cancellation = await tx.saleCancellation.findFirst({
        where: { id: input.cancellationId, saleId: input.saleId },
        select: {
          id: true, status: true, updatedAt: true,
          settlement: { select: { refunds: { select: { id: true }, take: 1 } } },
          productReturn: { select: {
            dispositions: { select: { id: true }, take: 1 },
            planItems: { where: { status: "CONFIRMED" }, select: { id: true }, take: 1 },
            receipts: { where: { finalizedAt: { not: null } }, select: { id: true }, take: 1 },
            inspections: { where: { finalizedAt: { not: null } }, select: { id: true }, take: 1 },
          } },
        },
      });
      if (!cancellation || !["REQUESTED", "APPROVED"].includes(cancellation.status) || cancellation.updatedAt.getTime() !== expected.getTime()) {
        return { success: false, error: "This cancellation can no longer be abandoned. Reload it." };
      }
      const restorativeMovementCount = await tx.inventoryMovement.count({
        where: { saleId: input.saleId, direction: "IN" },
      });
      if (!isSafeToAbandonCancellation({
        settlement: cancellation.settlement,
        productReturn: cancellation.productReturn ? {
          dispositions: cancellation.productReturn.dispositions,
          confirmedPlans: cancellation.productReturn.planItems,
          receipts: cancellation.productReturn.receipts,
          inspections: cancellation.productReturn.inspections,
        } : null,
        restorativeMovementCount,
      })) {
        return { success: false, error: "This cancellation has irreversible financial or inventory activity." };
      }
      const now = new Date();
      await tx.saleCancellation.update({ where: { id: cancellation.id }, data: { status: "ABANDONED", abandonedByUserId: authorization.actorId, abandonedAt: now, abandonmentReason: reason } });
      await tx.auditLog.create({ data: { userId: authorization.actorId, action: "SALE_CANCELLATION_ABANDONED", entityType: "SaleCancellation", entityId: cancellation.id, reason, beforeData: { saleId: input.saleId, workflowState: cancellation.status }, afterData: { saleId: input.saleId, workflowState: "ABANDONED", approvedByUserId: authorization.approvedById } } });
      return { success: true, cancellationId: cancellation.id, status: "ABANDONED" };
    });
  } catch {
    console.error("Sale cancellation abandonment failed.");
    return { success: false, error: "Unable to abandon cancellation. Please try again." };
  }
}
