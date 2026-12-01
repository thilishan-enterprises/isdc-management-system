-- Additive lifecycle foundation only. This migration does not alter existing
-- Sale, Payment, SaleItem, installment, or inventory values.

CREATE TYPE "SaleCancellationStatus" AS ENUM ('REQUESTED', 'APPROVED', 'SETTLEMENT_PENDING', 'COMPLETED', 'REJECTED', 'ABANDONED');
CREATE TYPE "SaleSettlementStatus" AS ENUM ('DRAFT', 'PENDING_REFUND', 'PENDING_RETURN', 'READY', 'COMPLETED');
CREATE TYPE "SaleRefundMethod" AS ENUM ('CASH', 'BANK_TRANSFER', 'CARD', 'CHEQUE', 'MOBILE_TRANSFER', 'OTHER');
CREATE TYPE "SaleRefundStatus" AS ENUM ('PLANNED', 'INITIATED', 'PAID', 'FAILED', 'PARTIALLY_REVERSED', 'REVERSED');
CREATE TYPE "SaleReturnStatus" AS ENUM ('REQUESTED', 'RECEIVED', 'INSPECTED', 'COMPLETED');
CREATE TYPE "SaleReturnDispositionType" AS ENUM ('RETURNED_RESTOCKABLE', 'RETURNED_NOT_RESTOCKABLE', 'RETAINED_BY_CUSTOMER', 'MISSING_UNRESOLVED');
CREATE TYPE "InventoryMovementType" AS ENUM ('SALE_ISSUE', 'RETURN_RESTOCK', 'DELETION_RESTOCK', 'MANUAL_ADJUSTMENT', 'REVERSAL');
CREATE TYPE "InventoryMovementDirection" AS ENUM ('IN', 'OUT');

CREATE TABLE "SaleCancellation" (
  "id" TEXT NOT NULL,
  "saleId" TEXT NOT NULL,
  "status" "SaleCancellationStatus" NOT NULL DEFAULT 'REQUESTED',
  "reason" TEXT NOT NULL,
  "requestedByUserId" TEXT NOT NULL,
  "approvedByUserId" TEXT,
  "approvedAt" TIMESTAMP(3),
  "rejectedByUserId" TEXT,
  "rejectedAt" TIMESTAMP(3),
  "rejectionReason" TEXT,
  "abandonedByUserId" TEXT,
  "abandonedAt" TIMESTAMP(3),
  "abandonmentReason" TEXT,
  "finalizedByUserId" TEXT,
  "finalizedAt" TIMESTAMP(3),
  "originalSaleStatus" "SaleStatus" NOT NULL,
  "originalSaleUpdatedAt" TIMESTAMP(3) NOT NULL,
  "grossReceivedSnapshot" DECIMAL(12,2) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "SaleCancellation_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SaleCancellation_reason_check" CHECK (length(btrim("reason")) > 0),
  CONSTRAINT "SaleCancellation_gross_received_check" CHECK ("grossReceivedSnapshot" >= 0),
  CONSTRAINT "SaleCancellation_original_status_check" CHECK ("originalSaleStatus" IN ('ACTIVE', 'PAID')),
  CONSTRAINT "SaleCancellation_lifecycle_check" CHECK (
    ("status" = 'REQUESTED') OR
    ("status" IN ('APPROVED', 'SETTLEMENT_PENDING') AND "approvedByUserId" IS NOT NULL AND "approvedAt" IS NOT NULL) OR
    ("status" = 'COMPLETED' AND "approvedByUserId" IS NOT NULL AND "approvedAt" IS NOT NULL AND "finalizedByUserId" IS NOT NULL AND "finalizedAt" IS NOT NULL) OR
    ("status" = 'REJECTED' AND "rejectedByUserId" IS NOT NULL AND "rejectedAt" IS NOT NULL AND length(btrim(COALESCE("rejectionReason", ''))) > 0) OR
    ("status" = 'ABANDONED' AND "abandonedByUserId" IS NOT NULL AND "abandonedAt" IS NOT NULL AND length(btrim(COALESCE("abandonmentReason", ''))) > 0)
  )
);

