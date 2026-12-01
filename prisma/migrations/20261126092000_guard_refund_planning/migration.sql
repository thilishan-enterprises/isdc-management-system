BEGIN;

ALTER TABLE "SaleRefund" ADD COLUMN "authorizedPlanIntentId" VARCHAR(100);

-- A transaction/backend-specific ticket can only be written from the trusted
-- financial trigger path. Ordinary DML cannot mint tickets or set epochs.
CREATE SCHEMA settlement_guard;
REVOKE ALL ON SCHEMA settlement_guard FROM PUBLIC;
CREATE TABLE settlement_guard.epoch_ticket (
  transaction_id xid8 NOT NULL,
  backend_pid integer NOT NULL,
  settlement_id text NOT NULL,
  expected_epoch bigint NOT NULL,
  PRIMARY KEY (transaction_id, backend_pid, settlement_id)
);
REVOKE ALL ON settlement_guard.epoch_ticket FROM PUBLIC;

CREATE FUNCTION settlement_guard.guard_ticket() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF pg_trigger_depth() < 2 OR TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'Reservation epoch tickets are internal' USING ERRCODE='55000';
  END IF;
  RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END;
END $$;
CREATE TRIGGER epoch_ticket_internal BEFORE INSERT OR UPDATE OR DELETE ON settlement_guard.epoch_ticket
FOR EACH ROW EXECUTE FUNCTION settlement_guard.guard_ticket();

CREATE FUNCTION settlement_guard.guard_epoch() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_OP='INSERT' THEN
    IF NEW."reservationEpoch" <> 0 THEN RAISE EXCEPTION 'Invalid initial reservation epoch' USING ERRCODE='23514'; END IF;
  ELSIF NEW."reservationEpoch" IS DISTINCT FROM OLD."reservationEpoch" AND (
    NEW."reservationEpoch"::numeric <> OLD."reservationEpoch"::numeric + 1 OR NOT EXISTS (
      SELECT 1 FROM settlement_guard.epoch_ticket
      WHERE transaction_id=pg_current_xact_id() AND backend_pid=pg_backend_pid()
        AND settlement_id=OLD.id AND expected_epoch=OLD."reservationEpoch"
    )
  ) THEN
    RAISE EXCEPTION 'Reservation epoch changes are internal' USING ERRCODE='55000';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "Settlement_reservation_epoch_guard" BEFORE INSERT OR UPDATE OF "reservationEpoch"
ON "SaleCancellationSettlement" FOR EACH ROW EXECUTE FUNCTION settlement_guard.guard_epoch();

CREATE FUNCTION settlement_guard.touch_parent(parent_id text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE current_epoch bigint; sale_id text;
BEGIN
  IF pg_trigger_depth() = 0 THEN RAISE EXCEPTION 'Reservation epoch changes are internal' USING ERRCODE='55000'; END IF;
  SELECT c."saleId" INTO STRICT sale_id FROM "SaleCancellationSettlement" p
  JOIN "SaleCancellation" c ON c.id=p."cancellationId" WHERE p.id=parent_id;
  PERFORM pg_advisory_xact_lock(hashtext('sale-lifecycle'),hashtext(sale_id));
  SELECT "reservationEpoch" INTO STRICT current_epoch FROM "SaleCancellationSettlement" WHERE id=parent_id FOR UPDATE;
  INSERT INTO settlement_guard.epoch_ticket VALUES (pg_current_xact_id(),pg_backend_pid(),parent_id,current_epoch);
  UPDATE "SaleCancellationSettlement" SET "reservationEpoch"=current_epoch+1 WHERE id=parent_id;
  DELETE FROM settlement_guard.epoch_ticket WHERE transaction_id=pg_current_xact_id()
    AND backend_pid=pg_backend_pid() AND settlement_id=parent_id;
END $$;

CREATE FUNCTION settlement_guard.active_actor(actor text, admin_only boolean) RETURNS boolean LANGUAGE sql STABLE
SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM "User" u LEFT JOIN "Employee" e ON e.id=u."employeeId"
    WHERE u.id=actor AND u."isActive" AND (u."employeeId" IS NULL OR e."isActive")
    AND (u.role='ADMIN' OR (NOT admin_only AND u.role='STAFF')))
$$;

