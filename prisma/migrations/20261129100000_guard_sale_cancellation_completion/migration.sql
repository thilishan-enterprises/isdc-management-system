BEGIN;

CREATE TABLE settlement_guard.cancellation_completion (
  cancellation_id text PRIMARY KEY REFERENCES public."SaleCancellation"(id) ON DELETE RESTRICT,
  sale_id text NOT NULL UNIQUE REFERENCES public."Sale"(id) ON DELETE RESTRICT,
  settlement_id text NOT NULL UNIQUE REFERENCES public."SaleCancellationSettlement"(id) ON DELETE RESTRICT,
  audit_id text NOT NULL UNIQUE REFERENCES public."AuditLog"(id) ON DELETE RESTRICT,
  actor_id text NOT NULL REFERENCES public."User"(id) ON DELETE RESTRICT,
  request_key text NOT NULL UNIQUE,
  review_digest text NOT NULL,
  completed_at timestamp NOT NULL,
  write_xid xid8 NOT NULL
);
REVOKE ALL ON settlement_guard.cancellation_completion FROM PUBLIC;

CREATE FUNCTION settlement_guard.review_cancellation_completion(p_sale text, p_cancel text, p_parent text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  p public."SaleCancellationSettlement"%ROWTYPE;
  c public."SaleCancellation"%ROWTYPE;
  s public."Sale"%ROWTYPE;
  r public."SaleSettlementRevision"%ROWTYPE;
  financial record;
  held numeric;
  returns_review jsonb;
  blocks text[] := ARRAY[]::text[];
  history jsonb;
  digest text;
BEGIN
  SELECT * INTO c FROM public."SaleCancellation" WHERE id=p_cancel AND "saleId"=p_sale;
  SELECT * INTO p FROM public."SaleCancellationSettlement" WHERE id=p_parent AND "cancellationId"=c.id;
  SELECT * INTO s FROM public."Sale" WHERE id=c."saleId";
  IF p.id IS NULL THEN RETURN NULL; END IF;
  IF c.status='COMPLETED' AND p.status='COMPLETED' AND s.status='CANCELLED' THEN
    SELECT jsonb_build_object('actor',u.username,'at',c."finalizedAt",'auditId',x.audit_id)
      INTO history FROM public."User" u
      LEFT JOIN settlement_guard.cancellation_completion x ON x.cancellation_id=c.id
      WHERE u.id=c."finalizedByUserId";
    RETURN jsonb_build_object('blocks',jsonb_build_array(),'digest',NULL,'completed',history);
  END IF;

  IF c.status<>'SETTLEMENT_PENDING' OR p.status<>'DRAFT' OR s.status NOT IN ('ACTIVE','PAID') THEN
    blocks := array_append(blocks,'LIFECYCLE');
  END IF;
  SELECT * INTO r FROM public."SaleSettlementRevision"
    WHERE id=p."currentApprovedRevisionId" AND "settlementId"=p.id AND status='APPROVED';
  IF r.id IS NULL THEN
    blocks := array_append(blocks,'APPROVAL');
  ELSE
    BEGIN
      PERFORM settlement_guard.assert_amendment_snapshot(r);
    EXCEPTION WHEN check_violation THEN
      blocks := array_append(blocks,'STALE_FINANCIAL');
    END;
  END IF;
  IF EXISTS (SELECT FROM public."SaleSettlementRevision" WHERE "settlementId"=p.id AND status='DRAFT') THEN
    blocks := array_append(blocks,'OPEN_AMENDMENT');
  END IF;

  returns_review := settlement_guard.refund_return_review(s.id,c.id,p.id);
  IF returns_review->'unresolvedItems' IS DISTINCT FROM '[]'::jsonb THEN
    blocks := array_append(blocks,'RETURNS');
  END IF;
  IF EXISTS (
    SELECT FROM public."SaleReturnDisposition" d JOIN public."SaleReturn" t ON t.id=d."saleReturnId"
    WHERE t."cancellationId"=c.id AND d.type='RETURNED_RESTOCKABLE' AND NOT EXISTS (
      SELECT FROM public."InventoryMovement" m WHERE m."returnDispositionId"=d.id
      AND m.type='RETURN_RESTOCK' AND m."saleId"=s.id AND m.quantity=d.quantity
    )
  ) THEN blocks := array_append(blocks,'RESTORATION'); END IF;
  SELECT * INTO financial FROM settlement_guard.refund_evidence(p.id);
  held := settlement_guard.uncleared_recovery(p.id);
  IF financial.invalid OR financial.legacy OR EXISTS (
    SELECT FROM public."SaleRefund" f WHERE f."settlementId"=p.id AND (
      (f.status='FAILED' AND NOT settlement_guard.verified_no_movement_closure(f.id)) OR
      (f.status IN ('PAID','PARTIALLY_REVERSED','REVERSED') AND NOT EXISTS (
        SELECT FROM public."RefundMovementAttempt" a WHERE a."refundId"=f.id
          AND a.direction='FORWARD' AND a.status='CONFIRMED' AND a."exactAmount"=f.amount
      ))
    )
  ) THEN blocks := array_append(blocks,'AMBIGUOUS_REFUND'); END IF;
  IF r.id IS NOT NULL AND financial.disbursed-financial.reversed IS DISTINCT FROM r."grossSnapshot"-r."approvedRetainedAmount" THEN
    blocks := array_append(blocks,'REFUND_DUE');
  END IF;
  IF financial.reserved<>0 THEN blocks := array_append(blocks,'RESERVATIONS'); END IF;
  IF held<>0 THEN blocks := array_append(blocks,'RECOVERY_CLEARANCE'); END IF;
  IF EXISTS (SELECT FROM public."RefundMovementAttempt" WHERE "settlementId"=p.id AND status IN ('OPEN','UNCERTAIN')) THEN
    blocks := array_append(blocks,'MOVEMENT');
  END IF;
  IF EXISTS (SELECT FROM public."SaleRefund" WHERE "settlementId"=p.id AND status='INITIATED') THEN
    blocks := array_append(blocks,'ATTEMPT_NOT_CLOSED');
  END IF;
  IF EXISTS (SELECT FROM public."RefundMovementIncident" WHERE "settlementId"=p.id AND status<>'RESOLVED') THEN
    blocks := array_append(blocks,'INCIDENT');
  END IF;

  IF cardinality(blocks)=0 THEN
    digest := encode(sha256(convert_to(jsonb_build_array(s.id,s."updatedAt",c.id,c."updatedAt",p.id,
      p."reservationEpoch",r.id,r.version,r."financialDigest",returns_review->>'digest',
      financial.disbursed,financial.reversed,financial.reserved,held,
      (SELECT jsonb_agg(jsonb_build_array(f.id,f.version,f.status) ORDER BY f.id) FROM public."SaleRefund" f
        WHERE f."settlementId"=p.id),
      (SELECT jsonb_agg(jsonb_build_array(a.id,a.version,a.status) ORDER BY a.id) FROM public."RefundMovementAttempt" a
        WHERE a."settlementId"=p.id),
      (SELECT jsonb_agg(jsonb_build_array(i.id,i.version,i.status) ORDER BY i.id) FROM public."RefundMovementIncident" i
        WHERE i."settlementId"=p.id),
      (SELECT jsonb_agg(jsonb_build_array(m.id,m.quantity) ORDER BY m.id) FROM public."InventoryMovement" m
        WHERE m."saleId"=s.id AND m.type='RETURN_RESTOCK'))::text,'UTF8')),'hex');
  END IF;
  RETURN jsonb_build_object('blocks',to_jsonb(blocks),'digest',digest,'completed',NULL);
END $$;

CREATE FUNCTION settlement_guard.guard_cancellation_terminal() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  x settlement_guard.cancellation_completion%ROWTYPE;
  entering boolean;
  historical_terminal boolean;
BEGIN
  CASE TG_TABLE_NAME
    WHEN 'Sale' THEN
      SELECT * INTO x FROM settlement_guard.cancellation_completion WHERE sale_id=OLD.id;
      entering := OLD.status<>'CANCELLED' AND NEW.status='CANCELLED';
      historical_terminal := OLD.status='CANCELLED' AND NEW.status<>'CANCELLED' AND EXISTS (
        SELECT FROM public."SaleCancellation" WHERE "saleId"=OLD.id AND status='COMPLETED');
    WHEN 'SaleCancellation' THEN
      SELECT * INTO x FROM settlement_guard.cancellation_completion WHERE cancellation_id=OLD.id;
      entering := OLD.status<>'COMPLETED' AND NEW.status='COMPLETED';
      historical_terminal := OLD.status='COMPLETED' AND NEW.status<>'COMPLETED';
    ELSE
      SELECT * INTO x FROM settlement_guard.cancellation_completion WHERE settlement_id=OLD.id;
      entering := OLD.status<>'COMPLETED' AND NEW.status='COMPLETED';
      historical_terminal := OLD.status='COMPLETED' AND NEW.status<>'COMPLETED';
  END CASE;
  IF historical_terminal OR (entering AND (x.write_xid IS DISTINCT FROM pg_current_xact_id())) OR
      (x.cancellation_id IS NOT NULL AND x.write_xid IS DISTINCT FROM pg_current_xact_id()
        AND to_jsonb(NEW) IS DISTINCT FROM to_jsonb(OLD)) THEN
    RAISE EXCEPTION 'Cancellation completion requires the guarded terminal command' USING ERRCODE='55000';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "Sale_cancellation_terminal" BEFORE UPDATE ON public."Sale"
  FOR EACH ROW EXECUTE FUNCTION settlement_guard.guard_cancellation_terminal();
CREATE TRIGGER "SaleCancellation_terminal" BEFORE UPDATE ON public."SaleCancellation"
  FOR EACH ROW EXECUTE FUNCTION settlement_guard.guard_cancellation_terminal();
CREATE TRIGGER "SaleSettlement_terminal" BEFORE UPDATE ON public."SaleCancellationSettlement"
  FOR EACH ROW EXECUTE FUNCTION settlement_guard.guard_cancellation_terminal();

CREATE FUNCTION settlement_guard.guard_completed_refund_movement() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE parent_id text;
BEGIN
  IF TG_TABLE_NAME='RefundRecoveryClearance' THEN
    SELECT "settlementId" INTO parent_id FROM public."SaleRefund" WHERE id=NEW."refundId";
  ELSE
    parent_id := NEW."settlementId";
  END IF;
  IF EXISTS (
    SELECT FROM public."SaleCancellationSettlement" p JOIN public."SaleCancellation" c ON c.id=p."cancellationId"
    WHERE p.id=parent_id AND (p.status='COMPLETED' OR c.status='COMPLETED')
  ) THEN
    RAISE EXCEPTION 'Completed cancellation permits incident reporting only' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
-- PostgreSQL fires same-event triggers in name order. Reject terminal writes
-- before the existing refund guards can advance the settlement epoch.
CREATE TRIGGER "00_RefundMovementAttempt_completed_guard" BEFORE INSERT OR UPDATE ON public."RefundMovementAttempt"
  FOR EACH ROW EXECUTE FUNCTION settlement_guard.guard_completed_refund_movement();
CREATE TRIGGER "00_RefundRecoveryClearance_completed_guard" BEFORE INSERT ON public."RefundRecoveryClearance"
  FOR EACH ROW EXECUTE FUNCTION settlement_guard.guard_completed_refund_movement();
CREATE TRIGGER "00_RefundMovementIncident_completed_guard" BEFORE INSERT OR UPDATE ON public."RefundMovementIncident"
  FOR EACH ROW EXECUTE FUNCTION settlement_guard.guard_completed_refund_movement();
CREATE TRIGGER "00_SaleSettlementCommand_completed_guard" BEFORE INSERT ON public."SaleSettlementCommand"
  FOR EACH ROW WHEN (NEW."settlementId" IS NOT NULL)
  EXECUTE FUNCTION settlement_guard.guard_completed_refund_movement();

-- Serialize changes to the settlement's live payment evidence against completion.
CREATE FUNCTION settlement_guard.protect_completion_payment_evidence() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  sale_id text;
  parent record;
BEGIN
  FOR sale_id IN SELECT DISTINCT x FROM unnest(ARRAY[
    CASE WHEN TG_OP<>'INSERT' THEN OLD."saleId" END,
    CASE WHEN TG_OP<>'DELETE' THEN NEW."saleId" END
  ]) x WHERE x IS NOT NULL ORDER BY x LOOP
    PERFORM pg_advisory_xact_lock(hashtext('sale-lifecycle'),hashtext(sale_id));
    FOR parent IN SELECT p.id,p.status FROM public."SaleCancellationSettlement" p
      JOIN public."SaleCancellation" c ON c.id=p."cancellationId"
      WHERE c."saleId"=sale_id AND c.status IN ('SETTLEMENT_PENDING','COMPLETED')
    LOOP
      IF parent.status='COMPLETED' THEN
        RAISE EXCEPTION 'Completed cancellation payment evidence is immutable' USING ERRCODE='55000';
      END IF;
      PERFORM settlement_guard.touch_parent(parent.id);
    END LOOP;
  END LOOP;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "Payment_cancellation_completion_evidence" BEFORE INSERT OR UPDATE OR DELETE ON public."Payment"
  FOR EACH ROW EXECUTE FUNCTION settlement_guard.protect_completion_payment_evidence();

CREATE FUNCTION settlement_guard.complete_sale_cancellation(
  p_actor text,p_sale text,p_cancel text,p_parent text,p_key text,p_digest text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  existing settlement_guard.cancellation_completion%ROWTYPE;
  review jsonb;
  audit_id text := gen_random_uuid()::text;
  stamp timestamp(3);
BEGIN
  IF NOT settlement_guard.active_actor(p_actor,true) THEN
    RETURN jsonb_build_object('success',false,'code','FORBIDDEN');
  END IF;
  IF length(COALESCE(p_key,'')) NOT BETWEEN 1 AND 64 OR COALESCE(p_digest,'') !~ '^[0-9a-f]{64}$' THEN
    RETURN jsonb_build_object('success',false,'code','CONFLICT');
  END IF;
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

CREATE FUNCTION settlement_guard.record_completed_cancellation_incident(
  p_actor text,p_sale text,p_cancel text,p_parent text,p_key text,p_observation jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  prior public."AuditLog"%ROWTYPE;
  audit_id text := 'completed-cancellation-incident:' || p_key;
  movement text := p_observation->>'movement';
  amount text := p_observation->>'amount';
  observed_at timestamptz;
BEGIN
  IF NOT settlement_guard.active_actor(p_actor,true) THEN
    RETURN jsonb_build_object('success',false,'code','FORBIDDEN');
  END IF;
  BEGIN
    observed_at := (p_observation->>'observedAt')::timestamptz;
  EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN
    RETURN jsonb_build_object('success',false,'code','CONFLICT');
  END;
  IF NOT COALESCE(p_key ~ '^[a-zA-Z0-9_-]{1,64}$',false) OR jsonb_typeof(p_observation) IS DISTINCT FROM 'object'
    OR p_observation - ARRAY['movement','amount','observedAt','facts','evidenceLocator'] <> '{}'::jsonb
    OR NOT COALESCE(movement IN ('PAYOUT','RECOVERY','UNCONFIRMED'),false)
    OR (movement<>'UNCONFIRMED' AND NOT COALESCE(amount ~ '^[0-9]{1,10}\.[0-9]{2}$' AND amount::numeric>0,false))
    OR (movement='UNCONFIRMED' AND amount IS NOT NULL)
    OR observed_at IS NULL OR observed_at>clock_timestamp()
    OR length(btrim(COALESCE(p_observation->>'facts',''))) NOT BETWEEN 1 AND 2000
    OR length(btrim(COALESCE(p_observation->>'evidenceLocator',''))) NOT BETWEEN 1 AND 200
  THEN RETURN jsonb_build_object('success',false,'code','CONFLICT'); END IF;
  PERFORM pg_advisory_xact_lock(hashtext('sale-lifecycle'),hashtext(p_sale));
  PERFORM FROM public."SaleCancellationSettlement" p JOIN public."SaleCancellation" c ON c.id=p."cancellationId"
    JOIN public."Sale" s ON s.id=c."saleId" WHERE p.id=p_parent AND c.id=p_cancel AND s.id=p_sale
    AND p.status='COMPLETED' AND c.status='COMPLETED' AND s.status='CANCELLED';
  IF NOT FOUND THEN RETURN jsonb_build_object('success',false,'code','BLOCKED'); END IF;
  SELECT * INTO prior FROM public."AuditLog" WHERE id=audit_id;
  IF FOUND THEN
    IF (prior."userId",prior."entityId",prior.action,prior."afterData") IS DISTINCT FROM
      (p_actor,p_cancel,'SALE_CANCELLATION_INCIDENT_OBSERVED',p_observation) THEN
      RETURN jsonb_build_object('success',false,'code','CONFLICT');
    END IF;
    RETURN jsonb_build_object('success',true,'replayed',true);
  END IF;
  INSERT INTO public."AuditLog" (id,"userId",action,"entityType","entityId","afterData")
    VALUES (audit_id,p_actor,'SALE_CANCELLATION_INCIDENT_OBSERVED','SaleCancellation',p_cancel,p_observation);
  RETURN jsonb_build_object('success',true,'replayed',false);
END $$;

CREATE FUNCTION settlement_guard.keep_cancellation_audit()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'Completion and observation audit records are immutable' USING ERRCODE='55000';
END $$;
CREATE TRIGGER "SaleCancellation_completion_audit_immutable" BEFORE UPDATE OR DELETE ON public."AuditLog"
  FOR EACH ROW WHEN (OLD.action IN ('SALE_CANCELLATION_COMPLETED','SALE_CANCELLATION_INCIDENT_OBSERVED'))
  EXECUTE FUNCTION settlement_guard.keep_cancellation_audit();

COMMIT;
