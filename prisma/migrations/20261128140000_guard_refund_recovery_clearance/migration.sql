BEGIN;

ALTER TABLE "SaleSettlementCommand"
  DROP CONSTRAINT "SettlementCommand_identity_check",
  ADD CONSTRAINT "SettlementCommand_identity_check" CHECK ((
    btrim("idempotencyKey")<>'' AND "payloadDigest" ~ '^[0-9a-f]{64}$'
    AND CASE
      WHEN operation IN ('CLAIM_REFUND_EXECUTION','MARK_REFUND_MOVEMENT_UNCERTAIN',
        'VERIFY_REFUND_NO_MOVEMENT','CLOSE_FAILED_REFUND','CONFIRM_REFUND_DISBURSEMENT','OPEN_REFUND_INCIDENT','APPROVE_REFUND_RETURN_EXCEPTION','VERIFY_REFUND_DESTINATION','REVIEW_REFUND_INCIDENT','RESOLVE_REFUND_INCIDENT','CLAIM_REFUND_RECOVERY','CONFIRM_REFUND_RECOVERY','CLEAR_REFUND_RECOVERY') THEN
        "settlementId" IS NOT NULL AND "targetRefundId" IS NOT NULL
        AND "expectedVersion" > 0 AND "resultVersion" = "expectedVersion"
        AND "expectedRefundVersion" > 0 AND "resultRefundVersion" >= "expectedRefundVersion"
        AND "predecessorRevisionId" IS NULL AND "resultRefundId" IS NULL AND "recipientAuthorizationId" IS NULL
        AND ("resultVerificationId" IS NOT NULL) = (operation = 'VERIFY_REFUND_DESTINATION')
        AND jsonb_typeof("movementEvidence") = 'object'
        AND CASE WHEN operation IN ('OPEN_REFUND_INCIDENT','REVIEW_REFUND_INCIDENT','RESOLVE_REFUND_INCIDENT') THEN "movementIncidentId" IS NOT NULL
          WHEN operation IN ('APPROVE_REFUND_RETURN_EXCEPTION','VERIFY_REFUND_DESTINATION') THEN "movementIncidentId" IS NULL
          ELSE ("movementIncidentId" IS NULL OR operation IN ('CONFIRM_REFUND_DISBURSEMENT','CONFIRM_REFUND_RECOVERY'))
            AND "movementAttemptId" IS NOT NULL AND "resultMovementVersion" > 0 END
      WHEN operation IN ('INITIALIZE','PROPOSE','APPROVE') THEN
        "settlementId" IS NULL AND "predecessorRevisionId" IS NULL AND "targetRefundId" IS NULL
        AND "resultRefundId" IS NULL AND "recipientAuthorizationId" IS NULL
        AND "expectedRefundVersion" IS NULL AND "resultRefundVersion" IS NULL
        AND CASE WHEN operation='INITIALIZE' THEN "expectedVersion" IS NULL AND "resultVersion"=1
            ELSE "expectedVersion">0 AND "resultVersion"::bigint="expectedVersion"::bigint+1 END
      WHEN operation IN ('OPEN_AMENDMENT','APPROVE_AMENDMENT','DISCARD_AMENDMENT') THEN
        "settlementId" IS NOT NULL AND "predecessorRevisionId" IS NOT NULL AND "predecessorRevisionId"<>"revisionId"
        AND "targetRefundId" IS NULL AND "resultRefundId" IS NULL AND "recipientAuthorizationId" IS NULL
        AND "expectedRefundVersion" IS NULL AND "resultRefundVersion" IS NULL AND "expectedVersion">0
        AND CASE WHEN operation='OPEN_AMENDMENT' THEN "resultVersion"=1
            ELSE "resultVersion"::bigint="expectedVersion"::bigint+1 END
      ELSE
        "settlementId" IS NOT NULL AND "predecessorRevisionId" IS NULL
        AND "expectedVersion">0 AND "resultVersion"="expectedVersion"
        AND CASE operation
          WHEN 'AUTHORIZE_REFUND_RECIPIENT' THEN "recipientAuthorizationId" IS NOT NULL
            AND "targetRefundId" IS NULL AND "resultRefundId" IS NULL
            AND "expectedRefundVersion" IS NULL AND "resultRefundVersion" IS NULL
          WHEN 'CREATE_REFUND_PLAN' THEN "targetRefundId" IS NULL AND "resultRefundId" IS NOT NULL
            AND "expectedRefundVersion" IS NULL AND "resultRefundVersion"=1
          WHEN 'WITHDRAW_REFUND_PLAN' THEN "targetRefundId" IS NOT NULL AND "resultRefundId" IS NULL
            AND "recipientAuthorizationId" IS NULL AND "expectedRefundVersion">0
            AND "resultRefundVersion"::bigint="expectedRefundVersion"::bigint+1
          WHEN 'REPLACE_REFUND_PLAN' THEN "targetRefundId" IS NOT NULL AND "resultRefundId" IS NOT NULL
            AND "targetRefundId"<>"resultRefundId" AND "expectedRefundVersion">0 AND "resultRefundVersion"=1
          ELSE false END
    END
  ) IS TRUE);

