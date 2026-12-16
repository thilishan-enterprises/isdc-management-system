import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "./prisma";
import { effectiveExpiry } from "./session-policy";
import { recordSessionEnd } from "./browser-session";

export const securityEventRetentionDays = 90;
export const endedSessionRetentionDays = 7;

// Internal maintenance entry point. Keep off public routes and invoke only from a future authorized job.
export function cleanAuthenticationRecords(batchSize = 250, now = new Date()) {
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 1_000) throw new Error("Invalid security cleanup batch size.");
  const eventsBefore = new Date(+now - securityEventRetentionDays * 86_400_000);
  const sessionsBefore = new Date(+now - endedSessionRetentionDays * 86_400_000);
  return prisma.$transaction(async tx => {
    const expired = await tx.$queryRaw<{
      id: string; userId: string; lastActivityAt: Date; idleUntil: Date; midnightAt: Date; absoluteUntil: Date;
    }[]>`SELECT "id", "userId", "lastActivityAt", "idleUntil", "midnightAt", "absoluteUntil"
      FROM "AuthSession" WHERE "endedAt" IS NULL
      AND LEAST("idleUntil", "midnightAt", "absoluteUntil") <= ${now}::timestamp
      ORDER BY "idleUntil" LIMIT ${batchSize} FOR UPDATE SKIP LOCKED`;
    for (const session of expired) {
      const expiry = effectiveExpiry(session);
      await recordSessionEnd(tx, session, `EXPIRED_${expiry.reason.toUpperCase()}`, new Date(expiry.at), now);
    }
    return {
      observed: expired.length,
      sessions: await tx.$executeRaw`DELETE FROM "AuthSession" WHERE "id" IN (
        SELECT "id" FROM "AuthSession" WHERE "endedAt" <= ${sessionsBefore}::timestamp
        ORDER BY "endedAt" LIMIT ${batchSize} FOR UPDATE SKIP LOCKED)`,
      events: await tx.$executeRaw`DELETE FROM "AuthSecurityEvent" WHERE "id" IN (
        SELECT "id" FROM "AuthSecurityEvent" WHERE "recordedAt" <= ${eventsBefore}::timestamp
        ORDER BY "recordedAt" LIMIT ${batchSize} FOR UPDATE SKIP LOCKED)`,
      counters: await removeExpiredCounters(tx, now, batchSize),
    };
  });
}

function removeExpiredCounters(tx: Prisma.TransactionClient, now: Date, batchSize: number) {
  return tx.$executeRaw`DELETE FROM "SignInThrottle" WHERE "key" IN (
    SELECT "key" FROM "SignInThrottle" WHERE "purgeAfter" <= ${now}::timestamp
    ORDER BY "purgeAfter" LIMIT ${batchSize} FOR UPDATE SKIP LOCKED)`;
}
