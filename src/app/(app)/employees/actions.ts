"use server";

import { revalidatePath } from "next/cache";
import { Prisma, type EmployeeAttendanceStatus } from "@/generated/prisma/client";
import { requireAdmin } from "@/lib/auth-guards";
import { isValidPrimaryMobile, isValidAdditionalMobile } from "@/lib/customer-contact";
import { collectionDate, collectionDay, collectionDayMs } from "@/lib/collection-money";
import { attendanceLabels, dateText, employeeDay, withinEmployment } from "@/lib/employee-dates";
import { prisma } from "@/lib/prisma";
import { DriverRateChanged, driverTaskId, lockEmployeeDriverDays, recordDriverDecision } from "@/lib/employee-driver";
import { lockEmployeeCommission } from "@/lib/employee-commission-adjustment";
import { lockVehicleDriverDays, lockVehiclesForShare, recordVehicleDriverDay } from "@/lib/vehicle-management";
import { AccountSecurityError, employeeAccessChanged, lockAccountLifecycle, verifyAccountActor } from "@/lib/account-security";

const value = (form: FormData, key: string) => String(form.get(key) ?? "").trim();
const validId = (id: string) => /^[\w-]{1,150}$/.test(id);
type Tx = Prisma.TransactionClient;
class EmployeeError extends Error {}
function fail(message: string): never { throw new EmployeeError(message); }

async function mutate(run: (tx: Tx, actor: string) => Promise<string | void>, lifecycle = false) {
  const { user } = await requireAdmin();
  try {
    const id = await prisma.$transaction(async tx => {
      if (lifecycle) {
        await lockAccountLifecycle(tx);
        await verifyAccountActor(tx, user, "ADMIN");
      }
      return run(tx, user.id);
    }, { isolationLevel: "ReadCommitted" });
    revalidatePath("/employees", "layout");
    return { ok: true as const, id };
  } catch (error) {
    if (error instanceof DriverRateChanged) return { ok: false as const, error: error.message, driverRateChange: error.change };
    if (error instanceof EmployeeError || error instanceof AccountSecurityError) return { ok: false as const, error: error.message };
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      if (error.code === "P2002") return { ok: false as const, error: "A record with that identity already exists." };
      if (error.code === "P2034") return { ok: false as const, error: "A concurrent change prevented saving. Refresh and try again." };
    }
    console.error("Employee operation could not be confirmed.");
    return { ok: false as const, error: "Could not save the change. Refresh to check the current record." };
  }
}

function version(form: FormData) {
  const input = value(form, "version");
  if (!/^\d{1,9}$/.test(input)) fail("Refresh the record before editing.");
  return Number(input);
}
function reason(form: FormData) {
  const text = value(form, "reason");
  if (!text || text.length > 500) fail("Enter a reason of up to 500 characters.");
  return text;
}
function dayField(form: FormData, key = "day") {
  const day = employeeDay(value(form, key));
  if (!day) fail("Select a valid date.");
  return day;
}
function notes(form: FormData) {
  const text = value(form, "notes");
  if (text.length > 1000) fail("Notes must be 1,000 characters or fewer.");
  return text || null;
}
const json = (row: object): Prisma.InputJsonObject => JSON.parse(JSON.stringify(row));
async function audit(tx: Tx, userId: string, entityType: string, entityId: string, action: string, before: object | null, after: object, explanation?: string) {
  await tx.auditLog.create({ data: { userId, entityType, entityId, action, reason: explanation,
    ...(before && { beforeData: json(before) }), afterData: json(after) } });
}

async function employeeLocked(tx: Tx, id: string) {
  if (!validId(id)) fail("Select an employee.");
  await tx.$queryRaw`SELECT id FROM "Employee" WHERE id=${id} FOR UPDATE`;
  const employee = await tx.employee.findUnique({ where: { id }, include: {
    employmentPeriods: { orderBy: { startsOn: "desc" } },
  } });
  return employee ?? fail("Employee not found.");
}

