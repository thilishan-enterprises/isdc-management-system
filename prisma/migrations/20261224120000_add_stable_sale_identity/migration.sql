BEGIN;

-- Preserve every Sale identifier as a durable historical identity.  Existing
-- identifiers are reused intentionally so registration receipts and audit
-- evidence keep their original meaning.
CREATE TABLE "SaleIdentity" (
  "id" TEXT NOT NULL,
  "saleId" TEXT,
  "originalBillNumber" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "deletedAt" TIMESTAMP(3),
  CONSTRAINT "SaleIdentity_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SaleIdentity_saleId_key" UNIQUE ("saleId"),
  CONSTRAINT "SaleIdentity_originalBillNumber_key" UNIQUE ("originalBillNumber"),
  CONSTRAINT "SaleIdentity_saleId_fkey" FOREIGN KEY ("saleId") REFERENCES "Sale"("id") ON DELETE SET NULL ON UPDATE RESTRICT,
  CONSTRAINT "SaleIdentity_live_id_check" CHECK ("saleId" IS NULL OR "saleId" = "id")
);

INSERT INTO "SaleIdentity" ("id", "saleId", "originalBillNumber", "createdAt")
SELECT s."id", s."id", s."billNumber", s."createdAt" FROM "Sale" s;

-- A prior deletion may have removed its Sale before this identity layer was
-- installed.  The tombstone and receipt are sufficient to retain that ID.
INSERT INTO "SaleIdentity" ("id", "saleId", "originalBillNumber", "deletedAt")
SELECT t."originalSaleId", NULL, t."billNumber", t."deletedAt"
FROM "SaleDeletionTombstone" t
ON CONFLICT ("id") DO NOTHING;

-- Receipts are immutable identity evidence.  Retain any legacy receipt whose
-- live Sale and tombstone are both absent instead of fabricating a bill number.
INSERT INTO "SaleIdentity" ("id", "saleId", "originalBillNumber")
SELECT DISTINCT r."originalSaleId", NULL, NULL
FROM "SaleRegistrationSubmission" r
LEFT JOIN "SaleIdentity" i ON i."id" = r."originalSaleId"
WHERE i."id" IS NULL
ON CONFLICT ("id") DO NOTHING;

-- Each retained row keeps its existing primary key and receives an immutable
-- anchor.  The DEFAULT NULL is populated by a BEFORE INSERT trigger for live
-- Sale-linked rows created through any existing application path.
ALTER TABLE "SaleVehicle" ADD COLUMN "saleIdentityId" TEXT DEFAULT NULL;
ALTER TABLE "CollectionRestrictionEvent" ADD COLUMN "saleIdentityId" TEXT DEFAULT NULL;
ALTER TABLE "SaleItem" ADD COLUMN "saleIdentityId" TEXT DEFAULT NULL;
ALTER TABLE "SaleCorrection" ADD COLUMN "saleIdentityId" TEXT DEFAULT NULL;
ALTER TABLE "SaleScheduleRevision" ADD COLUMN "saleIdentityId" TEXT DEFAULT NULL;
ALTER TABLE "SaleCancellation" ADD COLUMN "saleIdentityId" TEXT DEFAULT NULL;
ALTER TABLE "SaleCustomerSnapshot" ADD COLUMN "saleIdentityId" TEXT DEFAULT NULL;
ALTER TABLE "Installment" ADD COLUMN "saleIdentityId" TEXT DEFAULT NULL;
ALTER TABLE "Payment" ADD COLUMN "saleIdentityId" TEXT DEFAULT NULL;
ALTER TABLE "InventoryMovement" ADD COLUMN "saleIdentityId" TEXT DEFAULT NULL;

