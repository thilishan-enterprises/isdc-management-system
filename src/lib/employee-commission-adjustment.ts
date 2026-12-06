import { Prisma } from "@/generated/prisma/client";
import { employeeDay } from "./employee-dates";

export async function lockEmployeeCommission(tx: Prisma.TransactionClient, employeeId: string) {
  await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtext('employee-commission'), hashtext(${employeeId}))`;
}

export async function commissionSource(tx: Prisma.TransactionClient, type: string, id: string) {
  if (type === "SALES") return tx.employeeCommissionSource.findUnique({ where: { id },
    select: { employeeId: true, businessDate: true, amount: true } });
  if (type === "COLLECTIONS") return tx.employeeCollectionCommission.findUnique({ where: { batchId: id },
    select: { employeeId: true, businessDate: true, amount: true } });
  if (type === "DRIVER") {
    const [employeeId, day, unexpected] = id.split(":");
    const date = !unexpected && employeeDay(day ?? "");
    if (!date) return null;
    const driver = await tx.employeeDriverDay.findUnique({ where: { employeeId_day: { employeeId, day: date } } });
    if (driver?.assigned && driver.amount !== null) return { employeeId, businessDate: date, amount: driver.amount };
  }
  return null;
}

export function commissionDifference(amount: Prisma.Decimal, priorAmount: Prisma.Decimal | null) {
  const cents = (value: Prisma.Decimal) => BigInt(value.toFixed(2).replace(".", ""));
  const difference = cents(amount) - (priorAmount ? cents(priorAmount) : BigInt(0));
  const absolute = difference < BigInt(0) ? -difference : difference;
  return new Prisma.Decimal((difference < BigInt(0) ? "-" : "") +
    `${absolute / BigInt(100)}.${String(absolute % BigInt(100)).padStart(2, "0")}`);
}
