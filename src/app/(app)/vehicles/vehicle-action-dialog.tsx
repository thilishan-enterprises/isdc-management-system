"use client";

import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Dialog } from "@base-ui/react/dialog";
import { RadioGroup } from "@base-ui/react/radio-group";
import { Radio } from "@base-ui/react/radio";
import { AppDatePicker } from "@/components/common/app-date-picker";
import { AppInput } from "@/components/common/app-input";
import { AppSelect } from "@/components/common/app-select";
import { AppSearchSelect, type AppSearchOption } from "@/components/common/app-search-select";
import { AppTextarea } from "@/components/common/app-textarea";
import { FormField } from "@/components/common/form-field";
import { Button } from "@/components/ui/button";
import { ConfirmationDialog } from "@/components/common/confirmation-dialog";
import { notify } from "@/lib/notify";
import { addCalendarMonths } from "@/lib/vehicle-management";
import { assignVehicleDriver, changeVehicleStatus, getVehicleDriverContext, recordMaintenance, recordVehicleExpense, rescheduleMaintenance, searchVehicleEmployees, updateVehicle } from "./actions";

type VehicleInfo = { id: string; name: string; registrationNumber: string; vehicleType: string | null; notes: string | null; version: number; isActive: boolean; lastMaintenanceDate: string; nextMaintenanceDate: string; currentOdometerKm?: number | null; licenceExpiryDate?: string; insuranceExpiryDate?: string };
type Mode = "edit" | "maintenance" | "schedule" | "expense" | "assign" | "status";
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Colombo" }).format(new Date());

