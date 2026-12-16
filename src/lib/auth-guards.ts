import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { redirect } from "next/navigation";
import { cache } from "react";
import { accountEmployeeSelect, isAccountActive, isCurrentSession } from "@/lib/account-status";

export const getEligibleSession = cache(async () => {
  const session = await auth();

  if (!session?.user?.id) return null;

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: {
      username: true,
      role: true,
      employeeId: true,
      isActive: true,
      employee: { select: accountEmployeeSelect },
      sessionVersion: true,
      mustChangePassword: true,
    },
  });

  if (!user || !isAccountActive(user) || !isCurrentSession(session.user, user.sessionVersion)) {
    return null;
  }

  session.user.username = user.username;
  session.user.name = user.username;
  session.user.role = user.role;
  session.user.employeeId = user.employeeId;
  session.user.mustChangePassword = user.mustChangePassword;

  return session;
});

export async function getActiveSession() {
  const session = await getEligibleSession();
  return session?.user.mustChangePassword ? null : session;
}

export async function requireUser() {
  const session = await getEligibleSession();

  if (!session) redirect("/login");
  if (session.user.mustChangePassword) redirect("/change-password");

  return session;
}

export async function requireAdmin() {
  const session = await requireUser();

  if (session.user.role !== "ADMIN") {
    redirect("/dashboard");
  }

  return session;
}
