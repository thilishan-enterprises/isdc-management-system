"use server";

import { revalidatePath } from "next/cache";
import { getActiveSession } from "@/lib/auth-guards";
import { applyRestriction, readRestrictions, restrictionReasons, type RestrictionCommand } from "@/lib/sale-collection-restrictions";

export async function getSaleRestrictions(id: string) {
  if (!(await getActiveSession()) || typeof id !== "string" || !id || id.length > 100) return null;
  const result = await readRestrictions(id);
  return result ? { ...result, reasons: [...restrictionReasons] } : null;
}

export async function saveSaleRestriction(command: RestrictionCommand) {
  const session = await getActiveSession();
  if (!session || !["ADMIN", "STAFF"].includes(session.user.role)) return { success: false as const, error: "Sign in to manage collections." };
  const result = await applyRestriction(session.user.id, command);
  if (result.success) {
    revalidatePath("/sales");
    revalidatePath("/collections", "layout");
    revalidatePath("/dashboard");
  }
  return result;
}
