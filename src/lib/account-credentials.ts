import bcrypt from "bcryptjs";
import { prisma } from "./prisma";
import { accountEmployeeSelect, isAccountActive } from "./account-status";
import type { Prisma } from "@/generated/prisma/client";

const dummyPasswordHash = "$2b$12$s8jNNcVJqipy/5yllSA0LuzJgoMaaccnzd81w7q1rd6H1gfz7Usxu";

export async function authenticateAccount(username: unknown, password: unknown, tx: Prisma.TransactionClient = prisma) {
  if (typeof username !== "string" || typeof password !== "string" || !username.trim() ||
    !password || username.length > 1_024 || password.length > 4_096 || username.includes("\0")) return null;

  const user = await tx.user.findUnique({
    where: { username: username.trim() },
    select: {
      id: true, username: true, role: true, employeeId: true, sessionVersion: true,
      passwordHash: true, isActive: true, employee: { select: accountEmployeeSelect },
    },
  });
  const matches = await bcrypt.compare(password, user?.passwordHash ?? dummyPasswordHash);
  if (!user || !matches || !isAccountActive(user)) return null;

  return {
    id: user.id, name: user.username, username: user.username, role: user.role,
    employeeId: user.employeeId, sessionVersion: user.sessionVersion,
  };
}
