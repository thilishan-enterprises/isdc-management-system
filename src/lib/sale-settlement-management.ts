import "server-only";

import { Prisma } from "@/generated/prisma/client";
import { isAccountActive } from "@/lib/account-status";
import { prisma } from "@/lib/prisma";
import { isCancellationEligibleSaleStatus } from "@/lib/sale-cancellation";
import { acquireSaleLifecycleLock } from "@/lib/sale-lifecycle-lock";
import { canonicalSettlementEvidence } from "@/lib/sale-settlement-evidence";
import { calculateSettlementFinancials } from "@/lib/sale-settlement-financials";
import { hasExplicitSettlementProposal, revisionCommandDigest, type RevisionMutation } from "@/lib/sale-settlement-revision-command";
import {
  canInitializeSettlement,
  initializeSettlementDigest,
  matchesInitializationReplay,
  reconcileSettlementEvidence,
  type InitializeSettlementInput,
} from "@/lib/sale-settlement-initialization";

const errors = {
  FORBIDDEN: "Active administrator access is required.",
  VALIDATION: "Settlement initialization details are invalid.",
  NOT_FOUND: "The sale, cancellation and settlement could not be matched.",
  INELIGIBLE: "This sale or cancellation is not eligible for settlement initialization.",
  HISTORICAL_EVIDENCE: "Existing financial approval or refund history prevents initialization.",
  INVALID_FINANCIAL_EVIDENCE: "The current sale financial evidence is invalid.",
  STALE_PARENT: "The settlement gross no longer matches the current sale financial evidence.",
  EXISTING_REVISION: "This settlement already has financial revision history.",
  IDEMPOTENCY_CONFLICT: "This initialization key has already been used for a different operation.",
  VERSION_CONFLICT: "This revision changed. Reload it before continuing.",
  NO_CURRENT_APPROVAL: "A current approved revision is required.",
  APPROVED_VERSION_CONFLICT: "The current approval changed. Reload it before continuing.",
  OPEN_AMENDMENT: "This settlement already has an open amendment.",
  REFUND_EXECUTION: "Refund execution or ambiguous refund history prevents amendment.",
  STALE_FINANCIAL_EVIDENCE: "The sale financial evidence changed after capture.",
  PROPOSAL_REQUIRED: "Submit an explicit financial proposal before approving this revision.",
  INVALID_PROPOSAL: "The persisted proposal conflicts with its command evidence.",
  UNCHANGED_PROPOSAL: "The submitted proposal matches the current proposal.",
  RETENTION_EXCEEDS_GROSS: "Retention cannot exceed the captured gross received.",
  UNAVAILABLE: "Unable to process the settlement. Please try again.",
};

export function settlementFailure(code: keyof typeof errors) {
  return { success: false as const, code, error: errors[code] };
}

export type InitializeSettlementResult = ReturnType<typeof settlementFailure> | {
  success: true;
  revisionId: string;
  version: number;
  replayed: boolean;
};

export async function lockSettlementScope(tx: Prisma.TransactionClient, input: Pick<InitializeSettlementInput, "saleId" | "cancellationId" | "settlementId">) {
  await acquireSaleLifecycleLock(tx, input.saleId);
  const locked = await tx.$queryRaw<{ id: string }[]>`
    SELECT settlement.id
    FROM "SaleCancellationSettlement" settlement
    JOIN "SaleCancellation" cancellation ON cancellation.id = settlement."cancellationId"
    WHERE settlement.id = ${input.settlementId}
      AND cancellation.id = ${input.cancellationId}
      AND cancellation."saleId" = ${input.saleId}
    FOR UPDATE OF settlement
  `;
  if (locked.length !== 1) return null;
  return tx.saleCancellationSettlement.findUnique({
    where: { id: input.settlementId },
    include: {
      cancellation: { select: {
        status: true,
        sale: { select: { status: true, advancePayment: true } },
      } },
      _count: { select: { revisions: true, refunds: true } },
    },
  });
}

export async function loadSettlementFinancialEvidence(
  tx: Prisma.TransactionClient, saleId: string, advance: Prisma.Decimal,
) {
  const posted = await tx.payment.findMany({
    where: { saleId, status: "POSTED" },
    select: { id: true, amount: true },
  });
  return canonicalSettlementEvidence(
    saleId, advance.toString(), posted.map(({ id, amount }) => ({ id, amount: amount.toString() })),
  );
}

export class SettlementWriteRace extends Error {}