-- Existing InventoryMovement rows are protected by an append-only trigger.
-- Temporarily replace its function inside this migration transaction so the
-- one technical identity backfill below can pass while every other mutation
-- remains rejected. The final function below restores the stricter runtime
-- behavior before this migration commits.
CREATE OR REPLACE FUNCTION public.prevent_immutable_sale_evidence_change()
RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_TABLE_NAME = 'InventoryMovement' AND TG_OP = 'UPDATE'
     AND OLD."saleIdentityId" IS NULL AND NEW."saleIdentityId" IS NOT NULL
     AND (to_jsonb(NEW) - 'saleIdentityId') IS NOT DISTINCT FROM (to_jsonb(OLD) - 'saleIdentityId')
     AND EXISTS (SELECT 1 FROM public."SaleIdentity" i WHERE i.id = NEW."saleIdentityId")
     AND (
       (NEW."saleId" IS NOT NULL AND NEW."saleIdentityId" = NEW."saleId")
       OR EXISTS (SELECT 1 FROM public."SaleItem" i WHERE i.id = NEW."saleItemId" AND i."saleIdentityId" = NEW."saleIdentityId")
       OR EXISTS (SELECT 1 FROM public."SaleCorrection" c WHERE c.id = NEW."correctionId" AND c."saleIdentityId" = NEW."saleIdentityId")
     ) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Historical sale evidence is immutable' USING ERRCODE = '55000';
END;
$$;

UPDATE "SaleVehicle" SET "saleIdentityId" = "saleId";
UPDATE "CollectionRestrictionEvent" SET "saleIdentityId" = "saleId";
UPDATE "SaleItem" SET "saleIdentityId" = "saleId";
UPDATE "SaleCorrection" SET "saleIdentityId" = "saleId";
UPDATE "SaleScheduleRevision" SET "saleIdentityId" = "saleId";
UPDATE "SaleCancellation" SET "saleIdentityId" = "saleId";
UPDATE "SaleCustomerSnapshot" SET "saleIdentityId" = "saleId";
UPDATE "Installment" SET "saleIdentityId" = "saleId";
UPDATE "Payment" SET "saleIdentityId" = "saleId";
UPDATE "InventoryMovement" SET "saleIdentityId" = "saleId" WHERE "saleId" IS NOT NULL;
-- Recover sale provenance for already detached inventory movements where the
-- normalized SaleItem or SaleCorrection link still survives.
UPDATE "InventoryMovement" m
SET "saleIdentityId" = i."saleIdentityId"
FROM "SaleItem" i
WHERE m."saleIdentityId" IS NULL AND m."saleId" IS NULL AND m."saleItemId" = i."id";
UPDATE "InventoryMovement" m
SET "saleIdentityId" = c."saleIdentityId"
FROM "SaleCorrection" c
WHERE m."saleIdentityId" IS NULL AND m."saleId" IS NULL AND m."correctionId" = c."id";

-- The SaleVehicle identity backfill queues its existing deferred consistency
-- trigger. Drain those events before changing that table's column nullability,
-- then retain deferred semantics for subsequent writes in the transaction.
SET CONSTRAINTS "SaleVehicle_history_consistent" IMMEDIATE;
SET CONSTRAINTS "SaleVehicle_history_consistent" DEFERRED;

ALTER TABLE "SaleVehicle" ALTER COLUMN "saleIdentityId" SET NOT NULL;
ALTER TABLE "CollectionRestrictionEvent" ALTER COLUMN "saleIdentityId" SET NOT NULL;
ALTER TABLE "SaleItem" ALTER COLUMN "saleIdentityId" SET NOT NULL;
ALTER TABLE "SaleCorrection" ALTER COLUMN "saleIdentityId" SET NOT NULL;
ALTER TABLE "SaleScheduleRevision" ALTER COLUMN "saleIdentityId" SET NOT NULL;
ALTER TABLE "SaleCancellation" ALTER COLUMN "saleIdentityId" SET NOT NULL;
ALTER TABLE "SaleCustomerSnapshot" ALTER COLUMN "saleIdentityId" SET NOT NULL;
ALTER TABLE "Installment" ALTER COLUMN "saleIdentityId" SET NOT NULL;
ALTER TABLE "Payment" ALTER COLUMN "saleIdentityId" SET NOT NULL;

