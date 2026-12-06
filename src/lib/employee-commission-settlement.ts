import { randomUUID } from "node:crypto";
import { Prisma } from "@/generated/prisma/client";
import { collectionDate, collectionDay, collectionDayMs } from "./collection-money";
import { dateText } from "./employee-dates";
import { allocateCommissionPayment, applyCommissionCredits, commissionBalances } from "./employee-commission-balances";
import { lockEmployeeCommission } from "./employee-commission-adjustment";
import { prisma } from "./prisma";

const limit = 30;
const sources = Prisma.sql`
  SELECT "employeeId","businessDate",amount,"postedAt" FROM "EmployeeCommissionSource"
  UNION ALL SELECT "employeeId","businessDate",amount,"postedAt" FROM "EmployeeCollectionCommission"
  UNION ALL SELECT "employeeId",day,amount,"postedAt" FROM "EmployeeDriverDay" WHERE assigned
  UNION ALL SELECT "employeeId","businessDate",difference,"postedAt" FROM "EmployeeCommissionAdjustment"
`;

export async function settleCompletedCommissionDays(now = new Date()) {
  const today = collectionDay(now);
  const settings = await prisma.employeeCommissionSettings.findUniqueOrThrow({ where: { id: 1 } });
  if (!settings.automaticSettlement || !settings.settlementActivation) return { reviewed: 0, settled: 0 };
  const candidates = await prisma.$queryRaw<{ employeeId: string; businessDate: Date }[]>`
    WITH sources AS (${sources})
    SELECT DISTINCT s."employeeId", s."businessDate" FROM sources s
    LEFT JOIN "EmployeeCommissionDayPolicy" p USING ("employeeId","businessDate")
    WHERE s."businessDate" >= ${dateText(settings.settlementActivation)}::date
      AND s."businessDate" < ${today}::date AND p."employeeId" IS NULL
    ORDER BY s."businessDate", s."employeeId" LIMIT ${limit}
  `;
  let reviewed = 0;
  let settled = 0;
  for (const candidate of candidates) {
    const outcome = await prisma.$transaction(async tx => {
      const [current] = await tx.$queryRaw<{ automaticSettlement: boolean; settlementActivation: Date | null }[]>`
        SELECT "automaticSettlement","settlementActivation" FROM "EmployeeCommissionSettings" WHERE id=1 FOR SHARE
      `;
      const { employeeId, businessDate } = candidate;
      if (!current?.automaticSettlement || !current.settlementActivation || businessDate < current.settlementActivation) return null;
      await lockEmployeeCommission(tx, employeeId);
      const existing = await tx.employeeCommissionDayPolicy.findUnique({ where: { employeeId_businessDate: candidate } });
      if (existing) return null;
      const manuallyPaid = await tx.employeeCommissionPaymentAllocation.findFirst({
        where: { businessDate, payment: { employeeId, kind: "MANUAL" } }, select: { paymentId: true },
      });
      if (manuallyPaid) {
        await tx.employeeCommissionDayPolicy.create({ data: { ...candidate, state: "REVIEWED" } });
        return false;
      }
      const cutoff = new Date(+collectionDate(dateText(businessDate))! + collectionDayMs);
      const [timely] = await tx.$queryRaw<{ total: Prisma.Decimal }[]>`
        WITH sources AS (${sources})
        SELECT COALESCE(sum(amount),0) AS total FROM sources
        WHERE "employeeId"=${employeeId} AND "businessDate"=${dateText(businessDate)}::date AND "postedAt" < ${cutoff}
      `;
      let balances = await commissionBalances(employeeId, tx);
      const plan = allocateCommissionPayment(balances, BigInt(0));
      if (plan.credit.length) {
        // Catch-up may run days late. Leave credits for later business dates untouched until their own review.
        await applyCommissionCredits(tx, employeeId, allocateCommissionPayment(
          balances.filter(day => day.businessDate <= businessDate), BigInt(0)).credit);
        balances = await commissionBalances(employeeId, tx);
      }
      const balance = balances.find(row => +row.businessDate === +businessDate);
      const remaining = balance ? Prisma.Decimal.min(balance.unpaid, timely.total.minus(balance.paid)) : new Prisma.Decimal(0);
      if (remaining.lte(0)) {
        await tx.employeeCommissionDayPolicy.create({ data: { ...candidate, state: "REVIEWED" } });
        return false;
      }
      const payment = await tx.employeeCommissionPayment.create({ data: {
        employeeId, kind: "AUTOMATIC", requestKey: randomUUID(), amount: remaining,
        reason: "Daily commission assumed settled after close of business day",
        allocations: { create: { businessDate, amount: remaining } },
      } });
      await tx.employeeCommissionDayPolicy.create({ data: { ...candidate, state: "ASSUMED", automaticPaymentId: payment.id } });
      return true;
    });
    if (outcome !== null) reviewed++;
    if (outcome) settled++;
  }
  return { reviewed, settled };
}
