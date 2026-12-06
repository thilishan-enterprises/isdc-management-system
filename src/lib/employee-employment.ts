import { Prisma } from "@/generated/prisma/client";

// Legacy undated profiles were eligible before formal employment periods existed.
export function employedOnSql(day: string) {
  return Prisma.sql`(
    EXISTS (SELECT 1 FROM "EmployeeEmploymentPeriod" p WHERE p."employeeId" = e.id
      AND p."startsOn" <= ${day}::date AND (p."endsOn" IS NULL OR p."endsOn" >= ${day}::date))
    OR (NOT EXISTS (SELECT 1 FROM "EmployeeEmploymentPeriod" p WHERE p."employeeId" = e.id)
      AND (e."joiningDate" IS NULL OR e."joiningDate" <= ${day}::date)
      AND (e."resignationDate" IS NULL OR e."resignationDate" >= ${day}::date))
  )`;
}
