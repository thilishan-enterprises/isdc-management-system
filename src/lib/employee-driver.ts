import type { Prisma } from "@/generated/prisma/client";
import { dateText } from "./employee-dates";
import { lockEmployeeCommission } from "./employee-commission-adjustment";
import { lockCommissionRates, parseCommissionRate } from "./commission-settings";

export const driverTaskId = "employee-task-driver";
export type DriverDecision = "assign" | "decline" | "suggested";
type Origin = "SALES" | "COLLECTIONS" | "ASSIGNMENT" | "COPY";

export type DriverRateChange = { previous: string | null; current: string };

export class DriverRateChanged extends Error {
  constructor(readonly change: DriverRateChange) {
    super("Review the current daily Driver commission before posting.");
  }
}

export async function recordDriverDecision(
  tx: Prisma.TransactionClient, employeeId: string, day: Date, actor: string, decision: DriverDecision, source: Origin,
  reviewedRate?: string | null,
) {
  // Sale and Collection already hold this share lock before their employee locks.
  const rates = decision === "decline" ? null : await lockCommissionRates(tx);
  const key = employeeId + ":" + dateText(day);
  await lockEmployeeCommission(tx, employeeId);
  await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtext('employee-driver-day'), hashtext(${key}))`;
  const where = { employeeId_day: { employeeId, day } };
  const prior = await tx.employeeDriverDay.findUnique({ where });
  const identity = { employeeId, day, taskTypeId: driverTaskId };
  if (prior?.assigned) {
    if (decision === "assign") {
      const result = await tx.employeeAssignment.updateMany({ where: { ...identity, cancelledAt: { not: null } },
        data: { cancelledAt: null, version: { increment: 1 }, updatedById: actor } });
      if (result.count) await tx.auditLog.create({ data: {
        userId: actor, entityType: "EmployeeDriverDay", entityId: key, action: "EMPLOYEE_DRIVER_REINSTATED",
        reason: "Explicitly reassigned Driver duty without a second earning", afterData: { source },
      } });
    }
    return;
  }
  if (prior && decision !== "assign") return;
  const assigned = decision !== "decline";
  if (decision === "suggested") {
    const employee = await tx.employee.findUniqueOrThrow({ where: { id: employeeId },
      select: { drivesForSales: true, drivesForCollections: true } });
    if (!(source === "SALES" ? employee.drivesForSales : employee.drivesForCollections)) return;
  }
  const now = new Date();
  const settings = assigned ? rates : null;
  if (settings && reviewedRate !== undefined) {
    const previous = typeof reviewedRate === "string" ? parseCommissionRate("driverDailyAmount", reviewedRate) : null;
    if (!previous?.eq(settings.driverDailyAmount)) {
      throw new DriverRateChanged({ previous: previous?.toFixed(2) ?? null, current: settings.driverDailyAmount.toFixed(2) });
    }
  }
  const after = await tx.employeeDriverDay.upsert({ where,
    create: { employeeId, day, assigned, source, amount: settings?.driverDailyAmount, postedAt: now },
    update: { assigned, source, amount: settings?.driverDailyAmount ?? null, postedAt: now },
  });
  if (assigned) {
    await tx.employeeAssignment.upsert({
      where: { employeeId_day_taskTypeId: identity },
      create: { ...identity, rate: 0, updatedById: actor, createdById: actor },
      update: { cancelledAt: null, updatedById: actor, version: { increment: 1 } },
    });
  }
  await tx.auditLog.create({ data: {
    userId: actor, entityType: "EmployeeDriverDay", entityId: key,
    action: assigned ? "EMPLOYEE_DRIVER_ASSIGNED" : "EMPLOYEE_DRIVER_DECLINED",
    beforeData: { assigned: prior?.assigned ?? null },
    afterData: { assigned, source, amount: after.amount?.toFixed(2) ?? null, settingsVersion: settings?.version ?? null },
  } });
}
