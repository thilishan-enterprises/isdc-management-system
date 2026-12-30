import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { orderedEmployeeDriverDayLocks } from "./employee-driver";
import { dateText } from "./employee-dates";
import { orderedVehicleDriverDayLocks } from "./vehicle-management";
import {
  buildSaleVehicleEvent,
  cancellationSaleVehicleOperationKey,
  initialSaleVehicleOperationKey,
  isVehicleEligibleForDate,
  normalizeSaleVehicleReason,
  prepareInitialSaleVehicleAssociation,
  appendSaleVehicleCorrectionEvent,
  saleVehicleOperationDigest,
  saleVehicleSourceId,
  validateSaleVehicleHistory,
  validateSaleVehicleReason,
  validateSaleVehicleSourceProvenance,
  mutateSaleVehicleAssociation,
  type SaleVehicleActor,
  type SaleVehicleAggregateSnapshot,
  type SaleVehicleEventSnapshot,
} from "./sale-vehicle-management";
import * as saleVehicleService from "./sale-vehicle-management";

const date = (value: string) => new Date(`${value}T00:00:00.000Z`);

function event(overrides: Partial<SaleVehicleEventSnapshot> = {}): SaleVehicleEventSnapshot {
  return {
    id: "event-1", saleVehicleId: "association-1", sequence: 1, eventType: "ASSOCIATED",
    previousVehicleId: null, newVehicleId: "vehicle-a", previousVehicleLabel: null, newVehicleLabel: "Truck A",
    previousActive: null, newActive: true, saleDateAtEvent: date("2026-12-01"),
    previousDriverLinkageState: null, newDriverLinkageState: "NONE", driverLinkageOriginEventId: null,
    currentDriverSourceEventId: null, previousDriverSourceEventId: null, deactivatedDriverSourceEventId: null,
    vehicleDriverDayId: null, vehicleDriverDayCreated: false, driverSourceType: null, driverSourceId: null,
    actorId: "actor-1", reason: null, operationKey: "sale-vehicle-initial:sale-1", operationDigest: "a".repeat(64),
    cancellationId: null, saleCorrectionId: null, ...overrides,
  };
}

function aggregate(events: SaleVehicleEventSnapshot[], overrides: Partial<SaleVehicleAggregateSnapshot> = {}): SaleVehicleAggregateSnapshot {
  const last = events.at(-1)!;
  const retained = [...events].reverse().find(row => row.newVehicleId)?.newVehicleId ?? "vehicle-a";
  return {
    id: "association-1", saleId: "sale-1", vehicleId: retained, active: last.newActive,
    createdById: events[0].actorId, updatedById: last.actorId, version: events.length, ...overrides,
  };
}

test("canonical operation digest fixes key order, nulls, and reason normalization", () => {
  const input = {
    operationKey: "request-1", eventType: "CHANGED" as const, saleId: "sale-1", requestedVehicleId: "vehicle-b",
    expectedVersion: 2, reason: "  Replace   damaged vehicle  ", authenticatedActorId: "admin-1",
  };
  const expected = ["SALE_VEHICLE_OPERATION_V1", "request-1", "CHANGED", "sale-1", "vehicle-b", 2,
    "Replace   damaged vehicle", "admin-1", null, null];
  assert.equal(saleVehicleOperationDigest(input), createHash("sha256").update(JSON.stringify(expected), "utf8").digest("hex"));
  assert.equal(normalizeSaleVehicleReason(input.reason), "Replace   damaged vehicle");
  assert.notEqual(saleVehicleOperationDigest(input), saleVehicleOperationDigest({ ...input, authenticatedActorId: "admin-2" }));
});

test("sale vehicle audited reasons accept one non-whitespace character and reject blank text", () => {
  assert.equal(validateSaleVehicleReason(" x "), "x");
  assert.throws(() => validateSaleVehicleReason("  "), /reason/);
});

test("operation keys and post-registration reasons enforce schema limits", () => {
  assert.equal(initialSaleVehicleOperationKey("sale-1"), "sale-vehicle-initial:sale-1");
  assert.equal(cancellationSaleVehicleOperationKey("cancel-1"), "sale-vehicle-cancel:cancel-1");
  assert.equal(validateSaleVehicleReason("  Vehicle reassignment  "), "Vehicle reassignment");
  assert.equal(saleVehicleSourceId("event-1"), "SALE_VEHICLE_EVENT:event-1");
  assert.equal(validateSaleVehicleReason("  x "), "x");
  assert.throws(() => validateSaleVehicleReason("x".repeat(501)));
  assert.throws(() => initialSaleVehicleOperationKey("s".repeat(100)));
  assert.throws(() => saleVehicleOperationDigest({ operationKey: "bad ", eventType: "CHANGED", saleId: "sale-1", authenticatedActorId: "admin-1" }));
});

test("vehicle date-window eligibility includes the deactivation date and ignores maintenance", () => {
  const inactive = { isActive: false, deactivatedAt: date("2026-12-10") };
  assert.equal(isVehicleEligibleForDate(inactive, date("2026-12-10")), true);
  assert.equal(isVehicleEligibleForDate(inactive, date("2026-12-11")), false);
  assert.equal(isVehicleEligibleForDate({ isActive: true, deactivatedAt: null }, date("2026-12-11")), true);
  assert.equal(isVehicleEligibleForDate({ isActive: false, deactivatedAt: null }, date("2026-12-01")), false);
});

test("source provenance requires the exact event key, parent, vehicle, employee, and day", () => {
  const sourceEvent = event({
    newDriverLinkageState: "LINKED", driverLinkageOriginEventId: "event-1", currentDriverSourceEventId: "event-1",
    vehicleDriverDayId: "driver-day-1", driverSourceType: "SALES", driverSourceId: saleVehicleSourceId("event-1"),
  });
  const good = {
    aggregateId: "association-1", sourceEvent, sourceType: "SALES", sourceId: saleVehicleSourceId("event-1"),
    vehicleDriverDayId: "driver-day-1", dayEmployeeId: "employee-1", dayVehicleId: "vehicle-a", day: date("2026-12-01"),
  };
  assert.equal(validateSaleVehicleSourceProvenance(good), undefined);
  assert.throws(() => validateSaleVehicleSourceProvenance({ ...good, sourceId: "legacy-sale-id" }));
  assert.throws(() => validateSaleVehicleSourceProvenance({ ...good, dayVehicleId: "vehicle-b" }));
  assert.throws(() => validateSaleVehicleSourceProvenance({ ...good, day: date("2026-12-02") }));
});