CREATE TABLE "SaleCancellationSettlement" (
  "id" TEXT NOT NULL,
  "cancellationId" TEXT NOT NULL,
  "status" "SaleSettlementStatus" NOT NULL DEFAULT 'DRAFT',
  "grossReceived" DECIMAL(12,2) NOT NULL,
  "approvedRetainedAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
  "retentionReason" TEXT,
  "retentionApprovedByUserId" TEXT,
  "retentionApprovedAt" TIMESTAMP(3),
  "completedByUserId" TEXT,
  "completedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "SaleCancellationSettlement_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SaleSettlement_amounts_check" CHECK (
    "grossReceived" >= 0 AND
    "approvedRetainedAmount" >= 0 AND
    "approvedRetainedAmount" <= "grossReceived"
  ),
  CONSTRAINT "SaleSettlement_retention_approval_check" CHECK (
    "approvedRetainedAmount" = 0 OR (
      "retentionApprovedByUserId" IS NOT NULL AND
      "retentionApprovedAt" IS NOT NULL AND
      length(btrim(COALESCE("retentionReason", ''))) > 0
    )
  ),
  CONSTRAINT "SaleSettlement_completion_check" CHECK (
    "status" <> 'COMPLETED' OR ("completedByUserId" IS NOT NULL AND "completedAt" IS NOT NULL)
  )
);

CREATE TABLE "SaleRefund" (
  "id" TEXT NOT NULL,
  "settlementId" TEXT NOT NULL,
  "amount" DECIMAL(12,2) NOT NULL,
  "method" "SaleRefundMethod" NOT NULL,
  "recipient" VARCHAR(200) NOT NULL,
  "reference" VARCHAR(200),
  "status" "SaleRefundStatus" NOT NULL DEFAULT 'PLANNED',
  "idempotencyKey" VARCHAR(64) NOT NULL,
  "requestedByUserId" TEXT NOT NULL,
  "confirmedByUserId" TEXT,
  "plannedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "initiatedAt" TIMESTAMP(3),
  "paidAt" TIMESTAMP(3),
  "failedAt" TIMESTAMP(3),
  "failureReason" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "SaleRefund_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SaleRefund_amount_check" CHECK ("amount" > 0),
  CONSTRAINT "SaleRefund_recipient_check" CHECK (length(btrim("recipient")) > 0),
  CONSTRAINT "SaleRefund_reference_check" CHECK (
    "method" = 'CASH' OR length(btrim(COALESCE("reference", ''))) > 0
  ),
  CONSTRAINT "SaleRefund_state_check" CHECK (
    ("status" = 'PLANNED') OR
    ("status" = 'INITIATED' AND "initiatedAt" IS NOT NULL) OR
    ("status" IN ('PAID', 'PARTIALLY_REVERSED', 'REVERSED') AND "initiatedAt" IS NOT NULL AND "paidAt" IS NOT NULL AND "confirmedByUserId" IS NOT NULL) OR
    ("status" = 'FAILED' AND "failedAt" IS NOT NULL AND length(btrim(COALESCE("failureReason", ''))) > 0)
  )
);

CREATE TABLE "SaleRefundReversal" (
  "id" TEXT NOT NULL,
  "refundId" TEXT NOT NULL,
  "amount" DECIMAL(12,2) NOT NULL,
  "reason" TEXT NOT NULL,
  "reference" VARCHAR(200),
  "idempotencyKey" VARCHAR(64) NOT NULL,
  "reversedByUserId" TEXT NOT NULL,
  "approvedByUserId" TEXT NOT NULL,
  "reversedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SaleRefundReversal_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SaleRefundReversal_amount_check" CHECK ("amount" > 0),
  CONSTRAINT "SaleRefundReversal_reason_check" CHECK (length(btrim("reason")) > 0)
);