export async function saveEmployee(form: FormData) {
  return mutate(async (tx, actor) => {
    const id = value(form, "id");
    const fullName = value(form, "fullName");
    const nic = value(form, "nic").toUpperCase().replace(/([0-9]{9})[VX]$/, "$1");
    const mobile = value(form, "mobile");
    const additionalMobile = value(form, "additionalMobile");
    const address = value(form, "address");
    const joiningDate = value(form, "joiningDate") ? dayField(form, "joiningDate") : null;
    const resignationDate = value(form, "resignationDate") ? dayField(form, "resignationDate") : null;
    if (!fullName || fullName.length > 150) fail("Enter a full name of up to 150 characters.");
    if (!id && (!nic || !mobile || !address || !joiningDate)) {
      fail("Enter the NIC number, primary mobile, address and joining date.");
    }
    if (address.length > 500) fail("Residential address must be 500 characters or fewer.");
    if (nic && !/^(?:\d{9}|\d{12})$/.test(nic)) fail("Enter a valid Sri Lankan NIC.");
    if ((mobile && !isValidPrimaryMobile(mobile)) || !isValidAdditionalMobile(additionalMobile) || (mobile && mobile === additionalMobile)) fail("Enter valid, distinct mobile numbers.");
    if (resignationDate && !joiningDate) fail("Enter a joining date when recording a resignation.");
    if (resignationDate && joiningDate && resignationDate < joiningDate) fail("Resignation date must be on or after joining.");
    const data = { fullName, nic: nic || null, mobile: mobile || null, additionalMobile: additionalMobile || null,
      address: address || null, joiningDate, resignationDate,
      drivesForSales: value(form, "drivesForSales") === "on",
      drivesForCollections: value(form, "drivesForCollections") === "on" };
    const before = id ? await employeeLocked(tx, id) : null;
    if (before) {
      if (before.profileVersion !== version(form)) fail("This profile changed. Refresh before editing.");
      if (before.employmentPeriods.length &&
        (dateText(before.joiningDate) !== dateText(joiningDate) || dateText(before.resignationDate) !== dateText(resignationDate))) {
        fail("Use Employment history to record a resignation or rejoining.");
      }
      if (joiningDate && (dateText(before.joiningDate) !== dateText(joiningDate) || dateText(before.resignationDate) !== dateText(resignationDate))) {
        const outside = [{ lt: joiningDate }, ...(resignationDate ? [{ gt: resignationDate }] : [])];
        const saleOutside = [{ lt: joiningDate }, ...(resignationDate ? [{ gte: new Date(+resignationDate + collectionDayMs) }] : [])];
        const startPayment = collectionDate(dateText(joiningDate))!;
        const endPayment = resignationDate ? new Date(+collectionDate(dateText(resignationDate))! + collectionDayMs) : null;
        if (await tx.employeeAssignment.findFirst({ where: { employeeId: id, OR: outside.map(day => ({ day })) }, select: { id: true } })
          || await tx.employeeAttendance.findFirst({ where: { employeeId: id, OR: outside.map(day => ({ day })) }, select: { id: true } })
          || await tx.sale.findFirst({ where: { salesEmployeeId: id, OR: saleOutside.map(saleDate => ({ saleDate })) }, select: { id: true } })
          || await tx.payment.findFirst({ where: { collectedById: id, OR: [{ paymentDate: { lt: startPayment } },
            ...(endPayment ? [{ paymentDate: { gte: endPayment } }] : [])] }, select: { id: true } })) {
          fail("The proposed dates exclude historical activity, assignments or attendance. Review that evidence first.");
        }
      }
    }
    const result = before ? await tx.employee.update({ where: { id }, data: { ...data, profileVersion: { increment: 1 } } })
      : await tx.employee.create({ data });
    if (before && (dateText(before.joiningDate) !== dateText(joiningDate) ||
      dateText(before.resignationDate) !== dateText(resignationDate))) {
      await employeeAccessChanged(tx, id, actor);
    }
    if (joiningDate && !before?.employmentPeriods.length) {
      await tx.employeeEmploymentPeriod.create({ data: { employeeId: result.id, startsOn: joiningDate, endsOn: resignationDate } });
    }
    await audit(tx, actor, "Employee", result.id, before ? "EMPLOYEE_UPDATED" : "EMPLOYEE_CREATED", before, result);
    return result.id;
  }, true);
}

