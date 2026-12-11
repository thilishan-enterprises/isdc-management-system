import test from "node:test";
import assert from "node:assert/strict";
import { isolatedDatabaseEnvironment, validateDisposableDatabaseTarget, verifyEnvironmentDatabaseTarget } from "./database-target-safety.mjs";

test("accepts only explicit loopback disposable PostgreSQL targets without connecting", () => {
  const target = "postgresql://test_user:random_secret@127.0.0.1:54327/disposable_test";
  assert.deepEqual(validateDisposableDatabaseTarget(target, { expectedDatabase: "disposable_test", expectedPort: 54327 }),
    { hostname: "127.0.0.1", port: "54327", database: "disposable_test" });
  const normalDevelopmentUrl = "postgresql://dev:secret@dev.example.invalid/isdc_dev";
  const parentEnvironment = { DATABASE_URL: normalDevelopmentUrl, SECRET_KEY: "must-not-inherit", PATH: "bin" };
  const env = isolatedDatabaseEnvironment(target, parentEnvironment);
  assert.equal(verifyEnvironmentDatabaseTarget(env).database, "disposable_test");
  assert.equal(env.SECRET_KEY, undefined);
  assert.equal(env.DATABASE_URL, target);
  assert.equal(parentEnvironment.DATABASE_URL, normalDevelopmentUrl, "test child setup must not overwrite the normal development URL");
});

test("rejects remote, missing, malformed and ambiguous targets without connecting", () => {
  for (const target of [undefined, "", "not a url", "postgresql://u:p@db.internal:5432/test", "postgresql://u:p@abc.neon.tech/test", "postgresql://u:p@127.0.0.1/test?sslmode=require", "postgresql://u:p@127.0.0.1:5432/"]) {
    assert.throws(() => validateDisposableDatabaseTarget(target));
  }
  assert.throws(() => validateDisposableDatabaseTarget("postgresql://u:p@127.0.0.1:5432/other", { expectedDatabase: "disposable_test" }));
  assert.throws(() => verifyEnvironmentDatabaseTarget({ DATABASE_URL: "postgresql://u:p@127.0.0.1:5432/test", TEST_DATABASE_URL: "postgresql://u:p@remote.invalid/test" }));
});