export function VehicleActionDialog({ vehicle, mode, children, quiet = false, onSaved }: { vehicle: VehicleInfo; mode: Mode; children: ReactNode; quiet?: boolean; onSaved?: () => void }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [serviceDay, setServiceDay] = useState(today);
  const [expenseDay, setExpenseDay] = useState(today);
  const [scheduleMode, setScheduleMode] = useState("interval");
  const [interval, setInterval] = useState("3");
  const [manualDate, setManualDate] = useState("");
  const [licenceExpiryDate, setLicenceExpiryDate] = useState(vehicle.licenceExpiryDate ?? "");
  const [insuranceExpiryDate, setInsuranceExpiryDate] = useState(vehicle.insuranceExpiryDate ?? "");
  const [driverDay, setDriverDay] = useState(today);
  const [requestKey, setRequestKey] = useState(() => globalThis.crypto.randomUUID());
  const [maintenanceRequestKey, setMaintenanceRequestKey] = useState(() => globalThis.crypto.randomUUID());
  const [employee, setEmployee] = useState<AppSearchOption | null>(null);
  const [driverContext, setDriverContext] = useState<{ key: string; value: { assigned: boolean; vehicles: { value: string; label: string }[] } } | null>(null);
  const searchEmployee = useCallback((query: string) => searchVehicleEmployees(query, driverDay), [driverDay]);

  useEffect(() => {
    let current = true;
    if (!open || mode !== "assign" || !employee) return;
    const key = `${employee.value}|${driverDay}`;
    void getVehicleDriverContext(employee.value, driverDay).then(value => { if (current) setDriverContext({ key, value }); });
    return () => { current = false; };
  }, [open, mode, employee, driverDay]);

  function close() { if (!busy) { setOpen(false); setError(""); } }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (busy) return;
    setBusy(true); setError("");
    try {
      const data = new FormData(event.currentTarget);
      let result: { success: boolean; error?: string };
      if (mode === "edit") result = await updateVehicle(data);
      else if (mode === "maintenance") result = await recordMaintenance(data);
      else if (mode === "schedule") result = await rescheduleMaintenance(data);
      else if (mode === "expense") result = await recordVehicleExpense(data);
      else result = await assignVehicleDriver({ vehicleId: vehicle.id, employeeId: employee?.value ?? "", day: driverDay });
      if (!result.success) { setError(result.error ?? "Could not save this change."); return; }
      if (mode === "expense") setRequestKey(globalThis.crypto.randomUUID());
      if (mode === "maintenance") setMaintenanceRequestKey(globalThis.crypto.randomUUID());
      notify.success(mode === "maintenance" ? "Maintenance recorded" : mode === "schedule" ? "Maintenance schedule saved" : mode === "expense" ? "Vehicle expense recorded" : mode === "assign" ? "Driver assigned to vehicle" : "Vehicle details updated");
      onSaved?.();
      close(); router.refresh();
    } catch { setError("Could not confirm this change. Refresh and check the vehicle record."); }
    finally { setBusy(false); }
  }

  const title = { edit: "Edit Vehicle", maintenance: "Record Maintenance", schedule: "Schedule Maintenance", expense: "Record Vehicle Expense", assign: "Assign Driver", status: vehicle.isActive ? "Deactivate Vehicle" : "Reactivate Vehicle" }[mode];
  const schedule = scheduleMode === "interval" ? addCalendarMonths(serviceDay, Number(interval)) : null;
  const currentDriverContext = employee && driverContext?.key === `${employee.value}|${driverDay}` ? driverContext.value : null;

  if (mode === "status") return <StatusControl vehicle={vehicle} quiet={quiet} onSaved={onSaved}>{children}</StatusControl>;
  return <>
    <Button type="button" size="sm" variant={mode === "maintenance" ? "default" : "outline"} onClick={() => { setLicenceExpiryDate(vehicle.licenceExpiryDate ?? ""); setInsuranceExpiryDate(vehicle.insuranceExpiryDate ?? ""); setOpen(true); }}>{children}</Button>
    {open && <Dialog.Root open onOpenChange={value => { if (!value) close(); }}>
      <Dialog.Portal><Dialog.Backdrop className="fixed inset-0 z-50 bg-black/60 backdrop-blur-[2px]" />
        <Dialog.Viewport className="fixed inset-0 z-50 grid place-items-center overflow-y-auto p-3">
          <Dialog.Popup className="flex max-h-[calc(100dvh-1.5rem)] w-full max-w-2xl flex-col overflow-hidden rounded-xl border bg-background shadow-lg outline-none">
            <header className="flex items-start justify-between gap-3 border-b p-4"><div><Dialog.Title className="text-base font-semibold">{title}</Dialog.Title><Dialog.Description className="mt-1 text-xs text-muted-foreground">{vehicle.name} · {vehicle.registrationNumber}</Dialog.Description></div><Button type="button" size="sm" variant="ghost" onClick={close} disabled={busy}>Close</Button></header>
            <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
              <input type="hidden" name="vehicleId" value={vehicle.id} />
              <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
              {mode === "edit" && <>
                <input type="hidden" name="id" value={vehicle.id} /><input type="hidden" name="version" value={vehicle.version} />
                <section className="space-y-3"><h3 className="text-sm font-semibold">Vehicle information</h3><div className="grid gap-3 sm:grid-cols-2">
                  <FormField label="Vehicle name" htmlFor="edit-vehicle-name" required><AppInput id="edit-vehicle-name" name="name" defaultValue={vehicle.name} required maxLength={120} /></FormField>
                  <FormField label="Registration number" htmlFor="edit-vehicle-registration" required><AppInput id="edit-vehicle-registration" name="registrationNumber" defaultValue={vehicle.registrationNumber} required maxLength={32} /></FormField>
                  <FormField label="Vehicle type" htmlFor="edit-vehicle-type"><AppSelect id="edit-vehicle-type" name="vehicleType" defaultValue={vehicle.vehicleType ?? ""} options={[{ value: "", label: "Not specified" }, ...["Car", "Van", "Lorry", "Three-wheeler", "Motorcycle", "Other", ...(vehicle.vehicleType && !["Car", "Van", "Lorry", "Three-wheeler", "Motorcycle", "Other"].includes(vehicle.vehicleType) ? [vehicle.vehicleType] : [])].map(value => ({ value, label: value }))]} placeholder="Not specified" /></FormField>
                </div></section>
                <section className="space-y-3 border-t pt-3"><h3 className="text-sm font-semibold">Vehicle records</h3><p className="text-[11px] text-muted-foreground">Odometer is the latest known reading; no reading history is implied.</p><div className="grid gap-3 sm:grid-cols-2">
                  <FormField label="Last odometer (km)" htmlFor="edit-vehicle-odometer"><AppInput id="edit-vehicle-odometer" name="currentOdometerKm" inputMode="numeric" pattern="[0-9]*" maxLength={10} defaultValue={vehicle.currentOdometerKm?.toString() ?? ""} placeholder="Not recorded" /></FormField>
                  <FormField label="License expiry date" htmlFor="edit-vehicle-licence-expiry"><AppDatePicker id="edit-vehicle-licence-expiry" name="licenceExpiryDate" value={licenceExpiryDate} onChange={setLicenceExpiryDate} allowTyping /></FormField>
                  <FormField label="Insurance expiry date" htmlFor="edit-vehicle-insurance-expiry"><AppDatePicker id="edit-vehicle-insurance-expiry" name="insuranceExpiryDate" value={insuranceExpiryDate} onChange={setInsuranceExpiryDate} allowTyping /></FormField>
                </div></section>
                <section className="space-y-2 border-t pt-3"><h3 className="text-sm font-semibold">Maintenance information</h3><p className="text-[11px] text-muted-foreground">Dates are read-only here. Record service or change the schedule in the Maintenance section to preserve its history.</p><dl className="grid gap-2 text-xs sm:grid-cols-2"><div><dt className="text-muted-foreground">Last maintenance</dt><dd className="mt-0.5 font-medium">{vehicle.lastMaintenanceDate || "Not recorded"}</dd></div><div><dt className="text-muted-foreground">Next maintenance</dt><dd className="mt-0.5 font-medium">{vehicle.nextMaintenanceDate || "Not scheduled"}</dd></div></dl></section>
                <section className="space-y-3 border-t pt-3"><h3 className="text-sm font-semibold">Additional information</h3><FormField label="Notes" htmlFor="edit-vehicle-notes" description="Optional vehicle notes."><AppTextarea id="edit-vehicle-notes" name="notes" defaultValue={vehicle.notes ?? ""} maxLength={2000} rows={3} /></FormField></section>
              </>}
              {mode === "maintenance" && <>
                <input type="hidden" name="requestKey" value={maintenanceRequestKey} />
                <FormField label="Maintenance date" htmlFor="maintenance-date" required><AppDatePicker id="maintenance-date" name="maintenanceDate" value={serviceDay} onChange={setServiceDay} max={today} allowTyping /></FormField>
                <FormField label="Description" htmlFor="maintenance-description" required><AppInput id="maintenance-description" name="description" required maxLength={500} placeholder="e.g. General service" /></FormField>
                <FormField label="Cost (LKR)" htmlFor="maintenance-cost" description="Leave blank when cost is unknown. Enter 0.00 for a known zero cost."><AppInput id="maintenance-cost" name="cost" inputMode="decimal" placeholder="Optional" /></FormField>
                <fieldset className="space-y-2"><legend className="text-xs font-medium">Next maintenance</legend><RadioGroup aria-label="Next maintenance" value={scheduleMode} onValueChange={setScheduleMode} className="grid gap-2 sm:grid-cols-3">
                  {[["interval", "Set an interval", "Calculate a date from the service date"], ["manual", "Choose a date", "Enter a planned service date"], ["none", "No date", "Clear the planned date"]].map(([value, label, detail]) => <Radio.Root key={value} value={value} className="flex cursor-pointer items-start gap-2 rounded-lg border p-3 text-left outline-none data-checked:border-primary data-checked:bg-primary/5 focus-visible:ring-2 focus-visible:ring-ring"><span className="mt-0.5 grid size-4 shrink-0 place-items-center rounded-full border"><Radio.Indicator><span className="block size-2 rounded-full bg-primary" /></Radio.Indicator></span><span><span className="block text-xs font-medium">{label}</span><span className="mt-1 block text-[11px] leading-4 text-muted-foreground">{detail}</span></span></Radio.Root>)}
                </RadioGroup><input type="hidden" name="scheduleMode" value={scheduleMode} /></fieldset>
                {scheduleMode === "interval" && <><FormField label="Interval" htmlFor="maintenance-interval"><AppSelect id="maintenance-interval" value={interval} onValueChange={setInterval} options={[{ value: "1", label: "1 month" }, { value: "3", label: "3 months" }, { value: "6", label: "6 months" }, { value: "custom", label: "Custom months" }]} /></FormField>{interval === "custom" && <FormField label="Custom month interval" htmlFor="custom-month-interval" required><AppInput id="custom-month-interval" name="intervalMonths" type="number" min="1" max="120" defaultValue="3" onChange={event => setInterval(`custom:${event.target.value}`)} /></FormField>}<input type="hidden" name="intervalMonths" value={interval.startsWith("custom:") ? interval.split(":")[1] : interval} /><p className="text-xs text-muted-foreground">Calculated next date: <strong>{schedule ?? (interval.startsWith("custom:") ? addCalendarMonths(serviceDay, Number(interval.split(":")[1])) : "Choose a valid date")}</strong></p></>}
                {scheduleMode === "manual" && <FormField label="Next maintenance date" htmlFor="manual-maintenance-date" required><AppDatePicker id="manual-maintenance-date" name="manualNextDate" value={manualDate} onChange={setManualDate} allowTyping /></FormField>}
              </>}
              {mode === "schedule" && <>
                <input type="hidden" name="version" value={vehicle.version} />
                <p className="rounded-lg bg-muted/50 p-3 text-xs text-muted-foreground">Current planned date: <strong className="text-foreground">{vehicle.nextMaintenanceDate || "Not scheduled"}</strong>. Saving a schedule only changes the planned date; it does not record completed service or an expense.</p>
                <FormField label="Next maintenance date" htmlFor="reschedule-date" description="Leave blank to clear the planned date without recording completed service."><AppDatePicker id="reschedule-date" name="nextDate" value={manualDate || vehicle.nextMaintenanceDate} onChange={setManualDate} allowTyping /></FormField>
                <p className="text-xs text-muted-foreground">New planned date: <strong className="text-foreground">{manualDate || vehicle.nextMaintenanceDate || "Not scheduled"}</strong></p>
                <FormField label="Reason for schedule change" htmlFor="schedule-reason" required><AppTextarea id="schedule-reason" name="reason" minLength={5} maxLength={500} required rows={3} /></FormField>
              </>}
              {mode === "expense" && <>
                <input type="hidden" name="requestKey" value={requestKey} />
                <FormField label="Expense date" htmlFor="expense-date" required><AppDatePicker id="expense-date" name="expenseDate" value={expenseDay} onChange={setExpenseDay} max={today} allowTyping /></FormField>
                <FormField label="Expense type" htmlFor="expense-type" required><AppSelect id="expense-type" name="type" defaultValue="FUEL" options={[{ value: "FUEL", label: "Fuel" }, { value: "OTHER", label: "Other vehicle expense" }]} /></FormField>
                <FormField label="Amount (LKR)" htmlFor="expense-amount" required><AppInput id="expense-amount" name="amount" inputMode="decimal" required /></FormField>
                <FormField label="Description" htmlFor="expense-description" required><AppInput id="expense-description" name="description" maxLength={500} required /></FormField>
                <FormField label="Reference or notes" htmlFor="expense-notes"><AppTextarea id="expense-notes" name="notes" maxLength={2000} rows={2} /></FormField>
                <p className="rounded-lg bg-muted/50 p-2 text-xs text-muted-foreground">For an expense already entered in Collections, attribute that original record there instead of recording it again.</p>
              </>}
              {mode === "assign" && <>
                <FormField label="Assignment date" htmlFor="driver-date" required><AppDatePicker id="driver-date" value={driverDay} onChange={setDriverDay} allowTyping /></FormField>
                <FormField label="Employee" htmlFor="driver-employee" required><AppSearchSelect id="driver-employee" label="Employee" value={employee} search={query => searchEmployee(query)} searchPlaceholder="Search employees" placeholder="Select employee" onChange={setEmployee} /></FormField>
                {employee && <div className="space-y-1 rounded-lg border bg-muted/35 p-3 text-xs" aria-live="polite"><p className="font-medium">Assignment preview · {driverDay}</p>{currentDriverContext ? <><p>{currentDriverContext.assigned ? "An active daily Driver duty already exists and will be reused." : "A daily Driver duty will be recorded using the configured commission rules."}</p><p className="text-muted-foreground">{currentDriverContext.vehicles.length ? `Existing vehicle assignments: ${currentDriverContext.vehicles.map(item => item.label).join(", ")}` : "No other active vehicle assignments are recorded for this employee and date."}</p></> : <p className="text-muted-foreground">Checking current assignments…</p>}</div>}
                <p className="rounded-lg bg-amber-500/10 p-2 text-xs text-amber-800 dark:text-amber-200">Vehicle assignment records a duty association for this date; it does not confirm a journey.</p>
              </>}
              {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
              </div>
              <footer className="flex shrink-0 justify-end gap-2 border-t bg-background p-4 pt-3"><Button type="button" variant="outline" onClick={close} disabled={busy}>Cancel</Button><Button type="submit" disabled={busy || (mode === "assign" && !employee)}>{busy ? "Saving…" : mode === "assign" ? "Assign Driver" : mode === "maintenance" ? "Record Maintenance" : mode === "expense" ? "Record Expense" : mode === "schedule" ? "Save Schedule" : "Save Changes"}</Button></footer>
            </form>
          </Dialog.Popup>
        </Dialog.Viewport>
      </Dialog.Portal>
    </Dialog.Root>}
  </>;
}