CREATE TABLE "SaleReturn" (
  "id" TEXT NOT NULL,
  "cancellationId" TEXT NOT NULL,
  "status" "SaleReturnStatus" NOT NULL DEFAULT 'REQUESTED',
  "requestedByUserId" TEXT NOT NULL,
  "receivedByUserId" TEXT,
  "receivedAt" TIMESTAMP(3),
  "inspectedByUserId" TEXT,
  "inspectedAt" TIMESTAMP(3),
  "completedByUserId" TEXT,
  "completedAt" TIMESTAMP(3),
  "notes" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "SaleReturn_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SaleReturn_lifecycle_check" CHECK (
    ("status" = 'REQUESTED') OR
    ("status" = 'RECEIVED' AND "receivedByUserId" IS NOT NULL AND "receivedAt" IS NOT NULL) OR
    ("status" = 'INSPECTED' AND "receivedByUserId" IS NOT NULL AND "receivedAt" IS NOT NULL AND "inspectedByUserId" IS NOT NULL AND "inspectedAt" IS NOT NULL) OR
    ("status" = 'COMPLETED' AND "receivedByUserId" IS NOT NULL AND "receivedAt" IS NOT NULL AND "inspectedByUserId" IS NOT NULL AND "inspectedAt" IS NOT NULL AND "completedByUserId" IS NOT NULL AND "completedAt" IS NOT NULL)
  )
);

CREATE TABLE "SaleReturnDisposition" (
  "id" TEXT NOT NULL,
  "saleReturnId" TEXT NOT NULL,
  "saleItemId" TEXT NOT NULL,
  "type" "SaleReturnDispositionType" NOT NULL,
  "quantity" INTEGER NOT NULL,
  "reason" TEXT,
  "settlementReference" VARCHAR(200),
  "approvedByUserId" TEXT,
  "approvedAt" TIMESTAMP(3),
  "originalProductId" TEXT NOT NULL,
  "originalProductBrandId" TEXT,
  "originalProductName" TEXT NOT NULL,
  "originalBrandName" TEXT,
  "notes" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "SaleReturnDisposition_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SaleReturnDisposition_quantity_check" CHECK ("quantity" > 0),
  CONSTRAINT "SaleReturnDisposition_identity_check" CHECK (
    length(btrim("originalProductId")) > 0 AND length(btrim("originalProductName")) > 0
  ),
  CONSTRAINT "SaleReturnDisposition_retained_approval_check" CHECK (
    "type" <> 'RETAINED_BY_CUSTOMER' OR (
      "approvedByUserId" IS NOT NULL AND
      "approvedAt" IS NOT NULL AND
      length(btrim(COALESCE("reason", ''))) > 0
    )
  )
);

CREATE TABLE "InventoryMovement" (
  "id" TEXT NOT NULL,
  "productId" TEXT NOT NULL,
  "productBrandId" TEXT,
  "productNameSnapshot" TEXT NOT NULL,
  "productBrandIdSnapshot" TEXT,
  "brandNameSnapshot" TEXT,
  "type" "InventoryMovementType" NOT NULL,
  "direction" "InventoryMovementDirection" NOT NULL,
  "quantity" INTEGER NOT NULL,
  "saleId" TEXT,
  "saleItemId" TEXT,
  "returnDispositionId" TEXT,
  "actorUserId" TEXT NOT NULL,
  "reason" TEXT NOT NULL,
  "originatingEventKey" VARCHAR(100) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "InventoryMovement_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "InventoryMovement_quantity_check" CHECK ("quantity" > 0),
  CONSTRAINT "InventoryMovement_reason_check" CHECK (length(btrim("reason")) > 0),
  CONSTRAINT "InventoryMovement_snapshot_check" CHECK (
    length(btrim("productNameSnapshot")) > 0 AND
    "productBrandId" IS NOT DISTINCT FROM "productBrandIdSnapshot" AND
    (("productBrandId" IS NULL AND "brandNameSnapshot" IS NULL) OR
     ("productBrandId" IS NOT NULL AND length(btrim(COALESCE("brandNameSnapshot", ''))) > 0))
  ),
  CONSTRAINT "InventoryMovement_direction_check" CHECK (
    ("type" = 'SALE_ISSUE' AND "direction" = 'OUT') OR
    ("type" IN ('RETURN_RESTOCK', 'DELETION_RESTOCK') AND "direction" = 'IN') OR
    ("type" IN ('MANUAL_ADJUSTMENT', 'REVERSAL'))
  ),
  CONSTRAINT "InventoryMovement_return_link_check" CHECK (
    ("type" = 'RETURN_RESTOCK' AND "returnDispositionId" IS NOT NULL) OR
    ("type" <> 'RETURN_RESTOCK' AND "returnDispositionId" IS NULL)
  )
);

