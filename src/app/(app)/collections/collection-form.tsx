"use client";

import { DriverOption } from "../employees/driver-option";
import type { DriverDecision } from "@/lib/employee-driver";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Banknote, CheckCircle2, Layers, Pencil, Search, Trash2, Wallet, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { AppInput } from "@/components/common/app-input";
import { AppTextarea } from "@/components/common/app-textarea";
import { AppDatePicker } from "@/components/common/app-date-picker";
import { AppSelect } from "@/components/common/app-select";
import { FormField } from "@/components/common/form-field";
import { ConfirmationDialog } from "@/components/common/confirmation-dialog";
import { notify } from "@/lib/notify";
import { useUnsavedChanges } from "@/hooks/use-unsaved-changes";
import { allocateCollection, collectionCents, collectionDecimal } from "@/lib/collection-money";
import { collectionCommissionCents, parseCollectionExpense, reconcileCollectionExpenses, type ExpenseInput } from "@/lib/collection-expenses";
import type { CollectionCommand, CollectionEntry, CollectionSale } from "@/lib/collections";
import { reviewCollectionBill, saveCollections, searchCollectionBills } from "./actions";
import { useRouter } from "next/navigation";
import { UnsavedChangesLink } from "@/components/common/unsaved-changes-guard";
import { SaleCollectionActions } from "../sales/_components/sale-collection-actions";
import { VehicleDriverSelector } from "@/components/vehicles/vehicle-driver-selector";
import { VehicleOptionPicker } from "@/components/vehicles/vehicle-option-picker";

const currency = new Intl.NumberFormat("en-LK", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export function money(cents: number) { return `LKR ${currency.format(cents / 100)}`; }
const methods = [{ value: "CASH", label: "Cash" }, { value: "BANK_TRANSFER", label: "Bank transfer" }];
type Result = Awaited<ReturnType<typeof searchCollectionBills>>[number];
type Draft = { key: string; sale: CollectionSale; entry: CollectionEntry };

function BillSearch({ day, employee, onSelect, inputRef, disabled, restricted }: {
  day: string; employee: string; onSelect: (id: string) => void; disabled: boolean;
  inputRef: React.RefObject<HTMLInputElement | null>;
  restricted: boolean;
}) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Result[]>([]);
  const [index, setIndex] = useState(-1);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(false);
  const [searched, setSearched] = useState(false);
  useEffect(() => {
    let current = true;
    const timer = setTimeout(async () => {
      if (disabled) return;
      setIndex(-1);
      setError(false);
      setResults([]);
      if ((!employee && query.trim().length < 2) || !day) { setSearched(false); setPending(false); return; }
      setPending(true);
      try {
        const rows = await searchCollectionBills(query, employee, day, restricted);
        if (current) { setResults(rows); setSearched(true); }
      } catch {
        if (current) { setError(true); setSearched(true); }
      } finally {
        if (current) setPending(false);
      }
    }, 250);
    return () => { current = false; clearTimeout(timer); };
  }, [query, employee, day, disabled, restricted]);
  useEffect(() => {
    if (index >= 0) document.getElementById(`collection-result-${index}`)?.scrollIntoView({ block: "nearest" });
  }, [index]);
  return <div className="space-y-1.5">
    <label htmlFor="collection-bill" className="text-sm font-medium">Find a bill</label>
    <div className="relative">
      <Search className="pointer-events-none absolute start-3 top-2.5 size-4 text-muted-foreground" />
      <AppInput id="collection-bill" ref={inputRef} className="ps-9 pe-9" disabled={disabled} autoComplete="off"
        placeholder="Bill number, name, NIC or mobile" value={query}
        role="combobox" aria-expanded={results.length > 0} aria-controls="collection-bill-results" aria-autocomplete="list"
        aria-activedescendant={index < 0 ? undefined : `collection-result-${index}`}
        onChange={event => { setQuery(event.target.value); setResults([]); setIndex(-1); setPending(false); }}
        onKeyDown={event => {
          if (event.key === "Escape") { setResults([]); setIndex(-1); }
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            if (results.length) setIndex(old => event.key === "ArrowDown" ? Math.min(old + 1, results.length - 1) : Math.max(0, old - 1));
          }
          if (event.key === "Enter") {
            event.preventDefault();
            if (results[index]) { onSelect(results[index].id); setResults([]); setQuery(""); setIndex(-1); setSearched(false); }
          }
        }} />
      {query && !disabled && <Button type="button" variant="ghost" size="icon-sm" aria-label="Clear bill search"
        className="absolute inset-e-1 top-1" onClick={() => {
          setQuery(""); setResults([]); setIndex(-1); setSearched(false); inputRef.current?.focus();
        }}><X className="size-4" /></Button>}
    </div>
    {!disabled && pending && <p role="status" className="text-xs text-muted-foreground">Searching bills…</p>}
    {!disabled && !pending && searched && results.length === 0 && <p role="status" className="text-xs text-muted-foreground">
      {error ? "Search failed. Change your search and retry." : employee
        ? "No matching sales assigned to this salesman. Try searching all eligible sales."
        : "No eligible bills found."}
    </p>}
    <ul id="collection-bill-results" role="listbox" aria-label="Eligible bills" hidden={disabled || !results.length} className="max-h-56 divide-y overflow-auto rounded-lg border border-border/70">
      {results.map((row, position) => <li key={row.id} id={`collection-result-${position}`} role="option" aria-selected={position === index}
        className={`flex cursor-pointer flex-wrap justify-between gap-x-3 gap-y-1 px-3 py-2 text-sm hover:bg-muted/60 ${position === index ? "bg-primary/10" : ""}`}
        onMouseDown={event => event.preventDefault()} onClick={() => { onSelect(row.id); setResults([]); setQuery(""); setIndex(-1); setSearched(false); }}>
        <span className="min-w-0 break-words"><strong>Bill {row.bill} · {row.customer}</strong>
          <span className="block text-xs text-muted-foreground">{[row.products, row.mobile].filter(Boolean).join(" · ")}</span></span>
        <span className="font-medium tabular-nums">{row.status === "WRITTEN_OFF" ? "Written Off" : row.suspended ? "Collections Suspended" : money(row.outstanding)}</span>
      </li>)}
    </ul>
  </div>;
}

