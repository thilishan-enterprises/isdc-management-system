BEGIN;

ALTER TABLE "EmployeeAttendance" ADD COLUMN "resetAt" TIMESTAMP(3);
CREATE TABLE "EmployeeCommissionSettings" (
  "id" INTEGER PRIMARY KEY DEFAULT 1 CHECK ("id" = 1),
  "collectionRate" DECIMAL(5,2) NOT NULL CHECK ("collectionRate" BETWEEN 0 AND 100),
  "driverDailyAmount" DECIMAL(14,2) NOT NULL CHECK ("driverDailyAmount" >= 0 AND "driverDailyAmount" <> 'NaN'::numeric),
  "automaticSettlement" BOOLEAN NOT NULL,
  "settlementActivation" DATE,
  "version" INTEGER NOT NULL DEFAULT 0,
  "updatedAt" TIMESTAMP(3) NOT NULL
);
INSERT INTO "EmployeeCommissionSettings" ("id","collectionRate","driverDailyAmount","automaticSettlement","updatedAt")
VALUES (1,10.00,2000.00,true,CURRENT_TIMESTAMP);
ALTER TABLE "Product" ADD COLUMN "salesCommission" DECIMAL(14,2),
  ADD CONSTRAINT "Product_salesCommission_nonnegative" CHECK ("salesCommission" >= 0 AND "salesCommission" <> 'NaN'::numeric);
ALTER TABLE "ProductBrand" ADD COLUMN "salesCommission" DECIMAL(14,2),
  ADD CONSTRAINT "ProductBrand_salesCommission_nonnegative" CHECK ("salesCommission" >= 0 AND "salesCommission" <> 'NaN'::numeric);

CREATE TABLE "EmployeeCommissionSource" (
  "id" TEXT PRIMARY KEY,
  "employeeId" TEXT NOT NULL REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "saleItemId" TEXT NOT NULL REFERENCES "SaleItem"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "businessDate" DATE NOT NULL,
  "postedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "productName" TEXT NOT NULL,
  "brandName" TEXT,
  "quantity" INTEGER NOT NULL CHECK ("quantity" > 0),
  "unitCommission" DECIMAL(14,2),
  "amount" DECIMAL(24,2),
  CONSTRAINT "EmployeeCommissionSource_calculation_check" CHECK (
    ("unitCommission" IS NULL AND "amount" IS NULL)
    OR ("unitCommission" IS NOT NULL AND "unitCommission" >= 0 AND "unitCommission" <> 'NaN'::numeric AND "amount" IS NOT NULL
      AND "amount" = "quantity" * "unitCommission")
  )
);
CREATE UNIQUE INDEX "EmployeeCommissionSource_saleItemId_key" ON "EmployeeCommissionSource"("saleItemId");
CREATE INDEX "EmployeeCommissionSource_employeeId_businessDate_idx" ON "EmployeeCommissionSource"("employeeId", "businessDate");

CREATE FUNCTION public.reject_employee_commission_source_mutation() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  RAISE EXCEPTION 'Posted employee commission evidence is immutable' USING ERRCODE = '23514';
END;
$$;
CREATE TRIGGER "EmployeeCommissionSource_immutable"
BEFORE UPDATE OR DELETE ON "EmployeeCommissionSource"
FOR EACH ROW EXECUTE FUNCTION public.reject_employee_commission_source_mutation();

ALTER TABLE "Payment" ADD COLUMN "collectionExpense" DECIMAL(12,2),
  ADD COLUMN "expenseDescription" TEXT,
  ADD CONSTRAINT "Payment_collection_expense_valid" CHECK (
    "collectionExpense" IS NULL OR ("collectionExpense" BETWEEN 0 AND "amount"
      AND ("collectionExpense" = 0 OR COALESCE(length(btrim("expenseDescription")),0) > 0))
  );

CREATE TABLE "EmployeeCollectionCommission" (
  "batchId" TEXT PRIMARY KEY REFERENCES "CollectionBatch"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "employeeId" TEXT NOT NULL REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "businessDate" DATE NOT NULL,
  "postedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "gross" DECIMAL(16,2) NOT NULL CHECK ("gross" > 0 AND "gross" <> 'NaN'::numeric),
  "entryExpenses" DECIMAL(16,2) NOT NULL CHECK ("entryExpenses" >= 0),
  "sharedExpense" DECIMAL(16,2) NOT NULL CHECK ("sharedExpense" >= 0),
  "sharedDescription" TEXT,
  "net" DECIMAL(16,2) NOT NULL CHECK ("net" >= 0),
  "rate" DECIMAL(5,2) NOT NULL CHECK ("rate" BETWEEN 0 AND 100),
  "amount" DECIMAL(16,2) NOT NULL,
  "settingsVersion" INTEGER NOT NULL,
  CONSTRAINT "EmployeeCollectionCommission_exact" CHECK (
    "net" = "gross" - "entryExpenses" - "sharedExpense" AND "amount" = round("net" * "rate" / 100, 2)
    AND ("sharedExpense" = 0 OR COALESCE(length(btrim("sharedDescription")),0) > 0)
  )
);
CREATE INDEX "EmployeeCollectionCommission_employeeId_businessDate_idx" ON "EmployeeCollectionCommission"("employeeId","businessDate");
CREATE TRIGGER "EmployeeCollectionCommission_immutable"
BEFORE UPDATE OR DELETE ON "EmployeeCollectionCommission"
FOR EACH ROW EXECUTE FUNCTION public.reject_employee_commission_source_mutation();

COMMIT;
