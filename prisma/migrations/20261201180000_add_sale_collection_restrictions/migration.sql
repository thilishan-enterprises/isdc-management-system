BEGIN;
ALTER TABLE "Sale" ADD COLUMN "collectionSuspendedAt" TIMESTAMP(3);
CREATE TYPE "CollectionRestrictionAction" AS ENUM ('SUSPEND', 'RESUME', 'WRITE_OFF');
CREATE TABLE "CollectionRestrictionEvent" (
  "id" TEXT PRIMARY KEY,
  "saleId" TEXT NOT NULL REFERENCES "Sale"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "actorId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "action" "CollectionRestrictionAction" NOT NULL,
  "reason" VARCHAR(80) NOT NULL,
  "explanation" VARCHAR(2000) NOT NULL,
  "outstanding" DECIMAL(12,2) NOT NULL CHECK ("outstanding" > 0),
  "writtenOffAmount" DECIMAL(12,2),
  "snapshot" JSONB NOT NULL,
  "requestKey" VARCHAR(36) NOT NULL,
  "digest" VARCHAR(64) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "CollectionRestrictionEvent_amount_check" CHECK (
    ("action" = 'WRITE_OFF' AND "writtenOffAmount" IS NOT NULL AND "writtenOffAmount" = "outstanding")
    OR ("action" <> 'WRITE_OFF' AND "writtenOffAmount" IS NULL)
  )
);
CREATE UNIQUE INDEX "CollectionRestrictionEvent_actorId_requestKey_key" ON "CollectionRestrictionEvent"("actorId", "requestKey");
CREATE INDEX "CollectionRestrictionEvent_saleId_createdAt_idx" ON "CollectionRestrictionEvent"("saleId", "createdAt");
CREATE UNIQUE INDEX "CollectionRestrictionEvent_one_write_off" ON "CollectionRestrictionEvent"("saleId") WHERE "action"='WRITE_OFF';

CREATE FUNCTION settlement_guard.protect_collection_restriction_history() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  RAISE EXCEPTION 'Collection restriction history is immutable' USING ERRCODE='23514';
END $$;
CREATE TRIGGER "CollectionRestrictionEvent_immutable"
BEFORE UPDATE OR DELETE ON "CollectionRestrictionEvent"
FOR EACH ROW EXECUTE FUNCTION settlement_guard.protect_collection_restriction_history();

CREATE FUNCTION settlement_guard.protect_written_off_sale() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF OLD.status='WRITTEN_OFF' AND NEW.status IS DISTINCT FROM OLD.status THEN
    RAISE EXCEPTION 'Written-off sales cannot be reopened' USING ERRCODE='23514';
  END IF;
  IF OLD.status IS DISTINCT FROM NEW.status AND NEW.status='WRITTEN_OFF' AND NOT EXISTS (
    SELECT 1 FROM public."CollectionRestrictionEvent" WHERE "saleId"=NEW.id AND action='WRITE_OFF'
  ) THEN
    RAISE EXCEPTION 'Write-off evidence is required' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "Sale_write_off_terminal" BEFORE UPDATE OF status ON "Sale"
FOR EACH ROW EXECUTE FUNCTION settlement_guard.protect_written_off_sale();

CREATE FUNCTION settlement_guard.prevent_restricted_collection() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('sale-lifecycle'),hashtext(NEW."saleId"));
  IF EXISTS (SELECT 1 FROM public."Sale" WHERE id=NEW."saleId" AND (
    status='WRITTEN_OFF' OR "collectionSuspendedAt" IS NOT NULL
  )) THEN
    RAISE EXCEPTION 'This sale cannot accept a collection' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "Payment_restricted_collection" BEFORE INSERT ON "Payment"
FOR EACH ROW EXECUTE FUNCTION settlement_guard.prevent_restricted_collection();
COMMIT;
