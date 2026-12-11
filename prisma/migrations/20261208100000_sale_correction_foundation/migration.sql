BEGIN;

ALTER TABLE "Installment"
  ADD COLUMN "scheduleCurrent" BOOLEAN NOT NULL DEFAULT TRUE;

CREATE TABLE "SaleCorrection" (
  "id" TEXT NOT NULL,
  "saleId" TEXT NOT NULL,
  "actorId" TEXT NOT NULL,
  "sequence" INTEGER NOT NULL,
  "requestKey" UUID NOT NULL,
  "requestDigest" VARCHAR(64) NOT NULL,
  "reason" VARCHAR(2000) NOT NULL,
  "beforeData" JSONB NOT NULL,
  "afterData" JSONB NOT NULL,
  "impact" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SaleCorrection_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SaleCorrection_sequence_check" CHECK ("sequence" > 0),
  CONSTRAINT "SaleCorrection_reason_check" CHECK (length(btrim("reason")) > 0),
  CONSTRAINT "SaleCorrection_digest_check" CHECK ("requestDigest" ~ '^[0-9a-f]{64}$')
);

CREATE UNIQUE INDEX "SaleCorrection_saleId_sequence_key" ON "SaleCorrection"("saleId", "sequence");
CREATE UNIQUE INDEX "SaleCorrection_actorId_requestKey_key" ON "SaleCorrection"("actorId", "requestKey");
CREATE INDEX "SaleCorrection_saleId_createdAt_idx" ON "SaleCorrection"("saleId", "createdAt");
ALTER TABLE "SaleCorrection"
  ADD CONSTRAINT "SaleCorrection_saleId_fkey" FOREIGN KEY ("saleId") REFERENCES "Sale"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "SaleCorrection_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "SaleScheduleRevision" (
  "id" TEXT NOT NULL,
  "saleId" TEXT NOT NULL,
  "correctionId" TEXT NOT NULL,
  "revision" INTEGER NOT NULL,
  "effectiveAt" TIMESTAMP(3) NOT NULL,
  "beforeData" JSONB NOT NULL,
  "afterData" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SaleScheduleRevision_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SaleScheduleRevision_revision_check" CHECK ("revision" > 0)
);

CREATE UNIQUE INDEX "SaleScheduleRevision_correctionId_key" ON "SaleScheduleRevision"("correctionId");
CREATE UNIQUE INDEX "SaleScheduleRevision_saleId_revision_key" ON "SaleScheduleRevision"("saleId", "revision");
CREATE INDEX "SaleScheduleRevision_saleId_effectiveAt_idx" ON "SaleScheduleRevision"("saleId", "effectiveAt");
ALTER TABLE "SaleScheduleRevision"
  ADD CONSTRAINT "SaleScheduleRevision_saleId_fkey" FOREIGN KEY ("saleId") REFERENCES "Sale"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "SaleScheduleRevision_correctionId_fkey" FOREIGN KEY ("correctionId") REFERENCES "SaleCorrection"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE FUNCTION settlement_guard.sale_correction_same_transaction(target_sale_id text) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM public."SaleCorrection" c
    WHERE c."saleId" = target_sale_id
      AND c.xmin::text = (pg_current_xact_id()::text::numeric % 4294967296)::text
  )
$$;

CREATE FUNCTION settlement_guard.sale_correction_schedule_same_transaction(target_sale_id text) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT settlement_guard.sale_correction_same_transaction(target_sale_id)
    AND EXISTS (
      SELECT 1 FROM public."SaleScheduleRevision" r
      WHERE r."saleId" = target_sale_id
        AND r.xmin::text = (pg_current_xact_id()::text::numeric % 4294967296)::text
    )
$$;

CREATE FUNCTION settlement_guard.protect_sale_correction_evidence() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'Sale correction evidence is immutable' USING ERRCODE = '23514';
END $$;

CREATE TRIGGER "SaleCorrection_immutable"
  BEFORE UPDATE OR DELETE ON "SaleCorrection"
  FOR EACH ROW EXECUTE FUNCTION settlement_guard.protect_sale_correction_evidence();
CREATE TRIGGER "SaleScheduleRevision_immutable"
  BEFORE UPDATE OR DELETE ON "SaleScheduleRevision"
  FOR EACH ROW EXECUTE FUNCTION settlement_guard.protect_sale_correction_evidence();

CREATE FUNCTION settlement_guard.validate_sale_schedule_revision_scope() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public."SaleCorrection" c
    WHERE c.id = NEW."correctionId" AND c."saleId" = NEW."saleId"
      AND c.xmin::text = (pg_current_xact_id()::text::numeric % 4294967296)::text
  ) THEN
    RAISE EXCEPTION 'Sale schedule revision must match a correction for the same Sale' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "SaleScheduleRevision_scope"
  BEFORE INSERT ON "SaleScheduleRevision"
  FOR EACH ROW EXECUTE FUNCTION settlement_guard.validate_sale_schedule_revision_scope();

