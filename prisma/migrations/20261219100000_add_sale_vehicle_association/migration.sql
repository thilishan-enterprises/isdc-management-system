BEGIN;

-- Additive SaleVehicle history foundation. This migration intentionally does
-- not backfill historical sales or change the cancellation completion function.

CREATE TYPE "SaleVehicleEventType" AS ENUM (
  'ASSOCIATED', 'CHANGED', 'REMOVED', 'REACTIVATED', 'CORRECTED', 'SALE_CANCELLED'
);

CREATE TYPE "SaleVehicleDriverLinkageState" AS ENUM (
  'NONE', 'LINKED', 'REMOVED', 'CANCELLED'
);

CREATE TABLE "SaleVehicle" (
  "id" TEXT NOT NULL,
  "saleId" TEXT NOT NULL,
  "vehicleId" TEXT NOT NULL,
  "active" BOOLEAN NOT NULL DEFAULT TRUE,
  "createdById" TEXT NOT NULL,
  "updatedById" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "version" INTEGER NOT NULL DEFAULT 1,
  CONSTRAINT "SaleVehicle_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SaleVehicle_version_positive" CHECK ("version" > 0),
  CONSTRAINT "SaleVehicle_saleId_key" UNIQUE ("saleId"),
  CONSTRAINT "SaleVehicle_saleId_fkey" FOREIGN KEY ("saleId") REFERENCES "Sale"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "SaleVehicle_vehicleId_fkey" FOREIGN KEY ("vehicleId") REFERENCES "Vehicle"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "SaleVehicle_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "SaleVehicle_updatedById_fkey" FOREIGN KEY ("updatedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT
);

CREATE INDEX "SaleVehicle_vehicleId_updatedAt_idx" ON "SaleVehicle"("vehicleId", "updatedAt");
CREATE INDEX "SaleVehicle_active_updatedAt_idx" ON "SaleVehicle"("active", "updatedAt");

-- The triple key preserves VehicleDriverSource's existing (sourceType,sourceId)
-- uniqueness while allowing an event FK to prove the exact parent day.
CREATE UNIQUE INDEX "VehicleDriverSource_exact_source_day_key"
  ON "VehicleDriverSource"("sourceType", "sourceId", "vehicleDayId");

