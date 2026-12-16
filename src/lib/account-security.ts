import { Prisma } from "@/generated/prisma/client";
import { accountEmployeeSelect, isAccountActive, isCurrentSession } from "./account-status";
import { readBrowserSession } from "./browser-session";

type Tx = Prisma.TransactionClient;

export type AccountActor = {
  id: string;
  sessionVersion?: number;
  authenticatedUntil?: number;
  sessionKey?: string;
};

export class AccountSecurityError extends Error {}

export async function lockAccountLifecycle(tx: Tx) {
  // All lifecycle writers acquire this before locking or reading account/employee rows.
  await tx.$queryRaw`SELECT 1::int AS locked FROM pg_advisory_xact_lock(1431523922, 1)`;
}

export async function verifyAccountActor(tx: Tx, actor: AccountActor, access: "ADMIN" | "password") {
  const user = await tx.user.findUnique({
    where: { id: actor.id },
    select: {
      role: true, isActive: true, mustChangePassword: true, sessionVersion: true,
      employee: { select: accountEmployeeSelect },
    },
  });
  if (!user || !isAccountActive(user) || !isCurrentSession(actor, user.sessionVersion) ||
      (actor.sessionKey && !await readBrowserSession(actor, tx)) ||
      (access === "ADMIN" && (user.role !== "ADMIN" || user.mustChangePassword))) {
    throw new AccountSecurityError("Your account cannot perform this action. Sign in again if needed.");
  }
}

export async function requireContinuingAdministrator(tx: Tx, now = new Date()) {
  const admins = await tx.user.findMany({
    where: { role: "ADMIN", isActive: true },
    select: { isActive: true, employee: { select: accountEmployeeSelect } },
  });
  if (!admins.some(admin => isAccountActive(admin, now) && !admin.employee?.resignationDate)) {
    throw new AccountSecurityError("Keep an active administrator without a scheduled resignation before making this change.");
  }
}

export async function employeeAccessChanged(tx: Tx, employeeId: string, actorId: string) {
  const before = await tx.user.findUnique({
    where: { employeeId }, select: { id: true, isActive: true, role: true, sessionVersion: true },
  });
  if (!before) return;
  const after = await tx.user.update({
    where: { id: before.id },
    data: { sessionVersion: { increment: 1 } },
    select: { sessionVersion: true },
  });
  if (before.role === "ADMIN" && before.isActive) await requireContinuingAdministrator(tx);
  await tx.auditLog.create({ data: {
    userId: actorId, entityType: "User", entityId: before.id, action: "USER_SESSIONS_REVOKED",
    reason: "Linked employee access changed", beforeData: { sessionVersion: before.sessionVersion }, afterData: after,
  } });
}

export async function assertAvailableUsername(tx: Tx, username: string, exceptId?: string) {
  // Existing case variants remain usable. New writes are serialized by the lifecycle lock.
  const literal = username.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const sameUsername = new RegExp(`^${literal}$`, "iu");
  const existing = await tx.user.findMany({
    where: exceptId ? { id: { not: exceptId } } : undefined,
    select: { username: true },
  });
  if (existing.some(user => sameUsername.test(user.username.trim()))) {
    throw new AccountSecurityError("That username is already in use.");
  }
}

export async function assertNoHistoricalAttribution(tx: Tx, userId: string) {
  // The exclusive row lock conflicts with FK key-share locks taken by new referencing writes.
  await tx.$queryRaw`SELECT id FROM public."User" WHERE id = ${userId} FOR UPDATE`;
  if (await hasHistoricalAttribution(tx, userId)) {
    throw new AccountSecurityError("This account has historical attribution and cannot be linked through routine management.");
  }
}

export async function hasHistoricalAttribution(tx: Tx, userId: string) {
  const references = await tx.$queryRaw<{ relation: string; column: string }[]>`
    SELECT format('%I.%I', ns.nspname, rel.relname) AS relation,
           quote_ident(src.attname) AS column
    FROM pg_catalog.pg_constraint c
    JOIN pg_catalog.pg_class rel ON rel.oid = c.conrelid
    JOIN pg_catalog.pg_namespace ns ON ns.oid = rel.relnamespace
    CROSS JOIN LATERAL unnest(c.conkey, c.confkey) AS keys(srcnum, dstnum)
    JOIN pg_catalog.pg_attribute src ON src.attrelid = c.conrelid AND src.attnum = keys.srcnum
    JOIN pg_catalog.pg_attribute dst ON dst.attrelid = c.confrelid AND dst.attnum = keys.dstnum
    WHERE c.contype = 'f' AND c.confrelid = 'public."User"'::regclass AND dst.attname = 'id'
      AND NOT (ns.nspname = 'public' AND rel.relname = 'UserDraft')
  `;
  for (const reference of references) {
    // Both identifiers were quoted by PostgreSQL. The account ID remains a bind parameter.
    const [row] = await tx.$queryRaw<{ present: boolean }[]>`
      SELECT EXISTS (
        SELECT 1 FROM ${Prisma.raw(reference.relation)} WHERE ${Prisma.raw(reference.column)} = ${userId}
      ) AS present
    `;
    if (row.present) return true;
  }
  // Assisted operations can store their approving User only in immutable audit evidence.
  const [approval] = await tx.$queryRaw<{ present: boolean }[]>`
    SELECT EXISTS (
      SELECT 1 FROM public."AuditLog"
      WHERE "beforeData"->>'approvedByUserId' = ${userId}
         OR "afterData"->>'approvedByUserId' = ${userId}
         OR "afterData"#>>'{details,approvedByUserId}' = ${userId}
    ) AS present
  `;
  return approval.present;
}
