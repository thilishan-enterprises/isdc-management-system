"use server";

import { Prisma } from "@/generated/prisma/client";
import { revalidatePath } from "next/cache";
import { getActiveSession } from "@/lib/auth-guards";
import { allocateCommissionPayment, applyCommissionCredits, commissionBalances, commissionPaymentPlanKey, decimalCents, monetaryCents,
  remainingSettlementAssumption, reverseSettlementAssumption } from "@/lib/employee-commission-balances";
import { lockEmployeeCommission } from "@/lib/employee-commission-adjustment";
import { parseProductCommission } from "@/lib/employee-commission-money";
import { employeeDay } from "@/lib/employee-dates";
import { dateText as isoDay } from "@/lib/employee-dates";
import { collectionDay } from "@/lib/collection-money";
import { prisma } from "@/lib/prisma";
import { settleCompletedCommissionDays } from "@/lib/employee-commission-settlement";

const failure = (error: string) => ({ ok: false as const, error });

export async function previewCommissionPayment(employeeId: string, actualDay: string, amount: string, targetDay?: string) {
  const actor = await getActiveSession();
  if (!actor || !["ADMIN", "STAFF"].includes(actor.user.role)) return failure("Permission to record commission payments is required.");
  if (typeof employeeId !== "string" || !/^[\w-]{1,150}$/.test(employeeId) ||
    typeof actualDay !== "string" || actualDay > collectionDay() || typeof amount !== "string") return failure("Enter a valid payment amount and date.");
  try {
    const date = employeeDay(actualDay);
    const target = targetDay && typeof targetDay === "string" ? employeeDay(targetDay) : null;
    const parsed = parseProductCommission(amount);
    if (!date || !parsed || parsed.lte(0) || (targetDay && (!target || target > date))) {
      return failure("Enter a positive amount and a payment date on or after the selected business date.");
    }
    const balances = (await commissionBalances(employeeId)).filter(row => row.businessDate <= date);
    const plan = allocateCommissionPayment(balances, monetaryCents(parsed), target ?? undefined);
    if (plan.unallocated > BigInt(0)) return failure("Payment exceeds the known payable balance after credits.");
    return { ok: true as const, key: commissionPaymentPlanKey(plan),
      cash: plan.cash.map(row => ({ day: isoDay(row.businessDate), amount: row.amount })),
      credits: plan.credit.map(row => ({ from: isoDay(row.from), to: isoDay(row.to), amount: decimalCents(row.value) })),
    };
  } catch { return failure("Could not preview the requested payment."); }
}

export async function catchUpCommissionSettlements() {
  const actor = await getActiveSession();
  if (actor?.user.role !== "ADMIN") return failure("Only administrators can run settlement catch-up.");
  try {
    await settleCompletedCommissionDays();
    revalidatePath("/sales/employee-commissions");
    return { ok: true as const, id: undefined };
  } catch {
    return failure("Settlement did not finish. You can retry the catch-up.");
  }
}

export async function recordCommissionPayment(form: FormData) {
  const actor = await getActiveSession();
  if (!actor || !["ADMIN", "STAFF"].includes(actor.user.role)) return failure("Permission to record commission payments is required.");
  const employeeId = form.get("employeeId");
  const requestKey = form.get("requestKey");
  const value = form.get("amount");
  const actualDay = form.get("actualDay");
  const reviewedPlan = form.get("reviewedPlan");
  const rawTarget = form.get("targetDay");
  if (typeof employeeId !== "string" || !/^[\w-]{1,150}$/.test(employeeId) ||
    typeof requestKey !== "string" || !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(requestKey) ||
    typeof value !== "string" || typeof actualDay !== "string" || actualDay > collectionDay()) return failure("Enter a valid payment amount and date.");
  const date = employeeDay(actualDay);
  if (!date) return failure("Enter a valid payment date.");
  const target = typeof rawTarget === "string" ? employeeDay(rawTarget) : null;
  if (rawTarget !== null && (!target || target > date)) return failure("The payment date cannot precede the selected business date.");
  try {
    const payment = parseProductCommission(value);
    if (!payment || payment.lte(0)) return failure("Enter a positive payment amount.");
    const result = await prisma.$transaction(async tx => {
      await lockEmployeeCommission(tx, employeeId);
      const replay = await tx.employeeCommissionPayment.findUnique({ where: { requestKey } });
      if (replay) return replay.kind === "MANUAL" && replay.employeeId === employeeId && replay.actorId === actor.user.id &&
        replay.amount.eq(payment) && replay.actualDay?.getTime() === date.getTime() &&
        replay.reason === (target ? "Daily commission payment for " + isoDay(target) : null)
        ? { ok: true as const, id: replay.id } : failure("This payment request key has already been used.");
      const balances = (await commissionBalances(employeeId, tx)).filter(row => row.businessDate <= date);
      const plan = allocateCommissionPayment(balances, monetaryCents(payment), target ?? undefined);
      if (plan.unallocated > BigInt(0)) return failure("Payment exceeds the known payable balance after credits.");
      if (reviewedPlan !== null && reviewedPlan !== commissionPaymentPlanKey(plan)) {
        return failure("Balances changed after review. Review the payment again.");
      }
      await applyCommissionCredits(tx, employeeId, plan.credit);
      const record = await tx.employeeCommissionPayment.create({ data: {
        employeeId, kind: "MANUAL", requestKey, amount: payment, actorId: actor.user.id, actualDay: date,
        reason: target ? "Daily commission payment for " + isoDay(target) : null,
        allocations: { create: plan.cash },
      } });
      await tx.auditLog.create({ data: {
        userId: actor.user.id, entityType: "EmployeeCommissionPayment", entityId: record.id, action: "EMPLOYEE_COMMISSION_PAID",
        afterData: { employeeId, actualDay, amount: payment.toFixed(2), allocations: plan.cash },
      } });
      return { ok: true as const, id: record.id };
    });
    if (result.ok) {
      revalidatePath("/employees", "layout");
      revalidatePath("/sales/employee-commissions");
    }
    return result;
  } catch {
    return failure("Could not confirm payment. Check the payment history before trying again.");
  }
}

