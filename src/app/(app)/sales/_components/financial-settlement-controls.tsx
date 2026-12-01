"use client";

import { Dialog } from "@base-ui/react/dialog";
import { useCallback, useId, useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useUnsavedChanges } from "@/hooks/use-unsaved-changes";
import { notify } from "@/lib/notify";
import { formatSettlementMoney as money, reconciliationLabel, retentionEvidence } from "@/lib/financial-settlement-format";
import { amendmentReasonLimit, refundIntent, refundTerms, retentionReasonLimit, retentionReferenceLimit,
  validateRetention, type RefundFields, type RefundOperation } from "@/lib/financial-settlement-form";
import type { SaleSettlementDetails, SettlementBlock, SettlementRefundDetails } from "@/lib/sale-settlement-details";
import { RefundFieldsForm } from "./financial-refund-fields";
import { authorizeSaleRefundRecipient, createSaleRefundPlan, replaceSaleRefundPlan, withdrawSaleRefundPlan } from "../refund-actions";
import {
  initializeSaleSettlement, proposeSaleSettlement, approveSaleSettlement, openSaleSettlementAmendment,
  proposeSaleSettlementAmendment, approveSaleSettlementAmendment, discardSaleSettlementAmendment,
} from "../settlement-actions";

const operations = {
  initialize: { label: "Prepare refund calculation", confirm: "Initialize draft", success: "Financial settlement initialized", action: initializeSaleSettlement,
    description: "Capture the live financial evidence and create the initial draft. Approval, refunds, money transfers, and cancellation completion are separate steps." },
  proposeInitial: { label: "Set amount to keep", confirm: "Save proposal", success: "Retention proposal saved", action: proposeSaleSettlement,
    description: "Save the proposed retention for this draft. Approval is a separate step." },
  approveInitial: { label: "Approve Settlement", confirm: "Approve settlement", success: "Financial settlement approved", action: approveSaleSettlement,
    description: "Approve the persisted proposal shown below. Approval establishes the financial terms. Money transfers and cancellation completion are separate steps." },
  openAmendment: { label: "Request settlement change", confirm: "Create amendment draft", success: "Amendment opened", action: openSaleSettlementAmendment,
    description: "Create an amendment draft. The existing approval, refund plans, and reservations remain in effect. New ordinary refund changes are blocked while the draft is open." },
  proposeAmendment: { label: "Propose Terms", confirm: "Save amendment proposal", success: "Amendment proposal saved", action: proposeSaleSettlementAmendment,
    description: "Save proposed terms for the amendment. The current approval and its reservations remain in effect." },
  approveAmendment: { label: "Approve Amendment", confirm: "Approve amendment", success: "Amendment approved", action: approveSaleSettlementAmendment,
    description: "Replace the current approval with the persisted amendment. Eligible unused refund plans under the previous approval will be superseded and their reservations released. History is preserved. No replacement plans are created, no money is transferred, and cancellation remains open." },
  discardAmendment: { label: "Discard Amendment", confirm: "Discard draft", success: "Amendment discarded", action: discardSaleSettlementAmendment,
    description: "Mark this draft as discarded. The current approval and reservations remain in effect, and the draft evidence remains in revision history." },
  createRefundPlan: { label: "Create Refund Plan", confirm: "Create Refund Plan", success: "Refund plan created", action: createSaleRefundPlan,
    description: "Reserve an amount against the approved refund obligation. Creating a refund plan does not transfer money." },
  authorizeRecipient: { label: "Authorize Alternative Recipient", confirm: "Authorize recipient", success: "Alternative recipient authorized", action: authorizeSaleRefundRecipient,
    description: "This authorization applies only to the specified refund intent. It does not reserve money or create a refund plan." },
  withdrawRefund: { label: "Withdraw Refund Plan", confirm: "Withdraw Plan", success: "Refund plan withdrawn", action: withdrawSaleRefundPlan,
    description: "Withdraw this unused plan and release its reservation. The original plan and approved settlement remain in history. No money is transferred." },
  replaceRefund: { label: "Replace Refund Plan", confirm: "Replace Plan", success: "Refund plan replaced", action: replaceSaleRefundPlan,
    description: "Supersede the original plan and reserve the replacement in one operation. The original terms remain in history. No money is transferred." },
} as const;
export type FinancialOperation = Exclude<keyof typeof operations, RefundOperation>;

