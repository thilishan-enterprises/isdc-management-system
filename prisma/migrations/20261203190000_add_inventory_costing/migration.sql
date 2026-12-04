BEGIN;
CREATE FUNCTION settlement_guard.prorate_inventory_cost(total numeric, units bigint, available bigint)
RETURNS numeric LANGUAGE sql IMMUTABLE STRICT SET search_path = pg_catalog AS $cost_allocation$
  SELECT div(total * 200 * units + available, available::numeric * 2) * 0.01
$cost_allocation$;
ALTER TABLE "Product"
  ADD COLUMN "buyingPrice" DECIMAL(12,2), ADD COLUMN "buyingReference" DECIMAL(12,2),
  ADD COLUMN "knownInventoryCost" DECIMAL(24,2) NOT NULL DEFAULT 0,
  ADD COLUMN "inventoryCostKnown" BOOLEAN NOT NULL DEFAULT false,
  ADD CONSTRAINT "Product_inventory_cost_valid" CHECK ("knownInventoryCost" >= 0 AND ("stockQuantity" <> 0 OR "knownInventoryCost" = 0) AND ("buyingPrice" IS NULL OR "buyingPrice" > 0) AND ("buyingReference" IS NULL OR "buyingReference" > 0)) NOT VALID;
ALTER TABLE "ProductBrand"
  ADD COLUMN "buyingPrice" DECIMAL(12,2), ADD COLUMN "buyingReference" DECIMAL(12,2),
  ADD COLUMN "knownInventoryCost" DECIMAL(24,2) NOT NULL DEFAULT 0,
  ADD COLUMN "inventoryCostKnown" BOOLEAN NOT NULL DEFAULT false,
  ADD CONSTRAINT "ProductBrand_inventory_cost_valid" CHECK ("knownInventoryCost" >= 0 AND ("stockQuantity" <> 0 OR "knownInventoryCost" = 0) AND ("buyingPrice" IS NULL OR "buyingPrice" > 0) AND ("buyingReference" IS NULL OR "buyingReference" > 0)) NOT VALID;
ALTER TABLE "InventoryMovement"
  ADD COLUMN "costBasis" VARCHAR(32), ADD COLUMN "movementCost" DECIMAL(24,2),
  ADD COLUMN "previousKnownCost" DECIMAL(24,2), ADD COLUMN "resultingKnownCost" DECIMAL(24,2),
  ADD COLUMN "previousCostKnown" BOOLEAN, ADD COLUMN "resultingCostKnown" BOOLEAN,
  ADD COLUMN "purchaseUnitCost" DECIMAL(12,2),
  ADD CONSTRAINT "InventoryMovement_cost_reconciles" CHECK (
    ("costBasis" IS NULL AND "movementCost" IS NULL AND "previousKnownCost" IS NULL
      AND "resultingKnownCost" IS NULL AND "previousCostKnown" IS NULL AND "resultingCostKnown" IS NULL AND "purchaseUnitCost" IS NULL)
    OR ("costBasis" IS NOT NULL AND "costBasis" IN ('OPENING','PURCHASE','AVERAGE','UNKNOWN','CORRECTION','ORIGINAL_SALE')
      AND "previousStock" IS NOT NULL AND "resultingStock" IS NOT NULL AND "postingOrder" IS NOT NULL
      AND "previousKnownCost" IS NOT NULL AND "resultingKnownCost" IS NOT NULL
      AND "previousCostKnown" IS NOT NULL AND "resultingCostKnown" IS NOT NULL
      AND "previousKnownCost" >= 0 AND "resultingKnownCost" >= 0
      AND "previousKnownCost" < 'Infinity'::numeric AND "resultingKnownCost" < 'Infinity'::numeric
      AND ("resultingStock" <> 0 OR ("resultingKnownCost" = 0 AND "resultingCostKnown"))
      AND ("resultingStock" = 0 OR "resultingCostKnown" = ("previousCostKnown" AND (direction = 'OUT' OR "movementCost" IS NOT NULL)))
      AND CASE WHEN direction = 'OUT' THEN
        "previousStock" > 0 AND "previousKnownCost" - "resultingKnownCost" =
        settlement_guard.prorate_inventory_cost("previousKnownCost", quantity, NULLIF("previousStock", 0))
        ELSE "movementCost" IS NOT NULL OR "resultingKnownCost" = "previousKnownCost" END
      AND (("costBasis" = 'UNKNOWN') = ("movementCost" IS NULL))
      AND (("costBasis" = 'PURCHASE') = ("purchaseUnitCost" IS NOT NULL))
      AND CASE "costBasis"
        WHEN 'PURCHASE' THEN type = 'STOCK_IN' AND "previousCostKnown" AND "resultingCostKnown"
        WHEN 'OPENING' THEN type = 'OPENING_STOCK' AND "previousStock" = 0 AND "resultingCostKnown"
        WHEN 'ORIGINAL_SALE' THEN type = 'RETURN_RESTOCK'
        WHEN 'AVERAGE' THEN direction = 'OUT' AND "previousCostKnown"
        WHEN 'CORRECTION' THEN type = 'MANUAL_ADJUSTMENT' AND direction = 'IN'
        ELSE true END
      AND ("movementCost" IS NULL OR ("movementCost" >= 0 AND
        CASE WHEN direction = 'IN' THEN "resultingKnownCost" - "previousKnownCost"
          ELSE "previousKnownCost" - "resultingKnownCost" END = "movementCost"))
      AND ("purchaseUnitCost" IS NULL OR ("purchaseUnitCost" > 0 AND "movementCost" IS NOT NULL
        AND "movementCost" = "purchaseUnitCost" * quantity)))
  );
