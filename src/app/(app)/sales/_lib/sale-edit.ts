import { isValidSaleBillNumber } from "./record-check-validation";
import { isValidAdditionalMobile, isValidNic, isValidPrimaryMobile } from "@/lib/customer-contact";

export const MAX_SALE_NOTES_LENGTH = 2000;
export const PAID_SALE_EDITABLE_FIELDS = [
  "notes",
  "customerFullName",
  "customerNic",
  "customerMobile",
  "customerAdditionalMobile",
  "customerAddress",
  "collectionArea",
  "guarantorDetails",
] as const;

export type SaleMetadataEditInput = {
  id: string;
  notes: string;
  salesEmployeeId: string;
  originalUpdatedAt: string;
  billNumber?: string;
  collectionArea?: string;
  guarantorDetails?: string;
  correctionReason?: string;
  adminPassword?: string;
  customerFullName?: string;
  customerNic?: string;
  customerMobile?: string;
  customerAdditionalMobile?: string;
  customerAddress?: string;
  customerProfileChoice?: "sale-only" | "profile";
  expectedCustomerUpdatedAt?: string;
};

export type SaleMetadataValues = {
  notes: string | null;
  salesEmployeeId: string | null;
  billNumber?: string;
  collectionArea?: string | null;
  guarantorDetails?: string | null;
  customerFullName?: string;
  customerNic?: string;
  customerMobile?: string;
  customerAdditionalMobile?: string | null;
  customerAddress?: string;
};

export const MAX_SALE_METADATA_CORRECTION_REASON_LENGTH = 2000;

export function hasSaleMetadataChanged(
  current: SaleMetadataValues,
  next: SaleMetadataValues,
) {
  return (
    current.notes !== next.notes ||
    current.salesEmployeeId !== next.salesEmployeeId ||
    (next.billNumber !== undefined && current.billNumber !== next.billNumber) ||
    (next.collectionArea !== undefined && current.collectionArea !== next.collectionArea) ||
    (next.guarantorDetails !== undefined && current.guarantorDetails !== next.guarantorDetails) ||
    (next.customerFullName !== undefined && current.customerFullName !== next.customerFullName) ||
    (next.customerNic !== undefined && current.customerNic !== next.customerNic) ||
    (next.customerMobile !== undefined && current.customerMobile !== next.customerMobile) ||
    (next.customerAdditionalMobile !== undefined && current.customerAdditionalMobile !== next.customerAdditionalMobile) ||
    (next.customerAddress !== undefined && current.customerAddress !== next.customerAddress)
  );
}

export function hasSaleMetadataCorrection(current: SaleMetadataValues, next: SaleMetadataValues) {
  return (next.billNumber !== undefined && current.billNumber !== next.billNumber) ||
    (next.collectionArea !== undefined && current.collectionArea !== next.collectionArea) ||
    (next.guarantorDetails !== undefined && current.guarantorDetails !== next.guarantorDetails) ||
    (next.customerFullName !== undefined && current.customerFullName !== next.customerFullName) ||
    (next.customerNic !== undefined && current.customerNic !== next.customerNic) ||
    (next.customerMobile !== undefined && current.customerMobile !== next.customerMobile) ||
    (next.customerAdditionalMobile !== undefined && current.customerAdditionalMobile !== next.customerAdditionalMobile) ||
    (next.customerAddress !== undefined && current.customerAddress !== next.customerAddress);
}

