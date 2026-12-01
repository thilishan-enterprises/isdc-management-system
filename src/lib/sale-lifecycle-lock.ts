import type { Prisma } from "@/generated/prisma/client";

const MAX_SALE_LOCKS_PER_OPERATION = 100;

export function orderedSaleLifecycleIds(saleIds: readonly string[]) {
  const normalized = Array.from(
    new Set(saleIds.map((saleId) => saleId.trim()).filter(Boolean)),
  ).sort((left, right) => left.localeCompare(right));

  if (
    normalized.length === 0 ||
    normalized.length > MAX_SALE_LOCKS_PER_OPERATION ||
    normalized.some((saleId) => saleId.length > 100)
  ) {
    throw new Error("INVALID_SALE_LIFECYCLE_LOCK_SCOPE");
  }
  return normalized;
}

export async function acquireSaleLifecycleLocks(
  tx: Prisma.TransactionClient,
  saleIds: readonly string[],
) {
  const orderedIds = orderedSaleLifecycleIds(saleIds);
  for (const saleId of orderedIds) {
    await tx.$queryRaw`
      SELECT 1::integer AS "acquired"
      FROM pg_advisory_xact_lock(
        hashtext('sale-lifecycle'),
        hashtext(${saleId})
      )
    `;
  }
}

export async function acquireSaleLifecycleLock(
  tx: Prisma.TransactionClient,
  saleId: string,
) {
  await acquireSaleLifecycleLocks(tx, [saleId]);
}