-- Ownership, accounting and execution are evaluated independently so an
-- unsupported historical parent can still be read and diagnosed.
CREATE FUNCTION settlement_guard.refund_evidence(parent_id text)
RETURNS TABLE (disbursed numeric, reversed numeric, reserved numeric, invalid boolean, executed boolean, legacy boolean)
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  WITH evidence AS (
    SELECT r.*, COALESCE(v.amount,0) AS reversal_total, COALESCE(v.count,0) AS reversal_count
    FROM "SaleRefund" r LEFT JOIN LATERAL (
      SELECT SUM(amount) AS amount, count(*) AS count FROM "SaleRefundReversal" WHERE "refundId"=r.id
    ) v ON true WHERE r."settlementId"=parent_id
  )
  SELECT
    COALESCE(SUM(amount) FILTER (WHERE status IN ('PAID','PARTIALLY_REVERSED','REVERSED')),0),
    COALESCE(SUM(reversal_total),0),
    COALESCE(SUM(amount) FILTER (WHERE status IN ('PLANNED','INITIATED')),0),
    COALESCE(bool_or(NOT ((
      CASE status
        WHEN 'PLANNED' THEN "initiatedAt" IS NULL AND "paidAt" IS NULL AND "confirmedByUserId" IS NULL
          AND "failedAt" IS NULL AND "failureReason" IS NULL AND reversal_count=0
        WHEN 'INITIATED' THEN "initiatedAt" IS NOT NULL AND "paidAt" IS NULL AND "confirmedByUserId" IS NULL
          AND "failedAt" IS NULL AND "failureReason" IS NULL AND reversal_count=0
        WHEN 'FAILED' THEN "initiatedAt" IS NOT NULL AND "failedAt">="initiatedAt" AND btrim(COALESCE("failureReason",'')) <> ''
          AND "paidAt" IS NULL AND "confirmedByUserId" IS NULL AND reversal_count=0
        WHEN 'WITHDRAWN' THEN "terminalAt" IS NOT NULL AND "terminalByUserId" IS NOT NULL AND btrim(COALESCE("terminalReason",'')) <> ''
          AND "initiatedAt" IS NULL AND "paidAt" IS NULL AND "confirmedByUserId" IS NULL
          AND "failedAt" IS NULL AND "failureReason" IS NULL AND reversal_count=0
        WHEN 'SUPERSEDED' THEN "terminalAt" IS NOT NULL AND "terminalByUserId" IS NOT NULL AND btrim(COALESCE("terminalReason",'')) <> ''
          AND "initiatedAt" IS NULL AND "paidAt" IS NULL AND "confirmedByUserId" IS NULL
          AND "failedAt" IS NULL AND "failureReason" IS NULL AND reversal_count=0
        ELSE "initiatedAt" IS NOT NULL AND "paidAt">="initiatedAt" AND "confirmedByUserId" IS NOT NULL
          AND "failedAt" IS NULL AND "failureReason" IS NULL AND CASE status
            WHEN 'PAID' THEN reversal_count=0
            WHEN 'PARTIALLY_REVERSED' THEN reversal_total>0 AND reversal_total<amount
            WHEN 'REVERSED' THEN reversal_total=amount
            ELSE false END
      END
    ) IS TRUE)),false),
    COALESCE(bool_or(status NOT IN ('PLANNED','WITHDRAWN','SUPERSEDED') OR "initiatedAt" IS NOT NULL
      OR "paidAt" IS NOT NULL OR "confirmedByUserId" IS NOT NULL OR "failedAt" IS NOT NULL
      OR "failureReason" IS NOT NULL OR reversal_count>0),false),
    COALESCE(bool_or("approvedRevisionId" IS NULL),false)
  FROM evidence
$$;

CREATE FUNCTION settlement_guard.assert_capacity(parent_id text, obligation numeric) RETURNS void LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE evidence record;
BEGIN
  SELECT * INTO evidence FROM settlement_guard.refund_evidence(parent_id);
  IF obligation::text='NaN' OR obligation<0 OR evidence.invalid OR evidence.legacy OR evidence.disbursed-evidence.reversed < 0
    OR evidence.disbursed-evidence.reversed+evidence.reserved > obligation THEN
    RAISE EXCEPTION 'Refund evidence is unsupported or exceeds the approved obligation'
      USING ERRCODE='23514', CONSTRAINT='Settlement_refund_capacity';
  END IF;
END $$;

CREATE FUNCTION settlement_guard.assert_planning(parent_id text, revision_id text, allow_open_amendment boolean DEFAULT false)
RETURNS void LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "SaleCancellationSettlement" p JOIN "SaleCancellation" c ON c.id=p."cancellationId"
    JOIN "Sale" s ON s.id=c."saleId"
    JOIN "SaleSettlementRevision" r ON r.id=p."currentApprovedRevisionId" AND r."settlementId"=p.id
    WHERE p.id=parent_id AND r.id=revision_id AND r.status='APPROVED'
      AND p.status='DRAFT' AND c.status='SETTLEMENT_PENDING' AND s.status IN ('ACTIVE','PAID')
  ) OR (NOT allow_open_amendment AND EXISTS (SELECT 1 FROM "SaleSettlementRevision"
     WHERE "settlementId"=parent_id AND status='DRAFT' AND "revisionNumber">1))
  OR EXISTS (SELECT 1 FROM settlement_guard.refund_evidence(parent_id) WHERE invalid OR legacy) THEN
    RAISE EXCEPTION 'Settlement is not eligible for refund planning' USING ERRCODE='23514', CONSTRAINT='Settlement_refund_planning_eligibility';
  END IF;
END $$;

