import { collectionDate, collectionDay, collectionDayMs } from "./collection-money";

export const accountEmployeeSelect = { isActive: true, joiningDate: true, resignationDate: true } as const;

type EmployeeStatus = {
  isActive: boolean;
  joiningDate?: Date | null;
  resignationDate?: Date | null;
};

export function isEmployeeEligible(employee: EmployeeStatus, now = new Date()) {
  const day = collectionDay(now);
  return employee.isActive &&
    (!employee.joiningDate || employee.joiningDate.toISOString().slice(0, 10) <= day) &&
    (!employee.resignationDate || employee.resignationDate.toISOString().slice(0, 10) >= day);
}

export function isAccountActive(account: {
  isActive: boolean;
  employee: EmployeeStatus | null;
}, now = new Date()) {
  return account.isActive && (!account.employee || isEmployeeEligible(account.employee, now));
}

export function sessionDeadline(now = new Date()) {
  const midnight = collectionDate(collectionDay(now))!;
  return Math.min(+now + collectionDayMs, +midnight + collectionDayMs);
}

export function isCurrentSession(
  token: { sessionVersion?: unknown; authenticatedUntil?: unknown },
  sessionVersion: number,
  now = Date.now(),
) {
  return token.sessionVersion === sessionVersion &&
    typeof token.authenticatedUntil === "number" && token.authenticatedUntil > now;
}
