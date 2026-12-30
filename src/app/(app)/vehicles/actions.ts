"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { Prisma } from "@/generated/prisma/client";
import { requireUser } from "@/lib/auth-guards";
import { employedOnSql } from "@/lib/employee-employment";
import { recordDriverDecision } from "@/lib/employee-driver";
import { prisma } from "@/lib/prisma";
import { addCalendarMonths, latestMaintenanceDate, normalizeVehicleRegistration, recordVehicleDriverDay } from "@/lib/vehicle-management";
import { parseVehicleMetadata } from "@/lib/vehicle-metadata";

const dayPattern = /^\d{4}-\d{2}-\d{2}$/;
function field(form: FormData, name: string) { const value = form.get(name); return typeof value === "string" ? value.trim() : ""; }
function day(value: string) { if (!dayPattern.test(value)) return null; const parsed = new Date(`${value}T00:00:00.000Z`); return Number.isNaN(+parsed) || parsed.toISOString().slice(0, 10) !== value ? null : parsed; }
function dateText(value: Date | null) { return value?.toISOString().slice(0, 10) ?? null; }
function decimal(value: string, positive = false) {
  if (!/^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/.test(value)) return null;
  const amount = new Prisma.Decimal(value);
  return positive && amount.lte(0) ? null : amount;
}
function invalidate() { for (const path of ["/vehicles", "/vehicles/directory", "/vehicles/maintenance", "/sales", "/sales/new", "/collections", "/collections/batch", "/employees/assignments"]) revalidatePath(path); }
function errorText(error: unknown) {
  if (error instanceof Error && /active vehicle|Driver duty|employment period|source is already|registration|maintenance|expense|changed/i.test(error.message)) return error.message;
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return "That registration number is already in use.";
  console.error("Vehicle operation could not be completed.");
  return "Could not save the vehicle change. Refresh and try again.";
}

export async function readVehicleSelectionInfo(id: string) {
  await requireUser();
  if (!id || id.length > 64) return null;
  return prisma.vehicle.findUnique({
    where: { id },
    select: { id: true, name: true, registrationNumber: true, vehicleType: true, notes: true, version: true, isActive: true, currentOdometerKm: true, licenceExpiryDate: true, insuranceExpiryDate: true, lastMaintenanceDate: true, nextMaintenanceDate: true },
  }).then(vehicle => vehicle ? {
    ...vehicle,
    lastMaintenanceDate: vehicle.lastMaintenanceDate?.toISOString().slice(0, 10) ?? "",
    nextMaintenanceDate: vehicle.nextMaintenanceDate?.toISOString().slice(0, 10) ?? "",
    licenceExpiryDate: vehicle.licenceExpiryDate?.toISOString().slice(0, 10) ?? "",
    insuranceExpiryDate: vehicle.insuranceExpiryDate?.toISOString().slice(0, 10) ?? "",
  } : null);
}

async function withSerializableRetry<T>(operation: () => Promise<T>, retryCodes = ["P2034"]) {
  for (let attempt = 0; ; attempt += 1) {
    try { return await operation(); }
    catch (error) {
      const code = error && typeof error === "object" && "code" in error ? error.code : undefined;
      if (attempt >= 3 || !retryCodes.includes(String(code))) throw error;
      await new Promise(resolve => setTimeout(resolve, 12 + Math.random() * 36));
    }
  }
}

