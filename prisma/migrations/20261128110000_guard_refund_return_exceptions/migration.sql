BEGIN;

CREATE FUNCTION settlement_guard.cash_return_item_review(p_sale text, p_cancel text, p_parent text, p_item text)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('resolved',(
    plans.bad = 0 AND plans.expected = received.quantity AND plans.retained = dispositions.retained
    AND received.bad = 0 AND received.quantity = dispositions.returned
    AND dispositions.bad = 0 AND i.quantity = dispositions.returned + dispositions.retained
  ),'unresolvedQuantity',greatest(0,i.quantity-least(received.quantity,dispositions.returned)-dispositions.retained))
  FROM public."SaleItem" i
  LEFT JOIN public."SaleReturn" rt ON rt."cancellationId" = p_cancel
  CROSS JOIN LATERAL (
    SELECT COALESCE(sum(quantity) FILTER (WHERE status = 'CONFIRMED' AND type = 'RETURN_EXPECTED'),0) AS expected,
      COALESCE(sum(quantity) FILTER (WHERE status = 'CONFIRMED' AND type = 'RETAINED_BY_CUSTOMER'),0) AS retained,
      count(*) FILTER (WHERE status = 'DRAFT' OR (status = 'CONFIRMED' AND type = 'MISSING_UNRESOLVED')) AS bad
    FROM public."SaleReturnPlanItem" p WHERE p."saleItemId" = i.id AND p."saleReturnId" = rt.id
  ) plans
  CROSS JOIN LATERAL (
    SELECT COALESCE(sum(ri.quantity),0) AS quantity,
      count(*) FILTER (WHERE r."finalizedAt" IS NULL OR ri.quantity <> (
        SELECT COALESCE(sum(ii.quantity),0) FROM public."SaleReturnInspectionItem" ii
        JOIN public."SaleReturnInspection" ins ON ins.id = ii."inspectionId"
        JOIN public."SaleReturnDisposition" d ON d."inspectionItemId" = ii.id AND d.quantity = ii.quantity
        WHERE ii."receiptItemId" = ri.id AND ins."finalizedAt" IS NOT NULL AND ins."saleReturnId" = rt.id
          AND d."saleReturnId" = rt.id AND d."saleItemId" = i.id AND (
            (ii.outcome = 'RESTOCKABLE' AND d.type = 'RETURNED_RESTOCKABLE' AND d."sourceIssueMovementId" IS NOT NULL)
            OR (ii.outcome = 'NOT_RESTOCKABLE' AND d.type = 'RETURNED_NOT_RESTOCKABLE'))
      )) AS bad
    FROM public."SaleReturnReceiptItem" ri JOIN public."SaleReturnReceipt" r ON r.id = ri."receiptId"
    WHERE ri."saleItemId" = i.id AND r."saleReturnId" = rt.id
  ) received
  CROSS JOIN LATERAL (
    SELECT COALESCE(sum(d.quantity) FILTER (WHERE d.type IN ('RETURNED_RESTOCKABLE','RETURNED_NOT_RESTOCKABLE')),0) AS returned,
      COALESCE(sum(d.quantity) FILTER (WHERE d.type = 'RETAINED_BY_CUSTOMER' AND p.id IS NOT NULL
        AND p.status = 'CONFIRMED' AND p.type = 'RETAINED_BY_CUSTOMER' AND p.quantity = d.quantity
        AND p."saleItemId" = i.id AND p."saleReturnId" = rt.id AND p."settlementId" = p_parent AND d."settlementId" = p_parent
        AND p."approvedAt" IS NOT NULL AND d."approvedAt" IS NOT NULL AND p."approvedByUserId" = d."approvedByUserId"),0) AS retained,
      count(*) FILTER (WHERE d.type = 'MISSING_UNRESOLVED') AS bad
    FROM public."SaleReturnDisposition" d LEFT JOIN public."SaleReturnPlanItem" p ON p.id = d."planItemId"
    WHERE d."saleItemId" = i.id AND d."saleReturnId" = rt.id
  ) dispositions
  WHERE i."saleId" = p_sale AND i.id = p_item
