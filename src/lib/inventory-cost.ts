import { Prisma } from "@/generated/prisma/client";

const Decimal = Prisma.Decimal.clone({ precision: 48, rounding: Prisma.Decimal.ROUND_HALF_UP });
type Amount = string | Prisma.Decimal;
type Pool = { stockQuantity: number; knownInventoryCost: Amount; inventoryCostKnown: boolean };

export const costPoolSelect = { stockQuantity: true, knownInventoryCost: true, inventoryCostKnown: true } as const;
export function unitCost(value: unknown): Prisma.Decimal {
  if (typeof value !== "string" || !/^\d{1,10}(?:\.\d{1,2})?$/.test(value) || !new Decimal(value).gt(0))
    throw new RangeError("Enter a positive buying price with at most two decimal places.");
  return new Decimal(value);
}
export function declaredInventoryTotal(value: unknown): Prisma.Decimal {
  if (typeof value !== "string" || !/^\d{1,22}(?:\.\d{1,2})?$/.test(value) || !new Decimal(value).gt(0))
    throw new RangeError("Enter a positive missing cost total with at most two decimal places.");
  return new Decimal(value);
}
export const purchaseCost = (price: Amount, quantity: number) => new Decimal(price).times(quantity).toFixed(2);
export const averageCost = (pool: Pool) => pool.stockQuantity > 0 && pool.inventoryCostKnown
  ? new Decimal(pool.knownInventoryCost).div(pool.stockQuantity).toFixed(6) : null;
export const averageValue = (total: Amount, quantity: number, units: number) => new Decimal(total).times(units).div(quantity).toFixed(2);
export const isBelowAverage = (price: Amount, pool: Pool) => pool.inventoryCostKnown && pool.stockQuantity > 0
  && new Decimal(price).times(pool.stockQuantity).lt(pool.knownInventoryCost);
export function estimateGrossProfit(price: Amount, pool: Pool) {
  if (!pool.inventoryCostKnown || pool.stockQuantity <= 0) return null;
  const selling = new Decimal(price);
  const profit = selling.minus(new Decimal(pool.knownInventoryCost).div(pool.stockQuantity));
  return { perUnit: profit.toFixed(2), margin: selling.gt(0) ? profit.div(selling).times(100).toFixed(2) : null };
}
export function allocateCost(total: Amount, quantity: number, units: number) {
  if (!Number.isInteger(units) || units < 0 || units > quantity || quantity <= 0) throw new RangeError("Invalid stock cost allocation.");
  return (units === quantity ? new Decimal(total) : new Decimal(total).times(units).div(quantity)).toFixed(2);
}
export function restoredCost(total: Amount, sold: number, previouslyRestored: number, quantity: number) {
  return new Decimal(allocateCost(total, sold, previouslyRestored + quantity))
    .minus(allocateCost(total, sold, previouslyRestored)).toFixed(2);
}
export function changeCost(pool: Pool, units: number, incoming: Amount | null, basis: string) {
  const stockQuantity = pool.stockQuantity + units;
  const previousKnownCost = new Decimal(pool.knownInventoryCost).toFixed(2);
  const previousCostKnown = pool.stockQuantity === 0 || pool.inventoryCostKnown;
  const recognized = units > 0 ? incoming : allocateCost(pool.knownInventoryCost, pool.stockQuantity, -units);
  const resultingKnownCost = new Decimal(previousKnownCost).plus(
    recognized === null ? 0 : new Decimal(recognized).times(units > 0 ? 1 : -1),
  ).toFixed(2);
  if (stockQuantity < 0 || stockQuantity > 2147483647 || !new Decimal(resultingKnownCost).gte(0))
    throw new RangeError("Stock cost is outside the supported range.");
  const resultingCostKnown = stockQuantity === 0 || (previousCostKnown && (units < 0 || incoming !== null));
  return {
    balance: { stockQuantity, knownInventoryCost: resultingKnownCost, inventoryCostKnown: resultingCostKnown },
    evidence: {
      costBasis: units < 0 && !previousCostKnown ? "UNKNOWN" : basis,
      movementCost: units < 0 && !previousCostKnown ? null : recognized?.toString() ?? null,
      previousKnownCost, resultingKnownCost, previousCostKnown, resultingCostKnown,
    },
  };
}

export function increaseCost(total: Amount, additional: Amount) {
  return new Decimal(total).plus(additional).toFixed(2);
}