test("history validation accepts descriptive change, removal, and reactivation without linkage", () => {
  const events = [
    event(),
    event({ id: "event-2", sequence: 2, eventType: "CHANGED", previousVehicleId: "vehicle-a", newVehicleId: "vehicle-b",
      previousVehicleLabel: "Truck A", newVehicleLabel: "Truck B", previousActive: true, newActive: true,
      previousDriverLinkageState: "NONE", operationKey: "request-2", actorId: "admin-1" }),
    event({ id: "event-3", sequence: 3, eventType: "REMOVED", previousVehicleId: "vehicle-b", newVehicleId: null,
      previousVehicleLabel: "Truck B", newVehicleLabel: null, previousActive: true, newActive: false,
      previousDriverLinkageState: "NONE", operationKey: "request-3", actorId: "admin-1" }),
    event({ id: "event-4", sequence: 4, eventType: "REACTIVATED", previousVehicleId: "vehicle-b", newVehicleId: "vehicle-a",
      previousVehicleLabel: "Truck B", newVehicleLabel: "Truck A", previousActive: false, newActive: true,
      previousDriverLinkageState: "NONE", operationKey: "request-4", actorId: "admin-1" }),
  ];
  assert.equal(validateSaleVehicleHistory(aggregate(events), events), events[3]);
});

test("history rejects descriptive-to-linked acquisition and origin replacement", () => {
  const descriptive = event();
  const acquireLink = event({
    id: "event-2", sequence: 2, eventType: "CHANGED", previousVehicleId: "vehicle-a", newVehicleId: "vehicle-b",
    previousVehicleLabel: "Truck A", newVehicleLabel: "Truck B", previousActive: true, newActive: true,
    previousDriverLinkageState: "NONE", newDriverLinkageState: "LINKED", driverLinkageOriginEventId: "event-2",
    currentDriverSourceEventId: "event-2", previousDriverSourceEventId: null, vehicleDriverDayId: "day-2",
    driverSourceType: "SALES", driverSourceId: saleVehicleSourceId("event-2"), operationKey: "request-2", actorId: "admin-1",
  });
  assert.throws(() => validateSaleVehicleHistory(aggregate([descriptive, acquireLink]), [descriptive, acquireLink]));

  const linked = event({ newDriverLinkageState: "LINKED", driverLinkageOriginEventId: "event-1", currentDriverSourceEventId: "event-1",
    vehicleDriverDayId: "day-1", driverSourceType: "SALES", driverSourceId: saleVehicleSourceId("event-1") });
  const replacedOrigin = event({
    id: "event-2", sequence: 2, eventType: "REMOVED", previousVehicleId: "vehicle-a", newVehicleId: null,
    previousVehicleLabel: "Truck A", previousActive: true, newActive: false, previousDriverLinkageState: "LINKED",
    newDriverLinkageState: "REMOVED", driverLinkageOriginEventId: "event-2", previousDriverSourceEventId: "event-1",
    operationKey: "request-2", actorId: "admin-1",
  });
  assert.throws(() => validateSaleVehicleHistory(aggregate([linked, replacedOrigin]), [linked, replacedOrigin]));
});

test("history retains a linkage origin through removal/reactivation and rejects transitions after cancellation", () => {
  const linked = event({ newDriverLinkageState: "LINKED", driverLinkageOriginEventId: "event-1", currentDriverSourceEventId: "event-1",
    vehicleDriverDayId: "day-1", driverSourceType: "SALES", driverSourceId: saleVehicleSourceId("event-1") });
  const removed = event({
    id: "event-2", sequence: 2, eventType: "REMOVED", previousVehicleId: "vehicle-a", newVehicleId: null,
    previousVehicleLabel: "Truck A", previousActive: true, newActive: false, previousDriverLinkageState: "LINKED",
    newDriverLinkageState: "REMOVED", driverLinkageOriginEventId: "event-1", previousDriverSourceEventId: "event-1",
    operationKey: "request-2", actorId: "admin-1",
  });
  const reactivated = event({
    id: "event-3", sequence: 3, eventType: "REACTIVATED", previousVehicleId: "vehicle-a", newVehicleId: "vehicle-b",
    previousVehicleLabel: "Truck A", newVehicleLabel: "Truck B", previousActive: false, newActive: true,
    previousDriverLinkageState: "REMOVED", newDriverLinkageState: "LINKED", driverLinkageOriginEventId: "event-1",
    currentDriverSourceEventId: "event-3", previousDriverSourceEventId: "event-1", vehicleDriverDayId: "day-3",
    driverSourceType: "SALES", driverSourceId: saleVehicleSourceId("event-3"), operationKey: "request-3", actorId: "admin-1",
  });
  assert.equal(validateSaleVehicleHistory(aggregate([linked, removed, reactivated]), [linked, removed, reactivated]), reactivated);

  const cancelled = event({
    id: "event-2", sequence: 2, eventType: "SALE_CANCELLED", previousVehicleId: "vehicle-a", newVehicleId: "vehicle-a",
    previousVehicleLabel: "Truck A", newVehicleLabel: "Truck A", previousActive: true, newActive: false,
    previousDriverLinkageState: "LINKED", newDriverLinkageState: "CANCELLED", driverLinkageOriginEventId: "event-1",
    previousDriverSourceEventId: "event-1", deactivatedDriverSourceEventId: null, cancellationId: "cancel-1",
    operationKey: "sale-vehicle-cancel:cancel-1", actorId: "admin-1",
  });
  const afterCancel = event({
    id: "event-3", sequence: 3, eventType: "REACTIVATED", previousVehicleId: "vehicle-a", newVehicleId: "vehicle-a",
    previousVehicleLabel: "Truck A", newVehicleLabel: "Truck A", previousActive: false, newActive: true,
    previousDriverLinkageState: "CANCELLED", newDriverLinkageState: "LINKED", driverLinkageOriginEventId: "event-1",
    currentDriverSourceEventId: "event-3", previousDriverSourceEventId: "event-1", vehicleDriverDayId: "day-3",
    driverSourceType: "SALES", driverSourceId: saleVehicleSourceId("event-3"), operationKey: "request-3", actorId: "admin-1",
  });
  assert.throws(() => validateSaleVehicleHistory(aggregate([linked, cancelled, afterCancel]), [linked, cancelled, afterCancel]));
});