export async function recordEmploymentChange(form: FormData) {
  return mutate(async (tx, actor) => {
    const employee = await employeeLocked(tx, value(form, "id"));
    if (employee.profileVersion !== version(form)) fail("This profile changed. Refresh before editing.");
    const change = value(form, "change");
    const day = dayField(form);
    const explanation = reason(form);
    const current = employee.employmentPeriods[0];
    if (!current) fail("Record the employee's known joining date before changing employment.");
    if (change === "resign") {
      if (current.endsOn || day < current.startsOn) fail("Select a date within the open employment period.");
      const nextDay = new Date(+day + collectionDayMs);
      const nextLocalDay = collectionDate(dateText(nextDay))!;
      if (await tx.employeeAssignment.findFirst({ where: { employeeId: employee.id, day: { gte: nextDay }, cancelledAt: null }, select: { id: true } }) ||
        await tx.employeeAttendance.findFirst({ where: { employeeId: employee.id, day: { gte: nextDay }, resetAt: null }, select: { id: true } }) ||
        await tx.sale.findFirst({ where: { salesEmployeeId: employee.id, saleDate: { gte: nextDay } }, select: { id: true } }) ||
        await tx.payment.findFirst({ where: { collectedById: employee.id, paymentDate: { gte: nextLocalDay } }, select: { id: true } })) {
        fail("The resignation date excludes recorded employee activity.");
      }
      const period = await tx.employeeEmploymentPeriod.update({ where: { id: current.id }, data: { endsOn: day } });
      await tx.employee.update({ where: { id: employee.id }, data: { resignationDate: day, profileVersion: { increment: 1 } } });
      await audit(tx, actor, "EmployeeEmploymentPeriod", period.id, "EMPLOYEE_RESIGNED", current, period, explanation);
    } else if (change === "rejoin") {
      if (!current.endsOn || day <= current.endsOn) fail("Rejoining must be after the preceding employment period.");
      const period = await tx.employeeEmploymentPeriod.create({ data: { employeeId: employee.id, startsOn: day } });
      await tx.employee.update({ where: { id: employee.id }, data: { joiningDate: day, resignationDate: null, profileVersion: { increment: 1 } } });
      await audit(tx, actor, "EmployeeEmploymentPeriod", period.id, "EMPLOYEE_REJOINED", null, period, explanation);
    } else {
      fail("Select a valid employment change.");
    }
    await employeeAccessChanged(tx, employee.id, actor);
  }, true);
}

export async function changeEmployeeStatus(form: FormData) {
  return mutate(async (tx, actor) => {
    const before = await employeeLocked(tx, value(form, "id"));
    if (before.profileVersion !== version(form)) fail("This profile changed. Refresh before editing.");
    const after = await tx.employee.update({ where: { id: before.id }, data: {
      isActive: !before.isActive, profileVersion: { increment: 1 },
    } });
    await employeeAccessChanged(tx, before.id, actor);
    await audit(tx, actor, "Employee", before.id, after.isActive ? "EMPLOYEE_ACTIVATED" : "EMPLOYEE_DEACTIVATED", before, after, reason(form));
  }, true);
}

export async function saveEmployeeTask(form: FormData) {
  return mutate(async (tx, actor) => {
    const id = value(form, "id");
    const name = value(form, "name");
    const description = value(form, "description");
    if (!name || name.length > 100 || description.length > 500) fail("Enter a task name and a description of at most 500 characters.");
    if (id) await tx.$queryRaw`SELECT id FROM "EmployeeTaskType" WHERE id=${id} FOR UPDATE`;
    const before = id ? await tx.employeeTaskType.findUnique({ where: { id } }) : null;
    if (before?.id === driverTaskId && value(form, "toggle")) fail("The system Driver task must remain available.");
    if (id && (!before || before.version !== version(form))) fail("This task changed. Refresh before editing.");
    const toggle = Boolean(before && value(form, "toggle"));
    const data = { name, description: description || null };
    const after = before ? await tx.employeeTaskType.update({ where: { id }, data: {
      ...(toggle ? { isActive: !before.isActive } : data), version: { increment: 1 },
    } }) : await tx.employeeTaskType.create({ data });
    await audit(tx, actor, "EmployeeTaskType", after.id, "EMPLOYEE_TASK_SAVED", before, after, toggle ? reason(form) : undefined);
  });
}

async function assignmentEmployee(tx: Tx, id: string, day: Date, newAssignment: boolean) {
  const employee = await employeeLocked(tx, id);
  if (!withinEmployment(dateText(day), employee) || (newAssignment && !employee.isActive && dateText(day) >= collectionDay())) {
    fail("The employee is unavailable on the selected date.");
  }
}