CREATE FUNCTION settlement_guard.protect_corrected_sale_total() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW."totalAmount" IS DISTINCT FROM OLD."totalAmount"
    AND NOT settlement_guard.sale_correction_schedule_same_transaction(OLD.id) THEN
    RAISE EXCEPTION 'Sale total changes require immutable correction evidence' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "Sale_total_correction_evidence"
  BEFORE UPDATE OF "totalAmount" ON "Sale"
  FOR EACH ROW EXECUTE FUNCTION settlement_guard.protect_corrected_sale_total();

CREATE FUNCTION settlement_guard.protect_corrected_sale_item() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF (NEW."saleId", NEW."productId", NEW."productBrandId", NEW."productName", NEW."quantity", NEW."unitPrice", NEW."lineTotal")
      IS DISTINCT FROM
     (OLD."saleId", OLD."productId", OLD."productBrandId", OLD."productName", OLD."quantity", OLD."unitPrice", OLD."lineTotal")
    AND NOT settlement_guard.sale_correction_schedule_same_transaction(OLD."saleId") THEN
    RAISE EXCEPTION 'Sale product changes require immutable correction evidence' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "SaleItem_correction_evidence"
  BEFORE UPDATE OF "saleId", "productId", "productBrandId", "productName", "quantity", "unitPrice", "lineTotal" ON "SaleItem"
  FOR EACH ROW EXECUTE FUNCTION settlement_guard.protect_corrected_sale_item();

CREATE FUNCTION settlement_guard.protect_sale_item_creation_and_deletion() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE target_sale_id text;
BEGIN
  target_sale_id := CASE WHEN TG_OP = 'DELETE' THEN OLD."saleId" ELSE NEW."saleId" END;
  IF TG_OP = 'INSERT' AND EXISTS (
    SELECT 1 FROM public."Sale" s
    WHERE s.id = target_sale_id
      AND s.xmin::text = (pg_current_xact_id()::text::numeric % 4294967296)::text
  ) THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' AND settlement_guard.sale_correction_same_transaction(target_sale_id)
    AND EXISTS (SELECT 1 FROM public."SaleScheduleRevision" r WHERE r."saleId" = target_sale_id
      AND r.xmin::text = (pg_current_xact_id()::text::numeric % 4294967296)::text) THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Sale product history cannot be deleted' USING ERRCODE = '23514';
  END IF;
  RAISE EXCEPTION 'Sale product creation requires a new Sale or immutable correction evidence' USING ERRCODE = '23514';
END $$;

CREATE TRIGGER "SaleItem_creation_deletion_evidence"
  BEFORE INSERT OR DELETE ON "SaleItem"
  FOR EACH ROW EXECUTE FUNCTION settlement_guard.protect_sale_item_creation_and_deletion();

CREATE FUNCTION settlement_guard.protect_corrected_installment() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF (NEW."saleId", NEW."installmentNumber", NEW."dueDate", NEW."scheduledAmount", NEW."scheduleCurrent")
      IS DISTINCT FROM
     (OLD."saleId", OLD."installmentNumber", OLD."dueDate", OLD."scheduledAmount", OLD."scheduleCurrent")
    AND (NOT settlement_guard.sale_correction_same_transaction(OLD."saleId") OR NOT EXISTS (
      SELECT 1 FROM public."SaleScheduleRevision" r
      WHERE r."saleId" = OLD."saleId"
        AND r.xmin::text = (pg_current_xact_id()::text::numeric % 4294967296)::text
    )) THEN
    RAISE EXCEPTION 'Installment changes require an immutable schedule revision' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "Installment_correction_evidence"
  BEFORE UPDATE OF "saleId", "installmentNumber", "dueDate", "scheduledAmount", "scheduleCurrent" ON "Installment"
  FOR EACH ROW EXECUTE FUNCTION settlement_guard.protect_corrected_installment();

CREATE FUNCTION settlement_guard.protect_installment_creation_and_deletion() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE target_sale_id text;
BEGIN
  target_sale_id := CASE WHEN TG_OP = 'DELETE' THEN OLD."saleId" ELSE NEW."saleId" END;
  IF TG_OP = 'INSERT' AND EXISTS (
    SELECT 1 FROM public."Sale" s
    WHERE s.id = target_sale_id
      AND s.xmin::text = (pg_current_xact_id()::text::numeric % 4294967296)::text
  ) THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' AND settlement_guard.sale_correction_same_transaction(target_sale_id)
    AND EXISTS (SELECT 1 FROM public."SaleScheduleRevision" r WHERE r."saleId" = target_sale_id
      AND r.xmin::text = (pg_current_xact_id()::text::numeric % 4294967296)::text) THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Installment history cannot be deleted' USING ERRCODE = '23514';
  END IF;
  RAISE EXCEPTION 'Installment creation requires a new Sale or immutable correction evidence' USING ERRCODE = '23514';
END $$;

CREATE TRIGGER "Installment_creation_deletion_evidence"
  BEFORE INSERT OR DELETE ON "Installment"
  FOR EACH ROW EXECUTE FUNCTION settlement_guard.protect_installment_creation_and_deletion();

COMMIT;