CREATE TABLE "SaleVehicleEvent" (
  "id" TEXT NOT NULL,
  "saleVehicleId" TEXT NOT NULL,
  "sequence" INTEGER NOT NULL,
  "eventType" "SaleVehicleEventType" NOT NULL,
  "previousVehicleId" TEXT,
  "newVehicleId" TEXT,
  "previousVehicleLabel" VARCHAR(300),
  "newVehicleLabel" VARCHAR(300),
  "previousActive" BOOLEAN,
  "newActive" BOOLEAN NOT NULL,
  "saleDateAtEvent" DATE NOT NULL,
  "previousDriverLinkageState" "SaleVehicleDriverLinkageState",
  "newDriverLinkageState" "SaleVehicleDriverLinkageState" NOT NULL,
  "driverLinkageOriginEventId" TEXT,
  "currentDriverSourceEventId" TEXT,
  "previousDriverSourceEventId" TEXT,
  "deactivatedDriverSourceEventId" TEXT,
  "vehicleDriverDayId" TEXT,
  "vehicleDriverDayCreated" BOOLEAN NOT NULL DEFAULT FALSE,
  "driverSourceType" VARCHAR(24),
  "driverSourceId" VARCHAR(100),
  "actorId" TEXT NOT NULL,
  "reason" TEXT,
  "operationKey" VARCHAR(100) NOT NULL,
  "operationDigest" VARCHAR(64) NOT NULL,
  "cancellationId" TEXT,
  "saleCorrectionId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SaleVehicleEvent_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SaleVehicleEvent_parent_sequence_key" UNIQUE ("saleVehicleId", "sequence"),
  CONSTRAINT "SaleVehicleEvent_parent_id_key" UNIQUE ("saleVehicleId", "id"),
  CONSTRAINT "SaleVehicleEvent_operationKey_key" UNIQUE ("operationKey"),
  CONSTRAINT "SaleVehicleEvent_deactivatedSource_key" UNIQUE ("deactivatedDriverSourceEventId"),
  CONSTRAINT "SaleVehicleEvent_cancellationId_key" UNIQUE ("cancellationId"),
  CONSTRAINT "SaleVehicleEvent_saleCorrectionId_key" UNIQUE ("saleCorrectionId"),
  CONSTRAINT "SaleVehicleEvent_source_key" UNIQUE ("driverSourceType", "driverSourceId"),
  CONSTRAINT "SaleVehicleEvent_sequence_positive" CHECK ("sequence" > 0),
  CONSTRAINT "SaleVehicleEvent_operationKey_nonempty" CHECK (length(btrim("operationKey")) > 0),
  CONSTRAINT "SaleVehicleEvent_operationDigest_sha256" CHECK ("operationDigest" ~ '^[0-9a-f]{64}$'),
  CONSTRAINT "SaleVehicleEvent_source_shape" CHECK (
    ("driverSourceType" IS NULL AND "driverSourceId" IS NULL AND "vehicleDriverDayId" IS NULL)
    OR (
      "driverSourceType" IS NOT NULL
      AND "driverSourceId" IS NOT NULL
      AND "vehicleDriverDayId" IS NOT NULL
      AND "driverSourceType" = 'SALES'
      AND "driverSourceId" = 'SALE_VEHICLE_EVENT:' || "id"
      AND "newDriverLinkageState" = 'LINKED'
      AND "currentDriverSourceEventId" = "id"
    )
  ),
  CONSTRAINT "SaleVehicleEvent_parentCreated_requiresSource" CHECK (
    NOT "vehicleDriverDayCreated" OR "driverSourceType" IS NOT NULL
  ),
  CONSTRAINT "SaleVehicleEvent_linkage_shape" CHECK (
    ("newDriverLinkageState" = 'NONE' AND "driverLinkageOriginEventId" IS NULL AND "currentDriverSourceEventId" IS NULL)
    OR ("newDriverLinkageState" = 'LINKED' AND "newActive" AND "driverLinkageOriginEventId" IS NOT NULL AND "currentDriverSourceEventId" IS NOT NULL)
    OR ("newDriverLinkageState" = 'REMOVED' AND NOT "newActive" AND "driverLinkageOriginEventId" IS NOT NULL AND "currentDriverSourceEventId" IS NULL)
    OR ("newDriverLinkageState" = 'CANCELLED' AND NOT "newActive" AND "currentDriverSourceEventId" IS NULL)
  ),
  CONSTRAINT "SaleVehicleEvent_sourceDeactivation_pair" CHECK (
    "deactivatedDriverSourceEventId" IS NULL OR (
      "previousDriverSourceEventId" IS NOT NULL
      AND "deactivatedDriverSourceEventId" = "previousDriverSourceEventId"
    )
  ),
  CONSTRAINT "SaleVehicleEvent_cancel_shape" CHECK (
    ("eventType" = 'SALE_CANCELLED' AND "newDriverLinkageState" = 'CANCELLED' AND NOT "newActive" AND "cancellationId" IS NOT NULL)
    OR ("eventType" <> 'SALE_CANCELLED' AND "newDriverLinkageState" <> 'CANCELLED' AND "cancellationId" IS NULL)
  ),
  CONSTRAINT "SaleVehicleEvent_correction_shape" CHECK (
    ("eventType" = 'CORRECTED' AND "saleCorrectionId" IS NOT NULL)
    OR ("eventType" <> 'CORRECTED' AND "saleCorrectionId" IS NULL)
  ),
  CONSTRAINT "SaleVehicleEvent_associated_shape" CHECK (
    "eventType" <> 'ASSOCIATED' OR ("sequence" = 1 AND "previousActive" IS NULL AND "previousDriverLinkageState" IS NULL AND "newActive" AND "previousVehicleId" IS NULL AND "newVehicleId" IS NOT NULL)
  ),
  CONSTRAINT "SaleVehicleEvent_changed_shape" CHECK (
    "eventType" <> 'CHANGED' OR ("previousActive" IS TRUE AND "newActive" IS TRUE AND "previousVehicleId" IS NOT NULL AND "newVehicleId" IS NOT NULL AND "previousVehicleId" <> "newVehicleId")
  ),
  CONSTRAINT "SaleVehicleEvent_removed_shape" CHECK (
    "eventType" <> 'REMOVED' OR ("previousActive" IS TRUE AND "newActive" IS FALSE AND "previousVehicleId" IS NOT NULL AND "newVehicleId" IS NULL)
  ),
  CONSTRAINT "SaleVehicleEvent_reactivated_shape" CHECK (
    "eventType" <> 'REACTIVATED' OR ("previousActive" IS FALSE AND "newActive" IS TRUE AND "newVehicleId" IS NOT NULL)
  ),
  CONSTRAINT "SaleVehicleEvent_association_fkey" FOREIGN KEY ("saleVehicleId") REFERENCES "SaleVehicle"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "SaleVehicleEvent_previousVehicleId_fkey" FOREIGN KEY ("previousVehicleId") REFERENCES "Vehicle"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "SaleVehicleEvent_newVehicleId_fkey" FOREIGN KEY ("newVehicleId") REFERENCES "Vehicle"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "SaleVehicleEvent_driverSource_fkey" FOREIGN KEY ("driverSourceType", "driverSourceId", "vehicleDriverDayId") REFERENCES "VehicleDriverSource"("sourceType", "sourceId", "vehicleDayId") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "SaleVehicleEvent_origin_same_parent_fkey" FOREIGN KEY ("saleVehicleId", "driverLinkageOriginEventId") REFERENCES "SaleVehicleEvent"("saleVehicleId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "SaleVehicleEvent_currentSource_same_parent_fkey" FOREIGN KEY ("saleVehicleId", "currentDriverSourceEventId") REFERENCES "SaleVehicleEvent"("saleVehicleId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "SaleVehicleEvent_previousSource_same_parent_fkey" FOREIGN KEY ("saleVehicleId", "previousDriverSourceEventId") REFERENCES "SaleVehicleEvent"("saleVehicleId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "SaleVehicleEvent_deactivatedSource_same_parent_fkey" FOREIGN KEY ("saleVehicleId", "deactivatedDriverSourceEventId") REFERENCES "SaleVehicleEvent"("saleVehicleId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "SaleVehicleEvent_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "SaleVehicleEvent_cancellationId_fkey" FOREIGN KEY ("cancellationId") REFERENCES "SaleCancellation"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "SaleVehicleEvent_saleCorrectionId_fkey" FOREIGN KEY ("saleCorrectionId") REFERENCES "SaleCorrection"("id") ON DELETE RESTRICT ON UPDATE RESTRICT
);

CREATE INDEX "SaleVehicleEvent_parent_created_idx" ON "SaleVehicleEvent"("saleVehicleId", "createdAt", "id");
CREATE INDEX "SaleVehicleEvent_previousVehicle_created_idx" ON "SaleVehicleEvent"("previousVehicleId", "createdAt");
CREATE INDEX "SaleVehicleEvent_newVehicle_created_idx" ON "SaleVehicleEvent"("newVehicleId", "createdAt");
CREATE INDEX "SaleVehicleEvent_driverDay_created_idx" ON "SaleVehicleEvent"("vehicleDriverDayId", "createdAt");
CREATE INDEX "SaleVehicleEvent_origin_created_idx" ON "SaleVehicleEvent"("driverLinkageOriginEventId", "createdAt");
CREATE INDEX "SaleVehicleEvent_currentSource_idx" ON "SaleVehicleEvent"("currentDriverSourceEventId");
CREATE INDEX "SaleVehicleEvent_previousSource_idx" ON "SaleVehicleEvent"("previousDriverSourceEventId");

-- Correction/cancellation references are individually foreign-keyed above.
-- This trigger additionally proves they belong to this SaleVehicle's sale.
CREATE FUNCTION settlement_guard.validate_sale_vehicle_event_refs()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  aggregate_sale_id text;
  prior_linkage_state "SaleVehicleDriverLinkageState";
  prior_active boolean;
  prior_origin_event_id text;
  prior_current_source_event_id text;
  prior_previous_source_event_id text;
  expected_previous_source_event_id text;
  prior_vehicle_id text;
  source_vehicle_id text;
  source_day date;
BEGIN
  SELECT association."saleId" INTO aggregate_sale_id
  FROM public."SaleVehicle" association
  WHERE association.id = NEW."saleVehicleId";

  IF aggregate_sale_id IS NULL THEN
    RAISE EXCEPTION 'SaleVehicle event has no sale aggregate' USING ERRCODE = '23503';
  END IF;

  IF NEW."saleCorrectionId" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public."SaleCorrection" correction
    WHERE correction.id = NEW."saleCorrectionId" AND correction."saleId" = aggregate_sale_id
  ) THEN
    RAISE EXCEPTION 'SaleVehicle correction reference belongs to another sale' USING ERRCODE = '23503';
  END IF;

  IF NEW."cancellationId" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public."SaleCancellation" cancellation
    WHERE cancellation.id = NEW."cancellationId" AND cancellation."saleId" = aggregate_sale_id
  ) THEN
    RAISE EXCEPTION 'SaleVehicle cancellation reference belongs to another sale' USING ERRCODE = '23503';
  END IF;

  IF NEW."driverLinkageOriginEventId" = NEW.id THEN
    IF NEW."sequence" <> 1 OR NEW."eventType" <> 'ASSOCIATED'
      OR NEW."previousDriverLinkageState" IS NOT NULL
      OR NEW."newDriverLinkageState" <> 'LINKED'
      OR NEW."driverSourceType" IS NULL THEN
      RAISE EXCEPTION 'SaleVehicle linkage origin must create its source' USING ERRCODE = '23514';
    END IF;
  ELSIF NEW."driverLinkageOriginEventId" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public."SaleVehicleEvent" origin
    WHERE origin.id = NEW."driverLinkageOriginEventId"
      AND origin."saleVehicleId" = NEW."saleVehicleId"
      AND origin."driverSourceType" = 'SALES'
      AND origin."driverSourceId" = 'SALE_VEHICLE_EVENT:' || origin.id
  ) THEN
    RAISE EXCEPTION 'SaleVehicle linkage origin is not a source-creating event' USING ERRCODE = '23514';
  END IF;

  IF NEW."currentDriverSourceEventId" = NEW.id THEN
    IF NEW."driverSourceType" IS NULL THEN
      RAISE EXCEPTION 'Current SaleVehicle source must be created by this event or an earlier event' USING ERRCODE = '23514';
    END IF;
  ELSIF NEW."currentDriverSourceEventId" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public."SaleVehicleEvent" current_source
    WHERE current_source.id = NEW."currentDriverSourceEventId"
      AND current_source."saleVehicleId" = NEW."saleVehicleId"
      AND current_source."driverSourceType" = 'SALES'
      AND current_source."driverSourceId" = 'SALE_VEHICLE_EVENT:' || current_source.id
  ) THEN
    RAISE EXCEPTION 'Current SaleVehicle source pointer is not a source-creating event' USING ERRCODE = '23514';
  END IF;

  IF NEW."previousDriverSourceEventId" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public."SaleVehicleEvent" previous_source
    WHERE previous_source.id = NEW."previousDriverSourceEventId"
      AND previous_source."saleVehicleId" = NEW."saleVehicleId"
      AND previous_source."driverSourceType" = 'SALES'
      AND previous_source."driverSourceId" = 'SALE_VEHICLE_EVENT:' || previous_source.id
  ) THEN
    RAISE EXCEPTION 'Previous SaleVehicle source pointer is not a source-creating event' USING ERRCODE = '23514';
  END IF;

  IF NEW."sequence" > 1 THEN
    SELECT prior."newDriverLinkageState", prior."newActive",
           prior."driverLinkageOriginEventId", prior."currentDriverSourceEventId",
           prior."previousDriverSourceEventId"
    INTO prior_linkage_state, prior_active,
         prior_origin_event_id, prior_current_source_event_id,
         prior_previous_source_event_id
    FROM public."SaleVehicleEvent" prior
    WHERE prior."saleVehicleId" = NEW."saleVehicleId"
      AND prior."sequence" = NEW."sequence" - 1;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'SaleVehicle event is missing its predecessor' USING ERRCODE = '23514';
    END IF;
    IF NEW."previousDriverLinkageState" IS DISTINCT FROM prior_linkage_state
      OR NEW."previousActive" IS DISTINCT FROM prior_active THEN
      RAISE EXCEPTION 'SaleVehicle event snapshots do not match its predecessor' USING ERRCODE = '23514';
    END IF;

    IF prior_linkage_state = 'CANCELLED' THEN
      RAISE EXCEPTION 'SaleVehicle history cannot transition after cancellation' USING ERRCODE = '23514';
    END IF;

    SELECT prior_vehicle."newVehicleId" INTO prior_vehicle_id
    FROM public."SaleVehicleEvent" prior_vehicle
    WHERE prior_vehicle."saleVehicleId" = NEW."saleVehicleId"
      AND prior_vehicle."sequence" < NEW."sequence"
      AND prior_vehicle."newVehicleId" IS NOT NULL
    ORDER BY prior_vehicle."sequence" DESC LIMIT 1;
    IF NEW."previousVehicleId" IS DISTINCT FROM prior_vehicle_id THEN
      RAISE EXCEPTION 'SaleVehicle previous vehicle does not match retained association' USING ERRCODE = '23514';
    END IF;

    expected_previous_source_event_id := COALESCE(
      prior_current_source_event_id,
      prior_previous_source_event_id
    );
    IF NEW."previousDriverSourceEventId" IS DISTINCT FROM expected_previous_source_event_id THEN
      RAISE EXCEPTION 'SaleVehicle previous source pointer does not continue its predecessor' USING ERRCODE = '23514';
    END IF;

    IF prior_linkage_state = 'NONE' THEN
      IF (NEW."eventType" <> 'SALE_CANCELLED' AND NEW."newDriverLinkageState" <> 'NONE')
        OR NEW."driverLinkageOriginEventId" IS NOT NULL
        OR (NEW."eventType" <> 'SALE_CANCELLED' AND NEW."currentDriverSourceEventId" IS NOT NULL)
        OR NEW."driverSourceType" IS NOT NULL THEN
        RAISE EXCEPTION 'Descriptive-only SaleVehicle lineage cannot acquire driver linkage' USING ERRCODE = '23514';
      END IF;
    ELSIF NEW."driverLinkageOriginEventId" IS DISTINCT FROM prior_origin_event_id THEN
      RAISE EXCEPTION 'SaleVehicle linkage origin cannot be lost or replaced' USING ERRCODE = '23514';
    END IF;

    CASE NEW."eventType"
      WHEN 'CHANGED' THEN
        IF NOT prior_active OR NOT NEW."newActive"
          OR NEW."previousVehicleId" IS NULL OR NEW."newVehicleId" IS NULL
          OR NEW."previousVehicleId" = NEW."newVehicleId"
          OR prior_linkage_state NOT IN ('NONE', 'LINKED')
          OR (prior_linkage_state = 'LINKED' AND
            (NEW."newDriverLinkageState" <> 'LINKED'
             OR NEW."driverSourceType" IS NULL
             OR NEW."currentDriverSourceEventId" IS DISTINCT FROM NEW.id))
          OR (prior_linkage_state = 'NONE' AND NEW."newDriverLinkageState" <> 'NONE') THEN
          RAISE EXCEPTION 'Invalid SaleVehicle change transition' USING ERRCODE = '23514';
        END IF;
      WHEN 'REMOVED' THEN
        IF NOT prior_active OR NEW."newActive" OR NEW."newVehicleId" IS NOT NULL
          OR prior_linkage_state NOT IN ('NONE', 'LINKED')
          OR (prior_linkage_state = 'LINKED' AND NEW."newDriverLinkageState" <> 'REMOVED')
          OR (prior_linkage_state = 'NONE' AND NEW."newDriverLinkageState" <> 'NONE') THEN
          RAISE EXCEPTION 'Invalid SaleVehicle removal transition' USING ERRCODE = '23514';
        END IF;
      WHEN 'REACTIVATED' THEN
        IF prior_active OR NOT NEW."newActive" OR NEW."newVehicleId" IS NULL
          OR prior_linkage_state NOT IN ('NONE', 'REMOVED')
          OR (prior_linkage_state = 'REMOVED' AND
            (NEW."newDriverLinkageState" <> 'LINKED'
             OR NEW."driverSourceType" IS NULL
             OR NEW."currentDriverSourceEventId" IS DISTINCT FROM NEW.id))
          OR (prior_linkage_state = 'NONE' AND NEW."newDriverLinkageState" <> 'NONE') THEN
          RAISE EXCEPTION 'Invalid SaleVehicle reactivation transition' USING ERRCODE = '23514';
        END IF;
      WHEN 'CORRECTED' THEN
        IF NEW."previousVehicleId" IS DISTINCT FROM NEW."newVehicleId"
          OR NEW."newActive" IS DISTINCT FROM prior_active
          OR NEW."newDriverLinkageState" IS DISTINCT FROM prior_linkage_state
          OR NEW."driverLinkageOriginEventId" IS DISTINCT FROM prior_origin_event_id
          OR (prior_linkage_state <> 'LINKED' AND NEW."driverSourceType" IS NOT NULL)
          OR (prior_linkage_state = 'LINKED' AND NEW."driverSourceType" IS NOT NULL
            AND NEW."currentDriverSourceEventId" IS DISTINCT FROM NEW.id)
          OR (prior_linkage_state = 'LINKED' AND NEW."driverSourceType" IS NULL
            AND NEW."currentDriverSourceEventId" IS DISTINCT FROM prior_current_source_event_id) THEN
          RAISE EXCEPTION 'Correction cannot change vehicle or driver-linkage lifecycle state' USING ERRCODE = '23514';
        END IF;
      WHEN 'SALE_CANCELLED' THEN
        IF NEW."newActive" OR NEW."newVehicleId" IS DISTINCT FROM NEW."previousVehicleId"
          OR NEW."newDriverLinkageState" <> 'CANCELLED'
          OR NEW."driverLinkageOriginEventId" IS DISTINCT FROM prior_origin_event_id THEN
          RAISE EXCEPTION 'Invalid SaleVehicle cancellation transition' USING ERRCODE = '23514';
        END IF;
    END CASE;
  ELSE
    IF NEW."eventType" <> 'ASSOCIATED'
      OR NEW."previousVehicleId" IS NOT NULL
      OR NEW."previousDriverSourceEventId" IS NOT NULL
      OR NEW."deactivatedDriverSourceEventId" IS NOT NULL
      OR NEW."newDriverLinkageState" NOT IN ('NONE', 'LINKED')
      OR (NEW."newDriverLinkageState" = 'NONE' AND NEW."driverLinkageOriginEventId" IS NOT NULL)
      OR (NEW."newDriverLinkageState" = 'LINKED' AND
        (NEW."driverLinkageOriginEventId" IS DISTINCT FROM NEW.id
         OR NEW."currentDriverSourceEventId" IS DISTINCT FROM NEW.id)) THEN
      RAISE EXCEPTION 'Invalid initial SaleVehicle association' USING ERRCODE = '23514';
    END IF;
  END IF;

  IF NEW."deactivatedDriverSourceEventId" IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM public."SaleVehicleEvent" deactivated
      JOIN public."VehicleDriverSource" source
        ON source."sourceType" = deactivated."driverSourceType"
       AND source."sourceId" = deactivated."driverSourceId"
       AND source."vehicleDayId" = deactivated."vehicleDriverDayId"
      WHERE deactivated.id = NEW."deactivatedDriverSourceEventId"
        AND deactivated."saleVehicleId" = NEW."saleVehicleId"
        AND deactivated."driverSourceType" = 'SALES'
        AND source."isActive" = FALSE
    ) THEN
      RAISE EXCEPTION 'Deactivation reference must identify an inactive source-creating event' USING ERRCODE = '23514';
    END IF;
  END IF;

  IF NEW."driverSourceType" IS NOT NULL THEN
    SELECT day."vehicleId", day."day" INTO source_vehicle_id, source_day
    FROM public."VehicleDriverSource" source
    JOIN public."VehicleDriverDay" day ON day.id = source."vehicleDayId"
    WHERE source."sourceType" = NEW."driverSourceType"
      AND source."sourceId" = NEW."driverSourceId"
      AND source."vehicleDayId" = NEW."vehicleDriverDayId";
    IF NOT FOUND OR source_vehicle_id IS DISTINCT FROM NEW."newVehicleId"
      OR source_day IS DISTINCT FROM NEW."saleDateAtEvent" THEN
      RAISE EXCEPTION 'SaleVehicle source must match the event vehicle and date' USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END
