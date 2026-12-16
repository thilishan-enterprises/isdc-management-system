"use client";

import { useRef, useState, type FormEvent } from "react";
import { saveCommissionSettings } from "../employees/commissions/settings/actions";
import { AppInput } from "@/components/common/app-input";
import { AppTextarea } from "@/components/common/app-textarea";
import { ConfirmationDialog } from "@/components/common/confirmation-dialog";
import { FormField } from "@/components/common/form-field";
import { Button } from "@/components/ui/button";
import { useUnsavedChanges } from "@/hooks/use-unsaved-changes";
import { notify } from "@/lib/notify";
import type { CommissionRates } from "@/lib/commission-settings";

const fields = [
  { key: "collectionRate", label: "Collection commission rate", unit: "%", detail: "Percentage of the eligible net collection." },
  { key: "driverDailyAmount", label: "Daily Driver commission", unit: "LKR", detail: "Fixed earning for a new eligible Driver day." },
] as const;

function canonical(value: string) {
  const raw = value.trim();
  if (!/^\d{1,12}(?:\.\d{1,2})?$/.test(raw)) return raw;
  const [whole, fraction = ""] = raw.split(".");
  return `${Number(whole)}.${fraction.padEnd(2, "0")}`;
}

export function RateEditor({ rates, version }: { rates: CommissionRates; version: number }) {
  const [values, setValues] = useState(rates);
  const [reason, setReason] = useState("");
  const [review, setReview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submitting = useRef(false);
  const changed = fields.filter(field => canonical(values[field.key]) !== rates[field.key]);
  const dirty = changed.length > 0 || !!reason.trim();
  function reset() { setValues(rates); setReason(""); setError(""); }
  useUnsavedChanges(dirty, { onDiscard: reset });

  function prepare(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!changed.length || submitting.current) return;
    if (reason.trim().length < 5) { setError("Enter a reason of at least five characters."); return; }
    setError("");
    setReview(true);
  }

  async function submit() {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError("");
    try {
      const form = new FormData();
      form.set("version", String(version));
      form.set("reason", reason);
      for (const field of changed) form.set(field.key, values[field.key]);
      const result = await saveCommissionSettings(form);
      if (!result.ok) { setError(result.error); return; }
      setReview(false);
      setReason("");
      if (result.changed) notify.success("Commission rates saved");
    } catch {
      setError("The save could not be confirmed. Reload to check the saved values.");
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  return <>
    <form onSubmit={prepare} className="space-y-4 rounded-xl border bg-card p-4">
      <fieldset disabled={busy} className="space-y-4">
        <legend className="sr-only">Commission rates</legend>
        <div className="grid gap-4 sm:grid-cols-2">
          {fields.map(({ key, label, unit, detail }) => <div key={key} className="space-y-2">
            <FormField htmlFor={key} label={label} required>
              <AppInput id={key} inputMode="decimal" maxLength={15} value={values[key]}
                onChange={event => setValues({ ...values, [key]: event.target.value })} required />
            </FormField>
            <p className="text-xs text-muted-foreground">Saved value {rates[key]} {unit}. {detail}</p>
          </div>)}
        </div>
        <FormField htmlFor="commission-reason" label="Reason for change" required>
          <AppTextarea id="commission-reason" rows={2} maxLength={1000} value={reason}
            onChange={event => setReason(event.target.value)} required />
        </FormField>
        {!review && error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span role="status" className="text-xs text-muted-foreground">{dirty ? "Unsaved changes" : "Saved values loaded"}</span>
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" variant="outline" disabled={!dirty} onClick={reset}>Reset</Button>
            <Button type="submit" size="sm" disabled={!changed.length}>Save Changes</Button>
          </div>
        </div>
      </fieldset>
    </form>
    <ConfirmationDialog open={review} compact tone="neutral" title="Confirm commission rates"
      description="The new rates apply at posting time, including eligible backdated entries posted later. Previously posted commissions stay unchanged."
      confirmLabel="Confirm Save" pending={busy} onCancel={() => setReview(false)} onConfirm={() => void submit()}>
      <dl className="space-y-2 text-sm">
        {changed.map(({ key, label, unit }) => <div key={key}>
          <dt className="font-medium">{label}</dt><dd>{rates[key]} {unit} → {canonical(values[key])} {unit}</dd>
        </div>)}
        <div><dt className="font-medium">Reason</dt><dd className="break-words">{reason.trim()}</dd></div>
      </dl>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </ConfirmationDialog>
  </>;
}