CREATE OR REPLACE FUNCTION settlement_guard.reject_dormant_refund_execution()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE permit settlement_guard.cash_command_ticket%ROWTYPE;
BEGIN
  SELECT * INTO permit FROM settlement_guard.cash_command_ticket
  WHERE xid = pg_current_xact_id() AND pid = pg_backend_pid();
  IF FOUND AND TG_OP IN ('INSERT','UPDATE') THEN
    CASE TG_TABLE_NAME
      WHEN 'RefundMovementAttempt' THEN
        IF NEW.id = permit.attempt_id AND NEW."refundId" = permit.refund_id THEN
          PERFORM settlement_guard.touch_parent(NEW."settlementId"); RETURN NEW;
        END IF;
      WHEN 'RefundMovementIncident' THEN
        IF NEW."refundId" = permit.refund_id AND (TG_OP = 'INSERT' OR (
          NEW.version = OLD.version + 1 AND (OLD.status = 'OPEN' AND NEW.status = 'UNDER_REVIEW'
            OR OLD.status = 'UNDER_REVIEW' AND NEW.status = 'RESOLVED')
          AND (to_jsonb(NEW) - ARRAY['version','status','responsibleAdminId','followUpDueAt'])
            = (to_jsonb(OLD) - ARRAY['version','status','responsibleAdminId','followUpDueAt']))
        ) THEN PERFORM settlement_guard.touch_parent(NEW."settlementId"); RETURN NEW; END IF;
      WHEN 'RefundOriginAccount' THEN
        IF TG_OP = 'INSERT' AND permit.command_id = 'configure_refund_namespace' THEN RETURN NEW; END IF;
      WHEN 'RefundDestinationVerification' THEN
        IF TG_OP = 'INSERT' AND NEW."refundId" = permit.refund_id AND NEW."commandId" = permit.command_id THEN RETURN NEW; END IF;
      WHEN 'RefundReturnException' THEN IF TG_OP = 'INSERT' AND NEW."refundId" = permit.refund_id
        AND NEW."commandId" = permit.command_id THEN RETURN NEW; END IF;
      WHEN 'RefundRecoveryClearance' THEN
        IF TG_OP = 'INSERT' AND NEW."refundId" = permit.refund_id AND NEW."commandId" = permit.command_id THEN
          PERFORM settlement_guard.touch_parent((SELECT "settlementId" FROM public."SaleRefund" WHERE id = NEW."refundId"));
          RETURN NEW;
        END IF;
      WHEN 'RefundMovementReference' THEN IF TG_OP = 'INSERT' AND NEW."attemptId" = permit.attempt_id
        AND NEW."commandId" = permit.command_id THEN RETURN NEW; END IF;
      WHEN 'SaleSettlementCommand' THEN IF TG_OP = 'INSERT' AND NEW.id = permit.command_id
        AND NEW."targetRefundId" = permit.refund_id THEN RETURN NEW; END IF;
      WHEN 'RefundReferenceNamespace' THEN
        IF (TG_OP = 'INSERT' AND NEW.id = 'system-refund-cash' AND NEW.kind = 'SYSTEM_CASH')
          OR (permit.command_id = 'configure_refund_namespace' AND NEW.kind IN ('PHYSICAL_CASH','BANK')
            AND (TG_OP = 'INSERT' OR (to_jsonb(OLD) - 'active') = (to_jsonb(NEW) - 'active')))
        THEN RETURN NEW; END IF;
      ELSE NULL;
    END CASE;
  END IF;
  RAISE EXCEPTION 'Refund execution writes require a guarded command' USING ERRCODE = '55000';