export async function registerVehicle(form: FormData) {
  const session = await requireUser();
  const name = field(form, "name"), registration = normalizeVehicleRegistration(field(form, "registrationNumber"));
  const type = field(form, "vehicleType"), notes = field(form, "notes");
  const last = field(form, "lastMaintenanceDate"), next = field(form, "nextMaintenanceDate");
  const metadata = parseVehicleMetadata({ currentOdometerKm: field(form, "currentOdometerKm"), licenceExpiryDate: field(form, "licenceExpiryDate"), insuranceExpiryDate: field(form, "insuranceExpiryDate") });
  if (!name || name.length > 120 || !registration || registration.display.length > 32 || type.length > 40 || notes.length > 2000) return { success: false as const, error: "Enter a vehicle name, valid registration number and concise details." };
  if (!metadata.success) return metadata;
  const lastDate = last ? day(last) : null, nextDate = next ? day(next) : null;
  if ((last && !lastDate) || (next && !nextDate) || (nextDate && lastDate && nextDate <= lastDate)) return { success: false as const, error: "Enter valid maintenance dates. The next date must follow the last maintenance date." };
  try {
    const vehicle = await withSerializableRetry(() => prisma.$transaction(async tx => {
      const duplicate = await tx.vehicle.findUnique({ where: { registrationNormalized: registration.normalized }, select: { id: true } });
      if (duplicate) throw new Error("That registration number is already in use.");
      const created = await tx.vehicle.create({ data: {
        name, registrationNumber: registration.display, registrationNormalized: registration.normalized,
        vehicleType: type || null, notes: notes || null, lastMaintenanceDate: lastDate, nextMaintenanceDate: nextDate,
        currentOdometerKm: metadata.currentOdometerKm, licenceExpiryDate: metadata.licenceExpiryDate, insuranceExpiryDate: metadata.insuranceExpiryDate,
      } });
      if (nextDate) await tx.vehicleMaintenanceSchedule.create({ data: { vehicleId: created.id, nextDate, reason: "Initial schedule", actorId: session.user.id } });
      await tx.auditLog.create({ data: { userId: session.user.id, entityType: "Vehicle", entityId: created.id, action: "VEHICLE_REGISTERED", afterData: { name, registrationNumber: registration.display, vehicleType: type || null, lastMaintenanceDate: last || null, nextMaintenanceDate: next || null, currentOdometerKm: metadata.currentOdometerKm, licenceExpiryDate: dateText(metadata.licenceExpiryDate), insuranceExpiryDate: dateText(metadata.insuranceExpiryDate) } } });
      return created;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }));
    invalidate();
    return { success: true as const, id: vehicle.id };
  } catch (error) { return { success: false as const, error: errorText(error) }; }
}

