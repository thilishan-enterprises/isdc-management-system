import type { Prisma } from "@/generated/prisma/client";
import { requireAdmin } from "@/lib/auth-guards";
import { accountEmployeeSelect, isAccountActive, isEmployeeEligible } from "@/lib/account-status";
import { collectionDay } from "@/lib/collection-money";
import { getSriLankaCreatedAtRange } from "@/lib/customer-created-date";
import { directoryWindow } from "@/lib/directory-pagination";
import { prisma } from "@/lib/prisma";
import { hasHistoricalAttribution } from "@/lib/account-security";

export const auditActions = {
  USER_CREATED: "Account created",
  USER_USERNAME_CHANGED: "Username changed",
  USER_ROLE_CHANGED: "Role changed",
  USER_EMPLOYEE_LINKED: "Employee associated",
  USER_ACTIVATED: "Account activated",
  USER_DEACTIVATED: "Account deactivated",
  USER_PASSWORD_RESET: "Password reset",
  USER_PASSWORD_CHANGED: "Password changed",
  USER_SESSIONS_REVOKED: "Sessions revoked",
};

type Query = Record<string, string | string[] | undefined>;
const accountSelect = {
  id: true, username: true, role: true, isActive: true, employeeId: true,
  createdAt: true, updatedAt: true, mustChangePassword: true, sessionVersion: true,
  employee: { select: { id: true, fullName: true, ...accountEmployeeSelect } },
} as const satisfies Prisma.UserSelect;
const directorySelect = {
  id: true, username: true, role: true, isActive: true, mustChangePassword: true,
  employee: { select: { fullName: true, ...accountEmployeeSelect } },
} as const satisfies Prisma.UserSelect;

function employeeEligibleWhere(now: Date): Prisma.EmployeeWhereInput {
  const day = new Date(collectionDay(now) + "T00:00:00Z");
  return { isActive: true, AND: [
    { OR: [{ joiningDate: null }, { joiningDate: { lte: day } }] },
    { OR: [{ resignationDate: null }, { resignationDate: { gte: day } }] },
  ] };
}

function accessStatus(user: Prisma.UserGetPayload<{ select: typeof directorySelect }>, now: Date) {
  const eligible = isAccountActive(user, now);
  const employee = user.employee;
  const eligibility = !user.isActive ? "Account inactive"
    : employee && !employee.isActive ? "Employee inactive"
    : employee?.resignationDate && !eligible && employee.resignationDate.toISOString().slice(0, 10) < collectionDay(now)
      ? "Employee resigned"
      : !eligible ? "Employment starts later"
        : user.mustChangePassword ? "Password change required" : "Eligible";
  return { eligible, eligibility, employeeEligible: employee ? isEmployeeEligible(employee, now) : null };
}

export async function readUserDirectory(query: Query) {
  const { user: actor } = await requireAdmin();
  const now = new Date();
  const q = typeof query.q === "string" ? query.q.trim().slice(0, 150) : "";
  const role = query.role === "ADMIN" || query.role === "STAFF" ? query.role : "";
  const status = query.accountStatus === "active" || query.accountStatus === "inactive" ? query.accountStatus : "";
  const association = query.association === "linked" || query.association === "unlinked" ? query.association : "";
  const contains = { contains: q, mode: "insensitive" as const };
  const effective: Prisma.UserWhereInput = { isActive: true, OR: [
    { employeeId: null }, { employee: { is: employeeEligibleWhere(now) } },
  ] };
  const where: Prisma.UserWhereInput = {
    ...(role && { role }),
    ...(status && { isActive: status === "active" }),
    ...(association && { employeeId: association === "linked" ? { not: null } : null }),
    ...(q && { OR: [{ username: contains }, { employee: { is: { OR: [
      { fullName: contains }, { id: { equals: q } },
    ] } } }] }),
  };
  return prisma.$transaction(async tx => {
    const total = await tx.user.count({ where });
    const active = await tx.user.count({ where: { AND: [where, { isActive: true }] } });
    const admins = await tx.user.count({ where: { AND: [where, { role: "ADMIN" }] } });
    const eligible = await tx.user.count({ where: { AND: [where, effective] } });
    const window = directoryWindow(query, total);
    const rows = await tx.user.findMany({
      where, orderBy: [{ username: "asc" }, { id: "asc" }], skip: window.skip, take: window.take, select: directorySelect,
    });
    return { actorId: actor.id, rows: rows.map(row => ({
      id: row.id, username: row.username, role: row.role, isActive: row.isActive,
      employeeName: row.employee?.fullName ?? null, eligibility: accessStatus(row, now).eligibility,
    })),
      window, stats: { total, active, admins, inactive: total - active, eligible },
      filters: { q, role, accountStatus: status, association, size: String(window.pageSize) } };
  }, { isolationLevel: "RepeatableRead" });
}

