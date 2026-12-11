BEGIN;

ALTER TABLE "SaleItem" ADD COLUMN "effective" BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE "InventoryMovement"
  ADD COLUMN "correctionId" TEXT,
  ADD COLUMN "sourceMovementId" TEXT;
ALTER TABLE "EmployeeCommissionAdjustment" ADD COLUMN "correctionId" TEXT;

ALTER TABLE "InventoryMovement"
  ADD CONSTRAINT "InventoryMovement_correctionId_fkey" FOREIGN KEY ("correctionId") REFERENCES "SaleCorrection"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "InventoryMovement_sourceMovementId_fkey" FOREIGN KEY ("sourceMovementId") REFERENCES "InventoryMovement"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "InventoryMovement_sale_correction_evidence" CHECK (
    (type = 'SALE_CORRECTION' AND "correctionId" IS NOT NULL AND "saleId" IS NOT NULL AND "saleItemId" IS NOT NULL
      AND "inventoryCommandId" IS NULL AND "returnDispositionId" IS NULL)
    OR (type <> 'SALE_CORRECTION' AND "correctionId" IS NULL AND "sourceMovementId" IS NULL)
  );
ALTER TABLE "EmployeeCommissionAdjustment"
  ADD CONSTRAINT "EmployeeCommissionAdjustment_correctionId_fkey" FOREIGN KEY ("correctionId") REFERENCES "SaleCorrection"(id) ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE FUNCTION settlement_guard.validate_sale_correction_commission_adjustment() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW."correctionId" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public."SaleCorrection" c WHERE c.id=NEW."correctionId"
      AND c.xmin::text=(pg_current_xact_id()::text::numeric % 4294967296)::text
      AND NEW."sourceType" = 'SALES'
      AND EXISTS (SELECT 1 FROM public."EmployeeCommissionSource" s
        JOIN public."SaleItem" i ON i.id=s."saleItemId" WHERE s.id=NEW."sourceId" AND i."saleId"=c."saleId")
  ) THEN
    RAISE EXCEPTION 'Commission correction reference must match the sale correction transaction and source' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "EmployeeCommissionAdjustment_correction_scope" BEFORE INSERT ON "EmployeeCommissionAdjustment"
  FOR EACH ROW EXECUTE FUNCTION settlement_guard.validate_sale_correction_commission_adjustment();
CREATE INDEX "InventoryMovement_correctionId_idx" ON "InventoryMovement"("correctionId");
CREATE INDEX "EmployeeCommissionAdjustment_correctionId_idx" ON "EmployeeCommissionAdjustment"("correctionId");

ALTER TABLE "InventoryMovement" DROP CONSTRAINT "InventoryMovement_direction_check",
  ADD CONSTRAINT "InventoryMovement_direction_check" CHECK (
    (type = 'SALE_ISSUE' AND direction = 'OUT') OR
    (type IN ('RETURN_RESTOCK','DELETION_RESTOCK','OPENING_STOCK','STOCK_IN') AND direction = 'IN') OR
    (type = 'SALE_CORRECTION' AND direction IN ('IN','OUT')) OR
    type IN ('MANUAL_ADJUSTMENT','REVERSAL'));
ALTER TABLE "InventoryMovement" DROP CONSTRAINT "InventoryMovement_cost_reconciles",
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
        WHEN 'ORIGINAL_SALE' THEN type IN ('RETURN_RESTOCK','SALE_CORRECTION') AND direction = 'IN'
        WHEN 'AVERAGE' THEN direction = 'OUT' AND "previousCostKnown"
        WHEN 'CORRECTION' THEN (type = 'MANUAL_ADJUSTMENT' AND direction = 'IN') OR (type = 'SALE_CORRECTION' AND direction = 'IN')
        ELSE true END
      AND ("movementCost" IS NULL OR ("movementCost" >= 0 AND
        CASE WHEN direction = 'IN' THEN "resultingKnownCost" - "previousKnownCost"
          ELSE "previousKnownCost" - "resultingKnownCost" END = "movementCost"))
      AND ("purchaseUnitCost" IS NULL OR ("purchaseUnitCost" > 0 AND "movementCost" IS NOT NULL
        AND "movementCost" = "purchaseUnitCost" * quantity)))
  );

CREATE FUNCTION settlement_guard.validate_sale_correction_inventory_movement() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE correction_sale text; source public."InventoryMovement"%ROWTYPE; already_reversed bigint;
BEGIN
  IF NEW.type <> 'SALE_CORRECTION' THEN RETURN NEW; END IF;
  SELECT c."saleId" INTO correction_sale FROM public."SaleCorrection" c
    WHERE c.id=NEW."correctionId" AND c."saleId"=NEW."saleId"
      AND c.xmin::text=(pg_current_xact_id()::text::numeric % 4294967296)::text;
  IF correction_sale IS NULL OR NOT EXISTS (SELECT 1 FROM public."SaleItem" i
      WHERE i.id=NEW."saleItemId" AND i."saleId"=NEW."saleId") THEN
    RAISE EXCEPTION 'Sale correction inventory movement requires matching correction and sale item evidence' USING ERRCODE='23514';
  END IF;
  IF NEW.direction='IN' THEN
    SELECT * INTO source FROM public."InventoryMovement" m WHERE m.id=NEW."sourceMovementId";
    IF NOT FOUND OR source.direction <> 'OUT' OR source.type NOT IN ('SALE_ISSUE','SALE_CORRECTION')
      OR source."saleId" <> NEW."saleId" OR source."saleItemId" <> NEW."saleItemId"
      OR source."productId" <> NEW."productId" OR source."productBrandId" IS DISTINCT FROM NEW."productBrandId" THEN
      RAISE EXCEPTION 'Sale correction restoration requires a matching original outbound movement' USING ERRCODE='23514';
    END IF;
    SELECT coalesce(sum(m.quantity),0) INTO already_reversed FROM public."InventoryMovement" m
      WHERE m."sourceMovementId"=source.id;
    IF already_reversed + NEW.quantity > source.quantity THEN
      RAISE EXCEPTION 'Sale correction cannot restore more units than its source movement' USING ERRCODE='23514';
    END IF;
  ELSIF NEW."sourceMovementId" IS NOT NULL THEN
    RAISE EXCEPTION 'Outbound sale correction movement cannot have a source restoration movement' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "InventoryMovement_sale_correction_scope" BEFORE INSERT ON "InventoryMovement"
  FOR EACH ROW WHEN (NEW.type='SALE_CORRECTION') EXECUTE FUNCTION settlement_guard.validate_sale_correction_inventory_movement();

CREATE OR REPLACE FUNCTION settlement_guard.protect_corrected_sale_item() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF (NEW."saleId", NEW."productId", NEW."productBrandId", NEW."productName", NEW."quantity", NEW."unitPrice", NEW."lineTotal", NEW."effective")
      IS DISTINCT FROM
     (OLD."saleId", OLD."productId", OLD."productBrandId", OLD."productName", OLD."quantity", OLD."unitPrice", OLD."lineTotal", OLD."effective")
    AND NOT settlement_guard.sale_correction_schedule_same_transaction(OLD."saleId") THEN
    RAISE EXCEPTION 'Sale product changes require immutable correction evidence' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER "SaleItem_correction_evidence" ON "SaleItem";
CREATE TRIGGER "SaleItem_correction_evidence"
  BEFORE UPDATE OF "saleId", "productId", "productBrandId", "productName", "quantity", "unitPrice", "lineTotal", "effective" ON "SaleItem"
  FOR EACH ROW EXECUTE FUNCTION settlement_guard.protect_corrected_sale_item();

COMMIT;
