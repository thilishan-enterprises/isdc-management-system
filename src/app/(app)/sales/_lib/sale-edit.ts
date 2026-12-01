export const MAX_SALE_NOTES_LENGTH = 2000;

export type SaleMetadataEditInput = {
  id: string;
  notes: string;
  salesEmployeeId: string;
  originalUpdatedAt: string;
  adminPassword?: string;
};

export type SaleMetadataValues = {
  notes: string | null;
  salesEmployeeId: string | null;
};

export function hasSaleMetadataChanged(
  current: SaleMetadataValues,
  next: SaleMetadataValues,
) {
  return (
    current.notes !== next.notes ||
    current.salesEmployeeId !== next.salesEmployeeId
  );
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
  const originalUpdatedAt =
    typeof value.originalUpdatedAt === "string"
      ? value.originalUpdatedAt.trim()
      : "";
  const originalDate = new Date(originalUpdatedAt);

  if (
    !id ||
    id.length > 100 ||
    notes.length > MAX_SALE_NOTES_LENGTH ||
    salesEmployeeId.length > 100 ||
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
      originalUpdatedAt: originalDate,
      adminPassword:
        typeof value.adminPassword === "string"
          ? value.adminPassword
          : undefined,
    },
  };
}
