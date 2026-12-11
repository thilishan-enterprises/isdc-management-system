-- Extend the legacy Vehicle record without replacing its stable identity or history.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "Vehicle"
    GROUP BY upper(regexp_replace(btrim("registrationNumber"), '[[:space:]]+', '', 'g'))
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'Vehicle registration numbers collide after case/whitespace normalization; resolve the conflict before applying vehicle management migration.';
  END IF;
END $$;

CREATE TYPE "VehicleExpenseType" AS ENUM ('FUEL', 'OTHER', 'GENERAL');

ALTER TABLE "Vehicle"
  ADD COLUMN "registrationNormalized" TEXT,
  ADD COLUMN "name" TEXT,
  ALTER COLUMN "vehicleType" DROP NOT NULL,
  ADD COLUMN "isActive" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "deactivatedAt" DATE,
  ADD COLUMN "version" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ADD COLUMN "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ADD COLUMN "nextMaintenanceDate" DATE;

UPDATE "Vehicle"
SET "registrationNumber" = btrim("registrationNumber"),
    "registrationNormalized" = upper(regexp_replace(btrim("registrationNumber"), '[[:space:]]+', '', 'g')),
    "name" = btrim("registrationNumber");

ALTER TABLE "Vehicle" ALTER COLUMN "registrationNormalized" SET NOT NULL;
ALTER TABLE "Vehicle" ALTER COLUMN "name" SET NOT NULL;
ALTER TABLE "Vehicle" ADD CONSTRAINT "Vehicle_registrationNormalized_check"
  CHECK ("registrationNormalized" = upper(regexp_replace(btrim("registrationNumber"), '[[:space:]]+', '', 'g')));
CREATE UNIQUE INDEX "Vehicle_registrationNormalized_key" ON "Vehicle"("registrationNormalized");

ALTER TABLE "CollectionBatch"
  ADD COLUMN "sharedExpenseType" "VehicleExpenseType",
  ADD COLUMN "sharedExpenseVehicleId" TEXT,
  ADD COLUMN "expenseAttributionVersion" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "Payment"
  ADD COLUMN "collectionExpenseType" "VehicleExpenseType",
  ADD COLUMN "collectionExpenseVehicleId" TEXT,
  ADD COLUMN "expenseAttributionVersion" INTEGER NOT NULL DEFAULT 0;

CREATE TABLE "VehicleMaintenance" (
  "id" TEXT NOT NULL,
  "vehicleId" TEXT NOT NULL,
  "maintenanceDate" DATE NOT NULL,
  "description" VARCHAR(500) NOT NULL,
  "cost" DECIMAL(14,2),
  "scheduledNextDate" DATE,
  "actorId" TEXT NOT NULL,
  "requestKey" UUID NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "VehicleMaintenance_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "VehicleMaintenance_requestKey_key" UNIQUE ("requestKey"),
  CONSTRAINT "VehicleMaintenance_vehicleId_fkey" FOREIGN KEY ("vehicleId") REFERENCES "Vehicle"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "VehicleMaintenance_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "VehicleMaintenance_cost_check" CHECK ("cost" IS NULL OR "cost" >= 0),
  CONSTRAINT "VehicleMaintenance_schedule_check" CHECK ("scheduledNextDate" IS NULL OR "scheduledNextDate" > "maintenanceDate")
);
CREATE INDEX "VehicleMaintenance_vehicleId_maintenanceDate_createdAt_idx" ON "VehicleMaintenance"("vehicleId", "maintenanceDate", "createdAt");