export function validateSaleMetadataEdit(input: unknown) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return { success: false as const, error: "Invalid request." };
  }
  const value = input as Partial<SaleMetadataEditInput>;
  const id = typeof value.id === "string" ? value.id.trim() : "";
  const notes = typeof value.notes === "string" ? value.notes.trim() : "";
  const salesEmployeeId =
    typeof value.salesEmployeeId === "string"
      ? value.salesEmployeeId.trim()
      : "";
  const billNumber = typeof value.billNumber === "string" ? value.billNumber.trim() : undefined;
  const collectionArea = typeof value.collectionArea === "string"
    ? value.collectionArea.trim().replace(/\s+/g, " ")
    : undefined;
  const guarantorDetails = typeof value.guarantorDetails === "string"
    ? value.guarantorDetails.trim()
    : undefined;
  const correctionReason = typeof value.correctionReason === "string"
    ? value.correctionReason.trim()
    : "";
  const originalUpdatedAt =
    typeof value.originalUpdatedAt === "string"
      ? value.originalUpdatedAt.trim()
      : "";
  const originalDate = new Date(originalUpdatedAt);
  const expectedCustomerUpdatedAt = typeof value.expectedCustomerUpdatedAt === "string" ? value.expectedCustomerUpdatedAt.trim() : undefined;
  const expectedCustomerDate = expectedCustomerUpdatedAt ? new Date(expectedCustomerUpdatedAt) : undefined;
  const metadataFieldsHaveInvalidTypes =
    ("billNumber" in value && typeof value.billNumber !== "string") ||
    ("collectionArea" in value && typeof value.collectionArea !== "string") ||
    ("guarantorDetails" in value && typeof value.guarantorDetails !== "string") ||
    ("correctionReason" in value && typeof value.correctionReason !== "string") ||
    ("customerProfileChoice" in value && value.customerProfileChoice !== "sale-only" && value.customerProfileChoice !== "profile") ||
    (["customerFullName", "customerNic", "customerMobile", "customerAdditionalMobile", "customerAddress"] as const)
      .some((key) => key in value && typeof value[key] !== "string");
  const customerFullName = typeof value.customerFullName === "string" ? value.customerFullName.trim().replace(/\s+/g, " ") : undefined;
  const customerNic = typeof value.customerNic === "string" ? value.customerNic.trim() : undefined;
  const customerMobile = typeof value.customerMobile === "string" ? value.customerMobile.trim() : undefined;
  const customerAdditionalMobile = typeof value.customerAdditionalMobile === "string" ? value.customerAdditionalMobile.trim() : undefined;
  const customerAddress = typeof value.customerAddress === "string" ? value.customerAddress.trim() : undefined;

  if (
    !id ||
    metadataFieldsHaveInvalidTypes ||
    (customerFullName !== undefined && (customerFullName.length < 2 || customerFullName.length > 150)) ||
    (customerNic !== undefined && !isValidNic(customerNic)) ||
    (customerMobile !== undefined && !isValidPrimaryMobile(customerMobile)) ||
    (customerAdditionalMobile !== undefined && !isValidAdditionalMobile(customerAdditionalMobile)) ||
    (customerAddress !== undefined && customerAddress.length > 1000) ||
    id.length > 100 ||
    notes.length > MAX_SALE_NOTES_LENGTH ||
    salesEmployeeId.length > 100 ||
    (billNumber !== undefined && !isValidSaleBillNumber(billNumber)) ||
    (collectionArea !== undefined && collectionArea.length > 150) ||
    (guarantorDetails !== undefined && guarantorDetails.length > 2000) ||
    correctionReason.length > MAX_SALE_METADATA_CORRECTION_REASON_LENGTH ||
    !originalUpdatedAt ||
    Number.isNaN(originalDate.getTime()) ||
    originalDate.toISOString() !== originalUpdatedAt ||
    (expectedCustomerUpdatedAt !== undefined && (!expectedCustomerDate || Number.isNaN(expectedCustomerDate.getTime()) || expectedCustomerDate.toISOString() !== expectedCustomerUpdatedAt))
  ) {
    return {
      success: false as const,
      error: "Please enter valid sale information.",
    };
  }

  return {
    success: true as const,
    data: {
      id,
      notes,
      salesEmployeeId,
      billNumber,
      collectionArea,
      guarantorDetails,
      customerFullName,
      customerNic,
      customerMobile,
      customerAdditionalMobile,
      customerAddress,
      customerProfileChoice: value.customerProfileChoice === "profile" ? "profile" as const : "sale-only" as const,
      expectedCustomerUpdatedAt: expectedCustomerDate,
      correctionReason,
      originalUpdatedAt: originalDate,
      adminPassword:
        typeof value.adminPassword === "string"
          ? value.adminPassword
          : undefined,
    },
  };
}
