import { createHash, randomUUID } from "node:crypto";
import type { Prisma } from "@/generated/prisma/client";
import { dateText } from "./employee-dates";
import { lockEmployeeCommission } from "./employee-commission-adjustment";
import { lockEmployeeDriverDays } from "./employee-driver";
import { acquireSaleLifecycleLock } from "./sale-lifecycle-lock";
import {
  lockVehicleDriverDays,
  lockVehiclesForShare,
  recordVehicleDriverDay,
} from "./vehicle-management";

export type SaleVehicleEventType = "ASSOCIATED" | "CHANGED" | "REMOVED" | "REACTIVATED" | "CORRECTED" | "SALE_CANCELLED";
export type SaleVehicleLinkageState = "NONE" | "LINKED" | "REMOVED" | "CANCELLED";
export type SaleVehicleActor = {
  userId: string;
  role: "ADMIN" | "STAFF";
};

export type SaleVehicleEventSnapshot = {
  id: string;
  saleVehicleId: string;
  sequence: number;
  eventType: SaleVehicleEventType;
  previousVehicleId: string | null;
  newVehicleId: string | null;
  previousVehicleLabel: string | null;
  newVehicleLabel: string | null;
  previousActive: boolean | null;
  newActive: boolean;
  saleDateAtEvent: Date;
  previousDriverLinkageState: SaleVehicleLinkageState | null;
  newDriverLinkageState: SaleVehicleLinkageState;
  driverLinkageOriginEventId: string | null;
  currentDriverSourceEventId: string | null;
  previousDriverSourceEventId: string | null;
  deactivatedDriverSourceEventId: string | null;
  vehicleDriverDayId: string | null;
  vehicleDriverDayCreated: boolean;
  driverSourceType: string | null;
  driverSourceId: string | null;
  actorId: string;
  reason: string | null;
  operationKey: string;
  operationDigest: string;
  cancellationId: string | null;
  saleCorrectionId: string | null;
  createdAt?: Date;
};

export type SaleVehicleAggregateSnapshot = {
  id: string;
  saleId: string;
  vehicleId: string;
  active: boolean;
  createdById: string;
  updatedById: string;
  version: number;
};

export type SaleVehicleOperationResult = {
  replayed: boolean;
  saleVehicleId: string;
  eventId: string;
  sequence: number;
  eventType: SaleVehicleEventType;
  vehicleId: string;
  active: boolean;
  driverLinkageState: SaleVehicleLinkageState;
};

export type SaleVehicleRegistrationDuty =
  | { intent: "OFF" }
  | { intent: "AFFIRMATIVE"; decision: "assign" | "suggested"; employeeId: string; day: Date; decisionApplied: true };

type SaleRow = { id: string; salesEmployeeId: string | null; saleDate: Date; status: string };
type VehicleRow = { id: string; name: string; registrationNumber: string; isActive: boolean; deactivatedAt: Date | null };
type SourceContext = {
  event: SaleVehicleEventSnapshot;
  sourceId: string;
  sourceRowId: string;
  vehicleDriverDayId: string;
  employeeId: string;
  vehicleId: string;
  day: Date;
  sourceActive: boolean;
};
type MutableEventInput = {
  id: string;
  saleVehicleId: string;
  sequence: number;
  eventType: SaleVehicleEventType;
  previousVehicleId: string | null;
  newVehicleId: string | null;
  previousVehicleLabel: string | null;
  newVehicleLabel: string | null;
  previousActive: boolean | null;
  newActive: boolean;
  saleDateAtEvent: Date;
  previousDriverLinkageState: SaleVehicleLinkageState | null;
  newDriverLinkageState: SaleVehicleLinkageState;
  driverLinkageOriginEventId: string | null;
  currentDriverSourceEventId: string | null;
  previousDriverSourceEventId: string | null;
  deactivatedDriverSourceEventId: string | null;
  vehicleDriverDayId: string | null;
  vehicleDriverDayCreated: boolean;
  driverSourceType: "SALES" | null;
  driverSourceId: string | null;
  actorId: string;
  reason: string | null;
  operationKey: string;
  operationDigest: string;
  cancellationId: string | null;
  saleCorrectionId: string | null;
};

const validId = (value: unknown): value is string => typeof value === "string" && value.length > 0 && value.length <= 150;

export function normalizeSaleVehicleReason(value: string | null | undefined) {
  return value?.trim() ?? null;
}

export function validateSaleVehicleReason(value: string | null | undefined) {
  const normalized = normalizeSaleVehicleReason(value);
  if (!normalized || normalized.length > 500) throw new Error("Enter a reason of 1 to 500 characters.");
  return normalized;
}

export function validateSaleVehicleOperationKey(value: string) {
  if (typeof value !== "string" || !value.trim() || value.length > 100 || value !== value.trim()) {
    throw new Error("Invalid sale vehicle operation key.");
  }
  return value;
}

export function initialSaleVehicleOperationKey(saleId: string) {
  if (!validId(saleId)) throw new Error("Invalid sale identity.");
  return validateSaleVehicleOperationKey(`sale-vehicle-initial:${saleId}`);
}

export function cancellationSaleVehicleOperationKey(cancellationId: string) {
  if (!validId(cancellationId)) throw new Error("Invalid cancellation identity.");
  return validateSaleVehicleOperationKey(`sale-vehicle-cancel:${cancellationId}`);
}

export function saleVehicleOperationDigest(input: {
  operationKey: string;
  eventType: SaleVehicleEventType;
  saleId: string;
  requestedVehicleId?: string | null;
  expectedVersion?: number | null;
  reason?: string | null;
  authenticatedActorId: string;
  correctionId?: string | null;
  cancellationId?: string | null;
}) {
  validateSaleVehicleOperationKey(input.operationKey);
  if (!validId(input.saleId) || !validId(input.authenticatedActorId)) throw new Error("Invalid sale vehicle operation identity.");
  if (input.requestedVehicleId != null && !validId(input.requestedVehicleId)) throw new Error("Invalid requested vehicle identity.");
  if (input.expectedVersion != null && (!Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 1)) {
    throw new Error("Invalid sale vehicle version.");
  }
  const reason = normalizeSaleVehicleReason(input.reason);
  const maxReasonLength = input.eventType === "CORRECTED" ? 2000 : 500;
  if (reason && reason.length > maxReasonLength) throw new Error("Sale vehicle reason is too long.");
  const fixedOrder = [
    "SALE_VEHICLE_OPERATION_V1",
    input.operationKey,
    input.eventType,
    input.saleId,
    input.requestedVehicleId ?? null,
    input.expectedVersion ?? null,
    reason,
    input.authenticatedActorId,
    input.correctionId ?? null,
    input.cancellationId ?? null,
  ];
  return createHash("sha256").update(JSON.stringify(fixedOrder), "utf8").digest("hex");
}

export function saleVehicleSourceId(eventId: string) {
  if (!validId(eventId)) throw new Error("Invalid sale vehicle event identity.");
  const sourceId = `SALE_VEHICLE_EVENT:${eventId}`;
  if (sourceId.length > 100) throw new Error("Sale vehicle source identity is too long.");
  return sourceId;
}