function StatusControl({ vehicle, children, quiet, onSaved }: { vehicle: VehicleInfo; children: ReactNode; quiet: boolean; onSaved?: () => void }) {
  const router = useRouter();
  const [open, setOpen] = useState(false), [reason, setReason] = useState(""), [busy, setBusy] = useState(false), [error, setError] = useState("");
  async function confirm() {
    setBusy(true); setError("");
    const data = new FormData(); data.set("id", vehicle.id); data.set("version", String(vehicle.version)); data.set("active", String(!vehicle.isActive)); data.set("reason", reason);
    const result = await changeVehicleStatus(data);
    setBusy(false);
    if (!result.success) { setError(result.error ?? "Could not update vehicle status."); return; }
    notify.success(vehicle.isActive ? "Vehicle deactivated" : "Vehicle reactivated"); onSaved?.(); setOpen(false); router.refresh();
  }
  return <><Button type="button" size="sm" variant={quiet ? "ghost" : vehicle.isActive ? "destructive" : "outline"} className={quiet ? "h-8 px-2 text-muted-foreground hover:text-destructive" : undefined} onClick={() => setOpen(true)}>{children}</Button><ConfirmationDialog compact tone={vehicle.isActive ? "destructive" : "neutral"} open={open} title={vehicle.isActive ? "Deactivate vehicle?" : "Reactivate vehicle?"} description="Historical Driver assignments, maintenance records and expenses remain available." confirmLabel={vehicle.isActive ? "Deactivate" : "Reactivate"} pending={busy} confirmDisabled={reason.trim().length < 5} onCancel={() => { if (!busy) { setOpen(false); setReason(""); setError(""); } }} onConfirm={() => void confirm()}><FormField label="Reason" htmlFor="vehicle-status-reason" required><AppTextarea id="vehicle-status-reason" value={reason} onChange={event => setReason(event.target.value)} maxLength={500} minLength={5} rows={2} /></FormField>{error && <p role="alert" className="text-xs text-destructive">{error}</p>}</ConfirmationDialog></>;
}