-- Install archival integrity before loosening any live Sale references.
ALTER TABLE "SaleVehicle" ADD CONSTRAINT "SaleVehicle_saleIdentityId_fkey"
  FOREIGN KEY ("saleIdentityId") REFERENCES "SaleIdentity"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "CollectionRestrictionEvent" ADD CONSTRAINT "CollectionRestrictionEvent_saleIdentityId_fkey"
  FOREIGN KEY ("saleIdentityId") REFERENCES "SaleIdentity"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "SaleItem" ADD CONSTRAINT "SaleItem_saleIdentityId_fkey"
  FOREIGN KEY ("saleIdentityId") REFERENCES "SaleIdentity"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "SaleCorrection" ADD CONSTRAINT "SaleCorrection_saleIdentityId_fkey"
  FOREIGN KEY ("saleIdentityId") REFERENCES "SaleIdentity"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "SaleScheduleRevision" ADD CONSTRAINT "SaleScheduleRevision_saleIdentityId_fkey"
  FOREIGN KEY ("saleIdentityId") REFERENCES "SaleIdentity"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "SaleCancellation" ADD CONSTRAINT "SaleCancellation_saleIdentityId_fkey"
  FOREIGN KEY ("saleIdentityId") REFERENCES "SaleIdentity"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "SaleCustomerSnapshot" ADD CONSTRAINT "SaleCustomerSnapshot_saleIdentityId_fkey"
  FOREIGN KEY ("saleIdentityId") REFERENCES "SaleIdentity"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "Installment" ADD CONSTRAINT "Installment_saleIdentityId_fkey"
  FOREIGN KEY ("saleIdentityId") REFERENCES "SaleIdentity"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_saleIdentityId_fkey"
  FOREIGN KEY ("saleIdentityId") REFERENCES "SaleIdentity"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "InventoryMovement" ADD CONSTRAINT "InventoryMovement_saleIdentityId_fkey"
  FOREIGN KEY ("saleIdentityId") REFERENCES "SaleIdentity"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "SaleRegistrationSubmission" ADD CONSTRAINT "SaleRegistrationSubmission_originalSaleId_fkey"
  FOREIGN KEY ("originalSaleId") REFERENCES "SaleIdentity"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "SaleDeletionTombstone" ADD CONSTRAINT "SaleDeletionTombstone_originalSaleId_fkey"
  FOREIGN KEY ("originalSaleId") REFERENCES "SaleIdentity"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Move every direct Sale relationship to an optional live pointer.  Historical
-- evidence remains protected by the required saleIdentityId reference added
-- below; only the live pointer uses SET NULL on physical deletion.
ALTER TABLE "SaleVehicle" DROP CONSTRAINT "SaleVehicle_saleId_fkey";
ALTER TABLE "CollectionRestrictionEvent" DROP CONSTRAINT "CollectionRestrictionEvent_saleId_fkey";
ALTER TABLE "SaleItem" DROP CONSTRAINT "SaleItem_saleId_fkey";
ALTER TABLE "SaleCorrection" DROP CONSTRAINT "SaleCorrection_saleId_fkey";
ALTER TABLE "SaleScheduleRevision" DROP CONSTRAINT "SaleScheduleRevision_saleId_fkey";
ALTER TABLE "SaleCancellation" DROP CONSTRAINT "SaleCancellation_saleId_fkey";
ALTER TABLE "SaleCustomerSnapshot" DROP CONSTRAINT "SaleCustomerSnapshot_saleId_fkey";
ALTER TABLE "Installment" DROP CONSTRAINT "Installment_saleId_fkey";
ALTER TABLE "Payment" DROP CONSTRAINT "Payment_saleId_fkey";

ALTER TABLE "SaleVehicle" ALTER COLUMN "saleId" DROP NOT NULL;
ALTER TABLE "CollectionRestrictionEvent" ALTER COLUMN "saleId" DROP NOT NULL;
ALTER TABLE "SaleItem" ALTER COLUMN "saleId" DROP NOT NULL;
ALTER TABLE "SaleCorrection" ALTER COLUMN "saleId" DROP NOT NULL;
ALTER TABLE "SaleScheduleRevision" ALTER COLUMN "saleId" DROP NOT NULL;
ALTER TABLE "SaleCancellation" ALTER COLUMN "saleId" DROP NOT NULL;
ALTER TABLE "SaleCustomerSnapshot" ALTER COLUMN "saleId" DROP NOT NULL;
ALTER TABLE "Installment" ALTER COLUMN "saleId" DROP NOT NULL;
ALTER TABLE "Payment" ALTER COLUMN "saleId" DROP NOT NULL;