$$;
REVOKE EXECUTE ON FUNCTION settlement_guard.validate_sale_vehicle_event_refs() FROM PUBLIC;

CREATE TRIGGER "SaleVehicleEvent_validate_refs"
BEFORE INSERT ON public."SaleVehicleEvent"
FOR EACH ROW EXECUTE FUNCTION settlement_guard.validate_sale_vehicle_event_refs();

-- Reject ordinary row mutation and TRUNCATE independently. Database owners and
-- superusers can still disable protections; this is not absolute immutability.
CREATE FUNCTION settlement_guard.reject_sale_vehicle_event_mutation()
RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog AS $$
BEGIN
  RAISE EXCEPTION 'SaleVehicleEvent history is append-only' USING ERRCODE = '55000';
END
$$;
REVOKE EXECUTE ON FUNCTION settlement_guard.reject_sale_vehicle_event_mutation() FROM PUBLIC;

CREATE TRIGGER "SaleVehicleEvent_no_row_mutation"
BEFORE UPDATE OR DELETE ON public."SaleVehicleEvent"
FOR EACH ROW EXECUTE FUNCTION settlement_guard.reject_sale_vehicle_event_mutation();

CREATE TRIGGER "SaleVehicleEvent_no_truncate"
BEFORE TRUNCATE ON public."SaleVehicleEvent"
FOR EACH STATEMENT EXECUTE FUNCTION settlement_guard.reject_sale_vehicle_event_mutation();

