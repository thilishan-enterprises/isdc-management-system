import type { Employee } from "@/generated/prisma/client";
import { HeaderBackLink } from "@/components/common/header-back-link";
import { dateText } from "@/lib/employee-dates";
import { EmployeeForm, TextField, DateField } from "./forms";
import { saveEmployee } from "./actions";
import { FormSectionTitle } from "@/components/common/form-section-title";
import { UserRound, Phone, BriefcaseBusiness, CarFront } from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";

export function EmployeeProfile({ employee, back }: { employee?: Employee; back: string }) {
  const details = "/employees/" + (employee?.id ?? ":id");
  const suffix = "?" + new URLSearchParams({ back });
  return <section className="w-full min-w-0 space-y-4">
    <header className="flex flex-wrap items-center justify-between gap-2 border-b pb-3">
      <h2 className="font-semibold">{employee ? "Edit Employee Information" : "Employee Information"}</h2>
      <HeaderBackLink href={employee ? details + suffix : back}>{employee ? "Employee details" : "Employees directory"}</HeaderBackLink>
    </header>
    <EmployeeForm save={saveEmployee} label={employee ? "Save employee" : "Register employee"} redirectTo={details + suffix} trackDraft requireName={!employee}>
      {employee && <><input type="hidden" name="id" value={employee.id} /><input type="hidden" name="version" value={employee.profileVersion} /></>}
      <div className="grid items-start gap-4 xl:grid-cols-2">
        <div className="space-y-4">
          <section className="space-y-3 rounded-xl border bg-card p-4">
            <FormSectionTitle icon={UserRound} title="Personal information" />
            <div className="grid gap-3 sm:grid-cols-2">
              <TextField name="fullName" label="Full name" initial={employee?.fullName} required />
              <TextField name="nic" label="NIC number" initial={employee?.nic} maxLength={12} required={!employee} />
            </div>
          </section>
          <section className="space-y-3 rounded-xl border bg-card p-4">
            <FormSectionTitle icon={Phone} title="Contact information" />
            <div className="grid gap-3 sm:grid-cols-2">
              <TextField name="mobile" label="Primary mobile" initial={employee?.mobile} inputMode="tel" required={!employee} />
              <TextField name="additionalMobile" label="Additional mobile" initial={employee?.additionalMobile} inputMode="tel" />
              <div className="sm:col-span-2"><TextField name="address" label="Residential address" initial={employee?.address} maxLength={500} required={!employee} /></div>
            </div>
          </section>
        </div>
        <div className="space-y-4">
          <section className="space-y-3 rounded-xl border bg-card p-4">
            <FormSectionTitle icon={BriefcaseBusiness} title="Employment information" />
            <div className="grid gap-3 sm:grid-cols-2">
              <DateField name="joiningDate" label="Joining date" initial={dateText(employee?.joiningDate ?? null)} required={!employee} />
              <DateField name="resignationDate" label="Resignation date" initial={dateText(employee?.resignationDate ?? null)} />
            </div>
          </section>
          <fieldset className="space-y-3 rounded-xl border bg-card p-4">
            <legend className="sr-only">Driver preferences</legend>
            <FormSectionTitle icon={CarFront} title="Driver preferences" description="Used to suggest a Driver for eligible sales and collections." />
            <label className="flex min-h-10 items-center gap-3 rounded-lg border p-2.5 text-sm">
              <Checkbox name="drivesForSales" defaultChecked={employee?.drivesForSales} /> Usually drives when making sales
            </label>
            <label className="flex min-h-10 items-center gap-3 rounded-lg border p-2.5 text-sm">
              <Checkbox name="drivesForCollections" defaultChecked={employee?.drivesForCollections} /> Usually drives when collecting payments
            </label>
          </fieldset>
        </div>
      </div>
    </EmployeeForm>
  </section>;
}
