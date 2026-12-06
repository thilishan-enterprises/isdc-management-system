"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { ConfirmationDialog } from "@/components/common/confirmation-dialog";
import { Button } from "@/components/ui/button";
import { DateField, TextField } from "../forms";
import { previewCommissionPayment, recordCommissionPayment } from "./payment-actions";
import { notify } from "@/lib/notify";
import { useUnsavedChanges } from "@/hooks/use-unsaved-changes";
import { formatSettlementMoney } from "@/lib/financial-settlement-format";
import { DisclosureSummary } from "@/components/common/disclosure-summary";

type Preview = Extract<Awaited<ReturnType<typeof previewCommissionPayment>>, { ok: true }>;

export function CommissionPaymentForm({ employeeId, today, targetDay, outstanding }: { employeeId: string; today: string; targetDay?: string; outstanding?: string }) {
  const router = useRouter();
  const [review, setReview] = useState<{ data: FormData; preview: Preview }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [dirty, setDirty] = useState(false);
  const [resetKey, reset] = useState(0);
  useUnsavedChanges(dirty, { onDiscard: () => { setDirty(false); setReview(undefined); reset(key => key + 1); } });

  async function preview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    if (busy) return;
    setBusy(true); setError("");
    try {
      const result = await previewCommissionPayment(employeeId, String(data.get("actualDay")), String(data.get("amount")), targetDay);
      if (!result.ok) { setError(result.error); return; }
      data.set("employeeId", employeeId);
      data.set("requestKey", crypto.randomUUID());
      if (targetDay) data.set("targetDay", targetDay);
      data.set("reviewedPlan", result.key);
      setReview({ data, preview: result });
    } catch { setError("Could not preview the payment. Try again."); }
    finally { setBusy(false); }
  }

  async function save() {
    if (!review || busy) return;
    setBusy(true); setError("");
    try {
      const result = await recordCommissionPayment(review.data);
      if (!result.ok) { setError(result.error); return; }
      setDirty(false); setReview(undefined); reset(key => key + 1);
      notify.success("Commission payment recorded");
      router.refresh();
    } catch { setError("The response was interrupted. Retry this same confirmation."); }
    finally { setBusy(false); }
  }

  return <details className="group rounded-xl border bg-card p-3">
    <DisclosureSummary className="text-sm font-semibold">{targetDay ? "Record daily payment" : "Record combined payment"}</DisclosureSummary>
    <form key={resetKey} onSubmit={preview} onChange={() => setDirty(true)} className="mt-3 grid gap-3 sm:grid-cols-2">
      {outstanding && <p className="rounded-lg bg-muted/50 p-2 text-sm sm:col-span-2">Outstanding balance <strong className="tabular-nums">{formatSettlementMoney(outstanding)}</strong></p>}
      <TextField name="amount" label="Amount (LKR)" inputMode="decimal" maxLength={15} required />
      <DateField name="actualDay" label="Actual payment date" initial={today} required />
      <div className="flex justify-end sm:col-span-2"><Button type="submit" size="sm" disabled={busy}>Review payment</Button></div>
    </form>
    {error && !review && <p role="alert" className="mt-2 text-sm text-destructive">{error}</p>}
    <ConfirmationDialog open={Boolean(review)} title="Record commission payment?"
      description={"Actual payment date " + String(review?.data.get("actualDay") ?? "")}
      confirmLabel="Record payment" onConfirm={() => void save()} onCancel={() => { setReview(undefined); setError(""); }}
      pending={busy} compact tone="neutral">
      <section className="space-y-2 rounded-lg border bg-muted/30 p-3">
        <h3 className="text-sm font-semibold">Allocation preview</h3>
        <ul className="space-y-1 text-sm">
        {review?.preview.credits.map(credit => <li key={credit.from + credit.to}>Credit {formatSettlementMoney(credit.amount)} from {credit.from} applied to {credit.to}</li>)}
        {review?.preview.cash.map(item => <li key={item.day}>{item.day} · {formatSettlementMoney(item.amount)}</li>)}
      </ul>
      </section>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </ConfirmationDialog>
  </details>;
}
