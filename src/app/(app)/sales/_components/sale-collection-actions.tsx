"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ChevronDown, CirclePause, History, Play } from "lucide-react";
import { AppSelect } from "@/components/common/app-select";
import { AppTextarea } from "@/components/common/app-textarea";
import { FormField } from "@/components/common/form-field";
import { ConfirmationDialog } from "@/components/common/confirmation-dialog";
import { useUnsavedChangesGuard } from "@/components/common/unsaved-changes-guard";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { notify } from "@/lib/notify";
import type { RestrictionAction, RestrictionCommand } from "@/lib/sale-collection-restrictions";
import { getSaleRestrictions, saveSaleRestriction } from "../restriction-actions";

const labels = { SUSPEND: "Suspend Collections", RESUME: "Resume Collections", WRITE_OFF: "Write Off Sale" };
const outcomes = { SUSPEND: "Collections suspended", RESUME: "Collections resumed", WRITE_OFF: "Sale written off" };
const formatter = new Intl.NumberFormat("en-LK", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dates = new Intl.DateTimeFormat("en-LK", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Colombo" });
function money(cents: number) { return `LKR ${formatter.format(cents / 100)}`; }

export function SaleCollectionActions({ saleId, onChanged }: { saleId: string; onChanged?: () => void }) {
  const [result, setResult] = useState<Awaited<ReturnType<typeof getSaleRestrictions>>>(null);
  const [loadError, setLoadError] = useState(false);
  const [action, setAction] = useState<RestrictionAction | null>(null);
  const [reason, setReason] = useState("");
  const [explanation, setExplanation] = useState("");
  const [requestKey, setRequestKey] = useState("");
  const [frozen, setFrozen] = useState<RestrictionCommand | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [discard, setDiscard] = useState(false);
  const { requestNavigation } = useUnsavedChangesGuard();
  const posting = useRef(false);
  const router = useRouter();
  const id = useId();

  useEffect(() => {
    let active = true;
    void getSaleRestrictions(saleId).then(next => { if (active) setResult(next); },
      () => { if (active) setLoadError(true); });
    return () => { active = false; };
  }, [saleId]);

  async function refresh() {
    setPending(true);
    try {
      setResult(await getSaleRestrictions(saleId));
      setError("");
      setRequestKey(crypto.randomUUID());
    } catch { setError("Could not refresh this bill. Try again."); }
    finally { setPending(false); }
  }

  async function submit() {
    if (!result || !action || posting.current) return;
    const command = frozen ?? { saleId, action, reason, explanation, requestKey,
      revision: result.sale.revision, reviewedAmount: result.sale.outstanding };
    posting.current = true;
    setPending(true);
    setError("");
    try {
      const response = await saveSaleRestriction(command);
      if (!response.success) {
        if ("uncertain" in response && response.uncertain) setFrozen(command);
        setError(response.error);
        return;
      }
      setAction(null);
      setFrozen(null);
      notify.success(outcomes[action]);
      onChanged?.();
      router.refresh();
      void refresh();
    } catch {
      setFrozen(command);
      setError("The response was interrupted. Retry the same operation before editing it.");
    } finally { posting.current = false; setPending(false); }
  }

  if (loadError) return <p role="status" className="text-xs text-muted-foreground">Collection status could not be loaded. Reopen this bill to retry.</p>;
  if (!result) return <p role="status" className="text-xs text-muted-foreground">Loading collection status…</p>;
  const { sale, events } = result;
  const writtenOff = sale.status === "WRITTEN_OFF";
  const latest = events.find(event => event.action === (writtenOff ? "WRITE_OFF" : "SUSPEND"));
  const suspended = sale.status === "ACTIVE" && sale.suspended;
  const options: RestrictionAction[] = sale.manageable ? [suspended ? "RESUME" : "SUSPEND", "WRITE_OFF"] : [];
  function open(next: RestrictionAction) {
    requestNavigation(() => {
      setReason(""); setExplanation(""); setError(""); setFrozen(null); setDiscard(false);
      setRequestKey(crypto.randomUUID()); setAction(next);
    });
  }
  return <div className="min-w-0 space-y-2">
    {(suspended || writtenOff || options.length > 0) && <div className="flex flex-wrap items-center justify-between gap-2">
      {suspended && <span className="inline-flex items-center gap-1 rounded-md bg-amber-500/10 px-2 py-1 text-xs font-medium text-amber-800 dark:text-amber-300"><CirclePause className="size-3.5" />Collections Suspended</span>}
      {writtenOff && <span className="rounded-md bg-muted px-2 py-1 text-xs font-semibold">Written Off</span>}
      {options.length > 0 && <DropdownMenu>
        <DropdownMenuTrigger render={<Button type="button" size="sm" variant="outline">Collection actions<ChevronDown className="size-4" aria-hidden="true" /></Button>} />
        <DropdownMenuContent align="end">
          {options.map(option => <DropdownMenuItem key={option} onClick={() => open(option)}>
            {option === "RESUME" ? <Play className="size-4" /> : null}{labels[option]}
          </DropdownMenuItem>)}
        </DropdownMenuContent>
      </DropdownMenu>}
    </div>}
    {(suspended || writtenOff) && <div className="space-y-1 rounded-lg border border-border/70 bg-muted/40 p-3 text-sm">
      {writtenOff ? <>
        <p>Original sale {money(sale.total)} · Total received {money(sale.advance + sale.posted)}</p>
        <p>Written-off amount {latest?.writtenOffAmount ? `LKR ${formatter.format(Number(latest.writtenOffAmount))}` : "Not recorded"}</p>
        <p className="font-semibold">Collectible balance {money(0)}</p>
      </> : <p className="font-semibold">Outstanding debt {money(sale.outstanding)}</p>}
      {latest && <p className="break-words text-xs text-muted-foreground">{latest.reason} · {latest.actor} · {dates.format(new Date(latest.createdAt))}</p>}
    </div>}
    {events.length > 0 && <details className="rounded-lg border border-border/70 p-2.5 text-sm">
      <summary className="cursor-pointer font-medium"><History className="me-1 inline size-3.5" />Collection restriction history</summary>
      <ul className="mt-2 divide-y">
        {events.map(event => <li key={event.id} className="space-y-1 py-2 text-xs">
          <strong>{outcomes[event.action]}</strong>
          <p>{event.reason} · {event.explanation}</p>
          <p className="text-muted-foreground">{event.actor} · {dates.format(new Date(event.createdAt))} · LKR {formatter.format(Number(event.outstanding))} outstanding</p>
        </li>)}
      </ul>
    </details>}
    {action && <ConfirmationDialog compact open title={discard ? "Discard this review?" : labels[action]}
      description={discard ? "The reason and explanation entered for this operation will be cleared." :
        action === "SUSPEND" ? "This temporarily pauses new collections. The debt and installment schedule remain unchanged, and an authorized user can resume collections later." :
        action === "RESUME" ? "This bill will be available for normal collections again if it remains eligible." :
        "This permanently closes the sale to normal collections and records the outstanding amount as written off. The current workflow has no supported reversal. This does not record a payment."}
      confirmLabel={discard ? "Discard review" : frozen ? "Retry same operation" : action === "WRITE_OFF" ? "Confirm Write Off" : labels[action]}
      cancelLabel={discard ? "Keep reviewing" : "Cancel"} pending={pending}
      confirmDisabled={!discard && !frozen && (!sale.manageable || !reason || explanation.trim().length < 5)}
      onCancel={() => {
        if (frozen) return;
        if (discard) setDiscard(false);
        else if (reason || explanation) setDiscard(true);
        else setAction(null);
      }}
      onConfirm={() => { if (discard) { setDiscard(false); setAction(null); } else void submit(); }}>
      {!discard && <>
        <div className="space-y-1 rounded-lg bg-muted/60 p-2.5 text-xs tabular-nums">
          <p className="font-semibold">Bill {sale.bill} · {sale.customer}</p>
          <p>Outstanding {money(sale.outstanding)}</p>
          {action === "RESUME" && latest && <p>Suspended for {latest.reason}</p>}
          {action === "WRITE_OFF" && <>
            <p>Original sale {money(sale.total)} · Actual total received {money(sale.advance + sale.posted)}</p>
            <p className="text-base font-semibold">Write off {money(sale.outstanding)}</p>
            <p>Collectible after write-off {money(0)} · Written Off</p>
            <p className="mt-2 rounded-md border border-destructive/20 bg-destructive/5 p-2 font-medium text-destructive">Write-off cannot currently be reversed.</p>
          </>}
        </div>
        <FormField label="Reason" htmlFor={`${id}-reason`} required>
          <AppSelect id={`${id}-reason`} value={reason} disabled={pending || Boolean(frozen)} onValueChange={setReason}
            options={result.reasons.map(value => ({ label: value, value }))} />
        </FormField>
        <FormField label="Supporting explanation" htmlFor={`${id}-explanation`} required>
          <AppTextarea id={`${id}-explanation`} maxLength={2000} value={explanation} disabled={pending || Boolean(frozen)} onChange={event => setExplanation(event.target.value)} />
        </FormField>
        {error && <div role="alert" className="space-y-1 text-xs text-destructive">
          <p>{error}</p>
          {!frozen && <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => void refresh()}>Refresh balance</Button>}
        </div>}
      </>}
    </ConfirmationDialog>}
  </div>;
}
