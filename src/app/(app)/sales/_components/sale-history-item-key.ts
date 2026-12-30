export function saleHistoryItemKey(value: unknown, fallbackParts: unknown[]) {
  if (value && typeof value === "object") {
    const row = value as Record<string, unknown>;
    for (const field of ["id", "saleItemId", "sourceId", "originalSaleItemId"]) {
      const identity = row[field];
      if (typeof identity === "string" && identity.length > 0) return identity;
    }
  }
  return fallbackParts.map(part => String(part ?? "")).join(":");
}
