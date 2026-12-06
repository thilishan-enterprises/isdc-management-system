import { Prisma } from "@/generated/prisma/client";

export function parseProductCommission(value: string) {
  const text = value.trim();
  if (!text) return null;
  if (!/^\d{1,12}(?:\.\d{1,2})?$/.test(text)) {
    throw new Error("Enter a nonnegative commission with at most two decimal places.");
  }
  return new Prisma.Decimal(text);
}

export function salesCommissionAmount(unitCommission: Prisma.Decimal | null, quantity: number) {
  if (unitCommission === null) return null;
  const cents = BigInt(unitCommission.toFixed(2).replace(".", "")) * BigInt(quantity);
  const hundred = BigInt(100);
  return new Prisma.Decimal(`${cents / hundred}.${String(cents % hundred).padStart(2, "0")}`);
}
