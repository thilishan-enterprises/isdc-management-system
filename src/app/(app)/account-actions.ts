"use server";

import { signOut } from "@/auth";
import { requireUser } from "@/lib/auth-guards";
import { revokeOwnSessions } from "@/lib/account-management";
import { AccountSecurityError } from "@/lib/account-security";

export async function signOutAllDevices() {
  const { user } = await requireUser();
  try {
    await revokeOwnSessions(user);
  } catch (error) {
    return { ok: false as const, message: error instanceof AccountSecurityError ? error.message
      : "Sign-out could not be confirmed. Check whether your session is still active before retrying." };
  }
  // Account-level revocation already committed. Cookie removal is best effort.
  try { await signOut({ redirect: false, redirectTo: "/login" }); } catch { /* The old version remains revoked. */ }
  return { ok: true as const };
}
