"use client";

import { useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { Eye, EyeOff, ShieldCheck, UserRound } from "lucide-react";
import { AppInput } from "@/components/common/app-input";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import type { LoginErrorCode } from "@/lib/login-error";
import type { LoginRole } from "@/lib/login-policy";
import { readRememberedUsernames, updateRememberedUsername, usernamePreferenceKey } from "@/lib/remembered-usernames";
import { login } from "./actions";

const preferenceEvent = "isdc-login-preference";

function subscribe(callback: () => void) {
  window.addEventListener("storage", callback);
  window.addEventListener(preferenceEvent, callback);
  return () => {
    window.removeEventListener("storage", callback);
    window.removeEventListener(preferenceEvent, callback);
  };
}

function snapshot() {
  try { return window.localStorage.getItem(usernamePreferenceKey); }
  catch { return null; }
}

function persist(role: LoginRole, username?: string) {
  try {
    updateRememberedUsername(window.localStorage, role, username);
    window.dispatchEvent(new Event(preferenceEvent));
  } catch { /* Browser storage access is optional. */ }
}

export function LoginForm({ initialError, notice }: { initialError?: LoginErrorCode; notice?: string }) {
  const saved = useSyncExternalStore(subscribe, snapshot, () => null);
  const remembered = readRememberedUsernames({ getItem: () => saved });
  const [role, setRole] = useState<LoginRole>("ADMIN");
  const [draft, setDraft] = useState<string | null>(null);
  const [optIn, setOptIn] = useState<boolean | null>(null);
  const [hiddenPreference, setHiddenPreference] = useState<Partial<Record<LoginRole, boolean>>>({});
  const [visible, setVisible] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(initialError);
  const password = useRef<HTMLInputElement>(null);
  const submitting = useRef(false);
  const savedUsername = hiddenPreference[role] ? undefined : remembered[role];
  const remember = optIn ?? Boolean(savedUsername);

  function selectRole(nextRole: LoginRole) {
    setRole(nextRole);
    setDraft(null);
    setOptIn(null);
    setError(undefined);
    setVisible(false);
    if (password.current) password.current.value = "";
  }

  function forget() {
    persist(role);
    setHiddenPreference(current => ({ ...current, [role]: true }));
    setOptIn(false);
    if (draft === null) setDraft("");
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;
    submitting.current = true;
    setPending(true);
    setError(undefined);
    let navigating = false;
    try {
      const result = await login(new FormData(event.currentTarget));
      if (!result.ok) {
        setError(result.error);
        return;
      }
      if (remember) persist(result.account.role, result.account.username);
      // The server resolves the newly issued cookie and any mandatory password change.
      window.location.replace("/");
      navigating = true;
    } catch {
      setError("SignInUnavailable");
    } finally {
      if (password.current) password.current.value = "";
      setVisible(false);
      if (!navigating) {
        submitting.current = false;
        setPending(false);
      }
    }
  }

  return <form onSubmit={submit} className="space-y-4">
    <fieldset disabled={pending} className="space-y-2">
      <legend className="text-sm font-medium">Account type</legend>
      <div className="grid grid-cols-2 gap-2">
        {([{ value: "ADMIN", label: "Administrator", Icon: ShieldCheck }, { value: "STAFF", label: "Staff", Icon: UserRound }] as const)
          .map(({ value, label, Icon }) => <label key={value} className="relative min-w-0">
            <input className="peer sr-only" type="radio" name="role" value={value} checked={role === value} onChange={() => selectRole(value)} />
            <span className="flex min-h-11 cursor-pointer items-center gap-1.5 rounded-lg border px-2 text-xs font-medium peer-checked:border-primary peer-checked:bg-primary/10 peer-focus-visible:ring-2 peer-focus-visible:ring-ring sm:px-3 sm:text-sm">
              <Icon aria-hidden className="size-4 shrink-0" />{label}
            </span>
          </label>)}
      </div>
    </fieldset>
    {notice && !error && <p role="status" className="rounded-lg border bg-muted/40 p-3 text-sm">{notice}</p>}
    {error && <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
      {error === "CredentialsSignin" ? "Sign-in failed. Check your account type, username and password." : "Sign-in is temporarily unavailable. Please try again later."}
    </p>}
    <div className="space-y-1">
      <div className="flex h-7 items-center justify-between gap-2">
        <label htmlFor="username" className="text-sm font-medium">Username</label>
        {savedUsername && <Button variant="link" size="sm" type="button" disabled={pending} onClick={forget}>Forget saved username</Button>}
      </div>
      <AppInput id="username" name="username" autoComplete="username" autoCapitalize="none" spellCheck={false} maxLength={1024}
        required value={draft ?? savedUsername ?? ""} onChange={event => setDraft(event.target.value)} readOnly={pending} />
    </div>
    <div className="space-y-1">
      <label htmlFor="password" className="text-sm font-medium">Password</label>
      <div className="relative">
        <AppInput ref={password} id="password" name="password" type={visible ? "text" : "password"} autoComplete="current-password"
          autoCapitalize="none" spellCheck={false} maxLength={4096} required readOnly={pending} className="pr-12" />
        <Button type="button" size="icon-sm" variant="ghost" className="absolute inset-y-0 right-1 my-auto"
          aria-label={visible ? "Hide password" : "Show password"} aria-pressed={visible} disabled={pending} onClick={() => setVisible(!visible)}>
          {visible ? <EyeOff /> : <Eye />}
        </Button>
      </div>
    </div>
    <div className="space-y-1">
      <label className="flex min-h-8 items-center gap-2 text-sm">
        <Checkbox checked={remember} disabled={pending} aria-describedby="remember-help"
          onCheckedChange={checked => { if (checked) setOptIn(true); else forget(); }} />
        Remember username on this device
      </label>
      <p id="remember-help" className="text-xs text-muted-foreground">Only your username will be remembered. This does not keep you signed in.</p>
    </div>
    <Button type="submit" size="lg" className="w-full" disabled={pending}>{pending ? "Signing in…" : "Sign in"}</Button>
  </form>;
}
