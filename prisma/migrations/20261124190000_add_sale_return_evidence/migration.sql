-- Durable, per-item return evidence. This migration does not restore stock or
-- modify existing Sale, SaleItem, Payment, or InventoryMovement values.

CREATE TYPE "SaleReturnPlanStatus" AS ENUM ('DRAFT', 'CONFIRMED', 'VOIDED');
CREATE TYPE "SaleReturnPlanType" AS ENUM ('RETURN_EXPECTED', 'RETAINED_BY_CUSTOMER', 'MISSING_UNRESOLVED');
CREATE TYPE "SaleReturnInspectionOutcome" AS ENUM ('RESTOCKABLE', 'NOT_RESTOCKABLE');

CREATE TABLE "SaleReturnPlanItem" (
  "id" TEXT NOT NULL,
  "saleReturnId" TEXT NOT NULL,
  "saleItemId" TEXT NOT NULL,
  "status" "SaleReturnPlanStatus" NOT NULL DEFAULT 'DRAFT',
  "type" "SaleReturnPlanType" NOT NULL,
  "quantity" INTEGER NOT NULL,
  "reason" TEXT,
  "settlementId" TEXT,
  "approvedByUserId" TEXT,
  "approvedAt" TIMESTAMP(3),
  "plannedByUserId" TEXT NOT NULL,
  "confirmedByUserId" TEXT,
  "confirmedAt" TIMESTAMP(3),
  "voidedByUserId" TEXT,
  "voidedAt" TIMESTAMP(3),
  "voidReason" TEXT,
  "idempotencyKey" VARCHAR(100) NOT NULL,
  "payloadDigest" VARCHAR(64) NOT NULL,
  "originalProductId" TEXT NOT NULL,
  "originalProductBrandId" TEXT,
  "originalProductName" TEXT NOT NULL,
  "originalBrandName" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "SaleReturnPlanItem_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SaleReturnPlanItem_quantity_check" CHECK ("quantity" > 0),
  CONSTRAINT "SaleReturnPlanItem_payload_digest_check" CHECK ("payloadDigest" ~ '^[0-9a-f]{64}$'),
  CONSTRAINT "SaleReturnPlanItem_confirmation_check" CHECK (
    ("status" = 'DRAFT' AND "confirmedByUserId" IS NULL AND "confirmedAt" IS NULL) OR
    ("status" = 'CONFIRMED' AND "confirmedByUserId" IS NOT NULL AND "confirmedAt" IS NOT NULL) OR
    ("status" = 'VOIDED' AND "voidedByUserId" IS NOT NULL AND "voidedAt" IS NOT NULL AND length(btrim(COALESCE("voidReason", ''))) > 0)
  ),
  CONSTRAINT "SaleReturnPlanItem_retention_check" CHECK (
    "type" <> 'RETAINED_BY_CUSTOMER' OR "status" <> 'CONFIRMED' OR (
      "settlementId" IS NOT NULL AND "approvedByUserId" IS NOT NULL AND
      "approvedAt" IS NOT NULL AND length(btrim(COALESCE("reason", ''))) > 0
    )
  )
);

CREATE TABLE "SaleReturnReceipt" (
  "id" TEXT NOT NULL,
  "saleReturnId" TEXT NOT NULL,
  "receivedByUserId" TEXT NOT NULL,
  "receivedAt" TIMESTAMP(3) NOT NULL,
  "reference" VARCHAR(200),
  "notes" TEXT,
  "idempotencyKey" VARCHAR(100) NOT NULL,
  "payloadDigest" VARCHAR(64) NOT NULL,
  "finalizedByUserId" TEXT,
  "finalizedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SaleReturnReceipt_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SaleReturnReceipt_payload_digest_check" CHECK ("payloadDigest" ~ '^[0-9a-f]{64}$'),
  CONSTRAINT "SaleReturnReceipt_finalization_check" CHECK (("finalizedByUserId" IS NULL) = ("finalizedAt" IS NULL))
);

