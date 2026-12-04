BEGIN;
ALTER TABLE "ProductCategory" ADD COLUMN "isActive" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "Brand" ADD COLUMN "isActive" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "Product"
  ALTER COLUMN "categoryId" DROP NOT NULL,
  ADD COLUMN "lowStockThreshold" INTEGER NOT NULL DEFAULT 0 CHECK ("lowStockThreshold" >= 0),
  ADD COLUMN "openingBaseline" INTEGER;
ALTER TABLE "Product" DROP CONSTRAINT "Product_categoryId_fkey",
  ADD CONSTRAINT "Product_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "ProductCategory"(id) ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "ProductBrand"
  ADD COLUMN "lowStockThreshold" INTEGER NOT NULL DEFAULT 0 CHECK ("lowStockThreshold" >= 0),
  ADD COLUMN "openingBaseline" INTEGER;

-- A cutover snapshot preserves the quantities actually on hand without inventing movements.
UPDATE "Product" SET "openingBaseline" = "stockQuantity";
UPDATE "ProductBrand" SET "openingBaseline" = "stockQuantity";
ALTER TABLE "Product" ADD CONSTRAINT "Product_nonnegative_stock" CHECK ("stockQuantity" >= 0) NOT VALID;
ALTER TABLE "ProductBrand" ADD CONSTRAINT "ProductBrand_nonnegative_stock" CHECK ("stockQuantity" >= 0) NOT VALID;

CREATE FUNCTION settlement_guard.catalog_name(value text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT SET search_path = pg_catalog
AS $$ SELECT lower(btrim(regexp_replace(value, '[[:space:]]+', ' ', 'g'))) $$;

-- Keep legacy identities readable, even when they differ only in spelling or case.
-- A newly claimed identity is unique and must not match any existing legacy record.
ALTER TABLE "Product" ADD COLUMN "catalogManaged" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Brand" ADD COLUMN "catalogManaged" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "ProductCategory" ADD COLUMN "catalogManaged" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Product" ALTER COLUMN "catalogManaged" SET DEFAULT true;
ALTER TABLE "Brand" ALTER COLUMN "catalogManaged" SET DEFAULT true;
ALTER TABLE "ProductCategory" ALTER COLUMN "catalogManaged" SET DEFAULT true;
CREATE UNIQUE INDEX "Product_managed_name" ON "Product"(settlement_guard.catalog_name(name)) WHERE "catalogManaged";
CREATE UNIQUE INDEX "Brand_managed_name" ON "Brand"(settlement_guard.catalog_name(name)) WHERE "catalogManaged";
CREATE UNIQUE INDEX "ProductCategory_managed_name" ON "ProductCategory"(settlement_guard.catalog_name(name)) WHERE "catalogManaged";
CREATE INDEX "Product_catalog_name_lookup" ON "Product"(settlement_guard.catalog_name(name));
CREATE INDEX "Brand_catalog_name_lookup" ON "Brand"(settlement_guard.catalog_name(name));
CREATE INDEX "ProductCategory_catalog_name_lookup" ON "ProductCategory"(settlement_guard.catalog_name(name));
CREATE FUNCTION settlement_guard.claim_catalog_name() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE normalized text := settlement_guard.catalog_name(NEW.name);
DECLARE duplicate_name boolean;
BEGIN
  IF TG_OP = 'UPDATE' AND normalized = settlement_guard.catalog_name(OLD.name) THEN
    NEW."catalogManaged" := OLD."catalogManaged";
    RETURN NEW;
  END IF;
  IF normalized = '' OR length(NEW.name) > 150 THEN
    RAISE EXCEPTION 'Invalid catalog name' USING ERRCODE = '23514';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext(TG_TABLE_NAME), hashtext(normalized));
  EXECUTE format('SELECT EXISTS(SELECT 1 FROM public.%I WHERE settlement_guard.catalog_name(name) = $1 AND id <> $2)', TG_TABLE_NAME)
    INTO duplicate_name USING normalized, NEW.id;
  IF duplicate_name THEN
    RAISE EXCEPTION 'Catalog name already exists' USING ERRCODE = '23505';
  END IF;
  NEW."catalogManaged" := true;
  RETURN NEW;
END $$;
CREATE TRIGGER "Product_catalog_name_guard" BEFORE INSERT OR UPDATE OF name, "catalogManaged" ON "Product"
  FOR EACH ROW EXECUTE FUNCTION settlement_guard.claim_catalog_name();
