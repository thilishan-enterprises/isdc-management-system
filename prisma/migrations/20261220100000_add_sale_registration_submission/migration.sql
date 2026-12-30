BEGIN;

CREATE TABLE "SaleRegistrationSubmission" (
  "id" TEXT NOT NULL,
  "actorId" TEXT NOT NULL,
  "requestKey" UUID NOT NULL,
  "payloadVersion" INTEGER NOT NULL,
  "payloadDigest" VARCHAR(64) NOT NULL,
  "originalSaleId" TEXT NOT NULL,
  "saleId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SaleRegistrationSubmission_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SaleRegistrationSubmission_payloadVersion_positive" CHECK ("payloadVersion" > 0),
  CONSTRAINT "SaleRegistrationSubmission_payloadDigest_sha256" CHECK ("payloadDigest" ~ '^[0-9a-f]{64}$'),
  CONSTRAINT "SaleRegistrationSubmission_live_sale_matches_original" CHECK ("saleId" IS NULL OR "saleId" = "originalSaleId"),
  CONSTRAINT "SaleRegistrationSubmission_saleId_fkey" FOREIGN KEY ("saleId") REFERENCES "Sale"("id") ON DELETE SET NULL ON UPDATE RESTRICT
);

CREATE UNIQUE INDEX "SaleRegistrationSubmission_actorId_requestKey_key"
  ON "SaleRegistrationSubmission"("actorId", "requestKey");
CREATE UNIQUE INDEX "SaleRegistrationSubmission_saleId_key"
  ON "SaleRegistrationSubmission"("saleId");
CREATE UNIQUE INDEX "SaleRegistrationSubmission_originalSaleId_key"
  ON "SaleRegistrationSubmission"("originalSaleId");

CREATE FUNCTION settlement_guard.validate_sale_registration_submission_insert()
RETURNS trigger LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, settlement_guard
AS $$
BEGIN
  IF NEW."saleId" IS NULL OR NEW."saleId" <> NEW."originalSaleId" THEN
    RAISE EXCEPTION 'A new Sale registration submission must reference its original live Sale' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "SaleRegistrationSubmission_insert_guard"
BEFORE INSERT ON "SaleRegistrationSubmission"
FOR EACH ROW EXECUTE FUNCTION settlement_guard.validate_sale_registration_submission_insert();

CREATE FUNCTION settlement_guard.protect_sale_registration_submission()
RETURNS trigger LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, settlement_guard
AS $$
BEGIN
  IF NEW."id" IS DISTINCT FROM OLD."id"
    OR NEW."actorId" IS DISTINCT FROM OLD."actorId"
    OR NEW."requestKey" IS DISTINCT FROM OLD."requestKey"
    OR NEW."payloadVersion" IS DISTINCT FROM OLD."payloadVersion"
    OR NEW."payloadDigest" IS DISTINCT FROM OLD."payloadDigest"
    OR NEW."originalSaleId" IS DISTINCT FROM OLD."originalSaleId"
    OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt"
    OR (NEW."saleId" IS DISTINCT FROM OLD."saleId"
      AND NOT (OLD."saleId" IS NOT NULL AND NEW."saleId" IS NULL)) THEN
    RAISE EXCEPTION 'Sale registration submission evidence is immutable' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "SaleRegistrationSubmission_immutable_guard"
BEFORE UPDATE ON "SaleRegistrationSubmission"
FOR EACH ROW EXECUTE FUNCTION settlement_guard.protect_sale_registration_submission();


CREATE FUNCTION settlement_guard.validate_sale_registration_submission_detachment()
RETURNS trigger LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, settlement_guard
AS $$
BEGIN
  IF OLD."saleId" IS NULL OR NEW."saleId" IS NOT NULL OR OLD."saleId" <> OLD."originalSaleId" THEN
    RAISE EXCEPTION 'Invalid Sale registration submission detachment' USING ERRCODE = '23514';
  END IF;
  -- The deferred check observes the committed transaction view. The FK action is
  -- legitimate only when the referenced Sale is absent at constraint-check time.
  IF EXISTS (SELECT 1 FROM public."Sale" AS sale WHERE sale.id = OLD."saleId") THEN
    RAISE EXCEPTION 'Sale registration submission may detach only with Sale deletion' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER "SaleRegistrationSubmission_detachment_guard"
AFTER UPDATE OF "saleId" ON "SaleRegistrationSubmission"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
WHEN (OLD."saleId" IS NOT NULL AND NEW."saleId" IS NULL)
EXECUTE FUNCTION settlement_guard.validate_sale_registration_submission_detachment();

CREATE FUNCTION settlement_guard.prevent_sale_registration_submission_delete()
RETURNS trigger LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, settlement_guard
AS $$
BEGIN
  RAISE EXCEPTION 'Sale registration submission evidence cannot be deleted' USING ERRCODE = '55000';
  RETURN OLD;
END;
$$;

CREATE TRIGGER "SaleRegistrationSubmission_no_delete_guard"
BEFORE DELETE ON "SaleRegistrationSubmission"
FOR EACH ROW EXECUTE FUNCTION settlement_guard.prevent_sale_registration_submission_delete();

CREATE FUNCTION settlement_guard.prevent_sale_registration_submission_truncate()
RETURNS trigger LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, settlement_guard
AS $$
BEGIN
  RAISE EXCEPTION 'Sale registration submission evidence cannot be truncated' USING ERRCODE = '55000';
  RETURN NULL;
END;
$$;

CREATE TRIGGER "SaleRegistrationSubmission_no_truncate_guard"
BEFORE TRUNCATE ON "SaleRegistrationSubmission"
FOR EACH STATEMENT EXECUTE FUNCTION settlement_guard.prevent_sale_registration_submission_truncate();

REVOKE ALL PRIVILEGES ON TABLE public."SaleRegistrationSubmission" FROM PUBLIC;
REVOKE ALL PRIVILEGES ON FUNCTION settlement_guard.protect_sale_registration_submission() FROM PUBLIC;
REVOKE ALL PRIVILEGES ON FUNCTION settlement_guard.validate_sale_registration_submission_insert() FROM PUBLIC;
REVOKE ALL PRIVILEGES ON FUNCTION settlement_guard.validate_sale_registration_submission_detachment() FROM PUBLIC;
REVOKE ALL PRIVILEGES ON FUNCTION settlement_guard.prevent_sale_registration_submission_delete() FROM PUBLIC;
REVOKE ALL PRIVILEGES ON FUNCTION settlement_guard.prevent_sale_registration_submission_truncate() FROM PUBLIC;

COMMIT;
