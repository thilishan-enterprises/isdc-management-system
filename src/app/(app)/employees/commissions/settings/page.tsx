import { Suspense } from "react";
import { connection } from "next/server";
import { requireAdmin } from "@/lib/auth-guards";
import { prisma } from "@/lib/prisma";
import { dateText } from "@/lib/employee-dates";
import { DateField, EmployeeForm, TextField } from "../../forms";
import { HeaderBackLink } from "@/components/common/header-back-link";
import { saveCommissionSettings } from "./actions";
import { FormSectionTitle } from "@/components/common/form-section-title";
import { Coins, CarFront, CalendarClock } from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";

export default function SettingsPage() {
  return <Suspense fallback={<p role="status">Loading commission settings…</p>}><Settings /></Suspense>;
}

async function Settings() {
  await connection();
  await requireAdmin();
  const settings = await prisma.employeeCommissionSettings.findUniqueOrThrow({ where: { id: 1 } });
  return <section className="w-full min-w-0 space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3">
      <h2 className="font-semibold">Commission settings</h2>
      <HeaderBackLink href="/sales/employee-commissions">Commissions</HeaderBackLink>
    </div>
    <EmployeeForm save={saveCommissionSettings} label="Save settings" trackDraft key={settings.version}>
      <input type="hidden" name="version" value={settings.version} />
      <div className="grid items-start gap-4 xl:grid-cols-2">
      <section className="space-y-3 rounded-xl border bg-card p-4">
        <FormSectionTitle icon={Coins} title="Collection commission" description="Applies to future eligible collection postings." />
        <TextField name="collectionRate" label="Collection commission (%)" inputMode="decimal" initial={settings.collectionRate.toFixed(2)} maxLength={6} required />
      </section>
      <section className="space-y-3 rounded-xl border bg-card p-4">
        <FormSectionTitle icon={CarFront} title="Driver commission" description="Fixed daily earning for eligible Driver assignments." />
        <TextField name="driverDailyAmount" label="Driver daily commission (LKR)" inputMode="decimal" initial={settings.driverDailyAmount.toFixed(2)} maxLength={15} required />
      </section>
      </div>
      <div className="grid items-start gap-4 xl:grid-cols-2">
      <section className="space-y-3 rounded-xl border bg-card p-4 xl:col-span-2">
        <FormSectionTitle icon={CalendarClock} title="Automatic daily settlement" description="An automatic settlement is an accounting assumption, not confirmation that cash was paid." />
        <DateField name="settlementActivation" label="Settlement activation date" initial={dateText(settings.settlementActivation)} />
        <label className="flex min-h-11 items-center gap-3 rounded-lg border p-3 text-sm">
          <Checkbox name="automaticSettlement" defaultChecked={settings.automaticSettlement} /> Enable automatic settlement review
        </label>
        <p className="text-xs text-muted-foreground">Unattended settlement also requires a configured and monitored deployment scheduler. No production scheduler or activation date is configured by this screen.</p>
      </section>
      <section className="space-y-3 rounded-xl border bg-card p-4">
        <h3 className="text-sm font-semibold">Audit reason</h3>
        <TextField name="reason" label="Reason for the update" required maxLength={1000} />
      </section>
      </div>
    </EmployeeForm>
  </section>;
}