function Allocation({ draft, expanded, previouslyReceived = 0 }: { draft: Draft; expanded?: boolean; previouslyReceived?: number }) {
  const amount = collectionCents(draft.entry.amount) ?? 0;
  const previousAllocation = allocateCollection(draft.sale.installments, previouslyReceived);
  const installments = draft.sale.installments.map(row => ({
    ...row,
    remaining: row.remaining - (previousAllocation.allocations.find(item => item.id === row.id)?.applied ?? 0),
  }));
  return <div className="space-y-1 text-xs">
    <p className="flex flex-wrap gap-x-3 tabular-nums"><span>Before {money(draft.sale.outstanding - previouslyReceived)}</span><strong>Received {money(amount)}</strong></p>
    <details open={expanded}><summary className="cursor-pointer text-primary">Installments affected</summary>
    {allocateCollection(installments, amount).allocations.map(row =>
      <p key={row.id} className="flex flex-wrap justify-between gap-x-3"><span>Installment {row.number} · {row.due}</span><strong className="tabular-nums">{money(row.applied)}</strong></p>)}
    </details>
    <p className="font-medium">Outstanding after payment · {money(draft.sale.outstanding - previouslyReceived - amount)}</p>
  </div>;
}

const noExpense: ExpenseInput = { amount: "", description: "" };

function ExpenseFields({ label, value, onChange, day, employeeId, preferredVehicleId, disabled }: { label: string; value: ExpenseInput; onChange: (value: ExpenseInput) => void; day: string; employeeId: string; preferredVehicleId: string; disabled?: boolean }) {
  return <details open={value.amount ? true : undefined} className="rounded-lg border p-2 text-xs">
    <summary className="cursor-pointer">{label}</summary>
    <div className="mt-2 grid gap-2 sm:grid-cols-2">
      <label className="grid gap-1">{label} (LKR)
        <AppInput value={value.amount} disabled={disabled} inputMode="decimal" maxLength={13}
          onChange={event => onChange({ ...value, amount: event.target.value })} />
      </label>
      <label className="grid gap-1">Expense description
        <AppInput value={value.description} disabled={disabled} maxLength={1000}
          onChange={event => onChange({ ...value, description: event.target.value })} />
      </label>
      <label className="grid gap-1">Expense classification
        <AppSelect value={value.type ?? ""} disabled={disabled} onValueChange={type => onChange({ ...value, type: (type || undefined) as ExpenseInput["type"] })}
          options={[{ value: "", label: "Unclassified" }, { value: "FUEL", label: "Fuel" }, { value: "OTHER", label: "Other vehicle expense" }, { value: "GENERAL", label: "General collection expense" }]} />
      </label>
      <div className="grid gap-1"><span className="font-medium">Vehicle attribution (optional)</span>
        <VehicleOptionPicker id={`${label.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-vehicle`} day={day} employeeId={employeeId} value={value.vehicleId ?? ""} preferredVehicleId={preferredVehicleId} disabled={disabled}
          onChange={vehicleId => onChange({ ...value, vehicleId: vehicleId || undefined })} />
      </div>
    </div>
  </details>;
}

