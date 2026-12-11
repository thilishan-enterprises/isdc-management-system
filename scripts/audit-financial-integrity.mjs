import { Client } from "pg";

// This tool intentionally does not load dotenv or DATABASE_URL. It accepts a
// dedicated, explicitly supplied connection and runs every query in a
// PostgreSQL READ ONLY transaction.
const args = new Set(process.argv.slice(2));
if (!args.has("--confirm-read-only")) {
  throw new Error("Pass --confirm-read-only to run this fixed, read-only audit.");
}
const connectionString = process.env.FINANCIAL_AUDIT_DATABASE_URL;
if (!connectionString) {
  throw new Error("Set FINANCIAL_AUDIT_DATABASE_URL explicitly; DATABASE_URL is never used as a fallback.");
}
if (connectionString === process.env.DATABASE_URL) {
  throw new Error("FINANCIAL_AUDIT_DATABASE_URL must be supplied independently and cannot equal DATABASE_URL.");
}

const checks = [
  {
    code: "SALE_LINE_ARITHMETIC",
    title: "Sale line amount differs from quantity × unit selling price",
    exception: "No known lifecycle exception changes a line's arithmetic. Historical manual unit-price edits are expected to appear here when lineTotal was not changed with the price.",
    sql: `SELECT s.id AS "saleId", s."billNumber", i.id AS "saleItemId",
      i.quantity, i."unitPrice"::text AS "unitPrice", i."lineTotal"::text AS "recordedLineTotal",
      round(i.quantity * i."unitPrice", 2)::text AS "calculatedLineTotal"
      FROM "SaleItem" i JOIN "Sale" s ON s.id=i."saleId"
      WHERE round(i.quantity * i."unitPrice", 2) <> i."lineTotal"
      ORDER BY s.id, i.id`,
    severity: "ERROR",
  },
  {
    code: "SALE_TOTAL_VS_LINES",
    title: "Sale total differs from effective recorded sale lines",
    exception: "Completed cancellation, return/refund settlement, or written-off history can explain why current collectible obligations differ from the original sale. These do not normally explain a mismatch between Sale.totalAmount and its SaleItem lineTotal sum; inspect correction history before remediation.",
    sql: `SELECT s.id AS "saleId", s."billNumber", s.status,
      s."totalAmount"::text AS "recordedSaleTotal", coalesce(sum(i."lineTotal"),0)::text AS "lineTotalSum",
      count(i.id)::int AS "lineCount", (SELECT count(*)::int FROM "SaleCorrection" c WHERE c."saleId"=s.id) AS "correctionCount"
      FROM "Sale" s LEFT JOIN "SaleItem" i ON i."saleId"=s.id AND i.effective
      GROUP BY s.id HAVING s."totalAmount" <> coalesce(sum(i."lineTotal"),0)
      ORDER BY s.id`,
    severity: "ERROR",
  },
  {
    code: "NORMALIZED_BILL_COLLISION",
    title: "Bill numbers collide after trimming and case folding",
    exception: "Bill number format history may intentionally differ in punctuation or internal spacing; this check only trims ends and folds case. Review against the established bill-number policy before changing anything.",
    sql: `SELECT upper(btrim("billNumber")) AS "normalizedBillNumber",
      array_agg(id ORDER BY id) AS "saleIds", array_agg("billNumber" ORDER BY id) AS "billNumbers", count(*)::int AS "recordCount"
      FROM "Sale" GROUP BY upper(btrim("billNumber")) HAVING count(*) > 1 ORDER BY 1`,
    severity: "REVIEW",
  },
  {
    code: "BILL_NUMBER_AUDIT_DRIFT",
    title: "Current bill number differs from the last audited bill-number correction",
    exception: "The database has no immutable bill-number history for changes made outside the audited application workflow before the correction evidence exists. A bill number with no such evidence cannot be proved to have changed; preserve any external owner evidence separately and do not infer an original value.",
    sql: `SELECT s.id AS "saleId", s."billNumber" AS "currentBillNumber",
      latest."beforeData"->>'billNumber' AS "auditedBeforeBillNumber",
      latest."afterData"->>'billNumber' AS "auditedAfterBillNumber", latest."createdAt" AS "auditCreatedAt"
      FROM "Sale" s JOIN LATERAL (
        SELECT a."beforeData", a."afterData", a."createdAt" FROM "AuditLog" a
        WHERE a."entityType"='Sale' AND a."entityId"=s.id
          AND a."beforeData" ? 'billNumber' AND a."afterData" ? 'billNumber'
        ORDER BY a."createdAt" DESC, a.id DESC LIMIT 1
      ) latest ON true
      WHERE s."billNumber" IS DISTINCT FROM latest."afterData"->>'billNumber' ORDER BY s.id`,
    severity: "REVIEW",
  },
  {
    code: "POSTED_RECEIPTS_EXCEED_TOTAL",
    title: "Advance plus posted collections exceed sale total",
    exception: "Terminal cancellation/refund/write-off workflows can produce legitimate historical amounts beyond a current obligation. Such records are reported as REVIEW. For an ACTIVE sale without a conflicting lifecycle operation, excess receipts are an ERROR and must not be repaired by deleting or rewriting payments.",
    sql: `WITH receipt AS (
      SELECT s.id, s."billNumber", s.status, s."totalAmount", s."advancePayment",
        s."advancePayment" + coalesce(sum(p.amount) FILTER (WHERE p.status='POSTED'),0) AS gross_received,
        count(p.id) FILTER (WHERE p.status='POSTED')::int AS posted_count,
        EXISTS (SELECT 1 FROM "SaleCancellation" c WHERE c."saleId"=s.id AND c.status IN ('REQUESTED','APPROVED','SETTLEMENT_PENDING','COMPLETED')) AS cancellation_history,
        EXISTS (SELECT 1 FROM "SaleCancellationSettlement" st JOIN "SaleCancellation" c ON c.id=st."cancellationId" WHERE c."saleId"=s.id) AS settlement_history,
        EXISTS (SELECT 1 FROM "SaleReturn" r JOIN "SaleCancellation" c ON c.id=r."cancellationId" WHERE c."saleId"=s.id) AS return_history
      FROM "Sale" s LEFT JOIN "Payment" p ON p."saleId"=s.id GROUP BY s.id
    ) SELECT id AS "saleId", "billNumber", status, "totalAmount"::text AS "saleTotal",
      "advancePayment"::text AS advance, gross_received::text AS "grossReceived", posted_count AS "postedPaymentCount",
      cancellation_history AS "cancellationHistory", settlement_history AS "settlementHistory", return_history AS "returnHistory"
      FROM receipt WHERE gross_received > "totalAmount" ORDER BY id`,
    severity: "CONTEXTUAL",
  },
  {
    code: "PAYMENT_ALLOCATION_SCOPE",
    title: "Payment allocation points to another sale's installment",
    exception: "No legitimate lifecycle exception: the allocation and payment must refer to the same sale.",
    sql: `SELECT p.id AS "paymentId", p."saleId" AS "paymentSaleId", i.id AS "installmentId", i."saleId" AS "installmentSaleId", a.amount::text AS amount
      FROM "PaymentAllocation" a JOIN "Payment" p ON p.id=a."paymentId" JOIN "Installment" i ON i.id=a."installmentId"
      WHERE p."saleId" <> i."saleId" ORDER BY p.id, a.id`,
    severity: "ERROR",
  },
  {
    code: "POSTED_PAYMENT_ALLOCATION_TOTAL",
    title: "Posted collection does not reconcile to its installment allocations",
    exception: "VOIDED payments are excluded because their retained allocations are historical evidence. Legacy/manual allocation behavior should be reviewed before treating an unallocated posted payment as corruption.",
    sql: `SELECT p.id AS "paymentId", p."saleId" AS "saleId", s."billNumber", p.amount::text AS "paymentAmount",
      coalesce(sum(a.amount),0)::text AS "allocatedAmount", count(a.id)::int AS "allocationCount"
      FROM "Payment" p JOIN "Sale" s ON s.id=p."saleId" LEFT JOIN "PaymentAllocation" a ON a."paymentId"=p.id
      WHERE p.status='POSTED' GROUP BY p.id, s."billNumber"
      HAVING coalesce(sum(a.amount),0) <> p.amount ORDER BY p.id`,
    severity: "REVIEW",
  },
  {
    code: "INSTALLMENT_OVERALLOCATION",
    title: "Posted payment allocations exceed an installment amount",
    exception: "Obsolete schedules from approved schedule revisions are retained with scheduleCurrent=false and can have historical allocations. This check uses only each installment's own recorded amount and is therefore a review finding, not an automatic repair instruction.",
    sql: `SELECT s.id AS "saleId", s."billNumber", i.id AS "installmentId", i."installmentNumber", i."scheduleCurrent",
      i."scheduledAmount"::text AS "scheduledAmount", coalesce(sum(a.amount) FILTER (WHERE p.status='POSTED'),0)::text AS "postedAllocated"
      FROM "Installment" i JOIN "Sale" s ON s.id=i."saleId"
      LEFT JOIN "PaymentAllocation" a ON a."installmentId"=i.id LEFT JOIN "Payment" p ON p.id=a."paymentId"
      GROUP BY s.id, i.id HAVING coalesce(sum(a.amount) FILTER (WHERE p.status='POSTED'),0) > i."scheduledAmount"
      ORDER BY s.id, i."installmentNumber", i.id`,
    severity: "REVIEW",
  },
  {
    code: "ACTIVE_SALE_SCHEDULE_RECONCILIATION",
    title: "Current active schedule balance differs from authoritative sale balance",
    exception: "This check is limited to ACTIVE sales without active cancellation or return work. Historical, terminal, suspended, cancellation and return schedules are retained as evidence and are not automatically classified as failures.",
    sql: `WITH posted AS (SELECT "saleId", sum(amount) AS amount FROM "Payment" WHERE status='POSTED' GROUP BY "saleId"),
      schedule AS (SELECT i."saleId", sum(i."scheduledAmount" - coalesce(a.applied,0)) AS remaining, count(*)::int AS row_count
        FROM "Installment" i LEFT JOIN LATERAL (SELECT sum(pa.amount) AS applied FROM "PaymentAllocation" pa JOIN "Payment" p ON p.id=pa."paymentId" AND p.status='POSTED' WHERE pa."installmentId"=i.id) a ON true
        WHERE i."scheduleCurrent" GROUP BY i."saleId")
      SELECT s.id AS "saleId", s."billNumber", s.status,
        (s."totalAmount"-s."advancePayment"-coalesce(p.amount,0))::text AS "authoritativeOutstanding",
        coalesce(sc.remaining,0)::text AS "scheduleOutstanding", coalesce(sc.row_count,0) AS "currentInstallmentCount",
        s."collectionSuspendedAt" IS NOT NULL AS "collectionSuspended"
      FROM "Sale" s LEFT JOIN posted p ON p."saleId"=s.id LEFT JOIN schedule sc ON sc."saleId"=s.id
      WHERE s.status='ACTIVE'
        AND NOT EXISTS (SELECT 1 FROM "SaleCancellation" c WHERE c."saleId"=s.id AND c.status IN ('REQUESTED','APPROVED','SETTLEMENT_PENDING'))
        AND NOT EXISTS (SELECT 1 FROM "SaleReturn" r JOIN "SaleCancellation" c ON c.id=r."cancellationId" WHERE c."saleId"=s.id AND r.status <> 'COMPLETED')
        AND (s."totalAmount"-s."advancePayment"-coalesce(p.amount,0) <> coalesce(sc.remaining,0)
          OR ((s."totalAmount"-s."advancePayment"-coalesce(p.amount,0)) > 0 AND coalesce(sc.row_count,0)=0))
      ORDER BY s.id`,
    severity: "ERROR",
  },
  {
    code: "SALE_STATUS_VS_RECEIPTS",
    title: "Sale lifecycle status disagrees with gross posted receipts",
    exception: "PAID, CANCELLED and WRITTEN_OFF statuses encode lifecycle decisions, not only arithmetic. Terminal differences are reported for review. ACTIVE with zero outstanding is also a review finding because explicit completion transitions may be required.",
    sql: `WITH received AS (SELECT s.id, s."billNumber", s.status, s."totalAmount", s."advancePayment",
        s."advancePayment"+coalesce(sum(p.amount) FILTER (WHERE p.status='POSTED'),0) AS gross
      FROM "Sale" s LEFT JOIN "Payment" p ON p."saleId"=s.id GROUP BY s.id)
      SELECT id AS "saleId", "billNumber", status, "totalAmount"::text AS "saleTotal", gross::text AS "grossReceived",
        ("totalAmount"-gross)::text AS "arithmeticOutstanding"
      FROM received WHERE (status='PAID' AND gross <> "totalAmount") OR (status='ACTIVE' AND gross >= "totalAmount") ORDER BY id`,
    severity: "REVIEW",
  },
  {
    code: "SALE_ISSUE_MOVEMENT_QUANTITY",
    title: "Original sale issue movement does not match recorded stock-deducted quantity",
    exception: "Legacy deferred-inventory sales and explicitly undeducted lines are expected to have no issue movement. Return/restock movements are distinct evidence and are not netted against the original issue. Historical movement retention is reviewed rather than repaired.",
    sql: `SELECT s.id AS "saleId", s."billNumber", i.id AS "saleItemId", i."stockDeducted", i.quantity AS "recordedQuantity",
      coalesce(sum(m.quantity) FILTER (WHERE m.type='SALE_ISSUE' AND m.direction='OUT'),0)::int AS "issueQuantity",
      count(m.id) FILTER (WHERE m.type='SALE_ISSUE' AND m.direction='OUT')::int AS "issueMovementCount"
      FROM "SaleItem" i JOIN "Sale" s ON s.id=i."saleId" LEFT JOIN "InventoryMovement" m ON m."saleItemId"=i.id
      GROUP BY s.id, i.id HAVING (i."stockDeducted" AND coalesce(sum(m.quantity) FILTER (WHERE m.type='SALE_ISSUE' AND m.direction='OUT'),0) <> i.quantity)
        OR (NOT i."stockDeducted" AND count(m.id) FILTER (WHERE m.type='SALE_ISSUE' AND m.direction='OUT') > 0)
      ORDER BY s.id, i.id`,
    severity: "REVIEW",
  },
  {
    code: "SALE_COMMISSION_SOURCE_QUANTITY",
    title: "Original product commission source quantity differs from the current sale line",
    exception: "Historical source quantities are immutable. A later authorized correction may require a separate audited adjustment; legacy lines can also predate commission source creation. This check flags for reconciliation and never treats the source as disposable.",
    sql: `SELECT s.id AS "saleId", s."billNumber", i.id AS "saleItemId", i.quantity AS "currentLineQuantity",
      ecs.quantity AS "sourceQuantity", ecs.amount::text AS "originalCommissionAmount",
      (SELECT count(*)::int FROM "EmployeeCommissionAdjustment" a WHERE a."sourceId"=ecs.id OR (a."sourceType"='SALE_ITEM' AND a."sourceId"=i.id)) AS "relatedAdjustmentCount"
      FROM "SaleItem" i JOIN "Sale" s ON s.id=i."saleId" JOIN "EmployeeCommissionSource" ecs ON ecs."saleItemId"=i.id
      WHERE ecs.quantity <> i.quantity ORDER BY s.id, i.id`,
    severity: "REVIEW",
  },
  {
    code: "INVENTORY_MOVEMENT_ARITHMETIC",
    title: "Inventory movement stock or cost evidence is internally inconsistent",
    exception: "Movements with unknown stock/cost fields are valid for deferred inventory. Arithmetic is tested only when the corresponding before/after evidence is known.",
    sql: `SELECT id AS "movementId", "productId", "productBrandId", type, direction, quantity,
      "previousStock", "resultingStock", "previousCostKnown", "previousKnownCost"::text AS "previousKnownCostValue",
      "resultingCostKnown", "resultingKnownCost"::text AS "resultingKnownCost", "movementCost"::text AS "movementCost"
      FROM "InventoryMovement"
      WHERE quantity <= 0
        OR ("previousStock" IS NOT NULL AND "resultingStock" IS NOT NULL AND "resultingStock" <> "previousStock" + CASE direction WHEN 'IN' THEN quantity WHEN 'OUT' THEN -quantity END)
        OR ("previousCostKnown" IS TRUE AND "previousKnownCost" IS NULL)
        OR ("resultingCostKnown" IS TRUE AND "resultingKnownCost" IS NULL)
        OR ("costBasis"='KNOWN' AND "movementCost" IS NULL)
      ORDER BY id`,
    severity: "ERROR",
  },
  {
    code: "CORRECTION_SEQUENCE",
    title: "Correction or schedule revision sequence has gaps or missing linkage",
    exception: "Older databases predating the correction workflow legitimately contain no correction rows. Existing correction rows are expected to be contiguous and linked to a sale and schedule revision.",
    sql: `WITH c AS (SELECT "saleId", count(*)::int AS n, min(sequence) AS lo, max(sequence) AS hi, count(DISTINCT sequence)::int AS distinct_n
        FROM "SaleCorrection" GROUP BY "saleId"), r AS (SELECT "saleId", count(*)::int AS n, min(revision) AS lo, max(revision) AS hi, count(DISTINCT revision)::int AS distinct_n
        FROM "SaleScheduleRevision" GROUP BY "saleId")
      SELECT s.id AS "saleId", s."billNumber", c.n AS "correctionCount", c.lo AS "firstCorrection", c.hi AS "lastCorrection",
        r.n AS "scheduleRevisionCount", r.lo AS "firstRevision", r.hi AS "lastRevision"
      FROM "Sale" s LEFT JOIN c ON c."saleId"=s.id LEFT JOIN r ON r."saleId"=s.id
      WHERE (c.n IS NOT NULL AND (c.lo<>1 OR c.hi<>c.n OR c.distinct_n<>c.n OR r.n IS DISTINCT FROM c.n OR r.lo<>1 OR r.hi<>r.n OR r.distinct_n<>r.n))
        OR EXISTS (SELECT 1 FROM "SaleScheduleRevision" sr JOIN "SaleCorrection" sc ON sc.id=sr."correctionId" WHERE sr."saleId"<>sc."saleId")
      ORDER BY s.id`,
    severity: "ERROR",
  },
];