export async function updateVehicle(form: FormData) {
  const session = await requireUser();
  const id = field(form, "id"), name = field(form, "name"), reg = normalizeVehicleRegistration(field(form, "registrationNumber"));
  const type = field(form, "vehicleType"), notes = field(form, "notes"), version = Number(field(form, "version"));
  const metadata = parseVehicleMetadata({ currentOdometerKm: field(form, "currentOdometerKm"), licenceExpiryDate: field(form, "licenceExpiryDate"), insuranceExpiryDate: field(form, "insuranceExpiryDate") });
  if (!id || id.length > 100 || !name || name.length > 120 || !reg || reg.display.length > 32 || type.length > 40 || notes.length > 2000 || !Number.isSafeInteger(version)) return { success: false as const, error: "Enter valid vehicle details." };
  if (!metadata.success) return metadata;
  try {
    await prisma.$transaction(async tx => {
      const before = await tx.vehicle.findUnique({ where: { id } });
      if (!before || before.version !== version) throw new Error("Vehicle details changed. Refresh before saving.");
      await tx.$queryRaw`SELECT id FROM "Vehicle" WHERE id=${id} FOR UPDATE`;
      const duplicate = await tx.vehicle.findUnique({ where: { registrationNormalized: reg.normalized }, select: { id: true } });
      if (duplicate && duplicate.id !== id) throw new Error("That registration number is already in use.");
      const after = await tx.vehicle.update({ where: { id }, data: { name, registrationNumber: reg.display, registrationNormalized: reg.normalized, vehicleType: type || null, notes: notes || null, currentOdometerKm: metadata.currentOdometerKm, licenceExpiryDate: metadata.licenceExpiryDate, insuranceExpiryDate: metadata.insuranceExpiryDate, version: { increment: 1 } } });
      await tx.auditLog.create({ data: { userId: session.user.id, entityType: "Vehicle", entityId: id, action: "VEHICLE_METADATA_UPDATED", beforeData: { name: before.name, registrationNumber: before.registrationNumber, vehicleType: before.vehicleType, notes: before.notes, currentOdometerKm: before.currentOdometerKm, licenceExpiryDate: dateText(before.licenceExpiryDate), insuranceExpiryDate: dateText(before.insuranceExpiryDate) }, afterData: { name, registrationNumber: reg.display, vehicleType: type || null, notes: notes || null, currentOdometerKm: metadata.currentOdometerKm, licenceExpiryDate: dateText(metadata.licenceExpiryDate), insuranceExpiryDate: dateText(metadata.insuranceExpiryDate) } } });
      return after;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    invalidate();
    return { success: true as const };
  } catch (error) { return { success: false as const, error: errorText(error) }; }
}

export async function changeVehicleStatus(form: FormData) {
  const session = await requireUser();
  const id = field(form, "id"), version = Number(field(form, "version")), active = field(form, "active") === "true";
  const reason = field(form, "reason");
  if (!id || !Number.isSafeInteger(version) || reason.length < 5 || reason.length > 500) return { success: false as const, error: "Enter a reason of at least five characters." };
  try {
    await prisma.$transaction(async tx => {
      const before = await tx.vehicle.findUnique({ where: { id } });
      if (!before || before.version !== version || before.isActive === active) throw new Error("Vehicle status changed. Refresh and try again.");
      const today = day(new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Colombo" }).format(new Date()))!;
      const after = await tx.vehicle.update({ where: { id }, data: { isActive: active, deactivatedAt: active ? null : today, version: { increment: 1 } } });
      await tx.auditLog.create({ data: { userId: session.user.id, entityType: "Vehicle", entityId: id, action: active ? "VEHICLE_REACTIVATED" : "VEHICLE_DEACTIVATED", reason, beforeData: { isActive: before.isActive, deactivatedAt: before.deactivatedAt }, afterData: { isActive: active, deactivatedAt: after.deactivatedAt } } });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    invalidate();
    return { success: true as const };
  } catch (error) { return { success: false as const, error: errorText(error) }; }
}

export async function recordMaintenance(form: FormData) {
  const session = await requireUser();
  const vehicleId = field(form, "vehicleId"), maintenanceDay = day(field(form, "maintenanceDate"));
  const description = field(form, "description"), rawCost = field(form, "cost"), mode = field(form, "scheduleMode");
  const monthsRaw = field(form, "intervalMonths"), manualRaw = field(form, "manualNextDate");
  const requestKey = field(form, "requestKey");
  if (!vehicleId || !maintenanceDay || !description || description.length > 500) return { success: false as const, error: "Enter the maintenance date and a description." };
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(requestKey)) return { success: false as const, error: "Refresh the form and try again." };
  const today = day(new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Colombo" }).format(new Date()))!;
  if (maintenanceDay > today) return { success: false as const, error: "Completed maintenance cannot be dated in the future." };
  const cost = rawCost ? decimal(rawCost) : null;
  if (rawCost && !cost) return { success: false as const, error: "Enter a nonnegative cost with up to two decimal places." };
  let next: Date | null = null;
  if (mode === "interval") {
    const months = Number(monthsRaw), dateText = addCalendarMonths(maintenanceDay.toISOString().slice(0, 10), months);
    if (!dateText) return { success: false as const, error: "Choose a positive maintenance interval." };
    next = day(dateText);
  } else if (mode === "manual") {
    next = day(manualRaw);
    if (!next) return { success: false as const, error: "Choose a valid next maintenance date." };
  } else if (mode !== "none") return { success: false as const, error: "Choose how the next maintenance will be scheduled." };
  if (next && next <= maintenanceDay) return { success: false as const, error: "The next maintenance date must follow the completed service." };
  try {
    const outcome = await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "Vehicle" WHERE id=${vehicleId} FOR UPDATE`;
      const replay = await tx.vehicleMaintenance.findUnique({ where: { requestKey } });
      if (replay) {
        const same = replay.vehicleId === vehicleId && +replay.maintenanceDate === +maintenanceDay &&
          replay.description === description && (replay.cost?.toFixed(2) ?? null) === (cost?.toFixed(2) ?? null) &&
          (replay.scheduledNextDate?.getTime() ?? null) === (next?.getTime() ?? null);
        if (!same) throw new Error("This maintenance request was already used with different details.");
        return "replay" as const;
      }
      const vehicle = await tx.vehicle.findUnique({ where: { id: vehicleId }, select: { id: true, isActive: true, deactivatedAt: true, lastMaintenanceDate: true } });
      if (!vehicle) throw new Error("Vehicle not found.");
      if (!vehicle.isActive && (!vehicle.deactivatedAt || maintenanceDay > vehicle.deactivatedAt)) throw new Error("Inactive vehicles accept maintenance history only through their deactivation date.");
      const saved = await tx.vehicleMaintenance.create({ data: { vehicleId, maintenanceDate: maintenanceDay, description, cost, scheduledNextDate: next, actorId: session.user.id, requestKey } });
      const newest = await tx.vehicleMaintenance.findFirst({ where: { vehicleId }, orderBy: [{ maintenanceDate: "desc" }, { createdAt: "desc" }, { id: "desc" }], select: { maintenanceDate: true, id: true } });
      const legacyLast = vehicle.lastMaintenanceDate;
      const currentDate = latestMaintenanceDate(legacyLast, newest ? [newest.maintenanceDate] : []);
      if (currentDate && +maintenanceDay >= +currentDate) {
        await tx.vehicle.update({ where: { id: vehicleId }, data: { lastMaintenanceDate: maintenanceDay, nextMaintenanceDate: next, version: { increment: 1 } } });
        await tx.vehicleMaintenanceSchedule.create({ data: { vehicleId, nextDate: next, reason: `Recorded maintenance: ${description}`, actorId: session.user.id } });
      }
      await tx.auditLog.create({ data: { userId: session.user.id, entityType: "VehicleMaintenance", entityId: saved.id, action: "VEHICLE_MAINTENANCE_RECORDED", afterData: { vehicleId, maintenanceDate: maintenanceDay.toISOString().slice(0, 10), cost: cost?.toFixed(2) ?? null, scheduledNextDate: next?.toISOString().slice(0, 10) ?? null } } });
      return "created" as const;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    if (outcome === "created") invalidate();
    return { success: true as const, replayed: outcome === "replay" };
  } catch (error) { return { success: false as const, error: errorText(error) }; }
}

export async function rescheduleMaintenance(form: FormData) {
  const session = await requireUser();
  const vehicleId = field(form, "vehicleId"), raw = field(form, "nextDate"), reason = field(form, "reason");
  const version = Number(field(form, "version"));
  const nextDate = raw ? day(raw) : null;
  if (!vehicleId || !Number.isSafeInteger(version) || (raw && !nextDate) || reason.length < 5 || reason.length > 500) return { success: false as const, error: "Choose a date or clear the schedule and enter a reason of at least five characters." };
  try {
    await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "Vehicle" WHERE id=${vehicleId} FOR UPDATE`;
      const before = await tx.vehicle.findUnique({ where: { id: vehicleId }, select: { nextMaintenanceDate: true, lastMaintenanceDate: true, version: true } });
      if (!before || before.version !== version) throw new Error("Vehicle schedule changed. Refresh before saving.");
      if (nextDate && before.lastMaintenanceDate && nextDate <= before.lastMaintenanceDate) throw new Error("The next maintenance date must follow the last recorded maintenance.");
      await tx.vehicleMaintenanceSchedule.create({ data: { vehicleId, nextDate, reason, actorId: session.user.id } });
      await tx.vehicle.update({ where: { id: vehicleId }, data: { nextMaintenanceDate: nextDate, version: { increment: 1 } } });
      await tx.auditLog.create({ data: { userId: session.user.id, entityType: "Vehicle", entityId: vehicleId, action: "VEHICLE_MAINTENANCE_RESCHEDULED", reason, beforeData: { nextMaintenanceDate: before.nextMaintenanceDate }, afterData: { nextMaintenanceDate: nextDate } } });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    invalidate();
    return { success: true as const };
  } catch (error) { return { success: false as const, error: errorText(error) }; }
}

export async function recordVehicleExpense(form: FormData) {
  const session = await requireUser();
  const vehicleId = field(form, "vehicleId"), expenseDate = day(field(form, "expenseDate"));
  const type = field(form, "type"), amount = decimal(field(form, "amount"), true), description = field(form, "description"), notes = field(form, "notes");
  const today = day(new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Colombo" }).format(new Date()))!;
  if (!vehicleId || !expenseDate || expenseDate > today || !amount || !["FUEL", "OTHER"].includes(type) || !description || description.length > 500 || notes.length > 2000) return { success: false as const, error: "Enter a past or current date, type, positive amount and description." };
  try {
    const requestKey = field(form, "requestKey");
    if (!/^[0-9a-f-]{36}$/i.test(requestKey)) throw new Error("Refresh the form and try again.");
    await prisma.$transaction(async tx => {
      const vehicle = await tx.vehicle.findUnique({ where: { id: vehicleId }, select: { id: true, isActive: true, deactivatedAt: true } });
      if (!vehicle) throw new Error("Vehicle not found.");
      if (!vehicle.isActive && (!vehicle.deactivatedAt || expenseDate > vehicle.deactivatedAt)) throw new Error("Inactive vehicles accept expense history only through their deactivation date.");
      const saved = await tx.vehicleExpense.create({ data: { vehicleId, expenseDate, type: type as "FUEL" | "OTHER", amount, description, notes: notes || null, actorId: session.user.id, requestKey } });
      await tx.auditLog.create({ data: { userId: session.user.id, entityType: "VehicleExpense", entityId: saved.id, action: "VEHICLE_EXPENSE_RECORDED", afterData: { vehicleId, expenseDate, type, amount: amount.toFixed(2) } } });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    invalidate();
    return { success: true as const };
  } catch (error) { return { success: false as const, error: errorText(error) }; }
}

export async function assignVehicleDriver(input: { vehicleId: string; employeeId: string; day: string }) {
  const session = await requireUser();
  const date = day(input.day);
  if (!date || input.day.length > 10 || !input.vehicleId || !input.employeeId) return { success: false as const, error: "Choose a vehicle, employee and valid date." };
  try {
    await withSerializableRetry(() => prisma.$transaction(async tx => {
      const employed = await tx.$queryRaw<{ id: string }[]>`
        SELECT e.id FROM "Employee" e WHERE e.id=${input.employeeId} AND ${employedOnSql(input.day)}
        FOR SHARE OF e
      `;
      if (!employed.length) throw new Error("The employee was outside their employment period on this date.");
      const driverDay = await tx.employeeDriverDay.findUnique({ where: { employeeId_day: { employeeId: input.employeeId, day: date } }, select: { assigned: true } });
      if (!driverDay?.assigned) await recordDriverDecision(tx, input.employeeId, date, session.user.id, "assign", "ASSIGNMENT");
      await recordVehicleDriverDay(tx, { actorId: session.user.id, employeeId: input.employeeId, vehicleId: input.vehicleId, day: date, sourceType: "MANUAL", sourceId: randomUUID() });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 20_000 }), ["P2034", "P2002"]);
    invalidate();
    return { success: true as const };
  } catch (error) { return { success: false as const, error: errorText(error) }; }
}

export async function searchVehicleOptions(query: string, dayText: string, employeeId?: string) {
  await requireUser();
  if (typeof query !== "string" || query.length > 100 || !day(dayText)) return [];
  const date = day(dayText)!;
  const vehicles = await prisma.vehicle.findMany({
    where: { AND: [
      { OR: [{ isActive: true }, { deactivatedAt: { gte: date } }] },
      ...(query.trim() ? [{ OR: [{ name: { contains: query.trim(), mode: "insensitive" as const } }, { registrationNumber: { contains: query.trim(), mode: "insensitive" as const } }] }] : []),
    ] },
    orderBy: [{ name: "asc" }, { id: "asc" }], take: 30,
    select: { id: true, name: true, registrationNumber: true, nextMaintenanceDate: true },
  });
  const selected = employeeId ? await prisma.vehicleDriverDay.findMany({ where: { employeeId, day: date, isActive: true }, select: { vehicleId: true } }) : [];
  const associatedIds = new Set(selected.map(row => row.vehicleId));
  return vehicles.map(vehicle => ({ value: vehicle.id, label: `${vehicle.name} · ${vehicle.registrationNumber}`, maintenanceDate: vehicle.nextMaintenanceDate?.toISOString().slice(0, 10) ?? null, associated: associatedIds.has(vehicle.id) }));
}

export async function getVehicleDriverContext(employeeId: string, dayText: string, restoredId?: string) {
  await requireUser();
  const date = day(dayText);
  if (!date) return { assigned: false, vehicles: [] as { value: string; label: string }[], restored: null };
  const [driver, rows, restored] = await Promise.all([
    employeeId ? prisma.employeeDriverDay.findUnique({ where: { employeeId_day: { employeeId, day: date } }, select: { assigned: true } }) : Promise.resolve(null),
    employeeId ? prisma.vehicleDriverDay.findMany({ where: { employeeId, day: date, isActive: true }, orderBy: { vehicle: { name: "asc" } }, select: { vehicleId: true, vehicle: { select: { name: true, registrationNumber: true } } } }) : Promise.resolve([]),
    typeof restoredId === "string" && restoredId.length <= 150 && restoredId
      ? prisma.vehicle.findFirst({ where: { id: restoredId, OR: [{ isActive: true }, { deactivatedAt: { gte: date } }] },
        select: { id: true, name: true, registrationNumber: true } }) : null,
  ]);
  return { assigned: Boolean(driver?.assigned), vehicles: rows.map(row => ({ value: row.vehicleId, label: `${row.vehicle.name} · ${row.vehicle.registrationNumber}` })),
    restored: restored ? { value: restored.id, label: `${restored.name} · ${restored.registrationNumber}` } : null };
}

export async function searchVehicleEmployees(query: string, dayText: string) {
  await requireUser();
  if (typeof query !== "string" || query.length > 100 || !day(dayText)) return [];
  const term = `%${query.trim().replaceAll("%", "\\%").replaceAll("_", "\\_")}%`;
  const rows = await prisma.$queryRaw<{ id: string; fullName: string }[]>`SELECT e.id,e."fullName" FROM "Employee" e
    WHERE e."fullName" ILIKE ${term} ESCAPE '\\' AND ${employedOnSql(dayText)}
    ORDER BY e."fullName",e.id LIMIT 30`;
  return rows.map(row => ({ value: row.id, label: row.fullName }));
}