export function buildSaleVehicleEvent(input: MutableEventInput): MutableEventInput {
  if (!validId(input.id) || !validId(input.saleVehicleId) || !validId(input.actorId) ||
    !Number.isSafeInteger(input.sequence) || input.sequence < 1 || Number.isNaN(input.saleDateAtEvent.getTime())) {
    throw new Error("Invalid sale vehicle event identity or sequence.");
  }
  validateSaleVehicleOperationKey(input.operationKey);
  if (!/^[0-9a-f]{64}$/.test(input.operationDigest)) throw new Error("Invalid sale vehicle operation digest.");
  const maxReasonLength = input.eventType === "CORRECTED" ? 2000 : 500;
  if (input.reason !== null && input.reason.length > maxReasonLength) throw new Error("Sale vehicle reason is too long.");
  const hasSource = input.driverSourceType !== null || input.driverSourceId !== null || input.vehicleDriverDayId !== null;
  if (hasSource && (input.driverSourceType !== "SALES" || input.driverSourceId !== saleVehicleSourceId(input.id) ||
    !input.vehicleDriverDayId || input.newDriverLinkageState !== "LINKED" || input.currentDriverSourceEventId !== input.id)) {
    throw new Error("Sale vehicle source event shape is invalid.");
  }
  if (input.vehicleDriverDayCreated && !hasSource) throw new Error("Sale vehicle day creation requires source provenance.");
  if (input.deactivatedDriverSourceEventId !== null &&
    (input.previousDriverSourceEventId === null || input.deactivatedDriverSourceEventId !== input.previousDriverSourceEventId)) {
    throw new Error("Sale vehicle source deactivation pointer is invalid.");
  }
  if (input.newDriverLinkageState === "NONE" &&
    (input.driverLinkageOriginEventId !== null || input.currentDriverSourceEventId !== null || hasSource)) {
    throw new Error("Descriptive sale vehicle events cannot contain driver linkage.");
  }
  if (input.newDriverLinkageState === "LINKED" &&
    (!input.newActive || !input.driverLinkageOriginEventId || !input.currentDriverSourceEventId)) {
    throw new Error("Linked sale vehicle events require active source lineage.");
  }
  if (input.newDriverLinkageState === "REMOVED" &&
    (input.newActive || !input.driverLinkageOriginEventId || input.currentDriverSourceEventId !== null)) {
    throw new Error("Removed sale vehicle events require retained inactive lineage.");
  }
  if (input.newDriverLinkageState === "CANCELLED" &&
    (input.eventType !== "SALE_CANCELLED" || input.newActive || input.currentDriverSourceEventId !== null)) {
    throw new Error("Cancelled sale vehicle event shape is invalid.");
  }
  if (input.eventType === "ASSOCIATED" && (input.sequence !== 1 || input.previousActive !== null ||
    input.previousDriverLinkageState !== null || input.previousVehicleId !== null || !input.newActive || !input.newVehicleId ||
    (input.newDriverLinkageState === "LINKED" && input.driverLinkageOriginEventId !== input.id))) {
    throw new Error("Initial sale vehicle event shape is invalid.");
  }
  if (input.eventType === "CHANGED" && (!input.previousActive || !input.newActive || !input.previousVehicleId ||
    !input.newVehicleId || input.previousVehicleId === input.newVehicleId ||
    !["NONE", "LINKED"].includes(input.newDriverLinkageState))) throw new Error("Sale vehicle change event shape is invalid.");
  if (input.eventType === "REMOVED" && (!input.previousActive || input.newActive || !input.previousVehicleId ||
    input.newVehicleId !== null || !["NONE", "REMOVED"].includes(input.newDriverLinkageState))) {
    throw new Error("Sale vehicle removal event shape is invalid.");
  }
  if (input.eventType === "REACTIVATED" && (input.previousActive || !input.newActive || !input.newVehicleId ||
    !["NONE", "LINKED"].includes(input.newDriverLinkageState))) throw new Error("Sale vehicle reactivation event shape is invalid.");
  if (input.eventType === "CORRECTED" && (input.saleCorrectionId === null ||
    input.previousVehicleId !== input.newVehicleId || input.previousActive !== input.newActive ||
    input.previousDriverLinkageState !== input.newDriverLinkageState)) throw new Error("Sale vehicle correction event shape is invalid.");
  if (input.eventType === "SALE_CANCELLED" && (input.cancellationId === null || input.newActive ||
    input.newVehicleId !== input.previousVehicleId || input.newDriverLinkageState !== "CANCELLED")) {
    throw new Error("Sale vehicle cancellation event shape is invalid.");
  }
  if (input.eventType !== "CORRECTED" && input.saleCorrectionId !== null) throw new Error("Unexpected sale correction reference.");
  if (input.eventType !== "SALE_CANCELLED" && input.cancellationId !== null) throw new Error("Unexpected cancellation reference.");
  return input;
}

export function isVehicleEligibleForDate(input: { isActive: boolean; deactivatedAt: Date | null }, day: Date) {
  if (Number.isNaN(day.getTime())) return false;
  return input.isActive || Boolean(input.deactivatedAt && dateText(day) <= dateText(input.deactivatedAt));
}

export function validateSaleVehicleSourceProvenance(input: {
  aggregateId: string;
  sourceEvent: SaleVehicleEventSnapshot;
  sourceType: string;
  sourceId: string;
  vehicleDriverDayId: string;
  dayEmployeeId: string;
  dayVehicleId: string;
  day: Date;
}) {
  const event = input.sourceEvent;
  if (event.saleVehicleId !== input.aggregateId || event.driverSourceType !== "SALES" ||
    event.driverSourceId !== saleVehicleSourceId(event.id) || input.sourceType !== "SALES" ||
    input.sourceId !== event.driverSourceId || input.vehicleDriverDayId !== event.vehicleDriverDayId ||
    input.dayVehicleId !== event.newVehicleId || dateText(input.day) !== dateText(event.saleDateAtEvent) ||
    !validId(input.dayEmployeeId)) {
    throw new Error("Sale vehicle driver-source provenance is missing or inconsistent.");
  }
}

function retainedVehicle(events: readonly SaleVehicleEventSnapshot[]) {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    if (events[index].newVehicleId) return events[index].newVehicleId;
  }
  return null;
}

