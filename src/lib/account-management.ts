import bcrypt from "bcryptjs";
import type { Prisma, UserRole } from "@/generated/prisma/client";
import { prisma } from "./prisma";
import { accountEmployeeSelect, isEmployeeEligible } from "./account-status";
import {
  AccountSecurityError, type AccountActor, assertAvailableUsername, assertNoHistoricalAttribution,
  lockAccountLifecycle, requireContinuingAdministrator, verifyAccountActor,
} from "./account-security";
import { passwordPolicyError } from "./account-password";

type Tx = Prisma.TransactionClient;
type PasswordInput = { password: string; confirmation: string };
type Target = { id: string; expectedVersion: number };
export const accountReasons = ["Account administration", "Employment change", "Access review", "Security response", "Credential assistance"] as const;
type AccountReason = typeof accountReasons[number];
export type AccountCommand = (
  | ({ kind: "create"; username: string; role: UserRole; employeeId?: string; active?: boolean } & PasswordInput)
  | ({ kind: "edit"; username?: string; role?: UserRole; employeeId?: string } & Target)
  | ({ kind: "status"; active: boolean } & Target)
  | ({ kind: "reset" } & Target & PasswordInput)
  | ({ kind: "revoke" } & Target)) & { reason?: AccountReason };

const accountSelect = {
  id: true, username: true, role: true, employeeId: true, isActive: true,
  mustChangePassword: true, sessionVersion: true,
} as const;
type Account = Prisma.UserGetPayload<{ select: typeof accountSelect }>;

function validatedUsername(input: string) {
  const username = input.trim();
  if (!username || username.length > 150 || username.includes("\0")) {
    throw new AccountSecurityError("Enter a username of up to 150 characters.");
  }
  return username;
}

async function eligibleEmployee(tx: Tx, employeeId: string) {
  const employee = await tx.employee.findUnique({
    where: { id: employeeId },
    select: { ...accountEmployeeSelect, user: { select: { id: true } } },
  });
  if (!employee || !isEmployeeEligible(employee) || employee.user) {
    throw new AccountSecurityError("Select an eligible employee without an associated account.");
  }
}

function validatePassword(input: PasswordInput) {
  const error = passwordPolicyError(input.password, input.confirmation);
  if (error) throw new AccountSecurityError(error);
}

async function auditAccount(
  tx: Tx, actorId: string, action: string, reason: string, before: Account | null, after: Account,
) {
  await tx.auditLog.create({ data: {
    userId: actorId, entityType: "User", entityId: after.id, action, reason,
    ...(before && { beforeData: before }), afterData: after,
  } });
}

export async function manageAccount(actor: AccountActor, command: AccountCommand) {
  return prisma.$transaction(async tx => {
    await lockAccountLifecycle(tx);
    await verifyAccountActor(tx, actor, "ADMIN");
    if (command.reason !== undefined && !accountReasons.includes(command.reason)) {
      throw new AccountSecurityError("Select a valid administrative reason.");
    }

    if (command.kind === "create") {
      const username = validatedUsername(command.username);
      await assertAvailableUsername(tx, username);
      if (command.employeeId) await eligibleEmployee(tx, command.employeeId);
      else if (command.role === "STAFF") throw new AccountSecurityError("Staff accounts require an eligible employee.");
      validatePassword(command);
      const after = await tx.user.create({ data: {
        username, role: command.role, employeeId: command.employeeId, isActive: command.active ?? true,
        passwordHash: await bcrypt.hash(command.password, 12), mustChangePassword: true,
      }, select: accountSelect });
      await auditAccount(tx, actor.id, "USER_CREATED", "Administrative account creation", null, after);
      return after;
    }

    const before = await tx.user.findUnique({ where: { id: command.id }, select: accountSelect });
    if (!before || before.sessionVersion !== command.expectedVersion) {
      throw new AccountSecurityError("The account changed. Refresh before trying again.");
    }

    const data: Prisma.UserUncheckedUpdateInput = { sessionVersion: { increment: 1 } };
    const events: [action: string, reason: string][] = [];
    if (command.kind === "edit") {
      if (command.role !== undefined && command.role !== before.role) {
        if (before.id === actor.id) throw new AccountSecurityError("You cannot change your own role.");
        if (command.role === "STAFF") {
          const employeeId = before.employeeId ?? command.employeeId;
          const employee = employeeId && await tx.employee.findUnique({ where: { id: employeeId }, select: accountEmployeeSelect });
          if (!employee || !isEmployeeEligible(employee)) throw new AccountSecurityError("Staff accounts require an eligible employee.");
        }
        data.role = command.role;
        events.push(["USER_ROLE_CHANGED", "Administrative role change"]);
      }
      if (command.username !== undefined && command.username !== before.username) {
        const username = validatedUsername(command.username);
        if (username !== before.username) {
          await assertAvailableUsername(tx, username, before.id);
          data.username = username;
          events.push(["USER_USERNAME_CHANGED", "Administrative username change"]);
        }
      }
      if (command.employeeId !== undefined && command.employeeId !== before.employeeId) {
        if (before.employeeId) throw new AccountSecurityError("Employee reassignment is unavailable.");
        await eligibleEmployee(tx, command.employeeId);
        await assertNoHistoricalAttribution(tx, before.id);
        data.employeeId = command.employeeId;
        events.push(["USER_EMPLOYEE_LINKED", "Initial employee association"]);
      }
    } else if (command.kind === "status" && command.active !== before.isActive) {
      if (before.id === actor.id && !command.active) throw new AccountSecurityError("You cannot deactivate your own account.");
      if (command.active && before.employeeId) {
        const employee = await tx.employee.findUniqueOrThrow({ where: { id: before.employeeId }, select: accountEmployeeSelect });
        if (!isEmployeeEligible(employee)) throw new AccountSecurityError("The linked employee is ineligible.");
      }
      data.isActive = command.active;
      events.push([command.active ? "USER_ACTIVATED" : "USER_DEACTIVATED", "Administrative account status change"]);
    } else if (command.kind === "reset") {
      if (before.id === actor.id) throw new AccountSecurityError("Use authenticated password change for your own account.");
      validatePassword(command);
      const { passwordHash } = await tx.user.findUniqueOrThrow({ where: { id: before.id }, select: { passwordHash: true } });
      if (await bcrypt.compare(command.password, passwordHash)) {
        throw new AccountSecurityError("Choose a temporary password different from the current password.");
      }
      data.passwordHash = await bcrypt.hash(command.password, 12);
      data.mustChangePassword = true;
      events.push(["USER_PASSWORD_RESET", "Administrative temporary password reset"]);
    } else if (command.kind === "revoke") {
      events.push(["USER_SESSIONS_REVOKED", "Administrative sign-out of all devices"]);
    }

    if (!events.length) return before;
    const after = await tx.user.update({ where: { id: before.id }, data, select: accountSelect });
    if (before.role === "ADMIN" && (data.role || data.employeeId || data.isActive === false)) {
      await requireContinuingAdministrator(tx);
    }
    for (const [action, reason] of events) await auditAccount(tx, actor.id, action, command.reason ?? reason, before, after);
    return after;
  }, { isolationLevel: "ReadCommitted" });
}