END
$$;

DROP TRIGGER "SettlementCommand_evidence_guard" ON "SaleSettlementCommand";
CREATE TRIGGER "SettlementCommand_evidence_guard" BEFORE INSERT ON "SaleSettlementCommand"
FOR EACH ROW WHEN (NEW.operation NOT IN ('CLAIM_REFUND_EXECUTION','MARK_REFUND_MOVEMENT_UNCERTAIN',
  'VERIFY_REFUND_NO_MOVEMENT','CLOSE_FAILED_REFUND','CONFIRM_REFUND_DISBURSEMENT','OPEN_REFUND_INCIDENT','APPROVE_REFUND_RETURN_EXCEPTION','VERIFY_REFUND_DESTINATION','REVIEW_REFUND_INCIDENT','RESOLVE_REFUND_INCIDENT','CLAIM_REFUND_RECOVERY','CONFIRM_REFUND_RECOVERY','CLEAR_REFUND_RECOVERY'))
EXECUTE FUNCTION settlement_guard.check_command();

CREATE OR REPLACE FUNCTION settlement_guard.guard_cash_projection() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT EXISTS (
    SELECT FROM settlement_guard.cash_command_ticket
    WHERE xid = pg_current_xact_id() AND pid = pg_backend_pid() AND refund_id = OLD.id
  ) OR OLD.method NOT IN ('CASH','BANK_TRANSFER') OR OLD."approvedRevisionId" IS NULL
    OR NEW.version IS DISTINCT FROM OLD.version + 1
    OR NOT ((OLD.status = 'PLANNED' AND NEW.status = 'INITIATED')
      OR (OLD.status = 'INITIATED' AND NEW.status IN ('PAID','FAILED'))
      OR (OLD.status IN ('PAID','PARTIALLY_REVERSED') AND NEW.status IN ('PARTIALLY_REVERSED','REVERSED')))
    OR (to_jsonb(NEW) - ARRAY['status','version','initiatedAt','paidAt','confirmedByUserId',
      'failedAt','failureReason','reference','updatedAt'])
       IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status','version','initiatedAt','paidAt','confirmedByUserId',
      'failedAt','failureReason','reference','updatedAt'])
  THEN
    RAISE EXCEPTION 'Refund transition requires a guarded cash command' USING ERRCODE = '55000';
  END IF;
  PERFORM settlement_guard.touch_parent(NEW."settlementId");
  RETURN NEW;
END
$$;

CREATE OR REPLACE FUNCTION settlement_guard.check_cash_projection_final() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  obligation numeric;
  expected_operation "SaleSettlementCommandType";
BEGIN
  SELECT "grossReceived" - "approvedRetainedAmount" INTO STRICT obligation
    FROM public."SaleCancellationSettlement" WHERE id = NEW."settlementId";
  PERFORM settlement_guard.assert_capacity(NEW."settlementId", obligation);
  expected_operation := CASE NEW.status
    WHEN 'INITIATED' THEN 'CLAIM_REFUND_EXECUTION'
    WHEN 'PAID' THEN 'CONFIRM_REFUND_DISBURSEMENT'
    WHEN 'FAILED' THEN 'CLOSE_FAILED_REFUND'
    ELSE 'CONFIRM_REFUND_RECOVERY' END;
  IF NOT EXISTS (
    SELECT FROM public."SaleSettlementCommand" c
    JOIN public."RefundMovementAttempt" a ON a.id = c."movementAttemptId" AND a."refundId" = NEW.id
    WHERE c.operation = expected_operation AND c."targetRefundId" = NEW.id
      AND c."resultRefundVersion" = NEW.version AND (
        (expected_operation <> 'CONFIRM_REFUND_RECOVERY' AND a.direction = 'FORWARD'
          AND a."exactAmount" = NEW.amount AND a.method = NEW.method)
        OR (expected_operation = 'CONFIRM_REFUND_RECOVERY' AND a.direction = 'RECOVERY'
          AND a.status = 'CONFIRMED' AND EXISTS (SELECT FROM public."SaleRefundReversal" r
            WHERE r."movementAttemptId" = a.id AND r."refundId" = NEW.id AND r.amount = a."exactAmount"))
      )
  ) THEN
    RAISE EXCEPTION 'Cash projection requires its committed movement command' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END
