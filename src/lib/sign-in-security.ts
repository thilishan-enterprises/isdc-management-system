import { createHmac } from "node:crypto";
import { isIP } from "node:net";
import { prisma } from "./prisma";
import { authenticateAccount } from "./account-credentials";
import { createBrowserSession } from "./browser-session";
import { isLoginRole } from "./login-policy";

export function trustedNetwork(headers: Headers, vercel: boolean) {
  const ip = vercel ? headers.get("x-vercel-forwarded-for")?.trim() : undefined;
  if (!ip || ip.includes("%") || !isIP(ip)) return "unavailable";
  if (isIP(ip) === 4) return ip;
  const canonical = new URL(`http://[${ip}]`).hostname.slice(1, -1);
  if (canonical.startsWith("::ffff:")) {
    const halves = canonical.slice(7).split(":").map(x => Number.parseInt(x, 16));
    if (halves.length === 2) return halves.flatMap(x => [x >> 8, x & 255]).join(".");
  }
  const [first, last] = canonical.split("::");
  const left = first ? first.split(":") : [];
  const right = last ? last.split(":") : [];
  const words = last === undefined ? left : [...left, ...Array(8 - left.length - right.length).fill("0"), ...right];
  return words.slice(0, 4).join(":") + "::/64";
}

const windowMs = 5 * 60_000;
const retentionMs = 60 * 60_000;
const rowLimit = 30_000;

export async function protectedSignIn(username: unknown, password: unknown, role: unknown, headers: Headers) {
  const secret = process.env.AUTH_SECRET ?? process.env.NEXTAUTH_SECRET;
  if (!secret) throw new Error("Sign-in protection configuration is unavailable.");
  const network = trustedNetwork(headers, process.env.VERCEL === "1");
  const name = typeof username === "string" && username.length <= 1_024
    ? username.trim().toUpperCase().toLowerCase() : "";
  const digest = (purpose: string, ...values: string[]) => createHmac("sha256", secret)
    .update(JSON.stringify(["sign-in-v1", purpose, ...values])).digest("hex");
  const networkKey = digest("network", network);
  const pairKey = digest("pair", network, name);
  return prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT 1::int FROM pg_advisory_xact_lock(1431523923, ${Number.parseInt(networkKey.slice(0, 8), 16) | 0}::int)`;
    const now = new Date();
    const rows = await tx.signInThrottle.findMany({ where: { key: { in: [networkKey, pairKey] } } });
    const buckets = [{ key: networkKey, limit: 30 }, { key: pairKey, limit: 5 }]
      .map(bucket => ({ ...bucket, row: rows.find(row => row.key === bucket.key) }));
    const blocked = buckets.find(({ row }) => row?.blockedUntil && row.blockedUntil > now);
    if (blocked?.row) {
      if (!blocked.row.lastThrottleEvent || +now - +blocked.row.lastThrottleEvent >= windowMs) {
        await tx.signInThrottle.update({ where: { key: blocked.key }, data: { lastThrottleEvent: now } });
        await tx.authSecurityEvent.create({ data: { kind: "SIGN_IN_THROTTLED", recordedAt: now } });
      }
      return null;
    }
    const user = await authenticateAccount(username, password, tx);
    const observed = new Date();
    if (user && isLoginRole(role) && user.role === role) {
      // Clear the pair on success without resetting office-wide failed-attempt evidence.
      await tx.signInThrottle.deleteMany({ where: { key: pairKey } });
      const sessionKey = await createBrowserSession(tx, user.id, user.sessionVersion, observed);
      return { ...user, sessionKey };
    }
    if (rows.length < buckets.length) {
      await tx.$queryRaw`SELECT 1::int FROM pg_advisory_xact_lock(1431523924, 1)`;
      if (await tx.signInThrottle.count() + buckets.length - rows.length > rowLimit) {
        throw new Error("Sign-in protection capacity is unavailable.");
      }
    }
    await tx.authSecurityEvent.create({ data: { kind: "SIGN_IN_FAILED", recordedAt: observed } });
    for (const { key, limit, row } of buckets) {
      const fresh = !row || row.windowUntil <= observed;
      const failures = fresh ? 1 : row.failures + 1;
      const hit = failures >= limit;
      const previous = row && row.purgeAfter > observed ? row.escalation : 0;
      const escalation = hit ? Math.min(3, previous + 1) : previous;
      const data = {
        failures, escalation,
        windowUntil: fresh ? new Date(+observed + windowMs) : row.windowUntil,
        blockedUntil: hit ? new Date(+observed + escalation * windowMs) : null,
        purgeAfter: new Date(+observed + retentionMs),
      };
      await tx.signInThrottle.upsert({ where: { key }, update: data, create: { key, ...data } });
    }
    return null;
  }, { isolationLevel: "ReadCommitted", timeout: 15_000 });
}
