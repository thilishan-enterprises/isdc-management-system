import { Prisma } from "@/generated/prisma/client";
import { MAX_SALE_CENTS, SaleCorrectionValidationError, saleCorrectionCents, saleCorrectionMoney } from "@/lib/sale-correction-core";
export { calculateCorrectionFinancialImpact, MAX_SALE_CENTS, SaleCorrectionValidationError, planCorrectedInstallments, saleCorrectionCents, saleCorrectionMoney } from "@/lib/sale-correction-core";

export type SaleCorrectionLineInput = {
  productId: string;
  productBrandId: string | null;
  quantity: number;
  unitPrice: string;
};

export function calculateCorrectedSaleTotal(lines: readonly SaleCorrectionLineInput[]) {
  if (!Array.isArray(lines) || lines.length < 1 || lines.length > 100) {
    throw new SaleCorrectionValidationError("A corrected sale must contain between 1 and 100 product lines.");
  }
  let total = BigInt(0);
  const identities = new Set<string>();
  for (const line of lines) {
    if (!line || typeof line.productId !== "string" || !line.productId || line.productId.length > 100 ||
        (line.productBrandId !== null && (typeof line.productBrandId !== "string" || !line.productBrandId || line.productBrandId.length > 100)) ||
        !Number.isSafeInteger(line.quantity) || line.quantity < 1 || line.quantity > 2_147_483_647) {
      throw new SaleCorrectionValidationError("One or more corrected product lines are invalid.");
    }
    const identity = `${line.productId}\u0000${line.productBrandId ?? ""}`;
    if (identities.has(identity)) {
      throw new SaleCorrectionValidationError("A product and brand can appear only once in the corrected sale.");
    }
    identities.add(identity);
    const unitPrice = saleCorrectionCents(line.unitPrice);
    if (unitPrice === BigInt(0)) {
      throw new SaleCorrectionValidationError("Selling prices must be greater than zero.");
    }
    total += unitPrice * BigInt(line.quantity);
    if (total > MAX_SALE_CENTS) {
      throw new SaleCorrectionValidationError("The corrected sale total is outside the supported range.");
    }
  }
  return saleCorrectionMoney(total);
}

export function planInventoryQuantityDelta(input: {
  current: readonly { productId: string; productBrandId: string | null; quantity: number; stockDeducted: boolean }[];
  proposed: readonly { productId: string; productBrandId: string | null; quantity: number }[];
}) {
  const quantities = new Map<string, { productId: string; productBrandId: string | null; currentQuantity: number; currentIssued: number; deferred: boolean; proposedIssued: number }>();
  for (const line of input.current) {
    const key = `${line.productId}\u0000${line.productBrandId ?? ""}`;
    const entry = quantities.get(key) ?? { productId: line.productId, productBrandId: line.productBrandId, currentQuantity: 0, currentIssued: 0, deferred: false, proposedIssued: 0 };
    entry.currentQuantity += line.quantity;
    if (line.stockDeducted) entry.currentIssued += line.quantity;
    else entry.deferred = true;
    quantities.set(key, entry);
  }
  for (const line of input.proposed) {
    const key = `${line.productId}\u0000${line.productBrandId ?? ""}`;
    const entry = quantities.get(key) ?? { productId: line.productId, productBrandId: line.productBrandId, currentQuantity: 0, currentIssued: 0, deferred: false, proposedIssued: 0 };
    entry.proposedIssued += line.quantity;
    quantities.set(key, entry);
  }
  return [...quantities.values()]
    .map((entry) => {
      const deferredStateConflict = entry.deferred && entry.proposedIssued !== entry.currentQuantity;
      const issueDelta = entry.deferred ? 0 : entry.proposedIssued - entry.currentIssued;
      return { ...entry, issueDelta, deferredStateConflict };
    })
    .filter((entry) => entry.issueDelta !== 0 || entry.deferredStateConflict)
    .sort((a, b) => a.productId.localeCompare(b.productId) || (a.productBrandId ?? "").localeCompare(b.productBrandId ?? ""));
}

export function saleCorrectionDecimal(cents: bigint) {
  return new Prisma.Decimal(saleCorrectionMoney(cents));
}