export async function revokeOwnSessions(actor: AccountActor) {
  return prisma.$transaction(async tx => {
    await lockAccountLifecycle(tx);
    await verifyAccountActor(tx, actor, "password");
    const before = await tx.user.findUniqueOrThrow({ where: { id: actor.id }, select: accountSelect });
    if (before.mustChangePassword) throw new AccountSecurityError("Change your temporary password first.");
    const after = await tx.user.update({
      where: { id: before.id }, data: { sessionVersion: { increment: 1 } }, select: accountSelect,
    });
    await auditAccount(tx, actor.id, "USER_SESSIONS_REVOKED", "Authenticated sign-out of all devices", before, after);
  }, { isolationLevel: "ReadCommitted" });
}

export async function bootstrapFirstAdministrator(input: PasswordInput & { username: string }) {
  const username = validatedUsername(input.username);
  validatePassword(input);
  return prisma.$transaction(async tx => {
    await lockAccountLifecycle(tx);
    if (await tx.user.findFirst({ select: { id: true } })) {
      throw new AccountSecurityError("Initial bootstrap requires an empty account directory.");
    }
    const admin = await tx.user.create({ data: {
      username, passwordHash: await bcrypt.hash(input.password, 12), role: "ADMIN", mustChangePassword: true,
    }, select: accountSelect });
    await auditAccount(tx, admin.id, "USER_CREATED", "First administrator bootstrap", null, admin);
    return admin;
  }, { isolationLevel: "ReadCommitted" });
}

export async function changeOwnPassword(actor: AccountActor, input: PasswordInput & { currentPassword: string }) {
  validatePassword(input);
  return prisma.$transaction(async tx => {
    await lockAccountLifecycle(tx);
    await verifyAccountActor(tx, actor, "password");
    const row = await tx.user.findUniqueOrThrow({
      where: { id: actor.id }, select: { ...accountSelect, passwordHash: true },
    });
    const { passwordHash, ...before } = row;
    if (!await bcrypt.compare(input.currentPassword, passwordHash)) {
      throw new AccountSecurityError("The current password is incorrect.");
    }
    if (await bcrypt.compare(input.password, passwordHash)) {
      throw new AccountSecurityError("Choose a password different from the current password.");
    }
    const after = await tx.user.update({
      where: { id: actor.id },
      data: { passwordHash: await bcrypt.hash(input.password, 12), mustChangePassword: false, sessionVersion: { increment: 1 } },
      select: accountSelect,
    });
    await auditAccount(tx, actor.id, "USER_PASSWORD_CHANGED", "Authenticated password change", before, after);
    return after;
  }, { isolationLevel: "ReadCommitted" });
}