export async function isActiveAdmin(tx: Prisma.TransactionClient, actorId: string) {
  const actor = await tx.user.findUnique({
    where: { id: actorId },
    select: { role: true, isActive: true, employeeId: true, employee: { select: { isActive: true } } },
  });
  return actor?.role === "ADMIN" && isAccountActive(actor);
}

async function initializeInTransaction(
  tx: Prisma.TransactionClient, actorId: string, input: InitializeSettlementInput,
): Promise<InitializeSettlementResult> {
  if (!await isActiveAdmin(tx, actorId)) return settlementFailure("FORBIDDEN");

  const parent = await lockSettlementScope(tx, input);
  if (!parent) return settlementFailure("NOT_FOUND");

  const command = await tx.saleSettlementCommand.findUnique({
    where: { idempotencyKey: input.idempotencyKey },
    include: { revision: { select: { settlementId: true, revisionNumber: true } } },
  });
  if (command) {
    if (!matchesInitializationReplay(command, actorId, input)) return settlementFailure("IDEMPOTENCY_CONFLICT");
    return { success: true, revisionId: command.revisionId, version: command.resultVersion, replayed: true };
  }
  if (input.expectedVersion !== null) return settlementFailure("VALIDATION");

  const { cancellation } = parent;
  if (cancellation.status !== "SETTLEMENT_PENDING" || !cancellation.sale ||
      !isCancellationEligibleSaleStatus(cancellation.sale.status)) {
    return settlementFailure("INELIGIBLE");
  }
  if (parent._count.revisions) return settlementFailure("EXISTING_REVISION");
  if (!canInitializeSettlement(parent)) return settlementFailure("HISTORICAL_EVIDENCE");

  let snapshot;
  try {
    snapshot = await loadSettlementFinancialEvidence(tx, input.saleId, cancellation.sale.advancePayment);
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError) throw error;
    if (error instanceof Error && ["INVALID_MONEY", "MONEY_OVERFLOW", "INCONSISTENT_FINANCIAL_EVIDENCE"].includes(error.message)) {
      return settlementFailure("INVALID_FINANCIAL_EVIDENCE");
    }
    throw error;
  }
  if (!parent.grossReceived.eq(snapshot.gross)) return settlementFailure("STALE_PARENT");

  const capturedAt = new Date();
  const financialFields = {
    advanceSnapshot: snapshot.evidence.advance,
    postedSnapshot: snapshot.posted,
    grossSnapshot: snapshot.gross,
    financialDigest: snapshot.digest,
  };
  let revision;
  let commandId;
  try {
    revision = await tx.saleSettlementRevision.create({
      data: {
        settlementId: parent.id, revisionNumber: 1, version: 1, status: "DRAFT",
        ...financialFields, financialEvidence: snapshot.evidence, capturedById: actorId, capturedAt,
        // The schema requires proposal provenance even for a neutral, unapproved initial draft.
        proposedById: actorId, proposedAt: capturedAt,
      },
      select: { id: true, revisionNumber: true, version: true },
    });
    const createdCommand = await tx.saleSettlementCommand.create({
      data: {
        operation: "INITIALIZE", actorId, revisionId: revision.id,
        expectedVersion: null, resultVersion: revision.version, idempotencyKey: input.idempotencyKey,
        payloadDigest: initializeSettlementDigest(actorId, input),
      },
      select: { id: true },
    });
    commandId = createdCommand.id;
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      throw new SettlementWriteRace();
    }
    throw error;
  }
  await tx.auditLog.create({
    data: {
      userId: actorId, action: "SALE_SETTLEMENT_REVISION_INITIALIZED",
      entityType: "SaleSettlementRevision", entityId: revision.id,
      reason: "Initial financial snapshot captured",
      afterData: {
        saleId: input.saleId, cancellationId: input.cancellationId, settlementId: parent.id,
        revisionId: revision.id, revisionNumber: revision.revisionNumber,
        version: revision.version, commandId, ...financialFields,
      },
    },
  });
  return { success: true, revisionId: revision.id, version: revision.version, replayed: false };
}

export async function initializeSettlement(
  actorId: string, input: InitializeSettlementInput,
): Promise<InitializeSettlementResult> {
  return runSettlementTransaction(tx => initializeInTransaction(tx, actorId, input), settlementTransactionFailure);
}

export function settlementTransactionFailure() {
  console.error("Sale settlement transaction failed.");
  return settlementFailure("UNAVAILABLE");
}

