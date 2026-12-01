BEGIN;

CREATE FUNCTION settlement_guard.verified_no_movement_closure(p_refund text)
RETURNS boolean LANGUAGE sql STABLE
SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (
    SELECT FROM public."SaleRefund" r
    WHERE r.id = p_refund AND r.status = 'FAILED' AND r."approvedRevisionId" IS NOT NULL
      AND EXISTS (
        SELECT FROM public."SaleSettlementCommand" c
        JOIN public."RefundMovementAttempt" a ON a.id = c."movementAttemptId" AND a."refundId" = r.id
        WHERE c."targetRefundId" = r.id AND c."settlementId" = r."settlementId"
          AND c."revisionId" = r."approvedRevisionId" AND c.operation = 'CLOSE_FAILED_REFUND'
          AND c."resultRefundVersion" = r.version AND a.direction = 'FORWARD'
          AND a.status = 'VERIFIED_NO_MOVEMENT' AND c."resultMovementVersion" = a.version
          AND a.sequence = (SELECT max(x.sequence) FROM public."RefundMovementAttempt" x
            WHERE x."refundId" = r.id AND x.direction = 'FORWARD')
      )
      AND NOT EXISTS (
        SELECT FROM public."RefundMovementAttempt" a WHERE a."refundId" = r.id AND (
          a.direction <> 'FORWARD' OR a.status <> 'VERIFIED_NO_MOVEMENT' OR NOT EXISTS (
            SELECT FROM public."SaleSettlementCommand" c WHERE c."movementAttemptId" = a.id
              AND c."targetRefundId" = r.id AND c.operation = 'VERIFY_REFUND_NO_MOVEMENT'
              AND c."resultMovementVersion" = a.version
          )
        )
      )
      AND NOT EXISTS (SELECT FROM public."RefundMovementIncident" i
        WHERE i."settlementId" = r."settlementId" AND i.status <> 'RESOLVED')
  )
$$;

REVOKE EXECUTE ON FUNCTION settlement_guard.verified_no_movement_closure(text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION settlement_guard.refund_evidence(parent_id text)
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
    COALESCE(bool_or(NOT settlement_guard.verified_no_movement_closure(id) AND (status NOT IN ('PLANNED','WITHDRAWN','SUPERSEDED') OR "initiatedAt" IS NOT NULL
      OR "paidAt" IS NOT NULL OR "confirmedByUserId" IS NOT NULL OR "failedAt" IS NOT NULL
      OR "failureReason" IS NOT NULL OR reversal_count>0)),false),
    COALESCE(bool_or("approvedRevisionId" IS NULL),false)
  FROM evidence
$$;

COMMIT;