CREATE TABLE "SaleReturnReceiptItem" (
  "id" TEXT NOT NULL,
  "receiptId" TEXT NOT NULL,
  "saleItemId" TEXT NOT NULL,
  "quantity" INTEGER NOT NULL,
  "originalProductId" TEXT NOT NULL,
  "originalProductBrandId" TEXT,
  "originalProductName" TEXT NOT NULL,
  "originalBrandName" TEXT,
  "idempotencyKey" VARCHAR(100) NOT NULL,
  "payloadDigest" VARCHAR(64) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SaleReturnReceiptItem_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SaleReturnReceiptItem_quantity_check" CHECK ("quantity" > 0),
  CONSTRAINT "SaleReturnReceiptItem_payload_digest_check" CHECK ("payloadDigest" ~ '^[0-9a-f]{64}$')
);

CREATE TABLE "SaleReturnInspection" (
  "id" TEXT NOT NULL,
  "saleReturnId" TEXT NOT NULL,
  "inspectedByUserId" TEXT NOT NULL,
  "inspectedAt" TIMESTAMP(3) NOT NULL,
  "notes" TEXT,
  "idempotencyKey" VARCHAR(100) NOT NULL,
  "payloadDigest" VARCHAR(64) NOT NULL,
  "finalizedByUserId" TEXT,
  "finalizedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SaleReturnInspection_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SaleReturnInspection_payload_digest_check" CHECK ("payloadDigest" ~ '^[0-9a-f]{64}$'),
  CONSTRAINT "SaleReturnInspection_finalization_check" CHECK (("finalizedByUserId" IS NULL) = ("finalizedAt" IS NULL))
);

CREATE TABLE "SaleReturnInspectionItem" (
  "id" TEXT NOT NULL,
  "inspectionId" TEXT NOT NULL,
  "receiptItemId" TEXT NOT NULL,
  "quantity" INTEGER NOT NULL,
  "outcome" "SaleReturnInspectionOutcome" NOT NULL,
  "conditionFinding" TEXT NOT NULL,
  "idempotencyKey" VARCHAR(100) NOT NULL,
  "payloadDigest" VARCHAR(64) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SaleReturnInspectionItem_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SaleReturnInspectionItem_quantity_check" CHECK ("quantity" > 0),
  CONSTRAINT "SaleReturnInspectionItem_finding_check" CHECK (length(btrim("conditionFinding")) > 0),
  CONSTRAINT "SaleReturnInspectionItem_payload_digest_check" CHECK ("payloadDigest" ~ '^[0-9a-f]{64}$')
);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "SaleReturnDisposition") THEN
    RAISE EXCEPTION 'Return evidence migration requires review because disposition records already exist';
  END IF;
END $$;

DROP INDEX "SaleReturnDisposition_saleReturnId_saleItemId_type_key";
ALTER TABLE "SaleReturnDisposition"
  ADD COLUMN "inspectionItemId" TEXT,
  ADD COLUMN "planItemId" TEXT,
  ADD COLUMN "settlementId" TEXT,
  ADD COLUMN "idempotencyKey" VARCHAR(100) NOT NULL,
  ADD COLUMN "payloadDigest" VARCHAR(64) NOT NULL,
  ADD COLUMN "sourceIssueMovementId" TEXT,
  ADD CONSTRAINT "SaleReturnDisposition_source_check" CHECK (
    (("inspectionItemId" IS NOT NULL)::integer + ("planItemId" IS NOT NULL)::integer) = 1
  ),
  ADD CONSTRAINT "SaleReturnDisposition_payload_digest_check" CHECK ("payloadDigest" ~ '^[0-9a-f]{64}$');