REVOKE ALL ON TABLE public."SaleVehicleEvent" FROM PUBLIC;
REVOKE UPDATE, DELETE, TRUNCATE ON TABLE public."SaleVehicleEvent" FROM PUBLIC;

CREATE FUNCTION settlement_guard.guard_sale_vehicle_identity()
RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
    OR NEW."saleId" IS DISTINCT FROM OLD."saleId"
    OR NEW."createdById" IS DISTINCT FROM OLD."createdById"
    OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt" THEN
    RAISE EXCEPTION 'SaleVehicle aggregate identity is immutable' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END
$$;
REVOKE EXECUTE ON FUNCTION settlement_guard.guard_sale_vehicle_identity() FROM PUBLIC;

CREATE TRIGGER "SaleVehicle_identity_immutable"
BEFORE UPDATE OF "id", "saleId", "createdById", "createdAt" ON public."SaleVehicle"
FOR EACH ROW EXECUTE FUNCTION settlement_guard.guard_sale_vehicle_identity();

-- The SaleVehicle parent must be inserted before its first event because the
-- event's immediate foreign key requires it. The deferred check then requires
-- the parent and sequence-1 event to commit atomically.
CREATE FUNCTION settlement_guard.assert_sale_vehicle_history()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  aggregate_id text;
  current_version integer;
  aggregate_active boolean;
  aggregate_vehicle_id text;
  aggregate_creator_id text;
  aggregate_updater_id text;
  latest_sequence integer;
  first_event_type "SaleVehicleEventType";
  latest_active boolean;
  latest_actor_id text;
  first_actor_id text;
  latest_vehicle_id text;