export function validateSaleVehicleHistory(aggregate: SaleVehicleAggregateSnapshot, events: readonly SaleVehicleEventSnapshot[]) {
  if (!validId(aggregate.id) || !validId(aggregate.saleId) || !validId(aggregate.vehicleId) ||
    !Number.isSafeInteger(aggregate.version) || aggregate.version < 1 || !events.length || aggregate.version !== events.length) {
    throw new Error("Sale vehicle history is incomplete.");
  }
  const first = events[0];
  if (first.sequence !== 1 || first.eventType !== "ASSOCIATED" || first.previousActive !== null ||
    first.previousDriverLinkageState !== null || first.previousVehicleId !== null || first.previousDriverSourceEventId !== null ||
    first.deactivatedDriverSourceEventId !== null || !first.newVehicleId || !first.newActive) {
    throw new Error("Sale vehicle history has an invalid initial event.");
  }
  const eventIds = new Set<string>();
  const operationKeys = new Set<string>();
  const deactivatedSources = new Set<string>();
  const indexById = new Map(events.map((event, index) => [event.id, index]));
  const sourceCreator = (sourceEventId: string, beforeIndex: number, allowSelf: boolean) => {
    const index = indexById.get(sourceEventId);
    if (index === undefined || index > beforeIndex || (!allowSelf && index === beforeIndex)) {
      throw new Error("Sale vehicle source pointer is missing or points forward.");
    }
    const sourceEvent = events[index];
    if (sourceEvent.driverSourceType !== "SALES" || sourceEvent.driverSourceId !== saleVehicleSourceId(sourceEvent.id) ||
      !sourceEvent.vehicleDriverDayId || sourceEvent.currentDriverSourceEventId !== sourceEvent.id ||
      sourceEvent.newDriverLinkageState !== "LINKED" || !sourceEvent.newVehicleId) {
      throw new Error("Sale vehicle source pointer does not identify an exact source-creating event.");
    }
    return sourceEvent;
  };
  let origin: string | null = null;
  for (let index = 0; index < events.length; index += 1) {
    const event = events[index];
    if (!validId(event.id) || eventIds.has(event.id) || event.saleVehicleId !== aggregate.id ||
      event.sequence !== index + 1 || operationKeys.has(event.operationKey)) {
      throw new Error("Sale vehicle event sequence or identity is invalid.");
    }
    eventIds.add(event.id);
    operationKeys.add(event.operationKey);
    try { buildSaleVehicleEvent(event as MutableEventInput); } catch {
      throw new Error("Sale vehicle event shape is invalid.");
    }
    if (event.deactivatedDriverSourceEventId) {
      if (deactivatedSources.has(event.deactivatedDriverSourceEventId) ||
        event.deactivatedDriverSourceEventId !== event.previousDriverSourceEventId) {
        throw new Error("Sale vehicle deactivation attribution is inconsistent.");
      }
      deactivatedSources.add(event.deactivatedDriverSourceEventId);
    }
    if (index === 0) {
      origin = event.driverLinkageOriginEventId;
      if (event.newDriverLinkageState === "LINKED") {
        if (origin !== event.id || event.currentDriverSourceEventId !== event.id || !event.driverSourceId) {
          throw new Error("Initial linkage origin is invalid.");
        }
      } else if (event.newDriverLinkageState !== "NONE" || origin !== null || event.currentDriverSourceEventId !== null) {
        throw new Error("Initial descriptive association has invalid linkage state.");
      }
      continue;
    }

    const prior = events[index - 1];
    if (prior.newDriverLinkageState === "CANCELLED") throw new Error("Sale vehicle history continues after cancellation.");
    const previousVehicle = retainedVehicle(events.slice(0, index));
    const previousSource = prior.currentDriverSourceEventId ?? prior.previousDriverSourceEventId;
    if (event.previousActive !== prior.newActive || event.previousDriverLinkageState !== prior.newDriverLinkageState ||
      event.previousVehicleId !== previousVehicle || event.previousDriverSourceEventId !== previousSource) {
      throw new Error("Sale vehicle event snapshots do not match their predecessor.");
    }
    if (event.driverLinkageOriginEventId !== origin) throw new Error("Sale vehicle linkage origin changed.");
    if (prior.newDriverLinkageState === "NONE" && (event.newDriverLinkageState !== "NONE" || event.driverSourceType !== null)) {
      throw new Error("Descriptive sale vehicle cannot acquire driver linkage.");
    }

    switch (event.eventType) {
      case "CHANGED":
        if (!prior.newActive || !event.newActive || !event.previousVehicleId || !event.newVehicleId ||
          event.previousVehicleId === event.newVehicleId || !["NONE", "LINKED"].includes(prior.newDriverLinkageState) ||
          (prior.newDriverLinkageState === "LINKED" && (event.newDriverLinkageState !== "LINKED" || event.currentDriverSourceEventId !== event.id)) ||
          (prior.newDriverLinkageState === "NONE" && event.newDriverLinkageState !== "NONE")) {
          throw new Error("Sale vehicle change transition is invalid.");
        }
        break;
      case "REMOVED":
        if (!prior.newActive || event.newActive || !event.previousVehicleId || event.newVehicleId !== null ||
          !["NONE", "LINKED"].includes(prior.newDriverLinkageState) ||
          (prior.newDriverLinkageState === "LINKED" && event.newDriverLinkageState !== "REMOVED") ||
          (prior.newDriverLinkageState === "NONE" && event.newDriverLinkageState !== "NONE")) {
          throw new Error("Sale vehicle removal transition is invalid.");
        }
        break;
      case "REACTIVATED":
        if (prior.newActive || !event.newActive || !event.newVehicleId ||
          !["NONE", "REMOVED"].includes(prior.newDriverLinkageState) ||
          (prior.newDriverLinkageState === "REMOVED" && (event.newDriverLinkageState !== "LINKED" || event.currentDriverSourceEventId !== event.id)) ||
          (prior.newDriverLinkageState === "NONE" && event.newDriverLinkageState !== "NONE")) {
          throw new Error("Sale vehicle reactivation transition is invalid.");
        }
        break;
      case "CORRECTED":
        if (event.previousVehicleId !== event.newVehicleId || event.newActive !== prior.newActive ||
          event.newDriverLinkageState !== prior.newDriverLinkageState ||
          (prior.newDriverLinkageState !== "LINKED" && event.driverSourceType !== null) ||
          (prior.newDriverLinkageState === "LINKED" && event.driverSourceType !== null && event.currentDriverSourceEventId !== event.id) ||
          (prior.newDriverLinkageState === "LINKED" && event.driverSourceType === null &&
            event.currentDriverSourceEventId !== prior.currentDriverSourceEventId)) {
          throw new Error("Sale vehicle correction changed lifecycle state.");
        }
        break;
      case "SALE_CANCELLED":
        if (event.newActive || event.newVehicleId !== event.previousVehicleId ||
          event.newDriverLinkageState !== "CANCELLED" || event.currentDriverSourceEventId !== null) {
          throw new Error("Sale vehicle cancellation transition is invalid.");
        }
        break;
      case "ASSOCIATED":
        throw new Error("Sale vehicle history contains a second initial event.");
    }

    if (event.currentDriverSourceEventId) {
      const sourceEvent = sourceCreator(event.currentDriverSourceEventId, index, true);
      if (sourceEvent.newVehicleId !== event.newVehicleId || dateText(sourceEvent.saleDateAtEvent) !== dateText(event.saleDateAtEvent)) {
        throw new Error("Current sale vehicle source does not match the event vehicle and date.");
      }
    }
    if (event.previousDriverSourceEventId) sourceCreator(event.previousDriverSourceEventId, index, false);
    if (event.driverLinkageOriginEventId) {
      const originEvent = sourceCreator(event.driverLinkageOriginEventId, index, true);
      if (originEvent.sequence !== 1) throw new Error("Sale vehicle linkage origin is not the initial source event.");
    }
    if (event.deactivatedDriverSourceEventId) sourceCreator(event.deactivatedDriverSourceEventId, index, false);
  }
  const latest = events.at(-1)!;
  const latestVehicle = retainedVehicle(events);
  if (aggregate.active !== latest.newActive || aggregate.vehicleId !== latestVehicle ||
    aggregate.createdById !== first.actorId || aggregate.updatedById !== latest.actorId) {
    throw new Error("Sale vehicle aggregate does not match its history.");
  }
  return latest;
}
function eventResult(event: SaleVehicleEventSnapshot, replayed: boolean): SaleVehicleOperationResult {
  const vehicleId = event.eventType === "REMOVED" ? event.previousVehicleId : event.newVehicleId ?? event.previousVehicleId;
  if (!vehicleId) throw new Error("Sale vehicle event has no retained vehicle.");
  return {
    replayed,
    saleVehicleId: event.saleVehicleId,
    eventId: event.id,
    sequence: event.sequence,
    eventType: event.eventType,
    vehicleId,
    active: event.newActive,
    driverLinkageState: event.newDriverLinkageState,
  };
}

