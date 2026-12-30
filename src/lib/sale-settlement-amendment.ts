import "server-only";

import { Prisma } from "@/generated/prisma/client";
import { isCancellationEligibleSaleStatus } from "./sale-cancellation";
import {
  amendmentDigest, amendmentReplay, classifyAmendmentGuard, hasHistoricalRefundExecution, type AmendmentMutation,
} from "./sale-settlement-amendment-command";
import { readVerifiedNoMovementRefunds } from "./refund-verified-no-movement";
import { calculateSettlementFinancials, parseSettlementMoney } from "./sale-settlement-financials";
import { reconcileSettlementEvidence } from "./sale-settlement-initialization";
import {
  isActiveAdmin, loadSettlementFinancialEvidence, lockSettlementScope, runSettlementTransaction,
  settlementFailure, settlementTransactionFailure, SettlementWriteRace,
} from "./sale-settlement-management";
import { hasExplicitSettlementProposal } from "./sale-settlement-revision-command";

export type AmendmentResult = ReturnType<typeof settlementFailure> | {
  success: true; revisionId: string; version: number; predecessorRevisionId: string; predecessorVersion: number; replayed: boolean;
};

const auditActions = {
  OPEN_AMENDMENT: "SALE_SETTLEMENT_AMENDMENT_OPENED",
  PROPOSE: "SALE_SETTLEMENT_AMENDMENT_PROPOSED",
  APPROVE_AMENDMENT: "SALE_SETTLEMENT_AMENDMENT_APPROVED",
  DISCARD_AMENDMENT: "SALE_SETTLEMENT_AMENDMENT_DISCARDED",
};

