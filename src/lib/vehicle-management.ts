import { Prisma } from "@/generated/prisma/client";
import { dateText } from "./employee-dates";
import { lockEmployeeDriverDays, type EmployeeDriverDayLockInput } from "./employee-driver";
export { addCalendarMonths } from "./vehicle-date";
export { vehicleMaintenanceStatus } from "./vehicle-maintenance-status";

export type VehicleSourceType = "SALES" | "COLLECTION" | "BATCH" | "MANUAL" | "ASSIGNMENT";

export function normalizeVehicleRegistration(value: string) {
  const display = value.trim().replace(/\s+/g, " ").toUpperCase();
  return display ? { display, normalized: display.replace(/\s/g, "") } : null;
}

export function latestMaintenanceDate(openingDate: Date | null, recordedDates: readonly Date[]) {
  return recordedDates.reduce<Date | null>((latest, value) => !latest || value > latest ? value : latest, openingDate);
}

export function dateOnly(value: Date | null | undefined) {
  return value ? dateText(value) : null;
}

export type VehicleDriverDayLockInput = EmployeeDriverDayLockInput & { vehicleId: string };

export function orderedVehicleDriverDayLocks(inputs: readonly VehicleDriverDayLockInput[]) {
  const keys = [...new Set(inputs.map(({ employeeId, vehicleId, day }) => {
    if (!employeeId || employeeId.length > 150 || !vehicleId || vehicleId.length > 150 || Number.isNaN(day.getTime())) {
      throw new Error("INVALID_VEHICLE_DRIVER_DAY_LOCK_SCOPE");
    }
    return `${employeeId}:${vehicleId}:${dateText(day)}`;
  }))].sort((left, right) => left.localeCompare(right));
  if (keys.length > 500) throw new Error("INVALID_VEHICLE_DRIVER_DAY_LOCK_SCOPE");
  return keys;
}

export async function lockVehicleDriverDays(
  tx: Prisma.TransactionClient,
  inputs: readonly VehicleDriverDayLockInput[],
) {
  for (const key of orderedVehicleDriverDayLocks(inputs)) {
    await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtext('vehicle-driver-day'), hashtext(${key}))`;
  }
}

export async function lockVehiclesForShare(tx: Prisma.TransactionClient, vehicleIds: readonly string[]) {
  const orderedIds = [...new Set(vehicleIds)].sort((left, right) => left.localeCompare(right));
  if (!orderedIds.length) return [] as string[];
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM "Vehicle" WHERE id IN (${Prisma.join(orderedIds)}) ORDER BY id FOR SHARE
  `;
  return rows.map(row => row.id);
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
  input: { actorId: string; employeeId: string; vehicleId: string; day: Date; sourceType: VehicleSourceType; sourceId: string; sourceMustBeNew?: boolean },
) {
  const dayText = dateText(input.day);
  await lockEmployeeDriverDays(tx, [{ employeeId: input.employeeId, day: input.day }]);
  await lockVehicleDriverDays(tx, [{ employeeId: input.employeeId, vehicleId: input.vehicleId, day: input.day }]);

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
    if (input.sourceMustBeNew) throw new Error("This sale vehicle source key is already in use.");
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