$$;

DROP TRIGGER "SaleRefund_planning_update_guard" ON "SaleRefund";
CREATE TRIGGER "SaleRefund_planning_update_guard" BEFORE UPDATE ON "SaleRefund"
  FOR EACH ROW WHEN (NEW.status NOT IN ('INITIATED','PAID','FAILED','PARTIALLY_REVERSED','REVERSED'))
  EXECUTE FUNCTION settlement_guard.guard_refund();
DROP TRIGGER "SaleRefund_cash_projection_guard" ON "SaleRefund";
CREATE TRIGGER "SaleRefund_cash_projection_guard" BEFORE UPDATE ON "SaleRefund"
  FOR EACH ROW WHEN (NEW.status IN ('INITIATED','PAID','FAILED','PARTIALLY_REVERSED','REVERSED'))
  EXECUTE FUNCTION settlement_guard.guard_cash_projection();
DROP TRIGGER "SaleRefund_financial_final" ON "SaleRefund";
CREATE CONSTRAINT TRIGGER "SaleRefund_financial_final" AFTER INSERT OR UPDATE ON "SaleRefund"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.status NOT IN ('INITIATED','PAID','FAILED','PARTIALLY_REVERSED','REVERSED'))
  EXECUTE FUNCTION settlement_guard.check_refund_final();
DROP TRIGGER "SaleRefund_cash_projection_final" ON "SaleRefund";
CREATE CONSTRAINT TRIGGER "SaleRefund_cash_projection_final" AFTER UPDATE ON "SaleRefund"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.status IN ('INITIATED','PAID','FAILED','PARTIALLY_REVERSED','REVERSED'))
  EXECUTE FUNCTION settlement_guard.check_cash_projection_final();

ALTER TABLE "SaleRefund" DROP CONSTRAINT "SaleRefund_legacy_execution_state_check";
ALTER TABLE "SaleRefund" ADD CONSTRAINT "SaleRefund_legacy_execution_state_check" CHECK (
  ("approvedRevisionId" IS NOT NULL AND status IN (
    'PLANNED','WITHDRAWN','SUPERSEDED','INITIATED','PAID','FAILED','PARTIALLY_REVERSED','REVERSED'))
  OR ("approvedRevisionId" IS NULL AND (
    status='PLANNED' OR (status='INITIATED' AND "initiatedAt" IS NOT NULL)
    OR (status IN ('PAID','PARTIALLY_REVERSED','REVERSED') AND "initiatedAt" IS NOT NULL
      AND "paidAt" IS NOT NULL AND "confirmedByUserId" IS NOT NULL)
    OR (status='FAILED' AND "failedAt" IS NOT NULL AND length(btrim(COALESCE("failureReason",'')))>0)
  ))
) NOT VALID;

CREATE OR REPLACE FUNCTION public.validate_sale_refund_reversal() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public."SaleRefund"%ROWTYPE;
BEGIN
  IF NOT EXISTS (SELECT FROM settlement_guard.cash_command_ticket
    WHERE xid=pg_current_xact_id() AND pid=pg_backend_pid() AND refund_id=NEW."refundId"
      AND attempt_id=NEW."movementAttemptId")
  THEN RAISE EXCEPTION 'Refund recovery requires a guarded command' USING ERRCODE='55000'; END IF;
  SELECT * INTO STRICT r FROM public."SaleRefund" WHERE id=NEW."refundId";
  IF r."approvedRevisionId" IS NULL OR r.status NOT IN ('PAID','PARTIALLY_REVERSED')
    OR NOT settlement_guard.active_actor(NEW."approvedByUserId",true)
    OR NOT EXISTS (SELECT FROM public."RefundMovementAttempt" a WHERE a.id=NEW."movementAttemptId"
      AND a."refundId"=r.id AND a.direction='RECOVERY' AND a.status='CONFIRMED' AND a."exactAmount"=NEW.amount)
    OR NEW.amount='NaN'::numeric OR NEW.amount <= 0 OR NEW.amount + COALESCE((
      SELECT sum(amount) FROM public."SaleRefundReversal" WHERE "refundId"=r.id),0) > r.amount
  THEN RAISE EXCEPTION 'Invalid refund recovery evidence or amount' USING ERRCODE='23514'; END IF;
  PERFORM settlement_guard.touch_parent(r."settlementId");
  RETURN NEW;