BEGIN
  IF TG_TABLE_NAME = 'SaleVehicle' THEN
    aggregate_id := NEW.id;
  ELSE
    aggregate_id := NEW."saleVehicleId";
  END IF;

  SELECT association."version", association."active", association."vehicleId",
         association."createdById", association."updatedById"
  INTO current_version, aggregate_active, aggregate_vehicle_id,
       aggregate_creator_id, aggregate_updater_id
  FROM public."SaleVehicle" association WHERE association.id = aggregate_id;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  SELECT event."sequence", event."newActive", event."actorId"
  INTO latest_sequence, latest_active, latest_actor_id
  FROM public."SaleVehicleEvent" event
  WHERE event."saleVehicleId" = aggregate_id
  ORDER BY event."sequence" DESC LIMIT 1;

  SELECT event."newVehicleId" INTO latest_vehicle_id
  FROM public."SaleVehicleEvent" event
  WHERE event."saleVehicleId" = aggregate_id AND event."newVehicleId" IS NOT NULL
  ORDER BY event."sequence" DESC LIMIT 1;

  SELECT event."eventType", event."actorId" INTO first_event_type, first_actor_id
  FROM public."SaleVehicleEvent" event
  WHERE event."saleVehicleId" = aggregate_id AND event."sequence" = 1;

  IF latest_sequence IS DISTINCT FROM current_version OR first_event_type IS DISTINCT FROM 'ASSOCIATED' THEN
    RAISE EXCEPTION 'SaleVehicle version and event history are inconsistent' USING ERRCODE = '23514';
  END IF;
  IF aggregate_active IS DISTINCT FROM latest_active
    OR aggregate_vehicle_id IS DISTINCT FROM latest_vehicle_id
    OR aggregate_creator_id IS DISTINCT FROM first_actor_id
    OR aggregate_updater_id IS DISTINCT FROM latest_actor_id THEN
    RAISE EXCEPTION 'SaleVehicle current state does not match its event history' USING ERRCODE = '23514';
  END IF;

  RETURN NULL;
END
$$;
REVOKE EXECUTE ON FUNCTION settlement_guard.assert_sale_vehicle_history() FROM PUBLIC;

CREATE CONSTRAINT TRIGGER "SaleVehicle_history_consistent"
AFTER INSERT OR UPDATE ON public."SaleVehicle"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION settlement_guard.assert_sale_vehicle_history();

CREATE CONSTRAINT TRIGGER "SaleVehicleEvent_history_consistent"
AFTER INSERT ON public."SaleVehicleEvent"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION settlement_guard.assert_sale_vehicle_history();

COMMIT;

