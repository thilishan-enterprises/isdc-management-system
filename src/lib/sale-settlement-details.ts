import type { SaleStatus, SaleCancellationStatus, SaleSettlementStatus, SaleSettlementRevisionStatus } from "@/generated/prisma/enums";

import type { SaleRefundMethod, SaleRefundRecipientBasis, SaleRefundStatus } from "@/generated/prisma/enums";
import type {
  RefundMovementAttemptStatus, RefundMovementDirection, RefundMovementIncidentKind,
  RefundMovementIncidentScope, RefundMovementIncidentStatus,
} from "@/generated/prisma/enums";

export type SettlementReconciliation = "MATCH" | "STALE" | "INVALID" | "NOT_APPLICABLE";
export type SettlementApprovalState = "UNINITIALIZED" | "INITIALIZED" | "PROPOSED" | "APPROVED" | "HISTORICAL" | "INCONSISTENT";
export type SettlementWarning = "INVALID_LIVE_EVIDENCE" | "INVALID_CAPTURE" | "STALE_CAPTURE" |
  "INVALID_PROPOSAL" | "INVALID_APPROVAL" | "INVALID_REFUNDS" | "HISTORICAL_UNVERSIONED" | "UNSUPPORTED_REVISION_STATE" |
  "HISTORICAL_REFUNDS" | "UNSUPPORTED_RECIPIENT" | "INCOMPLETE_PRODUCT_RETURNS" | "MISSING_INVENTORY_PROVENANCE";

export type SettlementAmounts = { advance: string; posted: string; gross: string };
export type SettlementProposalDetails = {
  retained: string; reason: string | null; supportingReference: string | null;
  obligation: string; actor: string; at: string; reviewedVersion: number;
};
export type SettlementApprovalDetails = SettlementProposalDetails & {
  gross: string; revisionNumber: number; version: number; proposedBy: string; proposedAt: string;
};
export type SettlementRefundSummary = {
  disbursed: string; reversed: string; netRefunded: string; reserved: string;
  remaining: string; unreserved: string; unclearedRecovery: string; operationalAvailable: string;
};
export type SettlementRevisionDetails = {
  id: string; number: number; predecessorId: string | null;
  predecessorVersion: number | null;
  status: SaleSettlementRevisionStatus; version: number; currentApproved: boolean;
  captured: SettlementAmounts; capturedBy: string; capturedAt: string;
  reconciliation: SettlementReconciliation;
  proposal: SettlementProposalDetails | null; approval: SettlementApprovalDetails | null;
  amendment: { reason: string; actor: string; at: string } | null;
  discard: { reason: string; actor: string; at: string } | null;
};
export type SettlementReturnSummary = {
  sold: number; resolved: number; unresolved: number; customerRetained: number;
  draftPlanned: number; plannedReturn: number; received: number; inspected: number; nonRestockable: number;
  restockable: number; restored: number; outstandingRestoration: number; missingIssueProvenance: number; ready: boolean;
};
export type SettlementBlock = "ROLE_RESTRICTED" | "INELIGIBLE_LIFECYCLE" | "NO_CURRENT_APPROVAL" |
  "MISSING_EXPLICIT_PROPOSAL" | "INVALID_PROPOSAL" | "NO_INITIAL_DRAFT" | "NO_AMENDMENT_DRAFT" | "EXISTING_REVISION" |
  "STALE_FINANCIAL_EVIDENCE" | "INVALID_FINANCIAL_EVIDENCE" | "HISTORICAL_EVIDENCE" | "OPEN_AMENDMENT" |
  "REFUND_EXECUTION" | "REFUND_INELIGIBLE" | "OLD_APPROVAL" | "AUTHORIZATION_CONSUMED" |
  "REFUND_INCIDENT" | "EXECUTION_DISABLED" | "RETURNS_EXCEPTION_REQUIRED" | "DESTINATION_VERIFICATION_REQUIRED" |
  "REFERENCE_NAMESPACE_UNAVAILABLE" | "MOVEMENT_STATE_MISMATCH" |
  "NO_AVAILABLE_CAPACITY" | "ACCOUNTING_UNAVAILABLE" | "INVALID_AUTHORIZATION" | "NOT_IMPLEMENTED";
export type SettlementCapability = { allowed: boolean; reasons: SettlementBlock[]; review: {
  revisionId: string; version: number; predecessorId: string | null; predecessorVersion: number | null; refundVersion: number | null;
} | null };
export type SettlementOperation = "initialize" | "proposeInitial" | "approveInitial" | "authorizeRecipient" |
  "createRefundPlan" | "openAmendment" | "proposeAmendment" | "approveAmendment" | "discardAmendment" |
  "executeRefund" | "confirmRefund" | "failRefund" | "reverseRefund" | "verifyBankDestination" | "finalizeCancellation" | "permanentlyDelete";
