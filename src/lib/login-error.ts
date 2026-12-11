import { AuthError, CredentialsSignin } from "next-auth";

export type LoginErrorCode = "CredentialsSignin" | "SignInUnavailable";

export function loginErrorCode(error: unknown): LoginErrorCode | null {
  if (error instanceof CredentialsSignin) return "CredentialsSignin";
  if (error instanceof AuthError) return "SignInUnavailable";
  return null;
}
