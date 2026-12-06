"use server";

import { revalidatePath } from "next/cache";
import { getActiveSession } from "@/lib/auth-guards";
import { dateText, employeeDay } from "@/lib/employee-dates";
import { parseProductCommission } from "@/lib/employee-commission-money";
import { prisma } from "@/lib/prisma";

export async function saveCommissionSettings(form: FormData) {
  const actor = await getActiveSession();
  if (actor?.user.role !== "ADMIN") return { ok: false as const, error: "Only administrators can update commission settings." };

  const rawRate = form.get("collectionRate");
  const rawDriver = form.get("driverDailyAmount");
  const rawDate = form.get("settlementActivation");
  const version = form.get("version");
  const reason = form.get("reason");
  if (typeof rawRate !== "string" || typeof rawDriver !== "string" || typeof rawDate !== "string" ||
      typeof version !== "string" || !/^\d+$/.test(version) || Number(version) > 2_147_483_646 ||
      typeof reason !== "string" || reason.trim().length < 5 || reason.length > 1000) {
    return { ok: false as const, error: "Enter valid rates, a date and a reason." };
  }

  try {
    const collectionRate = parseProductCommission(rawRate);
    const driverDailyAmount = parseProductCommission(rawDriver);
    const settlementActivation = rawDate ? employeeDay(rawDate) : null;
    if (!collectionRate || collectionRate.gt(100) || !driverDailyAmount || (rawDate && !settlementActivation)) {
      return { ok: false as const, error: "Enter a percentage from 0 to 100, a nonnegative driver amount, and a valid activation date if applicable." };
    }
    const automaticSettlement = form.get("automaticSettlement") === "on";
    const saved = await prisma.$transaction(async tx => {
      const before = await tx.employeeCommissionSettings.findUniqueOrThrow({ where: { id: 1 } });
      if (before.version !== Number(version)) return false;
      const change = await tx.employeeCommissionSettings.updateMany({
        where: { id: 1, version: Number(version) },
        data: { collectionRate, driverDailyAmount, settlementActivation, automaticSettlement, version: { increment: 1 } },
      });
      if (!change.count) return false;
      await tx.auditLog.create({ data: {
        userId: actor.user.id, entityType: "EmployeeCommissionSettings", entityId: "1", action: "EMPLOYEE_COMMISSION_SETTINGS_UPDATED",
        reason: reason.trim(), beforeData: {
          collectionRate: before.collectionRate.toFixed(2), driverDailyAmount: before.driverDailyAmount.toFixed(2),
          automaticSettlement: before.automaticSettlement, settlementActivation: dateText(before.settlementActivation) || null,
          version: before.version,
        }, afterData: {
          collectionRate: collectionRate.toFixed(2), driverDailyAmount: driverDailyAmount.toFixed(2),
          automaticSettlement, settlementActivation: dateText(settlementActivation) || null, version: before.version + 1,
        },
      } });
      return true;
    });
    if (!saved) return { ok: false as const, error: "Commission settings changed. Refresh before saving." };
    revalidatePath("/employees/commissions/settings");
    return { ok: true as const, id: undefined };
  } catch {
    return { ok: false as const, error: "The commission settings could not be saved. Review the values and try again." };
  }
}