test("event builder enforces the deactivation pair and lifecycle shape", () => {
  const base = {
    ...event(), id: "event-2", saleVehicleId: "association-1", sequence: 2, eventType: "REMOVED" as const,
    previousVehicleId: "vehicle-a", newVehicleId: null, previousVehicleLabel: "Truck A", newVehicleLabel: null,
    previousActive: true, newActive: false, previousDriverLinkageState: "LINKED" as const,
    newDriverLinkageState: "REMOVED" as const, driverLinkageOriginEventId: "event-1", currentDriverSourceEventId: null,
    previousDriverSourceEventId: "event-1", driverSourceType: null, driverSourceId: null, vehicleDriverDayId: null,
    reason: "Vehicle reassignment", operationKey: "request-2", actorId: "admin-1",
  };
  assert.equal(buildSaleVehicleEvent(base), base);
  assert.throws(() => buildSaleVehicleEvent({ ...base, deactivatedDriverSourceEventId: "other-event" }));
  assert.throws(() => buildSaleVehicleEvent({ ...base, newActive: true }));
});

test("production event builder preserves cancellation lineage and records only an actual source deactivation", () => {
  const linked = event({ newDriverLinkageState: "LINKED", driverLinkageOriginEventId: "event-1",
    currentDriverSourceEventId: "event-1", vehicleDriverDayId: "day-a", driverSourceType: "SALES",
    driverSourceId: saleVehicleSourceId("event-1") });
  const operationKey = cancellationSaleVehicleOperationKey("cancel-1");
  const digest = saleVehicleOperationDigest({ operationKey, eventType: "SALE_CANCELLED", saleId: "sale-1",
    requestedVehicleId: null, expectedVersion: 1, reason: null, authenticatedActorId: "admin-1", cancellationId: "cancel-1" });
  const cancelled = buildSaleVehicleEvent({
    ...event(), id: "cancel-event", saleVehicleId: "association-1", sequence: 2, eventType: "SALE_CANCELLED",
    previousVehicleId: "vehicle-a", newVehicleId: "vehicle-a", previousVehicleLabel: "Truck A", newVehicleLabel: "Truck A",
    previousActive: true, newActive: false, previousDriverLinkageState: "LINKED", newDriverLinkageState: "CANCELLED",
    driverLinkageOriginEventId: "event-1", currentDriverSourceEventId: null, previousDriverSourceEventId: "event-1",
    deactivatedDriverSourceEventId: "event-1", vehicleDriverDayId: null, vehicleDriverDayCreated: false,
    driverSourceType: null, driverSourceId: null, actorId: "admin-1", reason: null, operationKey, operationDigest: digest,
    cancellationId: "cancel-1", saleCorrectionId: null,
  });
  assert.equal(cancelled.newActive, false);
  assert.equal(cancelled.newVehicleId, "vehicle-a");
  assert.equal(cancelled.driverLinkageOriginEventId, "event-1");
  assert.equal(cancelled.previousDriverSourceEventId, "event-1");
  assert.equal(cancelled.deactivatedDriverSourceEventId, "event-1");
  assert.equal(validateSaleVehicleHistory(aggregate([linked, cancelled]), [linked, cancelled]), cancelled);
  assert.equal(buildSaleVehicleEvent({ ...cancelled, id: "inactive-cancel-event", deactivatedDriverSourceEventId: null }).deactivatedDriverSourceEventId, null);
});

test("driver-day advisory lock keys sort and deduplicate at each hierarchy level", () => {
  const day = date("2026-12-01");
  assert.deepEqual(orderedEmployeeDriverDayLocks([
    { employeeId: "employee-b", day }, { employeeId: "employee-a", day }, { employeeId: "employee-b", day },
  ]), ["employee-a:2026-12-01", "employee-b:2026-12-01"]);
  assert.deepEqual(orderedVehicleDriverDayLocks([
    { employeeId: "employee-b", vehicleId: "vehicle-a", day },
    { employeeId: "employee-a", vehicleId: "vehicle-z", day },
    { employeeId: "employee-a", vehicleId: "vehicle-a", day },
  ]), ["employee-a:vehicle-a:2026-12-01", "employee-a:vehicle-z:2026-12-01", "employee-b:vehicle-a:2026-12-01"]);
  assert.equal(dateText(day), "2026-12-01");
});

type FakeState = {
  actorRole: string;
  sale: { id: string; salesEmployeeId: string | null; saleDate: Date; status: string };
  aggregate: SaleVehicleAggregateSnapshot;
  events: SaleVehicleEventSnapshot[];
  source: { id: string; sourceType: string; sourceId: string; vehicleDayId: string; isActive: boolean };
  parent: { id: string; employeeId: string; vehicleId: string; day: Date; isActive: boolean };
  assigned: boolean;
  creatorProof: boolean;
  otherActiveSources: boolean;
  targetVehicle: { id: string; name: string; registrationNumber: string; isActive: boolean; deactivatedAt: Date | null };
  calls: string[];
  audits: unknown[];
  insertedEvents: SaleVehicleEventSnapshot[];
  sourceCreates: number;
  failAudit: boolean;
  deactivateOnEmployeeDayLock: boolean;
  replay: SaleVehicleEventSnapshot | null;
};

