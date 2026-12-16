"use server";

import { revalidatePath } from "next/cache";
import { getActiveSession } from "@/lib/auth-guards";
import { lockBrowserSessionForWrite, readBrowserSession } from "@/lib/browser-session";
import { commissionRateFields, parseCommissionRate } from "@/lib/commission-settings";
import { prisma } from "@/lib/prisma";

class SettingsSessionEnded extends Error {}

export async function saveCommissionSettings(form: FormData) {
  const session = await getActiveSession();
  if (session?.user.role !== "ADMIN") return { ok: false as const, error: "Only administrators can update commission settings." };

  const allowed = new Set<string>(["version", "reason", ...commissionRateFields]);
  if (Array.from(form.keys()).some(key => !allowed.has(key) || form.getAll(key).length !== 1)) {
    return { ok: false as const, error: "Unsupported commission setting." };
  }
  const version = form.get("version");
  if (typeof version !== "string" || !/^\d{1,10}$/.test(version) || Number(version) > 2_147_483_646) {
    return { ok: false as const, error: "Reload the current commission settings." };
  }
  const rawReason = form.get("reason");
  const reason = typeof rawReason === "string" ? rawReason.trim() : "";
  const updates = commissionRateFields.flatMap(field => {
    const value = form.get(field);
    return value === null ? [] : [{ field, parsed: typeof value === "string" ? parseCommissionRate(field, value) : null }];
  });
  if (updates.some(update => !update.parsed)) {
    return { ok: false as const, error: "Enter a Collection rate from 0 to 100 and a nonnegative Driver amount with up to two decimal places." };
  }

  try {
    const outcome = await prisma.$transaction(async tx => {
      if (!await lockBrowserSessionForWrite(session.user, tx)) return { ok: false as const, error: "Sign in again to update commission settings." };
      const actor = await tx.user.findUnique({
        where: { id: session.user.id }, select: { role: true, mustChangePassword: true },
      });
      if (actor?.role !== "ADMIN" || actor.mustChangePassword) return { ok: false as const, error: "Only unrestricted administrators can update commission settings." };
      const before = await tx.employeeCommissionSettings.findUniqueOrThrow({ where: { id: 1 } });
      const stale = { ok: false as const, error: "Commission settings changed. Reload the saved values before editing again." };
      if (before.version !== Number(version)) return stale;
      const changed = updates.filter(({ field, parsed }) => parsed && !parsed.eq(before[field]));
      if (!changed.length) return { ok: true as const, changed: false };
      if (reason.length < 5 || reason.length > 1000 || reason.includes("\0") || !reason.isWellFormed()) {
        return { ok: false as const, error: "Enter a reason of 5 to 1,000 characters." };
      }
      const changes = Object.fromEntries(changed.map(({ field, parsed }) => [field, parsed!]));
      const updated = await tx.employeeCommissionSettings.updateMany({
        where: { id: 1, version: before.version },
        data: { ...changes, version: { increment: 1 } },
      });
      if (!updated.count) return stale;
      // A concurrent rate reader can hold the settings row until after the original deadline.
      if (!await readBrowserSession(session.user, tx)) throw new SettingsSessionEnded();
      await tx.auditLog.create({ data: {
        userId: session.user.id, entityType: "EmployeeCommissionSettings", entityId: "1",
        action: "EMPLOYEE_COMMISSION_SETTINGS_UPDATED", reason,
        beforeData: Object.fromEntries(changed.map(({ field }) => [field, before[field].toFixed(2)])),
        afterData: Object.fromEntries(changed.map(({ field, parsed }) => [field, parsed!.toFixed(2)])),
      } });
      return { ok: true as const, changed: true };
    });
    if (outcome.ok && outcome.changed) revalidatePath("/settings");
    return outcome;
  } catch (error) {
    if (error instanceof SettingsSessionEnded) return { ok: false as const, error: "Sign in again to update commission settings." };
    return { ok: false as const, error: "Commission settings could not be saved. Reload and try again." };
  }
}