-- Version 1 canonical intent: UTF-8 JSON array with no separator whitespace.
-- The amount is a JSON string with exactly two decimal places.
CREATE FUNCTION settlement_guard.intent_digest(a "SaleRefundRecipientAuthorization") RETURNS text LANGUAGE sql IMMUTABLE
SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT encode(sha256(convert_to(format('[1,%s,%s,%s,%s,%s,%s]',
    to_json(a."settlementId"),to_json(a."approvedRevisionId"),to_json(a.amount::text),
    to_json(a.method::text),to_json(a.recipient),to_json(a."planIntentId")), 'UTF8')), 'hex')
$$;

CREATE FUNCTION settlement_guard.guard_authorization() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'Recipient authorization is immutable' USING ERRCODE='55000'; END IF;
  PERFORM settlement_guard.touch_parent(NEW."settlementId");
  PERFORM settlement_guard.assert_planning(NEW."settlementId",NEW."approvedRevisionId");
  IF NOT settlement_guard.active_actor(NEW."authorizedByUserId",true) OR NEW."intentVersion"<>1
    OR NEW.amount::text='NaN' OR NEW.amount<=0
    OR NEW."intentDigest"<>settlement_guard.intent_digest(NEW)
    OR NEW."authorizedAt">clock_timestamp() THEN
    RAISE EXCEPTION 'Invalid refund recipient authorization' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "RefundRecipientAuthorization_guard" BEFORE INSERT OR UPDATE OR DELETE ON "SaleRefundRecipientAuthorization"
FOR EACH ROW EXECUTE FUNCTION settlement_guard.guard_authorization();

CREATE FUNCTION settlement_guard.guard_refund() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  customer_name text; snapshot_name text; auth_record "SaleRefundRecipientAuthorization"%ROWTYPE;
  predecessor "SaleRefund"%ROWTYPE; obligation numeric;
BEGIN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Refund evidence cannot be deleted' USING ERRCODE='55000'; END IF;
  IF NEW."approvedRevisionId" IS NULL OR (TG_OP='UPDATE' AND OLD."approvedRevisionId" IS NULL) THEN
    RAISE EXCEPTION 'Unversioned refund history cannot be written' USING ERRCODE='55000';
  END IF;
  IF TG_OP='UPDATE' AND (
    OLD.status<>'PLANNED' OR NEW.status NOT IN ('WITHDRAWN','SUPERSEDED') OR NEW.version<>OLD.version+1
    OR (to_jsonb(NEW)-ARRAY['status','version','terminalByUserId','terminalAt','terminalReason','supersededByRevisionId','updatedAt'])
       IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['status','version','terminalByUserId','terminalAt','terminalReason','supersededByRevisionId','updatedAt'])
  ) THEN RAISE EXCEPTION 'Invalid or immutable refund history transition' USING ERRCODE='55000'; END IF;

  PERFORM settlement_guard.touch_parent(NEW."settlementId");
  -- Amendment supersession is allowed only while the named current draft is open.
  PERFORM settlement_guard.assert_planning(NEW."settlementId",NEW."approvedRevisionId",NEW."supersededByRevisionId" IS NOT NULL);
  IF NEW."initiatedAt" IS NOT NULL OR NEW."paidAt" IS NOT NULL OR NEW."confirmedByUserId" IS NOT NULL
    OR NEW."failedAt" IS NOT NULL OR NEW."failureReason" IS NOT NULL OR NEW.reference IS NOT NULL THEN
    RAISE EXCEPTION 'Execution evidence is unavailable for unused plans' USING ERRCODE='23514';
  END IF;

  IF TG_OP='INSERT' THEN
    IF NEW.status<>'PLANNED' OR NEW.version IS DISTINCT FROM 1 OR NEW."plannedAt">clock_timestamp()
      OR NEW.amount::text='NaN' OR NEW.amount<=0
      OR NOT settlement_guard.active_actor(NEW."requestedByUserId",false) THEN
      RAISE EXCEPTION 'Invalid initial refund plan evidence' USING ERRCODE='23514';
    END IF;
    SELECT "grossReceived"-"approvedRetainedAmount" INTO STRICT obligation
    FROM "SaleCancellationSettlement" WHERE id=NEW."settlementId";
    PERFORM settlement_guard.assert_capacity(NEW."settlementId",obligation-NEW.amount);
    SELECT customer."fullName",snapshot."fullName" INTO customer_name,snapshot_name
    FROM "SaleCancellationSettlement" p JOIN "SaleCancellation" c ON c.id=p."cancellationId"
    JOIN "Sale" s ON s.id=c."saleId" JOIN "Customer" customer ON customer.id=s."customerId"
    LEFT JOIN "SaleCustomerSnapshot" snapshot ON snapshot."saleId"=s.id WHERE p.id=NEW."settlementId";
    CASE NEW."recipientBasis"
      WHEN 'SALE_CUSTOMER_SNAPSHOT' THEN
        IF snapshot_name IS NULL OR btrim(snapshot_name)='' OR NEW.recipient IS DISTINCT FROM snapshot_name THEN
          RAISE EXCEPTION 'Refund recipient does not match the sale snapshot' USING ERRCODE='23514'; END IF;
      WHEN 'LINKED_CUSTOMER_CURRENT' THEN
        IF btrim(COALESCE(snapshot_name,''))<>'' OR NEW.recipient IS DISTINCT FROM customer_name THEN
          RAISE EXCEPTION 'Refund recipient does not match the linked customer fallback' USING ERRCODE='23514'; END IF;
      WHEN 'AUTHORIZED_ALTERNATIVE' THEN
        SELECT * INTO auth_record FROM "SaleRefundRecipientAuthorization" WHERE id=NEW."recipientAuthorizationId";
        IF NOT FOUND OR (auth_record."settlementId",auth_record."approvedRevisionId",auth_record.amount,auth_record.method,
          auth_record.recipient,auth_record."planIntentId") IS DISTINCT FROM
          (NEW."settlementId",NEW."approvedRevisionId",NEW.amount,NEW.method,NEW.recipient,NEW."authorizedPlanIntentId") THEN
          RAISE EXCEPTION 'Refund plan does not match recipient authorization' USING ERRCODE='23514'; END IF;
      ELSE RAISE EXCEPTION 'Refund recipient provenance is required' USING ERRCODE='23514';
    END CASE;
    IF NEW."replacesRefundId" IS NOT NULL THEN
      SELECT * INTO predecessor FROM "SaleRefund" WHERE id=NEW."replacesRefundId";
      IF NOT FOUND OR predecessor.status<>'SUPERSEDED' OR predecessor."supersededByRevisionId" IS NOT NULL
        OR predecessor."terminalByUserId" IS DISTINCT FROM NEW."requestedByUserId" THEN
        RAISE EXCEPTION 'Replacement requires a superseded unused predecessor' USING ERRCODE='23514';
      END IF;
    END IF;
  ELSE
    IF NOT settlement_guard.active_actor(NEW."terminalByUserId",true)
      OR NEW."terminalAt"<OLD."plannedAt" OR NEW."terminalAt">clock_timestamp() THEN
      RAISE EXCEPTION 'Invalid terminal refund actor or timestamp' USING ERRCODE='23514';
    END IF;
    IF NEW."supersededByRevisionId" IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM "SaleSettlementRevision" WHERE id=NEW."supersededByRevisionId"
      AND "settlementId"=NEW."settlementId" AND "predecessorId"=OLD."approvedRevisionId" AND status='DRAFT'
    ) THEN RAISE EXCEPTION 'Supersession requires the open amendment' USING ERRCODE='23514'; END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "SaleRefund_lifecycle_guard" BEFORE INSERT OR UPDATE OR DELETE ON "SaleRefund"