$$;

CREATE FUNCTION settlement_guard.refund_return_review(p_sale text, p_cancel text, p_parent text)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  WITH scoped_items AS (
    SELECT i.id, i.quantity, settlement_guard.cash_return_item_review(p_sale,p_cancel,p_parent,i.id) AS review
    FROM public."SaleItem" i
    JOIN public."SaleCancellation" c ON c."saleId" = i."saleId" AND c.id = p_cancel
    JOIN public."SaleCancellationSettlement" p ON p."cancellationId" = c.id AND p.id = p_parent
    WHERE i."saleId" = p_sale
  ), scoped_return AS (
    SELECT id FROM public."SaleReturn" WHERE "cancellationId" = p_cancel
  ), proof AS (
    SELECT jsonb_build_array(
      p_sale,p_cancel,p_parent,
      (SELECT jsonb_agg(jsonb_build_array(id,quantity) ORDER BY id) FROM scoped_items),
      (SELECT jsonb_agg(jsonb_build_array(x.id,x.status,x.type,x.quantity,x."saleItemId",x."approvedAt",
        x."approvedByUserId",x."settlementId",x."updatedAt") ORDER BY x.id)
       FROM public."SaleReturnPlanItem" x JOIN scoped_return t ON t.id=x."saleReturnId"),
      (SELECT jsonb_agg(jsonb_build_array(x.id,x.quantity,x."saleItemId",r.id,r."finalizedAt") ORDER BY x.id)
       FROM public."SaleReturnReceiptItem" x JOIN public."SaleReturnReceipt" r ON r.id=x."receiptId"
       JOIN scoped_return t ON t.id=r."saleReturnId"),
      (SELECT jsonb_agg(jsonb_build_array(x.id,x.quantity,x.outcome,x."receiptItemId",r.id,r."finalizedAt") ORDER BY x.id)
       FROM public."SaleReturnInspectionItem" x JOIN public."SaleReturnInspection" r ON r.id=x."inspectionId"
       JOIN scoped_return t ON t.id=r."saleReturnId"),
      (SELECT jsonb_agg(jsonb_build_array(x.id,x.type,x.quantity,x."saleItemId",x."inspectionItemId",x."planItemId",
        x."settlementId",x."approvedByUserId",x."approvedAt",x."sourceIssueMovementId",x."updatedAt") ORDER BY x.id)
       FROM public."SaleReturnDisposition" x JOIN scoped_return t ON t.id=x."saleReturnId")
    ) AS body
  )
  SELECT jsonb_build_object(
    'digest',encode(sha256(convert_to(proof.body::text,'UTF8')),'hex'),
    'unresolvedItems',COALESCE((
      SELECT jsonb_agg(jsonb_build_object('saleItemId',id,'unresolvedQuantity',review->'unresolvedQuantity') ORDER BY id)
      FROM scoped_items WHERE NOT (review->>'resolved')::boolean
    ),CASE WHEN NOT EXISTS (SELECT FROM scoped_items) THEN '[{"unavailableItemEvidence":true}]'::jsonb ELSE '[]'::jsonb END)
  ) FROM proof
$$;

REVOKE EXECUTE ON FUNCTION settlement_guard.refund_return_review(text,text,text) FROM PUBLIC;