export type SettlementRefundDetails = {
  id: string; approvedRevisionId: string | null; approvedRevisionNumber: number | null; version: number | null;
  status: SaleRefundStatus; amount: string; method: SaleRefundMethod; purpose: string | null;
  recipientBasis: SaleRefundRecipientBasis | null; recipientDisplay: string | null;
  plannedBy: string; plannedAt: string; terminalBy: string | null; terminalAt: string | null; terminalReason: string | null;
  replacesRefundId: string | null; successorRefundId: string | null; supersededByRevisionId: string | null;
  supersededByRevisionNumber: number | null; recipientAuthorizationId: string | null; historical: boolean; reserved: boolean | null;
  canWithdraw: SettlementCapability; canReplace: SettlementCapability; maximumReplacementAmount: string | null;
};
export type SettlementRecipientAuthorization = {
  id: string; settlementId: string; approvedRevisionId: string; amount: string; method: SaleRefundMethod;
  recipientDisplay: string; reason: string; authorizedBy: string; authorizedAt: string; consumingRefundId: string | null;
  consumed: boolean; currentApproval: boolean; planIntentId: string | null; useForNewPlan: SettlementCapability;
  useForReplacement: SettlementCapability;
};
export type SettlementCapabilities = {
  canViewFinancialSettlement: true;
  canInitializeFinancialRevision: boolean;
  canProposeFinancialRetention: boolean;
  canApproveFinancialSettlement: boolean;
  canAmendSettlement: boolean; canPrepareRefundPlan: boolean; canWithdrawRefundPlan: boolean;
  canExecuteRefund: boolean; canConfirmRefund: boolean; canReverseRefund: boolean; canFinalizeCancellation: boolean;
  operations: Record<SettlementOperation, SettlementCapability>;
};
export type SaleSettlementDetails = {
  completion: {
    blocks: string[]; digest: string | null;
    completed: { actor: string; at: string; auditId: string | null } | null;
    observations: Array<{ id: string; actor: string; at: string; movement: "PAYOUT" | "RECOVERY" | "UNCONFIRMED"; amount: string | null }>;
  };
  executionReturnEvidence: { resolved: boolean; affectedItemCount: number; reviewDigest: string } | null;
  executionActions: {
    reviewingAdminId: string;
    namespaces: Array<{ id: string; kind: "PHYSICAL_CASH" | "BANK"; issuer: string; maskedOrigin: string | null }>;
    plans: Array<{
      refundId: string; forwardAttemptId: string | null; forwardAttemptVersion: number | null;
      recoveryAttemptId: string | null; recoveryAttemptVersion: number | null;
      returnExceptionId: string | null; destinationVerificationId: string | null;
      reviewedNamespaceId: string | null; reviewedMaskedDestination: string | null;
      forwardProofNamespaceId: string | null; recoveryProofNamespaceId: string | null;
      claim: SettlementCapability; approveReturnException: SettlementCapability; verifyDestination: SettlementCapability;
      confirm: SettlementCapability; markUncertain: SettlementCapability; verifyNoMovement: SettlementCapability;
      close: SettlementCapability; openIncident: SettlementCapability; claimRecovery: SettlementCapability;
      markRecoveryUncertain: SettlementCapability; verifyRecoveryFailed: SettlementCapability; confirmRecovery: SettlementCapability;
      recoveries: Array<{ reversalId: string; attemptId: string; attemptVersion: number; clear: SettlementCapability }>;
    }>;
    incidents: Array<{ id: string; review: boolean; resolveNoMovement: boolean; reconcileOrdinaryMovement: boolean }>;
  } | null;
  executionHistory: {
    attempts: Array<{
      id: string; refundId: string; approvedRevisionId: string; direction: RefundMovementDirection; sequence: number;
      version: number; status: RefundMovementAttemptStatus; amount: string; method: SaleRefundMethod;
      initiatedBy: string; responsibleAdmin: string; initiatedAt: string; followUpDueAt: string | null;
      maskedDestination: string | null; generatedReceipt: string | null;
    }>;
    incidents: Array<{
      id: string; refundId: string; relatedAttemptId: string | null; kind: RefundMovementIncidentKind; version: number;
      status: RefundMovementIncidentStatus; blockScope: RefundMovementIncidentScope; responsibleAdmin: string; followUpDueAt: string;
    }>;
    recoveries: Array<{ id: string; refundId: string; attemptId: string | null; amount: string; recordedAt: string; cleared: boolean | null }>;
  } | null;
  originalRefundRecipient: { recipient: string; recipientBasis: "SALE_CUSTOMER_SNAPSHOT" | "LINKED_CUSTOMER_CURRENT" } | null;
  identity: {
    saleId: string; billNumber: string; cancellationId: string; settlementId: string;
    saleStatus: SaleStatus; cancellationStatus: SaleCancellationStatus; settlementStatus: SaleSettlementStatus;
    draftRevisionId: string | null; approvedRevisionId: string | null; approvalState: SettlementApprovalState;
  };
  role: "ADMIN" | "STAFF";
  original: { saleTotal: string; advance: string; live: SettlementAmounts | null };
  proposal: SettlementProposalDetails | null;
  approval: SettlementApprovalDetails | null;
  refunds: SettlementRefundSummary | null;
  reconciliation: SettlementReconciliation;
  history: SettlementRevisionDetails[];
  currentApproval: SettlementRevisionDetails | null;
  openDraft: SettlementRevisionDetails | null;
  reconciliationByRevision: { currentApproval: SettlementReconciliation; openDraft: SettlementReconciliation };
  refundPlans: SettlementRefundDetails[];
  recipientAuthorizations: SettlementRecipientAuthorization[];
  historical: { gross: string; retained: string; reason: string | null; approvedBy: string | null; approvedAt: string | null; refunds: SettlementRefundSummary | null } | null;
  returns: SettlementReturnSummary;
  capabilities: SettlementCapabilities;
  warnings: SettlementWarning[];
};
export type SaleSettlementReadResult =
  | { success: true; details: SaleSettlementDetails }
  | { success: false; code: "FORBIDDEN" | "VALIDATION" | "NOT_FOUND" | "UNAVAILABLE"; error: string };