END
$$;

CREATE FUNCTION settlement_guard.apply_refund_recovery(
  p_actor text, p_sale text, p_cancel text, p_parent text, p_revision text, p_refund text,
  p_key text, p_operation "SaleSettlementCommandType", p_revision_version integer, p_refund_version integer,
  p_attempt text, p_attempt_version integer, p_evidence jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  r public."SaleRefund"%ROWTYPE;
  a public."RefundMovementAttempt"%ROWTYPE;
  existing public."SaleSettlementCommand"%ROWTYPE;
  reversal public."SaleRefundReversal"%ROWTYPE;
  incident public."RefundMovementIncident"%ROWTYPE;
  selected_scope public."RefundReferenceNamespace"%ROWTYPE;
  revision_version integer;
  stamp timestamp;
  moved_at timestamp;
  command_id text := gen_random_uuid()::text;
  operation_digest text;
  recovered numeric;
  amount numeric;
  movement_method "SaleRefundMethod";
  new_status "RefundMovementAttemptStatus";
  receipt text;
  claim_namespace text;
  clearance_id text;
  result jsonb;
BEGIN
  IF NOT settlement_guard.active_actor(p_actor,true) OR length(COALESCE(p_key,'')) NOT BETWEEN 1 AND 64
    OR p_operation IS NULL OR p_operation NOT IN ('CLAIM_REFUND_RECOVERY','MARK_REFUND_MOVEMENT_UNCERTAIN',
      'VERIFY_REFUND_NO_MOVEMENT','CONFIRM_REFUND_RECOVERY','CLEAR_REFUND_RECOVERY')
    OR jsonb_typeof(p_evidence) IS DISTINCT FROM 'object'
  THEN RAISE EXCEPTION 'Invalid recovery command' USING ERRCODE='23514'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('sale-lifecycle'),hashtext(p_sale));
  PERFORM FROM public."SaleCancellationSettlement" p JOIN public."SaleCancellation" c ON c.id=p."cancellationId"
    WHERE p.id=p_parent AND c.id=p_cancel AND c."saleId"=p_sale FOR UPDATE OF p;
  IF NOT FOUND THEN RAISE EXCEPTION 'Refund scope does not exist' USING ERRCODE='23514'; END IF;
  SELECT version INTO STRICT revision_version FROM public."SaleSettlementRevision"
    WHERE id=p_revision AND "settlementId"=p_parent FOR UPDATE;
  SELECT * INTO STRICT r FROM public."SaleRefund" WHERE id=p_refund AND "settlementId"=p_parent
    AND "approvedRevisionId"=p_revision FOR UPDATE;
  operation_digest := encode(sha256(convert_to(jsonb_build_array('RECOVERY',p_actor,p_sale,p_cancel,p_parent,
    p_revision,p_refund,p_operation,p_revision_version,p_refund_version,p_attempt,p_attempt_version,p_evidence)::text,'UTF8')),'hex');
  SELECT * INTO existing FROM public."SaleSettlementCommand" WHERE "idempotencyKey"=p_key;
  IF FOUND THEN
    IF existing."actorId" IS DISTINCT FROM p_actor OR existing."payloadDigest" IS DISTINCT FROM operation_digest
    THEN RAISE EXCEPTION 'Refund command key conflict' USING ERRCODE='23505'; END IF;
    RETURN (existing."movementEvidence"->'result') || '{"replayed":true}'::jsonb;
  END IF;
  IF r.version IS DISTINCT FROM p_refund_version OR revision_version IS DISTINCT FROM p_revision_version
    OR r.status NOT IN ('PAID','PARTIALLY_REVERSED','REVERSED') OR NOT EXISTS (
      SELECT FROM public."RefundMovementAttempt" f WHERE f."refundId"=r.id
        AND f.direction='FORWARD' AND f.status='CONFIRMED' AND f."exactAmount"=r.amount)
  THEN RAISE EXCEPTION 'Verified payout and current reviewed versions are required' USING ERRCODE='23514'; END IF;
  IF p_operation = 'CLEAR_REFUND_RECOVERY' THEN
    SELECT * INTO a FROM public."RefundMovementAttempt" WHERE id=p_attempt AND "refundId"=r.id AND direction='RECOVERY' FOR UPDATE;
  ELSE
    SELECT * INTO a FROM public."RefundMovementAttempt" WHERE "refundId"=r.id AND direction='RECOVERY'
      ORDER BY sequence DESC LIMIT 1 FOR UPDATE;
  END IF;
  IF (a.id,a.version) IS DISTINCT FROM (p_attempt,p_attempt_version) THEN
    RAISE EXCEPTION 'Stale reviewed recovery attempt' USING ERRCODE='23514';
  END IF;
  IF p_operation = 'CONFIRM_REFUND_RECOVERY' AND p_evidence ? 'incidentId' THEN
    SELECT * INTO incident FROM public."RefundMovementIncident" i
      WHERE i.id = p_evidence->>'incidentId' AND i."refundId"=r.id AND i."relatedAttemptId"=a.id
        AND i."settlementId"=p_parent AND i."approvedRevisionId"=p_revision FOR UPDATE;
    IF incident.id IS NULL OR incident.status <> 'UNDER_REVIEW' OR incident.kind <> 'DISPUTED_MOVEMENT'
      OR incident.version::text IS DISTINCT FROM p_evidence->>'incidentVersion'
    THEN RAISE EXCEPTION 'Current supported recovery incident review is required' USING ERRCODE='23514'; END IF;
  END IF;
  IF nullif(btrim(p_evidence->>'reason'),'') IS NULL OR nullif(btrim(p_evidence->>'evidenceLocator'),'') IS NULL
    OR length(p_evidence->>'reason') > 2000 OR length(p_evidence->>'evidenceLocator') > 200
  THEN RAISE EXCEPTION 'Recovery evidence and reason are required' USING ERRCODE='23514'; END IF;
  IF p_operation <> 'MARK_REFUND_MOVEMENT_UNCERTAIN' AND EXISTS (
    SELECT FROM public."RefundMovementIncident" i WHERE i."settlementId"=p_parent AND i.status<>'RESOLVED'
      AND i.id IS DISTINCT FROM incident.id
      AND (i."blockScope"='SETTLEMENT' OR i."refundId"=r.id))
  THEN RAISE EXCEPTION 'Pending incident requires reconciliation' USING ERRCODE='23514'; END IF;
  stamp := clock_timestamp() AT TIME ZONE 'UTC';
  SELECT COALESCE(sum(v.amount),0) INTO recovered FROM public."SaleRefundReversal" v WHERE v."refundId"=r.id;

  IF p_operation='CLAIM_REFUND_RECOVERY' THEN
    IF r.status='REVERSED' OR (a.id IS NOT NULL AND a.status IN ('OPEN','UNCERTAIN'))
      OR COALESCE(p_evidence->>'amount','') !~ '^[0-9]{1,10}\.[0-9]{2}$'
      OR COALESCE(p_evidence->>'method','') NOT IN ('CASH','BANK_TRANSFER')
    THEN RAISE EXCEPTION 'Recovery claim is unavailable' USING ERRCODE='23514'; END IF;
    amount := (p_evidence->>'amount')::numeric;
    movement_method := (p_evidence->>'method')::"SaleRefundMethod";
    IF amount<=0 OR recovered+amount>r.amount THEN
      RAISE EXCEPTION 'Recovery amount exceeds confirmed payout' USING ERRCODE='23514';
    END IF;
    IF movement_method='BANK_TRANSFER' OR p_evidence ? 'namespaceId' THEN
      SELECT * INTO selected_scope FROM public."RefundReferenceNamespace" n
        WHERE n.id=p_evidence->>'namespaceId' AND n.active
          AND n.kind=CASE WHEN movement_method='BANK_TRANSFER' THEN 'BANK'::"RefundReferenceKind"
            ELSE 'PHYSICAL_CASH'::"RefundReferenceKind" END
          AND (n.kind<>'BANK' OR EXISTS (SELECT FROM public."RefundOriginAccount" account
            WHERE account.id=n."originatingAccountId" AND account.active)) FOR SHARE;
      IF selected_scope.id IS NULL THEN RAISE EXCEPTION 'Recovery reference namespace is unavailable' USING ERRCODE='23514'; END IF;
    END IF;
    a.id := gen_random_uuid()::text;
    a.sequence := COALESCE(a.sequence,0)+1;
    a.version := 1;
  ELSIF p_operation='CLEAR_REFUND_RECOVERY' THEN
    SELECT * INTO reversal FROM public."SaleRefundReversal" WHERE id=p_evidence->>'reversalId'
      AND "refundId"=r.id AND "movementAttemptId"=a.id FOR UPDATE;
    IF reversal.id IS NULL OR a.status <> 'CONFIRMED' OR EXISTS (
      SELECT FROM public."RefundRecoveryClearance" c WHERE c."reversalId"=reversal.id)
    THEN RAISE EXCEPTION 'Confirmed uncleared recovery is required' USING ERRCODE='23514'; END IF;
    clearance_id := gen_random_uuid()::text;
  ELSE
    IF a.id IS NULL OR a.status NOT IN ('OPEN','UNCERTAIN')
    THEN RAISE EXCEPTION 'Recovery attempt no longer accepts evidence' USING ERRCODE='23514'; END IF;
    new_status := CASE p_operation WHEN 'MARK_REFUND_MOVEMENT_UNCERTAIN' THEN 'UNCERTAIN'
      WHEN 'VERIFY_REFUND_NO_MOVEMENT' THEN 'VERIFIED_NO_MOVEMENT' ELSE 'CONFIRMED' END;
    IF new_status='CONFIRMED' THEN
      moved_at := (p_evidence->>'movedAt')::timestamptz AT TIME ZONE 'UTC';
      IF (p_evidence->>'amount') IS DISTINCT FROM a."exactAmount"::text OR moved_at IS NULL
        OR moved_at < a."initiatedAt" OR moved_at > stamp OR recovered+a."exactAmount">r.amount
        OR NOT settlement_guard.active_actor(p_evidence->>'receivingActorId',true)
      THEN RAISE EXCEPTION 'Recovery proof or amount is invalid' USING ERRCODE='23514'; END IF;
      SELECT c."movementEvidence"->'evidence'->>'namespaceId' INTO claim_namespace
        FROM public."SaleSettlementCommand" c WHERE c."movementAttemptId"=a.id AND c.operation='CLAIM_REFUND_RECOVERY';
      IF claim_namespace IS DISTINCT FROM p_evidence->>'namespaceId' THEN
        RAISE EXCEPTION 'Recovery proof does not match its reviewed namespace' USING ERRCODE='23514';
      END IF;
      IF claim_namespace IS NULL THEN
        IF a.method <> 'CASH' THEN RAISE EXCEPTION 'Bank recovery namespace is required' USING ERRCODE='23514'; END IF;
        claim_namespace := 'system-refund-cash';
        receipt := 'RC-' || a.id;
      ELSE
        receipt := p_evidence->>'reference';
      END IF;
      IF length(btrim(COALESCE(receipt,''))) NOT BETWEEN 1 AND 200 OR receipt<>btrim(receipt)
      THEN RAISE EXCEPTION 'Recovery reference is required' USING ERRCODE='23514'; END IF;
      reversal.id := gen_random_uuid()::text;
    END IF;
    a.version := a.version+1;
  END IF;

  INSERT INTO settlement_guard.cash_command_ticket VALUES (pg_current_xact_id(),pg_backend_pid(),r.id,a.id,command_id);
  IF p_operation='CLAIM_REFUND_RECOVERY' THEN
    INSERT INTO public."RefundMovementAttempt" (id,"settlementId","approvedRevisionId","refundId",direction,sequence,
      "exactAmount",method,"initiatedById","initiatedAt","responsibleAdminId")
    VALUES (a.id,p_parent,p_revision,r.id,'RECOVERY',a.sequence,amount,movement_method,p_actor,stamp,p_actor);
  ELSIF new_status IS NOT NULL THEN
    UPDATE public."RefundMovementAttempt" SET status=new_status,version=a.version,
      "followUpDueAt"=CASE WHEN new_status='UNCERTAIN' THEN settlement_guard.cash_follow_up(clock_timestamp()) END WHERE id=a.id;
    IF new_status='CONFIRMED' THEN
      INSERT INTO public."SaleRefundReversal" (id,"refundId",amount,reason,reference,"idempotencyKey",
        "reversedByUserId","approvedByUserId","reversedAt","movementAttemptId")
      VALUES (reversal.id,r.id,a."exactAmount",p_evidence->>'reason',receipt,p_key,
        p_evidence->>'receivingActorId',p_actor,moved_at,a.id);
      UPDATE public."SaleRefund" SET status=CASE WHEN recovered+a."exactAmount"=r.amount THEN 'REVERSED'::"SaleRefundStatus"
        ELSE 'PARTIALLY_REVERSED'::"SaleRefundStatus" END,"updatedAt"=stamp,version=version+1 WHERE id=r.id RETURNING * INTO r;
      IF incident.id IS NOT NULL THEN
        UPDATE public."RefundMovementIncident" SET status='RESOLVED',version=version+1 WHERE id=incident.id;
      END IF;
    END IF;
  END IF;
  result := jsonb_build_object('refundId',r.id,'refundVersion',r.version,'status',r.status,
    'attemptId',a.id,'attemptVersion',a.version,'reversalId',reversal.id,'clearanceId',clearance_id,'incidentId',incident.id,'replayed',false);
  INSERT INTO public."SaleSettlementCommand" (id,operation,"actorId","revisionId","expectedVersion","resultVersion",
    "idempotencyKey","payloadDigest","settlementId","targetRefundId","expectedRefundVersion","resultRefundVersion",
    "movementAttemptId","movementIncidentId","expectedMovementVersion","resultMovementVersion","movementEvidence")
  VALUES (command_id,p_operation,p_actor,p_revision,revision_version,revision_version,p_key,operation_digest,p_parent,r.id,
    p_refund_version,r.version,a.id,incident.id,p_attempt_version,a.version,jsonb_build_object('evidence',p_evidence,'result',result));
  IF receipt IS NOT NULL THEN
    IF claim_namespace='system-refund-cash' THEN
      INSERT INTO public."RefundReferenceNamespace" (id,kind,"issuerKey","scopeKey",active)
        VALUES ('system-refund-cash','SYSTEM_CASH','ISDC','SYSTEM',true) ON CONFLICT (id) DO NOTHING;
    END IF;
    INSERT INTO public."RefundMovementReference" (id,"attemptId","namespaceId","canonicalReference","originalReference","commandId")
      VALUES (gen_random_uuid()::text,a.id,claim_namespace,receipt,receipt,command_id);
  END IF;
  IF clearance_id IS NOT NULL THEN
    INSERT INTO public."RefundRecoveryClearance" (id,"refundId","reversalId","approvedById","approvedAt","commandId","evidenceLocator",reason)
    VALUES (clearance_id,r.id,reversal.id,p_actor,stamp,command_id,p_evidence->>'evidenceLocator',p_evidence->>'reason');
  END IF;
  INSERT INTO public."AuditLog" (id,"userId",action,"entityType","entityId","afterData")
    VALUES (gen_random_uuid()::text,p_actor,p_operation::text,'SaleRefund',r.id,
      jsonb_build_object('commandId',command_id,'attemptId',a.id,'reversalId',reversal.id,'clearanceId',clearance_id,'incidentId',incident.id));
  DELETE FROM settlement_guard.cash_command_ticket WHERE xid=pg_current_xact_id() AND pid=pg_backend_pid();
  RETURN result;
END
$$;

REVOKE EXECUTE ON FUNCTION settlement_guard.apply_refund_recovery(text,text,text,text,text,text,text,
  "SaleSettlementCommandType",integer,integer,text,integer,jsonb) FROM PUBLIC;

COMMIT;