FOR EACH ROW EXECUTE FUNCTION settlement_guard.guard_refund();

-- Existing reversal rows remain immutable. With execution out of scope, a
-- reversal insert cannot acquire a refund-first lock or create new cash history.
CREATE OR REPLACE FUNCTION validate_sale_refund_reversal() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'New refund reversals are not enabled' USING ERRCODE='55000';
END $$;

CREATE FUNCTION settlement_guard.assert_amendment_snapshot(r "SaleSettlementRevision") RETURNS void LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE sale_id text; advance numeric; posted numeric; payments text; canonical text; invalid boolean;
BEGIN
  SELECT s.id,s."advancePayment" INTO STRICT sale_id,advance
  FROM "SaleCancellationSettlement" p JOIN "SaleCancellation" c ON c.id=p."cancellationId"
  JOIN "Sale" s ON s.id=c."saleId" WHERE p.id=r."settlementId";
  SELECT COALESCE(SUM(amount),0),COALESCE(string_agg(
    format('{"id":%s,"amount":%s}',to_json(id),to_json(amount::text)),',' ORDER BY id COLLATE "C"),''),
    COALESCE(bool_or(amount<0),false)
  INTO posted,payments,invalid FROM "Payment" WHERE "saleId"=sale_id AND status='POSTED';
  canonical:=format('{"version":1,"saleId":%s,"advance":%s,"payments":[%s]}',
    to_json(sale_id),to_json(advance::text),payments);
  IF invalid OR (r."advanceSnapshot",r."postedSnapshot",r."grossSnapshot",r."financialEvidence",r."financialDigest")
    IS DISTINCT FROM (advance,posted,advance+posted,canonical::jsonb,encode(sha256(convert_to(canonical,'UTF8')),'hex')) THEN
    RAISE EXCEPTION 'Amendment financial snapshot is stale or invalid' USING ERRCODE='23514';
  END IF;
END $$;

