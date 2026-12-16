"use server";

import { redirect } from "next/navigation";
import { signOut } from "@/auth";
import { getEligibleSession } from "@/lib/auth-guards";
import { changeOwnPassword } from "@/lib/account-management";
import { AccountSecurityError } from "@/lib/account-security";

export async function updatePassword(_previous: string | null, form: FormData) {
  const session = await getEligibleSession();
  if (!session) redirect("/login");
  const currentPassword = form.get("currentPassword");
  const password = form.get("password");
  const confirmation = form.get("confirmation");
  if (typeof currentPassword !== "string" || typeof password !== "string" || typeof confirmation !== "string") {
    return "Enter the current password, new password and confirmation.";
  }
  try {
    await changeOwnPassword(session.user, { currentPassword, password, confirmation });
  } catch (error) {
    if (error instanceof AccountSecurityError) return error.message;
    return "The change could not be confirmed. Sign in again before retrying.";
  }
  await signOut({ redirectTo: "/login?notice=passwordChanged" });
  return null;
}

export async function exitPasswordChange() {
  await signOut({ redirectTo: "/login" });
}
