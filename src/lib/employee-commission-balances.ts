import { createHash, randomUUID } from "node:crypto";
import { Prisma } from "@/generated/prisma/client";

export type CommissionBalance = { businessDate: Date; earned: Prisma.Decimal; unpaid: Prisma.Decimal; paid: Prisma.Decimal; unresolved: number };

export async function commissionBalances(employeeId: string, tx?: Prisma.TransactionClient) {
  tx ??= (await import("./prisma")).prisma;
  return tx.$queryRaw<CommissionBalance[]>`
    WITH changes AS (
      SELECT "businessDate", amount AS value, (amount IS NULL)::int AS unresolved FROM "EmployeeCommissionSource" WHERE "employeeId"=${employeeId}
      UNION ALL SELECT "businessDate", amount, 0 FROM "EmployeeCollectionCommission" WHERE "employeeId"=${employeeId}
      UNION ALL SELECT day, amount, 0 FROM "EmployeeDriverDay" WHERE "employeeId"=${employeeId} AND assigned
      UNION ALL SELECT "businessDate", difference, -("priorAmount" IS NULL)::int FROM "EmployeeCommissionAdjustment" WHERE "employeeId"=${employeeId}
    ), earned AS (
      SELECT "businessDate", COALESCE(sum(value),0) AS amount, sum(unresolved)::int AS unresolved FROM changes GROUP BY 1
    ), paid AS (
      SELECT a."businessDate", sum(a.amount) AS amount FROM "EmployeeCommissionPaymentAllocation" a
      JOIN "EmployeeCommissionPayment" p ON p.id=a."paymentId" WHERE p."employeeId"=${employeeId} GROUP BY 1
    )
    SELECT "businessDate", COALESCE(earned.amount,0) AS earned, COALESCE(paid.amount,0) AS paid,
      COALESCE(earned.amount,0) - COALESCE(paid.amount,0) AS unpaid, COALESCE(earned.unresolved,0) AS unresolved
    FROM earned FULL JOIN paid USING ("businessDate") ORDER BY "businessDate"
  `;
}

export const monetaryCents = (amount: Prisma.Decimal) => BigInt(amount.toFixed(2).replace(".", ""));
export function decimalCents(cents: bigint) {
  const zero = BigInt(0);
  const absolute = cents < zero ? -cents : cents;
  return (cents < zero ? "-" : "") + `${absolute / BigInt(100)}.${String(absolute % BigInt(100)).padStart(2, "0")}`;
}

export function allocateCommissionPayment(rows: readonly CommissionBalance[], amount: bigint, targetDay?: Date) {
  const zero = BigInt(0);
  const open = rows.filter(row => row.unpaid.gt(0) && (!targetDay || +row.businessDate === +targetDay)).map(row => ({
    businessDate: row.businessDate, remaining: monetaryCents(row.unpaid),
  }));
  const credit = [];
  for (const source of rows.filter(row => row.unpaid.lt(0))) {
    let remainingCredit = -monetaryCents(source.unpaid);
    for (const target of open) {
      if (target.businessDate <= source.businessDate) continue;
      const value = target.remaining < remainingCredit ? target.remaining : remainingCredit;
      if (value === zero) continue;
      target.remaining -= value;
      remainingCredit -= value;
      credit.push({ from: source.businessDate, to: target.businessDate, value });
      if (remainingCredit === zero) break;
    }
  }
  const cash = [];
  for (const day of open) {
    const value = day.remaining < amount ? day.remaining : amount;
    if (value === zero) continue;
    amount -= value;
    cash.push({ businessDate: day.businessDate, amount: decimalCents(value) });
  }
  return { credit, cash, unallocated: amount };
}

export async function applyCommissionCredits(
  tx: Prisma.TransactionClient, employeeId: string, credits: ReturnType<typeof allocateCommissionPayment>["credit"],
) {
  const paymentIds: string[] = [];
  for (const credit of credits) {
    const payment = await tx.employeeCommissionPayment.create({ data: {
      employeeId, kind: "CREDIT", requestKey: randomUUID(), amount: 0,
      reason: "Carry forward overpaid commission",
      allocations: { create: [
        { businessDate: credit.from, amount: decimalCents(-credit.value) },
        { businessDate: credit.to, amount: decimalCents(credit.value) },
      ] },
    }, select: { id: true } });
    paymentIds.push(payment.id);
  }
  return paymentIds;
}

export function commissionPaymentPlanKey(plan: ReturnType<typeof allocateCommissionPayment>) {
  return createHash("sha256").update(JSON.stringify({
    cash: plan.cash, credit: plan.credit.map(row => [row.from, row.to, row.value.toString()]),
  })).digest("hex");
}

export async function remainingSettlementAssumption(tx: Prisma.TransactionClient, employeeId: string, businessDate: Date) {
  const [result] = await tx.$queryRaw<{ amount: Prisma.Decimal }[]>`
    SELECT COALESCE(sum(a.amount), 0) AS amount
    FROM "EmployeeCommissionPaymentAllocation" a JOIN "EmployeeCommissionPayment" p ON p.id=a."paymentId"
    WHERE p."employeeId"=${employeeId} AND a."businessDate"=${businessDate}::date
      AND p.kind IN ('AUTOMATIC','REVERSE_ASSUMPTION')
  `;
  return monetaryCents(result.amount);
}

export async function reverseSettlementAssumption(tx: Prisma.TransactionClient, employeeId: string, businessDate: Date,
  amount: bigint, actorId: string, reason: string) {
  if (amount <= BigInt(0)) return;
  const reversal = decimalCents(-amount);
  await tx.employeeCommissionPayment.create({ data: {
    employeeId, kind: "REVERSE_ASSUMPTION", requestKey: randomUUID(), actorId, amount: reversal, reason,
    allocations: { create: { businessDate, amount: reversal } },
  } });
}
