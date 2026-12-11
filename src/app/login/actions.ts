"use server";

import { signIn } from "@/auth";
import { loginErrorCode } from "@/lib/login-error";
import { redirect } from "next/navigation";

export async function login(formData: FormData) {
  try {
    await signIn("credentials", {
      username: String(formData.get("username") ?? ""),
      password: String(formData.get("password") ?? ""),
      redirectTo: "/dashboard",
    });
  } catch (error) {
    const errorCode = loginErrorCode(error);
    if (errorCode) {
      redirect(`/login?error=${errorCode}`);
    }

    throw error;
  }
}
