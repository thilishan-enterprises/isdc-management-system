import { createHash, randomBytes } from "node:crypto";
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "./prisma";
import { accountEmployeeSelect, isAccountActive } from "./account-status";
import { effectiveExpiry, idleMs, sessionBoundaries, syncMs } from "./session-policy";

type Tx = Prisma.TransactionClient;
type Token = { sessionKey?: string; id?: string; sessionVersion?: number };
const sessionKey = (id: string) => createHash("sha256").update(id).digest("hex");
const validKey = (key?: string): key is string => typeof key === "string" && /^[a-f0-9]{64}$/.test(key);

export async function createBrowserSession(tx: Tx, userId: string, accountVersion: number, now: Date) {
  const key = randomBytes(32).toString("hex");
  await tx.authSession.create({
    data: { id: sessionKey(key), userId, accountVersion, ...sessionBoundaries(now) },
  });
  await tx.authSecurityEvent.create({ data: { kind: "SIGN_IN", userId, recordedAt: now } });
  return key;
}

async function findSession(tx: Tx, key: string) {
  return tx.authSession.findUnique({
    where: { id: sessionKey(key) },
    include: { user: { select: {
      isActive: true, sessionVersion: true, employee: { select: accountEmployeeSelect },
    } } },
  });
}

export async function recordSessionEnd(
  tx: Tx, row: { id: string; userId: string; lastActivityAt: Date }, kind: string, effectiveAt: Date, now: Date,
) {
  const { count } = await tx.authSession.updateMany({
    where: { id: row.id, endedAt: null, lastActivityAt: row.lastActivityAt }, data: { endedAt: effectiveAt },
  });
  if (count) await tx.authSecurityEvent.create({ data: { userId: row.userId, kind, effectiveAt, recordedAt: now } });
}

function endReason(row: NonNullable<Awaited<ReturnType<typeof findSession>>>, now: Date) {
  const expiry = effectiveExpiry(row);
  if (+now >= expiry.at) return { kind: `EXPIRED_${expiry.reason.toUpperCase()}`, at: new Date(expiry.at) };
  if (row.user.sessionVersion !== row.accountVersion || !isAccountActive(row.user, now)) {
    return { kind: "REVOKED", at: now };
  }
  return null;
}

export async function readBrowserSession(token: Token, tx: Tx = prisma) {
  if (!validKey(token.sessionKey)) return null;
  const row = await findSession(tx, token.sessionKey);
  if (!row || row.endedAt || row.userId !== token.id || row.accountVersion !== token.sessionVersion) return null;
  if (endReason(row, new Date())) return null;
  return row;
}

export async function lockBrowserSessionForWrite(token: Token, tx: Tx) {
  if (!validKey(token.sessionKey) || !token.id) return null;
  await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${token.id} FOR SHARE`;
  await tx.$queryRaw`SELECT "id" FROM "AuthSession" WHERE "id" = ${sessionKey(token.sessionKey)} FOR SHARE`;
  return readBrowserSession(token, tx);
}

// Authentication checks stay read-only on valid requests. End evidence is written only when observed.
export async function observeBrowserSession(token: Token) {
  if (!validKey(token.sessionKey)) return null;
  const row = await findSession(prisma, token.sessionKey);
  if (!row || row.endedAt || row.userId !== token.id || row.accountVersion !== token.sessionVersion) return null;
  const now = new Date();
  const end = endReason(row, now);
  if (!end) return row;
  await prisma.$transaction(tx => recordSessionEnd(tx, row, end.kind, end.at, now));
  return null;
}

export async function continueBrowserSession(token: Token, expectedIdleUntil: number, explicit: boolean) {
  const key = token.sessionKey;
  if (!validKey(key)) return null;
  return prisma.$transaction(async tx => {
    // Same order as account lifecycle writes. The per-session row lock also serializes sign-out.
    await tx.$queryRaw`SELECT 1::int FROM pg_advisory_xact_lock(1431523922, 1)`;
    await tx.$queryRaw`SELECT "id" FROM "AuthSession" WHERE "id" = ${sessionKey(key)} FOR UPDATE`;
    const row = await readBrowserSession(token, tx);
    if (!row) return null;
    const now = new Date();
    if (endReason(row, now)) return null;
    const updated = +row.idleUntil === expectedIdleUntil &&
      (explicit || +now - +row.lastActivityAt >= syncMs - 1_000)
      ? await tx.authSession.update({
        where: { id: row.id }, data: { lastActivityAt: now, idleUntil: new Date(+now + idleMs) },
      })
      : row;
    return { ...effectiveExpiry(updated), idleUntil: +updated.idleUntil, now: +now };
  });
}

export async function terminateBrowserSession(key?: string) {
  if (!validKey(key)) return;
  await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT "id" FROM "AuthSession" WHERE "id" = ${sessionKey(key)} FOR UPDATE`;
    const row = await findSession(tx, key);
    if (!row || row.endedAt) return;
    const now = new Date();
    const end = endReason(row, now);
    await recordSessionEnd(tx, row, end?.kind ?? "SIGN_OUT", end?.at ?? now, now);
  });
}