CREATE FUNCTION settlement_guard.guard_amendment() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE proposal_digest text; sale_id text; cancellation_id text;
BEGIN
  IF NEW."revisionNumber"=1 THEN RETURN NEW; END IF;
  PERFORM settlement_guard.touch_parent(NEW."settlementId");
  -- The existing partial unique index remains authoritative for duplicate drafts.
  PERFORM settlement_guard.assert_planning(NEW."settlementId",NEW."predecessorId",true);
  IF EXISTS (SELECT 1 FROM settlement_guard.refund_evidence(NEW."settlementId") WHERE executed)
    THEN RAISE EXCEPTION 'Refund execution or ambiguous history prevents amendment' USING ERRCODE='23514'; END IF;
  IF TG_OP='INSERT' THEN
    IF NOT settlement_guard.active_actor(NEW."amendmentRequestedById",true) OR NEW."amendmentRequestedAt">clock_timestamp()
      OR NEW."proposedRetainedAmount"<>0 OR NEW."proposedReason" IS NOT NULL OR NEW."proposedReference" IS NOT NULL
      OR NEW."capturedById" IS DISTINCT FROM NEW."amendmentRequestedById"
      OR NEW."proposedById" IS DISTINCT FROM NEW."amendmentRequestedById" THEN
      RAISE EXCEPTION 'Invalid amendment opening evidence' USING ERRCODE='23514';
    END IF;
    PERFORM settlement_guard.assert_amendment_snapshot(NEW);
  ELSIF NEW.status='DISCARDED' THEN
    IF NOT settlement_guard.active_actor(NEW."discardedById",true) OR NEW."discardedAt">clock_timestamp()
      THEN RAISE EXCEPTION 'Invalid amendment discard evidence' USING ERRCODE='23514'; END IF;
  ELSIF NEW.status='APPROVED' THEN
    IF NOT settlement_guard.active_actor(NEW."approvedById",true) OR NEW."approvedAt">clock_timestamp()
      THEN RAISE EXCEPTION 'Invalid amendment approval evidence' USING ERRCODE='23514'; END IF;
    PERFORM settlement_guard.assert_amendment_snapshot(NEW);
    SELECT c."saleId",c.id INTO STRICT sale_id,cancellation_id FROM "SaleCancellationSettlement" p
      JOIN "SaleCancellation" c ON c.id=p."cancellationId" WHERE p.id=NEW."settlementId";
    proposal_digest:=encode(sha256(convert_to(format(
      '{"version":1,"operation":"PROPOSE","actorId":%s,"saleId":%s,"cancellationId":%s,"settlementId":%s,"revisionId":%s,"expectedVersion":%s,"proposal":{"proposedRetainedAmount":%s,"retentionReason":%s,"supportingReference":%s}}',
      to_json(OLD."proposedById"),to_json(sale_id),to_json(cancellation_id),to_json(NEW."settlementId"),to_json(NEW.id),
      OLD.version-1,to_json(OLD."proposedRetainedAmount"::text),
      COALESCE(to_json(OLD."proposedReason")::text,'null'),COALESCE(to_json(OLD."proposedReference")::text,'null')), 'UTF8')), 'hex');
    IF (SELECT count(*) FROM "SaleSettlementCommand" WHERE "revisionId"=NEW.id AND operation='PROPOSE'
        AND "resultVersion"=OLD.version) <> 1 OR NOT EXISTS (
      SELECT 1 FROM "SaleSettlementCommand" WHERE "revisionId"=NEW.id AND operation='PROPOSE'
        AND "resultVersion"=OLD.version AND "actorId"=OLD."proposedById" AND "payloadDigest"=proposal_digest
    ) THEN RAISE EXCEPTION 'Amendment approval requires the reviewed proposal command' USING ERRCODE='23514'; END IF;
  ELSE
    IF NOT settlement_guard.active_actor(NEW."proposedById",true) OR NEW."proposedAt">clock_timestamp()
      THEN RAISE EXCEPTION 'Invalid amendment proposal evidence' USING ERRCODE='23514'; END IF;
    PERFORM settlement_guard.assert_amendment_snapshot(NEW);
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "SettlementRevision_write_refund_amendment_guard" BEFORE INSERT OR UPDATE ON "SaleSettlementRevision"
FOR EACH ROW EXECUTE FUNCTION settlement_guard.guard_amendment();

CREATE FUNCTION settlement_guard.guard_open_amendment_parent() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF (to_jsonb(NEW)-ARRAY['reservationEpoch','updatedAt'])
    IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['reservationEpoch','updatedAt'])
    AND EXISTS (SELECT 1 FROM "SaleSettlementRevision" WHERE "settlementId"=OLD.id
      AND "revisionNumber">1 AND status='DRAFT') THEN
    RAISE EXCEPTION 'Open amendment preserves the current settlement projection' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "Settlement_open_amendment_guard" BEFORE UPDATE ON "SaleCancellationSettlement"
FOR EACH ROW EXECUTE FUNCTION settlement_guard.guard_open_amendment_parent();

