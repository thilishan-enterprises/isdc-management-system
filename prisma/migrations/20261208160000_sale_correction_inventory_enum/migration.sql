-- Keep enum expansion isolated: PostgreSQL requires the new value to commit
-- before later migration statements use it in constraints or inserts.
ALTER TYPE "InventoryMovementType" ADD VALUE 'SALE_CORRECTION';