const preCorrectionChecks = new Set([
  "SALE_LINE_ARITHMETIC", "NORMALIZED_BILL_COLLISION", "POSTED_RECEIPTS_EXCEED_TOTAL",
  "PAYMENT_ALLOCATION_SCOPE", "POSTED_PAYMENT_ALLOCATION_TOTAL", "INVENTORY_MOVEMENT_ARITHMETIC",
]);
const preCorrectionAudit = args.has("--pre-correction-schema");

const client = new Client({ connectionString, application_name: "isdc-financial-integrity-audit-read-only", connectionTimeoutMillis: 10_000, query_timeout: 60_000 });
const findings = [];
try {
  await client.connect();
  await client.query("BEGIN READ ONLY");
  await client.query("SET LOCAL statement_timeout = '55s'");
  const readOnly = await client.query("SELECT current_setting('transaction_read_only') AS read_only, current_setting('server_version_num') AS server_version");
  if (readOnly.rows[0]?.read_only !== "on") throw new Error("PostgreSQL did not confirm a read-only transaction; audit stopped.");
  const selectedChecks = preCorrectionAudit ? checks.filter(check => preCorrectionChecks.has(check.code)) : checks;
  for (const check of selectedChecks) {
    let sql = check.sql;
    const result = await client.query(sql);
    for (const row of result.rows) {
      const severity = check.severity === "CONTEXTUAL"
        ? row.status === "ACTIVE" && !row.cancellationHistory && !row.settlementHistory && !row.returnHistory ? "ERROR" : "REVIEW"
        : check.severity;
      findings.push({
      code: check.code,
      title: check.title,
      severity,
      lifecycleException: check.exception,
      record: row,
      });
    }
  }
  await client.query("ROLLBACK");
  const report = {
    audit: "ISDC financial integrity audit",
    generatedAt: new Date().toISOString(),
    database: { serverVersion: readOnly.rows[0].server_version, transactionReadOnly: true },
    schemaMode: preCorrectionAudit ? "pre-correction compatible subset" : "full correction schema",
    checksRun: selectedChecks.map(({ code, title }) => ({ code, title })),
    summary: {
      findings: findings.length,
      errors: findings.filter((finding) => finding.severity === "ERROR").length,
      reviews: findings.filter((finding) => finding.severity === "REVIEW").length,
      contextual: findings.filter((finding) => finding.severity === "CONTEXTUAL").length,
    },
    findings,
    deploymentNote: "The Sale Correction foundation and later evidence migrations add tables and future-write guards without scanning or rewriting historical financial rows. Audit findings still require review before any correction or application-level assumption is accepted.",
  };
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  if (args.has("--fail-on-error") && report.summary.errors > 0) process.exitCode = 2;
} catch (error) {
  try { await client.query("ROLLBACK"); } catch { /* connection may have failed before BEGIN */ }
  throw error;
} finally {
  await client.end().catch(() => {});
}
