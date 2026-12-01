import bcrypt from "bcryptjs";
import { prisma } from "@/lib/prisma";
import {
  ADMIN_APPROVAL_ATTEMPT,
  ADMIN_APPROVAL_ATTEMPT_LIMIT,
  ADMIN_APPROVAL_FAILED,
  ADMIN_APPROVAL_SUCCEEDED,
  approvalWindowStart,
} from "@/lib/approval-throttle";

async function reserveAdminApprovalAttempt(userId: string) {
  for (
    let transactionAttempt = 1;
    transactionAttempt <= 3;
    transactionAttempt += 1
  ) {
    try {
      return await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`
          SELECT 1::integer AS "acquired"
          FROM pg_advisory_xact_lock(
            hashtext(${`customer-admin-approval:${userId}`})
          )
        `;
        const attempts = await tx.auditLog.count({
          where: {
            userId,
            action: { in: [ADMIN_APPROVAL_ATTEMPT, ADMIN_APPROVAL_FAILED] },
            createdAt: { gte: approvalWindowStart() },
          },
        });
        if (attempts >= ADMIN_APPROVAL_ATTEMPT_LIMIT) return null;
        return tx.auditLog.create({
          data: {
            userId,
            action: ADMIN_APPROVAL_ATTEMPT,
            entityType: "Security",
            entityId: userId,
            reason: "Customer mutation administrator approval attempted",
          },
          select: { id: true },
        });
      });
    } catch (error) {
      const { prismaCode, sqlState } = approvalInfrastructureCodes(error);
      const retryable =
        prismaCode === "P2034" ||
        (prismaCode === "P2039" && sqlState === "25001");
      if (!retryable || transactionAttempt === 3) throw error;
      console.error(
        `Customer administrator approval reservation retry ${transactionAttempt} of 2.`,
      );
    }
  }
  throw new Error("APPROVAL_RESERVATION_RETRY_EXHAUSTED");
}

async function finalizeAdminApprovalAttempt(
  id: string,
  userId: string,
  approved: boolean,
) {
  await prisma.auditLog.updateMany({
    where: { id, userId, action: ADMIN_APPROVAL_ATTEMPT },
    data: {
      action: approved ? ADMIN_APPROVAL_SUCCEEDED : ADMIN_APPROVAL_FAILED,
      reason: approved
        ? "Customer mutation administrator approval succeeded"
        : "Customer mutation administrator approval failed",
    },
  });
}

function approvalInfrastructureCodes(error: unknown) {
  if (typeof error !== "object" || error === null) return {};
  const prismaCode =
    "code" in error && typeof error.code === "string" ? error.code : undefined;
  const meta =
    "meta" in error && typeof error.meta === "object" && error.meta !== null
      ? error.meta
      : undefined;
  const driverError =
    meta &&
    "driverAdapterError" in meta &&
    typeof meta.driverAdapterError === "object" &&
    meta.driverAdapterError !== null
      ? meta.driverAdapterError
      : undefined;
  const cause =
    driverError &&
    "cause" in driverError &&
    typeof driverError.cause === "object" &&
    driverError.cause !== null
      ? driverError.cause
      : undefined;
  const sqlState =
    cause &&
    "originalCode" in cause &&
    typeof cause.originalCode === "string"
      ? cause.originalCode
      : undefined;
  return { prismaCode, sqlState };
}

export async function authorizeCustomerMutation(
  userId: string,
  password?: string,
) {
  const actor = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      role: true,
      isActive: true,
      employee: { select: { isActive: true } },
    },
  });

  if (!actor || !actor.isActive || (actor.employee && !actor.employee.isActive)) {
    return null;
  }

  if (actor.role === "ADMIN") {
    return { actorId: actor.id, approvedById: actor.id };
  }
  if (!password) return null;

  let attempt: Awaited<ReturnType<typeof reserveAdminApprovalAttempt>>;
  try {
    attempt = await reserveAdminApprovalAttempt(actor.id);
  } catch (error) {
    const { prismaCode, sqlState } = approvalInfrastructureCodes(error);
    console.error(
      `Customer administrator approval infrastructure failed. Prisma code: ${prismaCode ?? "unknown"}; SQLSTATE: ${sqlState ?? "unknown"}.`,
    );
    return null;
  }
  if (!attempt) return null;
  if (password.length > 1024) {
    await finalizeAdminApprovalAttempt(attempt.id, actor.id, false);
    return null;
  }

  try {
    const admins = await prisma.user.findMany({
      where: {
        role: "ADMIN",
        isActive: true,
        OR: [{ employeeId: null }, { employee: { isActive: true } }],
      },
      select: { id: true, passwordHash: true },
    });
    for (const admin of admins) {
      if (await bcrypt.compare(password, admin.passwordHash)) {
        await finalizeAdminApprovalAttempt(attempt.id, actor.id, true);
        return { actorId: actor.id, approvedById: admin.id };
      }
    }
  } catch {
    await finalizeAdminApprovalAttempt(attempt.id, actor.id, false).catch(
      () => undefined,
    );
    return null;
  }

  await finalizeAdminApprovalAttempt(attempt.id, actor.id, false);
  return null;
}