function isRefundOperation(operation: FinancialOperation | RefundOperation): operation is RefundOperation {
  return operation === "createRefundPlan" || operation === "authorizeRecipient" || operation === "withdrawRefund" || operation === "replaceRefund";
}

const blockerCopy: Partial<Record<SettlementBlock, string>> = {
  MISSING_EXPLICIT_PROPOSAL: "Save an explicit proposal first.",
  STALE_FINANCIAL_EVIDENCE: "Live financial evidence changed and requires review.",
  INVALID_FINANCIAL_EVIDENCE: "Financial evidence could not be verified.",
  INVALID_PROPOSAL: "The persisted proposal could not be verified.",
  REFUND_EXECUTION: "Refund execution history prevents this change.",
  OPEN_AMENDMENT: "An amendment is already open.",
  HISTORICAL_EVIDENCE: "Historical evidence prevents this change.",
  ACCOUNTING_UNAVAILABLE: "Refund accounting is unavailable.",
  INELIGIBLE_LIFECYCLE: "The current cancellation state prevents this change.",
  EXISTING_REVISION: "A financial revision already exists.",
  NO_CURRENT_APPROVAL: "A current financial approval is required.",
};
const reviewFailures = new Set([
  "VERSION_CONFLICT", "APPROVED_VERSION_CONFLICT", "STALE_FINANCIAL_EVIDENCE", "INVALID_FINANCIAL_EVIDENCE",
  "INVALID_PROPOSAL", "PROPOSAL_REQUIRED", "OPEN_AMENDMENT", "EXISTING_REVISION", "INELIGIBLE", "STALE_PARENT",
  "HISTORICAL_EVIDENCE", "REFUND_EXECUTION", "NO_CURRENT_APPROVAL", "NOT_FOUND", "FORBIDDEN", "IDEMPOTENCY_CONFLICT",
  "REFUND_VERSION_CONFLICT", "REFUND_INELIGIBLE", "INSUFFICIENT_CAPACITY", "INVALID_AUTHORIZATION", "AUTHORIZATION_CONSUMED",
  "INTENT_CONFLICT",
]);

export function FinancialActionButtons({ details, choices, disabled, onSelect }: {
  details: SaleSettlementDetails; choices: FinancialOperation[]; disabled: boolean;
  onSelect: (operation: FinancialOperation, trigger: HTMLButtonElement) => void;
}) {
  if (details.role !== "ADMIN") return null;
  return <div className="flex flex-wrap items-start gap-2">
    {choices.map(name => {
      const capability = details.capabilities.operations[name];
      return capability.allowed ? <Button key={name} type="button" size="sm" disabled={disabled}
        variant={name === "discardAmendment" ? "outline" : "default"}
        onClick={event => onSelect(name, event.currentTarget)}>{operations[name].label}</Button>
        : <p key={name} className="rounded-md bg-muted px-2 py-1.5 text-xs text-muted-foreground">
          {operations[name].label} · {capability.reasons.map(reason => blockerCopy[reason]).find(Boolean) ?? "Unavailable in the current financial state."}
        </p>;
    })}
  </div>;
}

function Summary({ title, rows }: { title: string; rows: Array<[string, string | number | null | undefined]> }) {
  return <section className="min-w-0 rounded-lg border bg-muted/25 p-3">
    <h3 className="mb-2 text-sm font-semibold">{title}</h3>
    <dl className="grid grid-cols-2 gap-2">
      {rows.map(([label, value]) => <div className="min-w-0" key={label}>
        <dt className="text-xs text-muted-foreground">{label}</dt><dd className="break-words text-sm tabular-nums">{value ?? "Unavailable"}</dd>
      </div>)}
    </dl>
  </section>;
}

