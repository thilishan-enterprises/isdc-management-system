import type { Prisma } from "@/generated/prisma/client";
import { dateText } from "./employee-dates";

export type VehicleSourceType = "SALES" | "COLLECTION" | "BATCH" | "MANUAL" | "ASSIGNMENT";

export function normalizeVehicleRegistration(value: string) {
  const display = value.trim().replace(/\s+/g, " ").toUpperCase();
  return display ? { display, normalized: display.replace(/\s/g, "") } : null;
}

export function latestMaintenanceDate(openingDate: Date | null, recordedDates: readonly Date[]) {
  return recordedDates.reduce<Date | null>((latest, value) => !latest || value > latest ? value : latest, openingDate);
}

export function addCalendarMonths(day: string, months: number) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isSafeInteger(months) || months < 1 || months > 120) return null;
  const [year, month, date] = day.split("-").map(Number);
  const index = year * 12 + (month - 1) + months;
  const targetYear = Math.floor(index / 12);
  const targetMonth = (index % 12) + 1;
  const lastDay = new Date(Date.UTC(targetYear, targetMonth, 0)).getUTCDate();
  return `${String(targetYear).padStart(4, "0")}-${String(targetMonth).padStart(2, "0")}-${String(Math.min(date, lastDay)).padStart(2, "0")}`;
}

export function vehicleMaintenanceStatus(nextDate: string | null, today: string, soonDays = 7) {
  if (!nextDate) return "NOT_SCHEDULED" as const;
  const diff = Math.floor((Date.parse(`${nextDate}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
  if (diff < 0) return "OVERDUE" as const;
  if (diff === 0) return "DUE_TODAY" as const;
  if (diff <= soonDays) return "DUE_SOON" as const;
  return "UP_TO_DATE" as const;
}

export function dateOnly(value: Date | null | undefined) {
  return value ? dateText(value) : null;
}

export function centsOf(value: Prisma.Decimal | string | number | null | undefined) {
  if (value === null || value === undefined) return null;
  const text = typeof value === "object" ? value.toFixed(2) : String(value);
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(text);
  if (!match) return null;
  return BigInt(match[1]) * BigInt(100) + BigInt((match[2] ?? "").padEnd(2, "0"));
}

export async function recordVehicleDriverDay(
  tx: Prisma.TransactionClient,
  input: { actorId: string; employeeId: string; vehicleId: string; day: Date; sourceType: VehicleSourceType; sourceId: string },
) {
  const dayText = dateText(input.day);
  const lockKey = `${input.employeeId}:${input.vehicleId}:${dayText}`;
  await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtext('vehicle-driver-day'), hashtext(${lockKey}))`;

  const vehicles = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM "Vehicle"
    WHERE id=${input.vehicleId} AND ("isActive" OR ("deactivatedAt" IS NOT NULL AND ${input.day}::date <= "deactivatedAt"))
    FOR SHARE
  `;
  if (!vehicles.length) throw new Error("Select an active vehicle for this date.");

  const driver = await tx.employeeDriverDay.findUnique({
    where: { employeeId_day: { employeeId: input.employeeId, day: input.day } },
    select: { assigned: true },
  });
  if (!driver?.assigned) throw new Error("Assign the Driver duty before associating a vehicle.");

  const existing = await tx.vehicleDriverDay.findUnique({
    where: { employeeId_vehicleId_day: { employeeId: input.employeeId, vehicleId: input.vehicleId, day: input.day } },
    select: { id: true, isActive: true },
  });
  const daily = await tx.vehicleDriverDay.upsert({
    where: { employeeId_vehicleId_day: { employeeId: input.employeeId, vehicleId: input.vehicleId, day: input.day } },
    create: { employeeId: input.employeeId, vehicleId: input.vehicleId, day: input.day, actorId: input.actorId },
    update: { isActive: true, removedAt: null, removedById: null, removalReason: null },
    select: { id: true },
  });
  const inserted = await tx.vehicleDriverSource.createMany({
    data: [{ vehicleDayId: daily.id, sourceType: input.sourceType, sourceId: input.sourceId, actorId: input.actorId }],
    skipDuplicates: true,
  });
  if (!inserted.count) {
    const source = await tx.vehicleDriverSource.findUnique({ where: { sourceType_sourceId: { sourceType: input.sourceType, sourceId: input.sourceId } }, select: { id: true, vehicleDayId: true, isActive: true } });
    if (source?.vehicleDayId !== daily.id) throw new Error("This source is already associated with another vehicle.");
    if (!source.isActive) await tx.vehicleDriverSource.update({ where: { id: source.id }, data: { isActive: true, removedAt: null, removedById: null, removalReason: null } });
  }
  if (!existing || !existing.isActive) await tx.auditLog.create({ data: {
    userId: input.actorId, entityType: "VehicleDriverDay", entityId: daily.id,
    action: existing ? "VEHICLE_DRIVER_REASSOCIATED" : "VEHICLE_DRIVER_ASSOCIATED",
    beforeData: existing ? { isActive: existing.isActive } : undefined,
    afterData: { employeeId: input.employeeId, vehicleId: input.vehicleId, day: dayText, sourceType: input.sourceType, sourceId: input.sourceId, isActive: true },
  } });
  return daily.id;
}
