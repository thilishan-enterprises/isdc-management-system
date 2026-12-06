BEGIN;

CREATE EXTENSION IF NOT EXISTS btree_gist;

ALTER TABLE "Employee" ADD COLUMN "drivesForSales" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "drivesForCollections" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "EmployeeDriverDay" (
  "employeeId" TEXT NOT NULL REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "day" DATE NOT NULL,
  "assigned" BOOLEAN NOT NULL,
  "amount" DECIMAL(14,2),
  "source" TEXT NOT NULL,
  "postedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("employeeId","day"),
  CHECK (("assigned" AND "amount" IS NOT NULL AND "amount" >= 0 AND "amount" <> 'NaN'::numeric)
    OR (NOT "assigned" AND "amount" IS NULL))
);

INSERT INTO "EmployeeTaskType" (id, name)
SELECT 'employee-task-driver', candidate
FROM generate_series(0, (SELECT count(*)::int FROM "EmployeeTaskType")) AS suffix(n)
CROSS JOIN LATERAL (SELECT CASE WHEN n=0 THEN 'Driver' ELSE 'Driver (system ' || n || ')' END AS candidate) label
WHERE NOT EXISTS (SELECT 1 FROM "EmployeeTaskType" WHERE name=candidate)
ORDER BY n LIMIT 1;

CREATE TABLE "EmployeeEmploymentPeriod" (
  "id" TEXT PRIMARY KEY,
  "employeeId" TEXT NOT NULL REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "startsOn" DATE NOT NULL,
  "endsOn" DATE,
  CONSTRAINT "EmployeeEmploymentPeriod_ordered_dates"
    CHECK ("endsOn" IS NULL OR "endsOn" >= "startsOn"),
  CONSTRAINT "EmployeeEmploymentPeriod_no_overlaps"
    EXCLUDE USING gist ("employeeId" WITH =, daterange("startsOn", "endsOn", '[]') WITH &&)
);

CREATE UNIQUE INDEX "EmployeeEmploymentPeriod_employeeId_startsOn_key"
  ON "EmployeeEmploymentPeriod" ("employeeId", "startsOn");

INSERT INTO "EmployeeEmploymentPeriod" ("id", "employeeId", "startsOn", "endsOn")
SELECT 'opening:' || id, id, "joiningDate", "resignationDate"
FROM "Employee"
WHERE "joiningDate" IS NOT NULL;

COMMIT;
