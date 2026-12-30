"use server";

import { createHash } from "node:crypto";
import { Prisma } from "@/generated/prisma/client";
import { z } from "zod";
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
import { applySaleCorrection as applySaleCorrectionService, applySaleCorrectionInTransaction, reviewSaleCorrection as reviewSaleCorrectionService } from "@/lib/sale-correction-management";
import { applySalePaymentCorrectionInTransaction, type SalePaymentCorrectionCommand } from "@/lib/sale-payment-correction";
import { validateSalePaymentCorrectionCommand } from "@/lib/sale-payment-correction-core";
import { lockSaleVehicleOperation, mutateSaleVehicleAssociation, appendSaleVehicleCorrectionEvent } from "@/lib/sale-vehicle-management";
import { saleVehicleWritesEnabled } from "@/lib/sale-registration-idempotency";
import { collectionAreaIdentity, normalizeCollectionArea } from "@/lib/collection-area";
import { collectionDate, collectionDay } from "@/lib/collection-money";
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
  if (process.env.SALE_EDIT_WRITES_ENABLED !== "true") return { success: false, error: "Unified sale editing is unavailable until runtime acceptance is complete." };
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
            if (correctionChanged && (validated.data.correctionReason?.trim().length ?? 0) < 1) {
              return { success: false, error: "Enter a correction reason." };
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
                reason: validated.data.correctionReason || null,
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
                reason: validated.data.correctionReason || null,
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
  if (process.env.SALE_EDIT_WRITES_ENABLED !== "true") return { success: false as const, error: "Unified sale editing is unavailable until runtime acceptance is complete." };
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

type UnifiedSaleEditInput = {
  requestKey: string;
  saleDate: string;
  evidenceVerified: boolean;
  metadata: SaleMetadataEditInput;
  correction?: { draft: unknown; stateDigest: string; payloadDigest: string };
  vehicleChange?: { operationKey: string; expectedVersion: number; requestedVehicleId: string; reason: string };
  paymentCorrections: SalePaymentCorrectionCommand[];
};
type ValidatedSaleMetadataEdit = Extract<ReturnType<typeof validateSaleMetadataEdit>, { success: true }>["data"];

const saleEditRequestKeyPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const saleEditDigest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

function validSaleEditInput(value: unknown): value is UnifiedSaleEditInput {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const input = value as Partial<UnifiedSaleEditInput>;
  if (!saleEditRequestKeyPattern.test(input.requestKey ?? "") || typeof input.saleDate !== "string" || !collectionDate(input.saleDate) ||
      input.saleDate > collectionDay() || typeof input.evidenceVerified !== "boolean" || !Array.isArray(input.paymentCorrections) || input.paymentCorrections.length > 20) return false;
  if (input.correction && (typeof input.correction !== "object" || typeof input.correction.stateDigest !== "string" ||
      typeof input.correction.payloadDigest !== "string")) return false;
  if (input.vehicleChange && (typeof input.vehicleChange !== "object" || !saleEditRequestKeyPattern.test(input.vehicleChange.operationKey) ||
      !Number.isSafeInteger(input.vehicleChange.expectedVersion) || input.vehicleChange.expectedVersion < 1 ||
      typeof input.vehicleChange.requestedVehicleId !== "string" || !input.vehicleChange.requestedVehicleId || input.vehicleChange.requestedVehicleId.length > 150 ||
      typeof input.vehicleChange.reason !== "string" || input.vehicleChange.reason.trim().length < 1 || input.vehicleChange.reason.trim().length > 500)) return false;
  const keys = new Set<string>();
  const paymentIds = new Set<string>();
  for (const command of input.paymentCorrections) {
    if (!validateSalePaymentCorrectionCommand(command) || command.saleId !== input.metadata?.id || keys.has(command.requestKey) || command.requestKey === input.requestKey) return false;
    if (command.kind === "REPLACE_PAYMENT" || command.kind === "REVERSE_PAYMENT") {
      if (paymentIds.has(command.paymentId)) return false;
      paymentIds.add(command.paymentId);
    }
    keys.add(command.requestKey);
  }
  if (!input.metadata || typeof input.metadata !== "object") return false;
  return true;
}

async function applyUnifiedMetadataInTransaction(tx: Prisma.TransactionClient, input: {
  metadata: ValidatedSaleMetadataEdit;
  saleDate: string;
  actorId: string;
  approvedById: string;
  correctionId: string;
  originalSaleDate: Date;
  saleVehicleOperationKey: string;
}) {
  const { metadata, actorId, approvedById, correctionId } = input;
  await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtext('sale-normalized-bill'), hashtext(${metadata.billNumber ?? metadata.id}))`;
  const existing = await tx.sale.findUnique({ where: { id: metadata.id }, select: {
    id: true, status: true, billNumber: true, notes: true, salesEmployeeId: true, saleDate: true, updatedAt: true,
    customer: { select: { id: true, fullName: true, nic: true, mobile: true, additionalMobile: true, address: true, area: true, guarantorDetails: true } },
    customerSnapshot: { select: { id: true, fullName: true, nic: true, mobile: true, additionalMobile: true, address: true, area: true, guarantorDetails: true } },
  } });
  if (!existing) throw new Error("Sale not found.");
  if (existing.status !== "ACTIVE" && existing.status !== "PAID") throw new Error("Cancelled or written-off sales cannot be edited.");
  if (existing.status === "PAID" && metadata.billNumber !== undefined && metadata.billNumber !== existing.billNumber) {
    throw new Error("Bill numbers on paid sales cannot be changed because they are historical payment references.");
  }
  if (input.saleDate !== existing.saleDate.toISOString().slice(0, 10) && existing.status === "PAID") {
    throw new Error("The sale date on a paid sale cannot be changed.");
  }
  if ((metadata.salesEmployeeId || null) !== existing.salesEmployeeId) {
    throw new Error("Salesperson changes require a reviewed financial and commission correction.");
  }
  const storedArea = existing.customerSnapshot ? existing.customerSnapshot.area : existing.customer.area;
  const requestedArea = metadata.collectionArea !== undefined ? normalizeCollectionArea(metadata.collectionArea) || null : storedArea;
  const nextArea = storedArea && requestedArea && collectionAreaIdentity(storedArea) === collectionAreaIdentity(requestedArea) ? storedArea : requestedArea;
  const nextGuarantor = metadata.guarantorDetails !== undefined ? metadata.guarantorDetails || null :
    (existing.customerSnapshot ? existing.customerSnapshot.guarantorDetails : existing.customer.guarantorDetails);
  const currentCustomer = existing.customerSnapshot ?? existing.customer;
  const nextCustomer = {
    fullName: metadata.customerFullName ?? currentCustomer.fullName,
    nic: metadata.customerNic ?? currentCustomer.nic,
    mobile: metadata.customerMobile ?? currentCustomer.mobile,
    additionalMobile: metadata.customerAdditionalMobile !== undefined ? metadata.customerAdditionalMobile || null : currentCustomer.additionalMobile,
    address: metadata.customerAddress ?? currentCustomer.address,
  };
  const contact = validateCustomerContact({ ...nextCustomer, additionalMobile: nextCustomer.additionalMobile ?? "" });
  if (contact.nicError || contact.mobileError || contact.additionalMobileError) throw new Error(contact.nicError ?? contact.mobileError ?? contact.additionalMobileError);
  const personalChanged = currentCustomer.fullName !== nextCustomer.fullName || currentCustomer.nic !== nextCustomer.nic || currentCustomer.mobile !== nextCustomer.mobile ||
    currentCustomer.additionalMobile !== nextCustomer.additionalMobile || currentCustomer.address !== nextCustomer.address;
  const profileUpdate = metadata.customerProfileChoice === "profile" && personalChanged;
  const profile = profileUpdate && existing.customer ? await tx.customer.findUnique({ where: { id: existing.customer.id }, select: {
    id: true, fullName: true, nic: true, mobile: true, additionalMobile: true, address: true, updatedAt: true,
  } }) : null;
  if (profileUpdate && (!profile || !metadata.expectedCustomerUpdatedAt || profile.updatedAt.getTime() !== metadata.expectedCustomerUpdatedAt.getTime())) {
    throw new Error("The customer profile changed since this form was opened. Reload and review the latest details.");
  }
  if (profileUpdate && nextCustomer.address.length < 3) throw new Error("Customer profile addresses must be at least 3 characters.");
  if (profileUpdate && profile) {
    const [nicOwner, phoneOwner] = await Promise.all([
      tx.customer.findFirst({ where: { id: { not: profile.id }, nic: nextCustomer.nic }, select: { id: true } }),
      tx.customerPhone.findFirst({ where: customerPhoneOwnershipWhere([nextCustomer.mobile, nextCustomer.additionalMobile ?? ""], profile.id), select: { id: true } }),
    ]);
    if (nicOwner || phoneOwner) throw new Error("The updated NIC or mobile number already belongs to another customer.");
  }
  const nextBill = metadata.billNumber ?? existing.billNumber;
  if (nextBill !== existing.billNumber && await tx.sale.findFirst({ where: { id: { not: existing.id }, billNumber: nextBill }, select: { id: true } })) {
    throw new Error("That bill number is already registered.");
  }
  const changedDate = input.saleDate !== existing.saleDate.toISOString().slice(0, 10);
  const auditedCorrectionRequired = changedDate || nextBill !== existing.billNumber || storedArea !== nextArea ||
    (existing.customerSnapshot?.guarantorDetails ?? existing.customer.guarantorDetails) !== nextGuarantor || personalChanged;
  if (auditedCorrectionRequired && metadata.correctionReason.trim().length < 1) throw new Error("Enter a correction reason.");
  const beforeData = { billNumber: existing.billNumber, saleDate: existing.saleDate.toISOString().slice(0, 10), notes: existing.notes,
    collectionArea: storedArea, guarantorDetails: existing.customerSnapshot?.guarantorDetails ?? existing.customer.guarantorDetails, customer: currentCustomer };
  const nextData = { billNumber: nextBill, saleDate: input.saleDate, notes: metadata.notes || null, collectionArea: nextArea, guarantorDetails: nextGuarantor, customer: nextCustomer };
  const snapshotChanged = !existing.customerSnapshot ? personalChanged || storedArea !== nextArea || nextGuarantor !== existing.customer.guarantorDetails :
    currentCustomer.fullName !== nextCustomer.fullName || currentCustomer.nic !== nextCustomer.nic || currentCustomer.mobile !== nextCustomer.mobile ||
    currentCustomer.additionalMobile !== nextCustomer.additionalMobile || currentCustomer.address !== nextCustomer.address || storedArea !== nextArea ||
    existing.customerSnapshot.guarantorDetails !== nextGuarantor;
  if (snapshotChanged) {
    if (!existing.customerSnapshot) await tx.saleCustomerSnapshot.create({ data: { saleId: existing.id, ...nextCustomer, area: nextArea, guarantorDetails: nextGuarantor } });
    else await tx.saleCustomerSnapshot.update({ where: { id: existing.customerSnapshot.id }, data: { ...nextCustomer, area: nextArea, guarantorDetails: nextGuarantor } });
  }
  if (profileUpdate && profile) {
    await tx.customer.update({ where: { id: profile.id }, data: nextCustomer });
    if (profile.mobile !== nextCustomer.mobile) await tx.customerPhone.upsert({ where: { customerId_type: { customerId: profile.id, type: "PRIMARY" } },
      create: { customerId: profile.id, type: "PRIMARY", normalizedPhone: nextCustomer.mobile }, update: { normalizedPhone: nextCustomer.mobile } });
    if (profile.additionalMobile !== nextCustomer.additionalMobile) {
      if (nextCustomer.additionalMobile) await tx.customerPhone.upsert({ where: { customerId_type: { customerId: profile.id, type: "ADDITIONAL" } },
        create: { customerId: profile.id, type: "ADDITIONAL", normalizedPhone: nextCustomer.additionalMobile }, update: { normalizedPhone: nextCustomer.additionalMobile } });
      else await tx.customerPhone.deleteMany({ where: { customerId: profile.id, type: "ADDITIONAL" } });
    }
    await tx.auditLog.create({ data: { userId: actorId, action: "CUSTOMER_UPDATED", entityType: "Customer", entityId: profile.id,
      reason: metadata.correctionReason || null, beforeData: profile as Prisma.InputJsonValue,
      afterData: { ...nextCustomer, sourceSaleId: existing.id, approvedByUserId: approvedById } as Prisma.InputJsonValue } });
  }
  if (nextArea) await tx.collectionArea.upsert({ where: { normalizedName: collectionAreaIdentity(nextArea) }, create: { name: nextArea, normalizedName: collectionAreaIdentity(nextArea) }, update: {} });
  await tx.sale.update({ where: { id: existing.id }, data: { billNumber: nextBill, notes: metadata.notes || null, saleDate: new Date(`${input.saleDate}T00:00:00.000Z`) } });
  if (changedDate) await appendSaleVehicleCorrectionEvent(tx, {
    saleId: existing.id,
    correctionId,
    actorId,
    reason: metadata.correctionReason,
    originalSaleDate: input.originalSaleDate,
    correctedSaleDate: new Date(`${input.saleDate}T00:00:00.000Z`),
    operationKey: input.saleVehicleOperationKey,
  });
  const changed = JSON.stringify(beforeData) !== JSON.stringify(nextData) || changedDate || existing.billNumber !== nextBill;
  if (changed) await tx.auditLog.create({ data: { userId: actorId, action: "SALE_UPDATED", entityType: "Sale", entityId: existing.id,
    reason: metadata.correctionReason || null, beforeData: beforeData as Prisma.InputJsonValue,
    afterData: { ...nextData, approvedByUserId: approvedById, saleCorrectionId: correctionId } as Prisma.InputJsonValue } });
  return { changed, beforeData, afterData: nextData };
}

export async function saveUnifiedSaleEdit(rawInput: unknown) {
  const session = await requireUser();
  if (session.user.role !== "ADMIN" && session.user.role !== "STAFF") return { success: false as const, error: "Sale editing is not authorized." };
  if (process.env.SALE_EDIT_WRITES_ENABLED !== "true") return { success: false as const, error: "Unified sale editing is unavailable until runtime acceptance is complete." };
  if (!validSaleEditInput(rawInput)) return { success: false as const, error: "Sale edit details are invalid." };
  const input = rawInput;
  if ((input.correction || input.vehicleChange) && session.user.role !== "ADMIN") {
    return { success: false as const, error: "Product, inventory, salesperson, commission and vehicle corrections require active administrator access." };
  }
  const metadataValidation = validateSaleMetadataEdit(input.metadata);
  if (!metadataValidation.success) return { success: false as const, error: metadataValidation.error };
  if (metadataValidation.data.id !== input.paymentCorrections[0]?.saleId && input.paymentCorrections.length > 0) return { success: false as const, error: "Payment correction sale identity does not match." };
  if (input.correction) {
    const correctionDraft = input.correction.draft as { saleId?: unknown; expectedUpdatedAt?: unknown; requestKey?: unknown } | null;
    if (!correctionDraft || correctionDraft.saleId !== metadataValidation.data.id || correctionDraft.expectedUpdatedAt !== metadataValidation.data.originalUpdatedAt.toISOString() ||
        typeof correctionDraft.requestKey !== "string" || !saleEditRequestKeyPattern.test(correctionDraft.requestKey)) {
      return { success: false as const, error: "Reviewed financial correction does not match this sale and version." };
    }
  }
  const authorization = await authorizeCustomerMutation(session.user.id, metadataValidation.data.adminPassword);
  if (!authorization) return { success: false as const, error: "Administrator authorization failed." };
  const payload = { ...input, metadata: { ...input.metadata, adminPassword: undefined } };
  const requestDigest = saleEditDigest(payload);
  const correctionChildKey = input.correction ? (input.correction.draft as { requestKey?: string }).requestKey : undefined;
  if ((correctionChildKey && (correctionChildKey === input.requestKey || input.paymentCorrections.some(command => command.requestKey === correctionChildKey) || input.vehicleChange?.operationKey === correctionChildKey)) ||
      input.vehicleChange?.operationKey === input.requestKey || input.paymentCorrections.some(command => command.requestKey === input.vehicleChange?.operationKey)) {
    return { success: false as const, error: "Sale edit operation identities must be distinct." };
  }
  try {
    let result: { success: true; replayed: boolean; correctionId: string } | { success: false; error: string } = { success: false, error: "Sale edit could not be confirmed." };
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        result = await prisma.$transaction(async tx => {
          await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtext('sale-correction-request'), hashtext(${session.user.id + ":" + input.requestKey}))`;
          const replay = await tx.saleCorrection.findUnique({ where: { actorId_requestKey: { actorId: session.user.id, requestKey: input.requestKey } }, select: { id: true, requestDigest: true } });
          if (replay) return replay.requestDigest === requestDigest
            ? { success: true as const, replayed: true, correctionId: replay.id }
            : { success: false as const, error: "This sale edit request identity was already used for different details." };
          const childKeys = [...new Set([correctionChildKey, input.vehicleChange?.operationKey, ...input.paymentCorrections.map(command => command.requestKey)].filter((key): key is string => Boolean(key)))].sort();
          for (const key of childKeys) await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtext('sale-correction-request'), hashtext(${session.user.id + ":" + key}))`;
          const saleVehicleOperationKeys = [...new Set([
            `sale-vehicle-correction:${input.requestKey}`,
            ...(input.vehicleChange ? [input.vehicleChange.operationKey] : []),
          ])].sort();
          for (const operationKey of saleVehicleOperationKeys) await lockSaleVehicleOperation(tx, operationKey);
          await acquireSaleLifecycleLock(tx, metadataValidation.data.id);
          await tx.$queryRaw`SELECT id FROM "Sale" WHERE id=${metadataValidation.data.id} FOR UPDATE`;
          const initial = await tx.sale.findUnique({ where: { id: metadataValidation.data.id }, select: { id: true, updatedAt: true, saleDate: true, status: true, salesEmployeeId: true } });
          if (!initial) return { success: false as const, error: "Sale not found." };
          if (initial.updatedAt.toISOString() !== metadataValidation.data.originalUpdatedAt.toISOString()) return { success: false as const, error: "Sale changed since this form was opened. Reload and review it." };
          try { await assertSaleFinancialMutationAllowed(tx, initial.id); } catch { return { success: false as const, error: "Cancellation or financial restrictions block this edit." }; }
          if ((input.correction || input.paymentCorrections.length) && initial.status !== "ACTIVE") return { success: false as const, error: "Financial corrections are restricted to active sales." };
          if (input.vehicleChange) await mutateSaleVehicleAssociation(tx, { saleId: initial.id, actor: { userId: session.user.id, role: "ADMIN" }, operation: "CHANGE",
            requestedVehicleId: input.vehicleChange.requestedVehicleId, expectedVersion: input.vehicleChange.expectedVersion,
            operationKey: input.vehicleChange.operationKey, reason: input.vehicleChange.reason, writesEnabled: saleVehicleWritesEnabled(process.env.SALE_VEHICLE_WRITES_ENABLED) });
          let productCorrectionId: string | null = null;
          if (input.correction) {
            const correctionResult = await applySaleCorrectionInTransaction(tx, session.user.id, input.correction.draft, input.correction.stateDigest, input.correction.payloadDigest);
            if (!correctionResult.success) throw new Error(correctionResult.error);
            productCorrectionId = correctionResult.value.correctionId;
          }
          for (const command of input.paymentCorrections) {
            const currentSale = await tx.sale.findUniqueOrThrow({ where: { id: initial.id }, select: { updatedAt: true } });
            const paymentResult = await applySalePaymentCorrectionInTransaction(tx, { actorId: session.user.id, approvedByUserId: authorization.approvedById, evidenceVerified: input.evidenceVerified },
              { ...command, expectedUpdatedAt: currentSale.updatedAt.toISOString() });
            if (!paymentResult.success) throw new Error(paymentResult.error);
          }
          const sequence = (await tx.saleCorrection.aggregate({ where: { saleId: initial.id }, _max: { sequence: true } }))._max.sequence ?? 0;
          const unifiedCorrection = await tx.saleCorrection.create({ data: { saleId: initial.id, saleIdentityId: initial.id, actorId: session.user.id,
            sequence: sequence + 1, requestKey: input.requestKey, requestDigest, reason: metadataValidation.data.correctionReason || null,
            beforeData: { saleDate: initial.saleDate.toISOString().slice(0, 10), updatedAt: initial.updatedAt.toISOString() },
            afterData: { saleDate: input.saleDate, metadata: payload.metadata, productCorrectionId, paymentCorrectionKeys: input.paymentCorrections.map(row => row.requestKey), vehicleChange: input.vehicleChange ?? null },
            impact: { groups: ["metadata", ...(input.correction ? ["products-and-payment-plan"] : []), ...(input.paymentCorrections.length ? ["payments"] : []), ...(input.vehicleChange ? ["sale-vehicle"] : [])] } }, select: { id: true } });
          await applyUnifiedMetadataInTransaction(tx, { metadata: metadataValidation.data, saleDate: input.saleDate,
            actorId: session.user.id, approvedById: authorization.approvedById, correctionId: unifiedCorrection.id, originalSaleDate: initial.saleDate,
            saleVehicleOperationKey: `sale-vehicle-correction:${input.requestKey}` });
          await tx.auditLog.create({ data: { userId: session.user.id, action: "SALE_EDIT_SAVED", entityType: "SaleCorrection", entityId: unifiedCorrection.id,
            reason: metadataValidation.data.correctionReason || null, beforeData: { updatedAt: initial.updatedAt.toISOString() },
            afterData: { productCorrectionId, paymentCorrectionKeys: input.paymentCorrections.map(row => row.requestKey), vehicleChange: input.vehicleChange ?? null, approvedByUserId: authorization.approvedById } } });
          return { success: true as const, replayed: false, correctionId: unifiedCorrection.id };
        }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, maxWait: 5_000, timeout: 60_000 });
        break;
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034" && attempt < 2) continue;
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return { success: false as const, error: "A bill number or operation identity is already in use." };
        throw error;
      }
    }
    if (!result.success) return result;
    if (!result.replayed) {
      const { revalidatePath } = await import("next/cache");
      for (const path of ["/sales", `/sales/${metadataValidation.data.id}`, "/collections", "/customers", "/products", "/employees", "/vehicles", "/reports", "/dashboard"]) revalidatePath(path);
    }
    return { success: true as const, replayed: result.replayed };
  } catch (error) {
    console.error("Unified sale edit failed; transaction rolled back.");
    return { success: false as const, error: error instanceof Error ? error.message : "Unable to save sale changes." };
  }
}

const saleVehicleMutationInput = z.strictObject({
  saleId: z.string().min(1).max(150),
  operation: z.enum(["CHANGE", "REMOVE", "REACTIVATE"]),
  requestedVehicleId: z.string().min(1).max(150).nullable().optional(),
  expectedVersion: z.number().int().positive().safe(),
  operationKey: z.string().min(1).max(100),
  reason: z.string().min(1).max(2_000),
});

export async function mutateSaleVehicle(input: unknown) {
  const session = await requireUser();
  if (session.user.role !== "ADMIN") return { success: false as const, error: "Active administrator access is required." };
  const parsed = saleVehicleMutationInput.safeParse(input);
  if (!parsed.success) return { success: false as const, error: "Sale vehicle operation is invalid." };
  const command = parsed.data;
  try {
    let result: Awaited<ReturnType<typeof mutateSaleVehicleAssociation>> | undefined;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        result = await prisma.$transaction(tx => mutateSaleVehicleAssociation(tx, {
          ...command,
          actor: { userId: session.user.id, role: "ADMIN" },
          writesEnabled: saleVehicleWritesEnabled(process.env.SALE_VEHICLE_WRITES_ENABLED),
        }), { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, maxWait: 5_000, timeout: 15_000 });
        break;
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034" && attempt < 2) continue;
        throw error;
      }
    }
    if (!result) return { success: false as const, error: "Sale vehicle operation could not be confirmed. Refresh and try again." };
    if (!result.replayed) {
      const { revalidatePath } = await import("next/cache");
      revalidatePath(`/sales/${command.saleId}`);
      revalidatePath("/sales");
      revalidatePath(`/vehicles/${result.vehicleId}`);
    }
    return { success: true as const, value: result };
  } catch (error) {
    console.error("Sale vehicle operation failed.");
    return { success: false as const, error: error instanceof Error ? error.message : "Sale vehicle operation failed." };
  }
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