async function activeTask(tx: Tx, id: string) {
  const rows = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "EmployeeTaskType" WHERE id=${id} AND "isActive" FOR SHARE`;
  if (!rows.length) fail("Select an active task type.");
}

export async function saveEmployeeAssignment(form: FormData) {
  return mutate(async (tx, actor) => {
    const id = value(form, "id");
    const prior = id ? await tx.employeeAssignment.findUnique({ where: { id } }) : null;
    if (id && !prior) fail("Assignment not found.");
    const employeeId = prior?.employeeId ?? value(form, "employeeId");
    const day = prior?.day ?? dayField(form);
    await assignmentEmployee(tx, employeeId, day, !prior);
    const before = id ? await tx.employeeAssignment.findUnique({ where: { id } }) : null;
    if (before && (before.cancelledAt || before.version !== version(form))) fail("This assignment changed or was cancelled. Refresh before editing.");
    if (before && value(form, "cancel")) {
      if (before.taskTypeId === driverTaskId) await lockEmployeeCommission(tx, employeeId);
      const after = await tx.employeeAssignment.update({ where: { id }, data: { cancelledAt: new Date(), updatedById: actor, version: { increment: 1 } } });
      await audit(tx, actor, "EmployeeAssignment", id, "ASSIGNMENT_CANCELLED", before, after, reason(form));
      return;
    }
    if (before?.taskTypeId === driverTaskId) fail("Correct Driver commission separately from assignment cancellation.");
    if (before && value(form, "taskOnly") === "1") {
      const taskTypeId = value(form, "taskTypeId");
      if (taskTypeId === driverTaskId) fail("Assign Driver separately so the commission can be reviewed.");
      if (taskTypeId === before.taskTypeId) fail("Choose a different task.");
      await activeTask(tx, taskTypeId);
      const explanation = reason(form);
      const after = await tx.employeeAssignment.update({ where: { id }, data: {
        taskTypeId, updatedById: actor, version: { increment: 1 },
      } });
      await audit(tx, actor, "EmployeeAssignment", after.id, "ASSIGNMENT_UPDATED", before, after, explanation);
      return;
    }
    const rate = value(form, "rate");
    if (!/^\d{1,3}(\.\d{1,2})?$/.test(rate) || new Prisma.Decimal(rate).gt(100)) fail("Enter a rate from 0 to 100 with at most two decimal places.");
    const taskTypeId = value(form, "taskTypeId");
    if (taskTypeId === driverTaskId) fail("Add Driver through the task selection form.");
    if (taskTypeId !== before?.taskTypeId) await activeTask(tx, taskTypeId);
    const explanation = before && !before.rate.eq(rate) ? reason(form) : undefined;
    const data = { taskTypeId, rate, notes: notes(form), updatedById: actor };
    let after;
    if (before) {
      after = await tx.employeeAssignment.update({ where: { id }, data: { ...data, version: { increment: 1 } } });
    } else {
      const existing = await tx.employeeAssignment.findUnique({ where: { employeeId_day_taskTypeId: { employeeId, day, taskTypeId } } });
      if (existing && !existing.cancelledAt) fail("That employee already has this task on this date.");
      const reinstatementReason = existing && !existing.rate.eq(rate) ? reason(form) : undefined;
      after = existing ? await tx.employeeAssignment.update({ where: { id: existing.id },
        data: { ...data, cancelledAt: null, version: { increment: 1 } } })
        : await tx.employeeAssignment.create({ data: { ...data, employeeId, day, createdById: actor } });
      await audit(tx, actor, "EmployeeAssignment", after.id, existing ? "ASSIGNMENT_REINSTATED" : "ASSIGNMENT_CREATED", existing, after, reinstatementReason);
      return;
    }
    await audit(tx, actor, "EmployeeAssignment", after.id, "ASSIGNMENT_UPDATED", before, after, explanation);
  });
}

export async function addEmployeeAssignments(form: FormData) {
  return mutate(async (tx, actor) => {
    const employeeId = value(form, "employeeId");
    const day = dayField(form);
    const vehicleSelection = form.getAll("vehicleIds");
    const vehicleIds = vehicleSelection.filter((id): id is string => typeof id === "string" && validId(id));
    if (vehicleIds.length !== vehicleSelection.length || vehicleIds.length > 20 || new Set(vehicleIds).size !== vehicleIds.length) fail("Choose up to 20 distinct vehicles.");
    const vehicleManagementIntent = value(form, "vehicleManagementIntent") === "1";
    const selection = form.getAll("taskTypeIds");
    const ids = selection.filter((id): id is string => typeof id === "string" && validId(id));
    if ((!ids.length && !vehicleManagementIntent) || ids.length > 30 || ids.length !== selection.length || new Set(ids).size !== ids.length) {
      fail("Select between 1 and 30 distinct tasks.");
    }
    await assignmentEmployee(tx, employeeId, day, true);
    for (const taskTypeId of ids.sort()) {
      await activeTask(tx, taskTypeId);
      const prior = await tx.employeeAssignment.findUnique({ where: { employeeId_day_taskTypeId: { employeeId, day, taskTypeId } } });
      if (prior && !prior.cancelledAt && taskTypeId !== driverTaskId) fail("At least one selected task is already assigned. No tasks were added.");
      if (taskTypeId === driverTaskId) {
        const preview = form.get("reviewedDriverRate");
        await recordDriverDecision(tx, employeeId, day, actor, "assign", "ASSIGNMENT",
          typeof preview === "string" ? preview : null);
        continue;
      }
      const after = prior ? await tx.employeeAssignment.update({ where: { id: prior.id },
        data: { cancelledAt: null, version: { increment: 1 }, updatedById: actor } })
        : await tx.employeeAssignment.create({ data: { employeeId, taskTypeId, day, rate: 0, createdById: actor, updatedById: actor } });
      await audit(tx, actor, "EmployeeAssignment", after.id, prior ? "ASSIGNMENT_REINSTATED" : "ASSIGNMENT_CREATED", prior, after);
    }
    await lockEmployeeDriverDays(tx, [{ employeeId, day }]);
    const activeVehicles = await tx.vehicleDriverDay.findMany({ where: { employeeId, day, isActive: true }, select: { id: true, vehicleId: true } });
    const remove = activeVehicles.filter(row => !vehicleIds.includes(row.vehicleId));
    const additions = vehicleIds.filter(id => !activeVehicles.some(row => row.vehicleId === id)).sort((left, right) => left.localeCompare(right));
    await lockVehicleDriverDays(tx, [
      ...activeVehicles.map(row => ({ employeeId, vehicleId: row.vehicleId, day })),
      ...additions.map(vehicleId => ({ employeeId, vehicleId, day })),
    ]);
    await lockVehiclesForShare(tx, additions);
    const reasonText = value(form, "vehicleRemovalReason");
    if (remove.length && reasonText.length < 5) fail("Enter a reason of at least five characters to remove vehicle associations.");
    if (vehicleIds.length || activeVehicles.length) {
      const driverDay = await tx.employeeDriverDay.findUnique({ where: { employeeId_day: { employeeId, day } }, select: { assigned: true } });
      if (!driverDay?.assigned) fail("Assign the Driver duty before selecting vehicles.");
    }
    for (const row of remove) {
      await tx.vehicleDriverDay.update({ where: { id: row.id }, data: { isActive: false, removedAt: new Date(), removedById: actor, removalReason: reasonText } });
      await tx.vehicleDriverSource.updateMany({ where: { vehicleDayId: row.id, isActive: true }, data: { isActive: false, removedAt: new Date(), removedById: actor, removalReason: reasonText } });
      await tx.auditLog.create({ data: { userId: actor, entityType: "VehicleDriverDay", entityId: row.id, action: "VEHICLE_DRIVER_ASSOCIATION_REMOVED", reason: reasonText,
        beforeData: { employeeId, vehicleId: row.vehicleId, day: dateText(day), isActive: true }, afterData: { employeeId, vehicleId: row.vehicleId, day: dateText(day), isActive: false } } });
    }
    for (const vehicleId of additions) {
      await recordVehicleDriverDay(tx, { actorId: actor, employeeId, vehicleId, day, sourceType: "ASSIGNMENT", sourceId: `${employeeId}:${dateText(day)}:${vehicleId}` });
    }
  });
}

export async function copyEmployeeAssignments(form: FormData) {
  return mutate(async (tx, actor) => {
    const source = dayField(form, "source");
    const target = dayField(form);
    if (+source === +target) fail("Choose a different source date.");
    const selection = { where: { day: source, cancelledAt: null }, orderBy: [{ employeeId: "asc" }, { taskTypeId: "asc" }], take: 501 } as const satisfies Prisma.EmployeeAssignmentFindManyArgs;
    const rows = await tx.employeeAssignment.findMany({ ...selection, orderBy: [...selection.orderBy] });
    if (!rows.length || rows.length > 500) fail("The source date must have between 1 and 500 active assignments.");
    const snapshot = JSON.stringify(rows.map(row => [row.id, row.version]));
    if (snapshot !== value(form, "snapshot")) fail("Source assignments changed after review. Reload the preview.");
    for (const employeeId of new Set(rows.map(row => row.employeeId))) await assignmentEmployee(tx, employeeId, target, true);
    const checked = await tx.employeeAssignment.findMany({ ...selection, orderBy: [...selection.orderBy] });
    if (snapshot !== JSON.stringify(checked.map(row => [row.id, row.version]))) fail("Source assignments changed after review. Reload the preview.");
    for (const row of rows) {
      await activeTask(tx, row.taskTypeId);
      if (await tx.employeeAssignment.findUnique({ where: { employeeId_day_taskTypeId: { employeeId: row.employeeId, day: target, taskTypeId: row.taskTypeId } } })) {
        continue;
      }
      if (row.taskTypeId === driverTaskId) {
        await recordDriverDecision(tx, row.employeeId, target, actor, "assign", "COPY");
        continue;
      }
      const after = await tx.employeeAssignment.create({ data: {
        employeeId: row.employeeId, taskTypeId: row.taskTypeId, day: target, rate: 0,
        createdById: actor, updatedById: actor,
      } });
      await audit(tx, actor, "EmployeeAssignment", after.id, "ASSIGNMENT_COPIED", null, after, "Copied from " + dateText(source));
    }
  });
}

export async function saveEmployeeAttendance(form: FormData) {
  return mutate(async (tx, actor) => {
    const day = dayField(form);
    if (dateText(day) > collectionDay()) fail("Attendance cannot be recorded for a future date.");
    const employeeId = value(form, "employeeId");
    await assignmentEmployee(tx, employeeId, day, false);
    const status = value(form, "status") as EmployeeAttendanceStatus;
    const before = await tx.employeeAttendance.findUnique({ where: { employeeId_day: { employeeId, day } } });
    if (before ? before.version !== version(form) : value(form, "version") !== "") fail("Attendance changed. Refresh before saving.");
    if (value(form, "reset") === "1") {
      if (!before || before.resetAt) fail("This attendance is already automatic.");
      const after = await tx.employeeAttendance.update({ where: { id: before.id },
        data: { resetAt: new Date(), updatedById: actor, version: { increment: 1 } } });
      await audit(tx, actor, "EmployeeAttendance", before.id, "ATTENDANCE_RESET", before, after);
      return;
    }
    if (!Object.hasOwn(attendanceLabels, status)) fail("Select an attendance status.");
    const data = { status, notes: notes(form), updatedById: actor, resetAt: null };
    const after = before ? await tx.employeeAttendance.update({ where: { id: before.id }, data: { ...data, version: { increment: 1 } } })
      : await tx.employeeAttendance.create({ data: { ...data, employeeId, day, createdById: actor } });
    await audit(tx, actor, "EmployeeAttendance", after.id, before ? "ATTENDANCE_CORRECTED" : "ATTENDANCE_RECORDED", before, after);
  });
}
export async function searchEmployeeOptions(query: string, scope: "employee" | "task", day?: string) {
  await requireAdmin();
  if (typeof query !== "string" || query.length > 100) return [];
  const contains = query.trim();
  const name = { contains, mode: "insensitive" as const };
  if (scope === "task") {
    const rows = await prisma.employeeTaskType.findMany({ where: { isActive: true, name }, take: 30,
      orderBy: [{ name: "asc" }, { id: "asc" }], select: { id: true, name: true } });
    return rows.map(row => ({ value: row.id, label: row.name }));
  }
  if (scope !== "employee" || !day) return [];
  const date = employeeDay(day);
  if (!date) return [];
  const rows = await prisma.employee.findMany({ where: {
    fullName: name, ...(day >= collectionDay() && { isActive: true }),
    OR: [
      { employmentPeriods: { some: { startsOn: { lte: date }, OR: [{ endsOn: null }, { endsOn: { gte: date } }] } } },
      { employmentPeriods: { none: {} }, AND: [{ OR: [{ joiningDate: null }, { joiningDate: { lte: date } }] },
        { OR: [{ resignationDate: null }, { resignationDate: { gte: date } }] }] },
    ],
  }, take: 30, orderBy: [{ fullName: "asc" }, { id: "asc" }], select: { id: true, fullName: true } });
  return rows.map(row => ({ value: row.id, label: row.fullName }));
}
