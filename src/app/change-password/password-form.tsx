"use client";

import { useActionState } from "react";
import { updatePassword } from "./actions";

export function PasswordForm() {
  const [error, action, pending] = useActionState(updatePassword, null);

  return (
    <form action={action} className="grid gap-4">
      <p className="text-sm text-slate-300">Use at least 15 characters and at most 72 UTF-8 bytes.</p>
      <label className="grid gap-1">
        Current password
        <input name="currentPassword" type="password" autoComplete="current-password" required className="rounded bg-slate-950 p-2" />
      </label>
      <label className="grid gap-1">
        New password
        <input name="password" type="password" autoComplete="new-password" required className="rounded bg-slate-950 p-2" />
      </label>
      <label className="grid gap-1">
        Confirm new password
        <input name="confirmation" type="password" autoComplete="new-password" required className="rounded bg-slate-950 p-2" />
      </label>
      {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
      <button type="submit" disabled={pending} className="rounded bg-blue-600 p-2 disabled:opacity-60">
        {pending ? "Saving…" : "Change password and sign in again"}
      </button>
    </form>
  );
}