export async function changeSettlementPolicy(form: FormData) {
  const actor = await getActiveSession();
  if (!actor || !["ADMIN", "STAFF"].includes(actor.user.role)) return failure("Permission to review settlement is required.");
  const employeeId = form.get("employeeId");
  const dateText = form.get("day");
  const reason = form.get("reason");
  const restore = form.get("restore") === "1";
  if (typeof employeeId !== "string" || !/^[\w-]{1,150}$/.test(employeeId) || typeof dateText !== "string" ||
    dateText > collectionDay() || typeof reason !== "string" || !reason.trim() || reason.trim().length > 500) {
    return failure("Enter a valid business date and reason.");
  }
  const businessDate = employeeDay(dateText);
  if (!businessDate) return failure("Enter a valid business date.");
  try {
    const result = await prisma.$transaction(async tx => {
      await lockEmployeeCommission(tx, employeeId);
      const where = { employeeId_businessDate: { employeeId, businessDate } };
      const previous = await tx.employeeCommissionDayPolicy.findUnique({ where, include: { automaticPayment: true } });
      if (restore) {
        if (previous?.state !== "UNPAID") return failure("Only an unpaid exception can be returned to automatic review.");
        await tx.employeeCommissionDayPolicy.delete({ where });
        await tx.auditLog.create({ data: {
          userId: actor.user.id, entityType: "EmployeeCommissionDayPolicy", entityId: employeeId + ":" + dateText,
          action: "EMPLOYEE_COMMISSION_AUTOMATIC_RESTORED", reason: reason.trim(), afterData: { state: "AUTOMATIC_REVIEW" },
        } });
        return { ok: true as const, id: employeeId };
      }
      if (previous?.state === "UNPAID" || previous?.state === "REVERSED") return { ok: true as const, id: employeeId };
      const automatic = previous?.state === "ASSUMED" ? previous.automaticPayment : null;
      if (automatic) {
        const remaining = await remainingSettlementAssumption(tx, employeeId, businessDate);
        await reverseSettlementAssumption(tx, employeeId, businessDate, remaining, actor.user.id, reason.trim());
      }
      const state = automatic ? "REVERSED" : "UNPAID";
      if (previous) await tx.employeeCommissionDayPolicy.update({ where, data: { state } });
      else await tx.employeeCommissionDayPolicy.create({ data: { employeeId, businessDate, state } });
      await tx.auditLog.create({ data: {
        userId: actor.user.id, entityType: "EmployeeCommissionDayPolicy", entityId: employeeId + ":" + dateText,
        action: automatic ? "EMPLOYEE_COMMISSION_ASSUMPTION_REVERSED" : "EMPLOYEE_COMMISSION_UNPAID",
        reason: reason.trim(), afterData: { state, originalAssumption: automatic?.id ?? null },
      } });
      return { ok: true as const, id: employeeId };
    });
    revalidatePath("/employees", "layout");
    revalidatePath("/sales/employee-commissions");
    return result;
  } catch (error) {
    console.error("Commission settlement exception failed.", {
      code: error instanceof Prisma.PrismaClientKnownRequestError ? error.code : "UNEXPECTED",
    });
    return failure("Could not confirm this settlement change. Review the payment history.");
  }
}
