import type { Prisma } from "@/generated/prisma/client";

export async function readVerifiedNoMovementRefunds(tx: Prisma.TransactionClient, settlementId: string) {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT refund.id FROM "SaleRefund" refund
    WHERE refund."settlementId" = ${settlementId} AND refund.status = 'FAILED'
      AND settlement_guard.verified_no_movement_closure(refund.id)
  `;
  return new Set(rows.map(row => row.id));
}