function evidence(value: Prisma.JsonValue | null) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(["username", "role", "employeeId", "isActive", "mustChangePassword", "sessionVersion"]
    .flatMap(key => {
      const entry = value[key];
      return entry === null || typeof entry === "string" || typeof entry === "boolean" || typeof entry === "number"
        ? [[key, entry]] : [];
    }));
}

export async function readUserDetails(id: string, filters: { event?: string; from?: string; to?: string; page?: number }) {
  await requireAdmin();
  const now = new Date();
  const event = filters.event && Object.hasOwn(auditActions, filters.event) ? filters.event : undefined;
  const date = getSriLankaCreatedAtRange(filters.from || filters.to, filters.to || filters.from);
  if ((filters.from || filters.to) && !date) return null;
  const where: Prisma.AuditLogWhereInput = { entityType: "User", entityId: id,
    action: event ?? { in: Object.keys(auditActions) }, ...(date && { createdAt: date }) };
  return prisma.$transaction(async tx => {
    const user = await tx.user.findUnique({ where: { id }, select: accountSelect });
    if (!user) return null;
    const eligible = isAccountActive(user, now);
    const sessions = eligible ? await tx.authSession.count({ where: {
      userId: id, accountVersion: user.sessionVersion, endedAt: null,
      idleUntil: { gt: now }, absoluteUntil: { gt: now }, midnightAt: { gt: now },
    } }) : 0;
    const total = await tx.auditLog.count({ where });
    const associationProtected = user.employeeId === null && await hasHistoricalAttribution(tx, id);
    const page = Math.min(Math.max(1, filters.page ?? 1), Math.max(1, Math.ceil(total / 10)));
    const rows = await tx.auditLog.findMany({ where, orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: (page - 1) * 10, take: 10, select: { id: true, action: true, reason: true, createdAt: true,
        beforeData: true, afterData: true, user: { select: { username: true } } } });
    return { account: { ...user, ...accessStatus(user, now) }, sessions, associationProtected, page, total,
      events: rows.map(row => ({ id: row.id, label: auditActions[row.action as keyof typeof auditActions],
        reason: row.reason, actor: row.user.username, target: user.username, at: row.createdAt,
        before: evidence(row.beforeData), after: evidence(row.afterData) })) };
  }, { isolationLevel: "RepeatableRead" });
}

export async function findUserEmployeeOptions(query: string) {
  await requireAdmin();
  const q = query.trim().slice(0, 100);
  const rows = await prisma.employee.findMany({
    where: { ...employeeEligibleWhere(new Date()), user: { is: null },
      OR: [{ fullName: { contains: q, mode: "insensitive" } }, { id: { equals: q } }] },
    take: 30, orderBy: [{ fullName: "asc" }, { id: "asc" }], select: { id: true, fullName: true },
  });
  return rows.map(row => ({ value: row.id, label: row.fullName }));
}

export type UserDirectoryData = Awaited<ReturnType<typeof readUserDirectory>>;
export type UserDetailsData = NonNullable<Awaited<ReturnType<typeof readUserDetails>>>;