ALTER TABLE "ProductPriceChange"
  ALTER COLUMN "previousPrice" DROP NOT NULL,
  ADD COLUMN "priceType" VARCHAR(20) NOT NULL DEFAULT 'SELLING',
  ADD CONSTRAINT "ProductPriceChange_type" CHECK ("priceType" IN ('SELLING','BUYING','BUYING_REFERENCE'));
CREATE UNIQUE INDEX "InventoryMovement_costed_sale_issue" ON "InventoryMovement"("saleItemId")
  WHERE type = 'SALE_ISSUE' AND "costBasis" IS NOT NULL AND "saleItemId" IS NOT NULL;
CREATE INDEX "InventoryMovement_costed_returns" ON "InventoryMovement"("saleItemId")
  WHERE type = 'RETURN_RESTOCK' AND "costBasis" IS NOT NULL;
CREATE FUNCTION settlement_guard.check_original_return_cost() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $return_cost$
DECLARE
  issue_cost numeric;
  issued_units integer;
  restored_units bigint;
BEGIN
  SELECT i."movementCost", i.quantity INTO issue_cost, issued_units
    FROM "SaleReturnDisposition" d JOIN "InventoryMovement" i ON i.id = d."sourceIssueMovementId"
    WHERE d.id = NEW."returnDispositionId" AND i.type = 'SALE_ISSUE' AND i."saleItemId" = NEW."saleItemId";
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Return cost requires original sale issue evidence' USING ERRCODE = '23514';
  END IF;
  IF issue_cost IS NULL AND NEW."costBasis" = 'UNKNOWN' THEN RETURN NEW; END IF;
  SELECT COALESCE(sum(r.quantity), 0) INTO restored_units FROM "InventoryMovement" r
    WHERE r.type = 'RETURN_RESTOCK' AND r."saleItemId" = NEW."saleItemId";
  IF issue_cost IS NULL OR NEW."costBasis" <> 'ORIGINAL_SALE' OR restored_units + NEW.quantity > issued_units
    OR NEW."movementCost" IS DISTINCT FROM
      settlement_guard.prorate_inventory_cost(issue_cost, restored_units + NEW.quantity, issued_units)
      - settlement_guard.prorate_inventory_cost(issue_cost, restored_units, issued_units) THEN
    RAISE EXCEPTION 'Return cost differs from original sale issue allocation' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END
