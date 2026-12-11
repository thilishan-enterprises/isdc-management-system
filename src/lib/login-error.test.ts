import assert from "node:assert/strict";
import test from "node:test";
import { AuthError, CredentialsSignin } from "next-auth";
import { loginErrorCode } from "./login-error";

class CallbackRouteError extends AuthError {
  static type = "CallbackRouteError";
}

test("only invalid credentials use the generic credentials error", () => {
  assert.equal(loginErrorCode(new CredentialsSignin()), "CredentialsSignin");
});

test("Auth.js callback failures are reported as sign-in unavailable", () => {
  assert.equal(loginErrorCode(new CallbackRouteError("database query failed")), "SignInUnavailable");
});

test("non-auth errors are not silently converted to invalid credentials", () => {
  assert.equal(loginErrorCode(new Error("unexpected failure")), null);
});