function makeFakeState(options: Partial<FakeState> = {}): FakeState {
  const initial = event({ newDriverLinkageState: "LINKED", driverLinkageOriginEventId: "event-1",
    currentDriverSourceEventId: "event-1", vehicleDriverDayId: "day-a", driverSourceType: "SALES",
    driverSourceId: saleVehicleSourceId("event-1") });
  return {
    actorRole: "ADMIN",
    sale: { id: "sale-1", salesEmployeeId: "employee-1", saleDate: date("2026-12-01"), status: "ACTIVE" },
    aggregate: aggregate([initial]),
    events: [initial],
    source: { id: "source-a", sourceType: "SALES", sourceId: saleVehicleSourceId("event-1"), vehicleDayId: "day-a", isActive: true },
    parent: { id: "day-a", employeeId: "employee-1", vehicleId: "vehicle-a", day: date("2026-12-01"), isActive: true },
    assigned: true,
    creatorProof: true,
    otherActiveSources: false,
    targetVehicle: { id: "vehicle-b", name: "Truck B", registrationNumber: "B-002", isActive: true, deactivatedAt: null },
    calls: [], audits: [], insertedEvents: [], sourceCreates: 0, failAudit: false, deactivateOnEmployeeDayLock: false, replay: null,
    ...options,
  };
}

function transactionDouble(state: FakeState) {
  const daySource = (eventRow: SaleVehicleEventSnapshot) => ({
    sourceRowId: state.source.id,
    sourceType: state.source.sourceType,
    sourceId: state.source.sourceId,
    vehicleDriverDayId: state.source.vehicleDayId,
    sourceActive: state.source.isActive,
    employeeId: state.parent.employeeId,
    vehicleId: eventRow.newVehicleId === "vehicle-b" ? "vehicle-b" : state.parent.vehicleId,
    day: state.parent.day,
  });
  const tx = {
    async $queryRaw(strings: TemplateStringsArray, ...values: unknown[]) {
      const sql = strings.join("?").replace(/\s+/g, " ").trim();
      state.calls.push(`query:${sql}`);
      if (sql.includes("pg_advisory_xact_lock") && sql.includes("employee-driver-day") && state.deactivateOnEmployeeDayLock) {
        state.source.isActive = false;
        state.parent.isActive = false;
        state.deactivateOnEmployeeDayLock = false;
      }
      if (sql.includes('SELECT role, "isActive" FROM "User"')) return [{ role: state.actorRole, isActive: true }];
      if (sql.includes("pg_advisory_xact_lock")) return [];
      if (sql.includes('SELECT event.* FROM "SaleVehicleEvent" event')) return state.replay ? [state.replay] : [];
      if (sql.includes('SELECT "saleId" FROM "SaleVehicle" WHERE id=')) return [{ saleId: state.sale.id }];
      if (sql.includes('SELECT id, "salesEmployeeId", "saleDate", status FROM "Sale"')) return [state.sale];
      if (sql.includes('SELECT id, "saleId", "vehicleId", active, "createdById", "updatedById", version') && sql.includes('WHERE "saleId"=')) return [state.aggregate];
      if (sql.includes('FROM "SaleVehicleEvent" WHERE "saleVehicleId"=')) return state.events;
      if (sql.includes('FROM "VehicleDriverSource" source JOIN "VehicleDriverDay" day')) {
        const sourceEvent = state.events.find(row => row.driverSourceId === values[1]) ?? state.events[0];
        const row = daySource(sourceEvent);
        return [{ ...row, sourceId: state.source.sourceId }];
      }
      if (sql.includes('SELECT assigned FROM "EmployeeDriverDay"')) return [{ assigned: state.assigned }];
      if (sql.includes('SELECT id, "isActive" FROM "VehicleDriverDay"')) return [{ id: state.parent.id, isActive: state.parent.isActive }];
      if (sql.includes('SELECT id, "isActive" FROM "VehicleDriverSource"')) return [{ id: state.source.id, isActive: state.source.isActive }];
      if (sql.includes('UPDATE "VehicleDriverSource"') && sql.includes("RETURNING id")) {
        state.source.isActive = false;
        return [{ id: state.source.id }];
      }
      if (sql.includes('SELECT EXISTS (') && sql.includes('"vehicleDriverDayCreated"')) return [{ created: state.creatorProof }];
      if (sql.includes('SELECT EXISTS (SELECT 1 FROM "VehicleDriverSource"')) return [{ active: state.otherActiveSources }];
      if (sql.includes('SELECT id FROM "VehicleDriverDay"') && sql.includes('"employeeId"=')) {
        return sql.includes('"vehicleId"="') ? [] : [];
      }
      if (sql.includes('SELECT id, name, "registrationNumber", "isActive", "deactivatedAt" FROM "Vehicle"')) return [state.targetVehicle];
      if (sql.includes('SELECT id FROM "Vehicle" WHERE id IN')) return [{ id: state.targetVehicle.id }];
      if (sql.includes('SELECT id FROM "Vehicle"') && sql.includes('FOR SHARE')) return [{ id: state.targetVehicle.id }];
      if (sql.includes('SELECT source."sourceId", source."vehicleDayId"')) {
        return [{ sourceId: state.source.sourceId, vehicleDriverDayId: state.source.vehicleDayId, sourceActive: state.source.isActive,
          employeeId: state.parent.employeeId, vehicleId: state.parent.vehicleId, day: state.parent.day }];
      }
      if (sql.includes('SELECT id FROM "VehicleDriverSource"')) return [];
      return [];
    },
    async $executeRaw(strings: TemplateStringsArray, ...values: unknown[]) {
      const sql = strings.join("?").replace(/\s+/g, " ").trim();
      state.calls.push(`execute:${sql}`);
      if (sql.includes('UPDATE "VehicleDriverDay"')) { state.parent.isActive = false; return 1; }
      if (sql.includes('UPDATE "SaleVehicle"')) {
        state.aggregate = sql.includes('"vehicleId"=')
          ? { ...state.aggregate, vehicleId: values[0] as string, active: values[1] as boolean,
            updatedById: values[2] as string, version: values[3] as number }
          : { ...state.aggregate, updatedById: values[0] as string, version: values[1] as number };
        return 1;
      }
      if (sql.includes('INSERT INTO "SaleVehicleEvent"')) {
        const [id, saleVehicleId, sequence, eventType, previousVehicleId, newVehicleId, previousVehicleLabel,
          newVehicleLabel, previousActive, newActive, saleDateAtEvent, previousDriverLinkageState, newDriverLinkageState,
          driverLinkageOriginEventId, currentDriverSourceEventId, previousDriverSourceEventId,
          deactivatedDriverSourceEventId, vehicleDriverDayId, vehicleDriverDayCreated, driverSourceType, driverSourceId,
          actorId, reason, operationKey, operationDigest, cancellationId, saleCorrectionId] = values as unknown[];
        const created: SaleVehicleEventSnapshot = { id: String(id), saleVehicleId: String(saleVehicleId), sequence: Number(sequence),
          eventType: eventType as SaleVehicleEventSnapshot["eventType"], previousVehicleId: previousVehicleId as string | null,
          newVehicleId: newVehicleId as string | null, previousVehicleLabel: previousVehicleLabel as string | null,
          newVehicleLabel: newVehicleLabel as string | null, previousActive: previousActive as boolean | null,
          newActive: Boolean(newActive), saleDateAtEvent: saleDateAtEvent as Date,
          previousDriverLinkageState: previousDriverLinkageState as SaleVehicleEventSnapshot["previousDriverLinkageState"],
          newDriverLinkageState: newDriverLinkageState as SaleVehicleEventSnapshot["newDriverLinkageState"],
          driverLinkageOriginEventId: driverLinkageOriginEventId as string | null,
          currentDriverSourceEventId: currentDriverSourceEventId as string | null,
          previousDriverSourceEventId: previousDriverSourceEventId as string | null,
          deactivatedDriverSourceEventId: deactivatedDriverSourceEventId as string | null,
          vehicleDriverDayId: vehicleDriverDayId as string | null, vehicleDriverDayCreated: Boolean(vehicleDriverDayCreated),
          driverSourceType: driverSourceType as string | null, driverSourceId: driverSourceId as string | null,
          actorId: String(actorId), reason: reason as string | null, operationKey: String(operationKey),
          operationDigest: String(operationDigest), cancellationId: cancellationId as string | null,
          saleCorrectionId: saleCorrectionId as string | null };
        state.insertedEvents.push(created);
        state.events.push(created);
        return 1;
      }
      return 0;
    },
    employeeDriverDay: { async findUnique() { return { assigned: state.assigned }; } },
    vehicleDriverDay: {
      async findUnique() { return null; },
      async upsert(input: { create: { employeeId: string; vehicleId: string; day: Date } }) {
        state.parent = { id: "day-b", employeeId: input.create.employeeId, vehicleId: input.create.vehicleId,
          day: input.create.day, isActive: true }; return { id: "day-b" };
      },
    },
    vehicleDriverSource: { async createMany(input: { data: Array<{ sourceId: string; sourceType: string; vehicleDayId: string }> }) {
      state.sourceCreates += 1; const row = input.data[0]; state.source = { id: "source-b", sourceType: row.sourceType,
        sourceId: row.sourceId, vehicleDayId: row.vehicleDayId, isActive: true }; return { count: 1 };
    } },
    auditLog: { async create(input: unknown) { if (state.failAudit) throw new Error("AUDIT_WRITE_FAILED"); state.audits.push(input); return input; } },
  };
  return tx;
}

