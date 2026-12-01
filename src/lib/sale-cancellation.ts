import type { Prisma } from "@/generated/prisma/client";

export const ACTIVE_CANCELLATION_STATUSES = [
  "REQUESTED",
  "APPROVED",
  "SETTLEMENT_PENDING",
] as const;

export const MAX_CANCELLATION_REASON_LENGTH = 2_000;

export function normalizeCancellationReason(value: unknown) {
  if (typeof value !== "string") return null;
  const reason = value.trim();
  if (!reason || reason.length > MAX_CANCELLATION_REASON_LENGTH) return null;
  return reason;
}

export function isCancellationEligibleSaleStatus(status: string) {
  return status === "ACTIVE" || status === "PAID";
}

export async function findActiveSaleCancellation(
  tx: Prisma.TransactionClient,
  saleId: string,
) {
  return tx.saleCancellation.findFirst({
    where: { saleId, status: { in: [...ACTIVE_CANCELLATION_STATUSES] } },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { id: true, status: true },
  });
}

export async function assertSaleFinancialMutationAllowed(
  tx: Prisma.TransactionClient,
  saleId: string,
) {
  const cancellation = await findActiveSaleCancellation(tx, saleId);
  if (cancellation) {
    throw new Error("SALE_CANCELLATION_ACTIVE");
  }
}

export function isSafeToAbandonCancellation(input: {
  settlement: { refunds: unknown[] } | null;
  productReturn: {
    dispositions: unknown[];
    confirmedPlans?: unknown[];
    receipts?: unknown[];
    inspections?: unknown[];
  } | null;
  restorativeMovementCount: number;
}) {
  return (
    (input.settlement?.refunds.length ?? 0) === 0 &&
    (input.productReturn?.dispositions.length ?? 0) === 0 &&
    (input.productReturn?.confirmedPlans?.length ?? 0) === 0 &&
    (input.productReturn?.receipts?.length ?? 0) === 0 &&
    (input.productReturn?.inspections?.length ?? 0) === 0 &&
    input.restorativeMovementCount === 0
  );
}
