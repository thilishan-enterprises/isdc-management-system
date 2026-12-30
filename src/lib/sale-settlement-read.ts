import "server-only";

import { z } from "zod";
import { Prisma } from "@/generated/prisma/client";
import { getActiveSession } from "@/lib/auth-guards";
import { isAccountActive } from "@/lib/account-status";
import { prisma } from "@/lib/prisma";
import { isCancellationEligibleSaleStatus } from "@/lib/sale-cancellation";
import { getSaleReturnProgress } from "@/lib/sale-return-management";
import { readRefundReturnEvidence } from "@/lib/refund-execution-return-evidence";
import { readVerifiedNoMovementRefunds } from "@/lib/refund-verified-no-movement";
import { readRefundExecutionActions } from "@/lib/refund-execution-capabilities";
import { canonicalSettlementEvidence } from "@/lib/sale-settlement-evidence";
import { parseSettlementMoney } from "@/lib/sale-settlement-financials";
import { canInitializeSettlement, reconcileSettlementEvidence } from "@/lib/sale-settlement-initialization";
import { loadSettlementFinancialEvidence } from "@/lib/sale-settlement-management";
import { hasExplicitSettlementProposal } from "@/lib/sale-settlement-revision-command";
import { summarizeSettlementRefunds } from "@/lib/sale-settlement-refund-summary";
import { isUnusedRefundPlan, refundRecipientIntentDigest, resolveOriginalRefundRecipient } from "@/lib/sale-refund-planning-command";
import { hasHistoricalRefundExecution } from "@/lib/sale-settlement-amendment-command";
import { settlementCapability, settlementOperations } from "@/lib/sale-settlement-capabilities";
import type {
  SaleSettlementDetails, SaleSettlementReadResult, SettlementApprovalState, SettlementBlock, SettlementRevisionDetails,
  SettlementWarning, SettlementRefundDetails, SettlementRecipientAuthorization,
} from "@/lib/sale-settlement-details";

const identifier = z.string().trim().min(1).max(100);
const scopeSchema = z.strictObject({ saleId: identifier, cancellationId: identifier, settlementId: identifier });
const actor = { select: { username: true } } as const;
const failures = {
  FORBIDDEN: "Active account access is required.",
  VALIDATION: "The settlement reference is invalid.",
  NOT_FOUND: "The sale, cancellation and settlement could not be matched.",
  UNAVAILABLE: "Unable to load the settlement. Please try again.",
};

function failure(code: keyof typeof failures): SaleSettlementReadResult {
  return { success: false, code, error: failures[code] };
}

