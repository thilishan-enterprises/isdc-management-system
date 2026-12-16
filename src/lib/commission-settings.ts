import { Prisma } from "@/generated/prisma/client";
import { parseProductCommission } from "./employee-commission-money";

export const commissionRateFields = ["collectionRate", "driverDailyAmount"] as const;
export type CommissionRateField = typeof commissionRateFields[number];
export type CommissionRates = Record<CommissionRateField, string>;

export function parseCommissionRate(field: CommissionRateField, value: string) {
  try {
    const parsed = parseProductCommission(value);
    return parsed && (field !== "collectionRate" || parsed.lte(100)) ? parsed : null;
  } catch {
    return null;
  }
}

type LockedRates = {
  collectionRate: Prisma.Decimal;
  driverDailyAmount: Prisma.Decimal;
  version: number;
};

export async function lockCommissionRates(tx: Prisma.TransactionClient) {
  const [rates] = await tx.$queryRaw<LockedRates[]>`
    SELECT "collectionRate", "driverDailyAmount", version
    FROM "EmployeeCommissionSettings" WHERE id = 1 FOR SHARE`;
  if (!rates) throw new Error("Commission settings are unavailable.");
  return rates;
}