ALTER TABLE "SaleVehicle" ADD CONSTRAINT "SaleVehicle_saleId_fkey"
  FOREIGN KEY ("saleId") REFERENCES "Sale"("id") ON DELETE SET NULL ON UPDATE RESTRICT;
ALTER TABLE "CollectionRestrictionEvent" ADD CONSTRAINT "CollectionRestrictionEvent_saleId_fkey"
  FOREIGN KEY ("saleId") REFERENCES "Sale"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "SaleItem" ADD CONSTRAINT "SaleItem_saleId_fkey"
  FOREIGN KEY ("saleId") REFERENCES "Sale"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "SaleCorrection" ADD CONSTRAINT "SaleCorrection_saleId_fkey"
  FOREIGN KEY ("saleId") REFERENCES "Sale"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "SaleScheduleRevision" ADD CONSTRAINT "SaleScheduleRevision_saleId_fkey"
  FOREIGN KEY ("saleId") REFERENCES "Sale"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "SaleCancellation" ADD CONSTRAINT "SaleCancellation_saleId_fkey"
  FOREIGN KEY ("saleId") REFERENCES "Sale"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "SaleCustomerSnapshot" ADD CONSTRAINT "SaleCustomerSnapshot_saleId_fkey"
  FOREIGN KEY ("saleId") REFERENCES "Sale"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Installment" ADD CONSTRAINT "Installment_saleId_fkey"
  FOREIGN KEY ("saleId") REFERENCES "Sale"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_saleId_fkey"
  FOREIGN KEY ("saleId") REFERENCES "Sale"("id") ON DELETE SET NULL ON UPDATE CASCADE;
-- InventoryMovement has always had a nullable live Sale pointer.
ALTER TABLE "InventoryMovement" DROP CONSTRAINT "InventoryMovement_saleId_fkey";
ALTER TABLE "InventoryMovement" ADD CONSTRAINT "InventoryMovement_saleId_fkey"
  FOREIGN KEY ("saleId") REFERENCES "Sale"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "SaleVehicle" ADD CONSTRAINT "SaleVehicle_saleIdentityId_key" UNIQUE ("saleIdentityId");
ALTER TABLE "SaleCustomerSnapshot" ADD CONSTRAINT "SaleCustomerSnapshot_saleIdentityId_key" UNIQUE ("saleIdentityId");
ALTER TABLE "SaleCorrection" ADD CONSTRAINT "SaleCorrection_saleIdentityId_sequence_key" UNIQUE ("saleIdentityId", "sequence");
ALTER TABLE "SaleScheduleRevision" ADD CONSTRAINT "SaleScheduleRevision_saleIdentityId_revision_key" UNIQUE ("saleIdentityId", "revision");

CREATE OR REPLACE FUNCTION public.sale_identity_create_for_sale()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public."SaleDeletionTombstone" t WHERE t."billNumber" = NEW."billNumber")
     OR EXISTS (SELECT 1 FROM public."SaleIdentity" i WHERE i."originalBillNumber" = NEW."billNumber") THEN
    RAISE EXCEPTION 'bill identity is permanently reserved' USING ERRCODE = '23505';
  END IF;
  IF EXISTS (SELECT 1 FROM public."SaleIdentity" i WHERE i."id" = NEW."id") THEN
    RAISE EXCEPTION 'sale identity already exists' USING ERRCODE = '23505';
  END IF;
  INSERT INTO public."SaleIdentity" ("id", "saleId", "originalBillNumber", "createdAt")
  VALUES (NEW."id", NEW."id", NEW."billNumber", NEW."createdAt");
  RETURN NEW;
END;
$$;
CREATE TRIGGER "Sale_identity_after_insert"
AFTER INSERT ON "Sale" FOR EACH ROW EXECUTE FUNCTION public.sale_identity_create_for_sale();