function transactionActor(role: "ADMIN" | "STAFF" = "ADMIN"): SaleVehicleActor { return { userId: "admin-1", role }; }
function mutation(overrides: Partial<Parameters<typeof mutateSaleVehicleAssociation>[1]> = {}) {
  return { saleId: "sale-1", actor: transactionActor(), operation: "REMOVE" as const, requestedVehicleId: null,
    expectedVersion: 1, operationKey: "operation-1", reason: "Vehicle reassignment", writesEnabled: true, ...overrides };
}

test("production mutation creates linked REMOVED event, clears current pointer, preserves origin and audits once", async () => {
  const state = makeFakeState();
  const tx = transactionDouble(state);
  await mutateSaleVehicleAssociation(tx as never, mutation());
  const [removed] = state.insertedEvents;
  assert.equal(removed.eventType, "REMOVED");
  assert.equal(removed.previousActive, true);
  assert.equal(removed.newActive, false);
  assert.equal(removed.previousDriverLinkageState, "LINKED");
  assert.equal(removed.newDriverLinkageState, "REMOVED");
  assert.equal(removed.previousVehicleId, "vehicle-a");
  assert.equal(removed.newVehicleId, null);
  assert.equal(state.aggregate.vehicleId, "vehicle-a");
  assert.equal(state.aggregate.version, 2);
  assert.equal(removed.sequence, 2);
  assert.equal(removed.driverLinkageOriginEventId, "event-1");
  assert.equal(removed.previousDriverSourceEventId, "event-1");
  assert.equal(removed.currentDriverSourceEventId, null);
  assert.equal(removed.deactivatedDriverSourceEventId, "event-1");
  assert.equal(state.source.isActive, false);
  assert.equal(state.parent.isActive, false);
  assert.equal(state.audits.length, 1);
  const ref = state.audits.at(-1) as { data: { userId: string; entityId: string; action: string; reason: string; afterData: unknown } };
  assert.equal(ref.data.userId, "admin-1");
  assert.equal(ref.data.entityId, removed.id);
  assert.equal(ref.data.action, "SALE_VEHICLE_ASSOCIATION_REMOVED");
  assert.equal(ref.data.reason, "Vehicle reassignment");
  assert.deepEqual(ref.data.afterData, { saleId: "sale-1", saleVehicleId: "association-1", eventId: removed.id });
  const lockOrder = ["sale-vehicle-operation", "sale-lifecycle", "employee-commission", "employee-driver-day", "vehicle-driver-day"]
    .map(namespace => state.calls.findIndex(call => call.includes(`hashtext('${namespace}')`)));
  assert.deepEqual(lockOrder, [...lockOrder].sort((a, b) => a - b));
  assert.ok(state.calls.findIndex(call => call.includes('SELECT id, "isActive" FROM "VehicleDriverDay"')) <
    state.calls.findIndex(call => call.includes('SELECT id, "isActive" FROM "VehicleDriverSource"')));
});

