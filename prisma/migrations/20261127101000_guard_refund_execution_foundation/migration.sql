BEGIN;

CREATE UNIQUE INDEX "RefundMovementAttempt_one_live_per_direction"
  ON "RefundMovementAttempt" ("refundId", direction)
  WHERE status IN ('OPEN', 'UNCERTAIN');

CREATE UNIQUE INDEX "RefundMovementAttempt_one_confirmed_disbursement"
  ON "RefundMovementAttempt" ("refundId")
  WHERE direction = 'FORWARD' AND status = 'CONFIRMED';

CREATE UNIQUE INDEX "RefundReferenceNamespace_one_system_cash"
  ON "RefundReferenceNamespace" (kind) WHERE kind = 'SYSTEM_CASH';

CREATE UNIQUE INDEX "RefundReferenceNamespace_bank_account_scope"
  ON "RefundReferenceNamespace" ("originatingAccountId", "scopeKey") WHERE kind = 'BANK';

ALTER TABLE "RefundMovementAttempt"
  ADD CONSTRAINT "RefundMovementAttempt_positive_terms"
    CHECK (sequence > 0 AND version > 0 AND "exactAmount" > 0 AND "exactAmount" <> 'NaN'::numeric),
  ADD CONSTRAINT "RefundMovementAttempt_review_scope"
    CHECK (direction = 'FORWARD' OR ("returnExceptionId" IS NULL AND "destinationVerificationId" IS NULL)),
  ADD CONSTRAINT "RefundMovementAttempt_uncertain_followup"
    CHECK (status <> 'UNCERTAIN' OR "followUpDueAt" IS NOT NULL);

ALTER TABLE "RefundOriginAccount"
  ADD CONSTRAINT "RefundOriginAccount_identity"
    CHECK (length(btrim("channelKey")) > 0 AND length(btrim("protectedAccountKey")) > 0
      AND length(btrim("maskedLabel")) > 0);

ALTER TABLE "RefundReferenceNamespace"
  ADD CONSTRAINT "RefundReferenceNamespace_identity"
    CHECK (length(btrim("issuerKey")) > 0 AND length(btrim("scopeKey")) > 0
      AND (kind = 'BANK') = ("originatingAccountId" IS NOT NULL));

ALTER TABLE "RefundMovementReference"
  ADD CONSTRAINT "RefundMovementReference_exact_reference"
    CHECK (length(btrim("originalReference")) > 0 AND "canonicalReference" = "originalReference");

ALTER TABLE "RefundReturnException"
  ADD CONSTRAINT "RefundReturnException_review_evidence"
    CHECK ("forwardSequence" > 0 AND "scopeDigest" ~ '^[0-9a-f]{64}$'
      AND jsonb_typeof("unresolvedItemEvidence") = 'array'
      AND "unresolvedItemEvidence" <> '[]'::jsonb
      AND length(btrim(reason)) > 0 AND length(btrim("evidenceLocator")) > 0);

ALTER TABLE "RefundDestinationVerification"
  ADD CONSTRAINT "RefundDestinationVerification_review_evidence"
    CHECK ("forwardSequence" > 0 AND "tokenVersion" > 0
      AND length(btrim("destinationIdentityToken")) > 0 AND length(btrim("maskedDestination")) > 0
      AND length(btrim("beneficiaryDisplay")) > 0 AND length(btrim("verificationMethod")) > 0
      AND length(btrim("evidenceLocator")) > 0);

ALTER TABLE "RefundMovementIncident"
  ADD CONSTRAINT "RefundMovementIncident_positive_version" CHECK (version > 0);

ALTER TABLE "RefundRecoveryClearance"
  ADD CONSTRAINT "RefundRecoveryClearance_review_evidence"
    CHECK (length(btrim(reason)) > 0 AND length(btrim("evidenceLocator")) > 0);

-- Keep all execution writes dormant until the guarded transitions are verified.
-- The accepted planning and historical write guards continue operating.
CREATE FUNCTION settlement_guard.reject_dormant_refund_execution()
RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'Refund execution writes are not enabled' USING ERRCODE = '55000';
END
$$;