ALTER TABLE "SaleSettlementCommand"
  DROP CONSTRAINT "SettlementCommand_identity_check",
  ADD CONSTRAINT "SettlementCommand_identity_check" CHECK ((
    btrim("idempotencyKey")<>'' AND "payloadDigest" ~ '^[0-9a-f]{64}$'
    AND CASE
      WHEN operation IN ('CLAIM_REFUND_EXECUTION','MARK_REFUND_MOVEMENT_UNCERTAIN',
        'VERIFY_REFUND_NO_MOVEMENT','CLOSE_FAILED_REFUND','CONFIRM_REFUND_DISBURSEMENT','OPEN_REFUND_INCIDENT','APPROVE_REFUND_RETURN_EXCEPTION') THEN
        "settlementId" IS NOT NULL AND "targetRefundId" IS NOT NULL
        AND "expectedVersion" > 0 AND "resultVersion" = "expectedVersion"
        AND "expectedRefundVersion" > 0 AND "resultRefundVersion" >= "expectedRefundVersion"
        AND "predecessorRevisionId" IS NULL AND "resultRefundId" IS NULL AND "recipientAuthorizationId" IS NULL
        AND "resultVerificationId" IS NULL AND jsonb_typeof("movementEvidence") = 'object'
        AND CASE WHEN operation = 'OPEN_REFUND_INCIDENT' THEN "movementIncidentId" IS NOT NULL
          WHEN operation = 'APPROVE_REFUND_RETURN_EXCEPTION' THEN "movementIncidentId" IS NULL
          ELSE "movementIncidentId" IS NULL AND "movementAttemptId" IS NOT NULL AND "resultMovementVersion" > 0 END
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
        IF TG_OP = 'INSERT' AND NEW."refundId" = permit.refund_id THEN
          PERFORM settlement_guard.touch_parent(NEW."settlementId"); RETURN NEW;
        END IF;
      WHEN 'RefundReturnException' THEN IF TG_OP = 'INSERT' AND NEW."refundId" = permit.refund_id
        AND NEW."commandId" = permit.command_id THEN RETURN NEW; END IF;
      WHEN 'RefundMovementReference' THEN IF TG_OP = 'INSERT' AND NEW."attemptId" = permit.attempt_id
        AND NEW."commandId" = permit.command_id THEN RETURN NEW; END IF;
      WHEN 'SaleSettlementCommand' THEN IF TG_OP = 'INSERT' AND NEW.id = permit.command_id
        AND NEW."targetRefundId" = permit.refund_id THEN RETURN NEW; END IF;
      WHEN 'RefundReferenceNamespace' THEN IF TG_OP = 'INSERT' AND NEW.id = 'system-refund-cash'
        AND NEW.kind = 'SYSTEM_CASH' THEN RETURN NEW; END IF;
      ELSE NULL;
    END CASE;
  END IF;
  RAISE EXCEPTION 'Refund execution writes require a guarded command' USING ERRCODE = '55000';
END
$$;

DROP TRIGGER "SettlementCommand_evidence_guard" ON "SaleSettlementCommand";
CREATE TRIGGER "SettlementCommand_evidence_guard" BEFORE INSERT ON "SaleSettlementCommand"
FOR EACH ROW WHEN (NEW.operation NOT IN ('CLAIM_REFUND_EXECUTION','MARK_REFUND_MOVEMENT_UNCERTAIN',
  'VERIFY_REFUND_NO_MOVEMENT','CLOSE_FAILED_REFUND','CONFIRM_REFUND_DISBURSEMENT','OPEN_REFUND_INCIDENT','APPROVE_REFUND_RETURN_EXCEPTION'))
EXECUTE FUNCTION settlement_guard.check_command();

CREATE OR REPLACE FUNCTION settlement_guard.apply_cash_refund(
  p_actor text, p_sale text, p_cancel text, p_parent text, p_revision text, p_refund text,
  p_key text, p_operation "SaleSettlementCommandType", p_revision_version integer, p_refund_version integer,
  p_attempt text, p_attempt_version integer, p_evidence jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  r public."SaleRefund"%ROWTYPE;
  revision public."SaleSettlementRevision"%ROWTYPE;
  attempt public."RefundMovementAttempt"%ROWTYPE;
  previous public."SaleSettlementCommand"%ROWTYPE;
  stamp timestamp := clock_timestamp() AT TIME ZONE 'UTC';
  movement_time timestamp;
  command_id text := gen_random_uuid()::text;
  next_status "RefundMovementAttemptStatus";
  receipt text;
  return_review jsonb;
  return_exception public."RefundReturnException"%ROWTYPE;
  exception_id text;
  next_sequence integer;
  incident_id text;
  intent text;
  result jsonb;
BEGIN
  IF NOT settlement_guard.active_actor(p_actor, true) OR p_key IS NULL OR length(p_key) NOT BETWEEN 1 AND 64
    OR p_operation IS NULL OR p_operation NOT IN ('CLAIM_REFUND_EXECUTION','MARK_REFUND_MOVEMENT_UNCERTAIN',
      'VERIFY_REFUND_NO_MOVEMENT','CLOSE_FAILED_REFUND','CONFIRM_REFUND_DISBURSEMENT','OPEN_REFUND_INCIDENT','APPROVE_REFUND_RETURN_EXCEPTION')
    OR jsonb_typeof(p_evidence) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'Invalid cash refund command' USING ERRCODE = '23514';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('sale-lifecycle'),hashtext(p_sale));
  PERFORM FROM public."SaleCancellationSettlement" p JOIN public."SaleCancellation" c ON c.id = p."cancellationId"
    WHERE p.id = p_parent AND c.id = p_cancel AND c."saleId" = p_sale FOR UPDATE OF p;
  IF NOT FOUND THEN RAISE EXCEPTION 'Refund scope does not exist' USING ERRCODE = '23514'; END IF;
  SELECT * INTO STRICT revision FROM public."SaleSettlementRevision" WHERE id = p_revision AND "settlementId" = p_parent FOR UPDATE;
  SELECT * INTO STRICT r FROM public."SaleRefund" WHERE id = p_refund AND "settlementId" = p_parent
    AND "approvedRevisionId" = p_revision AND method = 'CASH' AND version IS NOT NULL FOR UPDATE;
  intent := encode(sha256(convert_to(jsonb_build_array(p_actor,p_sale,p_cancel,p_parent,p_revision,p_refund,
    p_operation,p_revision_version,p_refund_version,p_attempt,p_attempt_version,p_evidence)::text, 'UTF8')), 'hex');
  SELECT * INTO previous FROM public."SaleSettlementCommand" WHERE "idempotencyKey" = p_key;
  IF FOUND THEN
    IF previous."actorId" IS DISTINCT FROM p_actor OR previous."payloadDigest" IS DISTINCT FROM intent THEN
      RAISE EXCEPTION 'Refund command key conflict' USING ERRCODE = '23505';
    END IF;
    RETURN (previous."movementEvidence"->'result') || '{"replayed":true}'::jsonb;
  END IF;
  IF r.version IS DISTINCT FROM p_refund_version OR revision.version IS DISTINCT FROM p_revision_version THEN
    RAISE EXCEPTION 'Stale refund version' USING ERRCODE = '23514';
  END IF;
  SELECT * INTO attempt FROM public."RefundMovementAttempt" WHERE "refundId" = r.id AND direction = 'FORWARD'
    ORDER BY sequence DESC LIMIT 1 FOR UPDATE;
  IF (attempt.id, attempt.version) IS DISTINCT FROM (p_attempt,p_attempt_version) THEN
    RAISE EXCEPTION 'Stale refund movement attempt' USING ERRCODE = '23514';
  END IF;
  stamp := clock_timestamp() AT TIME ZONE 'UTC';

  IF p_operation IN ('CLAIM_REFUND_EXECUTION','APPROVE_REFUND_RETURN_EXCEPTION') THEN
    PERFORM settlement_guard.assert_planning(p_parent,p_revision);
    PERFORM settlement_guard.assert_amendment_snapshot(revision);
    IF NOT ((r.status = 'PLANNED' AND attempt.id IS NULL) OR
       (r.status = 'INITIATED' AND attempt.status = 'VERIFIED_NO_MOVEMENT' AND attempt.id IS NOT NULL))
      OR EXISTS (SELECT FROM public."RefundMovementIncident" i WHERE i."settlementId" = p_parent
        AND i.status <> 'RESOLVED' AND (i."blockScope" = 'SETTLEMENT' OR i."refundId" = r.id))
    THEN RAISE EXCEPTION 'Refund cannot be claimed' USING ERRCODE = '23514'; END IF;
    next_sequence := COALESCE(attempt.sequence,0) + 1;
    IF p_operation = 'APPROVE_REFUND_RETURN_EXCEPTION' OR NOT settlement_guard.cash_returns_resolved(p_sale,p_cancel,p_parent) THEN
      return_review := settlement_guard.refund_return_review(p_sale,p_cancel,p_parent);
      IF p_operation = 'APPROVE_REFUND_RETURN_EXCEPTION' THEN
        IF return_review->'unresolvedItems' = '[]'::jsonb
          OR p_evidence->>'reviewDigest' IS DISTINCT FROM return_review->>'digest'
          OR length(btrim(COALESCE(p_evidence->>'reason',''))) NOT BETWEEN 1 AND 2000
          OR length(btrim(COALESCE(p_evidence->>'evidenceLocator',''))) NOT BETWEEN 1 AND 200
        THEN RAISE EXCEPTION 'Current unresolved return evidence is required' USING ERRCODE = '23514'; END IF;
        exception_id := gen_random_uuid()::text;
      ELSE
        SELECT * INTO return_exception FROM public."RefundReturnException"
        WHERE "refundId" = r.id AND "forwardSequence" = next_sequence
        ORDER BY "approvedAt" DESC,id DESC LIMIT 1 FOR UPDATE;
        IF return_exception.id IS NULL OR return_exception.id IS DISTINCT FROM p_evidence->>'returnExceptionId'
          OR return_exception."approvedRevisionId" IS DISTINCT FROM p_revision
          OR return_exception."scopeDigest" IS DISTINCT FROM return_review->>'digest'
          OR return_exception."unresolvedItemEvidence" IS DISTINCT FROM return_review->'unresolvedItems'
          OR EXISTS (SELECT FROM public."RefundMovementAttempt" a WHERE a."returnExceptionId" = return_exception.id)
        THEN RAISE EXCEPTION 'Refund requires a current reviewed return exception' USING ERRCODE = '23514'; END IF;
        exception_id := return_exception.id;
      END IF;
    ELSIF p_evidence ? 'returnExceptionId' THEN
      RAISE EXCEPTION 'Return exception is no longer applicable' USING ERRCODE = '23514';
    END IF;
    IF p_operation = 'CLAIM_REFUND_EXECUTION' THEN
      attempt.id := gen_random_uuid()::text;
      attempt.sequence := next_sequence;
      attempt.version := 1;
    END IF;
  ELSIF p_operation = 'OPEN_REFUND_INCIDENT' THEN
    IF nullif(btrim(p_evidence->>'facts'),'') IS NULL OR nullif(btrim(p_evidence->>'evidenceLocator'),'') IS NULL
      OR p_evidence->>'kind' IS NULL
    THEN RAISE EXCEPTION 'Observed facts and evidence are required' USING ERRCODE = '23514'; END IF;
    incident_id := gen_random_uuid()::text;
  ELSE
    IF r.status <> 'INITIATED' OR attempt.id IS NULL THEN
      RAISE EXCEPTION 'An initiated refund attempt is required' USING ERRCODE = '23514';
    END IF;
    IF nullif(btrim(p_evidence->>'evidenceLocator'),'') IS NULL OR nullif(btrim(p_evidence->>'reason'),'') IS NULL THEN
      RAISE EXCEPTION 'Movement evidence and reason are required' USING ERRCODE = '23514';
    END IF;
    IF p_operation = 'CLOSE_FAILED_REFUND' THEN
      IF attempt.status <> 'VERIFIED_NO_MOVEMENT' OR EXISTS (
        SELECT FROM public."RefundMovementIncident" i WHERE i."settlementId" = p_parent AND i.status <> 'RESOLVED'
          AND (i."blockScope" = 'SETTLEMENT' OR i."refundId" = r.id)
      ) THEN RAISE EXCEPTION 'Definitive no-movement closure is unavailable' USING ERRCODE = '23514'; END IF;
    ELSE
      IF attempt.status NOT IN ('OPEN','UNCERTAIN') THEN
        RAISE EXCEPTION 'Attempt no longer accepts movement evidence' USING ERRCODE = '23514';
      END IF;
      next_status := CASE p_operation WHEN 'MARK_REFUND_MOVEMENT_UNCERTAIN' THEN 'UNCERTAIN'
        WHEN 'VERIFY_REFUND_NO_MOVEMENT' THEN 'VERIFIED_NO_MOVEMENT' ELSE 'CONFIRMED' END;
      IF next_status = 'VERIFIED_NO_MOVEMENT' AND EXISTS (
        SELECT FROM public."RefundMovementIncident" i WHERE i."settlementId" = p_parent AND i.status <> 'RESOLVED'
          AND (i."blockScope" = 'SETTLEMENT' OR i."refundId" = r.id)
      ) THEN RAISE EXCEPTION 'Disputed movement requires incident reconciliation' USING ERRCODE = '23514'; END IF;
      IF next_status = 'CONFIRMED' THEN
        movement_time := (p_evidence->>'movedAt')::timestamptz AT TIME ZONE 'UTC';
        IF (p_evidence->>'amount') IS DISTINCT FROM r.amount::text OR movement_time IS NULL
          OR movement_time < attempt."initiatedAt" OR movement_time > stamp
          OR (p_evidence->>'recipient') IS DISTINCT FROM r.recipient
          OR NOT settlement_guard.active_actor(p_evidence->>'handoverActorId',true)
          OR EXISTS (SELECT FROM public."RefundMovementIncident" i WHERE i."settlementId" = p_parent
            AND i.status <> 'RESOLVED' AND (i."blockScope" = 'SETTLEMENT' OR i."refundId" = r.id))
        THEN RAISE EXCEPTION 'Cash confirmation terms are invalid or disputed' USING ERRCODE = '23514'; END IF;
        receipt := 'RF-' || attempt.id;
      END IF;
      attempt.version := attempt.version + 1;
    END IF;
  END IF;

  INSERT INTO settlement_guard.cash_command_ticket VALUES (pg_current_xact_id(),pg_backend_pid(),r.id,attempt.id,command_id);
  IF p_operation = 'CLAIM_REFUND_EXECUTION' THEN
    INSERT INTO public."RefundMovementAttempt" (id,"settlementId","approvedRevisionId","refundId",direction,sequence,
      "exactAmount",method,"initiatedById","initiatedAt","responsibleAdminId","returnExceptionId")
    VALUES (attempt.id,p_parent,p_revision,r.id,'FORWARD',attempt.sequence,r.amount,'CASH',p_actor,stamp,p_actor, exception_id);
    IF r.status = 'PLANNED' THEN
      UPDATE public."SaleRefund" SET status = 'INITIATED',"initiatedAt" = stamp,"updatedAt" = stamp,version = version + 1
      WHERE id = r.id RETURNING * INTO r;
    END IF;
  ELSIF p_operation = 'APPROVE_REFUND_RETURN_EXCEPTION' THEN
    NULL; -- Insert immutable evidence after its command row.
  ELSIF p_operation = 'OPEN_REFUND_INCIDENT' THEN
    INSERT INTO public."RefundMovementIncident" (id,"settlementId","approvedRevisionId","refundId","relatedAttemptId",
      kind,"blockScope","responsibleAdminId","followUpDueAt")
    VALUES (incident_id,p_parent,p_revision,r.id,attempt.id,(p_evidence->>'kind')::"RefundMovementIncidentKind",
      'SETTLEMENT',p_actor,settlement_guard.cash_follow_up(clock_timestamp()));
  ELSIF next_status IS NOT NULL THEN
    UPDATE public."RefundMovementAttempt" SET status = next_status,version = attempt.version,
      "followUpDueAt" = CASE WHEN next_status = 'UNCERTAIN' THEN settlement_guard.cash_follow_up(clock_timestamp()) ELSE NULL END
    WHERE id = attempt.id;
    IF next_status = 'CONFIRMED' THEN
      UPDATE public."SaleRefund" SET status = 'PAID',"paidAt" = movement_time,"confirmedByUserId" = p_actor,
        reference = receipt,"updatedAt" = stamp,version = version + 1 WHERE id = r.id RETURNING * INTO r;
    END IF;
  ELSE
    UPDATE public."SaleRefund" SET status = 'FAILED',"failedAt" = stamp,"failureReason" = p_evidence->>'reason',
      "updatedAt" = stamp, version = version + 1 WHERE id = r.id RETURNING * INTO r;
  END IF;

  result := jsonb_build_object('refundId',r.id,'refundVersion',r.version,'status',r.status,
    'attemptId',attempt.id,'attemptVersion',attempt.version,'incidentId',incident_id,'returnExceptionId',exception_id,
    'receipt',CASE WHEN attempt.id IS NOT NULL THEN 'RF-' || attempt.id END,'replayed',false);
  INSERT INTO public."SaleSettlementCommand" (id, operation,"actorId","revisionId","expectedVersion","resultVersion",
    "idempotencyKey","payloadDigest","settlementId","targetRefundId","expectedRefundVersion","resultRefundVersion",
    "movementAttemptId","movementIncidentId","expectedMovementVersion","resultMovementVersion","movementEvidence")
  VALUES (command_id,p_operation,p_actor,p_revision,revision.version,revision.version,p_key,intent,p_parent,r.id,
    p_refund_version,r.version,attempt.id,incident_id,p_attempt_version,attempt.version,
    jsonb_build_object('evidence',p_evidence,'result',result));
  IF p_operation = 'APPROVE_REFUND_RETURN_EXCEPTION' THEN
    INSERT INTO public."RefundReturnException" (id,"settlementId","approvedRevisionId","refundId","forwardSequence",
      "scopeDigest","unresolvedItemEvidence",reason,"evidenceLocator","approvedById","approvedAt","commandId")
    VALUES (exception_id,p_parent,p_revision,r.id,next_sequence,return_review->>'digest',return_review->'unresolvedItems',
      p_evidence->>'reason',p_evidence->>'evidenceLocator',p_actor,
      greatest(date_trunc('milliseconds',stamp),COALESCE((SELECT max("approvedAt") + interval '1 millisecond'
        FROM public."RefundReturnException" WHERE "refundId" = r.id AND "forwardSequence" = next_sequence),stamp)),command_id);
  END IF;
  IF receipt IS NOT NULL THEN
    INSERT INTO public."RefundReferenceNamespace" (id,kind,"issuerKey","scopeKey",active)
      VALUES ('system-refund-cash','SYSTEM_CASH','ISDC','SYSTEM',true) ON CONFLICT (id) DO NOTHING;
    INSERT INTO public."RefundMovementReference" (id,"attemptId","namespaceId","canonicalReference","originalReference","commandId")
      VALUES (gen_random_uuid()::text,attempt.id,'system-refund-cash',receipt,receipt,command_id);
  END IF;
  INSERT INTO public."AuditLog" (id,"userId",action,"entityType","entityId","afterData")
  VALUES (gen_random_uuid()::text,p_actor,p_operation::text,'SaleRefund',r.id,
    jsonb_build_object('commandId',command_id,'settlementId',p_parent,'attemptId',attempt.id,'incidentId',incident_id,
      'refundVersion',r.version,'returnExceptionId',exception_id,'sameAdmin',attempt."initiatedById" = p_actor));
  DELETE FROM settlement_guard.cash_command_ticket WHERE xid = pg_current_xact_id() AND pid = pg_backend_pid();
  RETURN result;
END
$$;

REVOKE EXECUTE ON FUNCTION settlement_guard.cash_return_item_review(text,text,text,text) FROM PUBLIC;

COMMIT;