test("production correction appends a lineage-preserving event without touching driver duty, source or earnings", async () => {
  const initial = event({ newDriverLinkageState: "LINKED", driverLinkageOriginEventId: "event-1",
    currentDriverSourceEventId: "event-1", vehicleDriverDayId: "day-a", driverSourceType: "SALES",
    driverSourceId: saleVehicleSourceId("event-1") });
  const state = makeFakeState({ events: [initial], aggregate: aggregate([initial]) });
  const beforeSource = { ...state.source };
  const beforeParent = { ...state.parent };
  const correctionEvent = await appendSaleVehicleCorrectionEvent(transactionDouble(state) as never, {
    saleId: "sale-1", correctionId: "correction-1", actorId: "admin-1", reason: `Corrected salesperson attribution ${"x".repeat(700)}`,
  });
  assert.equal(correctionEvent?.eventType, "CORRECTED");
  assert.equal(correctionEvent?.sequence, 2);
  assert.equal(correctionEvent?.previousVehicleId, "vehicle-a");
  assert.equal(correctionEvent?.newVehicleId, "vehicle-a");
  assert.equal(correctionEvent?.previousDriverLinkageState, "LINKED");
  assert.equal(correctionEvent?.newDriverLinkageState, "LINKED");
  assert.equal(correctionEvent?.driverLinkageOriginEventId, "event-1");
  assert.equal(correctionEvent?.currentDriverSourceEventId, "event-1");
  assert.equal(correctionEvent?.previousDriverSourceEventId, "event-1");
  assert.equal(correctionEvent?.driverSourceType, null);
  assert.equal(correctionEvent?.deactivatedDriverSourceEventId, null);
  assert.equal(correctionEvent?.saleCorrectionId, "correction-1");
  assert.equal(correctionEvent?.reason?.length, 734);
  assert.equal(state.aggregate.version, 2);
  assert.deepEqual(state.source, beforeSource);
  assert.deepEqual(state.parent, beforeParent);
  assert.equal(state.audits.length, 1);
});

test("sale-date correction records the corrected date without changing a descriptive association", async () => {
  const descriptive = event();
  const state = makeFakeState({ sale: { id: "sale-1", salesEmployeeId: null, saleDate: date("2026-12-01"), status: "ACTIVE" },
    events: [descriptive], aggregate: aggregate([descriptive]) });
  const corrected = await appendSaleVehicleCorrectionEvent(transactionDouble(state) as never, {
    saleId: "sale-1", correctionId: "correction-date", actorId: "admin-1", reason: "Correct sale date",
    originalSaleDate: date("2026-12-01"), correctedSaleDate: date("2026-12-02"),
  });
  assert.equal(corrected?.saleDateAtEvent.toISOString().slice(0, 10), "2026-12-02");
  assert.equal(corrected?.newDriverLinkageState, "NONE");
  assert.equal(corrected?.driverSourceType, null);
  assert.equal(state.sourceCreates, 0);
});

test("linked sale-date correction fails closed when the same employee has no duty on the target date", async () => {
  const state = makeFakeState({ assigned: false });
  await assert.rejects(() => appendSaleVehicleCorrectionEvent(transactionDouble(state) as never, {
    saleId: "sale-1", correctionId: "correction-date", actorId: "admin-1", reason: "Correct sale date",
    originalSaleDate: date("2026-12-01"), correctedSaleDate: date("2026-12-02"),
  }), /already have Driver duty/);
  assert.equal(state.insertedEvents.length, 0);
  assert.equal(state.sourceCreates, 0);
  assert.equal(state.source.isActive, true);
});

test("linked sale-date correction follows the historical driver after salesperson correction", async () => {
  const linked = event({ newDriverLinkageState: "LINKED", driverLinkageOriginEventId: "event-1",
    currentDriverSourceEventId: "event-1", vehicleDriverDayId: "day-a", driverSourceType: "SALES",
    driverSourceId: saleVehicleSourceId("event-1") });
  const state = makeFakeState({
    sale: { id: "sale-1", salesEmployeeId: "replacement-salesperson", saleDate: date("2026-12-01"), status: "ACTIVE" },
    events: [linked], aggregate: aggregate([linked]), assigned: true,
  });
  const corrected = await appendSaleVehicleCorrectionEvent(transactionDouble(state) as never, {
    saleId: "sale-1", correctionId: "correction-date-after-salesperson", actorId: "admin-1", reason: "Correct date after salesperson",
    originalSaleDate: date("2026-12-01"), correctedSaleDate: date("2026-12-02"),
  });
  assert.equal(corrected?.newDriverLinkageState, "LINKED");
  assert.equal(corrected?.driverSourceType, "SALES");
  assert.equal(state.sourceCreates, 1);
  assert.equal(state.parent.employeeId, "employee-1");
  assert.equal(state.parent.day.toISOString().slice(0, 10), "2026-12-02");
});

test("disabled lifecycle gate permits exact replay but rejects a new mutation before sale locking", async () => {
  const request = mutation({ writesEnabled: false });
  const digest = saleVehicleOperationDigest({ operationKey: request.operationKey, eventType: "REMOVED", saleId: request.saleId,
    requestedVehicleId: null, expectedVersion: request.expectedVersion, reason: request.reason, authenticatedActorId: request.actor.userId });
  const prior = event({ eventType: "REMOVED", sequence: 2, previousVehicleId: "vehicle-a", newVehicleId: null,
    previousVehicleLabel: "Truck A", previousActive: true, newActive: false, previousDriverLinkageState: "LINKED",
    newDriverLinkageState: "REMOVED", driverLinkageOriginEventId: "event-1", previousDriverSourceEventId: "event-1",
    deactivatedDriverSourceEventId: "event-1", actorId: request.actor.userId, reason: request.reason,
    operationKey: request.operationKey, operationDigest: digest });
  const replayState = makeFakeState({ replay: prior });
  const replay = await mutateSaleVehicleAssociation(transactionDouble(replayState) as never, request);
  assert.equal(replay.replayed, true);
  assert.equal(replayState.insertedEvents.length, 0);
  assert.equal(replayState.audits.length, 0);

  const newState = makeFakeState();
  await assert.rejects(() => mutateSaleVehicleAssociation(transactionDouble(newState) as never, request), /writes are disabled/);
  assert.equal(newState.calls.some(call => call.includes("sale-lifecycle")), false);
  assert.equal(newState.insertedEvents.length, 0);
});

