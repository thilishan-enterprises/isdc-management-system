"use server";

import { revalidatePath } from "next/cache";
import { getActiveSession } from "@/lib/auth-guards";
import { commissionDifference, commissionSource, lockEmployeeCommission } from "@/lib/employee-commission-adjustment";
import { parseProductCommission } from "@/lib/employee-commission-money";
import { prisma } from "@/lib/prisma";
import { commissionBalances, monetaryCents, remainingSettlementAssumption, reverseSettlementAssumption } from "@/lib/employee-commission-balances";

const failure = (error: string) => ({ ok: false as const, error });

export async function correctCommission(form: FormData) {
  const actor = await getActiveSession();
  if (!actor || !["ADMIN", "STAFF"].includes(actor.user.role)) return failure("Permission to correct commissions is required.");
  const sourceId = form.get("sourceId");
  const sourceType = form.get("sourceType");
  const requestKey = form.get("requestKey");
  const revision = form.get("revision");
  const value = form.get("amount");
  const reason = form.get("reason");
  if (typeof sourceId !== "string" || !sourceId || sourceId.length > 200 || typeof sourceType !== "string" ||
      !["SALES", "COLLECTIONS", "DRIVER"].includes(sourceType) || typeof value !== "string" ||
      typeof revision !== "string" || !/^\d{1,9}$/.test(revision) ||
      typeof requestKey !== "string" || !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(requestKey) ||
      typeof reason !== "string" || !reason.trim() || reason.trim().length > 500) return failure("Review the amount and add a reason.");
  try {
    const amount = parseProductCommission(value);
    if (amount === null) return failure("Enter the corrected commission amount.");
    const result = await prisma.$transaction(async tx => {
      const source = await commissionSource(tx, sourceType, sourceId);
      if (!source) return failure("Commission source is unavailable.");
      await lockEmployeeCommission(tx, source.employeeId);
      const replay = await tx.employeeCommissionAdjustment.findUnique({ where: { requestKey } });
      if (replay) {
        return replay.actorId === actor.user.id && replay.sourceType === sourceType && replay.sourceId === sourceId &&
          replay.revision === Number(revision) + 1 && replay.amount.eq(amount) && replay.reason === reason.trim()
          ? { ok: true as const, id: replay.id } : failure("This request key has already been used.");
      }
      const latest = await tx.employeeCommissionAdjustment.findFirst({
        where: { employeeId: source.employeeId, sourceType, sourceId }, orderBy: { revision: "desc" },
      });
      if ((latest?.revision ?? 0) !== Number(revision)) return failure("Commission has changed. Refresh the report before editing.");
      const priorAmount = latest?.amount ?? source.amount;
      if (priorAmount?.eq(amount)) return failure("Enter a different amount.");
      const record = await tx.employeeCommissionAdjustment.create({ data: {
        employeeId: source.employeeId, businessDate: source.businessDate, sourceType, sourceId, requestKey,
        revision: Number(revision) + 1, priorAmount, amount, difference: commissionDifference(amount, priorAmount),
        actorId: actor.user.id, reason: reason.trim(), postedAt: new Date(),
      } });
      if (record.difference.lt(0)) {
        const assumed = await remainingSettlementAssumption(tx, source.employeeId, source.businessDate);
        if (assumed > BigInt(0)) {
          const balance = (await commissionBalances(source.employeeId, tx))
            .find(row => +row.businessDate === +source.businessDate);
          if (balance?.unpaid.lt(0)) {
            const excess = -monetaryCents(balance.unpaid);
            await reverseSettlementAssumption(tx, source.employeeId, source.businessDate,
              excess < assumed ? excess : assumed, actor.user.id, reason.trim());
          }
        }
      }
      await tx.auditLog.create({ data: {
        userId: actor.user.id, entityType: "EmployeeCommissionAdjustment", entityId: record.id,
        action: "EMPLOYEE_COMMISSION_CORRECTED", reason: reason.trim(), afterData: {
          sourceType, sourceId, priorAmount: priorAmount?.toFixed(2) ?? null,
          amount: amount.toFixed(2), difference: record.difference.toFixed(2),
        },
      } });
      return { ok: true as const, id: record.id };
    });
    if (result.ok) {
      revalidatePath("/employees", "layout");
      revalidatePath("/sales/employee-commissions");
    }
    return result;
  } catch {
    return failure("Could not confirm the correction. Check the report before trying again.");
  }
}