export function FinancialActionDialog({ operation, details, target, trigger, fallbackFocus, onClose, onRefresh }: {
  operation: FinancialOperation | RefundOperation; details: SaleSettlementDetails; target?: SettlementRefundDetails; trigger: HTMLButtonElement;
  fallbackFocus: () => HTMLElement | null; onClose: () => void;
  onRefresh: (after: "saved" | "conflict") => Promise<void>;
}) {
  const config = operations[operation];
  const review = (operation === "withdrawRefund" ? target?.canWithdraw : operation === "replaceRefund" ? target?.canReplace :
    details.capabilities.operations[operation])?.review;
  const draft = details.openDraft;
  const current = details.currentApproval;
  const proposal = draft?.proposal;
  const priorPlans = operation === "approveAmendment" && current
    ? details.refundPlans.filter(refund => refund.approvedRevisionId === current.id && refund.status === "PLANNED" && refund.reserved)
    : [];
  const editingProposal = operation === "proposeInitial" || operation === "proposeAmendment";
  const approving = operation === "approveInitial" || operation === "approveAmendment";
  const reasonRequired = operation === "openAmendment" || operation === "discardAmendment";
  const original = { amount: proposal?.retained ?? "", reason: proposal?.reason ?? "", reference: proposal?.supportingReference ?? "" };
  const [fields, setFields] = useState(original);
  const [reason, setReason] = useState("");
  const refundOriginal: RefundFields = { amount: target?.amount ?? "", method: target?.method === "BANK_TRANSFER" ? "BANK_TRANSFER" : "CASH",
    purpose: "", recipient: "original", reason: "", name: "" };
  const [refundFields, setRefundFields] = useState(refundOriginal);
  const refund = isRefundOperation(operation) ? refundTerms(details, operation, target, refundFields) : null;
  const [attempted, setAttempted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [conflicted, setConflicted] = useState(false);
  const [discard, setDiscard] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const id = useId();
  const active = useRef(false);
  const intent = useRef<{ key: string; payload: object; planIntentId?: string } | null>(null);
  const popup = useRef<HTMLDivElement>(null);
  const dirty = refund ? JSON.stringify(refundFields) !== JSON.stringify(refundOriginal) :
    editingProposal ? Object.keys(fields).some(key => fields[key as keyof typeof fields] !== original[key as keyof typeof fields]) : Boolean(reason.trim());
  const discardOnNavigation = useCallback(() => {
    if (active.current || uncertain) throw new Error("Financial submission requires resolution.");
    onClose();
  }, [onClose, uncertain]);
  useUnsavedChanges(dirty || busy || uncertain, { onDiscard: discardOnNavigation });

  const retention = validateRetention(fields, draft?.captured.gross ?? "");
  const reasonError = reasonRequired && (!reason.trim() || reason.trim().length > amendmentReasonLimit || reason.includes("\0"))
    ? "Enter a valid reason of up to 2,000 characters." : null;
  const proposalError = attempted ? retention.errors : {};
  function requestClose() {
    if (active.current || uncertain) return;
    if (discard) setDiscard(false);
    else if (dirty) setDiscard(true);
    else onClose();
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (active.current) return;
    if (discard) { onClose(); return; }
    if (conflicted) return;
    setAttempted(true);
    if ((refund && Object.keys(refund.errors).length) || (editingProposal && !retention.proposal) || reasonError ||
        (operation !== "initialize" && !review) || (approving && !proposal)) {
      requestAnimationFrame(() => popup.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
      return;
    }
    const { saleId, cancellationId, settlementId } = details.identity;
    const scope = { saleId, cancellationId, settlementId };
    const revision = { revisionId: review?.revisionId, expectedVersion: review?.version };
    const predecessor = { currentApprovedRevisionId: review?.predecessorId, expectedApprovedRevisionVersion: review?.predecessorVersion };
    const inputs = {
      initialize: { expectedVersion: null },
      proposeInitial: { ...revision, ...retention.proposal },
      approveInitial: revision,
      openAmendment: { currentApprovedRevisionId: review?.revisionId, expectedApprovedRevisionVersion: review?.version, amendmentReason: reason.trim() },
      proposeAmendment: { ...revision, ...predecessor, ...retention.proposal },
      approveAmendment: { ...revision, ...predecessor },
      discardAmendment: { ...revision, ...predecessor, discardReason: reason.trim() },
    };
    const candidate = isRefundOperation(operation) ? {
      ...scope, approvedRevisionId: review?.revisionId, expectedRevisionVersion: review?.version,
      ...(target ? { refundId: target.id, expectedRefundVersion: review?.refundVersion } : {}),
      ...refund?.payload,
    } : { ...scope, ...inputs[operation] };
    const submitted = intent.current = refundIntent(intent.current, candidate, operation === "authorizeRecipient", () => crypto.randomUUID());
    active.current = true;
    setBusy(true);
    setMessage(null);
    try {
      const result = await config.action({ ...submitted.payload, idempotencyKey: submitted.key,
        ...(submitted.planIntentId ? { planIntentId: submitted.planIntentId } : {}) }).catch(() => null);
      if (!result || (!result.success && result.code === "UNAVAILABLE")) {
        setUncertain(true);
        setMessage("The outcome is uncertain. Retry this exact submission to check it safely.");
      } else if (result.success) {
        setUncertain(false);
        notify.success(config.success);
        await onRefresh("saved");
        onClose();
      } else {
        setUncertain(false);
        if (reviewFailures.has(result.code)) {
          setConflicted(true);
          setMessage(`${result.error} Close this review and check the refreshed financial state before submitting again.`);
          await onRefresh("conflict");
        } else {
          setMessage(result.error);
        }
      }
    } finally {
      active.current = false;
      setBusy(false);
    }
  }

  const title = discard ? "Discard unsaved changes?" : config.label;
  return <Dialog.Root open onOpenChange={open => { if (!open) requestClose(); }}>
    <Dialog.Portal>
      <Dialog.Backdrop className="fixed inset-0 z-50 bg-black/60" />
      <Dialog.Viewport className="fixed inset-0 z-50 grid place-items-center overflow-y-auto p-3 sm:p-5">
        <Dialog.Popup ref={popup} finalFocus={() => trigger.isConnected && !trigger.disabled ? trigger : fallbackFocus()}
          className="max-h-[calc(100dvh-1.5rem)] w-full max-w-xl overflow-hidden rounded-xl border bg-background shadow-lg outline-none sm:max-h-[calc(100dvh-2.5rem)]">
          <form className="flex max-h-[calc(100dvh-1.5rem-2px)] flex-col sm:max-h-[calc(100dvh-2.5rem-2px)]" noValidate onSubmit={submit}>
            <div className="shrink-0 space-y-1 border-b p-4">
              <Dialog.Title className="text-base font-semibold">{title}</Dialog.Title>
              <Dialog.Description className="text-sm text-muted-foreground">{discard
                ? "Discard your edits to close this review. You can also return to the form and keep them." : config.description}</Dialog.Description>
            </div>
            {!discard && <div className="min-h-0 space-y-3 overflow-y-auto overscroll-contain p-4">
              {isRefundOperation(operation) && <RefundFieldsForm operation={operation} details={details} target={target} fields={refundFields}
                onChange={setRefundFields} attempted={attempted} disabled={busy || uncertain || conflicted} id={id} />}
              {operation === "initialize" && <Summary title="Live evidence" rows={[
                ["Advance", money(details.original.live?.advance)], ["Posted collections", money(details.original.live?.posted)], ["Total money received", money(details.original.live?.gross)],
              ]} />}
              {current?.approval && operation.endsWith("Amendment") && <Summary title={`Current approval · Revision ${current.number}`} rows={[
                ["Approved gross", money(current.approval.gross)], ["Approved retention", money(current.approval.retained)],
                ["Approved refund obligation", money(current.approval.obligation)],
                ...(operation === "approveAmendment" ? [["Outstanding reservations", money(details.refunds?.reserved)] as [string, string]] : []),
              ]} />}
              {draft && (editingProposal || approving || operation === "discardAmendment") && <Summary title={`Draft · Revision ${draft.number}`} rows={[
                ["Captured gross", money(draft.captured.gross)], ["Reconciliation", reconciliationLabel(draft.reconciliation)],
                ["Reviewed draft version", review?.version],
                ...(draft.amendment ? [["Amendment reason", draft.amendment.reason] as [string, string]] : []),
                ...(proposal ? [
                  ["Persisted proposed retention", money(proposal.retained)], ["Persisted proposed refund obligation", money(proposal.obligation)],
                  ["Retention reason", retentionEvidence(proposal.retained, proposal.reason)], ["Supporting reference", retentionEvidence(proposal.retained, proposal.supportingReference)], ["Reviewed proposal version", proposal.reviewedVersion],
                ] as Array<[string, string | number | null]> : []),
              ]} />}
              {priorPlans.length > 0 && <div className="rounded-lg border p-3">
                <h3 className="text-sm font-medium">Reserved plans under the previous approval</h3>
                <ul className="mt-1 space-y-1 text-sm text-muted-foreground">
                  {priorPlans.map(plan => <li key={plan.id}>{money(plan.amount)} · {plan.method === "CASH" ? "Cash" : "Bank transfer"}</li>)}
                </ul>
              </div>}
              {editingProposal && <div className="space-y-2">
                <Label htmlFor={`${id}-amount`}>Amount business will keep (LKR)</Label>
                <Input id={`${id}-amount`} inputMode="decimal" aria-required="true" value={fields.amount}
                  disabled={busy || uncertain || conflicted} aria-invalid={Boolean(proposalError.amount)} aria-describedby={proposalError.amount ? `${id}-amount-error` : undefined}
                  onChange={event => setFields({ ...fields, amount: event.target.value })} />
                {proposalError.amount && <p id={`${id}-amount-error`} className="text-xs text-destructive">{proposalError.amount}</p>}
                <p className="text-xs text-muted-foreground">Proposed refund obligation preview · {money(retention.obligation)}</p>
                <p className="text-xs text-muted-foreground">A retention reason and supporting reference are required when the retained amount is greater than zero.</p>
                <Label htmlFor={`${id}-reason`}>Retention reason</Label>
                <textarea id={`${id}-reason`} className="min-h-16 w-full rounded-lg border bg-background px-3 py-2 text-sm focus-visible:ring-2 focus-visible:ring-ring"
                  maxLength={retentionReasonLimit} aria-required={retention.requiresEvidence} value={fields.reason} disabled={busy || uncertain || conflicted}
                  aria-invalid={Boolean(proposalError.reason)} aria-describedby={proposalError.reason ? `${id}-reason-error` : undefined}
                  onChange={event => setFields({ ...fields, reason: event.target.value })} />
                {proposalError.reason && <p id={`${id}-reason-error`} className="text-xs text-destructive">{proposalError.reason}</p>}
                <Label htmlFor={`${id}-reference`}>Supporting reference</Label>
                <Input id={`${id}-reference`} value={fields.reference} maxLength={retentionReferenceLimit} aria-required={retention.requiresEvidence} disabled={busy || uncertain || conflicted}
                  aria-invalid={Boolean(proposalError.reference)} aria-describedby={proposalError.reference ? `${id}-reference-error` : undefined}
                  onChange={event => setFields({ ...fields, reference: event.target.value })} />
                {proposalError.reference && <p id={`${id}-reference-error`} className="text-xs text-destructive">{proposalError.reference}</p>}
              </div>}
              {reasonRequired && <div className="space-y-2">
                <Label htmlFor={`${id}-operation-reason`}>{operation === "openAmendment" ? "Amendment reason" : "Discard reason"}</Label>
                <textarea id={`${id}-operation-reason`} className="min-h-20 w-full rounded-lg border bg-background px-3 py-2 text-sm focus-visible:ring-2 focus-visible:ring-ring"
                  maxLength={amendmentReasonLimit} aria-required="true" value={reason} disabled={busy || uncertain || conflicted}
                  aria-invalid={Boolean(attempted && reasonError)} aria-describedby={attempted && reasonError ? `${id}-operation-error` : undefined}
                  onChange={event => setReason(event.target.value)} />
                {attempted && reasonError && <p id={`${id}-operation-error`} className="text-xs text-destructive">{reasonError}</p>}
              </div>}
              {message && <p role="alert" className="rounded-md border border-destructive/30 p-2 text-sm text-destructive">{message}</p>}
            </div>}
            <div className="flex shrink-0 flex-wrap justify-end gap-2 border-t bg-muted/30 p-4">
              {busy && <span role="status" className="sr-only">Submitting financial operation</span>}
              <Button type="button" size="sm" variant="outline" disabled={busy || uncertain} onClick={requestClose}>
                {discard ? "Keep editing" : "Cancel"}
              </Button>
              <Button type="submit" size="sm" variant={operation === "discardAmendment" || operation === "withdrawRefund" || discard ? "destructive" : "default"}
                disabled={busy || (conflicted && !discard)}>
                {busy ? "Please wait…" : discard ? "Discard changes" : uncertain ? "Retry same submission" : config.confirm}
              </Button>
            </div>
          </form>
        </Dialog.Popup>
      </Dialog.Viewport>
    </Dialog.Portal>
  </Dialog.Root>;
}