export async function runSettlementTransaction<T>(
  operation: (tx: Prisma.TransactionClient) => Promise<T>,
  onFailure: (error: unknown) => NoInfer<T>,
): Promise<T> {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await prisma.$transaction(operation, {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
        maxWait: 5_000,
        timeout: 15_000,
      });
    } catch (error) {
      const known = error instanceof Prisma.PrismaClientKnownRequestError ? error : undefined;
      const adapter = known?.meta?.driverAdapterError as { cause?: { originalCode?: string; kind?: string } } | undefined;
      const serializationConflict = known?.code === "P2034" ||
        (known?.code === "P2010" && (known.meta?.code === "40001" || adapter?.cause?.originalCode === "40001" ||
          adapter?.cause?.kind === "TransactionWriteConflict"));
      if (attempt < 2 && (error instanceof SettlementWriteRace || serializationConflict)) continue;
      return onFailure(error);
    }
  }
  return onFailure(undefined);
}

export async function mutateSettlementRevision(
  actorId: string, mutation: RevisionMutation,
): Promise<InitializeSettlementResult> {
  return runSettlementTransaction<InitializeSettlementResult>(async tx => {
    const { input, operation } = mutation;
    if (!await isActiveAdmin(tx, actorId)) return settlementFailure("FORBIDDEN");
    const parent = await lockSettlementScope(tx, input);
    if (!parent) return settlementFailure("NOT_FOUND");
    const revision = await tx.saleSettlementRevision.findUnique({
      where: { id: input.revisionId, settlementId: parent.id },
    });
    if (!revision) return settlementFailure("NOT_FOUND");

    const digest = revisionCommandDigest(actorId, mutation);
    const existing = await tx.saleSettlementCommand.findUnique({ where: { idempotencyKey: input.idempotencyKey } });
    if (existing) {
      if (existing.operation !== operation || existing.actorId !== actorId ||
          existing.revisionId !== revision.id || existing.expectedVersion !== input.expectedVersion ||
          existing.resultVersion !== input.expectedVersion + 1 || existing.payloadDigest !== digest) {
        return settlementFailure("IDEMPOTENCY_CONFLICT");
      }
      return { success: true, revisionId: revision.id, version: existing.resultVersion, replayed: true };
    }

    if (parent.cancellation.status !== "SETTLEMENT_PENDING" || !parent.cancellation.sale ||
        !isCancellationEligibleSaleStatus(parent.cancellation.sale.status) ||
        revision.status !== "DRAFT" || revision.revisionNumber !== 1 || revision.predecessorId !== null) {
      return settlementFailure("INELIGIBLE");
    }
    if (!canInitializeSettlement(parent)) return settlementFailure("HISTORICAL_EVIDENCE");
    if (revision.version !== input.expectedVersion) return settlementFailure("VERSION_CONFLICT");
    if (!parent.grossReceived.eq(revision.grossSnapshot)) return settlementFailure("STALE_PARENT");

    let snapshot;
    try {
      snapshot = await loadSettlementFinancialEvidence(tx, input.saleId, parent.cancellation.sale.advancePayment);
    } catch (error) {
      if (error instanceof Error && ["INVALID_MONEY", "MONEY_OVERFLOW", "INCONSISTENT_FINANCIAL_EVIDENCE"].includes(error.message)) {
        return settlementFailure("INVALID_FINANCIAL_EVIDENCE");
      }
      throw error;
    }
    const reconciliation = reconcileSettlementEvidence(revision, snapshot);
    if (reconciliation.status === "STALE") return settlementFailure("STALE_FINANCIAL_EVIDENCE");
    if (reconciliation.status === "INVALID") return settlementFailure("INVALID_FINANCIAL_EVIDENCE");

    const previous = {
      proposedRetainedAmount: revision.proposedRetainedAmount.toFixed(2),
      retentionReason: revision.proposedReason,
      supportingReference: revision.proposedReference,
    };
    const proposalCommands = await tx.saleSettlementCommand.findMany({
      where: { revisionId: revision.id, operation: "PROPOSE", resultVersion: revision.version },
      take: 2,
    });
    const reviewed = proposalCommands[0];
    if (reviewed) {
      const { saleId, cancellationId, settlementId, revisionId } = input;
      if (!hasExplicitSettlementProposal({ saleId, cancellationId, settlementId, revisionId }, revision.version,
        { actorId: revision.proposedById, ...previous }, proposalCommands) ||
          revision.proposedRetainedAmount.gt(revision.grossSnapshot)) {
        return settlementFailure("INVALID_PROPOSAL");
      }
    } else if (operation === "APPROVE") {
      return settlementFailure("PROPOSAL_REQUIRED");
    } else if (revision.version !== 1) {
      return settlementFailure("INVALID_PROPOSAL");
    }

    const now = new Date();
    const version = revision.version + 1;
    const proposal = mutation.operation === "PROPOSE" ? mutation.input : previous;
    if (revision.grossSnapshot.lt(proposal.proposedRetainedAmount)) return settlementFailure("RETENTION_EXCEEDS_GROSS");
    if (operation === "PROPOSE" && reviewed &&
        proposal.proposedRetainedAmount === previous.proposedRetainedAmount &&
        proposal.retentionReason === previous.retentionReason &&
        proposal.supportingReference === previous.supportingReference) {
      return settlementFailure("UNCHANGED_PROPOSAL");
    }

    const update = await tx.saleSettlementRevision.updateMany({
      where: { id: revision.id, status: "DRAFT", version: revision.version },
      data: operation === "PROPOSE" ? {
        version, proposedRetainedAmount: proposal.proposedRetainedAmount,
        proposedReason: proposal.retentionReason, proposedReference: proposal.supportingReference,
        proposedById: actorId, proposedAt: now,
      } : {
        version, status: "APPROVED", approvedRetainedAmount: previous.proposedRetainedAmount,
        approvedReason: previous.retentionReason, approvedReference: previous.supportingReference,
        approvedById: actorId, approvedAt: now,
      },
    });
    if (update.count !== 1) return settlementFailure("VERSION_CONFLICT");

    const parentBefore = {
      currentApprovedRevisionId: parent.currentApprovedRevisionId,
      approvedRetainedAmount: parent.approvedRetainedAmount.toFixed(2),
      retentionReason: parent.retentionReason,
      retentionApprovedByUserId: parent.retentionApprovedByUserId,
      retentionApprovedAt: parent.retentionApprovedAt?.toISOString() ?? null,
    };
    let approval;
    if (operation === "APPROVE") {
      const projection = {
        currentApprovedRevisionId: revision.id,
        approvedRetainedAmount: previous.proposedRetainedAmount,
        retentionReason: previous.retentionReason,
        retentionApprovedByUserId: actorId,
        retentionApprovedAt: now,
      };
      await tx.saleCancellationSettlement.update({ where: { id: parent.id }, data: projection });
      const { obligation } = calculateSettlementFinancials({
        advance: snapshot.evidence.advance,
        payments: snapshot.evidence.payments.map(({ amount }) => ({ amount, status: "POSTED" })),
        retained: previous.proposedRetainedAmount,
        refunds: [],
      });
      approval = {
        approvedRetainedAmount: previous.proposedRetainedAmount,
        approvedReason: previous.retentionReason, approvedReference: previous.supportingReference,
        refundObligation: obligation.toFixed(2),
        projection: { ...projection, retentionApprovedAt: now.toISOString() },
      };
    }

    const command = await tx.saleSettlementCommand.create({
      data: {
        operation, actorId, revisionId: revision.id, expectedVersion: input.expectedVersion,
        resultVersion: version, idempotencyKey: input.idempotencyKey, payloadDigest: digest,
      },
      select: { id: true },
    }).catch(error => {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw new SettlementWriteRace();
      throw error;
    });

    const scope = {
      saleId: input.saleId, cancellationId: input.cancellationId, settlementId: parent.id,
      revisionId: revision.id, grossSnapshot: snapshot.gross, financialDigest: snapshot.digest,
    };
    await tx.auditLog.create({
      data: {
        userId: actorId,
        action: approval ? "SALE_SETTLEMENT_APPROVED" :
          reviewed ? "SALE_FINANCIAL_RETENTION_UPDATED" : "SALE_FINANCIAL_RETENTION_PROPOSED",
        entityType: "SaleSettlementRevision", entityId: revision.id,
        beforeData: { ...scope, version: revision.version, ...(approval ? { projection: parentBefore } : previous) },
        afterData: { ...scope, version, commandId: command.id, ...(approval ?? {
          proposedRetainedAmount: proposal.proposedRetainedAmount,
          retentionReason: proposal.retentionReason, supportingReference: proposal.supportingReference,
        }) },
      },
    });
    return { success: true, revisionId: revision.id, version, replayed: false };
  }, settlementTransactionFailure);
}