DO $$
DECLARE relation_name text;
BEGIN
  FOREACH relation_name IN ARRAY ARRAY[
    'RefundMovementAttempt', 'RefundDestinationVerification', 'RefundMovementReference',
    'RefundReturnException', 'RefundMovementIncident', 'RefundRecoveryClearance',
    'RefundOriginAccount', 'RefundReferenceNamespace'
  ] LOOP
    EXECUTE format(
      'CREATE TRIGGER "RefundExecution_dormant" BEFORE INSERT OR UPDATE OR DELETE ON public.%I
       FOR EACH ROW EXECUTE FUNCTION settlement_guard.reject_dormant_refund_execution()', relation_name);
    EXECUTE format(
      'CREATE TRIGGER "RefundExecution_no_truncate" BEFORE TRUNCATE ON public.%I
       FOR EACH STATEMENT EXECUTE FUNCTION settlement_guard.reject_dormant_refund_execution()', relation_name);
  END LOOP;
END
$$;

CREATE TRIGGER "SettlementCommand_refund_execution_dormant" BEFORE INSERT ON "SaleSettlementCommand"
  FOR EACH ROW WHEN (
    NEW.operation IN ('VERIFY_REFUND_DESTINATION', 'APPROVE_REFUND_RETURN_EXCEPTION',
      'CLAIM_REFUND_EXECUTION', 'CLAIM_REFUND_RECOVERY', 'MARK_REFUND_MOVEMENT_UNCERTAIN',
      'VERIFY_REFUND_NO_MOVEMENT', 'CLOSE_FAILED_REFUND', 'CONFIRM_REFUND_DISBURSEMENT',
      'CONFIRM_REFUND_RECOVERY', 'CLEAR_REFUND_RECOVERY', 'OPEN_REFUND_INCIDENT',
      'REVIEW_REFUND_INCIDENT', 'RESOLVE_REFUND_INCIDENT', 'CORRECT_REFUND_REFERENCE')
    OR NEW."movementAttemptId" IS NOT NULL OR NEW."movementIncidentId" IS NOT NULL
    OR NEW."resultVerificationId" IS NOT NULL OR NEW."expectedMovementVersion" IS NOT NULL
    OR NEW."resultMovementVersion" IS NOT NULL OR NEW."movementEvidence" IS NOT NULL
  ) EXECUTE FUNCTION settlement_guard.reject_dormant_refund_execution();

REVOKE EXECUTE ON FUNCTION settlement_guard.reject_dormant_refund_execution() FROM PUBLIC;

CREATE FUNCTION settlement_guard.uncleared_recovery(parent_id text)
RETURNS numeric LANGUAGE sql STABLE
SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT COALESCE(sum(reversal.amount), 0)
  FROM public."SaleRefundReversal" reversal
  JOIN public."SaleRefund" refund ON refund.id = reversal."refundId"
  LEFT JOIN public."RefundRecoveryClearance" clearance ON clearance."reversalId" = reversal.id
  WHERE refund."settlementId" = parent_id
    AND reversal."movementAttemptId" IS NOT NULL
    AND clearance.id IS NULL
$$;

CREATE OR REPLACE FUNCTION settlement_guard.assert_capacity(parent_id text, obligation numeric)
RETURNS void LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  evidence record;
  held numeric;
BEGIN
  SELECT * INTO evidence FROM settlement_guard.refund_evidence(parent_id);
  held := settlement_guard.uncleared_recovery(parent_id);
  IF obligation::text = 'NaN' OR obligation < 0 OR evidence.invalid OR evidence.legacy
    OR evidence.disbursed - evidence.reversed < 0 OR held < 0
    OR evidence.disbursed - evidence.reversed + evidence.reserved + held > obligation THEN
    RAISE EXCEPTION 'Refund evidence is unsupported or exceeds the approved obligation'
      USING ERRCODE = '23514', CONSTRAINT = 'Settlement_refund_capacity';
  END IF;
END
$$;

REVOKE EXECUTE ON FUNCTION settlement_guard.uncleared_recovery(text) FROM PUBLIC;

COMMIT;
