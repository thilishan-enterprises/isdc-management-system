"use client";

import { Dialog } from "@base-ui/react/dialog";
import { useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { useUnsavedChanges } from "@/hooks/use-unsaved-changes";
import { formatSettlementDate as date, formatSettlementMoney as money } from "@/lib/financial-settlement-format";
import { notify } from "@/lib/notify";
import type { SaleSettlementDetails, SettlementBlock, SettlementCapability, SettlementRefundDetails } from "@/lib/sale-settlement-details";

type Execution = NonNullable<SaleSettlementDetails["executionActions"]>;
type Plan = Execution["plans"][number];
type History = NonNullable<SaleSettlementDetails["executionHistory"]>;
type Attempt = History["attempts"][number];
type Incident = History["incidents"][number];

const operations = {
  CLAIM_REFUND_EXECUTION: "Initiate refund",
  APPROVE_REFUND_RETURN_EXCEPTION: "Approve one-attempt Returns exception",
  VERIFY_REFUND_DESTINATION: "Verify bank destination",
  CONFIRM_REFUND_DISBURSEMENT: "Confirm refund",
  MARK_REFUND_MOVEMENT_UNCERTAIN: "Record uncertain outcome",
  VERIFY_REFUND_NO_MOVEMENT: "Verify no money moved",
  CLOSE_FAILED_REFUND: "Close failed refund",
  OPEN_REFUND_INCIDENT: "Record incident",
  REVIEW_REFUND_INCIDENT: "Take incident review",
  RESOLVE_REFUND_INCIDENT: "Resolve with no movement",
  CLAIM_REFUND_RECOVERY: "Initiate recovery",
  MARK_REFUND_RECOVERY_UNCERTAIN: "Record uncertain recovery",
  VERIFY_REFUND_RECOVERY_FAILED: "Verify recovery failed",
  CONFIRM_REFUND_RECOVERY: "Confirm recovery",
  CLEAR_REFUND_RECOVERY: "Clear recovered capacity",
} as const;

type Operation = keyof typeof operations;
type Choice = {
  operation: Operation; capability?: SettlementCapability; attempt?: Attempt;
  incident?: Incident; reversalId?: string; retry?: boolean;
};

const reasons: Partial<Record<SettlementBlock, string>> = {
  EXECUTION_DISABLED: "Refund execution is disabled or new claims are paused.",
  RETURNS_EXCEPTION_REQUIRED: "Resolve outstanding Product Returns or approve a reviewed exception for the next attempt.",
  DESTINATION_VERIFICATION_REQUIRED: "Verify the bank destination for the next attempt.",
  REFERENCE_NAMESPACE_UNAVAILABLE: "No eligible reference register or bank account is configured.",
  REFUND_INCIDENT: "An unresolved incident restricts this refund. Review the incident to see supported actions.",
  OPEN_AMENDMENT: "A settlement amendment is open.",
  STALE_FINANCIAL_EVIDENCE: "Financial evidence changed. Refresh and review the current settlement.",
  INVALID_FINANCIAL_EVIDENCE: "The recorded financial evidence cannot be reconciled.",
  OLD_APPROVAL: "This refund belongs to an earlier approval.",
  HISTORICAL_EVIDENCE: "This historical record has no reviewed execution version.",
};
const label = (value: string) => value.toLowerCase().replaceAll("_", " ");
const field = "min-h-9 w-full min-w-0 rounded-md border bg-background px-2 py-1.5 text-sm focus-visible:outline-2 focus-visible:outline-ring";

export function RefundExecution({ details, refund, disabled, onRefresh }: {
  details: SaleSettlementDetails; refund: SettlementRefundDetails; disabled: boolean;
  onRefresh: (after: "saved" | "conflict") => Promise<void>;
}) {
  const execution = details.executionActions;
  const history = details.executionHistory;
  const plan = execution?.plans.find(row => row.refundId === refund.id);
  const [selection, setSelection] = useState<{ choice: Choice; trigger: HTMLButtonElement } | null>(null);
  if (!execution || !history || !plan) return null;
  const attempts = history.attempts.filter(row => row.refundId === refund.id);
  const recoveries = history.recoveries.filter(row => row.refundId === refund.id);
  const incidents = history.incidents.filter(row => row.refundId === refund.id);
  const needsReview = incidents.some(row => row.status !== "RESOLVED") || recoveries.some(row => row.cleared === false);
  const forward = attempts.find(row => row.id === plan.forwardAttemptId);
  const recovery = attempts.find(row => row.id === plan.recoveryAttemptId);
  const claimRelevant = refund.status === "PLANNED" || (refund.status === "INITIATED" && forward?.status === "VERIFIED_NO_MOVEMENT");

  const action = (choice: Choice, text: string = operations[choice.operation], primary = false) => (
    (!choice.capability || choice.capability.allowed) &&
    <Button type="button" size="sm" variant={primary ? "default" : "outline"} disabled={disabled || Boolean(selection)}
      className="max-w-full whitespace-normal"
      onClick={event => setSelection({ choice, trigger: event.currentTarget })}>{text}</Button>
  );
  const more = [
    { operation: "MARK_REFUND_MOVEMENT_UNCERTAIN", capability: forward?.status === "OPEN" ? plan.markUncertain : undefined, attempt: forward },
    { operation: "VERIFY_REFUND_NO_MOVEMENT", capability: plan.verifyNoMovement, attempt: forward },
    { operation: "CLOSE_FAILED_REFUND", capability: plan.close, attempt: forward },
    { operation: "MARK_REFUND_RECOVERY_UNCERTAIN", capability: recovery?.status === "OPEN" ? plan.markRecoveryUncertain : undefined, attempt: recovery },
    { operation: "VERIFY_REFUND_RECOVERY_FAILED", capability: plan.verifyRecoveryFailed, attempt: recovery },
    { operation: "OPEN_REFUND_INCIDENT", capability: plan.openIncident, attempt: forward },
  ] satisfies Choice[];

  return <section aria-label="Refund execution" className="mt-3 space-y-2 border-t pt-3">
    <div className="flex flex-wrap items-center gap-2">
      {action({ operation: "CLAIM_REFUND_EXECUTION", capability: plan.claim, attempt: forward, retry: Boolean(forward) },
        forward ? "Retry refund" : "Initiate refund", true)}
      {action({ operation: "CONFIRM_REFUND_DISBURSEMENT", capability: plan.confirm, attempt: forward }, "Confirm refund", true)}
      {action({ operation: "CONFIRM_REFUND_RECOVERY", capability: plan.confirmRecovery, attempt: recovery }, "Confirm recovery", true)}
      {!plan.returnExceptionId && action({ operation: "APPROVE_REFUND_RETURN_EXCEPTION", capability: plan.approveReturnException, attempt: forward })}
      {!plan.destinationVerificationId && action({ operation: "VERIFY_REFUND_DESTINATION", capability: plan.verifyDestination, attempt: forward })}
    </div>
    {claimRelevant && !plan.claim.allowed && <p className="text-xs text-muted-foreground">
      {plan.claim.reasons.map(reason => reasons[reason] ?? `Refund unavailable: ${label(reason)}.`).join(" ")}
    </p>}
    {forward?.status === "OPEN" && <p className="text-xs text-muted-foreground">
      {forward.method === "BANK_TRANSFER"
        ? "Make the bank transfer outside this application. Confirm after verifying the transfer and its reference."
        : "Hand the cash to the verified recipient. Confirm after you have evidence of the handover."}
    </p>}
    {(forward?.status === "UNCERTAIN" || recovery?.status === "UNCERTAIN") && <p role="status" className="text-xs text-amber-700 dark:text-amber-300">
      Movement is uncertain. Reconcile the evidence before making another payment or recovery.
    </p>}
    {(more.some(choice => choice.capability?.allowed) || plan.claimRecovery.allowed ||
      (plan.verifyDestination.allowed && plan.destinationVerificationId)) && <details
      ref={element => { if (element && (forward?.status === "UNCERTAIN" || recovery?.status === "UNCERTAIN")) element.open = true; }} className="text-sm">
      <summary className="cursor-pointer text-muted-foreground">Other refund actions</summary>
      <div className="mt-2 flex flex-wrap gap-2">
        {more.filter(choice => choice.capability?.allowed).map(choice =>
          <span key={choice.operation}>{action(choice)}</span>)}
        {action({ operation: "CLAIM_REFUND_RECOVERY", capability: plan.claimRecovery, attempt: recovery })}
        {recovery && action({ operation: "OPEN_REFUND_INCIDENT", capability: plan.openIncident, attempt: recovery }, "Record recovery incident")}
        {plan.destinationVerificationId && action({ operation: "VERIFY_REFUND_DESTINATION", capability: plan.verifyDestination, attempt: forward }, "Review a different bank destination")}
      </div>
    </details>}
    {(attempts.length > 0 || recoveries.length > 0 || incidents.length > 0) && <details
      ref={element => { if (needsReview && element) element.open = true; }} className="text-sm">
      <summary className="cursor-pointer font-medium">Execution, recovery and incident history</summary>
      <ul className="mt-2 divide-y rounded-md border">
        {attempts.map(attempt => <li key={attempt.id} className="break-words p-2">
          <strong>{attempt.direction === "FORWARD" ? "Refund" : "Recovery"} attempt {attempt.sequence}</strong>
          {" · "}{label(attempt.status)}{" · "}{money(attempt.amount)}{" · "}{label(attempt.method)}
          <p className="text-xs text-muted-foreground">{date(attempt.initiatedAt)} · {attempt.initiatedBy}
            {attempt.followUpDueAt && ` · Follow up ${date(attempt.followUpDueAt)}`}</p>
          {attempt.generatedReceipt && <p className="wrap-anywhere text-xs">Generated receipt {attempt.generatedReceipt}</p>}
          {attempt.maskedDestination && <p className="wrap-anywhere text-xs">Verified destination {attempt.maskedDestination}</p>}
        </li>)}
        {recoveries.map(record => {
          const clear = plan.recoveries.find(row => row.reversalId === record.id);
          return <li key={record.id} className="space-y-1 break-words p-2">
            <p>Recovered {money(record.amount)} · {record.cleared === null ? "Historical" : record.cleared ? "Cleared" : "Capacity held"} · {date(record.recordedAt)}</p>
            {clear && action({ operation: "CLEAR_REFUND_RECOVERY", capability: clear.clear,
              attempt: attempts.find(row => row.id === clear.attemptId), reversalId: record.id })}
          </li>;
        })}
        {incidents.map(incident => {
          const available = execution.incidents.find(row => row.id === incident.id);
          const attempt = attempts.find(row => row.id === incident.relatedAttemptId);
          return <li key={incident.id} className="space-y-1 break-words p-2">
            <p className="capitalize">{label(incident.kind)} · {label(incident.status)}</p>
            <p className="text-xs text-muted-foreground">Scope: {label(incident.blockScope)} · {incident.responsibleAdmin} · Follow up {date(incident.followUpDueAt)}</p>
            <div className="flex flex-wrap gap-2">
              {available?.review && action({ operation: "REVIEW_REFUND_INCIDENT", attempt, incident })}
              {available?.resolveNoMovement && action({ operation: "RESOLVE_REFUND_INCIDENT", attempt, incident })}
              {available?.reconcileOrdinaryMovement && action({ operation: attempt?.direction === "RECOVERY" ?
                "CONFIRM_REFUND_RECOVERY" : "CONFIRM_REFUND_DISBURSEMENT", attempt, incident }, "Reconcile confirmed movement")}
            </div>
          </li>;
        })}
      </ul>
    </details>}
    {selection && <ExecutionDialog {...selection} details={details} refund={refund} plan={plan} execution={execution}
      onClose={() => setSelection(null)} onRefresh={onRefresh} />}
  </section>;
}

function ExecutionDialog({ choice, trigger, details, refund, plan, execution, onClose, onRefresh }: {
  choice: Choice; trigger: HTMLButtonElement; details: SaleSettlementDetails; refund: SettlementRefundDetails;
  plan: Plan; execution: Execution; onClose: () => void; onRefresh: (after: "saved" | "conflict") => Promise<void>;
}) {
  const { operation, attempt, incident } = choice;
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState("");
  const [stale, setStale] = useState(false);
  const [frozen, setFrozen] = useState<string | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [method, setMethod] = useState("CASH");
  const [selectedNamespace, setSelectedNamespace] = useState("");
  const lock = useRef(false);
  const key = useRef("");
  useUnsavedChanges(dirty || busy || Boolean(frozen), { onDiscard: onClose });
  const destination = operation === "VERIFY_REFUND_DESTINATION";
  const namespaceSelection = destination || operation === "CLAIM_REFUND_RECOVERY";
  const payout = operation === "CONFIRM_REFUND_DISBURSEMENT";
  const receipt = operation === "CONFIRM_REFUND_RECOVERY";
  const confirmation = payout || receipt;
  const claim = operation === "CLAIM_REFUND_EXECUTION";
  const recoveryClaim = operation === "CLAIM_REFUND_RECOVERY";
  const openIncident = operation === "OPEN_REFUND_INCIDENT";
  const proofNamespace = payout ? plan.forwardProofNamespaceId : plan.recoveryProofNamespaceId;
  const cashPayout = payout && attempt?.method === "CASH";
  const requiresReference = Boolean(proofNamespace || (cashPayout && selectedNamespace));
  const revision = details.history.find(row => row.id === refund.approvedRevisionId);
  function close() {
    if (lock.current) return;
    if ((dirty || frozen) && !confirmDiscard) setConfirmDiscard(true);
    else onClose();
  }
  function evidenceFrom(form: FormData): Record<string, string | number | undefined> {
    const get = (name: string) => String(form.get(name) ?? "").trim();
    if (claim) return {
      ...(plan.returnExceptionId ? { returnExceptionId: plan.returnExceptionId } : {}),
      ...(plan.destinationVerificationId ? { destinationVerificationId: plan.destinationVerificationId } : {}),
    };
    const base = { evidenceLocator: get("evidenceLocator"), reason: get("reason") };
    const namespaceId = get("namespaceId");
    if (destination) return { namespaceId, evidenceLocator: base.evidenceLocator, beneficiaryDisplay: refund.recipientDisplay ?? "",
      destinationIdentityToken: get("destinationIdentityToken"), maskedDestination: get("maskedDestination"),
      verificationMethod: get("verificationMethod") };
    if (openIncident) return { evidenceLocator: base.evidenceLocator, kind: get("kind"), facts: get("reason"), blockScope: get("blockScope") };
    const incidentScope = incident ? { incidentId: incident.id, incidentVersion: incident.version } : {};
    if (confirmation) return { ...base, ...incidentScope, amount: attempt?.amount ?? refund.amount,
      movedAt: new Date(get("movedAt")).toISOString(),
      ...(payout ? { recipient: refund.recipientDisplay ?? "", handoverActorId: execution.reviewingAdminId } :
        { receivingActorId: execution.reviewingAdminId }),
      ...(proofNamespace || namespaceId ? { namespaceId: proofNamespace || namespaceId } : {}),
      ...(get("reference") ? { reference: get("reference") } : {}) };
    if (recoveryClaim) return { ...base, method, amount: get("amount"), ...(namespaceId ? { namespaceId } : {}) };
    if (choice.reversalId) return { ...base, reversalId: choice.reversalId };
    if (operation === "APPROVE_REFUND_RETURN_EXCEPTION") return { ...base, reviewDigest: details.executionReturnEvidence?.reviewDigest ?? "" };
    if (operation === "RESOLVE_REFUND_INCIDENT") return { ...base, ...incidentScope, resolution: "VERIFIED_NO_MOVEMENT" };
    return { ...base, ...incidentScope };
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (lock.current || stale || confirmDiscard || !revision || !refund.version) return;
    const evidence = frozen ? undefined : evidenceFrom(new FormData(event.currentTarget));
    key.current ||= crypto.randomUUID();
    const body = frozen ?? JSON.stringify({
      saleId: details.identity.saleId, cancellationId: details.identity.cancellationId, settlementId: details.identity.settlementId,
      approvedRevisionId: revision.id, expectedRevisionVersion: revision.version, refundId: refund.id,
      expectedRefundVersion: refund.version, attemptId: attempt?.id ?? null, expectedAttemptVersion: attempt?.version ?? null,
      idempotencyKey: key.current, command: { operation, evidence },
    });
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/sales/refund-execution", { method: "POST", headers: { "Content-Type": "application/json" }, body });
      const result = await response.json();
      if (response.ok && result.success) {
        setFrozen(null);
        setDirty(false);
        notify.success("Refund record updated");
        await onRefresh("saved");
        onClose();
      } else if (response.status === 409) {
        setStale(true);
        setError("The reviewed record changed or the evidence is already in use. Refresh and review before proceeding.");
        await onRefresh("conflict");
      } else if (response.status < 500) {
        setFrozen(null);
        key.current = "";
        setError(result.error ?? "Review the operation and evidence.");
      } else {
        throw new Error("Unconfirmed response");
      }
    } catch {
      setFrozen(body);
      setError("The application could not verify whether this record was saved. Do not repeat the money movement. Retry this same record or refresh and review the history.");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  const title = choice.retry ? "Retry refund" : operations[operation];
  return <Dialog.Root open onOpenChange={open => { if (!open) close(); }}>
    <Dialog.Portal>
      <Dialog.Backdrop className="fixed inset-0 z-50 bg-black/60" />
      <Dialog.Viewport className="fixed inset-0 z-50 grid place-items-center overflow-auto p-3">
        <Dialog.Popup finalFocus={() => trigger.isConnected ? trigger : document.querySelector<HTMLButtonElement>('[aria-label="Refresh financial data"]')}
          className="w-full max-w-lg min-w-0 overflow-hidden rounded-xl border bg-background shadow-lg">
          <form onSubmit={submit} onChange={() => setDirty(true)} className="flex max-h-[calc(100dvh-1.5rem)] min-h-0 flex-col">
            <header className="shrink-0 space-y-1 border-b p-3 sm:p-4">
              <Dialog.Title className="font-semibold">{title}</Dialog.Title>
              <Dialog.Description className="text-sm text-muted-foreground">
                {claim || recoveryClaim ? "This records an attempt. Actual money movement takes place outside the application." :
                  confirmation ? "Record movement only after independently checking the actual handover or transfer." :
                  "Review the recorded outcome and provide supporting evidence."}
              </Dialog.Description>
            </header>
            <div className="min-h-0 space-y-3 overflow-y-auto overscroll-contain p-3 text-sm sm:p-4">
              <div className="rounded-lg bg-muted/65 px-3 py-2.5">
                {recoveryClaim && <p className="text-xs text-muted-foreground">Original refund</p>}
                <strong className="text-lg tracking-tight tabular-nums">{money(recoveryClaim ? refund.amount : attempt?.amount ?? refund.amount)}</strong>
                <p className="break-words [overflow-wrap:anywhere]">{refund.recipientDisplay}</p>
                {((claim && plan.reviewedMaskedDestination) || (payout && attempt?.maskedDestination)) && <p className="wrap-anywhere text-xs">
                  Verified destination {claim ? plan.reviewedMaskedDestination : attempt?.maskedDestination}
                </p>}
              </div>
              {confirmDiscard && <p role="alert">Close this review and discard your edits? A submitted record may still have been saved. Review history before trying again.</p>}
              {error && <p role="alert" className="text-destructive">{error}</p>}
              <fieldset disabled={busy || Boolean(frozen) || confirmDiscard || stale} className="space-y-3">
                {(namespaceSelection || (cashPayout && !proofNamespace)) && <label className="block">
                  {destination || method === "BANK_TRANSFER" ? "Company bank account" : "Receipt register"}
                  <select className={field} name="namespaceId" value={selectedNamespace}
                    onChange={event => setSelectedNamespace(event.currentTarget.value)}
                    required={destination || (recoveryClaim && method === "BANK_TRANSFER")}>
                    <option value="">{destination || method === "BANK_TRANSFER" ? "Select a configured account" : "Generated reference"}</option>
                    {execution.namespaces.filter(row => row.kind === (destination || method === "BANK_TRANSFER" ? "BANK" : "PHYSICAL_CASH"))
                      .map(row => <option key={row.id} value={row.id}>{row.issuer}{row.maskedOrigin ? ` · ${row.maskedOrigin}` : ""}</option>)}
                  </select>
                </label>}
                {destination && <>
                  <label className="block">Protected destination token<input name="destinationIdentityToken" className={field} required pattern="dest_[A-Za-z0-9_\-]{8,150}" /></label>
                  <label className="block">Masked destination<input name="maskedDestination" className={field} required maxLength={80} placeholder="XXXX 1234" /></label>
                  <label className="block">Verification method<input name="verificationMethod" className={field} required maxLength={120} /></label>
                  <p className="text-xs text-muted-foreground">Use the approved protected token and a masked label. Enter only the beneficiary shown above.</p>
                </>}
                {recoveryClaim && <>
                  <label className="block">Recovery method<select className={field} value={method} onChange={event => {
                    setMethod(event.target.value);
                    setSelectedNamespace("");
                  }}>
                    <option value="CASH">Cash</option><option value="BANK_TRANSFER">Bank transfer</option>
                  </select></label>
                  <label className="block">Recovery amount<input className={field} name="amount" inputMode="decimal" required pattern="[0-9]{1,10}\.[0-9]{2}" placeholder="0.00" /></label>
                </>}
                {confirmation && <>
                  <label className="block">Actual movement date and time (local)<input className={field} name="movedAt" type="datetime-local" step="0.001" required /></label>
                  {requiresReference && <label className="block">Receipt or transfer reference
                    <input className={field} name="reference" maxLength={200} required />
                  </label>}
                  <label className="flex items-start gap-2"><input type="checkbox" required className="mt-1" />
                    I personally {payout ? "performed the handover or transfer" : "received the recovery"} shown above and verified the evidence.
                  </label>
                </>}
                {openIncident && <>
                  <label className="block">Incident type<select className={field} name="kind">
                    <option value="DISPUTED_MOVEMENT">Disputed movement</option><option value="INCORRECT_RECIPIENT">Incorrect recipient</option>
                    <option value="INCORRECT_DESTINATION">Incorrect destination</option><option value="UNEXPECTED_AMOUNT">Unexpected amount</option>
                    <option value="CONFLICTING_REFERENCE">Conflicting reference</option>
                  </select></label>
                  <label className="block">Restriction scope<select className={field} name="blockScope">
                    <option value="SETTLEMENT">Settlement</option><option value="REFUND">This refund (disputed movement only)</option>
                  </select></label>
                </>}
                {operation === "APPROVE_REFUND_RETURN_EXCEPTION" && <p>{details.executionReturnEvidence?.affectedItemCount} affected item(s). This approval covers the reviewed Returns evidence for one attempt.</p>}
                {!claim && <label className="block">Protected evidence reference<input className={field} name="evidenceLocator" required maxLength={200} />
                  <span className="text-xs text-muted-foreground">Use an internal evidence ID. Keep full account numbers and private documents out of this form.</span>
                </label>}
                {!claim && !destination && <label className="block">{openIncident ? "Observed facts" : "Reason"}
                  <textarea className={field} name="reason" required maxLength={2000} rows={2} />
                </label>}
              </fieldset>
            </div>
            <footer className="flex shrink-0 flex-wrap justify-end gap-2 border-t bg-muted/30 p-3 sm:p-4">
              {confirmDiscard ? <>
                <Button type="button" variant="outline" onClick={() => setConfirmDiscard(false)}>Keep reviewing</Button>
                <Button type="button" onClick={onClose}>Discard and close</Button>
              </> : <>
                <Button type="button" variant="outline" disabled={busy} onClick={close}>{stale ? "Close" : "Cancel"}</Button>
                <Button type="submit" disabled={busy || stale}>{busy ? "Saving…" : frozen ? "Retry same record" : title}</Button>
              </>}
            </footer>
          </form>
        </Dialog.Popup>
      </Dialog.Viewport>
    </Dialog.Portal>
  </Dialog.Root>;
}
