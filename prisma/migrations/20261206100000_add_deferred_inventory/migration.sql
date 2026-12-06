BEGIN;
ALTER TABLE "Product" ADD COLUMN "stockInitialized" BOOLEAN NOT NULL DEFAULT TRUE,
  ADD CONSTRAINT "Product_deferred_inventory_check" CHECK ("stockInitialized" OR
    ("stockQuantity" = 0 AND "knownInventoryCost" = 0 AND NOT "inventoryCostKnown"));
ALTER TABLE "ProductBrand" ADD COLUMN "stockInitialized" BOOLEAN NOT NULL DEFAULT TRUE,
  ADD CONSTRAINT "ProductBrand_deferred_inventory_check" CHECK ("stockInitialized" OR
    ("stockQuantity" = 0 AND "knownInventoryCost" = 0 AND NOT "inventoryCostKnown"));
ALTER TABLE "SaleItem" ADD COLUMN "stockDeducted" BOOLEAN NOT NULL DEFAULT TRUE;

CREATE FUNCTION settlement_guard.require_stock_initialization_command() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog, public, pg_temp AS $$
DECLARE product_id text; variant_id text;
BEGIN
  IF NEW."stockInitialized" = OLD."stockInitialized" THEN RETURN NULL; END IF;
  IF NOT NEW."stockInitialized" THEN
    RAISE EXCEPTION 'Recorded stock cannot be made uninitialized' USING ERRCODE='23514';
  END IF;
  IF TG_TABLE_NAME = 'Product' THEN product_id := NEW.id;
  ELSE product_id := NEW."productId"; variant_id := NEW.id;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public."InventoryCommand" c
    WHERE c.xmin::text = (pg_current_xact_id()::text::numeric % 4294967296)::text
      AND c.kind = 'STOCK_INITIALIZATION' AND c.result ->> 'productId' = product_id
      AND c.result #>> '{stockInitialization,variantId}' IS NOT DISTINCT FROM variant_id
      AND (c.result #>> '{stockInitialization,stock}')::integer = NEW."stockQuantity"
      AND (c.result #>> '{stockInitialization,inventoryValue}')::numeric IS NOT DISTINCT FROM
        CASE WHEN NEW."inventoryCostKnown" THEN NEW."knownInventoryCost" ELSE NULL END
  ) THEN
    RAISE EXCEPTION 'Physical stock initialization requires matching audited evidence' USING ERRCODE='23514';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER "Product_stock_initialization_guard" AFTER UPDATE ON "Product"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION settlement_guard.require_stock_initialization_command();
CREATE CONSTRAINT TRIGGER "ProductBrand_stock_initialization_guard" AFTER UPDATE ON "ProductBrand"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION settlement_guard.require_stock_initialization_command();

CREATE FUNCTION settlement_guard.protect_sale_item_stock_basis() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_TABLE_NAME = 'SaleItem' THEN
    IF NEW."stockDeducted" IS DISTINCT FROM OLD."stockDeducted" THEN
      RAISE EXCEPTION 'Sale item stock-handling evidence is immutable' USING ERRCODE='23514';
    END IF;
  ELSIF NEW.type IN ('SALE_ISSUE','RETURN_RESTOCK','DELETION_RESTOCK') AND EXISTS (
    SELECT 1 FROM public."SaleItem" WHERE id=NEW."saleItemId" AND NOT "stockDeducted"
  ) THEN
    RAISE EXCEPTION 'This sale item has no stock deduction to reverse or record' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "SaleItem_stock_basis_immutable" BEFORE UPDATE OF "stockDeducted" ON "SaleItem"
  FOR EACH ROW EXECUTE FUNCTION settlement_guard.protect_sale_item_stock_basis();
CREATE TRIGGER "InventoryMovement_sale_stock_basis" BEFORE INSERT ON "InventoryMovement"
  FOR EACH ROW EXECUTE FUNCTION settlement_guard.protect_sale_item_stock_basis();
COMMIT;