CREATE OR REPLACE FUNCTION public.sale_identity_assert_for_sale()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public."SaleIdentity" i
    WHERE i."id" = NEW."id" AND i."saleId" = NEW."id"
  ) THEN
    RAISE EXCEPTION 'every live Sale requires its stable SaleIdentity' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER "Sale_identity_required_at_commit"
AFTER INSERT ON "Sale" DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION public.sale_identity_assert_for_sale();

CREATE OR REPLACE FUNCTION public.sale_identity_reject_bill_reuse()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW."billNumber" IS NOT DISTINCT FROM OLD."billNumber" THEN
      RETURN NEW;
    END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM public."SaleDeletionTombstone" t WHERE t."billNumber" = NEW."billNumber")
     OR EXISTS (SELECT 1 FROM public."SaleIdentity" i WHERE i."originalBillNumber" = NEW."billNumber" AND i."id" <> NEW."id") THEN
    RAISE EXCEPTION 'bill identity is permanently reserved' USING ERRCODE = '23505';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "Sale_bill_identity_guard"
BEFORE INSERT OR UPDATE OF "billNumber" ON "Sale"
FOR EACH ROW EXECUTE FUNCTION public.sale_identity_reject_bill_reuse();

CREATE OR REPLACE FUNCTION public.sale_identity_guard_reference()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE sale_id text;
DECLARE identity_id text;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW."saleIdentityId" IS DISTINCT FROM OLD."saleIdentityId" THEN
      RAISE EXCEPTION 'sale identity reference is immutable' USING ERRCODE = '23514';
    END IF;
    IF NEW."saleId" IS DISTINCT FROM OLD."saleId" THEN
      IF OLD."saleId" IS NULL OR NEW."saleId" IS NOT NULL
         OR EXISTS (SELECT 1 FROM public."Sale" s WHERE s."id" = OLD."saleId") THEN
        RAISE EXCEPTION 'live sale reference may detach only during physical Sale deletion' USING ERRCODE = '23514';
      END IF;
      RETURN NEW;
    END IF;
  END IF;

  sale_id := NEW."saleId";
  identity_id := NEW."saleIdentityId";
  IF sale_id IS NULL THEN
    IF identity_id IS NOT NULL THEN
      RAISE EXCEPTION 'historical identity cannot be assigned without its live Sale' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;
  IF identity_id IS NULL THEN NEW."saleIdentityId" := sale_id; END IF;
  IF NEW."saleIdentityId" <> sale_id OR NOT EXISTS (
    SELECT 1 FROM public."SaleIdentity" i WHERE i."id" = sale_id AND i."saleId" = sale_id
  ) THEN
    RAISE EXCEPTION 'sale identity does not match the live Sale' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.sale_identity_is_deletion_detach(old_row jsonb, new_row jsonb, sale_id text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT old_row->>'saleId' = sale_id
    AND new_row->>'saleId' IS NULL
    AND (new_row - 'saleId') IS NOT DISTINCT FROM (old_row - 'saleId')
    AND NOT EXISTS (SELECT 1 FROM public."Sale" s WHERE s."id" = sale_id)
$$;

CREATE TRIGGER "SaleVehicle_identity_guard" BEFORE INSERT OR UPDATE OF "saleId", "saleIdentityId" ON "SaleVehicle" FOR EACH ROW EXECUTE FUNCTION public.sale_identity_guard_reference();
CREATE TRIGGER "CollectionRestrictionEvent_identity_guard" BEFORE INSERT OR UPDATE OF "saleId", "saleIdentityId" ON "CollectionRestrictionEvent" FOR EACH ROW EXECUTE FUNCTION public.sale_identity_guard_reference();
CREATE TRIGGER "SaleItem_identity_guard" BEFORE INSERT OR UPDATE OF "saleId", "saleIdentityId" ON "SaleItem" FOR EACH ROW EXECUTE FUNCTION public.sale_identity_guard_reference();
CREATE TRIGGER "SaleCorrection_identity_guard" BEFORE INSERT OR UPDATE OF "saleId", "saleIdentityId" ON "SaleCorrection" FOR EACH ROW EXECUTE FUNCTION public.sale_identity_guard_reference();
CREATE TRIGGER "SaleScheduleRevision_identity_guard" BEFORE INSERT OR UPDATE OF "saleId", "saleIdentityId" ON "SaleScheduleRevision" FOR EACH ROW EXECUTE FUNCTION public.sale_identity_guard_reference();
CREATE TRIGGER "SaleCancellation_identity_guard" BEFORE INSERT OR UPDATE OF "saleId", "saleIdentityId" ON "SaleCancellation" FOR EACH ROW EXECUTE FUNCTION public.sale_identity_guard_reference();
CREATE TRIGGER "SaleCustomerSnapshot_identity_guard" BEFORE INSERT OR UPDATE OF "saleId", "saleIdentityId" ON "SaleCustomerSnapshot" FOR EACH ROW EXECUTE FUNCTION public.sale_identity_guard_reference();
CREATE TRIGGER "Installment_identity_guard" BEFORE INSERT OR UPDATE OF "saleId", "saleIdentityId" ON "Installment" FOR EACH ROW EXECUTE FUNCTION public.sale_identity_guard_reference();
CREATE TRIGGER "Payment_identity_guard" BEFORE INSERT OR UPDATE OF "saleId", "saleIdentityId" ON "Payment" FOR EACH ROW EXECUTE FUNCTION public.sale_identity_guard_reference();
-- InventoryMovement_identity_guard already enforces product/brand and return
-- provenance. Keep it intact and use a separate trigger for the Sale identity.
CREATE TRIGGER "InventoryMovement_sale_identity_guard" BEFORE INSERT OR UPDATE OF "saleId", "saleIdentityId" ON "InventoryMovement" FOR EACH ROW EXECUTE FUNCTION public.sale_identity_guard_reference();

-- Existing evidence guards remain strict except for the exact FK SET NULL
-- update required to detach a deleted live Sale. No stable identity or other
-- evidence field can change through this exception.
CREATE OR REPLACE FUNCTION settlement_guard.protect_collection_restriction_history()
RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND public.sale_identity_is_deletion_detach(to_jsonb(OLD), to_jsonb(NEW), OLD."saleId") THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Collection restriction history is immutable' USING ERRCODE = '23514';
END;
$$;

CREATE OR REPLACE FUNCTION settlement_guard.protect_sale_correction_evidence()
RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND public.sale_identity_is_deletion_detach(to_jsonb(OLD), to_jsonb(NEW), OLD."saleId") THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Sale correction evidence is immutable' USING ERRCODE = '23514';
END;
$$;

CREATE OR REPLACE FUNCTION settlement_guard.protect_corrected_sale_item()
RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.sale_identity_is_deletion_detach(to_jsonb(OLD), to_jsonb(NEW), OLD."saleId") THEN
    RETURN NEW;
  END IF;
  IF (NEW."saleId", NEW."productId", NEW."productBrandId", NEW."productName", NEW."quantity", NEW."unitPrice", NEW."lineTotal", NEW."effective")
      IS DISTINCT FROM
     (OLD."saleId", OLD."productId", OLD."productBrandId", OLD."productName", OLD."quantity", OLD."unitPrice", OLD."lineTotal", OLD."effective")
    AND NOT settlement_guard.sale_correction_schedule_same_transaction(OLD."saleId") THEN
    RAISE EXCEPTION 'Sale product changes require immutable correction evidence' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION settlement_guard.protect_corrected_installment()
RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.sale_identity_is_deletion_detach(to_jsonb(OLD), to_jsonb(NEW), OLD."saleId") THEN
    RETURN NEW;
  END IF;
  IF (NEW."saleId", NEW."installmentNumber", NEW."dueDate", NEW."scheduledAmount", NEW."scheduleCurrent")
      IS DISTINCT FROM
     (OLD."saleId", OLD."installmentNumber", OLD."dueDate", OLD."scheduledAmount", OLD."scheduleCurrent")
    AND (NOT settlement_guard.sale_correction_same_transaction(OLD."saleId") OR NOT EXISTS (
      SELECT 1 FROM public."SaleScheduleRevision" r
      WHERE r."saleId" = OLD."saleId"
        AND r.xmin::text = (pg_current_xact_id()::text::numeric % 4294967296)::text
    )) THEN
    RAISE EXCEPTION 'Installment changes require immutable schedule revision' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

-- Inventory evidence remains immutable except for the exact live Sale pointer
-- detachment required by the protected physical-deletion workflow. The stable
-- saleIdentityId and every other movement field must remain byte-for-byte
-- equivalent; the Sale row must already be absent (the FK SET NULL action).
CREATE OR REPLACE FUNCTION public.prevent_immutable_sale_evidence_change()
RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  -- This migration adds a required technical identity anchor to legacy
  -- immutable movements. Permit only the one-column NULL-to-valid backfill,
  -- and only when the preserved Sale, SaleItem, or SaleCorrection provenance
  -- identifies the same pre-created SaleIdentity. The live identity trigger
  -- is installed after these backfills and rejects later identity changes.
  IF TG_TABLE_NAME = 'InventoryMovement' AND TG_OP = 'UPDATE'
     AND OLD."saleIdentityId" IS NULL AND NEW."saleIdentityId" IS NOT NULL
     AND (to_jsonb(NEW) - 'saleIdentityId') IS NOT DISTINCT FROM (to_jsonb(OLD) - 'saleIdentityId')
     AND EXISTS (SELECT 1 FROM public."SaleIdentity" i WHERE i.id = NEW."saleIdentityId")
     AND (
       (NEW."saleId" IS NOT NULL AND NEW."saleIdentityId" = NEW."saleId")
       OR EXISTS (SELECT 1 FROM public."SaleItem" i WHERE i.id = NEW."saleItemId" AND i."saleIdentityId" = NEW."saleIdentityId")
       OR EXISTS (SELECT 1 FROM public."SaleCorrection" c WHERE c.id = NEW."correctionId" AND c."saleIdentityId" = NEW."saleIdentityId")
     ) THEN
    RETURN NEW;
  END IF;
  IF TG_TABLE_NAME = 'InventoryMovement' AND TG_OP = 'UPDATE'
     AND public.sale_identity_is_deletion_detach(to_jsonb(OLD), to_jsonb(NEW), OLD."saleId") THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Historical sale evidence is immutable' USING ERRCODE = '55000';
END;
$$;

-- The older SaleVehicle identity trigger rejected all saleId changes.  Preserve
-- aggregate identity and allow only the FK detach that follows parent deletion.
CREATE OR REPLACE FUNCTION settlement_guard.guard_sale_vehicle_identity()
RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
    OR NEW."saleIdentityId" IS DISTINCT FROM OLD."saleIdentityId"
    OR NEW."createdById" IS DISTINCT FROM OLD."createdById"
    OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt" THEN
    RAISE EXCEPTION 'SaleVehicle aggregate identity is immutable' USING ERRCODE = '55000';
  END IF;
  IF NEW."saleId" IS DISTINCT FROM OLD."saleId" AND
     (OLD."saleId" IS NULL OR NEW."saleId" IS NOT NULL OR
      EXISTS (SELECT 1 FROM public."Sale" s WHERE s."id" = OLD."saleId")) THEN
    RAISE EXCEPTION 'SaleVehicle live sale reference may detach only during physical Sale deletion' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION settlement_guard.guard_cancellation_terminal()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE x settlement_guard.cancellation_completion%ROWTYPE;
DECLARE entering boolean;
DECLARE historical_terminal boolean;
BEGIN
  IF TG_TABLE_NAME = 'SaleCancellation' AND TG_OP = 'UPDATE' THEN
    IF public.sale_identity_is_deletion_detach(to_jsonb(OLD), to_jsonb(NEW), OLD."saleId") THEN
      RETURN NEW;
    END IF;
  END IF;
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
END;
$$;

CREATE OR REPLACE FUNCTION settlement_guard.protect_completion_payment_evidence()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE sale_id text;
DECLARE parent record;
BEGIN
  IF TG_OP = 'UPDATE'
     AND public.sale_identity_is_deletion_detach(to_jsonb(OLD), to_jsonb(NEW), OLD."saleId") THEN
    RETURN NEW;
  END IF;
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
END;
$$;

CREATE OR REPLACE FUNCTION public.sale_identity_guard_history()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'sale identity is permanent historical evidence' USING ERRCODE = '23514';
  END IF;
  IF NEW."id" IS DISTINCT FROM OLD."id"
     OR NEW."originalBillNumber" IS DISTINCT FROM OLD."originalBillNumber"
     OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt"
     OR (OLD."deletedAt" IS NOT NULL AND NEW."deletedAt" IS DISTINCT FROM OLD."deletedAt") THEN
    RAISE EXCEPTION 'sale identity history is immutable' USING ERRCODE = '23514';
  END IF;
  IF NEW."saleId" IS DISTINCT FROM OLD."saleId" THEN
    IF OLD."saleId" IS NULL OR NEW."saleId" IS NOT NULL
       OR EXISTS (SELECT 1 FROM public."Sale" s WHERE s."id" = OLD."saleId") THEN
      RAISE EXCEPTION 'sale identity may detach only during physical Sale deletion' USING ERRCODE = '23514';
    END IF;
    NEW."deletedAt" := COALESCE(NEW."deletedAt", clock_timestamp());
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "SaleIdentity_history_guard"
BEFORE UPDATE OR DELETE ON "SaleIdentity"
FOR EACH ROW EXECUTE FUNCTION public.sale_identity_guard_history();

CREATE OR REPLACE FUNCTION public.sale_identity_reject_truncate()
RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog AS $$
BEGIN
  RAISE EXCEPTION 'SaleIdentity is permanent historical evidence' USING ERRCODE = '55000';
END;
$$;
CREATE TRIGGER "SaleIdentity_truncate_guard"
BEFORE TRUNCATE ON "SaleIdentity"
FOR EACH STATEMENT EXECUTE FUNCTION public.sale_identity_reject_truncate();

-- Keep the existing tombstone prerequisite. The later coordinated deletion
-- service will validate reconciliation and write this tombstone atomically;
-- direct Sale deletion without durable evidence remains rejected here.
CREATE OR REPLACE FUNCTION public.sale_identity_require_tombstone()
RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public."SaleDeletionTombstone" t
    WHERE t."originalSaleId" = OLD."id" AND t."billNumber" = OLD."billNumber"
  ) THEN
    RAISE EXCEPTION 'Sale deletion requires a matching protected tombstone' USING ERRCODE = '55000';
  END IF;
  RETURN OLD;