CREATE UNIQUE INDEX "SaleReturnPlanItem_idempotencyKey_key" ON "SaleReturnPlanItem"("idempotencyKey");
CREATE INDEX "SaleReturnPlanItem_saleReturnId_saleItemId_idx" ON "SaleReturnPlanItem"("saleReturnId", "saleItemId");
CREATE INDEX "SaleReturnPlanItem_saleItemId_status_idx" ON "SaleReturnPlanItem"("saleItemId", "status");
CREATE UNIQUE INDEX "SaleReturnReceipt_idempotencyKey_key" ON "SaleReturnReceipt"("idempotencyKey");
CREATE INDEX "SaleReturnReceipt_saleReturnId_receivedAt_idx" ON "SaleReturnReceipt"("saleReturnId", "receivedAt");
CREATE UNIQUE INDEX "SaleReturnReceiptItem_idempotencyKey_key" ON "SaleReturnReceiptItem"("idempotencyKey");
CREATE INDEX "SaleReturnReceiptItem_receiptId_saleItemId_idx" ON "SaleReturnReceiptItem"("receiptId", "saleItemId");
CREATE INDEX "SaleReturnReceiptItem_saleItemId_idx" ON "SaleReturnReceiptItem"("saleItemId");
CREATE UNIQUE INDEX "SaleReturnInspection_idempotencyKey_key" ON "SaleReturnInspection"("idempotencyKey");
CREATE INDEX "SaleReturnInspection_saleReturnId_inspectedAt_idx" ON "SaleReturnInspection"("saleReturnId", "inspectedAt");
CREATE UNIQUE INDEX "SaleReturnInspectionItem_idempotencyKey_key" ON "SaleReturnInspectionItem"("idempotencyKey");
CREATE INDEX "SaleReturnInspectionItem_receiptItemId_idx" ON "SaleReturnInspectionItem"("receiptItemId");
CREATE UNIQUE INDEX "SaleReturnDisposition_inspectionItemId_key" ON "SaleReturnDisposition"("inspectionItemId");
CREATE UNIQUE INDEX "SaleReturnDisposition_planItemId_key" ON "SaleReturnDisposition"("planItemId");
CREATE UNIQUE INDEX "SaleReturnDisposition_idempotencyKey_key" ON "SaleReturnDisposition"("idempotencyKey");