CREATE TABLE "VehicleMaintenanceSchedule" (
  "id" TEXT NOT NULL,
  "vehicleId" TEXT NOT NULL,
  "nextDate" DATE,
  "reason" TEXT,
  "actorId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "VehicleMaintenanceSchedule_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "VehicleMaintenanceSchedule_vehicleId_fkey" FOREIGN KEY ("vehicleId") REFERENCES "Vehicle"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "VehicleMaintenanceSchedule_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "VehicleMaintenanceSchedule_vehicleId_createdAt_idx" ON "VehicleMaintenanceSchedule"("vehicleId", "createdAt");

CREATE TABLE "VehicleExpense" (
  "id" TEXT NOT NULL,
  "vehicleId" TEXT NOT NULL,
  "expenseDate" DATE NOT NULL,
  "type" "VehicleExpenseType" NOT NULL,
  "amount" DECIMAL(14,2) NOT NULL,
  "description" VARCHAR(500) NOT NULL,
  "notes" TEXT,
  "actorId" TEXT NOT NULL,
  "requestKey" UUID NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "VehicleExpense_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "VehicleExpense_requestKey_key" UNIQUE ("requestKey"),
  CONSTRAINT "VehicleExpense_vehicleId_fkey" FOREIGN KEY ("vehicleId") REFERENCES "Vehicle"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "VehicleExpense_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "VehicleExpense_amount_check" CHECK ("amount" > 0)
);
CREATE INDEX "VehicleExpense_vehicleId_expenseDate_idx" ON "VehicleExpense"("vehicleId", "expenseDate");
CREATE INDEX "VehicleExpense_type_expenseDate_idx" ON "VehicleExpense"("type", "expenseDate");

CREATE TABLE "VehicleDriverDay" (
  "id" TEXT NOT NULL,
  "employeeId" TEXT NOT NULL,
  "vehicleId" TEXT NOT NULL,
  "day" DATE NOT NULL,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "removedAt" TIMESTAMP(3),
  "removedById" TEXT,
  "removalReason" TEXT,
  "actorId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "VehicleDriverDay_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "VehicleDriverDay_employeeId_vehicleId_day_key" UNIQUE ("employeeId", "vehicleId", "day"),
  CONSTRAINT "VehicleDriverDay_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "VehicleDriverDay_vehicleId_fkey" FOREIGN KEY ("vehicleId") REFERENCES "Vehicle"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "VehicleDriverDay_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "VehicleDriverDay_removedById_fkey" FOREIGN KEY ("removedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "VehicleDriverDay_vehicleId_day_idx" ON "VehicleDriverDay"("vehicleId", "day");
CREATE INDEX "VehicleDriverDay_employeeId_day_idx" ON "VehicleDriverDay"("employeeId", "day");

CREATE TABLE "VehicleDriverSource" (
  "id" TEXT NOT NULL,
  "vehicleDayId" TEXT NOT NULL,
  "sourceType" VARCHAR(24) NOT NULL,
  "sourceId" VARCHAR(100) NOT NULL,
  "actorId" TEXT NOT NULL,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "removedAt" TIMESTAMP(3),
  "removedById" TEXT,
  "removalReason" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "VehicleDriverSource_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "VehicleDriverSource_sourceType_sourceId_key" UNIQUE ("sourceType", "sourceId"),
  CONSTRAINT "VehicleDriverSource_vehicleDayId_fkey" FOREIGN KEY ("vehicleDayId") REFERENCES "VehicleDriverDay"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "VehicleDriverSource_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "VehicleDriverSource_removedById_fkey" FOREIGN KEY ("removedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "VehicleDriverSource_vehicleDayId_createdAt_idx" ON "VehicleDriverSource"("vehicleDayId", "createdAt");

ALTER TABLE "Payment" ADD CONSTRAINT "Payment_collectionExpenseVehicleId_fkey"
  FOREIGN KEY ("collectionExpenseVehicleId") REFERENCES "Vehicle"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CollectionBatch" ADD CONSTRAINT "CollectionBatch_sharedExpenseVehicleId_fkey"
  FOREIGN KEY ("sharedExpenseVehicleId") REFERENCES "Vehicle"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "Payment_collectionExpenseVehicleId_idx" ON "Payment"("collectionExpenseVehicleId");
CREATE INDEX "CollectionBatch_sharedExpenseVehicleId_idx" ON "CollectionBatch"("sharedExpenseVehicleId");