CREATE FUNCTION settlement_guard.reject_financial_truncate() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Financial evidence cannot be truncated' USING ERRCODE='55000';
END $$;
CREATE TRIGGER "SaleRefund_no_truncate" BEFORE TRUNCATE ON "SaleRefund"
FOR EACH STATEMENT EXECUTE FUNCTION settlement_guard.reject_financial_truncate();
CREATE TRIGGER "SaleRefundReversal_no_truncate" BEFORE TRUNCATE ON "SaleRefundReversal"
FOR EACH STATEMENT EXECUTE FUNCTION settlement_guard.reject_financial_truncate();
CREATE TRIGGER "RefundRecipientAuthorization_no_truncate" BEFORE TRUNCATE ON "SaleRefundRecipientAuthorization"
FOR EACH STATEMENT EXECUTE FUNCTION settlement_guard.reject_financial_truncate();
CREATE TRIGGER "SettlementCommand_no_truncate" BEFORE TRUNCATE ON "SaleSettlementCommand"
FOR EACH STATEMENT EXECUTE FUNCTION settlement_guard.reject_financial_truncate();

-- The existing projection trigger still validates the matching approved row.
-- The old amount trigger is replaced with a final-state wide-numeric check.
DROP TRIGGER "SaleSettlement_amount_guard" ON "SaleCancellationSettlement";
DROP TRIGGER "SaleRefund_amount_guard" ON "SaleRefund";

CREATE FUNCTION settlement_guard.check_parent_final() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE p "SaleCancellationSettlement"%ROWTYPE;
BEGIN
  SELECT * INTO STRICT p FROM "SaleCancellationSettlement" WHERE id=NEW.id;
  IF p."currentApprovedRevisionId" IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM "SaleRefund" WHERE "settlementId"=p.id AND status IN ('PLANNED','INITIATED')
      AND "approvedRevisionId" IS DISTINCT FROM p."currentApprovedRevisionId") THEN
      RAISE EXCEPTION 'An unused refund must belong to the current approval' USING ERRCODE='23514';
    END IF;
    PERFORM settlement_guard.assert_capacity(p.id,p."grossReceived"-p."approvedRetainedAmount");
  ELSE
    -- Historical parents keep their old net-cash projection protection.
    IF EXISTS (SELECT 1 FROM settlement_guard.refund_evidence(p.id)
      WHERE disbursed-reversed+p."approvedRetainedAmount">p."grossReceived") THEN
      RAISE EXCEPTION 'Historical settlement projection exceeds gross' USING ERRCODE='23514';
    END IF;
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER "Settlement_refund_projection_final" AFTER UPDATE OF
"grossReceived","approvedRetainedAmount","currentApprovedRevisionId" ON "SaleCancellationSettlement"
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION settlement_guard.check_parent_final();

