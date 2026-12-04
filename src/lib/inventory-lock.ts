import type { Prisma } from "@/generated/prisma/client";

export async function lockInventoryProducts(tx: Prisma.TransactionClient, productIds: readonly string[]) {
  for (const id of [...new Set(productIds)].sort()) {
    await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtext('inventory-product'), hashtext(${id}))`;
  }
}