CREATE TABLE "SaleDeletionTombstone" (
  "id" TEXT NOT NULL,
  "originalSaleId" TEXT NOT NULL,
  "billNumber" TEXT NOT NULL,
  "deletedByUserId" TEXT NOT NULL,
  "approvedByUserId" TEXT NOT NULL,
  "deletionReason" TEXT NOT NULL,
  "originalStatus" "SaleStatus" NOT NULL,
  "originalTotalAmount" DECIMAL(12,2) NOT NULL,
  "originalAdvancePayment" DECIMAL(12,2) NOT NULL,
  "paymentCount" INTEGER NOT NULL,
  "postedPaymentTotal" DECIMAL(12,2) NOT NULL,
  "refundCount" INTEGER NOT NULL,
  "settlementCount" INTEGER NOT NULL,
  "writeOffHistoryPresent" BOOLEAN NOT NULL,
  "inventoryCorrectionVerified" BOOLEAN NOT NULL,
  "inventoryCorrectionReference" VARCHAR(200),
  "financialEligibilityEvidence" JSONB NOT NULL,
  "inventoryCorrectionEvidence" JSONB NOT NULL,
  "deletedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SaleDeletionTombstone_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SaleDeletionTombstone_reason_check" CHECK (length(btrim("deletionReason")) > 0),
  CONSTRAINT "SaleDeletionTombstone_financial_check" CHECK (
    "originalTotalAmount" >= 0 AND "originalAdvancePayment" = 0 AND
    "paymentCount" = 0 AND "postedPaymentTotal" = 0 AND
    "refundCount" = 0 AND "settlementCount" = 0 AND
    "writeOffHistoryPresent" = false
  ),
  CONSTRAINT "SaleDeletionTombstone_inventory_check" CHECK (
    "inventoryCorrectionVerified" = true AND
    length(btrim(COALESCE("inventoryCorrectionReference", ''))) > 0
  )
);

CREATE INDEX "SaleCancellation_saleId_createdAt_idx" ON "SaleCancellation"("saleId", "createdAt");
CREATE INDEX "SaleCancellation_status_createdAt_idx" ON "SaleCancellation"("status", "createdAt");
CREATE UNIQUE INDEX "SaleCancellation_one_active_per_sale_key" ON "SaleCancellation"("saleId") WHERE "status" IN ('REQUESTED', 'APPROVED', 'SETTLEMENT_PENDING');
CREATE UNIQUE INDEX "SaleCancellationSettlement_cancellationId_key" ON "SaleCancellationSettlement"("cancellationId");
CREATE INDEX "SaleCancellationSettlement_status_updatedAt_idx" ON "SaleCancellationSettlement"("status", "updatedAt");
CREATE UNIQUE INDEX "SaleRefund_idempotencyKey_key" ON "SaleRefund"("idempotencyKey");
CREATE INDEX "SaleRefund_settlementId_status_idx" ON "SaleRefund"("settlementId", "status");
CREATE INDEX "SaleRefund_paidAt_idx" ON "SaleRefund"("paidAt");
CREATE UNIQUE INDEX "SaleRefundReversal_idempotencyKey_key" ON "SaleRefundReversal"("idempotencyKey");
CREATE INDEX "SaleRefundReversal_refundId_reversedAt_idx" ON "SaleRefundReversal"("refundId", "reversedAt");
CREATE UNIQUE INDEX "SaleReturn_cancellationId_key" ON "SaleReturn"("cancellationId");
CREATE INDEX "SaleReturn_status_updatedAt_idx" ON "SaleReturn"("status", "updatedAt");
CREATE INDEX "SaleReturnDisposition_saleItemId_idx" ON "SaleReturnDisposition"("saleItemId");
CREATE INDEX "SaleReturnDisposition_type_createdAt_idx" ON "SaleReturnDisposition"("type", "createdAt");
CREATE UNIQUE INDEX "SaleReturnDisposition_saleReturnId_saleItemId_type_key" ON "SaleReturnDisposition"("saleReturnId", "saleItemId", "type");
CREATE UNIQUE INDEX "InventoryMovement_returnDispositionId_key" ON "InventoryMovement"("returnDispositionId");
CREATE UNIQUE INDEX "InventoryMovement_originatingEventKey_key" ON "InventoryMovement"("originatingEventKey");
CREATE UNIQUE INDEX "InventoryMovement_one_sale_issue_per_item_key" ON "InventoryMovement"("saleItemId") WHERE "type" = 'SALE_ISSUE' AND "saleItemId" IS NOT NULL;
CREATE INDEX "InventoryMovement_productId_createdAt_idx" ON "InventoryMovement"("productId", "createdAt");
CREATE INDEX "InventoryMovement_productBrandId_createdAt_idx" ON "InventoryMovement"("productBrandId", "createdAt");
CREATE INDEX "InventoryMovement_saleId_createdAt_idx" ON "InventoryMovement"("saleId", "createdAt");
CREATE UNIQUE INDEX "SaleDeletionTombstone_originalSaleId_key" ON "SaleDeletionTombstone"("originalSaleId");
CREATE UNIQUE INDEX "SaleDeletionTombstone_billNumber_key" ON "SaleDeletionTombstone"("billNumber");
CREATE INDEX "SaleDeletionTombstone_deletedAt_idx" ON "SaleDeletionTombstone"("deletedAt");

