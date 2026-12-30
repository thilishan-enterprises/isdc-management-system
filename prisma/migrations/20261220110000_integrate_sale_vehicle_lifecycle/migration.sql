BEGIN;

-- JSON scalar serialization is composed explicitly with no array whitespace.
-- to_json(text)::text supplies the JSON escaping for each text value, matching
-- JSON.stringify's string scalar form; numeric/null values use their compact
-- JSON forms. The fixed array order matches saleVehicleOperationDigest().
CREATE OR REPLACE FUNCTION settlement_guard.complete_sale_cancellation(
  p_actor text,p_sale text,p_cancel text,p_parent text,p_key text,p_digest text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  existing settlement_guard.cancellation_completion%ROWTYPE;
  review jsonb;
  audit_id text := gen_random_uuid()::text;
  stamp timestamp(3);
  operation_key text;
  association record;
  prior_event record;
  source_context record;
  source_active boolean;
  parent_active boolean;
  source_changed integer;
  deactivated_source_event_id text;
  event_id text;
  event_digest text;
  event_sequence integer;
  previous_source_event_id text;
  retained_vehicle_label text;
  has_created_parent boolean;
  has_active_sources boolean;
BEGIN
  IF NOT settlement_guard.active_actor(p_actor,true) THEN
    RETURN jsonb_build_object('success',false,'code','FORBIDDEN');
  END IF;
  IF length(COALESCE(p_key,'')) NOT BETWEEN 1 AND 64 OR COALESCE(p_digest,'') !~ '^[0-9a-f]{64}$' THEN
    RETURN jsonb_build_object('success',false,'code','CONFLICT');
  END IF;

  operation_key := 'sale-vehicle-cancel:' || p_cancel;
  IF length(operation_key) NOT BETWEEN 1 AND 100 THEN
    RETURN jsonb_build_object('success',false,'code','CONFLICT');
  END IF;
  -- Global order: operation request, sale lifecycle, employee, vehicle/day.
  PERFORM pg_advisory_xact_lock(hashtext('sale-vehicle-operation'),hashtext(operation_key));
  PERFORM pg_advisory_xact_lock(hashtext('sale-lifecycle'),hashtext(p_sale));
  PERFORM FROM public."SaleCancellationSettlement" p JOIN public."SaleCancellation" c ON c.id=p."cancellationId"
    JOIN public."Sale" s ON s.id=c."saleId"
    WHERE p.id=p_parent AND c.id=p_cancel AND s.id=p_sale FOR UPDATE OF p,c,s;
  IF NOT FOUND THEN RETURN jsonb_build_object('success',false,'code','CONFLICT'); END IF;

  SELECT * INTO existing FROM settlement_guard.cancellation_completion WHERE request_key=p_key;
  IF FOUND THEN
    IF (existing.actor_id,existing.sale_id,existing.cancellation_id,existing.settlement_id,existing.review_digest)
      IS DISTINCT FROM (p_actor,p_sale,p_cancel,p_parent,p_digest) THEN
      RETURN jsonb_build_object('success',false,'code','CONFLICT');
    END IF;
    RETURN jsonb_build_object('success',true,'replayed',true);
  END IF;
  review := settlement_guard.review_cancellation_completion(p_sale,p_cancel,p_parent);
  IF review->'blocks' <> '[]'::jsonb THEN
    RETURN jsonb_build_object('success',false,'code','BLOCKED');
  END IF;
  IF review->>'digest' IS DISTINCT FROM p_digest THEN
    RETURN jsonb_build_object('success',false,'code','CONFLICT');
  END IF;
  stamp := clock_timestamp() AT TIME ZONE 'UTC';

  SELECT id,"saleId","vehicleId",active,version INTO association
  FROM public."SaleVehicle" WHERE "saleId"=p_sale FOR UPDATE;
  IF FOUND THEN
    SELECT * INTO prior_event FROM public."SaleVehicleEvent"
    WHERE "saleVehicleId"=association.id ORDER BY sequence DESC LIMIT 1;
    IF prior_event.id IS NULL OR prior_event.sequence<>association.version
      OR prior_event."newDriverLinkageState"='CANCELLED' THEN
      RAISE EXCEPTION 'SaleVehicle history is inconsistent before cancellation' USING ERRCODE='23514';
    END IF;
    previous_source_event_id := COALESCE(prior_event."currentDriverSourceEventId",prior_event."previousDriverSourceEventId");
    deactivated_source_event_id := NULL;

    IF prior_event."newDriverLinkageState"='LINKED' THEN
      IF prior_event."currentDriverSourceEventId" IS NULL THEN
        RAISE EXCEPTION 'Linked SaleVehicle has no current source event' USING ERRCODE='23514';
      END IF;
      SELECT event.id AS event_id,event."driverSourceType" AS source_type,event."driverSourceId" AS source_id,
        event."vehicleDriverDayId" AS vehicle_day_id,source.id AS source_row_id,source."isActive" AS is_active,
        day."employeeId" AS employee_id,day."vehicleId" AS vehicle_id,day.day AS source_day
      INTO source_context
      FROM public."SaleVehicleEvent" event
      JOIN public."VehicleDriverSource" source
        ON source."sourceType"=event."driverSourceType" AND source."sourceId"=event."driverSourceId"
       AND source."vehicleDayId"=event."vehicleDriverDayId"
      JOIN public."VehicleDriverDay" day ON day.id=source."vehicleDayId"
      WHERE event.id=prior_event."currentDriverSourceEventId"
        AND event."saleVehicleId"=association.id AND event."driverSourceType"='SALES'
        AND event."driverSourceId"='SALE_VEHICLE_EVENT:' || event.id;
      IF source_context.event_id IS NULL THEN
        RAISE EXCEPTION 'Current SaleVehicle source provenance is missing' USING ERRCODE='23514';
      END IF;

      PERFORM pg_advisory_xact_lock(hashtext('employee-commission'),hashtext(source_context.employee_id));
      PERFORM pg_advisory_xact_lock(hashtext('employee-driver-day'),
        hashtext(source_context.employee_id || ':' || to_char(source_context.source_day,'YYYY-MM-DD')));
      PERFORM pg_advisory_xact_lock(hashtext('vehicle-driver-day'),
        hashtext(source_context.employee_id || ':' || source_context.vehicle_id || ':' || to_char(source_context.source_day,'YYYY-MM-DD')));

      SELECT "isActive" INTO parent_active FROM public."VehicleDriverDay"
      WHERE id=source_context.vehicle_day_id AND "employeeId"=source_context.employee_id
        AND "vehicleId"=source_context.vehicle_id AND day=source_context.source_day FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION 'Sale vehicle source parent is missing' USING ERRCODE='23514'; END IF;
      SELECT "isActive" INTO source_active FROM public."VehicleDriverSource"
      WHERE id=source_context.source_row_id AND "sourceType"='SALES' AND "sourceId"=source_context.source_id
        AND "vehicleDayId"=source_context.vehicle_day_id FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION 'Sale vehicle source changed during cancellation' USING ERRCODE='23514'; END IF;
      IF source_active AND NOT parent_active THEN
        RAISE EXCEPTION 'Active SaleVehicle source has an inactive parent day' USING ERRCODE='23514';
      END IF;
      IF source_active THEN
        UPDATE public."VehicleDriverSource"
        SET "isActive"=FALSE,"removedAt"=stamp,"removedById"=p_actor,"removalReason"='Sale cancellation completed'
        WHERE id=source_context.source_row_id AND "sourceType"='SALES' AND "sourceId"=source_context.source_id
          AND "vehicleDayId"=source_context.vehicle_day_id AND "isActive"=TRUE;
        GET DIAGNOSTICS source_changed=ROW_COUNT;
        IF source_changed<>1 THEN
          RAISE EXCEPTION 'SaleVehicle source changed during cancellation' USING ERRCODE='40001';
        END IF;
        deactivated_source_event_id := source_context.event_id;
        SELECT EXISTS (SELECT 1 FROM public."SaleVehicleEvent" event
          WHERE event."vehicleDriverDayId"=source_context.vehicle_day_id AND event."vehicleDriverDayCreated"=TRUE
            AND event."driverSourceType"='SALES' AND event."driverSourceId"='SALE_VEHICLE_EVENT:' || event.id)
        INTO has_created_parent;
        SELECT EXISTS (SELECT 1 FROM public."VehicleDriverSource" source
          WHERE source."vehicleDayId"=source_context.vehicle_day_id AND source."isActive") INTO has_active_sources;
        IF has_created_parent AND NOT has_active_sources THEN
          UPDATE public."VehicleDriverDay"
          SET "isActive"=FALSE,"removedAt"=stamp,"removedById"=p_actor,"removalReason"='Sale cancellation completed'
          WHERE id=source_context.vehicle_day_id AND "isActive"=TRUE;
        END IF;
      END IF;
    END IF;

    SELECT event."newVehicleLabel" INTO retained_vehicle_label
    FROM public."SaleVehicleEvent" event
    WHERE event."saleVehicleId"=association.id AND event."newVehicleId" IS NOT NULL
    ORDER BY event.sequence DESC LIMIT 1;
    event_id := gen_random_uuid()::text;
    event_sequence := association.version+1;
    event_digest := encode(sha256(convert_to(
      '[' || to_json('SALE_VEHICLE_OPERATION_V1'::text)::text || ',' ||
      to_json(operation_key)::text || ',' || to_json('SALE_CANCELLED'::text)::text || ',' ||
      to_json(p_sale)::text || ',null,' || to_json(association.version)::text || ',null,' ||
      to_json(p_actor)::text || ',null,' || to_json(p_cancel)::text || ']','UTF8')),'hex');

    INSERT INTO public."SaleVehicleEvent" (
      id,"saleVehicleId",sequence,"eventType","previousVehicleId","newVehicleId",
      "previousVehicleLabel","newVehicleLabel","previousActive","newActive","saleDateAtEvent",
      "previousDriverLinkageState","newDriverLinkageState","driverLinkageOriginEventId",
      "currentDriverSourceEventId","previousDriverSourceEventId","deactivatedDriverSourceEventId",
      "vehicleDriverDayId","vehicleDriverDayCreated","driverSourceType","driverSourceId",
      "actorId",reason,"operationKey","operationDigest","cancellationId","saleCorrectionId"
    ) SELECT event_id,association.id,event_sequence,'SALE_CANCELLED'::"SaleVehicleEventType",
      association."vehicleId",association."vehicleId",retained_vehicle_label,retained_vehicle_label,
      association.active,FALSE,s."saleDate",prior_event."newDriverLinkageState",
      'CANCELLED'::"SaleVehicleDriverLinkageState",prior_event."driverLinkageOriginEventId",NULL,
      previous_source_event_id,deactivated_source_event_id,NULL,FALSE,NULL,NULL,p_actor,NULL,
      operation_key,event_digest,p_cancel,NULL
    FROM public."Sale" s WHERE s.id=p_sale;
    UPDATE public."SaleVehicle" SET active=FALSE,"updatedById"=p_actor,"updatedAt"=stamp,version=event_sequence
    WHERE id=association.id AND version=association.version;
    GET DIAGNOSTICS source_changed=ROW_COUNT;
    IF source_changed<>1 THEN RAISE EXCEPTION 'SaleVehicle changed during cancellation' USING ERRCODE='40001'; END IF;
    INSERT INTO public."AuditLog" (id,"userId",action,"entityType","entityId",reason,"afterData","createdAt")
    VALUES (gen_random_uuid()::text,p_actor,'SALE_VEHICLE_ASSOCIATION_SALE_CANCELLED','SaleVehicleEvent',event_id,
      'Sale cancellation completed',jsonb_build_object('saleId',p_sale,'saleVehicleId',association.id,'eventId',event_id),stamp);
  END IF;

  INSERT INTO public."AuditLog" (id,"userId",action,"entityType","entityId","beforeData","afterData","createdAt")
  SELECT audit_id,p_actor,'SALE_CANCELLATION_COMPLETED','SaleCancellation',c.id,
    jsonb_build_object('saleStatus',s.status,'cancellationStatus',c.status,'settlementStatus',p.status),
    jsonb_build_object('saleId',s.id,'settlementId',p.id,'approvedRevisionId',p."currentApprovedRevisionId",
      'saleStatus','CANCELLED','cancellationStatus','COMPLETED','settlementStatus','COMPLETED'),stamp
  FROM public."SaleCancellation" c JOIN public."Sale" s ON s.id=c."saleId"
  JOIN public."SaleCancellationSettlement" p ON p."cancellationId"=c.id WHERE c.id=p_cancel;
  INSERT INTO settlement_guard.cancellation_completion
    VALUES (p_cancel,p_sale,p_parent,audit_id,p_actor,p_key,p_digest,stamp,pg_current_xact_id());
  UPDATE public."Sale" SET status='CANCELLED',"updatedAt"=stamp WHERE id=p_sale;
  UPDATE public."SaleCancellation" SET status='COMPLETED',"finalizedByUserId"=p_actor,"finalizedAt"=stamp,
    "updatedAt"=stamp WHERE id=p_cancel;
  UPDATE public."SaleCancellationSettlement" SET status='COMPLETED',"completedByUserId"=p_actor,"completedAt"=stamp,
    "updatedAt"=stamp WHERE id=p_parent;
  RETURN jsonb_build_object('success',true,'replayed',false);
END $$;

REVOKE ALL ON FUNCTION settlement_guard.complete_sale_cancellation(text,text,text,text,text,text) FROM PUBLIC;

COMMIT;