$return_cost$;
CREATE TRIGGER "InventoryMovement_original_return_cost" BEFORE INSERT ON "InventoryMovement"
  FOR EACH ROW WHEN (NEW.type = 'RETURN_RESTOCK' AND NEW."costBasis" IS NOT NULL)
  EXECUTE FUNCTION settlement_guard.check_original_return_cost();
CREATE FUNCTION settlement_guard.inventory_cost_transition() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $inventory_cost$
DECLARE
  product_id text;
  variant_id text;
  prior_quantity integer := 0;
  prior_cost numeric := 0;
  prior_known boolean := true;
  prior_buying numeric;
  tx_id text := (pg_current_xact_id()::text::numeric % 4294967296)::text;
BEGIN
  IF TG_TABLE_NAME = 'Product' THEN
    product_id := NEW.id;
  ELSE
    product_id := NEW."productId";
    variant_id := NEW.id;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    prior_quantity := OLD."stockQuantity";
    prior_cost := OLD."knownInventoryCost";
    prior_known := OLD."stockQuantity" = 0 OR OLD."inventoryCostKnown";
    prior_buying := OLD."buyingPrice";
    IF (prior_quantity, prior_cost, OLD."inventoryCostKnown", prior_buying)
      IS NOT DISTINCT FROM (NEW."stockQuantity", NEW."knownInventoryCost", NEW."inventoryCostKnown", NEW."buyingPrice") THEN
      RETURN NULL;
    END IF;
    IF prior_quantity = 0 AND NEW."stockQuantity" = 0 AND NEW."knownInventoryCost" = 0
      AND prior_buying IS NOT DISTINCT FROM NEW."buyingPrice" THEN RETURN NULL; END IF;
  ELSIF NEW."knownInventoryCost" = 0 AND NEW."buyingPrice" IS NULL
    AND (NOT NEW."inventoryCostKnown" OR NEW."stockQuantity" = 0) THEN
    RETURN NULL;
  END IF;
  IF EXISTS (SELECT 1 FROM "InventoryMovement" m
    WHERE m.xmin::text = tx_id AND m."productId" = product_id AND m."productBrandId" IS NOT DISTINCT FROM variant_id
      AND m."previousStock" = prior_quantity AND m."resultingStock" = NEW."stockQuantity"
      AND m."previousKnownCost" = prior_cost AND m."resultingKnownCost" = NEW."knownInventoryCost"
      AND m."previousCostKnown" = prior_known AND m."resultingCostKnown" = NEW."inventoryCostKnown"
      AND (prior_buying IS NOT DISTINCT FROM NEW."buyingPrice" OR
        (m."costBasis" = 'PURCHASE' AND m."purchaseUnitCost" = NEW."buyingPrice"))) THEN
    RETURN NULL;
  END IF;
  IF prior_quantity = NEW."stockQuantity" AND NOT prior_known AND NEW."inventoryCostKnown"
    AND prior_buying IS NOT DISTINCT FROM NEW."buyingPrice"
    AND EXISTS (SELECT 1 FROM "InventoryCommand" c WHERE c.xmin::text = tx_id AND c.kind = 'COST_INITIALIZATION'
      AND c.result ->> 'productId' = product_id AND c.result #>> '{initialization,variantId}' IS NOT DISTINCT FROM variant_id
      AND (c.result #>> '{initialization,stock}')::integer = prior_quantity
      AND (c.result #>> '{initialization,previousKnownCost}')::numeric = prior_cost
      AND (c.result #>> '{initialization,resultingKnownCost}')::numeric = NEW."knownInventoryCost") THEN
    RETURN NULL;
  END IF;
  RAISE EXCEPTION 'Inventory cost transition requires matching evidence' USING ERRCODE = '23514';
END
$inventory_cost$;
CREATE CONSTRAINT TRIGGER "Product_cost_evidence_guard" AFTER INSERT OR UPDATE ON "Product"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION settlement_guard.inventory_cost_transition();
CREATE CONSTRAINT TRIGGER "ProductBrand_cost_evidence_guard" AFTER INSERT OR UPDATE ON "ProductBrand"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION settlement_guard.inventory_cost_transition();
COMMIT;