async function authorizeActor(tx: Prisma.TransactionClient, actor: SaleVehicleActor) {
  if (!actor || typeof actor !== "object" || !validId(actor.userId) || actor.role !== "ADMIN") {
    throw new Error("Sale vehicle operation is not authorized.");
  }
  const users = await tx.$queryRaw<{ role: string; isActive: boolean }[]>`
    SELECT role, "isActive" FROM "User" WHERE id=${actor.userId}
  `;
  if (!users[0]?.isActive || users[0].role !== actor.role || users[0].role !== "ADMIN") {
    throw new Error("Sale vehicle operation is not authorized.");
  }
}

export async function lockSaleVehicleOperation(tx: Prisma.TransactionClient, operationKey: string) {
  await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtext('sale-vehicle-operation'), hashtext(${operationKey}))`;
}

async function createAssociationAuditReference(
  tx: Prisma.TransactionClient,
  input: { actorId: string; saleId: string; associationId: string; eventId: string; eventType: "CHANGED" | "REMOVED" | "REACTIVATED" | "CORRECTED"; reason: string },
) {
  await tx.auditLog.create({ data: {
    userId: input.actorId,
    entityType: "SaleVehicleEvent",
    entityId: input.eventId,
    action: `SALE_VEHICLE_ASSOCIATION_${input.eventType}`,
    reason: input.reason,
    afterData: { saleId: input.saleId, saleVehicleId: input.associationId, eventId: input.eventId },
  } });
}

async function getOperationReplay(
  tx: Prisma.TransactionClient,
  operationKey: string,
  saleId: string,
  actorId: string,
  digest: string,
) {
  const rows = await tx.$queryRaw<SaleVehicleEventSnapshot[]>`
    SELECT event.* FROM "SaleVehicleEvent" event
    JOIN "SaleVehicle" association ON association.id=event."saleVehicleId"
    WHERE event."operationKey"=${operationKey}
  `;
  const existing = rows[0];
  if (!existing) return null;
  const parents = await tx.$queryRaw<{ saleId: string }[]>`
    SELECT "saleId" FROM "SaleVehicle" WHERE id=${existing.saleVehicleId}
  `;
  if (parents[0]?.saleId !== saleId || existing.actorId !== actorId || existing.operationDigest !== digest) {
    throw new Error("This operation key was already used with different sale vehicle details.");
  }
  return eventResult(existing, true);
}

async function loadSale(tx: Prisma.TransactionClient, saleId: string, forUpdate: boolean) {
  const rows = forUpdate
    ? await tx.$queryRaw<SaleRow[]>`SELECT id, "salesEmployeeId", "saleDate", status FROM "Sale" WHERE id=${saleId} FOR UPDATE`
    : await tx.$queryRaw<SaleRow[]>`SELECT id, "salesEmployeeId", "saleDate", status FROM "Sale" WHERE id=${saleId}`;
  if (!rows[0]) throw new Error("Sale not found.");
  return rows[0];
}

async function loadAggregate(tx: Prisma.TransactionClient, saleId: string, forUpdate: boolean) {
  const rows = forUpdate
    ? await tx.$queryRaw<SaleVehicleAggregateSnapshot[]>`
      SELECT id, "saleId", "vehicleId", active, "createdById", "updatedById", version
      FROM "SaleVehicle" WHERE "saleId"=${saleId} FOR UPDATE
    `
    : await tx.$queryRaw<SaleVehicleAggregateSnapshot[]>`
      SELECT id, "saleId", "vehicleId", active, "createdById", "updatedById", version
      FROM "SaleVehicle" WHERE "saleId"=${saleId}
    `;
  return rows[0] ?? null;
}

async function loadEvents(tx: Prisma.TransactionClient, aggregateId: string) {
  return tx.$queryRaw<SaleVehicleEventSnapshot[]>`
    SELECT id, "saleVehicleId", sequence, "eventType"::text AS "eventType",
      "previousVehicleId", "newVehicleId", "previousVehicleLabel", "newVehicleLabel", "previousActive", "newActive", "saleDateAtEvent",
      "previousDriverLinkageState"::text AS "previousDriverLinkageState",
      "newDriverLinkageState"::text AS "newDriverLinkageState", "driverLinkageOriginEventId",
      "currentDriverSourceEventId", "previousDriverSourceEventId", "deactivatedDriverSourceEventId",
      "vehicleDriverDayId", "vehicleDriverDayCreated", "driverSourceType", "driverSourceId",
      "actorId", reason, "operationKey", "operationDigest", "cancellationId", "saleCorrectionId", "createdAt"
    FROM "SaleVehicleEvent" WHERE "saleVehicleId"=${aggregateId} ORDER BY sequence ASC
  `;
}

async function loadVehicleForAssociation(tx: Prisma.TransactionClient, vehicleId: string, day: Date) {
  const rows = await tx.$queryRaw<VehicleRow[]>`
    SELECT id, name, "registrationNumber", "isActive", "deactivatedAt"
    FROM "Vehicle" WHERE id=${vehicleId}
      AND ("isActive" OR ("deactivatedAt" IS NOT NULL AND ${day}::date <= "deactivatedAt"))
    FOR SHARE
  `;
  if (!rows[0]) throw new Error("Select an active vehicle for this date.");
  if (!isVehicleEligibleForDate(rows[0], day)) throw new Error("Select an active vehicle for this date.");
  return rows[0];
}

async function loadSourceContext(tx: Prisma.TransactionClient, aggregateId: string, event: SaleVehicleEventSnapshot) {
  if (event.driverSourceType !== "SALES" || event.driverSourceId !== saleVehicleSourceId(event.id) || !event.vehicleDriverDayId) {
    throw new Error("Sale vehicle driver-source provenance is missing or inconsistent.");
  }
  const rows = await tx.$queryRaw<{
    sourceRowId: string; sourceType: string; sourceId: string; vehicleDriverDayId: string;
    sourceActive: boolean; employeeId: string; vehicleId: string; day: Date;
  }[]>`
    SELECT source.id AS "sourceRowId", source."sourceType", source."sourceId", source."vehicleDayId" AS "vehicleDriverDayId",
      source."isActive" AS "sourceActive", day."employeeId", day."vehicleId", day.day
    FROM "VehicleDriverSource" source
    JOIN "VehicleDriverDay" day ON day.id=source."vehicleDayId"
    WHERE source."sourceType"=${event.driverSourceType} AND source."sourceId"=${event.driverSourceId}
      AND source."vehicleDayId"=${event.vehicleDriverDayId}
  `;
  const source = rows[0];
  if (!source) throw new Error("Sale vehicle driver source could not be resolved.");
  validateSaleVehicleSourceProvenance({
    aggregateId,
    sourceEvent: event,
    sourceType: event.driverSourceType,
    sourceId: source.sourceId,
    vehicleDriverDayId: source.vehicleDriverDayId,
    dayEmployeeId: source.employeeId,
    dayVehicleId: source.vehicleId,
    day: source.day,
  });
  return { event, ...source } satisfies SourceContext;
}

async function createEvent(tx: Prisma.TransactionClient, input: MutableEventInput) {
  const event = buildSaleVehicleEvent(input);
  await tx.$executeRaw`
    INSERT INTO "SaleVehicleEvent" (
      id, "saleVehicleId", sequence, "eventType", "previousVehicleId", "newVehicleId",
      "previousVehicleLabel", "newVehicleLabel", "previousActive", "newActive", "saleDateAtEvent",
      "previousDriverLinkageState", "newDriverLinkageState", "driverLinkageOriginEventId",
      "currentDriverSourceEventId", "previousDriverSourceEventId", "deactivatedDriverSourceEventId",
      "vehicleDriverDayId", "vehicleDriverDayCreated", "driverSourceType", "driverSourceId",
      "actorId", reason, "operationKey", "operationDigest", "cancellationId", "saleCorrectionId"
    ) VALUES (
      ${event.id}, ${event.saleVehicleId}, ${event.sequence}, ${event.eventType}::"SaleVehicleEventType",
      ${event.previousVehicleId}, ${event.newVehicleId}, ${event.previousVehicleLabel}, ${event.newVehicleLabel},
      ${event.previousActive}, ${event.newActive}, ${event.saleDateAtEvent}::date,
      ${event.previousDriverLinkageState}::"SaleVehicleDriverLinkageState",
      ${event.newDriverLinkageState}::"SaleVehicleDriverLinkageState", ${event.driverLinkageOriginEventId},
      ${event.currentDriverSourceEventId}, ${event.previousDriverSourceEventId}, ${event.deactivatedDriverSourceEventId},
      ${event.vehicleDriverDayId}, ${event.vehicleDriverDayCreated}, ${event.driverSourceType}, ${event.driverSourceId},
      ${event.actorId}, ${event.reason}, ${event.operationKey}, ${event.operationDigest},
      ${event.cancellationId}, ${event.saleCorrectionId}
    )
  `;
  return event;
}

async function assertDriverDayAssigned(tx: Prisma.TransactionClient, employeeId: string, day: Date) {
  const rows = await tx.$queryRaw<{ assigned: boolean }[]>`
    SELECT assigned FROM "EmployeeDriverDay" WHERE "employeeId"=${employeeId} AND day=${day}::date FOR UPDATE
  `;
  if (!rows[0]?.assigned) throw new Error("The historically linked employee must already have Driver duty on this date.");
}

async function deactivateExactSource(tx: Prisma.TransactionClient, source: SourceContext, actorId: string, reason: string) {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    UPDATE "VehicleDriverSource"
    SET "isActive"=FALSE, "removedAt"=now(), "removedById"=${actorId}, "removalReason"=${reason}
    WHERE id=${source.sourceRowId} AND "sourceType"='SALES' AND "sourceId"=${source.sourceId}
      AND "vehicleDayId"=${source.vehicleDriverDayId} AND "isActive"=TRUE
    RETURNING id
  `;
  return rows.length === 1;
}