ALTER TABLE "SaleCancellation" ADD CONSTRAINT "SaleCancellation_saleId_fkey" FOREIGN KEY ("saleId") REFERENCES "Sale"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SaleCancellation" ADD CONSTRAINT "SaleCancellation_requestedByUserId_fkey" FOREIGN KEY ("requestedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SaleCancellation" ADD CONSTRAINT "SaleCancellation_approvedByUserId_fkey" FOREIGN KEY ("approvedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SaleCancellation" ADD CONSTRAINT "SaleCancellation_rejectedByUserId_fkey" FOREIGN KEY ("rejectedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SaleCancellation" ADD CONSTRAINT "SaleCancellation_abandonedByUserId_fkey" FOREIGN KEY ("abandonedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SaleCancellation" ADD CONSTRAINT "SaleCancellation_finalizedByUserId_fkey" FOREIGN KEY ("finalizedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SaleCancellationSettlement" ADD CONSTRAINT "SaleCancellationSettlement_cancellationId_fkey" FOREIGN KEY ("cancellationId") REFERENCES "SaleCancellation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SaleCancellationSettlement" ADD CONSTRAINT "SaleCancellationSettlement_retentionApprovedByUserId_fkey" FOREIGN KEY ("retentionApprovedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SaleCancellationSettlement" ADD CONSTRAINT "SaleCancellationSettlement_completedByUserId_fkey" FOREIGN KEY ("completedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SaleRefund" ADD CONSTRAINT "SaleRefund_settlementId_fkey" FOREIGN KEY ("settlementId") REFERENCES "SaleCancellationSettlement"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SaleRefund" ADD CONSTRAINT "SaleRefund_requestedByUserId_fkey" FOREIGN KEY ("requestedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SaleRefund" ADD CONSTRAINT "SaleRefund_confirmedByUserId_fkey" FOREIGN KEY ("confirmedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SaleRefundReversal" ADD CONSTRAINT "SaleRefundReversal_refundId_fkey" FOREIGN KEY ("refundId") REFERENCES "SaleRefund"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SaleRefundReversal" ADD CONSTRAINT "SaleRefundReversal_reversedByUserId_fkey" FOREIGN KEY ("reversedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SaleRefundReversal" ADD CONSTRAINT "SaleRefundReversal_approvedByUserId_fkey" FOREIGN KEY ("approvedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SaleReturn" ADD CONSTRAINT "SaleReturn_cancellationId_fkey" FOREIGN KEY ("cancellationId") REFERENCES "SaleCancellation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SaleReturn" ADD CONSTRAINT "SaleReturn_requestedByUserId_fkey" FOREIGN KEY ("requestedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SaleReturn" ADD CONSTRAINT "SaleReturn_receivedByUserId_fkey" FOREIGN KEY ("receivedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SaleReturn" ADD CONSTRAINT "SaleReturn_inspectedByUserId_fkey" FOREIGN KEY ("inspectedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SaleReturn" ADD CONSTRAINT "SaleReturn_completedByUserId_fkey" FOREIGN KEY ("completedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SaleReturnDisposition" ADD CONSTRAINT "SaleReturnDisposition_saleReturnId_fkey" FOREIGN KEY ("saleReturnId") REFERENCES "SaleReturn"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SaleReturnDisposition" ADD CONSTRAINT "SaleReturnDisposition_saleItemId_fkey" FOREIGN KEY ("saleItemId") REFERENCES "SaleItem"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SaleReturnDisposition" ADD CONSTRAINT "SaleReturnDisposition_approvedByUserId_fkey" FOREIGN KEY ("approvedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "InventoryMovement" ADD CONSTRAINT "InventoryMovement_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "InventoryMovement" ADD CONSTRAINT "InventoryMovement_productBrandId_fkey" FOREIGN KEY ("productBrandId") REFERENCES "ProductBrand"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "InventoryMovement" ADD CONSTRAINT "InventoryMovement_saleId_fkey" FOREIGN KEY ("saleId") REFERENCES "Sale"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "InventoryMovement" ADD CONSTRAINT "InventoryMovement_saleItemId_fkey" FOREIGN KEY ("saleItemId") REFERENCES "SaleItem"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "InventoryMovement" ADD CONSTRAINT "InventoryMovement_returnDispositionId_fkey" FOREIGN KEY ("returnDispositionId") REFERENCES "SaleReturnDisposition"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "InventoryMovement" ADD CONSTRAINT "InventoryMovement_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SaleDeletionTombstone" ADD CONSTRAINT "SaleDeletionTombstone_deletedByUserId_fkey" FOREIGN KEY ("deletedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SaleDeletionTombstone" ADD CONSTRAINT "SaleDeletionTombstone_approvedByUserId_fkey" FOREIGN KEY ("approvedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Serialize and validate aggregate refund obligations at the settlement row.
CREATE FUNCTION validate_sale_refund_amount() RETURNS trigger AS $$
DECLARE
  settlement_gross DECIMAL(12,2);
  settlement_retained DECIMAL(12,2);
  other_paid DECIMAL(12,2);
  reversed DECIMAL(12,2);
BEGIN
  IF NEW."status" NOT IN ('PAID', 'PARTIALLY_REVERSED', 'REVERSED') THEN
    RETURN NEW;
  END IF;

  SELECT "grossReceived", "approvedRetainedAmount"
  INTO settlement_gross, settlement_retained
  FROM "SaleCancellationSettlement"
  WHERE "id" = NEW."settlementId"
  FOR UPDATE;

  SELECT COALESCE(SUM("amount"), 0) INTO other_paid
  FROM "SaleRefund"
  WHERE "settlementId" = NEW."settlementId"
    AND "id" <> NEW."id"
    AND "status" IN ('PAID', 'PARTIALLY_REVERSED', 'REVERSED');

  SELECT COALESCE(SUM(rr."amount"), 0) INTO reversed
  FROM "SaleRefundReversal" rr
  JOIN "SaleRefund" r ON r."id" = rr."refundId"
  WHERE r."settlementId" = NEW."settlementId";

  IF other_paid + NEW."amount" - reversed + settlement_retained > settlement_gross THEN
    RAISE EXCEPTION 'Refund exceeds the approved settlement obligation' USING ERRCODE = '23514', CONSTRAINT = 'SaleRefund_settlement_limit_check';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "SaleRefund_amount_guard"
BEFORE INSERT OR UPDATE OF "amount", "status", "settlementId" ON "SaleRefund"
FOR EACH ROW EXECUTE FUNCTION validate_sale_refund_amount();

CREATE FUNCTION validate_sale_settlement_amount() RETURNS trigger AS $$
DECLARE
  paid DECIMAL(12,2);
  reversed DECIMAL(12,2);
BEGIN
  SELECT COALESCE(SUM("amount"), 0) INTO paid
  FROM "SaleRefund"
  WHERE "settlementId" = NEW."id"
    AND "status" IN ('PAID', 'PARTIALLY_REVERSED', 'REVERSED');

  SELECT COALESCE(SUM(rr."amount"), 0) INTO reversed
  FROM "SaleRefundReversal" rr
  JOIN "SaleRefund" r ON r."id" = rr."refundId"
  WHERE r."settlementId" = NEW."id";

  IF paid - reversed + NEW."approvedRetainedAmount" > NEW."grossReceived" THEN
    RAISE EXCEPTION 'Settlement retention exceeds the remaining obligation' USING ERRCODE = '23514', CONSTRAINT = 'SaleSettlement_obligation_check';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "SaleSettlement_amount_guard"
BEFORE UPDATE OF "grossReceived", "approvedRetainedAmount" ON "SaleCancellationSettlement"
FOR EACH ROW EXECUTE FUNCTION validate_sale_settlement_amount();

CREATE FUNCTION validate_sale_refund_reversal() RETURNS trigger AS $$
DECLARE
  refund_amount DECIMAL(12,2);
  refund_status "SaleRefundStatus";
  prior_reversals DECIMAL(12,2);
BEGIN
  SELECT "amount", "status" INTO refund_amount, refund_status
  FROM "SaleRefund" WHERE "id" = NEW."refundId" FOR UPDATE;

  IF refund_status NOT IN ('PAID', 'PARTIALLY_REVERSED') THEN
    RAISE EXCEPTION 'Only a paid refund can be reversed' USING ERRCODE = '23514', CONSTRAINT = 'SaleRefundReversal_paid_refund_check';
  END IF;

  SELECT COALESCE(SUM("amount"), 0) INTO prior_reversals
  FROM "SaleRefundReversal"
  WHERE "refundId" = NEW."refundId" AND "id" <> NEW."id";

  IF prior_reversals + NEW."amount" > refund_amount THEN
    RAISE EXCEPTION 'Refund reversal exceeds the paid refund' USING ERRCODE = '23514', CONSTRAINT = 'SaleRefundReversal_total_check';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "SaleRefundReversal_amount_guard"
BEFORE INSERT OR UPDATE OF "amount", "refundId" ON "SaleRefundReversal"
FOR EACH ROW EXECUTE FUNCTION validate_sale_refund_reversal();

-- Lock the SaleItem while checking that all disposition rows stay within the
-- sold quantity and belong to the same Sale as the cancellation request.
CREATE FUNCTION validate_sale_return_disposition() RETURNS trigger AS $$
DECLARE
  sold_quantity INTEGER;
  item_sale_id TEXT;
  item_product_id TEXT;
  item_brand_id TEXT;
  cancellation_sale_id TEXT;
  disposed_quantity INTEGER;
BEGIN
  SELECT "quantity", "saleId", "productId", "productBrandId"
  INTO sold_quantity, item_sale_id, item_product_id, item_brand_id
  FROM "SaleItem" WHERE "id" = NEW."saleItemId" FOR UPDATE;

  SELECT c."saleId" INTO cancellation_sale_id
  FROM "SaleReturn" sr
  JOIN "SaleCancellation" c ON c."id" = sr."cancellationId"
  WHERE sr."id" = NEW."saleReturnId";

  IF item_sale_id IS NULL OR cancellation_sale_id IS NULL OR item_sale_id <> cancellation_sale_id THEN
    RAISE EXCEPTION 'Return disposition does not belong to the cancellation Sale' USING ERRCODE = '23514', CONSTRAINT = 'SaleReturnDisposition_sale_check';
  END IF;

  IF NEW."originalProductId" <> item_product_id OR NEW."originalProductBrandId" IS DISTINCT FROM item_brand_id THEN
    RAISE EXCEPTION 'Return inventory identity does not match the SaleItem' USING ERRCODE = '23514', CONSTRAINT = 'SaleReturnDisposition_inventory_identity_check';
  END IF;

  SELECT COALESCE(SUM("quantity"), 0) INTO disposed_quantity
  FROM "SaleReturnDisposition"
  WHERE "saleItemId" = NEW."saleItemId" AND "id" <> NEW."id";

  IF disposed_quantity + NEW."quantity" > sold_quantity THEN
    RAISE EXCEPTION 'Return dispositions exceed the sold quantity' USING ERRCODE = '23514', CONSTRAINT = 'SaleReturnDisposition_sold_quantity_check';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "SaleReturnDisposition_quantity_guard"
BEFORE INSERT OR UPDATE OF "saleReturnId", "saleItemId", "quantity", "originalProductId", "originalProductBrandId" ON "SaleReturnDisposition"
FOR EACH ROW EXECUTE FUNCTION validate_sale_return_disposition();

-- A return movement can only originate from a physically returned,
-- restockable disposition and must use its preserved inventory identity.
CREATE FUNCTION validate_inventory_movement_identity() RETURNS trigger AS $$
DECLARE
  brand_product_id TEXT;
  disposition_type "SaleReturnDispositionType";
  original_product_id TEXT;
  original_brand_id TEXT;
BEGIN
  IF NEW."productBrandId" IS NOT NULL THEN
    SELECT "productId" INTO brand_product_id FROM "ProductBrand" WHERE "id" = NEW."productBrandId";
    IF brand_product_id IS NULL OR brand_product_id <> NEW."productId" THEN
      RAISE EXCEPTION 'ProductBrand does not belong to Product' USING ERRCODE = '23514', CONSTRAINT = 'InventoryMovement_product_brand_check';
    END IF;
  END IF;

  IF NEW."returnDispositionId" IS NOT NULL THEN
    SELECT "type", "originalProductId", "originalProductBrandId"
    INTO disposition_type, original_product_id, original_brand_id
    FROM "SaleReturnDisposition" WHERE "id" = NEW."returnDispositionId";

    IF disposition_type <> 'RETURNED_RESTOCKABLE' OR NEW."type" <> 'RETURN_RESTOCK' OR NEW."direction" <> 'IN' THEN
      RAISE EXCEPTION 'Only restockable returns can create return inventory movements' USING ERRCODE = '23514', CONSTRAINT = 'InventoryMovement_restockable_return_check';
    END IF;
    IF NEW."productId" <> original_product_id OR NEW."productBrandId" IS DISTINCT FROM original_brand_id THEN
      RAISE EXCEPTION 'Inventory movement destination differs from the preserved identity' USING ERRCODE = '23514', CONSTRAINT = 'InventoryMovement_return_identity_check';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "InventoryMovement_identity_guard"
BEFORE INSERT OR UPDATE OF "productId", "productBrandId", "type", "direction", "returnDispositionId" ON "InventoryMovement"
FOR EACH ROW EXECUTE FUNCTION validate_inventory_movement_identity();

-- Ledger movements, refund reversals, and deletion tombstones are append-only
-- evidence. Corrections must be represented by new compensating records.
CREATE FUNCTION prevent_immutable_sale_evidence_change() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'Historical sale evidence is immutable' USING ERRCODE = '55000';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "InventoryMovement_immutable_guard"
BEFORE UPDATE OR DELETE ON "InventoryMovement"
FOR EACH ROW EXECUTE FUNCTION prevent_immutable_sale_evidence_change();

CREATE TRIGGER "SaleRefundReversal_immutable_guard"
BEFORE UPDATE OR DELETE ON "SaleRefundReversal"
FOR EACH ROW EXECUTE FUNCTION prevent_immutable_sale_evidence_change();

CREATE TRIGGER "SaleDeletionTombstone_immutable_guard"
BEFORE UPDATE OR DELETE ON "SaleDeletionTombstone"
FOR EACH ROW EXECUTE FUNCTION prevent_immutable_sale_evidence_change();
