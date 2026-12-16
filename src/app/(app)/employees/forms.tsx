"use client";

import { createContext, useContext, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { AppInput } from "@/components/common/app-input";
import { AppDatePicker } from "@/components/common/app-date-picker";
import { ConfirmationDialog } from "@/components/common/confirmation-dialog";
import { useUnsavedChanges } from "@/hooks/use-unsaved-changes";
import { notify } from "@/lib/notify";
import { FormField } from "@/components/common/form-field";
import { DriverRateReview } from "@/components/common/driver-rate-review";
import type { DriverRateChange } from "@/lib/employee-driver";

type Outcome = { ok: true; id: string | void } | { ok: false; error: string; driverRateChange?: DriverRateChange };
export type Save = (data: FormData) => Promise<Outcome>;
const MarkEmployeeDraft = createContext<() => void>(() => {});
export const ConfirmedDriverRate = createContext<string | undefined>(undefined);
export function useMarkEmployeeDraft() {
  return useContext(MarkEmployeeDraft);
}

export function DateField({ name, label, initial = "", required }: { name: string; label: string; initial?: string; required?: boolean }) {
  const [day, setDay] = useState(initial);
  const markDirty = useContext(MarkEmployeeDraft);
  return <FormField htmlFor={name} label={label} required={required}>
    <AppDatePicker id={name} name={name} value={day} onChange={value => { setDay(value); if (value !== day) markDirty(); }} allowTyping />
  </FormField>;
}

export function EmployeeForm({ save, children, label, redirectTo, confirm, trackDraft, requireName, onSaved }: {
  save: Save; children: ReactNode; label: string; redirectTo?: string; confirm?: string; trackDraft?: boolean; requireName?: boolean; onSaved?: () => void;
}) {
  const router = useRouter();
  const submitting = useRef(false);
  const [draft, setDraft] = useState<FormData | null>(null);
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [revision, setRevision] = useState(0);
  const [hasName, setHasName] = useState(false);
  const [driverChange, setDriverChange] = useState<DriverRateChange>();
  const [confirmedDriverRate, setConfirmedDriverRate] = useState<string>();
  useUnsavedChanges(Boolean(trackDraft && dirty), { onDiscard: () => { setDirty(false); setHasName(false); setRevision(n => n + 1); } });

  async function submit(data: FormData) {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    try {
      const result = await save(data);
      if (!result.ok) {
        if (result.driverRateChange) {
          setDraft(null);
          setDriverChange(result.driverRateChange);
        } else notify.error(result.error);
        return;
      }
      notify.success("Saved successfully");
      setDraft(null);
      setDirty(false);
      onSaved?.();
      if (redirectTo) router.push(result.id ? redirectTo.replace(":id", encodeURIComponent(result.id)) : redirectTo);
      else {
        setRevision(n => n + 1);
        router.refresh();
      }
    } catch {
      notify.error("The change could not be confirmed. Refresh and check the record.");
    } finally { submitting.current = false; setBusy(false); }
  }
  function prepare(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    if (confirm) setDraft(data);
    else void submit(data);
  }
  return <>
    <MarkEmployeeDraft.Provider value={() => setDirty(true)}>
      <ConfirmedDriverRate.Provider value={confirmedDriverRate}>
      <form key={revision} onSubmit={prepare} onChange={event => {
        setDirty(true);
        if (requireName && event.target instanceof HTMLInputElement && event.target.name === "fullName") {
          setHasName(Boolean(event.target.value.trim()));
        }
      }} className="space-y-3">
        <fieldset disabled={busy} className="contents">{children}
          <div className="flex justify-end"><Button size="sm" type="submit" disabled={busy || (requireName && !hasName)}>{busy ? "Saving…" : label}</Button></div>
        </fieldset>
      </form>
      </ConfirmedDriverRate.Provider>
    </MarkEmployeeDraft.Provider>
    <DriverRateReview change={driverChange}
      onAccept={rate => { setConfirmedDriverRate(rate); setDriverChange(undefined); }}
      onCancel={() => setDriverChange(undefined)} />
    {confirm && <ConfirmationDialog compact tone="neutral" open={Boolean(draft)} title={label} description={confirm}
      confirmLabel="Confirm" pending={busy} onCancel={() => setDraft(null)} onConfirm={() => { if (draft) void submit(draft); }} />}
  </>;
}

export function TextField({ name, label, initial, required, maxLength = 150, inputMode }: {
  name: string; label: string; initial?: string | null; required?: boolean; maxLength?: number; inputMode?: "tel" | "decimal";
}) {
  const id = useId();
  return <FormField htmlFor={id} label={label} required={required}>
    <AppInput id={id} name={name} defaultValue={initial ?? ""} required={required} maxLength={maxLength} inputMode={inputMode} />
  </FormField>;
}
