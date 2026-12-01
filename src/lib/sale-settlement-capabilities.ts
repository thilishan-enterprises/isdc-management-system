import type { SettlementApprovalState, SettlementBlock, SettlementCapability, SettlementOperation,
  SettlementRevisionDetails } from "./sale-settlement-details";

export function settlementCapability(reasons: SettlementBlock[], revision?: SettlementRevisionDetails | null,
  refundVersion: number | null = null): SettlementCapability {
  return { allowed: reasons.length === 0, reasons: [...new Set(reasons)], review: revision ? {
    revisionId: revision.id, version: revision.version, predecessorId: revision.predecessorId,
    predecessorVersion: revision.predecessorVersion, refundVersion,
  } : null };
}

export function settlementOperations(input: {
  admin: boolean; eligible: boolean; parentDraft: boolean; state: SettlementApprovalState;
  current: SettlementRevisionDetails | null; draft: SettlementRevisionDetails | null;
  refundHistoryBlocked: boolean; execution: boolean; accounting: boolean; hasCapacity: boolean;
  hasHistory: boolean; validLive: boolean; parentMatchesLive: boolean; incident?: boolean;
  settlementIncident?: boolean;
}): Record<SettlementOperation, SettlementCapability> {
  const { current, draft } = input;
  const role: SettlementBlock[] = input.admin ? [] : ["ROLE_RESTRICTED"];
  const lifecycle: SettlementBlock[] = input.eligible && input.parentDraft ? [] : ["INELIGIBLE_LIFECYCLE"];
  const approval: SettlementBlock[] = current ? [] : ["NO_CURRENT_APPROVAL"];
  const history: SettlementBlock[] = input.refundHistoryBlocked ? ["HISTORICAL_EVIDENCE"] : [];
  const accounting: SettlementBlock[] = current && !input.accounting ? ["ACCOUNTING_UNAVAILABLE"] : [];
  const reconciliation = (revision: SettlementRevisionDetails | null): SettlementBlock[] =>
    revision?.reconciliation === "STALE" ? ["STALE_FINANCIAL_EVIDENCE"] :
      revision?.reconciliation === "INVALID" ? ["INVALID_FINANCIAL_EVIDENCE"] : [];
  const initial: SettlementBlock[] = draft?.number === 1 ? [] : ["NO_INITIAL_DRAFT"];
  const initialEvidence: SettlementBlock[] = draft?.number === 1 && !["INITIALIZED", "PROPOSED"].includes(input.state)
    ? ["INVALID_FINANCIAL_EVIDENCE"] : [];
  const amendment = draft && draft.number > 1 ? draft : null;
  const amendmentLineage: SettlementBlock[] = amendment && (amendment.predecessorId !== current?.id || amendment.predecessorVersion !== current?.version)
    ? ["INVALID_FINANCIAL_EVIDENCE"] : [];
  const freeze: SettlementBlock[] = amendment ? ["OPEN_AMENDMENT"] : [];
  const amendmentChecks: SettlementBlock[] = [...role, ...lifecycle, ...approval, ...history, ...accounting,
    ...(input.incident ? ["REFUND_INCIDENT" as const] : []),
    ...(input.execution ? ["REFUND_EXECUTION" as const] : [])];
  const draftChecks: SettlementBlock[] = [...amendmentChecks, ...amendmentLineage,
    ...(amendment ? [] : ["NO_AMENDMENT_DRAFT" as const])];
  const ordinary: SettlementBlock[] = [...lifecycle, ...approval, ...history, ...accounting, ...freeze, ...reconciliation(current),
    ...(input.settlementIncident ? ["REFUND_INCIDENT" as const] : [])];
  const explicit: SettlementBlock[] = draft?.proposal ? [] : [draft && draft.version > 1 ? "INVALID_PROPOSAL" : "MISSING_EXPLICIT_PROPOSAL"];
  const invalidProposal: SettlementBlock[] = draft && !draft.proposal && draft.version > 1 ? ["INVALID_PROPOSAL"] : [];
  const unavailable = () => settlementCapability(["NOT_IMPLEMENTED"]);
  return {
    initialize: settlementCapability([...role, ...lifecycle,
      ...(input.state === "UNINITIALIZED" ? [] : input.hasHistory ? ["EXISTING_REVISION" as const] :
        input.state === "HISTORICAL" ? ["HISTORICAL_EVIDENCE" as const] :
          !input.validLive ? ["INVALID_FINANCIAL_EVIDENCE" as const] :
            !input.parentMatchesLive ? ["STALE_FINANCIAL_EVIDENCE" as const] : ["INVALID_FINANCIAL_EVIDENCE" as const])]),
    proposeInitial: settlementCapability([...role, ...lifecycle, ...initial, ...initialEvidence, ...reconciliation(draft), ...invalidProposal], draft),
    approveInitial: settlementCapability([...role, ...lifecycle, ...initial, ...initialEvidence, ...reconciliation(draft), ...explicit], draft),
    authorizeRecipient: settlementCapability([...role, ...ordinary], current),
    createRefundPlan: settlementCapability([...ordinary,
      ...(current && input.accounting && !input.hasCapacity ? ["NO_AVAILABLE_CAPACITY" as const] : [])], current),
    openAmendment: settlementCapability([...amendmentChecks, ...freeze,
      ...(!input.validLive ? ["INVALID_FINANCIAL_EVIDENCE" as const] : [])], current),
    proposeAmendment: settlementCapability([...draftChecks, ...reconciliation(amendment), ...invalidProposal], amendment),
    approveAmendment: settlementCapability([...draftChecks, ...reconciliation(amendment), ...explicit], amendment),
    discardAmendment: settlementCapability(draftChecks, amendment),
    executeRefund: unavailable(), confirmRefund: unavailable(), failRefund: unavailable(), reverseRefund: unavailable(),
    verifyBankDestination: unavailable(), finalizeCancellation: unavailable(), permanentlyDelete: unavailable(),
  };
}
