import { isValidSaleBillNumber } from "./record-check-validation";

export const MAX_SALE_NOTES_LENGTH = 2000;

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
};

export type SaleMetadataValues = {
  notes: string | null;
  salesEmployeeId: string | null;
  billNumber?: string;
  collectionArea?: string | null;
  guarantorDetails?: string | null;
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
    (next.guarantorDetails !== undefined && current.guarantorDetails !== next.guarantorDetails)
  );
}

export function hasSaleMetadataCorrection(current: SaleMetadataValues, next: SaleMetadataValues) {
  return (next.billNumber !== undefined && current.billNumber !== next.billNumber) ||
    (next.collectionArea !== undefined && current.collectionArea !== next.collectionArea) ||
    (next.guarantorDetails !== undefined && current.guarantorDetails !== next.guarantorDetails);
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
  const metadataFieldsHaveInvalidTypes =
    ("billNumber" in value && typeof value.billNumber !== "string") ||
    ("collectionArea" in value && typeof value.collectionArea !== "string") ||
    ("guarantorDetails" in value && typeof value.guarantorDetails !== "string") ||
    ("correctionReason" in value && typeof value.correctionReason !== "string");

  if (
    !id ||
    metadataFieldsHaveInvalidTypes ||
    id.length > 100 ||
    notes.length > MAX_SALE_NOTES_LENGTH ||
    salesEmployeeId.length > 100 ||
    (billNumber !== undefined && !isValidSaleBillNumber(billNumber)) ||
    (collectionArea !== undefined && collectionArea.length > 150) ||
    (guarantorDetails !== undefined && guarantorDetails.length > 2000) ||
    correctionReason.length > MAX_SALE_METADATA_CORRECTION_REASON_LENGTH ||
    !originalUpdatedAt ||
    Number.isNaN(originalDate.getTime()) ||
    originalDate.toISOString() !== originalUpdatedAt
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
      correctionReason,
      originalUpdatedAt: originalDate,
      adminPassword:
        typeof value.adminPassword === "string"
          ? value.adminPassword
          : undefined,
    },
  };
}