async function maybeDeactivateOwnedParent(tx: Prisma.TransactionClient, source: SourceContext, actorId: string, reason: string) {
  const provenance = await tx.$queryRaw<{ created: boolean }[]>`
    SELECT EXISTS (
      SELECT 1 FROM "SaleVehicleEvent" event
      WHERE event."vehicleDriverDayId"=${source.vehicleDriverDayId}
        AND event."vehicleDriverDayCreated"=TRUE AND event."driverSourceType"='SALES'
        AND event."driverSourceId"='SALE_VEHICLE_EVENT:' || event.id
    ) AS created
  `;
  if (!provenance[0]?.created) return;
  const activeSources = await tx.$queryRaw<{ active: boolean }[]>`
    SELECT EXISTS (SELECT 1 FROM "VehicleDriverSource" WHERE "vehicleDayId"=${source.vehicleDriverDayId} AND "isActive") AS active
  `;
  if (activeSources[0]?.active) return;
  await tx.$executeRaw`
    UPDATE "VehicleDriverDay" SET "isActive"=FALSE, "removedAt"=now(), "removedById"=${actorId}, "removalReason"=${reason}
    WHERE id=${source.vehicleDriverDayId} AND "isActive"=TRUE
  `;
}

async function insertNewLinkedSource(tx: Prisma.TransactionClient, input: {
  eventId: string; actorId: string; employeeId: string; vehicleId: string; day: Date;
}) {
  const sourceId = saleVehicleSourceId(input.eventId);
  const collisions = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM "VehicleDriverSource" WHERE "sourceType"='SALES' AND "sourceId"=${sourceId}
  `;
  if (collisions.length) throw new Error("This sale vehicle source key is already in use.");
  const priorDays = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM "VehicleDriverDay"
    WHERE "employeeId"=${input.employeeId} AND "vehicleId"=${input.vehicleId} AND day=${input.day}::date
    FOR UPDATE
  `;
  const vehicleDriverDayCreated = priorDays.length === 0;
  const vehicleDriverDayId = await recordVehicleDriverDay(tx, {
    actorId: input.actorId,
    employeeId: input.employeeId,
    vehicleId: input.vehicleId,
    day: input.day,
    sourceType: "SALES",
    sourceId,
    sourceMustBeNew: true,
  });
  const source = await tx.$queryRaw<{
    sourceId: string; vehicleDriverDayId: string; sourceActive: boolean; employeeId: string; vehicleId: string; day: Date;
  }[]>`
    SELECT source."sourceId", source."vehicleDayId" AS "vehicleDriverDayId", source."isActive" AS "sourceActive",
      day."employeeId", day."vehicleId", day.day
    FROM "VehicleDriverSource" source JOIN "VehicleDriverDay" day ON day.id=source."vehicleDayId"
    WHERE source."sourceType"='SALES' AND source."sourceId"=${sourceId}
    FOR UPDATE OF source, day
  `;
  const row = source[0];
  if (!row || row.vehicleDriverDayId !== vehicleDriverDayId || !row.sourceActive ||
    row.employeeId !== input.employeeId || row.vehicleId !== input.vehicleId || dateText(row.day) !== dateText(input.day)) {
    throw new Error("Sale vehicle source creation did not match the requested employee, vehicle and date.");
  }
  return { vehicleDriverDayId, vehicleDriverDayCreated, sourceId };
}

export async function readSaleVehicleAssociation(tx: Prisma.TransactionClient, saleId: string) {
  if (!validId(saleId)) throw new Error("Invalid sale identity.");
  const aggregate = await loadAggregate(tx, saleId, false);
  if (!aggregate) return null;
  const events = await loadEvents(tx, aggregate.id);
  return { aggregate, latestEvent: validateSaleVehicleHistory(aggregate, events), events };
}

