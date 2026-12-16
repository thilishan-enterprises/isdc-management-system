import assert from "node:assert/strict";
import { test } from "node:test";
import { isAccountActive, isCurrentSession, sessionDeadline } from "./account-status";
import { passwordPolicyError } from "./account-password";

test("linked accounts expire at the start of the day after resignation in Colombo", () => {
  const employee = { isActive: true, resignationDate: new Date("2026-12-13Z") };
  const account = { isActive: true, employee };
  assert.equal(isAccountActive(account, new Date("2026-12-13T18:29:59.999Z")), true);
  assert.equal(isAccountActive(account, new Date("2026-12-13T18:30:00.000Z")), false);
  assert.equal(isAccountActive({ ...account, employee: { ...employee, isActive: false } }), false);
  assert.equal(isAccountActive({ isActive: true, employee: null }), true);
});

test("versioned sessions require the original deadline and reject exactly at Colombo midnight", () => {
  const now = Date.parse("2026-12-13T18:29:59.999Z");
  const deadline = sessionDeadline(new Date(now));
  assert.equal(deadline, now + 1);
  assert.equal(sessionDeadline(new Date(deadline)), deadline + 86_400_000);
  const token = { sessionVersion: 0, authenticatedUntil: deadline };
  assert.equal(isCurrentSession(token, 0, now), true);
  assert.equal(isCurrentSession(token, 1, now), false);
  assert.equal(isCurrentSession(token, 0, deadline), false);
  assert.equal(isCurrentSession({ authenticatedUntil: deadline }, 0, now), false);
});

test("password boundaries are based on characters and UTF-8 bytes without trimming", () => {
  for (const password of [" secret phrase ", "😀".repeat(18), "a".repeat(72)]) {
    assert.equal(passwordPolicyError(password, password), null);
  }
  for (const password of ["a".repeat(14), "a".repeat(73), "😀".repeat(19), "a".repeat(15) + "\0"]) {
    assert.ok(passwordPolicyError(password, password));
  }
  assert.ok(passwordPolicyError(" secret phrase ", "secret phrase"));
});
