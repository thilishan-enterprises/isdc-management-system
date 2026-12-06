"use server";

import { getActiveSession } from "@/lib/auth-guards";
import { employeeDay, withinEmployment } from "@/lib/employee-dates";
import { prisma } from "@/lib/prisma";
import { driverTaskId } from "@/lib/employee-driver";

export async function getDriverSuggestion(id: string, day: string, activity: "SALES" | "COLLECTIONS") {
  if (!await getActiveSession() || typeof id !== "string" || !/^[\w-]{1,150}$/.test(id) ||
    typeof day !== "string" || !["SALES", "COLLECTIONS"].includes(activity)) return null;
  const date = employeeDay(day);
  if (!date) return null;
  const employee = await prisma.employee.findUnique({ where: { id }, select: {
    isActive: true, joiningDate: true, resignationDate: true, employmentPeriods: true,
    drivesForSales: true, drivesForCollections: true,
    driverDays: { where: { day: date }, select: { assigned: true } },
    assignments: { where: { day: date, taskTypeId: driverTaskId, cancelledAt: null }, select: { id: true } },
  } });
  if (!employee?.isActive || !withinEmployment(day, employee)) return null;
  const decision = employee.driverDays[0]?.assigned;
  return {
    assigned: employee.assignments.length > 0,
    suggested: decision === undefined && (activity === "SALES" ? employee.drivesForSales : employee.drivesForCollections),
  };
}
