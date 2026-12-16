import assert from "node:assert/strict";
import { test } from "node:test";
import { isLoginRole, loginNotice, safeAuthDestination } from "./login-policy";
import { readRememberedUsernames, updateRememberedUsername, usernamePreferenceKey } from "./remembered-usernames";

test("roles, callback destinations and notices use fixed allowlists", () => {
  const base = "https://example.test";
  assert.ok(isLoginRole("ADMIN") && isLoginRole("STAFF"));
  for (const value of [undefined, null, "admin", ["ADMIN"], "ADMIN "]) assert.equal(isLoginRole(value), false);
  for (const input of ["https://evil.test", "//evil.test", "/\\evil.test", "https://example.test@evil.test", "/users", "javascript:alert(1)"]) {
    assert.equal(safeAuthDestination(input, base), base + "/");
  }
  assert.equal(safeAuthDestination("/dashboard?callbackUrl=https://evil.test", base), base + "/dashboard");
  assert.equal(safeAuthDestination("/login?notice=passwordChanged", base), base + "/login?notice=passwordChanged");
  assert.equal(loginNotice("<script>"), undefined);
  assert.equal(loginNotice("toString"), undefined);
});

test("only clean supported per-role usernames survive storage handling", () => {
  const map = new Map<string, string>();
  const storage: Storage = {
    get length() { return map.size; }, clear: () => map.clear(),
    key: index => [...map.keys()][index] ?? null,
    getItem: key => map.get(key) ?? null,
    setItem: (key, value) => { map.set(key, value); },
    removeItem: key => { map.delete(key); },
  };
  for (const invalid of ["{", '{"version":99,"ADMIN":"Ana"}', '{"version":1,"ADMIN":12,"STAFF":" Bad "}', "x".repeat(16385)]) {
    map.set(usernamePreferenceKey, invalid);
    assert.deepEqual(readRememberedUsernames(storage), {});
  }
  assert.deepEqual(readRememberedUsernames({ getItem() { throw new Error("blocked"); } }), {});
  updateRememberedUsername(storage, "ADMIN", "Ana");
  updateRememberedUsername(storage, "STAFF", "Lee");
  assert.deepEqual(readRememberedUsernames(storage), { ADMIN: "Ana", STAFF: "Lee" });
  updateRememberedUsername(storage, "ADMIN", "New");
  updateRememberedUsername(storage, "STAFF");
  assert.deepEqual(JSON.parse(map.get(usernamePreferenceKey)!), { version: 1, ADMIN: "New" });
});
