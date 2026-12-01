-- Execute inside a read-only transaction on a verified target.
WITH per_refund AS (
  SELECT r.id, r."settlementId", r."approvedRevisionId", r.method, r.status, r.amount,
    COALESCE(v.total,0) AS reversed, COALESCE(v.entries,0) AS reversal_count,
    r.method<>'CASH' AND btrim(COALESCE(r.reference,''))=''
      AND (r."approvedRevisionId" IS NULL OR r.status NOT IN ('PLANNED','WITHDRAWN','SUPERSEDED')) AS missing_reference,
    r.status IN ('PAID','PARTIALLY_REVERSED','REVERSED')
      AND (r."paidAt" IS NULL OR r."initiatedAt" IS NULL OR r."confirmedByUserId" IS NULL) AS missing_confirmation,
    r.status='FAILED' AND r."initiatedAt" IS NULL AS ambiguous_failure,
    COALESCE(r."paidAt"<r."initiatedAt",false) OR COALESCE(r."failedAt"<r."initiatedAt",false)
      OR (r.status IN ('PLANNED','WITHDRAWN','SUPERSEDED') AND r."initiatedAt" IS NOT NULL)
      OR (r.status NOT IN ('PAID','PARTIALLY_REVERSED','REVERSED')
          AND (r."paidAt" IS NOT NULL OR r."confirmedByUserId" IS NOT NULL))
      OR (r.status<>'FAILED' AND (r."failedAt" IS NOT NULL OR r."failureReason" IS NOT NULL))
      OR (r.status='INITIATED' AND r."initiatedAt" IS NULL) AS contradictory_execution
  FROM "SaleRefund" r
  LEFT JOIN LATERAL (
    SELECT SUM(amount) AS total, count(*) AS entries FROM "SaleRefundReversal" WHERE "refundId"=r.id
  ) v ON true
), classified AS (
  SELECT *, reversed>amount OR CASE status
    WHEN 'PARTIALLY_REVERSED' THEN reversed<=0 OR reversed>=amount
    WHEN 'REVERSED' THEN reversed<>amount
    ELSE reversal_count<>0 END AS reversal_mismatch
  FROM per_refund
), parents AS (
  SELECT p.id,p."currentApprovedRevisionId" IS NOT NULL AS versioned,
    COALESCE(sum(r.amount) FILTER (WHERE r.status IN ('PAID','PARTIALLY_REVERSED','REVERSED')),0)
      - COALESCE(sum(r.reversed),0) AS net,
    COALESCE(sum(r.amount) FILTER (WHERE r.status IN ('PLANNED','INITIATED')),0) AS reserved,
    p."grossReceived"-p."approvedRetainedAmount" AS obligation,
    COALESCE(bool_or(r."approvedRevisionId" IS NULL OR r.missing_reference OR r.missing_confirmation
      OR r.ambiguous_failure OR r.contradictory_execution OR r.reversal_mismatch)
      FILTER (WHERE r.id IS NOT NULL),false) AS unsupported
  FROM "SaleCancellationSettlement" p LEFT JOIN classified r ON r."settlementId"=p.id GROUP BY p.id
)
SELECT
  (SELECT count(*) FROM classified) AS refunds,
  (SELECT count(*) FROM classified WHERE "approvedRevisionId" IS NULL) AS unversioned,
  (SELECT count(*) FROM classified WHERE missing_reference) AS missing_references,
  (SELECT count(*) FROM classified WHERE missing_confirmation) AS missing_confirmation,
  (SELECT count(*) FROM classified WHERE ambiguous_failure) AS ambiguous_failures,
  (SELECT count(*) FROM classified WHERE contradictory_execution) AS contradictory_execution,
  (SELECT count(*) FROM classified WHERE reversal_mismatch) AS reversal_mismatches,
  (SELECT count(*) FROM classified WHERE reversed>amount) AS excessive_reversals,
  (SELECT count(*) FROM parents WHERE net<0) AS negative_net_parents,
  (SELECT count(*) FROM parents WHERE net+reserved>obligation) AS over_reserved_parents,
  (SELECT count(*) FROM parents WHERE versioned AND (unsupported OR net<0 OR net+reserved>obligation)) AS unsupported_versioned_parents,
  (SELECT COALESCE(jsonb_agg(id ORDER BY id),'[]'::jsonb) FROM parents
    WHERE unsupported OR net<0 OR net+reserved>obligation) AS blocked_parent_ids,
  (SELECT COALESCE(jsonb_agg(to_jsonb(distribution) ORDER BY versioned,method,status),'[]'::jsonb) FROM (
    SELECT "approvedRevisionId" IS NOT NULL AS versioned,method,status,count(*) AS count
    FROM classified GROUP BY 1,2,3
  ) distribution) AS distribution;