export async function getSaleSettlementDetails(input: unknown): Promise<SaleSettlementReadResult> {
  try {
    const session = await getActiveSession();
    if (!session?.user.id) return failure("FORBIDDEN");
    const parsed = scopeSchema.safeParse(input);
    if (!parsed.success) return failure("VALIDATION");
    const scope = parsed.data;

    return await prisma.$transaction(async tx => {
      await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      const user = await tx.user.findUnique({
        where: { id: session.user.id },
        select: { role: true, isActive: true, employeeId: true, employee: { select: { isActive: true } } },
      });
      if (!user || !isAccountActive(user) || (user.role !== "ADMIN" && user.role !== "STAFF")) return failure("FORBIDDEN");

      const parent = await tx.saleCancellationSettlement.findUnique({
        where: { id: scope.settlementId, cancellation: { id: scope.cancellationId, saleId: scope.saleId } },
        select: {
          id: true, status: true, grossReceived: true, currentApprovedRevisionId: true,
          approvedRetainedAmount: true, retentionReason: true, retentionApprovedAt: true, retentionApprovedByUserId: true,
          completedAt: true, completedByUserId: true,
          cancellation: { select: { status: true, sale: { select: {
            status: true, billNumber: true, totalAmount: true, advancePayment: true,
            customer: { select: { fullName: true } }, customerSnapshot: { select: { fullName: true } },
          } } } },
          retentionApprovedBy: actor,
          _count: { select: { refunds: true } },
          revisions: { orderBy: { revisionNumber: "asc" }, select: {
            id: true, revisionNumber: true, predecessorId: true, status: true, version: true,
            advanceSnapshot: true, postedSnapshot: true, grossSnapshot: true, financialEvidence: true, financialDigest: true,
            capturedAt: true, proposedRetainedAmount: true, proposedById: true, proposedAt: true, proposedReason: true, proposedReference: true,
            approvedRetainedAmount: true, approvedById: true, approvedAt: true, approvedReason: true, approvedReference: true,
            amendmentReason: true, amendmentRequestedAt: true, discardReason: true, discardedAt: true,
            capturedBy: actor, proposedBy: actor, approvedBy: actor, discardedBy: actor, amendmentRequestedBy: actor,
            commands: { where: { operation: "PROPOSE" }, select: {
              actorId: true, expectedVersion: true, resultVersion: true, payloadDigest: true,
            } },
          } },
          refunds: { orderBy: [{ plannedAt: "asc" }, { id: "asc" }], select: {
            id: true, amount: true, status: true, initiatedAt: true, paidAt: true,
            confirmedByUserId: true, failedAt: true, failureReason: true,
            terminalAt: true, terminalByUserId: true, terminalReason: true,
            terminalBy: actor, plannedAt: true, requestedBy: actor, reference: true,
            approvedRevisionId: true, version: true, method: true, purpose: true, recipient: true, recipientBasis: true,
            replacesRefundId: true, supersededByRevisionId: true, recipientAuthorizationId: true,
            reversals: { orderBy: [{ reversedAt: "asc" }, { id: "asc" }],
              select: { id: true, amount: true, reversedAt: true, movementAttemptId: true, clearance: { select: { id: true } } } },
          } },
          refundRecipientAuthorizations: { orderBy: [{ authorizedAt: "asc" }, { id: "asc" }], select: {
            id: true, approvedRevisionId: true, amount: true, method: true, recipient: true, reason: true,
            planIntentId: true, intentVersion: true, intentDigest: true, authorizedBy: actor, authorizedAt: true,
          } },
        },
      });
      if (!parent) return failure("NOT_FOUND");

      let executionHistory: SaleSettlementDetails["executionHistory"] = null;
      if (user.role === "ADMIN") {
        const attempts = await tx.refundMovementAttempt.findMany({
          where: { settlementId: parent.id }, orderBy: [{ initiatedAt: "asc" }, { id: "asc" }],
          select: {
            id: true, refundId: true, approvedRevisionId: true, direction: true, sequence: true, version: true,
            status: true, exactAmount: true, method: true, initiatedBy: actor, responsibleAdmin: actor,
            initiatedAt: true, followUpDueAt: true,
            destinationVerification: { select: { maskedDestination: true } },
            references: { where: { namespaceId: "system-refund-cash" }, select: { originalReference: true } },
          },
        });
        const incidents = await tx.refundMovementIncident.findMany({
          where: { settlementId: parent.id }, orderBy: [{ followUpDueAt: "asc" }, { id: "asc" }],
          select: {
            id: true, refundId: true, relatedAttemptId: true, kind: true, version: true, status: true,
            blockScope: true, responsibleAdmin: actor, followUpDueAt: true,
          },
        });
        executionHistory = {
          attempts: attempts.map(({ exactAmount, initiatedBy, responsibleAdmin, initiatedAt, followUpDueAt, destinationVerification, references, ...attempt }) => ({
            ...attempt, amount: exactAmount.toFixed(2), initiatedBy: initiatedBy.username, responsibleAdmin: responsibleAdmin.username,
            initiatedAt: initiatedAt.toISOString(), followUpDueAt: followUpDueAt?.toISOString() ?? null,
            maskedDestination: destinationVerification?.maskedDestination ?? null,
            generatedReceipt: references[0]?.originalReference ?? null,
          })),
          incidents: incidents.map(({ responsibleAdmin, followUpDueAt, ...incident }) => ({
            ...incident, responsibleAdmin: responsibleAdmin.username, followUpDueAt: followUpDueAt.toISOString(),
          })),
          recoveries: parent.refunds.flatMap(refund => refund.reversals.map(recovery => ({
            id: recovery.id, refundId: refund.id, attemptId: recovery.movementAttemptId,
            amount: recovery.amount.toFixed(2), recordedAt: recovery.reversedAt.toISOString(),
            cleared: recovery.movementAttemptId ? Boolean(recovery.clearance) : null,
          }))),
        };
      }

      const { sale, status: cancellationStatus } = parent.cancellation;
      if (!sale) return failure("NOT_FOUND");
      const warnings = new Set<SettlementWarning>();
      let live: Awaited<ReturnType<typeof loadSettlementFinancialEvidence>> | undefined;
      try {
        live = await loadSettlementFinancialEvidence(tx, scope.saleId, sale.advancePayment);
      } catch (error) {
        if (!(error instanceof Error) || !["INVALID_MONEY", "MONEY_OVERFLOW", "INCONSISTENT_FINANCIAL_EVIDENCE"].includes(error.message)) throw error;
        warnings.add("INVALID_LIVE_EVIDENCE");
      }
      const comparison = live ?? canonicalSettlementEvidence(scope.saleId, "0", []);
      const revisionById = new Map(parent.revisions.map(revision => [revision.id, revision]));
      const history: SettlementRevisionDetails[] = parent.revisions.map(revision => {
        const captured = {
          advance: revision.advanceSnapshot.toFixed(2), posted: revision.postedSnapshot.toFixed(2),
          gross: revision.grossSnapshot.toFixed(2),
        };
        const compared = reconcileSettlementEvidence(revision, comparison).status;
        if (compared === "INVALID") warnings.add("INVALID_CAPTURE");
        else if (live && compared === "STALE") warnings.add("STALE_CAPTURE");
        const reviewedVersion = revision.version - (revision.status === "DRAFT" ? 0 : 1);
        const commands = revision.commands.filter(command => command.resultVersion === reviewedVersion);
        const retained = revision.proposedRetainedAmount.toFixed(2);
        const proposalValid = compared !== "INVALID" &&
          revision.proposedRetainedAmount.lte(revision.grossSnapshot) &&
          hasExplicitSettlementProposal({ ...scope, revisionId: revision.id }, reviewedVersion, {
            actorId: revision.proposedById, proposedRetainedAmount: retained,
            retentionReason: revision.proposedReason, supportingReference: revision.proposedReference,
          }, commands);
        if (!proposalValid && (commands.length > 0 || reviewedVersion > 1)) warnings.add("INVALID_PROPOSAL");
        const proposal = proposalValid ? {
          retained, reason: revision.proposedReason, supportingReference: revision.proposedReference,
          actor: revision.proposedBy.username, at: revision.proposedAt.toISOString(),
          obligation: parseSettlementMoney(captured.gross).minus(retained).toFixed(2), reviewedVersion,
        } : null;
        const approved = revision.status === "APPROVED" && proposal && revision.approvedBy &&
          revision.approvedAt && revision.approvedRetainedAmount?.eq(retained) &&
          revision.approvedReason === proposal.reason && revision.approvedReference === proposal.supportingReference;
        return {
          id: revision.id, number: revision.revisionNumber, predecessorId: revision.predecessorId,
          predecessorVersion: revision.predecessorId ? revisionById.get(revision.predecessorId)?.version ?? null : null,
          status: revision.status, version: revision.version, currentApproved: revision.id === parent.currentApprovedRevisionId,
          captured, capturedBy: revision.capturedBy.username, capturedAt: revision.capturedAt.toISOString(),
          reconciliation: live ? compared : "INVALID",
          proposal,
          approval: approved && proposal && revision.approvedBy && revision.approvedAt ? {
            ...proposal, gross: captured.gross, actor: revision.approvedBy.username,
            at: revision.approvedAt.toISOString(), revisionNumber: revision.revisionNumber, version: revision.version,
            proposedBy: proposal.actor, proposedAt: proposal.at,
          } : null,
          amendment: revision.amendmentReason && revision.amendmentRequestedBy && revision.amendmentRequestedAt ? {
            reason: revision.amendmentReason, actor: revision.amendmentRequestedBy.username, at: revision.amendmentRequestedAt.toISOString(),
          } : null,
          discard: revision.discardReason && revision.discardedBy && revision.discardedAt ? {
            reason: revision.discardReason, actor: revision.discardedBy.username, at: revision.discardedAt.toISOString(),
          } : null,
        };
      });

      const draft = history.find(revision => revision.status === "DRAFT");
      const current = history.find(revision => revision.currentApproved);
      const currentRecord = parent.currentApprovedRevisionId ? revisionById.get(parent.currentApprovedRevisionId) : undefined;
      const projected = current?.approval && currentRecord &&
        parent.grossReceived.eq(current.approval.gross) && parent.approvedRetainedAmount.eq(current.approval.retained) &&
        parent.retentionReason === current.approval.reason && parent.retentionApprovedByUserId === currentRecord.approvedById &&
        parent.retentionApprovedAt?.toISOString() === current.approval.at;
      const approval = projected ? current.approval : null;
      const authoritative = approval ? current ?? null : null;
      if (parent.currentApprovedRevisionId && !approval) warnings.add("INVALID_APPROVAL");
      const neutral = canInitializeSettlement(parent);
      const historical = history.length === 0 && !neutral && !parent.currentApprovedRevisionId;
      if (historical) warnings.add("HISTORICAL_UNVERSIONED");

      const initialDraft = history.length === 1 && draft?.number === 1 && draft.predecessorId === null;
      if (history.length && !initialDraft && !approval) warnings.add("UNSUPPORTED_REVISION_STATE");
      let approvalState: SettlementApprovalState = "INCONSISTENT";
      if (approval) approvalState = "APPROVED";
      else if (historical) approvalState = "HISTORICAL";
      else if (neutral && live && !history.length && parent.grossReceived.eq(live.gross)) approvalState = "UNINITIALIZED";
      else if (neutral && initialDraft && draft.reconciliation !== "INVALID" &&
        parent.grossReceived.eq(draft.captured.gross) && (draft.proposal || draft.version === 1)) {
        approvalState = draft.proposal ? "PROPOSED" : "INITIALIZED";
      }
      if (approvalState === "INCONSISTENT") warnings.add("UNSUPPORTED_REVISION_STATE");

      const refundEvidence = parent.refunds.map(refund => ({
        ...refund, amount: refund.amount.toString(),
        reversals: refund.reversals.map(reversal => ({ id: reversal.id, amount: reversal.amount.toString(),
          awaitingClearance: reversal.movementAttemptId !== null && reversal.clearance === null })),
      }));
      let refunds = null;
      let historicalRefunds = null;
      try {
        if (approval) refunds = summarizeSettlementRefunds(approval.gross, approval.retained, refundEvidence);
        if (historical) historicalRefunds = summarizeSettlementRefunds(parent.grossReceived.toString(), parent.approvedRetainedAmount.toString(), refundEvidence);
      } catch {
        warnings.add("INVALID_REFUNDS");
      }

      const progress = await getSaleReturnProgress(scope.saleId, scope.cancellationId, tx);
      const executionReturnEvidence = user.role === "ADMIN" && authoritative ? await readRefundReturnEvidence(tx, scope) : null;
      const [executionReturnReview] = executionReturnEvidence
        ? await tx.$queryRaw<{ digest: string }[]>`
          SELECT settlement_guard.refund_return_review(${scope.saleId},${scope.cancellationId},${scope.settlementId})->>'digest' AS digest
        ` : [];
      const missingIssueProvenance = await tx.saleReturnDisposition.aggregate({
        where: { saleReturn: { cancellationId: scope.cancellationId }, type: "RETURNED_RESTOCKABLE",
          inventoryMovement: null, sourceIssueMovementId: null },
        _sum: { quantity: true },
      });
      const returns = (progress ?? []).reduce((total, item) => {
        const resolved = item.confirmedRestockableQuantity + item.confirmedNonRestockableQuantity + item.confirmedCustomerRetainedQuantity;
        return {
          sold: total.sold + item.soldQuantity, resolved: total.resolved + resolved,
          unresolved: total.unresolved + Math.max(0, item.soldQuantity - resolved),
          customerRetained: total.customerRetained + item.confirmedCustomerRetainedQuantity,
          restockable: total.restockable + item.confirmedRestockableQuantity,
          nonRestockable: total.nonRestockable + item.confirmedNonRestockableQuantity,
          draftPlanned: total.draftPlanned + item.draftPlannedQuantity,
          plannedReturn: total.plannedReturn + item.confirmedExpectedReturnQuantity,
          received: total.received + item.physicallyReceivedQuantity,
          inspected: total.inspected + item.inspectedQuantity,
          restored: total.restored + item.previouslyRestoredQuantity,
          outstandingRestoration: total.outstandingRestoration + item.eligibleForFutureRestorationQuantity,
          ready: total.ready && resolved === item.soldQuantity && item.unresolvedQuantity === 0 &&
            item.remainingExpectedReceiptQuantity === 0 && item.remainingUninspectedQuantity === 0 &&
            item.remainingDispositionQuantity === 0 && item.eligibleForFutureRestorationQuantity === 0,
        };
      }, { sold: 0, resolved: 0, unresolved: 0, customerRetained: 0, restockable: 0, nonRestockable: 0,
        draftPlanned: 0, plannedReturn: 0, received: 0, inspected: 0, restored: 0, outstandingRestoration: 0, ready: Boolean(progress?.length) });
      if (!returns.ready) warnings.add("INCOMPLETE_PRODUCT_RETURNS");
      if (missingIssueProvenance._sum.quantity) warnings.add("MISSING_INVENTORY_PROVENANCE");

      const eligible = cancellationStatus === "SETTLEMENT_PENDING" &&
        isCancellationEligibleSaleStatus(sale.status);
      const admin = user.role === "ADMIN";
      const successorById = new Map(parent.refunds.flatMap(refund => refund.replacesRefundId ? [[refund.replacesRefundId, refund.id] as const] : []));
      const consumerByAuthorization = new Map(parent.refunds.flatMap(refund => refund.recipientAuthorizationId
        ? [[refund.recipientAuthorizationId, refund.id] as const] : []));
      const historicalRefund = (refund: typeof parent.refunds[number]) =>
        !refund.approvedRevisionId || !revisionById.has(refund.approvedRevisionId) || refund.version === null;
      const historicalRecords = parent.refunds.some(historicalRefund);
      const authorizationIds = new Set(parent.refundRecipientAuthorizations.map(authorization => authorization.id));
      const unsupportedRecipient = parent.refunds.some(refund => !refund.recipientBasis || (refund.recipientBasis === "AUTHORIZED_ALTERNATIVE" &&
        (!refund.recipientAuthorizationId || !authorizationIds.has(refund.recipientAuthorizationId))));
      if (historicalRecords) warnings.add("HISTORICAL_REFUNDS");
      if (unsupportedRecipient) warnings.add("UNSUPPORTED_RECIPIENT");
      const unreserved = refunds ? parseSettlementMoney(refunds.operationalAvailable) : null;
      const closedWithoutMovement = await readVerifiedNoMovementRefunds(tx, parent.id);
      const incidents = await tx.refundMovementIncident.findMany({
        where: { settlementId: parent.id, status: { not: "RESOLVED" } }, select: { refundId: true, blockScope: true },
      });
      const operations = settlementOperations({
        admin, eligible, parentDraft: parent.status === "DRAFT", state: approvalState, current: authoritative, draft: draft ?? null,
        refundHistoryBlocked: historicalRecords || unsupportedRecipient || parent.refunds.some(refund =>
          (refund.status === "PLANNED" || refund.status === "INITIATED") && refund.approvedRevisionId !== authoritative?.id),
        execution: parent.refunds.some(refund => !closedWithoutMovement.has(refund.id) && hasHistoricalRefundExecution(refund)),
        accounting: Boolean(refunds), hasCapacity: Boolean(unreserved?.gt(0)),
        hasHistory: Boolean(history.length), validLive: Boolean(live), parentMatchesLive: Boolean(live && parent.grossReceived.eq(live.gross)),
        incident: incidents.length > 0, settlementIncident: incidents.some(row => row.blockScope === "SETTLEMENT"),
      });
      let greatestReplacementCapacity = unreserved;
      const refundPlans: SettlementRefundDetails[] = parent.refunds.map(refund => {
        const successorRefundId = successorById.get(refund.id) ?? null;
        const legacy = historicalRefund(refund);
        const amount = refund.amount.toFixed(2);
        const blockers: SettlementBlock[] = [...operations.authorizeRecipient.reasons];
        if (incidents.some(row => row.refundId === refund.id)) blockers.push("REFUND_INCIDENT");
        if (legacy) blockers.push("HISTORICAL_EVIDENCE");
        else if (refund.approvedRevisionId !== authoritative?.id) blockers.push("OLD_APPROVAL");
        if (!isUnusedRefundPlan({ ...refund, _count: { replacementRefunds: successorRefundId ? 1 : 0 } })) blockers.push("REFUND_INELIGIBLE");
        const management = settlementCapability(blockers, authoritative, refund.version);
        const maximum = management.allowed && unreserved ? unreserved.plus(amount) : null;
        if (maximum && greatestReplacementCapacity?.lt(maximum)) greatestReplacementCapacity = maximum;
        return {
          id: refund.id, approvedRevisionId: refund.approvedRevisionId,
          approvedRevisionNumber: refund.approvedRevisionId ? revisionById.get(refund.approvedRevisionId)?.revisionNumber ?? null : null,
          version: refund.version, status: refund.status, amount, method: refund.method, purpose: refund.purpose,
          recipientBasis: refund.recipientBasis, recipientDisplay: refund.recipientBasis ? refund.recipient : null,
          plannedBy: refund.requestedBy.username, plannedAt: refund.plannedAt.toISOString(),
          terminalBy: refund.terminalBy?.username ?? null, terminalAt: refund.terminalAt?.toISOString() ?? null, terminalReason: refund.terminalReason,
          replacesRefundId: refund.replacesRefundId, successorRefundId, supersededByRevisionId: refund.supersededByRevisionId,
          supersededByRevisionNumber: refund.supersededByRevisionId ? revisionById.get(refund.supersededByRevisionId)?.revisionNumber ?? null : null,
          recipientAuthorizationId: refund.recipientAuthorizationId, historical: legacy,
          reserved: refunds || historicalRefunds ? refund.status === "PLANNED" || refund.status === "INITIATED" : null,
          canWithdraw: management, canReplace: management, maximumReplacementAmount: maximum?.toFixed(2) ?? null,
        };
      });
      const hasReplacementTarget = refundPlans.some(refund => refund.canReplace.allowed);
      const recipientAuthorizations: SettlementRecipientAuthorization[] = parent.refundRecipientAuthorizations.map(authorization => {
        const consumingRefundId = consumerByAuthorization.get(authorization.id) ?? null;
        const currentApproval = authorization.approvedRevisionId === authoritative?.id;
        const amount = authorization.amount.toFixed(2);
        const reasons: SettlementBlock[] = [];
        if (consumingRefundId) reasons.push("AUTHORIZATION_CONSUMED");
        if (!currentApproval) reasons.push("OLD_APPROVAL");
        if (authorization.intentVersion !== 1 || !authorization.amount.gt(0) ||
            authorization.intentDigest !== refundRecipientIntentDigest({ ...authorization, settlementId: parent.id, amount })) {
          reasons.push("INVALID_AUTHORIZATION");
        }
        const useForNewPlan = settlementCapability([...operations.createRefundPlan.reasons, ...reasons,
          ...(unreserved?.lt(amount) ? ["NO_AVAILABLE_CAPACITY" as const] : [])], authoritative);
        const useForReplacement = settlementCapability([...operations.authorizeRecipient.reasons, ...reasons,
          ...(hasReplacementTarget ? [] : ["REFUND_INELIGIBLE" as const]),
          ...(greatestReplacementCapacity?.lt(amount) ? ["NO_AVAILABLE_CAPACITY" as const] : [])], authoritative);
        return {
          id: authorization.id, settlementId: parent.id, approvedRevisionId: authorization.approvedRevisionId, amount,
          method: authorization.method, recipientDisplay: authorization.recipient, reason: authorization.reason,
          authorizedBy: authorization.authorizedBy.username, authorizedAt: authorization.authorizedAt.toISOString(),
          consumingRefundId, consumed: Boolean(consumingRefundId), currentApproval, useForNewPlan, useForReplacement,
          planIntentId: useForNewPlan.allowed || useForReplacement.allowed ? authorization.planIntentId : null,
        };
      });
      const returnEvidence = executionReturnEvidence && {
        resolved: executionReturnEvidence.resolved, affectedItemCount: executionReturnEvidence.unresolvedItems.length,
        reviewDigest: executionReturnReview.digest,
      };
      type Completion = SaleSettlementDetails["completion"];
      const [completionRow] = await tx.$queryRaw<{ review: Omit<Completion, "observations"> }[]>`
        SELECT settlement_guard.review_cancellation_completion(${scope.saleId},${scope.cancellationId},${scope.settlementId}) AS review
      `;
      const completion: Completion = {
        ...completionRow.review,
        digest: admin ? completionRow.review.digest : null,
        observations: admin && completionRow.review.completed ? await tx.$queryRaw<Completion["observations"]>`
          SELECT a.id,u.username AS actor,a."afterData"->>'observedAt' AS at,
            a."afterData"->>'movement' AS movement,a."afterData"->>'amount' AS amount
          FROM "AuditLog" a JOIN "User" u ON u.id=a."userId"
          WHERE a."entityType"='SaleCancellation' AND a."entityId"=${scope.cancellationId}
            AND a.action='SALE_CANCELLATION_INCIDENT_OBSERVED'
          ORDER BY a."createdAt" DESC,a.id
        ` : [],
      };
      operations.finalizeCancellation = settlementCapability(
        completion.digest ? [] : [admin ? "INELIGIBLE_LIFECYCLE" : "ROLE_RESTRICTED"], authoritative,
      );
      const executionActions = executionHistory && await readRefundExecutionActions(tx, {
        settlementId: parent.id, reviewingAdminId: session.user.id, current: authoritative, revisions: history,
        terminal: Boolean(completion.completed),
        ordinary: operations.authorizeRecipient.reasons, plans: refundPlans, history: executionHistory, returnEvidence,
      });
      if (executionActions) {
        const aggregate = (key: "claim" | "confirm" | "verifyNoMovement" | "claimRecovery" | "verifyDestination") => {
          const reasons = executionActions.plans.flatMap(plan => plan[key].reasons);
          return executionActions.plans.find(plan => plan[key].allowed)?.[key] ??
            settlementCapability(reasons.length ? reasons : ["MOVEMENT_STATE_MISMATCH"]);
        };
        operations.executeRefund = aggregate("claim");
        operations.confirmRefund = aggregate("confirm");
        operations.failRefund = aggregate("verifyNoMovement");
        operations.reverseRefund = aggregate("claimRecovery");
        operations.verifyBankDestination = aggregate("verifyDestination");
      }
      return { success: true, details: {
        identity: { ...scope, billNumber: sale.billNumber, saleStatus: sale.status, cancellationStatus,
          settlementStatus: parent.status, draftRevisionId: draft?.id ?? null,
          approvedRevisionId: current?.id ?? null, approvalState },
        role: user.role,
        completion,
        executionHistory,
        executionActions,
        executionReturnEvidence: returnEvidence,
        originalRefundRecipient: resolveOriginalRefundRecipient(sale.customerSnapshot?.fullName ?? null, sale.customer.fullName),
        original: { saleTotal: sale.totalAmount.toFixed(2), advance: sale.advancePayment.toFixed(2), live: live ? {
          advance: live.evidence.advance, posted: live.posted, gross: live.gross,
        } : null },
        proposal: (current ?? draft)?.proposal ?? null,
        approval, refunds, reconciliation: (current ?? draft)?.reconciliation ?? "NOT_APPLICABLE", history,
        currentApproval: authoritative, openDraft: draft ?? null, refundPlans, recipientAuthorizations,
        reconciliationByRevision: {
          currentApproval: current ? authoritative?.reconciliation ?? "INVALID" : "NOT_APPLICABLE",
          openDraft: draft?.reconciliation ?? "NOT_APPLICABLE",
        },
        historical: historical ? {
          gross: parent.grossReceived.toFixed(2), retained: parent.approvedRetainedAmount.toFixed(2), reason: parent.retentionReason,
          approvedBy: parent.retentionApprovedBy?.username ?? null, approvedAt: parent.retentionApprovedAt?.toISOString() ?? null,
          refunds: historicalRefunds,
        } : null,
        returns: { ...returns, missingIssueProvenance: missingIssueProvenance._sum.quantity ?? 0 },
        capabilities: {
          canViewFinancialSettlement: true, canInitializeFinancialRevision: operations.initialize.allowed,
          canProposeFinancialRetention: operations.proposeInitial.allowed, canApproveFinancialSettlement: operations.approveInitial.allowed,
          canAmendSettlement: operations.openAmendment.allowed, canPrepareRefundPlan: operations.createRefundPlan.allowed,
          canWithdrawRefundPlan: refundPlans.some(refund => refund.canWithdraw.allowed), operations,
          canExecuteRefund: operations.executeRefund.allowed, canConfirmRefund: operations.confirmRefund.allowed,
          canReverseRefund: operations.reverseRefund.allowed, canFinalizeCancellation: operations.finalizeCancellation.allowed,
        },
        warnings: [...warnings],
      } };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, maxWait: 5_000, timeout: 15_000 });
  } catch {
    console.error("Sale settlement read failed.");
    return failure("UNAVAILABLE");
  }
}