export function mutateSettlementAmendment(actorId: string, mutation: AmendmentMutation): Promise<AmendmentResult> {
  return runSettlementTransaction<AmendmentResult>(async tx => {
    const { input, operation } = mutation;
    if (!await isActiveAdmin(tx, actorId)) return settlementFailure("FORBIDDEN");
    const parent = await lockSettlementScope(tx, input);
    if (!parent) return settlementFailure("NOT_FOUND");

    await tx.$queryRaw`SELECT id FROM "SaleSettlementRevision" WHERE "settlementId"=${parent.id} ORDER BY id FOR UPDATE`;
    const revisions = await tx.saleSettlementRevision.findMany({ where: { settlementId: parent.id }, orderBy: { revisionNumber: "desc" } });
    const predecessor = revisions.find(row => row.id === input.currentApprovedRevisionId);
    const draft = "revisionId" in input ? revisions.find(row => row.id === input.revisionId) : undefined;
    await tx.$queryRaw`SELECT id FROM "SaleRefund" WHERE "settlementId"=${parent.id} ORDER BY id FOR UPDATE`;

    const stored = await tx.saleSettlementCommand.findUnique({ where: { idempotencyKey: input.idempotencyKey } });
    if (stored) {
      const historical = revisions.find(row => row.id === stored.revisionId);
      const replay = predecessor?.status === "APPROVED" && predecessor.version === input.expectedApprovedRevisionVersion
        ? amendmentReplay(actorId, mutation, stored, historical) : null;
      return replay ?? settlementFailure("IDEMPOTENCY_CONFLICT");
    }
    if (await tx.refundMovementIncident.findFirst({
      where: { settlementId: parent.id, status: { not: "RESOLVED" } }, select: { id: true },
    })) return settlementFailure("REFUND_EXECUTION");
    if (!parent.currentApprovedRevisionId) return settlementFailure("NO_CURRENT_APPROVAL");
    if (input.currentApprovedRevisionId !== parent.currentApprovedRevisionId ||
        !predecessor || predecessor.version !== input.expectedApprovedRevisionVersion) {
      return settlementFailure("APPROVED_VERSION_CONFLICT");
    }
    if (parent.status !== "DRAFT" || parent.cancellation.status !== "SETTLEMENT_PENDING" ||
        !parent.cancellation.sale || !isCancellationEligibleSaleStatus(parent.cancellation.sale.status)) return settlementFailure("INELIGIBLE");
    if (predecessor.status !== "APPROVED" || !predecessor.approvedAt || !predecessor.approvedById ||
        !predecessor.approvedRetainedAmount?.eq(parent.approvedRetainedAmount) ||
        !predecessor.grossSnapshot.eq(parent.grossReceived) || predecessor.approvedReason !== parent.retentionReason ||
        predecessor.approvedById !== parent.retentionApprovedByUserId ||
        predecessor.approvedAt.getTime() !== parent.retentionApprovedAt?.getTime()) {
      return settlementFailure("INVALID_FINANCIAL_EVIDENCE");
    }
    if (operation === "OPEN_AMENDMENT") {
      if (revisions.some(row => row.revisionNumber > 1 && row.status === "DRAFT")) return settlementFailure("OPEN_AMENDMENT");
    } else {
      if (!draft || draft.predecessorId !== predecessor.id) return settlementFailure("NOT_FOUND");
      if (draft.status !== "DRAFT" || draft.revisionNumber <= predecessor.revisionNumber) return settlementFailure("INELIGIBLE");
      if (draft.version !== mutation.input.expectedVersion) return settlementFailure("VERSION_CONFLICT");
    }

    const refunds = await tx.saleRefund.findMany({
      where: { settlementId: parent.id }, orderBy: { id: "asc" },
      include: { reversals: { select: { id: true, amount: true } }, _count: { select: { replacementRefunds: true } } },
    });
    const closedWithoutMovement = await readVerifiedNoMovementRefunds(tx, parent.id);
    if (refunds.some(refund => !closedWithoutMovement.has(refund.id) && hasHistoricalRefundExecution(refund))) {
      return settlementFailure("REFUND_EXECUTION");
    }
    const affected = refunds.filter(refund => refund.status === "PLANNED");
    if (refunds.some(refund => !refund.approvedRevisionId || refund.version === null || refund.version < 1 ||
        !refund.purpose?.trim() || !refund.recipientBasis) ||
        affected.some(refund => refund.approvedRevisionId !== predecessor.id || refund.version === 2_147_483_647 ||
          refund.terminalAt || refund.terminalByUserId || refund.terminalReason !== null ||
          refund.supersededByRevisionId || refund._count.replacementRefunds)) {
      return settlementFailure("HISTORICAL_EVIDENCE");
    }
    let reserved: string;
    try {
      reserved = calculateSettlementFinancials({ advance: parent.grossReceived.toFixed(2), payments: [],
        retained: parent.approvedRetainedAmount.toFixed(2), refunds: refunds.map(refund => ({
          ...refund, amount: refund.amount.toFixed(2), reversals: [],
        })) }).reserved.toFixed(2);
    } catch {
      return settlementFailure("HISTORICAL_EVIDENCE");
    }

    const now = new Date();
    const expectedVersion = "expectedVersion" in input ? input.expectedVersion : predecessor.version;
    let revisionId: string;
    let version: number;
    let reason: string | null = null;
    let afterData: Prisma.InputJsonObject;
    if (mutation.operation === "DISCARD_AMENDMENT") {
      revisionId = mutation.input.revisionId;
      version = expectedVersion + 1;
      reason = mutation.input.discardReason;
      await tx.saleSettlementRevision.update({ where: { id: revisionId }, data: {
        status: "DISCARDED", version, discardReason: reason, discardedById: actorId, discardedAt: now,
      } });
      afterData = { status: "DISCARDED", preservedReservation: reserved };
    } else {
      let snapshot;
      try {
        snapshot = await loadSettlementFinancialEvidence(tx, input.saleId, parent.cancellation.sale.advancePayment);
      } catch (error) {
        if (error instanceof Error && ["INVALID_MONEY", "MONEY_OVERFLOW", "INCONSISTENT_FINANCIAL_EVIDENCE"].includes(error.message)) {
          return settlementFailure("INVALID_FINANCIAL_EVIDENCE");
        }
        throw error;
      }
      if (reconcileSettlementEvidence(predecessor, snapshot).status === "INVALID") {
        return settlementFailure("INVALID_FINANCIAL_EVIDENCE");
      }
      if (mutation.operation === "OPEN_AMENDMENT") {
        reason = mutation.input.amendmentReason;
        const revisionNumber = revisions[0].revisionNumber + 1;
        const created = await tx.saleSettlementRevision.create({ data: {
          settlementId: parent.id, predecessorId: predecessor.id, revisionNumber,
          advanceSnapshot: snapshot.evidence.advance, postedSnapshot: snapshot.posted, grossSnapshot: snapshot.gross,
          financialEvidence: snapshot.evidence, financialDigest: snapshot.digest, capturedById: actorId, capturedAt: now,
          proposedById: actorId, proposedAt: now, amendmentReason: reason, amendmentRequestedById: actorId, amendmentRequestedAt: now,
        } });
        ({ id: revisionId, version } = created);
        afterData = { revisionNumber, status: "DRAFT", financialDigest: snapshot.digest,
          grossSnapshot: snapshot.gross, preservedReservation: reserved };
      } else {
        if (!draft) return settlementFailure("NOT_FOUND");
        const reconciliation = reconcileSettlementEvidence(draft, snapshot).status;
        if (reconciliation !== "MATCH") return settlementFailure(reconciliation === "STALE" ? "STALE_FINANCIAL_EVIDENCE" : "INVALID_FINANCIAL_EVIDENCE");
        const previous = { proposedRetainedAmount: draft.proposedRetainedAmount.toFixed(2),
          retentionReason: draft.proposedReason, supportingReference: draft.proposedReference };
        const commands = await tx.saleSettlementCommand.findMany({
          where: { revisionId: draft.id, operation: "PROPOSE", resultVersion: draft.version }, take: 2,
        });
        if (commands.length) {
          if (!hasExplicitSettlementProposal({
            saleId: input.saleId, cancellationId: input.cancellationId, settlementId: parent.id, revisionId: draft.id,
          }, draft.version,
            { ...previous, actorId: draft.proposedById }, commands) || draft.proposedRetainedAmount.gt(draft.grossSnapshot)) {
            return settlementFailure("INVALID_PROPOSAL");
          }
        } else if (mutation.operation === "APPROVE_AMENDMENT") return settlementFailure("PROPOSAL_REQUIRED");
        else if (draft.version !== 1) return settlementFailure("INVALID_PROPOSAL");

        revisionId = draft.id;
        version = draft.version + 1;
        const proposal = mutation.operation === "PROPOSE" ? mutation.input : previous;
        const obligation = parseSettlementMoney(snapshot.gross).minus(proposal.proposedRetainedAmount);
        if (obligation.lt(0)) return settlementFailure("RETENTION_EXCEEDS_GROSS");
        const terms = { proposedRetainedAmount: proposal.proposedRetainedAmount,
          retentionReason: proposal.retentionReason, supportingReference: proposal.supportingReference };
        if (mutation.operation === "PROPOSE") {
          if (commands.length && terms.proposedRetainedAmount === previous.proposedRetainedAmount &&
              terms.retentionReason === previous.retentionReason && terms.supportingReference === previous.supportingReference) {
            return settlementFailure("UNCHANGED_PROPOSAL");
          }
          await tx.saleSettlementRevision.update({ where: { id: revisionId }, data: {
            version, proposedById: actorId, proposedAt: now, proposedRetainedAmount: terms.proposedRetainedAmount,
            proposedReason: terms.retentionReason, proposedReference: terms.supportingReference,
          } });
          afterData = { ...terms, proposedObligation: obligation.toFixed(2), financialDigest: snapshot.digest };
        } else {
          reason = draft.amendmentReason;
          for (const refund of affected) {
            await tx.saleRefund.update({ where: { id: refund.id }, data: {
              status: "SUPERSEDED", version: { increment: 1 }, terminalByUserId: actorId, terminalAt: now,
              terminalReason: reason ?? "Amendment approved", supersededByRevisionId: revisionId,
            } });
          }
          await tx.saleSettlementRevision.update({ where: { id: revisionId }, data: {
            status: "APPROVED", version, approvedById: actorId, approvedAt: now,
            approvedRetainedAmount: terms.proposedRetainedAmount, approvedReason: terms.retentionReason,
            approvedReference: terms.supportingReference,
          } });
          await tx.saleCancellationSettlement.update({ where: { id: parent.id }, data: {
            currentApprovedRevisionId: revisionId, grossReceived: snapshot.gross, approvedRetainedAmount: terms.proposedRetainedAmount,
            retentionApprovedAt: now, retentionApprovedByUserId: actorId, retentionReason: terms.retentionReason,
          } });
          afterData = { ...terms, status: "APPROVED", financialDigest: snapshot.digest, grossReceived: snapshot.gross,
            approvedObligation: obligation.toFixed(2), releasedReservations: reserved, supersededRefundIds: affected.map(refund => refund.id) };
        }
      }
    }

    const command = await tx.saleSettlementCommand.create({ data: {
      operation, actorId, revisionId, expectedVersion, resultVersion: version, idempotencyKey: input.idempotencyKey,
      payloadDigest: amendmentDigest(actorId, mutation),
      ...(operation === "PROPOSE" ? {} : { settlementId: parent.id, predecessorRevisionId: predecessor.id }),
    }, select: { id: true } }).catch(error => {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        const cause = error.meta?.driverAdapterError as { cause?: { constraint?: { fields?: string[]; index?: string } } } | undefined;
        const fields = cause?.cause?.constraint?.fields ?? error.meta?.target;
        if ((Array.isArray(fields) && fields.length === 1 && fields[0] === "idempotencyKey") ||
            cause?.cause?.constraint?.index === "SaleSettlementCommand_idempotencyKey_key" ||
            fields === "SaleSettlementCommand_idempotencyKey_key") throw new SettlementWriteRace();
      }
      throw error;
    });
    await tx.auditLog.create({ data: {
      userId: actorId, action: auditActions[operation], entityType: "SaleSettlementRevision", entityId: revisionId, reason,
      beforeData: { predecessorRevisionId: predecessor.id, predecessorVersion: predecessor.version, expectedVersion,
        previousGross: parent.grossReceived.toFixed(2), previousRetained: parent.approvedRetainedAmount.toFixed(2), reserved },
      afterData: { ...afterData, saleId: input.saleId, cancellationId: input.cancellationId, settlementId: parent.id, revisionId,
        predecessorRevisionId: predecessor.id, predecessorVersion: predecessor.version, version, commandId: command.id },
    } });
    return { success: true, revisionId, version, predecessorRevisionId: predecessor.id, predecessorVersion: predecessor.version, replayed: false };
  }, error => {
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      const adapter = error.meta?.driverAdapterError as { cause?: { originalCode?: string; originalMessage?: string } } | undefined;
      const code = classifyAmendmentGuard(adapter?.cause);
      if (code) return settlementFailure(code);
    }
    return settlementTransactionFailure();
  });
}