END;
$$;
CREATE TRIGGER "Sale_requires_tombstone_before_delete"
BEFORE DELETE ON "Sale"
FOR EACH ROW EXECUTE FUNCTION public.sale_identity_require_tombstone();

REVOKE EXECUTE ON FUNCTION public.sale_identity_create_for_sale() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.sale_identity_assert_for_sale() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.sale_identity_reject_bill_reuse() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.sale_identity_guard_reference() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.sale_identity_guard_history() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.sale_identity_reject_truncate() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.sale_identity_require_tombstone() FROM PUBLIC;
REVOKE ALL ON TABLE public."SaleIdentity" FROM PUBLIC;

CREATE INDEX "CollectionRestrictionEvent_saleIdentityId_createdAt_idx" ON "CollectionRestrictionEvent"("saleIdentityId", "createdAt");
CREATE INDEX "SaleItem_saleIdentityId_createdAt_idx" ON "SaleItem"("saleIdentityId", "createdAt");
CREATE INDEX "SaleCancellation_saleIdentityId_createdAt_idx" ON "SaleCancellation"("saleIdentityId", "createdAt");
CREATE INDEX "Installment_saleIdentityId_idx" ON "Installment"("saleIdentityId");
CREATE INDEX "Payment_saleIdentityId_idx" ON "Payment"("saleIdentityId");
CREATE INDEX "InventoryMovement_saleIdentityId_createdAt_idx" ON "InventoryMovement"("saleIdentityId", "createdAt");

COMMIT;