export function CollectionForm({ today, collectors, commissionRate, settingsVersion, batch = false, initialBill, returnHref = "/collections" }: {
  today: string; collectors: { id: string; fullName: string; currentEligible: boolean }[]; batch?: boolean; initialBill?: CollectionSale | null; returnHref?: string;
  commissionRate: string; settingsVersion: number;
}) {
  const router = useRouter();
  const [day, setDay] = useState(today);
  const [employee, setEmployee] = useState("");
  const [driverDecision, setDriverDecision] = useState<DriverDecision>();
  const [vehicleId, setVehicleId] = useState("");
  const [assignedOnly, setAssignedOnly] = useState(false);
  const [sale, setSale] = useState<CollectionSale | null>(initialBill ?? null);
  const [recordingMode, setRecordingMode] = useState<"SINGLE" | "MULTIPLE">("SINGLE");
  const [restricted, setRestricted] = useState(false);
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState<CollectionEntry["method"]>("CASH");
  const [notes, setNotes] = useState("");
  const [expense, setExpense] = useState(noExpense);
  const [sharedExpense, setSharedExpense] = useState(noExpense);
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [editing, setEditing] = useState<string | null>(null);
  const [review, setReview] = useState<CollectionCommand | null>(null);
  const [receipt, setReceipt] = useState("");
  const [busy, setBusy] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [error, setError] = useState("");
  const [errorSale, setErrorSale] = useState("");
  const [clearOpen, setClearOpen] = useState(false);
  const [entryStatus, setEntryStatus] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const amountInput = useRef<HTMLInputElement>(null);
  const reviewButton = useRef<HTMLButtonElement>(null);
  const selection = useRef(0);
  const posting = useRef(false);
  const multiplePayments = !batch && recordingMode === "MULTIPLE";
  const hasDraftList = batch || multiplePayments;
  const locked = (batch && drafts.length > 0) || Boolean(review) || busy;
  function clearEntry() {
    setSale(null); setAmount(""); setMethod("CASH"); setNotes(""); setExpense(noExpense); setEditing(null);
  }
  function clearPaymentFields() {
    setAmount(""); setNotes(""); setExpense(noExpense); setEditing(null);
  }
  const expenseDraft = Boolean(expense.amount || expense.description || sharedExpense.amount || sharedExpense.description);
  useUnsavedChanges(drafts.length > 0 || Boolean(amount || notes || expenseDraft || review || (sale && method !== "CASH")), {
    onDiscard: () => { setDrafts([]); setReview(null); clearEntry(); setSharedExpense(noExpense); },
  });

  useEffect(() => { if (sale) amountInput.current?.focus(); }, [sale]);

  async function selectBill(id: string) {
    const duplicate = drafts.find(draft => draft.sale.id === id);
    if (duplicate) { setError("This bill is already in the batch. Use Edit on its existing entry."); setErrorSale(id); return; }
    const request = ++selection.current;
    setBusy(true); setError(""); setErrorSale("");
    try {
      const next = await reviewCollectionBill(id, day);
      if (request !== selection.current) return;
      if (!next || (batch && !next.eligible)) { setError("This bill is unavailable for collection."); return; }
      setSale(next);
    } catch { if (request === selection.current) setError("Could not load the bill. Try again."); }
    finally { if (request === selection.current) setBusy(false); }
  }

  function startReview(values: Draft[]) {
    if (multiplePayments && values.length < 2) {
      setError("Add at least two payments for this bill before reviewing.");
      return;
    }
    if (batch && (!reviewedExpenses || !shared)) {
      setError("Enter valid shared expenses and a description within gross batch collections.");
      return;
    }
    setError("");
    setErrorSale("");
    setReview({ requestKey: crypto.randomUUID(), kind: batch ? "BATCH" : multiplePayments ? "MULTI_PAYMENT" : "INDIVIDUAL",
      day: multiplePayments ? values[0].entry.day ?? day : day,
      employeeId: multiplePayments ? values[0].entry.employeeId ?? employee : employee,
      entries: values.map(draft => draft.entry), sharedExpense: batch ? sharedExpense : undefined,
      reviewedSettingsVersion: settingsVersion, driverDecision: multiplePayments ? undefined : driverDecision,
      vehicleId: multiplePayments ? undefined : vehicleId || undefined });
  }

  function add(event: FormEvent) {
    event.preventDefault();
    if (!sale?.eligible || busy || review) return;
    const cents = collectionCents(amount.trim());
    if (!employee || !day || day > today || day < sale.saleDay) { setError("Select an active collector and a collection date between the sale date and today."); return; }
    const alreadyDrafted = multiplePayments ? drafts.filter(row => row.sale.id === sale.id)
      .reduce((sum, row) => sum + (collectionCents(row.entry.amount) ?? 0), 0) : 0;
    if (!cents || cents > sale.outstanding - alreadyDrafted) { setError("Enter a positive amount within the remaining outstanding balance."); return; }
    if (!parsedExpense || parsedExpense.cents > cents) { setError("Enter a valid expense and description within the customer payment."); return; }
    if (hasDraftList && !editing && drafts.length >= 100) { setError("A collection can contain up to 100 payments."); return; }
    const priorForBill = multiplePayments ? drafts.filter(row => row.sale.id === sale.id)
      .reduce((sum, row) => sum + (collectionCents(row.entry.amount) ?? 0), 0) : 0;
    if (multiplePayments && cents + priorForBill > sale.outstanding) {
      setError("Combined payments exceed the bill's outstanding balance."); return;
    }
    const entry: CollectionEntry = {
      saleId: sale.id, amount: collectionDecimal(cents), method, notes: notes.trim(), revision: sale.revision,
      expense: batch ? noExpense : expense,
      ...(multiplePayments ? { day, employeeId: employee, driverDecision, vehicleId: vehicleId || undefined } : {}),
    };
    const value: Draft = { key: editing ?? crypto.randomUUID(), sale, entry };
    setError(""); setErrorSale("");
    if (!hasDraftList) { setDrafts([value]); startReview([value]); return; }
    setDrafts(editing ? drafts.map(row => row.key === editing ? value : row) : [...drafts, value]);
    setEntryStatus(`${multiplePayments ? "Payment for bill" : "Bill"} ${sale.bill} ${editing ? "updated" : "added"}`);
    if (multiplePayments) clearPaymentFields(); else clearEntry();
    requestAnimationFrame(() => (multiplePayments ? amountInput.current : input.current)?.focus({ preventScroll: true }));
  }

  async function refreshBill(id: string) {
    setBusy(true);
    try {
      const next = await reviewCollectionBill(id, day);
      if (!next?.eligible) { setError("This bill is no longer eligible. Review the row before removing it."); return; }
      setDrafts(rows => rows.map(row => row.sale.id === id ? { ...row, sale: next, entry: { ...row.entry, revision: next.revision } } : row));
      if (sale?.id === id) setSale(next);
      setReview(null);
      setErrorSale("");
      const reviewedAmount = drafts.filter(row => row.sale.id === id)
        .reduce((sum, row) => sum + (collectionCents(row.entry.amount) ?? 0), 0);
      const needsEdit = reviewedAmount > next.outstanding;
      setError(needsEdit ? "The entered amount exceeds the refreshed balance. Edit the amount before reviewing." : "");
      if (!needsEdit) {
        setEntryStatus(`Bill ${next.bill} balance refreshed. Review the updated allocation before saving.`);
        if (!batch) notify.info("Balance refreshed", { description: "Review the updated allocation before saving." });
      }
    } catch { setError("Could not refresh the bill. Try again."); }
    finally { setBusy(false); }
  }

  async function submit() {
    if (!review || posting.current) return;
    posting.current = true;
    setBusy(true); setError(""); setErrorSale("");
    try {
      const result = await saveCollections(review);
      if (result.success) {
        notify.success(batch ? "Batch recorded" : multiplePayments ? "Multiple payments recorded" : "Collection recorded");
        setReceipt(result.id); setReview(null); setDrafts([]); setSharedExpense(noExpense); setUncertain(false); clearEntry(); router.refresh();
        requestAnimationFrame(() => input.current?.focus({ preventScroll: true }));
      } else {
        setError(result.error);
        setErrorSale("saleId" in result ? result.saleId ?? "" : "");
        setUncertain("uncertain" in result && Boolean(result.uncertain));
      }
    } catch {
      setUncertain(true); setError("The response was interrupted. Retry this same review to confirm whether it was recorded.");
    } finally { posting.current = false; setBusy(false); }
  }

  const totals = { CASH: 0, BANK_TRANSFER: 0 };
  for (const { entry } of drafts) {
    totals[entry.method] += collectionCents(entry.amount) ?? 0;
  }
  const typedAmount = collectionCents(amount.trim());
  const parsedExpense = parseCollectionExpense(expense);
  const shared = parseCollectionExpense(sharedExpense);
  const total = totals.CASH + totals.BANK_TRANSFER;
  const reviewedExpenses = batch && shared && reconcileCollectionExpenses(drafts.map(({ entry }) => ({
    gross: collectionCents(entry.amount) ?? 0,
    expense: parseCollectionExpense(entry.expense)?.cents ?? 0,
  })), shared.cents, commissionRate);
  const multiPaymentExpenses = multiplePayments ? drafts.reduce((sum, row) => sum + (collectionCents(row.entry.expense?.amount ?? "") ?? 0), 0) : 0;
  const multiPaymentNet = total - multiPaymentExpenses;
  const multiPaymentCommission = multiplePayments ? drafts.reduce((sum, row) => {
    const gross = collectionCents(row.entry.amount) ?? 0;
    const cost = collectionCents(row.entry.expense?.amount ?? "") ?? 0;
    return sum + collectionCommissionCents(gross - cost, commissionRate);
  }, 0) : 0;
  const individualReviewExpenses = !batch && !multiplePayments ? drafts.reduce((sum, row) =>
    sum + (collectionCents(row.entry.expense?.amount ?? "") ?? 0), 0) : 0;
  const individualReviewNet = total - individualReviewExpenses;
  const individualReviewCommission = collectionCommissionCents(individualReviewNet, commissionRate);
  const billDraftTotal = multiplePayments && sale ? drafts.filter(row => row.sale.id === sale.id)
    .reduce((sum, row) => sum + (collectionCents(row.entry.amount) ?? 0), 0) : 0;
  const availableBalance = sale ? sale.outstanding - billDraftTotal : 0;
  const invalidDraft = multiplePayments
    ? Boolean(sale && drafts.reduce((sum, row) => sum + (row.sale.id === sale.id ? collectionCents(row.entry.amount) ?? 0 : 0), 0) > sale.outstanding)
    : drafts.some(row => collectionCents(row.entry.amount)! > row.sale.outstanding);
  const affectedBill = drafts.find(row => row.sale.id === errorSale)?.sale.bill;
  const totalSummary = <dl className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs tabular-nums">
    <div><dt className="sr-only">Entries</dt><dd>{drafts.length} {drafts.length === 1 ? "payment" : "payments"}</dd></div>
    <div className="flex items-center gap-1"><dt className="flex items-center gap-1"><Banknote aria-hidden="true" className="size-3.5" />Cash</dt><dd>{money(totals.CASH)}</dd></div>
    <div className="flex items-center gap-1"><dt className="flex items-center gap-1"><Wallet aria-hidden="true" className="size-3.5" />Bank transfer</dt><dd>{money(totals.BANK_TRANSFER)}</dd></div>
    <div className="font-semibold"><dt className="sr-only">Total</dt><dd>Total {money(total)}</dd></div>
    {reviewedExpenses && shared && reviewedExpenses.entryExpenses + shared.cents > 0 &&
      <div><dt>Expenses</dt><dd>{money(reviewedExpenses.entryExpenses + shared.cents)}</dd></div>}
    {reviewedExpenses && <div><dt>Net collection</dt><dd>{money(reviewedExpenses.net)}</dd></div>}
    {reviewedExpenses && <div><dt>Commission ({commissionRate}%)</dt><dd>{money(reviewedExpenses.amount)}</dd></div>}
    {multiplePayments && sale && <div className="font-semibold"><dt>Projected outstanding</dt><dd>{money(sale.outstanding - total)}</dd></div>}
    {multiplePayments && multiPaymentExpenses > 0 && <div><dt>Expenses</dt><dd>{money(multiPaymentExpenses)}</dd></div>}
    {multiplePayments && <div><dt>Net collection</dt><dd>{money(multiPaymentNet)}</dd></div>}
    {multiplePayments && <div><dt>Commission ({commissionRate}%)</dt><dd>{money(multiPaymentCommission)}</dd></div>}
    {!batch && !multiplePayments && drafts.length > 0 && <>
      {individualReviewExpenses > 0 && <div><dt>Expenses</dt><dd>{money(individualReviewExpenses)}</dd></div>}
      <div><dt>Net collection</dt><dd>{money(individualReviewNet)}</dd></div>
      <div><dt>Commission ({commissionRate}%)</dt><dd>{money(individualReviewCommission)}</dd></div>
    </>}
  </dl>;
  return <section className="@container min-w-0 space-y-3 pb-2">
    {receipt && <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-card p-3">
      <span className="flex items-center gap-2"><CheckCircle2 className="size-4 text-emerald-600" />{batch ? "Batch recorded" : "Collection recorded"}</span>
      <UnsavedChangesLink className="break-all text-sm underline" href={`/collections?view=payments&receipt=${receipt}&returnTo=${encodeURIComponent(returnHref)}`}>Reference {receipt}</UnsavedChangesLink>
    </div>}
    {!batch && <section aria-label="Recording mode" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-card p-3">
      <div><h2 className="text-sm font-semibold">Recording mode</h2><p className="text-xs text-muted-foreground">Choose how this bill&apos;s payment is recorded.</p></div>
      <div className="inline-flex rounded-lg border bg-muted/40 p-1" role="group" aria-label="Collection recording mode">
        <Button type="button" size="sm" variant={recordingMode === "SINGLE" ? "default" : "ghost"}
          disabled={Boolean(sale || drafts.length || amount || notes || expenseDraft || review || busy)}
          aria-pressed={recordingMode === "SINGLE"} onClick={() => setRecordingMode("SINGLE")}>Single Payment</Button>
        <Button type="button" size="sm" variant={recordingMode === "MULTIPLE" ? "default" : "ghost"}
          disabled={Boolean(sale || drafts.length || amount || notes || expenseDraft || review || busy)}
          aria-pressed={recordingMode === "MULTIPLE"} onClick={() => setRecordingMode("MULTIPLE")}>Multiple Payments for One Bill</Button>
      </div>
      {(sale || drafts.length || amount || notes || expenseDraft) && <p className="w-full text-xs text-muted-foreground">Clear the current bill and unsaved payment fields before changing modes.</p>}
    </section>}
    {hasDraftList && <section aria-label={batch ? "Batch summary" : "Multiple payment summary"} className="sticky top-18 z-20 flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-card px-3 py-2.5 shadow-sm">
      <div className="flex min-w-0 items-center gap-2.5">
        <span className="hidden size-8 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary sm:grid"><Layers className="size-4" aria-hidden="true" /></span>
        <div className="min-w-0 space-y-1"><h2 className="text-sm font-semibold">{batch ? "Batch summary" : "Multiple payment summary"}</h2>{totalSummary}</div>
      </div>
      <Button ref={reviewButton} type="button" size="sm" disabled={!drafts.length || (multiplePayments && drafts.length < 2) ||
        (Boolean(sale) && (!multiplePayments || Boolean(amount || notes || expense.amount || expense.description || editing))) || busy || invalidDraft}
        onClick={() => startReview(drafts)}>{batch ? "Review Batch" : "Review Payments"}</Button>
    </section>}
    <div data-testid="collection-entry-workspace" className="grid min-w-0 items-start gap-3 @[57rem]:grid-cols-[minmax(18rem,2fr)_minmax(0,3fr)]">
    <div className="min-w-0 space-y-3 rounded-xl border border-border/70 bg-card p-3 sm:p-4">
      <h2 className="border-b pb-2 text-sm font-semibold">{batch ? "Batch entry" : "Payment entry"}</h2>
      {!batch && <BillSearch day={day} employee="" inputRef={input} onSelect={selectBill} disabled={busy || Boolean(sale)} restricted={restricted} />}
      {!batch && sale && <div className="rounded-lg bg-muted/50 p-2.5 text-xs">
        <p className="font-semibold">Bill {sale.bill} · {sale.customer}</p>
        <p className="text-muted-foreground">{sale.products}</p>
        <p className="mt-1 tabular-nums">Outstanding {money(sale.outstanding)}</p>
      </div>}
      {(batch || sale) && <div className="grid gap-3 sm:grid-cols-[minmax(0,12rem)_minmax(0,19rem)]">
        <FormField label="Collection date" htmlFor="collection-day" required>
          <AppDatePicker id="collection-day" max={today} value={day} allowTyping disabled={locked || (Boolean(amount || notes) && !editing)}
            onChange={value => {
              if (value !== day) {
                const selectedSale = sale;
                setDay(value); setVehicleId(""); setDriverDecision(undefined);
                if (multiplePayments) {
                  if (!editing) clearPaymentFields();
                } else if (selectedSale) {
                  setAmount(""); setNotes(""); setExpense(noExpense); setError(""); setErrorSale(""); setBusy(true);
                  void reviewCollectionBill(selectedSale.id, value).then(next => {
                    if (next) setSale(next);
                    else { setSale(null); setError("This bill is unavailable for collection on that date."); }
                  }).catch(() => setError("Could not refresh the bill for that date. Try again."))
                    .finally(() => setBusy(false));
                } else clearEntry();
                if (value >= today && collectors.some(collector => collector.id === employee && !collector.currentEligible)) setEmployee("");
              }
            }} />
        </FormField>
        <FormField label="Collected by" htmlFor="collection-employee" required>
          <AppSelect id="collection-employee" value={employee} disabled={locked} placeholder="Select a collector"
            onValueChange={value => { setEmployee(value); setVehicleId(""); setDriverDecision(undefined); }} options={collectors.filter(collector => collector.currentEligible || day < today)
              .map(collector => ({ value: collector.id, label: collector.fullName }))} />
        </FormField>
      </div>
      }
      {batch && <>
        <DriverOption employeeId={employee} day={day} activity="COLLECTIONS" locked={busy || Boolean(review)} onDecision={setDriverDecision} />
        <VehicleDriverSelector employeeId={employee} day={day} value={vehicleId} onChange={setVehicleId} disabled={locked || driverDecision === "decline"} />
      </>}
      {batch && drafts.length > 0 && <p className="mt-2 text-xs text-muted-foreground">Shared fields are locked while this batch has entries.</p>}

      {batch && <label className="flex items-center gap-2 text-xs font-medium">
        <Checkbox aria-labelledby="collection-assigned-only" checked={assignedOnly && Boolean(employee)} disabled={!employee} onCheckedChange={setAssignedOnly} />
        <span id="collection-assigned-only">Only sales assigned to selected salesman</span>
      </label>}
      {!batch && !sale && <label className="flex items-center gap-2 text-xs font-medium">
        <Checkbox checked={restricted} onCheckedChange={setRestricted} />Search suspended and written-off bills
      </label>}
      {batch && <BillSearch day={day} employee={assignedOnly ? employee : ""} inputRef={input} onSelect={selectBill} disabled={busy || Boolean(sale)} restricted={false} />}
      {batch && <p role="status" className="min-h-4 text-xs text-muted-foreground">{entryStatus}</p>}
      {sale && <>
        <div className="flex flex-wrap items-start justify-between gap-2">
          {batch && <div className="min-w-0"><h2 className="wrap-anywhere text-sm font-semibold">Bill {sale.bill} · {sale.customer}</h2><p className="text-xs text-muted-foreground">{sale.products}</p></div>}
          <Button size="sm" type="button" variant="ghost" disabled={multiplePayments && drafts.length > 0 && !editing} onClick={() => {
            if (multiplePayments && editing) { clearPaymentFields(); return; }
            if (amount || notes || expense.amount || expense.description || method !== "CASH") setClearOpen(true);
            else { clearEntry(); requestAnimationFrame(() => input.current?.focus()); }
          }}>{editing ? "Cancel edit" : "Clear bill"}</Button>
        </div>

        {!sale.eligible && <p className="text-xs text-muted-foreground">
          {sale.status === "WRITTEN_OFF" ? "Written-off bills cannot accept collections." : sale.suspended ? "Resume collections before recording a payment." : "This bill is unavailable for collection."}
        </p>}
        {sale.eligible && <form className="space-y-3 border-t pt-3" onSubmit={add}>
        {batch && <dl className="grid grid-cols-2 gap-x-3 gap-y-2 rounded-lg bg-muted/55 p-2.5 text-xs">
          {[["Outstanding", money(sale.outstanding)], ["Overdue", money(sale.overdue)], ["Next unpaid installment", sale.nextDue ?? "—"], ["Regular installment", sale.regular ? money(collectionCents(sale.regular) ?? 0) : "—"]].map(([label,value]) =>
            <div key={label}><dt className="text-muted-foreground">{label}</dt><dd className="font-semibold tabular-nums">{value}</dd></div>)}
        </dl>}
        <div className={`grid gap-3 ${batch ? "" : "sm:grid-cols-2"}`}>
          <FormField label="Actual amount (LKR)" htmlFor="collection-amount" required>
            <AppInput id="collection-amount" className="font-semibold tabular-nums" ref={amountInput} value={amount} inputMode="decimal" onChange={event => setAmount(event.target.value)} required />
          </FormField>
          <FormField label="Payment method" htmlFor="collection-method">
            <AppSelect id="collection-method" value={method} onValueChange={value => setMethod(value as CollectionEntry["method"])} options={methods} />
          </FormField>
        </div>
        {!batch && <ExpenseFields label="Collection expense" value={expense} onChange={setExpense} day={day} employeeId={employee} preferredVehicleId={vehicleId} disabled={locked} />}
        {typedAmount !== null && parsedExpense && parsedExpense.cents <= typedAmount && <p className="text-xs tabular-nums">
          Net collection {money(typedAmount - parsedExpense.cents)} · Commission ({commissionRate}%){" "}
          {money(collectionCommissionCents(typedAmount - parsedExpense.cents, commissionRate))}
        </p>}
        <div className="flex flex-wrap gap-1.5">
          {([["Regular installment", collectionCents(sale.regular ?? "") ?? 0], ["Overdue amount", sale.overdue], ["Full outstanding", availableBalance]] as const).filter(([, value]) => value > 0 && value <= (multiplePayments ? availableBalance : sale.outstanding)).map(([label, value]) =>
            <Button key={label} type="button" size="sm" variant="outline" onClick={() => setAmount(collectionDecimal(value))}>{label}</Button>)}
        </div>
        <details open={notes ? true : undefined} className="text-xs"><summary className="cursor-pointer text-muted-foreground">Notes or reference</summary>
          <AppTextarea aria-label="Notes or reference" className="mt-2 min-h-14" maxLength={1000} value={notes} onChange={event => setNotes(event.target.value)} />
        </details>
        {!batch && <>
          <DriverOption employeeId={employee} day={day} activity="COLLECTIONS" locked={busy || Boolean(review)} onDecision={setDriverDecision} />
          <VehicleDriverSelector employeeId={employee} day={day} value={vehicleId} onChange={setVehicleId} disabled={locked || driverDecision === "decline"} />
        </>}
        {batch && !!typedAmount && typedAmount <= sale.outstanding && <div className="rounded-lg bg-muted/55 p-2"><p className="mb-1 text-xs font-semibold">Expected allocation</p>
          <Allocation draft={{ key: "current-batch-entry", sale, entry: { saleId: sale.id, amount, notes, method, revision: sale.revision } }} /></div>}
        <Button ref={batch ? undefined : multiplePayments ? undefined : reviewButton} type="submit" disabled={busy}>
          {batch ? editing ? "Update entry" : "Add to Batch" : multiplePayments ? editing ? "Update Payment" : "Add Payment" : "Review Collection"}
        </Button>
      </form>}
      </>}
    {error && !review && <div role="alert" className="space-y-1 rounded-lg border border-destructive/40 p-2 text-sm text-destructive">
      <p>{affectedBill && `Bill ${affectedBill}: `}{error}</p>

    </div>}
    </div>
    {hasDraftList ? <section className="min-w-0 overflow-hidden rounded-xl border border-border/70 bg-card shadow-sm">
      <h2 className="border-b px-3 py-2.5 text-sm font-semibold">{batch ? "Unsaved batch entries" : "Unsaved payments for this bill"}</h2>
      {!drafts.length ? <div className="space-y-1 px-4 py-8 text-center">
        <Layers className="mx-auto mb-2 size-5 text-muted-foreground" aria-hidden="true" />
        <p className="text-sm font-semibold">No draft payments</p>
        <p className="text-xs text-muted-foreground">{batch ? "Find a bill and add its payment to build this batch." : "Add at least two payment entries for the selected bill."}</p>
      </div> :
        <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Draft payments">
          <table className="w-full text-left">
            <thead className="bg-muted text-muted-foreground"><tr>
              <th scope="col">Bill / Customer</th><th scope="col" className="text-right">Before</th>
              <th scope="col" className="text-right">Payment</th><th scope="col" className="text-right">After</th>
              <th scope="col" className="text-right">Actions</th>
            </tr></thead>
            <tbody className="divide-y">
              {drafts.map(({ key, sale: row, entry }, position) => {
                const received = collectionCents(entry.amount)!;
                const previouslyEntered = multiplePayments ? drafts.slice(0, position).filter(item => item.sale.id === row.id)
                  .reduce((sum, item) => sum + (collectionCents(item.entry.amount) ?? 0), 0) : 0;
                const before = row.outstanding - previouslyEntered;
                return <tr key={key} className={errorSale === row.id ? "bg-destructive/5" : undefined}>
                  <td><strong className="whitespace-nowrap">Bill {row.bill}</strong><span className="block text-muted-foreground">{row.customer}</span>
                    {multiplePayments && <span className="block text-xs text-muted-foreground">{entry.day} · {collectors.find(person => person.id === entry.employeeId)?.fullName ?? "Collector unavailable"}</span>}
                    {errorSale === row.id && <span className="block text-destructive">Review this bill</span>}</td>
                  <td className="whitespace-nowrap text-right tabular-nums">{money(before)}</td>
                  <td className="whitespace-nowrap text-right tabular-nums"><strong>{money(received)}</strong><span className="block text-muted-foreground">{entry.method === "CASH" ? "Cash" : "Bank transfer"}</span></td>
                  <td className="whitespace-nowrap text-right tabular-nums">{money(before - received)}</td>
                  <td className="whitespace-nowrap text-right">
                    <Button type="button" size="icon-sm" variant="ghost" aria-label={`Edit payment ${position + 1}`} title="Edit draft payment" disabled={Boolean(sale && !multiplePayments) || busy}
                      onClick={() => { setEditing(key); setSale(row); setAmount(entry.amount); setMethod(entry.method); setNotes(entry.notes); setExpense(entry.expense ?? noExpense); if (multiplePayments) { setDay(entry.day ?? day); setEmployee(entry.employeeId ?? ""); setDriverDecision(entry.driverDecision); setVehicleId(entry.vehicleId ?? ""); } }}><Pencil className="size-3.5" /></Button>
                    <Button type="button" size="icon-sm" variant="ghost" className="text-destructive hover:text-destructive" aria-label={`Remove payment ${position + 1}`} title="Remove draft payment"
                      disabled={editing === key || busy} onClick={() => {
                        setDrafts(rows => rows.filter(draft => draft.key !== key));
                        setEntryStatus(`${multiplePayments ? "Payment for bill " : "Bill "}${row.bill} removed`);
                      }}><Trash2 className="size-3.5" /></Button>
                  </td>
                </tr>;
              })}
            </tbody>
          </table>
        </div>}
    </section> : <section className="min-w-0 space-y-3 rounded-xl border border-border/70 bg-card p-3 sm:p-4">
      <h2 className="border-b pb-2 text-sm font-semibold">Sale and payment summary</h2>
      {!sale ? <p className="text-sm text-muted-foreground">Choose a bill to see the balance and expected allocation.</p> : <>
        <div>
          <h3 className="font-semibold">Bill {sale.bill} · {sale.customer}</h3>
          <p className="text-xs text-muted-foreground">{sale.products}</p>
          <UnsavedChangesLink href={"/sales?" + new URLSearchParams({q:sale.bill})}
            className="text-xs text-primary underline-offset-2 hover:underline">View sale</UnsavedChangesLink>
        </div>
        <dl className="grid grid-cols-2 gap-3 rounded-lg bg-muted/50 p-3 text-xs">
          {[["Sale amount",money(sale.total)],["Collections posted",money(sale.posted)],["Advance",money(sale.advance)],
            ["Outstanding",money(sale.outstanding)],["Overdue",money(sale.overdue)],["Next unpaid installment",sale.nextDue ?? "Not recorded"],
            ["Regular installment",sale.regular ? money(collectionCents(sale.regular) ?? 0) : "Not recorded"],
            ["Sale status",sale.suspended ? "Collections suspended" : sale.status === "WRITTEN_OFF" ? "Written off" : sale.status.toLowerCase()]].map(([label,value]) =>
            <div key={label}><dt className="text-muted-foreground">{label}</dt><dd className="font-semibold tabular-nums">{value}</dd></div>)}
        </dl>
        <SaleCollectionActions key={sale.id} saleId={sale.id} onChanged={() => { void selectBill(sale.id); }} />
        {sale.eligible && !!typedAmount && typedAmount <= sale.outstanding && <div className="space-y-2 rounded-lg border p-3">
          <dl className="grid gap-2 border-b pb-2 text-xs tabular-nums sm:grid-cols-3">
            <div><dt className="text-muted-foreground">Previous outstanding</dt><dd>{money(sale.outstanding)}</dd></div>
            <div><dt className="text-muted-foreground">Collection amount</dt><dd>{money(typedAmount)}</dd></div>
            <div><dt className="text-muted-foreground">Resulting outstanding</dt><dd className="font-semibold">{money(sale.outstanding - typedAmount)}</dd></div>
          </dl>
          <h3 className="text-xs font-semibold">Expected allocation</h3>
          <Allocation draft={{key: "current-payment-entry",sale,entry:{saleId:sale.id,amount,notes,method,revision:sale.revision}}} />
          {typedAmount === sale.outstanding && <p className="text-xs font-medium text-emerald-700 dark:text-emerald-300">This payment settles the outstanding balance.</p>}
        </div>}
      </>}
    </section>}
    </div>
    {batch && <section data-testid="shared-batch-expenses" className="rounded-xl border border-border/70 bg-card p-3 sm:p-4">
      <h2 className="mb-3 border-b pb-2 text-sm font-semibold">Shared batch expenses</h2>
      <ExpenseFields label="Shared batch expense" value={sharedExpense} onChange={setSharedExpense} day={day} employeeId={employee} preferredVehicleId={vehicleId} disabled={Boolean(review) || busy} />
    </section>}
    <ConfirmationDialog compact open={Boolean(review)} tone="neutral" title={batch ? "Review batch" : multiplePayments ? "Review multiple payments" : "Review collection"}
      description={day + " · Collected by " + (collectors.find(collector => collector.id === employee)?.fullName ?? "")}
      finalFocus={reviewButton}
      cancelLabel="Return to editing" pending={busy} pendingLabel="Saving…" cancelDisabled={uncertain} confirmDisabled={Boolean(errorSale) || invalidDraft}
      confirmLabel={uncertain ? "Retry confirmation" : batch ? "Confirm & Save Batch" : multiplePayments ? "Confirm & Save Payments" : "Confirm & Save Collection"}
      onCancel={() => { setReview(null); if (!hasDraftList) setDrafts([]); }} onConfirm={() => void submit()}>
      <div className="rounded-lg bg-muted/50 p-2.5">{totalSummary}</div>
      {batch && shared && shared.cents > 0 && <p className="wrap-anywhere text-xs">
        Shared expense {money(shared.cents)} · {shared.description}
      </p>}
      {error && <div role="alert" className="space-y-1 rounded-lg border border-destructive/40 p-2.5 text-xs text-destructive">
        <p>{affectedBill && `Bill ${affectedBill}: `}{error}</p>
        {errorSale && !uncertain && <Button size="sm" variant="outline" type="button" disabled={busy}
          onClick={() => void refreshBill(errorSale)}>Refresh bill balance</Button>}
      </div>}
      {drafts.map((draft, position) => {
        const previouslyReceived = multiplePayments ? drafts.slice(0, position).filter(row => row.sale.id === draft.sale.id)
          .reduce((sum, row) => sum + (collectionCents(row.entry.amount) ?? 0), 0) : 0;
        return <section key={draft.key} className="space-y-1 rounded-lg border p-2.5">
        <div className="flex flex-wrap items-start justify-between gap-1 text-xs">
          <strong>Bill {draft.sale.bill} · {draft.sale.customer}</strong>
          <span className="text-muted-foreground">{draft.entry.method === "CASH" ? "Cash" : "Bank transfer"}</span>
        </div>
        {multiplePayments && <p className="text-xs text-muted-foreground">{draft.entry.day} | {collectors.find(person => person.id === draft.entry.employeeId)?.fullName ?? "Collector unavailable"}</p>}
        <Allocation draft={draft} previouslyReceived={previouslyReceived} expanded={!batch || undefined} />
        {draft.entry.expense && (collectionCents(draft.entry.expense.amount) ?? 0) > 0 &&
          <p className="wrap-anywhere text-xs">Expense {money(collectionCents(draft.entry.expense.amount) ?? 0)} · {draft.entry.expense.description}</p>}
        {draft.entry.notes && <p className="break-words text-xs text-muted-foreground">{draft.entry.notes}</p>}
        {errorSale === draft.sale.id && <p className="text-xs text-destructive">Review this bill</p>}
      </section>;
      })}
    </ConfirmationDialog>
    <ConfirmationDialog compact open={clearOpen} title="Discard this entry?" description="The current entry fields will be cleared. Other batch payments will stay as entered."
      confirmLabel="Discard entry" onCancel={() => setClearOpen(false)} onConfirm={() => {
        setClearOpen(false); clearEntry(); requestAnimationFrame(() => input.current?.focus());
      }} />
  </section>;
}
