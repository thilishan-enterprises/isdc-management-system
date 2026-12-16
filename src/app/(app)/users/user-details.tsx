"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Archive, KeyRound, Link2, Pencil, RotateCcw, Shield, Unplug } from "lucide-react";
import { AppSelect } from "@/components/common/app-select";
import { AppDatePicker } from "@/components/common/app-date-picker";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { getUserDetails } from "./actions";
import type { UserDetailsData } from "./data";
import type { AccountOperation } from "./user-account-dialog";

const dateTime = new Intl.DateTimeFormat("en-LK", { timeZone: "Asia/Colombo", dateStyle: "medium", timeStyle: "short" });
const fields: Record<string, string> = { username: "Username", role: "Role", employeeId: "Employee ID",
  isActive: "Active", mustChangePassword: "Password change required", sessionVersion: "Session version" };

export function UserDetails({ id, actorId, auditActions, onClose, onAction }: {
  id: string;
  actorId: string;
  auditActions: Record<string, string>;
  onClose: () => void;
  onAction: (operation: AccountOperation, account: UserDetailsData["account"]) => void;
}) {
  const [filters, setFilters] = useState({ event: "", from: "", to: "", page: 1 });
  const [response, setResponse] = useState<{ key: typeof filters; value: UserDetailsData | null; failed: boolean }>();
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let active = true;
    void getUserDetails(id, filters.event, filters.from, filters.to, filters.page).then(
      value => { if (active) setResponse(current => ({ key: filters, value: value ?? current?.value ?? null, failed: !value })); },
      () => { if (active) setResponse(current => ({ key: filters, value: current?.value ?? null, failed: true })); },
    );
    return () => { active = false; };
  }, [filters, id, retry]);
  const data = response?.value;
  const user = data?.account;
  const own = user?.id === actorId;
  const loading = response?.key !== filters;
  const apply = (patch: Partial<typeof filters>) => setFilters(current => ({ ...current, page: 1, ...patch }));

  return <Sheet open onOpenChange={open => { if (!open) onClose(); }}>
    <SheetContent className="gap-0 data-[side=right]:w-full sm:max-w-lg">
      <SheetHeader className="border-b pr-12">
        <SheetTitle>User Details</SheetTitle>
        <SheetDescription>{user?.username ?? "Account information and access"}</SheetDescription>
      </SheetHeader>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain p-4">
        {!user && (loading ? <p role="status">Loading user details…</p> :
          <div role="alert" className="space-y-2"><p>User details could not be loaded.</p>
            <Button variant="outline" onClick={() => setRetry(value => value + 1)}>Try again</Button></div>)}
        {user && data && <>
          <section className="space-y-2 border-b pb-3">
            <h3 className="font-semibold">Account information</h3>
            <dl className="grid grid-cols-2 gap-2 text-xs [&_dt]:text-muted-foreground">
              <div><dt>Username</dt><dd className="break-all">{user.username}{own && " (your account)"}</dd></div>
              <div><dt>Role</dt><dd>{user.role === "ADMIN" ? "Administrator" : "Staff"}</dd></div>
              <div><dt>Account status</dt><dd>{user.isActive ? "Active" : "Inactive"}</dd></div>
              <div><dt>Sign-in access</dt><dd>{user.eligibility}</dd></div>
              <div><dt>Created</dt><dd>{dateTime.format(user.createdAt)}</dd></div>
              <div><dt>Updated</dt><dd>{dateTime.format(user.updatedAt)}</dd></div>
            </dl>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" onClick={() => onAction("rename", user)}><Pencil /> Edit username</Button>
              {!own && <Button size="sm" variant="outline" onClick={() => onAction("role", user)}><Shield /> Change role</Button>}
              {!own && <Button size="sm" variant="outline" onClick={() => onAction("status", user)}>
                {user.isActive ? <><Archive /> Deactivate account</> : <><RotateCcw /> Activate account</>}
              </Button>}
            </div>
          </section>
          <section className="space-y-2 border-b pb-3">
            <h3 className="font-semibold">Employee information</h3>
            {user.employee ? <>
              <Link prefetch={false} className="block break-words text-sm font-medium underline" href={`/employees/${user.employee.id}`}>{user.employee.fullName}</Link>
              <p className="text-xs text-muted-foreground">{user.employee.isActive ? "Employee active" : "Employee inactive"} · {user.employeeEligible ? "Eligible for access" : "Employment prevents sign-in"}</p>
              {user.employee.resignationDate && <p className="text-xs">Resignation date · {user.employee.resignationDate.toISOString().slice(0, 10)}</p>}
              <p className="text-xs text-muted-foreground">Existing employee associations cannot be reassigned.</p>
            </> : <>
              <p className="text-xs text-muted-foreground">{user.role === "STAFF" ? "Legacy STAFF account without an employee association." : "No employee association."}</p>
              {data.associationProtected
                ? <p className="text-xs text-muted-foreground">Existing account references protect this association from change.</p>
                : <Button size="sm" variant="outline" onClick={() => onAction("associate", user)}><Link2 /> Associate employee</Button>}
            </>}
          </section>
          <section className="space-y-2 border-b pb-3">
            <h3 className="font-semibold">Account security</h3>
            <p className="text-xs">Mandatory password change · {user.mustChangePassword ? "Required" : "Clear"}</p>
            <p className="text-xs">Valid sessions at last check · {data.sessions}</p>
            <div className="flex flex-wrap gap-2">
              {own ? <Button size="sm" variant="outline" render={<Link href="/change-password" prefetch={false} />}>
                <KeyRound /> Change password
              </Button> : <Button size="sm" variant="outline" onClick={() => onAction("reset", user)}><KeyRound /> Reset password</Button>}
              <Button size="sm" variant="outline" onClick={() => onAction("revoke", user)}><Unplug /> Revoke all sessions</Button>
            </div>
          </section>
          <section className="space-y-2">
            <h3 className="font-semibold">Administrative activity</h3>
            <div className="grid gap-2 sm:grid-cols-2">
              <AppSelect ariaLabel="Audit event" options={[{ value: "all", label: "All events" },
                ...Object.entries(auditActions).map(([value, label]) => ({ value, label }))]}
                value={filters.event || "all"} onValueChange={value => apply({ event: value === "all" ? "" : value })} />
              <Button size="sm" variant="outline" onClick={() => apply({ event: "", from: "", to: "" })}>Clear history filters</Button>
              <AppDatePicker id="user-audit-from" placeholder="From date" value={filters.from} onChange={from => apply({ from })} />
              <AppDatePicker id="user-audit-to" placeholder="To date" value={filters.to} onChange={to => apply({ to })} />
            </div>
            {loading ? <p role="status" className="text-xs">Loading activity…</p>
              : response?.failed ? <p role="alert" className="text-xs text-destructive">Check the date range or retry loading activity.</p>
              : !data.events.length ? <p className="text-xs text-muted-foreground">No matching administrative events.</p>
                : <ol className="divide-y rounded-lg border">
                  {data.events.map(event => <li key={event.id} className="space-y-1 p-2 text-xs">
                    <p className="font-medium">{event.label}</p>
                    <p className="break-words text-muted-foreground">{event.actor} → {event.target} · {dateTime.format(event.at)}</p>
                    {event.reason && <p className="break-words">{event.reason}</p>}
                    {Object.entries(event.after).filter(([key, value]) => event.before[key] !== value).map(([key, value]) =>
                      <p key={key} className="break-all">{fields[key]} · {Object.hasOwn(event.before, key) ? `${String(event.before[key] ?? "None")} → ` : ""}{String(value ?? "None")}</p>)}
                  </li>)}
                </ol>}
            <div className="flex items-center justify-between gap-2 text-xs">
              <Button size="sm" variant="outline" disabled={loading || response?.failed || data.page <= 1} onClick={() => apply({ page: data.page - 1 })}>Previous</Button>
              <span>Page {data.page} of {Math.max(1, Math.ceil(data.total / 10))}</span>
              <Button size="sm" variant="outline" disabled={loading || response?.failed || data.page * 10 >= data.total} onClick={() => apply({ page: data.page + 1 })}>Next</Button>
            </div>
          </section>
        </>}
      </div>
    </SheetContent>
  </Sheet>;
}
