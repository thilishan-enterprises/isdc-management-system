import { Suspense } from "react";
import { connection } from "next/server";
import { requireAdmin } from "@/lib/auth-guards";
import { prisma } from "@/lib/prisma";
import { UnsavedChangesLink } from "@/components/common/unsaved-changes-guard";
import { DataTable } from "@/components/common/data-table";
import { directoryLinks, directoryWindow } from "@/lib/directory-pagination";
import { absoluteSessionMs, idleMs, warningMs } from "@/lib/session-policy";
import { minimumPasswordCharacters } from "@/lib/account-password";
import { draftCapacity, draftRetentionMs } from "@/lib/draft-payload";
import { endedSessionRetentionDays, securityEventRetentionDays } from "@/lib/auth-security-maintenance";
import { RateEditor } from "./rate-editor";

const categories = [
  ["business", "Business Context"],
  ["commission", "Commission Settings"],
  ["policy", "Security & Data Policy"],
  ["history", "Settings Change History"],
] as const;
type Params = { category?: string; page?: string; size?: string };

export default function SettingsPage({ searchParams }: { searchParams: Promise<Params> }) {
  return <Suspense fallback={<p role="status" className="text-sm text-muted-foreground">Loading settings…</p>}>
    <SettingsContent searchParams={searchParams} />
  </Suspense>;
}

function Facts({ items }: { items: [string, string][] }) {
  return <dl className="divide-y rounded-xl border bg-card px-4 text-sm">
    {items.map(([label, value]) => <div key={label} className="grid gap-1 py-2.5 sm:grid-cols-2">
      <dt className="font-medium">{label}</dt><dd className="text-muted-foreground">{value}</dd>
    </div>)}
  </dl>;
}

async function SettingsContent({ searchParams }: { searchParams: Promise<Params> }) {
  await connection();
  await requireAdmin();
  const params = await searchParams;
  const [category, title] = categories.find(([key]) => key === params.category) ?? categories[0];
  return <div className="grid min-w-0 gap-4 lg:grid-cols-[13rem_minmax(0,1fr)]">
    <nav aria-label="Settings categories" className="flex flex-wrap items-start gap-1 lg:flex-col">
      {categories.map(([key, label]) => <UnsavedChangesLink key={key} href={`/settings?category=${key}`}
        aria-current={category === key ? "page" : undefined}
        className="rounded-lg px-3 py-2 text-sm hover:bg-muted focus-visible:outline-2 aria-[current=page]:bg-muted aria-[current=page]:font-semibold lg:w-full">
        {label}
      </UnsavedChangesLink>)}
    </nav>
    <section aria-label={title} className="min-w-0 space-y-3">
      {category === "business" && <Facts items={[
        ["Application", "ISDC Manager"], ["Currency", "Sri Lankan rupee (LKR)"],
        ["Business timezone", "Asia/Colombo"], ["Business day begins", "Midnight, Colombo time"],
      ]} />}
      {category === "commission" && <CommissionPanel />}
      {category === "policy" && <Facts items={[
        ["Inactivity timeout", `${idleMs / 60_000} minutes`], ["Expiry warning", `${warningMs / 60_000} minutes`],
        ["Daily logout", "Midnight, Colombo time"], ["Maximum session lifetime", `${absoluteSessionMs / 3_600_000} hours`],
        ["Authentication cookie", "Session only"], ["Minimum password length", `${minimumPasswordCharacters} characters`],
        ["Draft retention", `${draftRetentionMs / 86_400_000} days after a meaningful save`], ["Active drafts", `${draftCapacity} per user`],
        ["Security event retention", `${securityEventRetentionDays} days`], ["Ended session retention", `${endedSessionRetentionDays} days`],
        ["Maintenance schedule", "Operational activation is separately managed. Status is unverified here."],
      ]} />}
      {category === "history" && <SettingsHistory params={params} />}
    </section>
  </div>;
}

async function CommissionPanel() {
  const saved = await prisma.employeeCommissionSettings.findUnique({
    where: { id: 1 }, select: { version: true, collectionRate: true, driverDailyAmount: true },
  });
  if (!saved) return <p role="alert" className="text-sm">Commission settings are unavailable.</p>;
  return <>
    <RateEditor key={saved.version} version={saved.version}
      rates={{ collectionRate: saved.collectionRate.toFixed(2), driverDailyAmount: saved.driverDailyAmount.toFixed(2) }} />
    <p className="text-xs text-muted-foreground">Automatic settlement activation and scheduling are managed separately.</p>
  </>;
}

const historyFields = { collectionRate: "Collection rate (%)", driverDailyAmount: "Daily Driver commission (LKR)" } as const;
type HistoryField = keyof typeof historyFields;
const timestamp = new Intl.DateTimeFormat("en-LK", {
  dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Colombo",
});

function auditRate(value: unknown, field: HistoryField) {
  const raw = value && typeof value === "object" ? (value as Record<string, unknown>)[field] : undefined;
  return typeof raw === "string" && /^\d{1,12}(?:\.\d{1,2})?$/.test(raw) ? raw : null;
}

async function SettingsHistory({ params }: { params: Params }) {
  const where = { entityType: "EmployeeCommissionSettings", entityId: "1", action: "EMPLOYEE_COMMISSION_SETTINGS_UPDATED" };
  const history = await (async () => {
    const total = await prisma.auditLog.count({ where });
    const page = directoryWindow(params, total);
    const entries = await prisma.auditLog.findMany({
      where, skip: page.skip, take: page.take,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: { id: true, createdAt: true, reason: true, beforeData: true, afterData: true,
        user: { select: { username: true } } },
    });
    return { page, entries };
  })().catch(() => null);
  if (!history) return <p role="alert" className="text-sm">Settings history could not be loaded. Refresh to try again.</p>;
  const { page, entries } = history;
  if (!entries.length) return <p className="rounded-xl border bg-card p-4 text-sm text-muted-foreground">No commission settings changes recorded.</p>;
  return <DataTable {...page} {...directoryLinks("/settings", { category: "history" })}
    columns={[
      { key: "when", header: "Colombo time" }, { key: "actor", header: "Administrator" },
      { key: "field", header: "Setting" }, { key: "before", header: "Previous" },
      { key: "after", header: "New" }, { key: "reason", header: "Reason" },
    ]} rows={entries.map(entry => {
      const fields = (Object.keys(historyFields) as HistoryField[]).map(field => ({
        label: historyFields[field], before: auditRate(entry.beforeData, field), after: auditRate(entry.afterData, field),
      })).filter(row => row.before !== row.after);
      return { id: entry.id, cells: {
        when: timestamp.format(entry.createdAt), actor: entry.user?.username ?? "Unavailable",
        field: fields.length ? fields.map(row => <div key={row.label}>{row.label}</div>) : "Legacy settings change",
        before: fields.length ? fields.map(row => <div key={row.label}>{row.before ?? "Unavailable"}</div>) : "Unavailable",
        after: fields.length ? fields.map(row => <div key={row.label}>{row.after ?? "Unavailable"}</div>) : "Unavailable",
        reason: <span className="block min-w-32 max-w-80 break-words">{entry.reason ?? "Unavailable"}</span>,
      } };
    })} />;
}
