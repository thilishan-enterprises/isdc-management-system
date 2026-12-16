"use server";

import { signInWithCredentials } from "@/auth";
import { loginErrorCode } from "@/lib/login-error";

export async function login(formData: FormData) {
  try {
    const role = formData.get("role");
    const username = formData.get("username");
    const password = formData.get("password");
    if (typeof username !== "string" || typeof password !== "string") {
      return { ok: false as const, error: "CredentialsSignin" as const };
    }
    return { ok: true as const, account: await signInWithCredentials(username, password, typeof role === "string" ? role : "") };
  } catch (error) {
    return { ok: false as const, error: loginErrorCode(error) ?? "SignInUnavailable" as const };
  }
}
