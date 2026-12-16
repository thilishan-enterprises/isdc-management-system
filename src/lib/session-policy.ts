import { sessionDeadline } from "./account-status";

export const idleMs = 15 * 60_000;
export const warningMs = 2 * 60_000;
export const syncMs = 30_000;
export const absoluteSessionMs = 24 * 60 * 60_000;

export function sessionBoundaries(now: Date) {
  return {
    authenticatedAt: now,
    lastActivityAt: now,
    idleUntil: new Date(+now + idleMs),
    midnightAt: new Date(sessionDeadline(now)),
    absoluteUntil: new Date(+now + absoluteSessionMs),
  };
}

export function effectiveExpiry(session: { idleUntil: Date; midnightAt: Date; absoluteUntil: Date }) {
  const fixed = Math.min(+session.midnightAt, +session.absoluteUntil);
  return +session.idleUntil < fixed
    ? { at: +session.idleUntil, reason: "idle" as const }
    : { at: fixed, reason: +session.midnightAt <= +session.absoluteUntil ? "midnight" as const : "absolute" as const };
}
