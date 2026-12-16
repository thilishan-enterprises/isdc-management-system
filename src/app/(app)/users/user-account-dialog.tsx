"use client";

import { useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Eye, EyeOff } from "lucide-react";
import { AppInput } from "@/components/common/app-input";
import { AppSelect } from "@/components/common/app-select";
import { AppSearchSelect, type AppSearchOption } from "@/components/common/app-search-select";
import { ConfirmationDialog } from "@/components/common/confirmation-dialog";
import { Button } from "@/components/ui/button";
import { searchUserEmployees, updateUserAccount } from "./actions";
import type { UserDetailsData } from "./data";

export type AccountOperation = "create" | "rename" | "associate" | "role" | "status" | "reset" | "revoke";
type Account = UserDetailsData["account"];
const roles = [{ value: "ADMIN", label: "Administrator" }, { value: "STAFF", label: "Staff" }];
const descriptions = {
  create: "The user must change the temporary password at first sign-in. Share it privately.",
  rename: "Changing the username signs this user out on all devices.",
  associate: "Only a first association is allowed. Accounts with protected history cannot be linked here.",
  role: "Changing the role signs this user out on all devices.",
  status: "Changing account status revokes existing sessions. Employee status and historical records are preserved.",
  reset: "Existing sessions will end. The user must sign in with the temporary password and then change it.",
  revoke: "All sessions for this user will end. The user will need to sign in again.",
};

function Label({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  return <div className="space-y-1"><label htmlFor={id} className="block text-xs font-medium">{label}</label>{children}</div>;
}

function PasswordField({ name, label }: { name: string; label: string }) {
  const [visible, setVisible] = useState(false);
  const id = useId();
  return <Label id={id} label={label}>
    <div className="flex gap-1.5">
      <AppInput id={id} type={visible ? "text" : "password"} name={name} autoComplete="new-password" required maxLength={72} />
      <Button type="button" size="icon-sm" variant="outline" aria-label={visible ? "Hide " + label.toLowerCase() : "Show " + label.toLowerCase()}
        aria-pressed={visible} onClick={() => setVisible(!visible)}>{visible ? <EyeOff /> : <Eye />}</Button>
    </div>
  </Label>;
}

export function UserAccountDialog({ operation, account, reasons, onClose, onSaved }: {
  operation: AccountOperation;
  account?: Account;
  reasons: readonly string[];
  onClose: () => void;
  onSaved: (signInAgain: boolean) => void;
}) {
  const form = useRef<HTMLFormElement>(null);
  const submitting = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [role, setRole] = useState(account?.role ?? "STAFF");
  const [employee, setEmployee] = useState<AppSearchOption | null>(null);
  const [active, setActive] = useState("true");
  const [reason, setReason] = useState("");
  const prefix = useId();
  const needsEmployee = operation === "associate" || (operation === "create" && role === "STAFF");
  const needsReason = ["role", "status", "reset", "revoke"].includes(operation);
  const passwordFields = operation === "create" || operation === "reset";
  const title = { create: "Add user", rename: "Edit username", associate: "Associate employee", role: "Change role",
    status: account?.isActive ? "Deactivate account" : "Activate account", reset: "Reset password", revoke: "Revoke all sessions" }[operation];

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;
    const fields = new FormData(event.currentTarget);
    if (needsEmployee && !employee) { setError("Select an eligible employee."); return; }
    if (needsReason && !reason) { setError("Select an administrative reason."); return; }
    if (operation === "role" && role === account?.role) { setError("Select a different role."); return; }
    submitting.current = true;
    setPending(true);
    setError("");
    try {
      const result = await updateUserAccount(fields);
      if (result.ok) onSaved(result.signInAgain);
      else setError(result.message);
    } catch {
      setError("The outcome could not be confirmed. Refresh the account and check its history before retrying.");
    } finally {
      for (const key of ["password", "confirmation"]) {
        const input = form.current?.elements.namedItem(key);
        if (input instanceof HTMLInputElement) input.value = "";
      }
      submitting.current = false;
      setPending(false);
    }
  }

  return <ConfirmationDialog open compact title={title} description={descriptions[operation]}
    confirmLabel={operation === "create" ? "Create user" : title}
    tone={operation === "reset" || operation === "revoke" || (operation === "status" && account?.isActive) ? "destructive" : "neutral"}
    pending={pending} onConfirm={() => form.current?.requestSubmit()} onCancel={onClose}>
    <form ref={form} onSubmit={submit} className="space-y-3" autoComplete="off">
      <input type="hidden" name="operation" value={operation} />
      <input type="hidden" name="id" value={account?.id ?? ""} />
      <input type="hidden" name="version" value={account?.sessionVersion ?? ""} />
      <input type="hidden" name="role" value={role} />
      <input type="hidden" name="employeeId" value={employee?.value ?? ""} />
      <input type="hidden" name="active" value={operation === "status" ? String(!account?.isActive) : active} />
      <input type="hidden" name="reason" value={reason} />
      {account && <p className="break-all text-sm font-medium">{account.username}</p>}
      {(operation === "create" || operation === "rename") &&
        <Label id={prefix + "-username"} label="Username"><AppInput id={prefix + "-username"} name="username" defaultValue={account?.username} required maxLength={150} /></Label>}
      {operation === "role" && <p className="text-xs">Current role · {roles.find(item => item.value === account?.role)?.label}</p>}
      {(operation === "create" || operation === "role") &&
        <Label id={prefix + "-role"} label={operation === "role" ? "New role" : "Role"}>
          <AppSelect id={prefix + "-role"} options={roles} value={role} onValueChange={value => setRole(value === "ADMIN" ? "ADMIN" : "STAFF")} />
        </Label>}
      {(operation === "create" || operation === "associate") &&
        <Label id={prefix + "-employee"} label={needsEmployee ? "Employee" : "Employee (optional)"}>
          <AppSearchSelect id={prefix + "-employee"} label="Employee" value={employee} onChange={setEmployee}
            search={searchUserEmployees} clearable={!needsEmployee}
            emptyMessage="No eligible unclaimed employees" />
        </Label>}
      {operation === "create" && <Label id={prefix + "-status"} label="Initial account status">
        <AppSelect id={prefix + "-status"} options={[{ value: "true", label: "Active" }, { value: "false", label: "Inactive" }]}
          value={active} onValueChange={setActive} />
      </Label>}
      {passwordFields && <>
        <PasswordField name="password" label="Temporary password" />
        <PasswordField name="confirmation" label="Confirm temporary password" />
        <p className="text-xs text-muted-foreground">Use at least 15 characters and at most 72 UTF-8 bytes.</p>
      </>}
      {needsReason && <Label id={prefix + "-reason"} label="Administrative reason">
        <AppSelect id={prefix + "-reason"} value={reason} placeholder="Select a reason" onValueChange={setReason}
          options={reasons.map(value => ({ value, label: value }))} />
      </Label>}
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    </form>
  </ConfirmationDialog>;
}