ALTER TABLE "SaleReturnPlanItem" ADD CONSTRAINT "SaleReturnPlanItem_saleReturnId_fkey" FOREIGN KEY ("saleReturnId") REFERENCES "SaleReturn"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SaleReturnPlanItem" ADD CONSTRAINT "SaleReturnPlanItem_saleItemId_fkey" FOREIGN KEY ("saleItemId") REFERENCES "SaleItem"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SaleReturnPlanItem" ADD CONSTRAINT "SaleReturnPlanItem_settlementId_fkey" FOREIGN KEY ("settlementId") REFERENCES "SaleCancellationSettlement"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SaleReturnPlanItem" ADD CONSTRAINT "SaleReturnPlanItem_approvedByUserId_fkey" FOREIGN KEY ("approvedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SaleReturnPlanItem" ADD CONSTRAINT "SaleReturnPlanItem_plannedByUserId_fkey" FOREIGN KEY ("plannedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SaleReturnPlanItem" ADD CONSTRAINT "SaleReturnPlanItem_confirmedByUserId_fkey" FOREIGN KEY ("confirmedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SaleReturnPlanItem" ADD CONSTRAINT "SaleReturnPlanItem_voidedByUserId_fkey" FOREIGN KEY ("voidedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SaleReturnReceipt" ADD CONSTRAINT "SaleReturnReceipt_saleReturnId_fkey" FOREIGN KEY ("saleReturnId") REFERENCES "SaleReturn"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SaleReturnReceipt" ADD CONSTRAINT "SaleReturnReceipt_receivedByUserId_fkey" FOREIGN KEY ("receivedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SaleReturnReceipt" ADD CONSTRAINT "SaleReturnReceipt_finalizedByUserId_fkey" FOREIGN KEY ("finalizedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SaleReturnReceiptItem" ADD CONSTRAINT "SaleReturnReceiptItem_receiptId_fkey" FOREIGN KEY ("receiptId") REFERENCES "SaleReturnReceipt"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SaleReturnReceiptItem" ADD CONSTRAINT "SaleReturnReceiptItem_saleItemId_fkey" FOREIGN KEY ("saleItemId") REFERENCES "SaleItem"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SaleReturnInspection" ADD CONSTRAINT "SaleReturnInspection_saleReturnId_fkey" FOREIGN KEY ("saleReturnId") REFERENCES "SaleReturn"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SaleReturnInspection" ADD CONSTRAINT "SaleReturnInspection_inspectedByUserId_fkey" FOREIGN KEY ("inspectedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SaleReturnInspection" ADD CONSTRAINT "SaleReturnInspection_finalizedByUserId_fkey" FOREIGN KEY ("finalizedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SaleReturnInspectionItem" ADD CONSTRAINT "SaleReturnInspectionItem_inspectionId_fkey" FOREIGN KEY ("inspectionId") REFERENCES "SaleReturnInspection"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SaleReturnInspectionItem" ADD CONSTRAINT "SaleReturnInspectionItem_receiptItemId_fkey" FOREIGN KEY ("receiptItemId") REFERENCES "SaleReturnReceiptItem"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SaleReturnDisposition" ADD CONSTRAINT "SaleReturnDisposition_inspectionItemId_fkey" FOREIGN KEY ("inspectionItemId") REFERENCES "SaleReturnInspectionItem"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SaleReturnDisposition" ADD CONSTRAINT "SaleReturnDisposition_planItemId_fkey" FOREIGN KEY ("planItemId") REFERENCES "SaleReturnPlanItem"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SaleReturnDisposition" ADD CONSTRAINT "SaleReturnDisposition_settlementId_fkey" FOREIGN KEY ("settlementId") REFERENCES "SaleCancellationSettlement"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SaleReturnDisposition" ADD CONSTRAINT "SaleReturnDisposition_sourceIssueMovementId_fkey" FOREIGN KEY ("sourceIssueMovementId") REFERENCES "InventoryMovement"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE FUNCTION validate_sale_return_plan_item() RETURNS trigger AS $$
DECLARE
  sold_quantity INTEGER;
  item_sale_id TEXT;
  item_product_id TEXT;
  item_brand_id TEXT;
  issue_product_id TEXT;
  issue_brand_id TEXT;
  return_sale_id TEXT;
  settlement_cancellation_id TEXT;
  return_cancellation_id TEXT;
  approving_role "UserRole";
  approving_active BOOLEAN;
  accounted INTEGER;
BEGIN
  SELECT si."quantity", si."saleId", si."productId", si."productBrandId"
  INTO sold_quantity, item_sale_id, item_product_id, item_brand_id
  FROM "SaleItem" si WHERE si."id" = NEW."saleItemId" FOR UPDATE;
  SELECT c."saleId", c."id" INTO return_sale_id, return_cancellation_id
  FROM "SaleReturn" sr JOIN "SaleCancellation" c ON c."id" = sr."cancellationId"
  WHERE sr."id" = NEW."saleReturnId";
  IF sold_quantity IS NULL OR return_sale_id IS NULL OR item_sale_id <> return_sale_id THEN
    RAISE EXCEPTION 'Return plan item does not belong to cancellation Sale' USING ERRCODE='23514', CONSTRAINT='SaleReturnPlanItem_sale_check';
  END IF;
  SELECT "productId", "productBrandId" INTO issue_product_id, issue_brand_id
  FROM "InventoryMovement" WHERE "saleItemId"=NEW."saleItemId" AND "type"='SALE_ISSUE';
  IF length(btrim(NEW."originalProductName")) = 0 OR
     (issue_product_id IS NOT NULL AND (NEW."originalProductId" <> issue_product_id OR NEW."originalProductBrandId" IS DISTINCT FROM issue_brand_id)) THEN
    RAISE EXCEPTION 'Return plan inventory identity mismatch' USING ERRCODE='23514', CONSTRAINT='SaleReturnPlanItem_inventory_identity_check';
  END IF;
  IF NEW."type" = 'RETAINED_BY_CUSTOMER' AND NEW."status" = 'CONFIRMED' THEN
    SELECT "cancellationId" INTO settlement_cancellation_id FROM "SaleCancellationSettlement" WHERE "id" = NEW."settlementId";
    IF settlement_cancellation_id IS NULL OR settlement_cancellation_id <> return_cancellation_id THEN
      RAISE EXCEPTION 'Retained plan settlement does not belong to cancellation' USING ERRCODE='23514', CONSTRAINT='SaleReturnPlanItem_settlement_check';
    END IF;
    SELECT "role", "isActive" INTO approving_role, approving_active FROM "User" WHERE "id"=NEW."approvedByUserId";
    IF approving_role <> 'ADMIN' OR approving_active IS DISTINCT FROM true THEN
      RAISE EXCEPTION 'Retained goods require an active ADMIN approval' USING ERRCODE='23514', CONSTRAINT='SaleReturnPlanItem_admin_approval_check';
    END IF;
  END IF;
  SELECT COALESCE(SUM("quantity"), 0) INTO accounted FROM "SaleReturnPlanItem"
  WHERE "saleReturnId" = NEW."saleReturnId" AND "saleItemId" = NEW."saleItemId"
    AND "status" <> 'VOIDED' AND "id" <> NEW."id";
  IF accounted + NEW."quantity" > sold_quantity AND NEW."status" <> 'VOIDED' THEN
    RAISE EXCEPTION 'Return plans exceed sold quantity' USING ERRCODE='23514', CONSTRAINT='SaleReturnPlanItem_sold_quantity_check';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "SaleReturnPlanItem_quantity_guard"
BEFORE INSERT OR UPDATE ON "SaleReturnPlanItem"
FOR EACH ROW EXECUTE FUNCTION validate_sale_return_plan_item();

CREATE FUNCTION validate_sale_return_receipt_item() RETURNS trigger AS $$
DECLARE
  item_sale_id TEXT; item_product_id TEXT; item_brand_id TEXT;
  issue_product_id TEXT; issue_brand_id TEXT;
  return_id TEXT; return_sale_id TEXT; planned INTEGER; received INTEGER; receipt_finalized_at TIMESTAMP(3);
BEGIN
  SELECT "saleId", "productId", "productBrandId" INTO item_sale_id, item_product_id, item_brand_id
  FROM "SaleItem" WHERE "id" = NEW."saleItemId" FOR UPDATE;
  SELECT r."saleReturnId", c."saleId", r."finalizedAt" INTO return_id, return_sale_id, receipt_finalized_at
  FROM "SaleReturnReceipt" r JOIN "SaleReturn" sr ON sr."id"=r."saleReturnId"
  JOIN "SaleCancellation" c ON c."id"=sr."cancellationId" WHERE r."id"=NEW."receiptId";
  IF return_id IS NULL OR item_sale_id <> return_sale_id THEN
    RAISE EXCEPTION 'Receipt item does not belong to cancellation Sale' USING ERRCODE='23514', CONSTRAINT='SaleReturnReceiptItem_sale_check';
  END IF;
  IF receipt_finalized_at IS NOT NULL THEN
    RAISE EXCEPTION 'Cannot append items to a finalized receipt batch' USING ERRCODE='55000';
  END IF;
  SELECT "productId", "productBrandId" INTO issue_product_id, issue_brand_id
  FROM "InventoryMovement" WHERE "saleItemId"=NEW."saleItemId" AND "type"='SALE_ISSUE';
  IF length(btrim(NEW."originalProductName"))=0 OR
     (issue_product_id IS NOT NULL AND (NEW."originalProductId" <> issue_product_id OR NEW."originalProductBrandId" IS DISTINCT FROM issue_brand_id)) THEN
    RAISE EXCEPTION 'Receipt inventory identity mismatch' USING ERRCODE='23514', CONSTRAINT='SaleReturnReceiptItem_inventory_identity_check';
  END IF;
  SELECT COALESCE(SUM("quantity"),0) INTO planned FROM "SaleReturnPlanItem"
  WHERE "saleReturnId"=return_id AND "saleItemId"=NEW."saleItemId" AND "status"='CONFIRMED' AND "type"='RETURN_EXPECTED';
  SELECT COALESCE(SUM(ri."quantity"),0) INTO received FROM "SaleReturnReceiptItem" ri
  JOIN "SaleReturnReceipt" r ON r."id"=ri."receiptId"
  WHERE r."saleReturnId"=return_id AND ri."saleItemId"=NEW."saleItemId" AND ri."id"<>NEW."id";
  IF received + NEW."quantity" > planned THEN
    RAISE EXCEPTION 'Received quantity exceeds confirmed return plan' USING ERRCODE='23514', CONSTRAINT='SaleReturnReceiptItem_planned_quantity_check';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "SaleReturnReceiptItem_quantity_guard"
BEFORE INSERT ON "SaleReturnReceiptItem"
FOR EACH ROW EXECUTE FUNCTION validate_sale_return_receipt_item();

CREATE FUNCTION validate_sale_return_inspection_item() RETURNS trigger AS $$
DECLARE
  received INTEGER; inspected INTEGER; receipt_return_id TEXT; inspection_return_id TEXT;
  receipt_finalized_at TIMESTAMP(3); inspection_finalized_at TIMESTAMP(3);
BEGIN
  SELECT ri."quantity", r."saleReturnId", r."finalizedAt" INTO received, receipt_return_id, receipt_finalized_at
  FROM "SaleReturnReceiptItem" ri JOIN "SaleReturnReceipt" r ON r."id"=ri."receiptId"
  WHERE ri."id"=NEW."receiptItemId" FOR UPDATE OF ri;
  SELECT "saleReturnId", "finalizedAt" INTO inspection_return_id, inspection_finalized_at FROM "SaleReturnInspection" WHERE "id"=NEW."inspectionId";
  IF received IS NULL OR inspection_return_id IS NULL OR receipt_return_id <> inspection_return_id THEN
    RAISE EXCEPTION 'Inspection item belongs to a different return' USING ERRCODE='23514', CONSTRAINT='SaleReturnInspectionItem_return_check';
  END IF;
  IF receipt_finalized_at IS NULL THEN
    RAISE EXCEPTION 'Inspection requires a finalized receipt batch' USING ERRCODE='23514', CONSTRAINT='SaleReturnInspectionItem_receipt_finalized_check';
  END IF;
  IF inspection_finalized_at IS NOT NULL THEN
    RAISE EXCEPTION 'Cannot append items to a finalized inspection batch' USING ERRCODE='55000';
  END IF;
  SELECT COALESCE(SUM("quantity"),0) INTO inspected FROM "SaleReturnInspectionItem"
  WHERE "receiptItemId"=NEW."receiptItemId" AND "id"<>NEW."id";
  IF inspected + NEW."quantity" > received THEN
    RAISE EXCEPTION 'Inspected quantity exceeds received quantity' USING ERRCODE='23514', CONSTRAINT='SaleReturnInspectionItem_received_quantity_check';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "SaleReturnInspectionItem_quantity_guard"
BEFORE INSERT ON "SaleReturnInspectionItem"
FOR EACH ROW EXECUTE FUNCTION validate_sale_return_inspection_item();

DROP TRIGGER "SaleReturnDisposition_quantity_guard" ON "SaleReturnDisposition";
DROP FUNCTION validate_sale_return_disposition();

CREATE FUNCTION validate_confirmed_sale_return_disposition() RETURNS trigger AS $$
DECLARE
  source_return_id TEXT; source_sale_item_id TEXT; source_quantity INTEGER;
  source_outcome "SaleReturnInspectionOutcome"; source_plan_type "SaleReturnPlanType"; source_inspection_finalized_at TIMESTAMP(3);
  source_plan_status "SaleReturnPlanStatus"; source_settlement_id TEXT;
  item_product_id TEXT; item_brand_id TEXT;
  approving_role "UserRole"; approving_active BOOLEAN;
  issue_product_id TEXT; issue_brand_id TEXT; issue_sale_id TEXT; issue_sale_item_id TEXT; return_sale_id TEXT;
BEGIN
  SELECT "productId", "productBrandId" INTO item_product_id, item_brand_id FROM "SaleItem" WHERE "id"=NEW."saleItemId" FOR UPDATE;
  IF NEW."inspectionItemId" IS NOT NULL THEN
    SELECT i."quantity", i."outcome", ins."saleReturnId", ri."saleItemId", ins."finalizedAt"
    INTO source_quantity, source_outcome, source_return_id, source_sale_item_id, source_inspection_finalized_at
    FROM "SaleReturnInspectionItem" i JOIN "SaleReturnInspection" ins ON ins."id"=i."inspectionId"
    JOIN "SaleReturnReceiptItem" ri ON ri."id"=i."receiptItemId" WHERE i."id"=NEW."inspectionItemId";
    IF source_inspection_finalized_at IS NULL OR source_quantity <> NEW."quantity" OR source_return_id <> NEW."saleReturnId" OR source_sale_item_id <> NEW."saleItemId" OR
       (source_outcome='RESTOCKABLE' AND NEW."type"<>'RETURNED_RESTOCKABLE') OR
       (source_outcome='NOT_RESTOCKABLE' AND NEW."type"<>'RETURNED_NOT_RESTOCKABLE') THEN
      RAISE EXCEPTION 'Disposition does not match inspected evidence' USING ERRCODE='23514', CONSTRAINT='SaleReturnDisposition_inspection_check';
    END IF;
  ELSE
    SELECT "quantity", "type", "status", "saleReturnId", "saleItemId", "settlementId"
    INTO source_quantity, source_plan_type, source_plan_status, source_return_id, source_sale_item_id, source_settlement_id
    FROM "SaleReturnPlanItem" WHERE "id"=NEW."planItemId";
    IF source_plan_status <> 'CONFIRMED' OR source_quantity <> NEW."quantity" OR source_return_id <> NEW."saleReturnId" OR source_sale_item_id <> NEW."saleItemId" OR
       (source_plan_type='RETAINED_BY_CUSTOMER' AND NEW."type"<>'RETAINED_BY_CUSTOMER') OR
       (source_plan_type='MISSING_UNRESOLVED' AND NEW."type"<>'MISSING_UNRESOLVED') OR source_plan_type='RETURN_EXPECTED' THEN
      RAISE EXCEPTION 'Disposition does not match confirmed plan evidence' USING ERRCODE='23514', CONSTRAINT='SaleReturnDisposition_plan_check';
    END IF;
    IF NEW."type"='RETAINED_BY_CUSTOMER' AND (NEW."approvedByUserId" IS NULL OR NEW."approvedAt" IS NULL OR NEW."settlementId" IS NULL OR NEW."settlementId"<>source_settlement_id OR length(btrim(COALESCE(NEW."reason",'')))=0) THEN
      RAISE EXCEPTION 'Retained goods require separate ADMIN approval and settlement evidence' USING ERRCODE='23514', CONSTRAINT='SaleReturnDisposition_retention_check';
    END IF;
    IF NEW."type"='RETAINED_BY_CUSTOMER' THEN
      SELECT "role", "isActive" INTO approving_role, approving_active FROM "User" WHERE "id"=NEW."approvedByUserId";
      IF approving_role <> 'ADMIN' OR approving_active IS DISTINCT FROM true THEN
        RAISE EXCEPTION 'Retained disposition requires an active ADMIN approval' USING ERRCODE='23514', CONSTRAINT='SaleReturnDisposition_admin_approval_check';
      END IF;
    END IF;
  END IF;
  IF NEW."sourceIssueMovementId" IS NOT NULL THEN
    SELECT "productId", "productBrandId", "saleId", "saleItemId"
    INTO issue_product_id, issue_brand_id, issue_sale_id, issue_sale_item_id
    FROM "InventoryMovement" WHERE "id"=NEW."sourceIssueMovementId" AND "type"='SALE_ISSUE';
    SELECT c."saleId" INTO return_sale_id FROM "SaleReturn" sr
    JOIN "SaleCancellation" c ON c."id"=sr."cancellationId" WHERE sr."id"=NEW."saleReturnId";
  END IF;
  IF length(btrim(NEW."originalProductName"))=0 OR
     (NEW."sourceIssueMovementId" IS NOT NULL AND (issue_product_id IS NULL OR issue_sale_id<>return_sale_id OR issue_sale_item_id<>NEW."saleItemId" OR NEW."originalProductId"<>issue_product_id OR NEW."originalProductBrandId" IS DISTINCT FROM issue_brand_id)) THEN
    RAISE EXCEPTION 'Disposition inventory identity mismatch' USING ERRCODE='23514', CONSTRAINT='SaleReturnDisposition_inventory_identity_check';
  END IF;
  IF NEW."type"='RETURNED_RESTOCKABLE' AND NEW."sourceIssueMovementId" IS NULL THEN
    RAISE EXCEPTION 'Restockable disposition requires verified SALE_ISSUE provenance' USING ERRCODE='23514', CONSTRAINT='SaleReturnDisposition_provenance_check';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "SaleReturnDisposition_evidence_guard"
BEFORE INSERT ON "SaleReturnDisposition"
FOR EACH ROW EXECUTE FUNCTION validate_confirmed_sale_return_disposition();

CREATE FUNCTION protect_sale_return_plan_evidence() RETURNS trigger AS $$
BEGIN
  IF OLD."status" = 'DRAFT' THEN
    RETURN NEW;
  END IF;
  IF TG_OP='UPDATE' AND OLD."status"='CONFIRMED' AND NEW."status"='VOIDED' AND
     NEW."voidedByUserId" IS NOT NULL AND NEW."voidedAt" IS NOT NULL AND length(btrim(COALESCE(NEW."voidReason",'')))>0 AND
     OLD."saleReturnId"=NEW."saleReturnId" AND OLD."saleItemId"=NEW."saleItemId" AND OLD."type"=NEW."type" AND
     OLD."quantity"=NEW."quantity" AND OLD."idempotencyKey"=NEW."idempotencyKey" AND OLD."payloadDigest"=NEW."payloadDigest" AND
     NOT EXISTS (SELECT 1 FROM "SaleReturnDisposition" WHERE "planItemId"=OLD."id") AND
     NOT EXISTS (SELECT 1 FROM "SaleReturnReceiptItem" ri JOIN "SaleReturnReceipt" r ON r."id"=ri."receiptId" WHERE r."saleReturnId"=OLD."saleReturnId" AND ri."saleItemId"=OLD."saleItemId") THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Confirmed or voided return plans are immutable' USING ERRCODE='55000';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "SaleReturnPlanItem_immutable_guard"
BEFORE UPDATE OR DELETE ON "SaleReturnPlanItem"
FOR EACH ROW EXECUTE FUNCTION protect_sale_return_plan_evidence();

CREATE FUNCTION protect_sale_return_batch_header() RETURNS trigger AS $$
BEGIN
  IF TG_OP='DELETE' THEN
    IF OLD."finalizedAt" IS NULL THEN RETURN OLD; END IF;
    RAISE EXCEPTION 'Finalized return evidence is immutable' USING ERRCODE='55000';
  END IF;
  IF OLD."finalizedAt" IS NULL AND NEW."finalizedAt" IS NOT NULL AND NEW."finalizedByUserId" IS NOT NULL AND
     OLD."id"=NEW."id" AND OLD."saleReturnId"=NEW."saleReturnId" AND OLD."idempotencyKey"=NEW."idempotencyKey" AND OLD."payloadDigest"=NEW."payloadDigest" THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Return evidence headers only permit finalization' USING ERRCODE='55000';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "SaleReturnReceipt_immutable_guard" BEFORE UPDATE OR DELETE ON "SaleReturnReceipt" FOR EACH ROW EXECUTE FUNCTION protect_sale_return_batch_header();
CREATE TRIGGER "SaleReturnReceiptItem_immutable_guard" BEFORE UPDATE OR DELETE ON "SaleReturnReceiptItem" FOR EACH ROW EXECUTE FUNCTION prevent_immutable_sale_evidence_change();
CREATE TRIGGER "SaleReturnInspection_immutable_guard" BEFORE UPDATE OR DELETE ON "SaleReturnInspection" FOR EACH ROW EXECUTE FUNCTION protect_sale_return_batch_header();
CREATE TRIGGER "SaleReturnInspectionItem_immutable_guard" BEFORE UPDATE OR DELETE ON "SaleReturnInspectionItem" FOR EACH ROW EXECUTE FUNCTION prevent_immutable_sale_evidence_change();
CREATE TRIGGER "SaleReturnDisposition_immutable_evidence_guard" BEFORE UPDATE OR DELETE ON "SaleReturnDisposition" FOR EACH ROW EXECUTE FUNCTION prevent_immutable_sale_evidence_change();

CREATE FUNCTION validate_return_restock_evidence() RETURNS trigger AS $$
DECLARE
  disposition_type "SaleReturnDispositionType"; disposition_quantity INTEGER;
  disposition_sale_return_id TEXT; disposition_sale_item_id TEXT;
  disposition_product_id TEXT; disposition_brand_id TEXT; cancellation_sale_id TEXT;
BEGIN
  IF NEW."type" <> 'RETURN_RESTOCK' THEN RETURN NEW; END IF;
  SELECT d."type", d."quantity", d."saleReturnId", d."saleItemId", d."originalProductId", d."originalProductBrandId", c."saleId"
  INTO disposition_type, disposition_quantity, disposition_sale_return_id, disposition_sale_item_id, disposition_product_id, disposition_brand_id, cancellation_sale_id
  FROM "SaleReturnDisposition" d JOIN "SaleReturn" sr ON sr."id"=d."saleReturnId"
  JOIN "SaleCancellation" c ON c."id"=sr."cancellationId" WHERE d."id"=NEW."returnDispositionId";
  IF disposition_type <> 'RETURNED_RESTOCKABLE' OR disposition_quantity <> NEW."quantity" OR
     disposition_sale_item_id <> NEW."saleItemId" OR cancellation_sale_id <> NEW."saleId" OR
     disposition_product_id <> NEW."productId" OR disposition_brand_id IS DISTINCT FROM NEW."productBrandId" THEN
    RAISE EXCEPTION 'Return restock movement does not match verified evidence' USING ERRCODE='23514', CONSTRAINT='InventoryMovement_return_evidence_check';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "InventoryMovement_return_evidence_guard"
BEFORE INSERT ON "InventoryMovement"
FOR EACH ROW EXECUTE FUNCTION validate_return_restock_evidence();
