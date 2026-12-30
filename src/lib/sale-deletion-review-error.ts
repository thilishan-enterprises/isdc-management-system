type DatabaseErrorShape = {
  code?: unknown;
  meta?: unknown;
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export function saleDeletionReviewFailureMessage(error: unknown): string {
  const record = asRecord(error) as DatabaseErrorShape | null;
  const meta = asRecord(record?.meta);
  const code = typeof record?.code === "string" ? record.code : "";
  const adapterCode = typeof meta?.code === "string" ? meta.code : "";

  if (code === "P2021" || code === "P2022" || (code === "P2010" && adapterCode === "42P01")) {
    return "Sale deletion review is unavailable because the required SaleIdentity and deletion migrations are not applied in this database. No sale data was changed.";
  }

  return "Unable to review sale deletion. Reload and try again.";
}