export function prepareInitialSaleVehicleAssociation(input: {
  sale: SaleRow;
  vehicle: VehicleRow;
  actorId: string;
  driverDuty: SaleVehicleRegistrationDuty;
  associationId: string;
  eventId: string;
  linkedSource?: { vehicleDriverDayId: string; vehicleDriverDayCreated: boolean; sourceId: string; employeeId: string; vehicleId: string; day: Date };
}) {
  const { sale, vehicle } = input;
  if (!validId(sale.id) || !validId(vehicle.id) || !validId(input.actorId) || sale.status === "CANCELLED") {
    throw new Error("Invalid initial sale vehicle context.");
  }
  const linkedDuty = input.driverDuty.intent === "AFFIRMATIVE" ? input.driverDuty : null;
  const linked = linkedDuty !== null;
  if (linkedDuty && (linkedDuty.decisionApplied !== true || !sale.salesEmployeeId ||
    linkedDuty.employeeId !== sale.salesEmployeeId || dateText(linkedDuty.day) !== dateText(sale.saleDate))) {
    throw new Error("Linked sale vehicle context does not match the completed affirmative sale decision.");
  }
  const associationId = input.associationId;
  const eventId = input.eventId;
  if (!validId(associationId) || !validId(eventId) || !vehicle.name || !vehicle.registrationNumber) {
    throw new Error("Invalid initial sale vehicle identity or label.");
  }
  const linkedSource = input.linkedSource;
  if (linked && (!linkedSource || !validId(linkedSource.vehicleDriverDayId) ||
    linkedSource.sourceId !== saleVehicleSourceId(eventId) || linkedSource.employeeId !== sale.salesEmployeeId ||
    linkedSource.vehicleId !== vehicle.id || dateText(linkedSource.day) !== dateText(sale.saleDate))) {
    throw new Error("Initial sale vehicle source does not match the accepted driver-duty context.");
  }
  if (!linked && linkedSource) throw new Error("A descriptive sale vehicle cannot contain driver-source data.");
  const operationKey = initialSaleVehicleOperationKey(sale.id);
  const operationDigest = saleVehicleOperationDigest({
    operationKey, eventType: "ASSOCIATED", saleId: sale.id, requestedVehicleId: vehicle.id,
    expectedVersion: null, reason: null, authenticatedActorId: input.actorId,
  });
  const event = buildSaleVehicleEvent({
    id: eventId, saleVehicleId: associationId, sequence: 1, eventType: "ASSOCIATED",
    previousVehicleId: null, newVehicleId: vehicle.id, previousVehicleLabel: null,
    newVehicleLabel: `${vehicle.name} · ${vehicle.registrationNumber}`.slice(0, 300),
    previousActive: null, newActive: true, saleDateAtEvent: sale.saleDate,
    previousDriverLinkageState: null, newDriverLinkageState: linked ? "LINKED" : "NONE",
    driverLinkageOriginEventId: linked ? eventId : null, currentDriverSourceEventId: linked ? eventId : null,
    previousDriverSourceEventId: null, deactivatedDriverSourceEventId: null,
    vehicleDriverDayId: linkedSource?.vehicleDriverDayId ?? null,
    vehicleDriverDayCreated: linkedSource?.vehicleDriverDayCreated ?? false,
    driverSourceType: linked ? "SALES" : null, driverSourceId: linkedSource?.sourceId ?? null,
    actorId: input.actorId, reason: null, operationKey, operationDigest,
    cancellationId: null, saleCorrectionId: null,
  });
  return {
    aggregate: {
      id: associationId, saleId: sale.id, vehicleId: vehicle.id, active: true,
      createdById: input.actorId, updatedById: input.actorId, version: 1,
    } satisfies SaleVehicleAggregateSnapshot,
    event,
  };
}
export async function mutateSaleVehicleAssociation(
  tx: Prisma.TransactionClient,
  input: {
    saleId: string;
    actor: SaleVehicleActor;
    operation: "CHANGE" | "REMOVE" | "REACTIVATE";
    requestedVehicleId?: string | null;
    expectedVersion: number;
    operationKey: string;
    reason: string;
    writesEnabled: boolean;
  },
) {
  // This function participates in the caller's transaction. Let every failure escape
  // its transaction callback; catching and committing would violate atomicity.
  if (!input || typeof input !== "object") throw new Error("Invalid sale vehicle operation.");
  await authorizeActor(tx, input.actor);
  if (!input || !["CHANGE", "REMOVE", "REACTIVATE"].includes(input.operation)) {
    throw new Error("Unsupported sale vehicle operation.");
  }
  const reason = normalizeSaleVehicleReason(input.reason);
  if (!reason || reason.length > 500) throw new Error("Enter a reason of 1 to 500 characters.");
  const operationKey = validateSaleVehicleOperationKey(input.operationKey);
  if (!validId(input.saleId) || !Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 1) {
    throw new Error("Invalid sale vehicle operation.");
  }
  const eventType: SaleVehicleEventType = input.operation === "CHANGE" ? "CHANGED" :
    input.operation === "REMOVE" ? "REMOVED" : "REACTIVATED";
  if (input.operation === "REMOVE" ? input.requestedVehicleId != null : !input.requestedVehicleId || !validId(input.requestedVehicleId)) {
    throw new Error("Select a valid vehicle for this association operation.");
  }
  const requestedVehicleId = input.requestedVehicleId ?? null;
  const digest = saleVehicleOperationDigest({
    operationKey, eventType, saleId: input.saleId, requestedVehicleId,
    expectedVersion: input.expectedVersion, reason, authenticatedActorId: input.actor.userId,
    correctionId: null, cancellationId: null,
  });
  await lockSaleVehicleOperation(tx, operationKey);
  const existingReplay = await getOperationReplay(tx, operationKey, input.saleId, input.actor.userId, digest);
  if (existingReplay) return existingReplay;
  if (!input.writesEnabled) throw new Error("Sale vehicle lifecycle writes are disabled.");
  await acquireSaleLifecycleLock(tx, input.saleId);
  const sale = await loadSale(tx, input.saleId, true);
  if (sale.status === "CANCELLED") throw new Error("A cancelled sale vehicle association is terminal.");
  const aggregate = await loadAggregate(tx, sale.id, true);
  if (!aggregate) throw new Error("A sale without a vehicle association cannot be associated after registration.");
  const events = await loadEvents(tx, aggregate.id);
  const latest = validateSaleVehicleHistory(aggregate, events);
  if (aggregate.version !== input.expectedVersion) throw new Error("Sale vehicle association changed. Refresh and try again.");
  if (latest.newDriverLinkageState === "CANCELLED") throw new Error("A cancelled sale vehicle association is terminal.");

  const previousVehicleId = aggregate.vehicleId;
  if (input.operation === "CHANGE" && aggregate.active && requestedVehicleId === previousVehicleId) {
    throw new Error("Choose a different vehicle to change this association.");
  }
  if (input.operation === "REMOVE" && !aggregate.active) throw new Error("This sale vehicle association is already inactive.");
  if (input.operation === "CHANGE" && !aggregate.active) throw new Error("Reactivate the inactive association before changing its vehicle.");
  if (input.operation === "REACTIVATE" && aggregate.active) throw new Error("This sale vehicle association is already active.");

  const state = latest.newDriverLinkageState;
  const linked = state === "LINKED" || state === "REMOVED";
  const priorSourceEventId = state === "LINKED" ? latest.currentDriverSourceEventId :
    state === "REMOVED" ? latest.previousDriverSourceEventId : null;
  const originEvent = latest.driverLinkageOriginEventId
    ? events.find(event => event.id === latest.driverLinkageOriginEventId) ?? null : null;
  if (linked && (!originEvent || !originEvent.driverSourceType || originEvent.driverSourceId !== saleVehicleSourceId(originEvent.id))) {
    throw new Error("Sale vehicle linkage origin is missing or inconsistent.");
  }
  let priorSource: SourceContext | null = null;
  if (linked) {
    if (!priorSourceEventId) throw new Error("Sale vehicle source lineage is missing.");
    const sourceEvent = events.find(event => event.id === priorSourceEventId);
    if (!sourceEvent) throw new Error("Sale vehicle source lineage is missing.");
    priorSource = await loadSourceContext(tx, aggregate.id, sourceEvent);
    const originSource = await loadSourceContext(tx, aggregate.id, originEvent!);
    if (originSource.employeeId !== priorSource.employeeId || dateText(originSource.day) !== dateText(priorSource.day)) {
      throw new Error("Sale vehicle linkage origin does not match its current driver source.");
    }
    if (dateText(priorSource.day) !== dateText(sale.saleDate)) {
      throw new Error("Sale date and linked driver-source date differ; resolve the sale date through its correction workflow.");
    }
    await lockEmployeeCommission(tx, priorSource.employeeId);
    await lockEmployeeDriverDays(tx, [{ employeeId: priorSource.employeeId, day: priorSource.day }]);
    if (input.operation !== "REMOVE") await assertDriverDayAssigned(tx, priorSource.employeeId, priorSource.day);
  }

  const targetDay = sale.saleDate;
  const targetVehicleId = requestedVehicleId;
  const dayLocks = [
    ...(priorSource ? [{ employeeId: priorSource.employeeId, vehicleId: priorSource.vehicleId, day: priorSource.day }] : []),
    ...(linked && targetVehicleId ? [{ employeeId: priorSource!.employeeId, vehicleId: targetVehicleId, day: targetDay }] : []),
  ];
  await lockVehicleDriverDays(tx, dayLocks);
  await lockVehiclesForShare(tx, targetVehicleId ? [targetVehicleId] : []);
  const targetVehicle = targetVehicleId ? await loadVehicleForAssociation(tx, targetVehicleId, targetDay) : null;

  if (priorSource) {
    const parentRows = await tx.$queryRaw<{ id: string; isActive: boolean }[]>`
      SELECT id, "isActive" FROM "VehicleDriverDay"
      WHERE id=${priorSource.vehicleDriverDayId} AND "employeeId"=${priorSource.employeeId}
        AND "vehicleId"=${priorSource.vehicleId} AND day=${priorSource.day}::date
      FOR UPDATE
    `;
    if (!parentRows[0]) throw new Error("Sale vehicle source parent is missing.");
    const sourceRows = await tx.$queryRaw<{ id: string; isActive: boolean }[]>`
      SELECT id, "isActive" FROM "VehicleDriverSource"
      WHERE id=${priorSource.sourceRowId} AND "sourceType"='SALES' AND "sourceId"=${priorSource.sourceId}
        AND "vehicleDayId"=${priorSource.vehicleDriverDayId}
      FOR UPDATE
    `;
    if (!sourceRows[0]) throw new Error("Sale vehicle source is missing.");
    priorSource.sourceActive = sourceRows[0].isActive;
    if (priorSource.sourceActive && !parentRows[0].isActive) throw new Error("The active sale vehicle source has an inactive parent day.");
    if (state === "REMOVED" && priorSource.sourceActive) {
      throw new Error("The removed sale vehicle still has an active driver source.");
    }
  }

  const eventId = randomUUID();
  let newSource: Awaited<ReturnType<typeof insertNewLinkedSource>> | null = null;
  const nextLinkage: SaleVehicleLinkageState = state === "LINKED" ? (input.operation === "REMOVE" ? "REMOVED" : "LINKED") :
    state === "REMOVED" ? (input.operation === "REACTIVATE" ? "LINKED" : "REMOVED") : "NONE";
  let targetParent: { id: string }[] = [];
  if (linked && input.operation !== "REMOVE") {
    if (!priorSource || !targetVehicle) throw new Error("Linked sale vehicle provenance is incomplete.");
    targetParent = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM "VehicleDriverDay"
      WHERE "employeeId"=${priorSource.employeeId} AND "vehicleId"=${targetVehicle.id} AND day=${targetDay}::date
      FOR UPDATE
    `;
  }

  const active = input.operation !== "REMOVE";
  const resultingVehicleId = targetVehicle?.id ?? previousVehicleId;
  const previousVehicleLabelEvent = [...events].reverse().find(event => event.newVehicleId !== null);
  const deactivatedSourceEventId = priorSource && input.operation !== "REACTIVATE" && priorSource.sourceActive
    ? priorSource.event.id : null;
  const pendingSource = linked && input.operation !== "REMOVE";
  const plannedEvent = buildSaleVehicleEvent({
    id: eventId,
    saleVehicleId: aggregate.id,
    sequence: aggregate.version + 1,
    eventType,
    previousVehicleId,
    newVehicleId: input.operation === "REMOVE" ? null : resultingVehicleId,
    previousVehicleLabel: previousVehicleLabelEvent?.newVehicleLabel ?? null,
    newVehicleLabel: targetVehicle ? `${targetVehicle.name} · ${targetVehicle.registrationNumber}`.slice(0, 300) : null,
    previousActive: aggregate.active,
    newActive: active,
    saleDateAtEvent: sale.saleDate,
    previousDriverLinkageState: state,
    newDriverLinkageState: nextLinkage,
    driverLinkageOriginEventId: latest.driverLinkageOriginEventId,
    currentDriverSourceEventId: pendingSource ? eventId : (active && state === "LINKED" ? latest.currentDriverSourceEventId : null),
    previousDriverSourceEventId: priorSourceEventId,
    deactivatedDriverSourceEventId: deactivatedSourceEventId,
    vehicleDriverDayId: pendingSource ? "pending-driver-day" : null,
    vehicleDriverDayCreated: false,
    driverSourceType: pendingSource ? "SALES" : null,
    driverSourceId: pendingSource ? saleVehicleSourceId(eventId) : null,
    actorId: input.actor.userId,
    reason,
    operationKey,
    operationDigest: digest,
    cancellationId: null,
    saleCorrectionId: null,
  });

  // Validate the complete deterministic transition before mutating a source/day.
  if (pendingSource) {
    const source = await insertNewLinkedSource(tx, {
      eventId, actorId: input.actor.userId, employeeId: priorSource!.employeeId,
      vehicleId: targetVehicle!.id, day: targetDay,
    });
    if (targetParent.length > 0 && source.vehicleDriverDayCreated) throw new Error("Vehicle driver-day creation provenance changed during association.");
    if (targetParent.length === 0 && !source.vehicleDriverDayCreated) throw new Error("Vehicle driver-day creation provenance changed during association.");
    newSource = source;
  }

  if (priorSource && input.operation !== "REACTIVATE" && priorSource.sourceActive) {
    const changed = await deactivateExactSource(tx, priorSource, input.actor.userId, reason);
    if (!changed) throw new Error("Sale vehicle source changed while its lifecycle operation was in progress.");
    await maybeDeactivateOwnedParent(tx, priorSource, input.actor.userId, reason);
  }

  const operationEvent: MutableEventInput = {
    ...plannedEvent,
    vehicleDriverDayId: newSource?.vehicleDriverDayId ?? null,
    vehicleDriverDayCreated: newSource?.vehicleDriverDayCreated ?? false,
  };
  buildSaleVehicleEvent(operationEvent);
  const updated = await tx.$executeRaw`
    UPDATE "SaleVehicle" SET "vehicleId"=${resultingVehicleId}, active=${active},
      "updatedById"=${input.actor.userId}, "updatedAt"=now(), version=${aggregate.version + 1}
    WHERE id=${aggregate.id} AND version=${aggregate.version}
  `;
  if (updated !== 1) throw new Error("Sale vehicle association changed while its lifecycle operation was in progress.");
  await createEvent(tx, operationEvent);
  await createAssociationAuditReference(tx, {
    actorId: input.actor.userId,
    saleId: sale.id,
    associationId: aggregate.id,
    eventId,
    eventType,
    reason,
  });
  return eventResult(operationEvent, false);
}

export async function appendSaleVehicleCorrectionEvent(tx: Prisma.TransactionClient, input: {
  saleId: string;
  correctionId: string;
  actorId: string;
  reason: string;
  originalSaleDate?: Date;
  correctedSaleDate?: Date;
  operationKey?: string;
}) {
  if (!validId(input.saleId) || !validId(input.correctionId) || !validId(input.actorId)) {
    throw new Error("Invalid sale vehicle correction identity.");
  }
  const reason = normalizeSaleVehicleReason(input.reason);
  if (!reason || reason.length > 2000) throw new Error("Enter a correction reason.");
  const sale = await loadSale(tx, input.saleId, false);
  const originalSaleDate = input.originalSaleDate ?? sale.saleDate;
  const correctedSaleDate = input.correctedSaleDate ?? sale.saleDate;
  if (Number.isNaN(originalSaleDate.getTime()) || Number.isNaN(correctedSaleDate.getTime())) {
    throw new Error("Sale date correction identity is invalid.");
  }
  const aggregate = await loadAggregate(tx, sale.id, true);
  if (!aggregate) return null;
  const events = await loadEvents(tx, aggregate.id);
  const latest = validateSaleVehicleHistory(aggregate, events);
  if (latest.newDriverLinkageState === "CANCELLED") throw new Error("A cancelled sale vehicle association is terminal.");

  const state = latest.newDriverLinkageState;
  const previousDriverSourceEventId = latest.currentDriverSourceEventId ?? latest.previousDriverSourceEventId;
  const linked = state === "LINKED" || state === "REMOVED";
  let priorSource: SourceContext | null = null;
  if (linked) {
    if (!previousDriverSourceEventId) throw new Error("Sale vehicle source lineage is missing.");
    const sourceEvent = events.find(event => event.id === previousDriverSourceEventId);
    const originEvent = latest.driverLinkageOriginEventId
      ? events.find(event => event.id === latest.driverLinkageOriginEventId) : null;
    if (!sourceEvent || !originEvent || originEvent.driverSourceId !== saleVehicleSourceId(originEvent.id)) {
      throw new Error("Sale vehicle linkage history is incomplete.");
    }
    priorSource = await loadSourceContext(tx, aggregate.id, sourceEvent);
    if (dateText(priorSource.day) !== dateText(originalSaleDate)) {
      throw new Error("Current driver-source day does not match the sale date being corrected.");
    }
  }

  const movingActiveLinkedSource = state === "LINKED" && dateText(originalSaleDate) !== dateText(correctedSaleDate);
  if (movingActiveLinkedSource && priorSource) {
    await lockEmployeeCommission(tx, priorSource.employeeId);
    await lockEmployeeDriverDays(tx, [
      { employeeId: priorSource.employeeId, day: priorSource.day },
      { employeeId: priorSource.employeeId, day: correctedSaleDate },
    ]);
    await assertDriverDayAssigned(tx, priorSource.employeeId, correctedSaleDate);
    await lockVehicleDriverDays(tx, [
      { employeeId: priorSource.employeeId, vehicleId: priorSource.vehicleId, day: priorSource.day },
      { employeeId: priorSource.employeeId, vehicleId: priorSource.vehicleId, day: correctedSaleDate },
    ]);
    await lockVehiclesForShare(tx, [priorSource.vehicleId]);
    await loadVehicleForAssociation(tx, priorSource.vehicleId, correctedSaleDate);
  }

  const eventId = randomUUID();
  const operationKey = validateSaleVehicleOperationKey(input.operationKey ?? `sale-vehicle-correction:${input.correctionId}`);
  const operationDigest = saleVehicleOperationDigest({
    operationKey,
    eventType: "CORRECTED",
    saleId: sale.id,
    requestedVehicleId: aggregate.vehicleId,
    expectedVersion: aggregate.version,
    reason,
    authenticatedActorId: input.actorId,
    correctionId: input.correctionId,
  });
  let newSource: Awaited<ReturnType<typeof insertNewLinkedSource>> | null = null;
  if (movingActiveLinkedSource && priorSource) {
    newSource = await insertNewLinkedSource(tx, {
      eventId,
      actorId: input.actorId,
      employeeId: priorSource.employeeId,
      vehicleId: priorSource.vehicleId,
      day: correctedSaleDate,
    });
    if (priorSource.sourceActive) {
      if (!await deactivateExactSource(tx, priorSource, input.actorId, reason)) {
        throw new Error("The prior sale vehicle source changed while its sale date was being corrected.");
      }
      await maybeDeactivateOwnedParent(tx, priorSource, input.actorId, reason);
    }
  }
  const event = buildSaleVehicleEvent({
    id: eventId,
    saleVehicleId: aggregate.id,
    sequence: aggregate.version + 1,
    eventType: "CORRECTED",
    previousVehicleId: aggregate.vehicleId,
    newVehicleId: aggregate.vehicleId,
    previousVehicleLabel: [...events].reverse().find(row => row.newVehicleId !== null)?.newVehicleLabel ?? null,
    newVehicleLabel: [...events].reverse().find(row => row.newVehicleId !== null)?.newVehicleLabel ?? null,
    previousActive: aggregate.active,
    newActive: aggregate.active,
    saleDateAtEvent: correctedSaleDate,
    previousDriverLinkageState: latest.newDriverLinkageState,
    newDriverLinkageState: latest.newDriverLinkageState,
    driverLinkageOriginEventId: latest.driverLinkageOriginEventId,
    currentDriverSourceEventId: movingActiveLinkedSource ? eventId :
      (latest.newDriverLinkageState === "LINKED" ? latest.currentDriverSourceEventId : null),
    previousDriverSourceEventId,
    deactivatedDriverSourceEventId: movingActiveLinkedSource && priorSource?.sourceActive ? priorSource.event.id : null,
    vehicleDriverDayId: newSource?.vehicleDriverDayId ?? null,
    vehicleDriverDayCreated: newSource?.vehicleDriverDayCreated ?? false,
    driverSourceType: newSource ? "SALES" : null,
    driverSourceId: newSource ? saleVehicleSourceId(eventId) : null,
    actorId: input.actorId,
    reason,
    operationKey,
    operationDigest,
    cancellationId: null,
    saleCorrectionId: input.correctionId,
  });
  validateSaleVehicleHistory({ ...aggregate, updatedById: input.actorId, version: aggregate.version + 1 }, [...events, event]);
  const updated = await tx.$executeRaw`
    UPDATE "SaleVehicle" SET "updatedById"=${input.actorId}, "updatedAt"=now(), version=${aggregate.version + 1}
    WHERE id=${aggregate.id} AND version=${aggregate.version}
  `;
  if (updated !== 1) throw new Error("Sale vehicle association changed during sale correction.");
  await createEvent(tx, event);
  await createAssociationAuditReference(tx, {
    actorId: input.actorId,
    saleId: sale.id,
    associationId: aggregate.id,
    eventId,
    eventType: "CORRECTED",
    reason,
  });
  return event;
}
