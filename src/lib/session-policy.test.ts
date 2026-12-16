import assert from "node:assert/strict";
import { test } from "node:test";
import { browserSessionCookies } from "./session-cookie";
import { effectiveExpiry, idleMs, sessionBoundaries, warningMs } from "./session-policy";

test("idle deadline is exactly fifteen minutes and absolute lifetime is fixed", () => {
  const issued = new Date("2026-12-13T08:00:00Z");
  const session = sessionBoundaries(issued);
  assert.equal(+session.idleUntil - +issued, idleMs);
  assert.equal(+session.absoluteUntil - +issued, 86_400_000);
  assert.deepEqual(effectiveExpiry(session), { at: +issued + idleMs, reason: "idle" });
  assert.equal(effectiveExpiry({ ...session, midnightAt: new Date("2026-12-16Z"), idleUntil: new Date("2026-12-15Z") }).reason, "absolute");
});

test("Colombo warning advances from three minutes to midnight without changing the boundary", () => {
  const midnight = Date.parse("2026-12-13T18:30:00Z");
  for (const minutes of [3, 2, 1 / 60]) {
    const issued = new Date(midnight - minutes * 60_000);
    const session = sessionBoundaries(issued);
    assert.deepEqual(effectiveExpiry(session), { at: midnight, reason: "midnight" });
    assert.equal(midnight - +issued === warningMs, minutes === 2);
  }
  assert.equal(+sessionBoundaries(new Date(midnight - 1)).midnightAt, midnight);
  assert.equal(+sessionBoundaries(new Date(midnight)).midnightAt, midnight + 86_400_000);
});

test("active Auth.js chunks lose persistence without stripping deletion or CSRF attributes", () => {
  const headers = new Headers();
  headers.append("Set-Cookie", "__Secure-authjs.session-token.0=fixture; Path=/; Expires=Sun, 13 Dec 2026 18:30:00 GMT; HttpOnly; Secure; SameSite=Lax");
  headers.append("Set-Cookie", "__Secure-authjs.session-token.1=; Max-Age=0; HttpOnly; Secure; SameSite=Lax");
  headers.append("Set-Cookie", "authjs.csrf-token=fixture; Max-Age=600; HttpOnly");
  const cookies = browserSessionCookies(new Response(null, { headers })).headers.getSetCookie();
  assert.deepEqual(cookies, [
    "__Secure-authjs.session-token.0=fixture; Path=/; HttpOnly; Secure; SameSite=Lax",
    "__Secure-authjs.session-token.1=; Max-Age=0; HttpOnly; Secure; SameSite=Lax",
    "authjs.csrf-token=fixture; Max-Age=600; HttpOnly",
  ]);
});
