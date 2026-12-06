BEGIN;
ALTER TABLE "Employee"
  ADD COLUMN "nic" TEXT,
  ADD COLUMN "additionalMobile" TEXT,
  ADD COLUMN "joiningDate" DATE,
  ADD COLUMN "resignationDate" DATE,
  ADD COLUMN "profileVersion" INTEGER NOT NULL DEFAULT 0,
  ADD CONSTRAINT "Employee_employment_dates_check" CHECK (
    "resignationDate" IS NULL OR ("joiningDate" IS NOT NULL AND "resignationDate" >= "joiningDate")
  ),
  ADD CONSTRAINT "Employee_nic_format_check" CHECK ("nic" IS NULL OR "nic" ~ '^([0-9]{9}[VX]?|[0-9]{12})$');
CREATE UNIQUE INDEX "Employee_nic_key" ON "Employee"("nic");
CREATE TYPE "EmployeeTaskKind" AS ENUM ('SALES','COLLECTIONS','OTHER');
CREATE TYPE "EmployeeAttendanceStatus" AS ENUM ('PRESENT','ABSENT','DAY_OFF','LEAVE');
CREATE TABLE "EmployeeTaskType" (
  "id" TEXT PRIMARY KEY,
  "kind" "EmployeeTaskKind" NOT NULL DEFAULT 'OTHER',
  "name" TEXT NOT NULL UNIQUE,
  "description" TEXT,
  "isActive" BOOLEAN NOT NULL DEFAULT TRUE,
  "version" INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX "EmployeeTaskType_semantic_kind_key" ON "EmployeeTaskType"("kind") WHERE "kind" <> 'OTHER';
INSERT INTO "EmployeeTaskType" ("id","kind","name")
VALUES ('employee-task-sales','SALES','Sales'), ('employee-task-collections','COLLECTIONS','Collections'), ('employee-task-other','OTHER','Other duties');
CREATE TABLE "EmployeeAssignment" (
  "id" TEXT PRIMARY KEY,
  "employeeId" TEXT NOT NULL REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "taskTypeId" TEXT NOT NULL REFERENCES "EmployeeTaskType"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "day" DATE NOT NULL,
  "rate" DECIMAL(5,2) NOT NULL CHECK ("rate" BETWEEN 0 AND 100),
  "notes" TEXT,
  "cancelledAt" TIMESTAMP(3),
  "version" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "createdById" TEXT NOT NULL REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "updatedById" TEXT NOT NULL REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "EmployeeAssignment_employeeId_day_taskTypeId_key" ON "EmployeeAssignment"("employeeId","day","taskTypeId");
CREATE INDEX "EmployeeAssignment_day_idx" ON "EmployeeAssignment"("day");
CREATE TABLE "EmployeeAttendance" (
  "id" TEXT PRIMARY KEY,
  "employeeId" TEXT NOT NULL REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "day" DATE NOT NULL,
  "status" "EmployeeAttendanceStatus" NOT NULL,
  "notes" TEXT,
  "version" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "createdById" TEXT NOT NULL REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "updatedById" TEXT NOT NULL REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "EmployeeAttendance_employeeId_day_key" ON "EmployeeAttendance"("employeeId","day");
CREATE INDEX "EmployeeAttendance_day_idx" ON "EmployeeAttendance"("day");
COMMIT;