ALTER TABLE "SaleSettlementCommand"
  DROP CONSTRAINT "SettlementCommand_identity_check",
  ADD CONSTRAINT "SettlementCommand_identity_check" CHECK ((
    btrim("idempotencyKey")<>'' AND "payloadDigest" ~ '^[0-9a-f]{64}$'
    AND CASE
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

CREATE FUNCTION settlement_guard.check_command() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r "SaleSettlementRevision"%ROWTYPE;
BEGIN
  SELECT * INTO r FROM "SaleSettlementRevision" WHERE id=NEW."revisionId";
  IF NOT FOUND THEN RETURN NEW; END IF; -- Preserve the existing revision FK rejection.
  IF NEW.operation IN ('INITIALIZE','PROPOSE','APPROVE') THEN
    IF r."revisionNumber">1 AND (NEW.operation<>'PROPOSE' OR NOT settlement_guard.active_actor(NEW."actorId",true)
      OR r.status<>'DRAFT' OR NEW."resultVersion"<>r.version OR NEW."actorId"<>r."proposedById")
      THEN RAISE EXCEPTION 'Invalid amendment proposal command' USING ERRCODE='23514'; END IF;
    RETURN NEW;
  END IF;
  IF NOT settlement_guard.active_actor(NEW."actorId",NEW.operation<>'CREATE_REFUND_PLAN')
    THEN RAISE EXCEPTION 'Invalid settlement command actor' USING ERRCODE='23514'; END IF;
  IF NEW.operation IN ('OPEN_AMENDMENT','APPROVE_AMENDMENT','DISCARD_AMENDMENT') THEN
    IF r."predecessorId" IS DISTINCT FROM NEW."predecessorRevisionId" OR r.version<>NEW."resultVersion"
      OR (CASE NEW.operation
        WHEN 'OPEN_AMENDMENT' THEN r.status<>'DRAFT' OR r."amendmentRequestedById" IS DISTINCT FROM NEW."actorId"
          OR NOT EXISTS (SELECT 1 FROM "SaleSettlementRevision" prior WHERE prior.id=r."predecessorId" AND prior.version=NEW."expectedVersion")
        WHEN 'APPROVE_AMENDMENT' THEN r.status<>'APPROVED' OR r."approvedById" IS DISTINCT FROM NEW."actorId"
        ELSE r.status<>'DISCARDED' OR r."discardedById" IS DISTINCT FROM NEW."actorId" END)
      THEN RAISE EXCEPTION 'Invalid amendment command evidence' USING ERRCODE='23514'; END IF;
  ELSE
    PERFORM settlement_guard.assert_planning(NEW."settlementId",r.id);
    IF NEW."expectedVersion"<>r.version THEN RAISE EXCEPTION 'Invalid approved revision command version' USING ERRCODE='23514'; END IF;
    IF NEW.operation='AUTHORIZE_REFUND_RECIPIENT' AND NOT EXISTS (
      SELECT 1 FROM "SaleRefundRecipientAuthorization" a WHERE a.id=NEW."recipientAuthorizationId" AND a."authorizedByUserId"=NEW."actorId"
    ) THEN RAISE EXCEPTION 'Invalid authorization command evidence' USING ERRCODE='23514'; END IF;
    IF NEW.operation IN ('CREATE_REFUND_PLAN','REPLACE_REFUND_PLAN') AND NOT EXISTS (
      SELECT 1 FROM "SaleRefund" result WHERE result.id=NEW."resultRefundId" AND result.status='PLANNED'
        AND result.version=NEW."resultRefundVersion" AND result."requestedByUserId"=NEW."actorId"
        AND result."idempotencyKey"=NEW."idempotencyKey"
        AND result."recipientAuthorizationId" IS NOT DISTINCT FROM NEW."recipientAuthorizationId"
        AND result."replacesRefundId" IS NOT DISTINCT FROM NEW."targetRefundId"
    ) THEN RAISE EXCEPTION 'Invalid refund result command evidence' USING ERRCODE='23514'; END IF;
    IF NEW.operation IN ('WITHDRAW_REFUND_PLAN','REPLACE_REFUND_PLAN') AND NOT EXISTS (
      SELECT 1 FROM "SaleRefund" target WHERE target.id=NEW."targetRefundId" AND target.version=NEW."expectedRefundVersion"+1
        AND target."terminalByUserId"=NEW."actorId" AND target."supersededByRevisionId" IS NULL
        AND target.status=(CASE WHEN NEW.operation='WITHDRAW_REFUND_PLAN' THEN 'WITHDRAWN' ELSE 'SUPERSEDED' END)::"SaleRefundStatus"
    ) THEN RAISE EXCEPTION 'Invalid refund target command evidence' USING ERRCODE='23514'; END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "SettlementCommand_evidence_guard" BEFORE INSERT ON "SaleSettlementCommand"
FOR EACH ROW EXECUTE FUNCTION settlement_guard.check_command();
CREATE UNIQUE INDEX "SettlementCommand_authorization_once" ON "SaleSettlementCommand" ("recipientAuthorizationId")
WHERE operation='AUTHORIZE_REFUND_RECIPIENT';
CREATE UNIQUE INDEX "SettlementCommand_terminal_refund_once" ON "SaleSettlementCommand" ("targetRefundId")
WHERE operation IN ('WITHDRAW_REFUND_PLAN','REPLACE_REFUND_PLAN');
CREATE UNIQUE INDEX "SettlementCommand_amendment_event_once" ON "SaleSettlementCommand" ("revisionId","resultVersion")
WHERE operation IN ('OPEN_AMENDMENT','APPROVE_AMENDMENT','DISCARD_AMENDMENT');

CREATE FUNCTION settlement_guard.check_refund_final() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE p "SaleCancellationSettlement"%ROWTYPE; r "SaleRefund"%ROWTYPE;
BEGIN
  SELECT * INTO STRICT p FROM "SaleCancellationSettlement" WHERE id=NEW."settlementId";
  SELECT * INTO STRICT r FROM "SaleRefund" WHERE id=NEW.id;
  PERFORM settlement_guard.assert_capacity(p.id,p."grossReceived"-p."approvedRetainedAmount");
  IF r.status='PLANNED' AND r."approvedRevisionId" IS DISTINCT FROM p."currentApprovedRevisionId" THEN
    RAISE EXCEPTION 'Pending refund does not belong to the current approval' USING ERRCODE='23514';
  END IF;
  IF TG_OP='INSERT' THEN
    IF NOT EXISTS (SELECT 1 FROM "SaleSettlementCommand" c WHERE c."resultRefundId"=NEW.id
      AND c."revisionId"=NEW."approvedRevisionId" AND c."idempotencyKey"=NEW."idempotencyKey"
      AND c.operation=CASE WHEN NEW."replacesRefundId" IS NULL THEN 'CREATE_REFUND_PLAN' ELSE 'REPLACE_REFUND_PLAN' END::"SaleSettlementCommandType")
      THEN RAISE EXCEPTION 'Refund plan requires its committed command' USING ERRCODE='23514'; END IF;
  ELSIF NEW.status='WITHDRAWN' THEN
    IF NOT EXISTS (SELECT 1 FROM "SaleSettlementCommand" WHERE operation='WITHDRAW_REFUND_PLAN'
      AND "targetRefundId"=NEW.id AND "resultRefundVersion"=NEW.version)
      THEN RAISE EXCEPTION 'Withdrawal requires its committed command' USING ERRCODE='23514'; END IF;
  ELSIF NEW."supersededByRevisionId" IS NULL THEN
    IF NOT EXISTS (SELECT 1 FROM "SaleRefund" successor JOIN "SaleSettlementCommand" c ON c."resultRefundId"=successor.id
      WHERE successor."replacesRefundId"=NEW.id AND c.operation='REPLACE_REFUND_PLAN' AND c."targetRefundId"=NEW.id)
      THEN RAISE EXCEPTION 'Superseded refund requires its replacement' USING ERRCODE='23514'; END IF;
  ELSE
    IF p."currentApprovedRevisionId" IS DISTINCT FROM NEW."supersededByRevisionId"
      OR NOT EXISTS (SELECT 1 FROM "SaleSettlementRevision" successor JOIN "SaleSettlementCommand" c ON c."revisionId"=successor.id
        WHERE successor.id=NEW."supersededByRevisionId" AND successor.status='APPROVED'
          AND successor."predecessorId"=NEW."approvedRevisionId" AND successor."approvedById"=NEW."terminalByUserId"
          AND c.operation='APPROVE_AMENDMENT')
      THEN RAISE EXCEPTION 'Refund supersession requires committed amendment approval' USING ERRCODE='23514'; END IF;
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER "SaleRefund_financial_final" AFTER INSERT OR UPDATE ON "SaleRefund"
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION settlement_guard.check_refund_final();

CREATE FUNCTION settlement_guard.check_authorization_final() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "SaleSettlementCommand" WHERE operation='AUTHORIZE_REFUND_RECIPIENT'
    AND "recipientAuthorizationId"=NEW.id) THEN
    RAISE EXCEPTION 'Recipient authorization requires its committed command' USING ERRCODE='23514';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER "RefundRecipientAuthorization_command_final" AFTER INSERT ON "SaleRefundRecipientAuthorization"
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION settlement_guard.check_authorization_final();

CREATE FUNCTION settlement_guard.check_amendment_final() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE command_type "SaleSettlementCommandType";
BEGIN
  IF NEW."revisionNumber"=1 THEN RETURN NULL; END IF;
  command_type:=CASE WHEN TG_OP='INSERT' THEN 'OPEN_AMENDMENT' WHEN NEW.status='APPROVED' THEN 'APPROVE_AMENDMENT'
    WHEN NEW.status='DISCARDED' THEN 'DISCARD_AMENDMENT' ELSE 'PROPOSE' END;
  IF NOT EXISTS (SELECT 1 FROM "SaleSettlementCommand" WHERE "revisionId"=NEW.id
    AND operation=command_type AND "resultVersion"=NEW.version) THEN
    RAISE EXCEPTION 'Amendment change requires its committed command' USING ERRCODE='23514';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER "SettlementRevision_amendment_command_final" AFTER INSERT OR UPDATE ON "SaleSettlementRevision"
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION settlement_guard.check_amendment_final();

ALTER TABLE "SaleRefund"
  DROP CONSTRAINT "SaleRefund_reference_check",
  ADD CONSTRAINT "SaleRefund_reference_check" CHECK (
    method='CASH' OR ("approvedRevisionId" IS NOT NULL AND status IN ('PLANNED','WITHDRAWN','SUPERSEDED'))
    OR length(btrim(COALESCE(reference,'')))>0
  ),
  DROP CONSTRAINT "SaleRefund_state_check",
  ADD CONSTRAINT "SaleRefund_legacy_execution_state_check" CHECK (
    ("approvedRevisionId" IS NOT NULL AND status IN ('PLANNED','WITHDRAWN','SUPERSEDED'))
    OR ("approvedRevisionId" IS NULL AND (
      status='PLANNED' OR (status='INITIATED' AND "initiatedAt" IS NOT NULL)
      OR (status IN ('PAID','PARTIALLY_REVERSED','REVERSED') AND "initiatedAt" IS NOT NULL
        AND "paidAt" IS NOT NULL AND "confirmedByUserId" IS NOT NULL)
      OR (status='FAILED' AND "failedAt" IS NOT NULL AND length(btrim(COALESCE("failureReason",'')))>0)
    ))
  ),
  ADD CONSTRAINT "SaleRefund_authorized_intent_check" CHECK (
    ("recipientAuthorizationId" IS NULL AND "authorizedPlanIntentId" IS NULL)
    OR ("recipientAuthorizationId" IS NOT NULL AND btrim(COALESCE("authorizedPlanIntentId",''))<>'')
  ),
  DROP CONSTRAINT "SaleRefund_versioned_planning_dormant";
ALTER TABLE "SaleCancellationSettlement" DROP CONSTRAINT "Settlement_reservation_epoch_dormant";
ALTER TABLE "SaleRefundRecipientAuthorization" DROP CONSTRAINT "RefundRecipientAuthorization_dormant";
ALTER TABLE "SaleSettlementCommand" DROP CONSTRAINT "SettlementCommand_new_operations_dormant",
  DROP CONSTRAINT "SettlementCommand_extended_evidence_dormant";

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA settlement_guard FROM PUBLIC;

COMMIT;
