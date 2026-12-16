"use server";

import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/auth-guards";
import { accountReasons, manageAccount, type AccountCommand } from "@/lib/account-management";
import { AccountSecurityError } from "@/lib/account-security";
import { findUserEmployeeOptions, readUserDetails } from "./data";

export async function getUserDetails(id: string, event = "", from = "", to = "", page = 1) {
  await requireAdmin();
  if (typeof id !== "string" || !/^[\w-]{1,150}$/.test(id) ||
      ![event, from, to].every(value => typeof value === "string" && value.length <= 40) ||
      !Number.isSafeInteger(page)) return null;
  return readUserDetails(id, { event, from, to, page });
}

export async function searchUserEmployees(query: string) {
  await requireAdmin();
  return typeof query === "string" ? findUserEmployeeOptions(query) : [];
}

export async function updateUserAccount(form: FormData) {
  const { user } = await requireAdmin();
  let command: AccountCommand;
  try {
    const read = (name: string) => {
      const field = form.get(name);
      if (typeof field !== "string" || field.length > 512) throw new AccountSecurityError("Check the account fields.");
      return field;
    };
    const operation = read("operation");
    const role = () => {
      const value = read("role");
      if (value === "ADMIN" || value === "STAFF") return value;
      throw new AccountSecurityError("Select a role.");
    };
    const active = () => {
      const value = read("active");
      if (value !== "true" && value !== "false") throw new AccountSecurityError("Select an account status.");
      return value === "true";
    };
    const password = () => ({ password: read("password"), confirmation: read("confirmation") });
    if (operation === "create") {
      command = { kind: "create", username: read("username"), role: role(), active: active(),
        employeeId: read("employeeId") || undefined, ...password() };
    } else {
      const id = read("id");
      const version = read("version");
      if (!/^[\w-]{1,150}$/.test(id) || !/^\d{1,10}$/.test(version)) {
        throw new AccountSecurityError("Refresh the account before trying again.");
      }
      const target = { id, expectedVersion: Number(version) };
      if (operation === "rename") command = { ...target, kind: "edit", username: read("username") };
      else if (operation === "associate") {
        const employeeId = read("employeeId");
        if (!employeeId) throw new AccountSecurityError("Select an employee.");
        command = { ...target, kind: "edit", employeeId };
      } else {
        const reason = accountReasons.find(item => item === read("reason"));
        if (!reason) throw new AccountSecurityError("Select an administrative reason.");
        if (operation === "role") command = { ...target, reason, kind: "edit", role: role() };
        else if (operation === "status") command = { ...target, reason, kind: "status", active: active() };
        else if (operation === "reset") command = { ...target, reason, kind: "reset", ...password() };
        else if (operation === "revoke") command = { ...target, reason, kind: "revoke" };
        else throw new AccountSecurityError("Select a valid account operation.");
      }
    }
    const result = await manageAccount(user, command);
    revalidatePath("/users");
    return { ok: true as const, signInAgain: result.id === user.id && result.sessionVersion !== user.sessionVersion };
  } catch (error) {
    return { ok: false as const, message: error instanceof AccountSecurityError ? error.message
      : "The outcome could not be confirmed. Refresh the account and check its history before retrying." };
  }
}