CREATE TRIGGER "Brand_catalog_name_guard" BEFORE INSERT OR UPDATE OF name, "catalogManaged" ON "Brand"
  FOR EACH ROW EXECUTE FUNCTION settlement_guard.claim_catalog_name();
CREATE TRIGGER "ProductCategory_catalog_name_guard" BEFORE INSERT OR UPDATE OF name, "catalogManaged" ON "ProductCategory"
  FOR EACH ROW EXECUTE FUNCTION settlement_guard.claim_catalog_name();

CREATE TABLE "InventoryCommand" (
  id TEXT PRIMARY KEY,
  "actorId" TEXT NOT NULL REFERENCES "User"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  key UUID NOT NULL,
  digest VARCHAR(64) NOT NULL,
  kind VARCHAR(32) NOT NULL,
  reference VARCHAR(200),
  filename VARCHAR(255),
  result JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "InventoryCommand_actorId_key_key" ON "InventoryCommand"("actorId", key);
CREATE INDEX "InventoryCommand_kind_createdAt_idx" ON "InventoryCommand"(kind, "createdAt");
CREATE TABLE "ProductPriceChange" (
  id TEXT PRIMARY KEY,
  "productId" TEXT NOT NULL REFERENCES "Product"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  "productBrandId" TEXT REFERENCES "ProductBrand"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  "commandId" TEXT NOT NULL REFERENCES "InventoryCommand"(id) ON DELETE RESTRICT ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  "previousPrice" DECIMAL(12,2) NOT NULL,
  "newPrice" DECIMAL(12,2) NOT NULL CHECK ("newPrice" > 0 AND "newPrice" <> "previousPrice"),
  reason VARCHAR(1000),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "ProductPriceChange_productId_createdAt_idx" ON "ProductPriceChange"("productId", "createdAt");
ALTER TABLE "InventoryMovement"
  ADD COLUMN "previousStock" INTEGER,
  ADD COLUMN "resultingStock" INTEGER,
  ADD COLUMN "businessDate" DATE,
  ADD COLUMN "postingOrder" BIGINT,
  ADD COLUMN "inventoryCommandId" TEXT REFERENCES "InventoryCommand"(id) ON DELETE RESTRICT ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  ADD CONSTRAINT "InventoryMovement_balance_evidence" CHECK (
    ("previousStock" IS NULL AND "resultingStock" IS NULL AND "inventoryCommandId" IS NULL)
    OR ("previousStock" IS NOT NULL AND "resultingStock" IS NOT NULL AND "resultingStock" >= 0
      AND "resultingStock"::bigint = "previousStock"::bigint + CASE WHEN direction = 'IN' THEN quantity ELSE -quantity END));
ALTER TABLE "InventoryMovement" DROP CONSTRAINT "InventoryMovement_direction_check",
  ADD CONSTRAINT "InventoryMovement_direction_check" CHECK (
    (type = 'SALE_ISSUE' AND direction = 'OUT') OR
    (type IN ('RETURN_RESTOCK','DELETION_RESTOCK','OPENING_STOCK','STOCK_IN') AND direction = 'IN') OR
    type IN ('MANUAL_ADJUSTMENT','REVERSAL')),
  ADD CONSTRAINT "InventoryMovement_receipt_evidence" CHECK (
    type NOT IN ('OPENING_STOCK','STOCK_IN') OR ("inventoryCommandId" IS NOT NULL AND "businessDate" IS NOT NULL));
CREATE INDEX "InventoryMovement_inventoryCommandId_idx" ON "InventoryMovement"("inventoryCommandId");
CREATE SEQUENCE inventory_posting_order AS BIGINT;
ALTER SEQUENCE inventory_posting_order OWNED BY "InventoryMovement"."postingOrder";
ALTER TABLE "InventoryMovement" ALTER COLUMN "postingOrder" SET DEFAULT nextval('inventory_posting_order'::regclass);
CREATE UNIQUE INDEX "InventoryMovement_postingOrder_key" ON "InventoryMovement"("postingOrder");
CREATE FUNCTION settlement_guard.immutable_inventory_record() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN RAISE EXCEPTION 'Inventory evidence is immutable' USING ERRCODE = '23514'; END $$;
CREATE TRIGGER "ProductPriceChange_immutable" BEFORE UPDATE OR DELETE ON "ProductPriceChange"
  FOR EACH ROW EXECUTE FUNCTION settlement_guard.immutable_inventory_record();
CREATE TRIGGER "InventoryCommand_immutable" BEFORE UPDATE OR DELETE ON "InventoryCommand"
  FOR EACH ROW EXECUTE FUNCTION settlement_guard.immutable_inventory_record();
COMMIT;