test("production descriptive removal does not inspect or mutate driver-source records", async () => {
  const descriptive = event();
  const state = makeFakeState({ events: [descriptive], aggregate: aggregate([descriptive]) });
  const tx = transactionDouble(state);
  await mutateSaleVehicleAssociation(tx as never, mutation());
  assert.equal(state.insertedEvents[0].newDriverLinkageState, "NONE");
  assert.equal(state.insertedEvents[0].driverSourceId, null);
  assert.equal(state.sourceCreates, 0);
  assert.equal(state.calls.some(call => call.includes('FROM "VehicleDriverSource" source')), false);
  assert.equal(state.calls.some(call => call.includes('UPDATE "VehicleDriverSource"')), false);
});

test("production removal accepts externally inactive source without deactivation or parent cleanup", async () => {
  const state = makeFakeState({ source: { id: "source-a", sourceType: "SALES", sourceId: saleVehicleSourceId("event-1"), vehicleDayId: "day-a", isActive: false },
    parent: { id: "day-a", employeeId: "employee-1", vehicleId: "vehicle-a", day: date("2026-12-01"), isActive: false } });
  await mutateSaleVehicleAssociation(transactionDouble(state) as never, mutation());
  const removed = state.insertedEvents[0];
  assert.equal(removed.newDriverLinkageState, "REMOVED");
  assert.equal(removed.previousDriverSourceEventId, "event-1");
  assert.equal(removed.deactivatedDriverSourceEventId, null);
  assert.equal(state.calls.some(call => call.includes('UPDATE "VehicleDriverDay"')), false);
  assert.equal(state.calls.some(call => call.includes('UPDATE "VehicleDriverSource"')), false);
});

test("source activity is re-read after an intervening assignment removal obtains the employee-day lock", async () => {
  const state = makeFakeState({ deactivateOnEmployeeDayLock: true });
  await mutateSaleVehicleAssociation(transactionDouble(state) as never, mutation());
  assert.equal(state.insertedEvents[0].deactivatedDriverSourceEventId, null);
  assert.equal(state.calls.some(call => call.includes('UPDATE "VehicleDriverSource"')), false);
  assert.equal(state.calls.some(call => call.includes('UPDATE "VehicleDriverDay"')), false);
});

test("production linked change rotates an externally inactive source without claiming its deactivation", async () => {
  const state = makeFakeState({ source: { id: "source-a", sourceType: "SALES", sourceId: saleVehicleSourceId("event-1"), vehicleDayId: "day-a", isActive: false },
    parent: { id: "day-a", employeeId: "employee-1", vehicleId: "vehicle-a", day: date("2026-12-01"), isActive: false } });
  const tx = transactionDouble(state);
  await mutateSaleVehicleAssociation(tx as never, mutation({ operation: "CHANGE", requestedVehicleId: "vehicle-b" }));
  const changed = state.insertedEvents[0];
  assert.equal(changed.newDriverLinkageState, "LINKED");
  assert.equal(changed.driverLinkageOriginEventId, "event-1");
  assert.equal(changed.previousDriverSourceEventId, "event-1");
  assert.equal(changed.currentDriverSourceEventId, changed.id);
  assert.equal(changed.deactivatedDriverSourceEventId, null);
  assert.equal(changed.driverSourceId, saleVehicleSourceId(changed.id));
  assert.equal(state.sourceCreates, 1);
  assert.equal(state.source.isActive, true); // the fake now holds only the new episode
  assert.equal(state.calls.some(call => call.includes('UPDATE "VehicleDriverSource"')), false);
});

test("production linked reactivation requires existing duty and creates a fresh source episode", async () => {
  const linked = event({ newDriverLinkageState: "LINKED", driverLinkageOriginEventId: "event-1",
    currentDriverSourceEventId: "event-1", vehicleDriverDayId: "day-a", driverSourceType: "SALES",
    driverSourceId: saleVehicleSourceId("event-1") });
  const removed = event({ id: "event-2", sequence: 2, eventType: "REMOVED", previousVehicleId: "vehicle-a",
    newVehicleId: null, previousVehicleLabel: "Truck A", newVehicleLabel: null, previousActive: true, newActive: false,
    previousDriverLinkageState: "LINKED", newDriverLinkageState: "REMOVED", driverLinkageOriginEventId: "event-1",
    currentDriverSourceEventId: null, previousDriverSourceEventId: "event-1", operationKey: "old-remove", actorId: "admin-1" });
  const state = makeFakeState({ events: [linked, removed], aggregate: aggregate([linked, removed]),
    source: { id: "source-a", sourceType: "SALES", sourceId: saleVehicleSourceId("event-1"), vehicleDayId: "day-a", isActive: false },
    parent: { id: "day-a", employeeId: "employee-1", vehicleId: "vehicle-a", day: date("2026-12-01"), isActive: false } });
  await mutateSaleVehicleAssociation(transactionDouble(state) as never,
    mutation({ operation: "REACTIVATE", requestedVehicleId: "vehicle-b", expectedVersion: 2 }));
  const reactivated = state.insertedEvents[0];
  assert.equal(reactivated.newDriverLinkageState, "LINKED");
  assert.equal(reactivated.driverLinkageOriginEventId, "event-1");
  assert.equal(reactivated.previousDriverSourceEventId, "event-1");
  assert.equal(reactivated.currentDriverSourceEventId, reactivated.id);
  assert.equal(reactivated.driverSourceId, saleVehicleSourceId(reactivated.id));
  assert.equal(reactivated.deactivatedDriverSourceEventId, null);
  assert.equal(state.sourceCreates, 1);

  const noDuty = makeFakeState({ events: [linked, removed], aggregate: aggregate([linked, removed]), assigned: false,
    source: { id: "source-a", sourceType: "SALES", sourceId: saleVehicleSourceId("event-1"), vehicleDayId: "day-a", isActive: false },
    parent: { id: "day-a", employeeId: "employee-1", vehicleId: "vehicle-a", day: date("2026-12-01"), isActive: false } });
  await assert.rejects(() => mutateSaleVehicleAssociation(transactionDouble(noDuty) as never,
    mutation({ operation: "REACTIVATE", requestedVehicleId: "vehicle-b", expectedVersion: 2 })), /already have Driver duty/);
  assert.equal(noDuty.sourceCreates, 0);
});

test("production linked mutation rejects missing duty and invalid provenance before mutation", async () => {
  const missingDuty = makeFakeState({ assigned: false });
  await assert.rejects(() => mutateSaleVehicleAssociation(transactionDouble(missingDuty) as never,
    mutation({ operation: "CHANGE", requestedVehicleId: "vehicle-b" })), /already have Driver duty/);
  assert.equal(missingDuty.insertedEvents.length, 0);
  assert.equal(missingDuty.sourceCreates, 0);

  const invalidSource = makeFakeState({ source: { id: "source-a", sourceType: "SALES", sourceId: "legacy-source", vehicleDayId: "day-a", isActive: true } });
  await assert.rejects(() => mutateSaleVehicleAssociation(transactionDouble(invalidSource) as never, mutation()), /provenance/);
  assert.equal(invalidSource.insertedEvents.length, 0);
});

test("operation replay is authorized and returned before later cancellation; it writes nothing", async () => {
  const request = mutation();
  const replayDigest = saleVehicleOperationDigest({ operationKey: request.operationKey, eventType: "REMOVED", saleId: request.saleId,
    requestedVehicleId: null, expectedVersion: request.expectedVersion, reason: request.reason,
    authenticatedActorId: request.actor.userId, correctionId: null, cancellationId: null });
  const replay = event({ id: "event-2", sequence: 2, eventType: "REMOVED", previousVehicleId: "vehicle-a", newVehicleId: null,
    previousVehicleLabel: "Truck A", previousActive: true, newActive: false, previousDriverLinkageState: "NONE",
    newDriverLinkageState: "NONE", operationKey: "operation-1", operationDigest: replayDigest, actorId: "admin-1" });
  const state = makeFakeState({ sale: { id: "sale-1", salesEmployeeId: null, saleDate: date("2026-12-01"), status: "CANCELLED" }, replay });
  const result = await mutateSaleVehicleAssociation(transactionDouble(state) as never, mutation());
  assert.equal(result.replayed, true);
  assert.equal(result.eventId, "event-2");
  assert.equal(state.calls.some(call => call.includes('FROM "Sale"')), false);
  assert.equal(state.insertedEvents.length, 0);
  assert.equal(state.sourceCreates, 0);
  assert.equal(state.audits.length, 0);
});

test("new cancelled-sale operations, conflicts, stale versions, unauthorized actors and invalid reasons reject", async () => {
  const cancelled = makeFakeState({ sale: { id: "sale-1", salesEmployeeId: null, saleDate: date("2026-12-01"), status: "CANCELLED" } });
  await assert.rejects(() => mutateSaleVehicleAssociation(transactionDouble(cancelled) as never, mutation()), /cancelled/);
  assert.equal(cancelled.insertedEvents.length, 0);

  const conflicting = makeFakeState({ replay: event({ id: "prior-event", operationKey: "operation-1", actorId: "another-admin",
    newDriverLinkageState: "NONE" }) });
  await assert.rejects(() => mutateSaleVehicleAssociation(transactionDouble(conflicting) as never, mutation()), /already used/);

  const linkedInitial = event({ newDriverLinkageState: "LINKED", driverLinkageOriginEventId: "event-1",
    currentDriverSourceEventId: "event-1", vehicleDriverDayId: "day-a", driverSourceType: "SALES",
    driverSourceId: saleVehicleSourceId("event-1") });
  const staleEvents = [linkedInitial, event({ id: "event-2", sequence: 2, eventType: "CHANGED", previousVehicleId: "vehicle-a",
    newVehicleId: "vehicle-b", previousVehicleLabel: "Truck A", newVehicleLabel: "Truck B", previousActive: true,
    newActive: true, previousDriverLinkageState: "LINKED", newDriverLinkageState: "LINKED",
    driverLinkageOriginEventId: "event-1", currentDriverSourceEventId: "event-2", previousDriverSourceEventId: "event-1",
    vehicleDriverDayId: "day-b", driverSourceType: "SALES", driverSourceId: saleVehicleSourceId("event-2"),
    deactivatedDriverSourceEventId: "event-1", operationKey: "previous-change", actorId: "admin-1" })];
  const stale = makeFakeState({ events: staleEvents, aggregate: aggregate(staleEvents) });
  await assert.rejects(() => mutateSaleVehicleAssociation(transactionDouble(stale) as never, mutation()), /changed/);

  const staff = makeFakeState({ actorRole: "STAFF" });
  await assert.rejects(() => mutateSaleVehicleAssociation(transactionDouble(staff) as never,
    mutation({ actor: transactionActor("STAFF") })), /not authorized/);
  const badReason = makeFakeState();
  await assert.rejects(() => mutateSaleVehicleAssociation(transactionDouble(badReason) as never, mutation({ reason: "  " })), /reason/);
});

test("unsupported runtime operation rejects before any advisory lock or mutation", async () => {
  const state = makeFakeState();
  await assert.rejects(() => mutateSaleVehicleAssociation(transactionDouble(state) as never,
    mutation({ operation: "BOGUS" as never })), /Unsupported/);
  assert.equal(state.calls.some(call => call.includes("pg_advisory_xact_lock")), false);
  assert.equal(state.insertedEvents.length, 0);
});

test("audit failure propagates to the caller-owned transaction and no write is attempted afterward", async () => {
  const state = makeFakeState({ failAudit: true });
  const tx = transactionDouble(state);
  await assert.rejects(() => mutateSaleVehicleAssociation(tx as never, mutation()), /AUDIT_WRITE_FAILED/);
  assert.equal(state.insertedEvents.length, 1);
  assert.equal(state.calls.some(call => call.startsWith("execute:UPDATE \"SaleVehicle\"")), true);
  assert.equal(state.audits.length, 0);
});

test("initial association exposes preparation only and has no unrestricted persistence entry point", () => {
  const initial = event();
  const prepared = prepareInitialSaleVehicleAssociation({
    sale: { id: "sale-1", salesEmployeeId: null, saleDate: date("2026-12-01"), status: "ACTIVE" },
    vehicle: { id: "vehicle-a", name: "Truck A", registrationNumber: "A-001", isActive: true, deactivatedAt: null },
    actorId: "admin-1", driverDuty: { intent: "OFF" }, associationId: "association-1", eventId: initial.id,
  });
  assert.equal(prepared.event.newDriverLinkageState, "NONE");
  assert.equal("createInitialSaleVehicleAssociation" in saleVehicleService, false);
});
