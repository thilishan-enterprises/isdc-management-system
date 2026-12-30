import "server-only";

import { Prisma } from "@/generated/prisma/client";
import { isAccountActive } from "@/lib/account-status";
import { isCancellationEligibleSaleStatus } from "@/lib/sale-cancellation";
import { calculateSettlementFinancials, fitsRefundReservation } from "@/lib/sale-settlement-financials";
import { reconcileSettlementEvidence } from "@/lib/sale-settlement-initialization";
import {
  loadSettlementFinancialEvidence, lockSettlementScope, runSettlementTransaction, SettlementWriteRace,
} from "@/lib/sale-settlement-management";
import {
  interpretRefundManagementReplay, interpretRefundPlanningReplay, refundManagementCommandDigest,
  isRefundCapacityGuard, isUnusedRefundPlan, refundPlanningCommandDigest, refundRecipientIntentDigest, resolveOriginalRefundRecipient,
  type RefundManagementCommand, type RefundPlanningCommand,
} from "@/lib/sale-refund-planning-command";

const errors = {
  FORBIDDEN: "An active account with permission for this operation is required.",
  VALIDATION: "The refund planning details are invalid.",
  NOT_FOUND: "The sale settlement and revision could not be matched.",
  INELIGIBLE: "The sale settlement is not eligible for refund planning.",
  VERSION_CONFLICT: "The reviewed approval changed. Reload it before continuing.",
  REFUND_VERSION_CONFLICT: "The reviewed refund plan changed. Reload it before continuing.",
  REFUND_INELIGIBLE: "This refund is not an unused plan eligible for this operation.",
  STALE_FINANCIAL_EVIDENCE: "The approved financial evidence is stale.",
  INVALID_FINANCIAL_EVIDENCE: "The approved financial evidence is invalid.",
  HISTORICAL_EVIDENCE: "Historical refund evidence prevents new planning.",
  OPEN_AMENDMENT: "Refund planning is unavailable while an amendment is open.",
  REFUND_INCIDENT: "An unresolved refund incident blocks this planning operation.",
  INVALID_RECIPIENT: "The original refund recipient could not be verified.",
  INVALID_AUTHORIZATION: "The alternative-recipient authorization does not match this plan.",
  AUTHORIZATION_CONSUMED: "The recipient authorization has already been used.",
  INTENT_CONFLICT: "A recipient authorization already exists for this intent.",
  INSUFFICIENT_CAPACITY: "The refund amount exceeds the unreserved obligation.",
  IDEMPOTENCY_CONFLICT: "This command key has already been used for another operation.",
  UNAVAILABLE: "Unable to process the refund planning request. Please try again.",
};

export function refundPlanningFailure(code: keyof typeof errors) {
  return { success: false as const, code, error: errors[code] };
}

type Success = { success: true; approvedRevisionId: string; revisionVersion: number; replayed: boolean };
type Failure = ReturnType<typeof refundPlanningFailure>;
export type RefundAuthorizationResult = Failure | (Success & { authorizationId: string });
export type RefundPlanResult = Failure | (Success & { refundId: string; refundVersion: number });
export type RefundReplacementResult = Failure | (Success & {
  refundId: string; refundVersion: number; successorRefundId: string; successorRefundVersion: number;
});

function uniqueField(error: unknown, field: string, constraint: string) {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2002") return false;
  const adapter = error.meta?.driverAdapterError as { cause?: { constraint?: { fields?: string[]; index?: string } } } | undefined;
  const target = error.meta?.target;
  const fields = adapter?.cause?.constraint?.fields ?? target;
  return (Array.isArray(fields) && fields.length === 1 && fields[0] === field) ||
    target === constraint || adapter?.cause?.constraint?.index === constraint;
}

function databaseFailure(error: unknown): Failure {
  if (uniqueField(error, "recipientAuthorizationId", "SaleRefund_recipientAuthorizationId_key")) {
    return refundPlanningFailure("AUTHORIZATION_CONSUMED");
  }
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
    const adapter = error.meta?.driverAdapterError as { cause?: { constraint?: { fields?: string[]; index?: string } } } | undefined;
    const constraint = adapter?.cause?.constraint;
    if (constraint?.index === "RefundRecipientAuthorization_intent_key" ||
        (constraint?.fields ?? error.meta?.target)?.toString() === "settlementId,approvedRevisionId,planIntentId") {
      return refundPlanningFailure("INTENT_CONFLICT");
    }
  }
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    const adapter = error.meta?.driverAdapterError as { cause?: { originalCode?: string; originalMessage?: string } } | undefined;
    if (isRefundCapacityGuard(adapter?.cause)) {
      return refundPlanningFailure("INSUFFICIENT_CAPACITY");
    }
  }
  console.error("Sale refund planning transaction failed.");
  return refundPlanningFailure("UNAVAILABLE");
}

const refundsSelect = {
  id: true, approvedRevisionId: true, amount: true, status: true,
  initiatedAt: true, paidAt: true, confirmedByUserId: true, failedAt: true, failureReason: true,
  terminalAt: true, terminalByUserId: true, terminalReason: true,
  version: true, reference: true, purpose: true, method: true, recipientBasis: true,
  recipientAuthorizationId: true, supersededByRevisionId: true,
  _count: { select: { replacementRefunds: true } },
  reversals: { select: { id: true, amount: true, movementAttemptId: true, clearance: { select: { id: true } } } },
} satisfies Prisma.SaleRefundSelect;

export function applyRefundPlanningCommand(
  actorId: string, command: Extract<RefundPlanningCommand, { operation: "AUTHORIZE_REFUND_RECIPIENT" }>,
): Promise<RefundAuthorizationResult>;
export function applyRefundPlanningCommand(
  actorId: string, command: Extract<RefundPlanningCommand, { operation: "CREATE_REFUND_PLAN" }>,
): Promise<RefundPlanResult>;
export function applyRefundPlanningCommand(
  actorId: string, command: Extract<RefundManagementCommand, { operation: "WITHDRAW_REFUND_PLAN" }>,
): Promise<RefundPlanResult>;
export function applyRefundPlanningCommand(
  actorId: string, command: Extract<RefundManagementCommand, { operation: "REPLACE_REFUND_PLAN" }>,
): Promise<RefundReplacementResult>;
export function applyRefundPlanningCommand(
  actorId: string, command: RefundPlanningCommand | RefundManagementCommand,
): Promise<RefundAuthorizationResult | RefundPlanResult | RefundReplacementResult> {
  return runSettlementTransaction<RefundAuthorizationResult | RefundPlanResult | RefundReplacementResult>(async tx => {
    const { input, operation } = command;
    const management = command.operation === "WITHDRAW_REFUND_PLAN" || command.operation === "REPLACE_REFUND_PLAN" ? command : null;
    const actor = await tx.user.findUnique({
      where: { id: actorId },
      select: { role: true, isActive: true, employeeId: true, employee: { select: { isActive: true } } },
    });
    if (!actor || !isAccountActive(actor) ||
        (actor.role !== "ADMIN" && (actor.role !== "STAFF" || operation !== "CREATE_REFUND_PLAN"))) {
      return refundPlanningFailure("FORBIDDEN");
    }

    const parent = await lockSettlementScope(tx, input);
    if (!parent) return refundPlanningFailure("NOT_FOUND");
    const lockedRevision = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM "SaleSettlementRevision" WHERE id=${input.approvedRevisionId}
        AND "settlementId"=${parent.id} FOR UPDATE
    `;
    if (!lockedRevision.length) return refundPlanningFailure("NOT_FOUND");
    const revision = await tx.saleSettlementRevision.findUniqueOrThrow({ where: { id: input.approvedRevisionId } });
    await tx.$queryRaw`SELECT id FROM "SaleRefund" WHERE "settlementId"=${parent.id} ORDER BY id FOR UPDATE`;
    const refunds = await tx.saleRefund.findMany({ where: { settlementId: parent.id }, select: refundsSelect });
    const target = management && refunds.find(refund => refund.id === management.input.refundId);
    if (management && (!target || (target.approvedRevisionId !== null && target.approvedRevisionId !== revision.id))) {
      return refundPlanningFailure("NOT_FOUND");
    }
    const selection = "recipient" in input && typeof input.recipient === "object" ? input.recipient : null;
    const lockedAuthorization = selection?.mode === "AUTHORIZED_ALTERNATIVE"
      ? await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM "SaleRefundRecipientAuthorization" WHERE id=${selection.recipientAuthorizationId}
        AND "settlementId"=${parent.id} AND "approvedRevisionId"=${revision.id} FOR UPDATE
      ` : [];

    const previous = await tx.saleSettlementCommand.findUnique({ where: { idempotencyKey: input.idempotencyKey } });
    if (previous) {
      const result = command.operation === "WITHDRAW_REFUND_PLAN" || command.operation === "REPLACE_REFUND_PLAN"
        ? interpretRefundManagementReplay(actorId, command, previous)
        : interpretRefundPlanningReplay(actorId, command, previous);
      return result ?? refundPlanningFailure("IDEMPOTENCY_CONFLICT");
    }
    if (await tx.refundMovementIncident.findFirst({
      where: { settlementId: parent.id, status: { not: "RESOLVED" },
        OR: [{ blockScope: "SETTLEMENT" }, ...(target ? [{ refundId: target.id }] : [])] },
      select: { id: true },
    })) return refundPlanningFailure("REFUND_INCIDENT");

    if (parent.currentApprovedRevisionId !== revision.id || revision.version !== input.expectedRevisionVersion) {
      return refundPlanningFailure("VERSION_CONFLICT");
    }
    if (parent.status !== "DRAFT" || revision.status !== "APPROVED" ||
        parent.cancellation.status !== "SETTLEMENT_PENDING" || !parent.cancellation.sale || !isCancellationEligibleSaleStatus(parent.cancellation.sale.status)) {
      return refundPlanningFailure("INELIGIBLE");
    }
    if (!revision.approvedAt || !revision.approvedById || !revision.approvedRetainedAmount?.eq(parent.approvedRetainedAmount) ||
        !revision.grossSnapshot.eq(parent.grossReceived) || revision.approvedReason !== parent.retentionReason ||
        revision.approvedById !== parent.retentionApprovedByUserId ||
        revision.approvedAt.getTime() !== parent.retentionApprovedAt?.getTime()) {
      return refundPlanningFailure("INVALID_FINANCIAL_EVIDENCE");
    }
    if (await tx.saleSettlementRevision.findFirst({
      where: { settlementId: parent.id, revisionNumber: { gt: 1 }, status: "DRAFT" }, select: { id: true },
    })) return refundPlanningFailure("OPEN_AMENDMENT");

    if (refunds.some(refund => !refund.approvedRevisionId ||
        ((refund.status === "PLANNED" || refund.status === "INITIATED") && refund.approvedRevisionId !== revision.id))) {
      return refundPlanningFailure("HISTORICAL_EVIDENCE");
    }
    if (management && target) {
      if (!isUnusedRefundPlan(target)) {
        return refundPlanningFailure("REFUND_INELIGIBLE");
      }
      if (target.version !== management.input.expectedRefundVersion) return refundPlanningFailure("REFUND_VERSION_CONFLICT");
    }
    let live;
    try {
      live = await loadSettlementFinancialEvidence(tx, input.saleId, parent.cancellation.sale.advancePayment);
    } catch (error) {
      if (error instanceof Error && ["INVALID_MONEY", "MONEY_OVERFLOW", "INCONSISTENT_FINANCIAL_EVIDENCE"].includes(error.message)) {
        return refundPlanningFailure("INVALID_FINANCIAL_EVIDENCE");
      }
      throw error;
    }
    const reconciliation = reconcileSettlementEvidence(revision, live).status;
    if (reconciliation !== "MATCH") return refundPlanningFailure(reconciliation === "STALE" ? "STALE_FINANCIAL_EVIDENCE" : "INVALID_FINANCIAL_EVIDENCE");

    let available;
    try {
      ({ operationalAvailable: available } = calculateSettlementFinancials({
        advance: live.evidence.advance,
        payments: live.evidence.payments.map(payment => ({ amount: payment.amount, status: "POSTED" })),
        retained: parent.approvedRetainedAmount.toFixed(2),
        refunds: refunds.map(refund => ({
          ...refund, amount: refund.amount.toString(),
          reversals: refund.reversals.map(reversal => ({ id: reversal.id, amount: reversal.amount.toString(),
            awaitingClearance: reversal.movementAttemptId !== null && reversal.clearance === null })),
        })),
      }));
    } catch {
      return refundPlanningFailure("HISTORICAL_EVIDENCE");
    }

    const evidence = { settlementId: parent.id, approvedRevisionId: revision.id };
    const success = { success: true as const, approvedRevisionId: revision.id, revisionVersion: revision.version, replayed: false };
    let refundId: string | null = null;
    let authorizationId: string | null = null;
    let authorizingAdminId: string | null = null;
    let recipientBasis: "SALE_CUSTOMER_SNAPSHOT" | "LINKED_CUSTOMER_CURRENT" | "AUTHORIZED_ALTERNATIVE";
    let reason: string;
    const terminalReason = command.operation === "WITHDRAW_REFUND_PLAN" ? command.input.withdrawalReason :
      command.operation === "REPLACE_REFUND_PLAN" ? command.input.replacementReason : null;
    const terminalStatus = operation === "WITHDRAW_REFUND_PLAN" ? "WITHDRAWN" : "SUPERSEDED";
    const terminalVersion = management ? management.input.expectedRefundVersion + 1 : null;
    const transition = async () => {
      if (!target || terminalVersion === null || terminalReason === null) throw new Error("Missing refund transition evidence");
      await tx.saleRefund.update({
        where: { id: target.id },
        data: { status: terminalStatus, version: terminalVersion, terminalByUserId: actorId, terminalAt: new Date(), terminalReason },
      });
    };
    if (command.operation === "AUTHORIZE_REFUND_RECIPIENT") {
      const { planIntentId, recipient, authorizationReason, amount, method } = command.input;
      if (await tx.saleRefundRecipientAuthorization.findFirst({
        where: { ...evidence, planIntentId }, select: { id: true },
      })) return refundPlanningFailure("INTENT_CONFLICT");
      const authorization = await tx.saleRefundRecipientAuthorization.create({
        data: { ...evidence, planIntentId, recipient, amount, method, reason: authorizationReason, authorizedByUserId: actorId,
          intentVersion: 1, intentDigest: refundRecipientIntentDigest({ ...evidence, planIntentId, recipient, amount, method }) },
        select: { id: true },
      });
      authorizationId = authorization.id;
      authorizingAdminId = actorId;
      recipientBasis = "AUTHORIZED_ALTERNATIVE";
      reason = authorizationReason;
    } else if (command.operation === "WITHDRAW_REFUND_PLAN") {
      await transition();
      reason = command.input.withdrawalReason;
      recipientBasis = target!.recipientBasis!;
    } else {
      const { recipient: selection } = command.input;
      const { purpose, amount, method } = command.operation === "REPLACE_REFUND_PLAN"
        ? { purpose: command.input.replacementPurpose, amount: command.input.replacementAmount, method: command.input.replacementMethod }
        : command.input;
      let recipient: string;
      let authorizedPlanIntentId: string | null = null;
      if (selection.mode === "AUTHORIZED_ALTERNATIVE") {
        if (!lockedAuthorization.length) return refundPlanningFailure("INVALID_AUTHORIZATION");
        const authorization = await tx.saleRefundRecipientAuthorization.findUniqueOrThrow({
          where: { id: selection.recipientAuthorizationId },
          include: { _count: { select: { consumingPlans: true } } },
        });
        if (authorization.intentVersion !== 1 || authorization.planIntentId !== selection.planIntentId ||
            !authorization.amount.eq(amount) || authorization.method !== method ||
            authorization.intentDigest !== refundRecipientIntentDigest({ ...evidence,
              planIntentId: selection.planIntentId, recipient: authorization.recipient, amount, method })) {
          return refundPlanningFailure("INVALID_AUTHORIZATION");
        }
        if (authorization._count.consumingPlans) return refundPlanningFailure("AUTHORIZATION_CONSUMED");
        authorizationId = authorization.id;
        authorizingAdminId = authorization.authorizedByUserId;
        authorizedPlanIntentId = selection.planIntentId;
        recipient = authorization.recipient;
        recipientBasis = "AUTHORIZED_ALTERNATIVE";
      } else {
        const sale = await tx.sale.findUniqueOrThrow({
          where: { id: input.saleId },
          select: { customer: { select: { fullName: true } }, customerSnapshot: { select: { fullName: true } } },
        });
        const resolved = resolveOriginalRefundRecipient(sale.customerSnapshot?.fullName ?? null, sale.customer.fullName);
        if (!resolved) return refundPlanningFailure("INVALID_RECIPIENT");
        ({ recipient, recipientBasis } = resolved);
      }
      if (!fitsRefundReservation(amount, available, target ? target.amount : undefined)) {
        return refundPlanningFailure("INSUFFICIENT_CAPACITY");
      }
      if (target) await transition();
      const refund = await tx.saleRefund.create({
        data: {
          ...evidence, amount, method, purpose, recipient, recipientBasis, recipientAuthorizationId: authorizationId,
          authorizedPlanIntentId, idempotencyKey: input.idempotencyKey, requestedByUserId: actorId, status: "PLANNED", version: 1,
          replacesRefundId: target ? target.id : null,
        }, select: { id: true },
      }).catch(error => {
        if (uniqueField(error, "idempotencyKey", "SaleRefund_idempotencyKey_key")) throw new SettlementWriteRace();
        throw error;
      });
      refundId = refund.id;
      reason = purpose;
    }

    const committed = await tx.saleSettlementCommand.create({
      data: {
        operation, actorId, settlementId: parent.id, revisionId: revision.id, expectedVersion: revision.version,
        resultVersion: revision.version, idempotencyKey: input.idempotencyKey,
        payloadDigest: command.operation === "WITHDRAW_REFUND_PLAN" || command.operation === "REPLACE_REFUND_PLAN"
          ? refundManagementCommandDigest(actorId, command) : refundPlanningCommandDigest(actorId, command),
        targetRefundId: target ? target.id : null, expectedRefundVersion: management?.input.expectedRefundVersion,
        recipientAuthorizationId: authorizationId, resultRefundId: refundId, resultRefundVersion: refundId ? 1 : terminalVersion,
      }, select: { id: true },
    }).catch(error => {
      if (uniqueField(error, "idempotencyKey", "SaleSettlementCommand_idempotencyKey_key")) throw new SettlementWriteRace();
      throw error;
    });

    if (management && target && terminalVersion !== null) {
      const replacement = management.operation === "REPLACE_REFUND_PLAN" ? management.input : null;
      await tx.auditLog.create({ data: {
        userId: actorId, action: replacement ? "SALE_REFUND_PLAN_REPLACED" : "SALE_REFUND_PLAN_WITHDRAWN",
        entityType: "SaleRefund", entityId: target.id, reason: terminalReason,
        beforeData: { status: target.status, refundVersion: target.version, amount: target.amount.toFixed(2),
          method: target.method, purpose: target.purpose, recipientBasis: target.recipientBasis,
          recipientAuthorizationId: target.recipientAuthorizationId },
        afterData: { ...evidence, saleId: input.saleId, cancellationId: input.cancellationId, commandId: committed.id,
          revisionVersion: revision.version, refundId: target.id, status: terminalStatus, refundVersion: terminalVersion,
          releasedReservation: target.amount.toFixed(2),
          netReservationChange: target.amount.negated().plus(replacement?.replacementAmount ?? "0").toFixed(2),
          successor: replacement ? { refundId, status: "PLANNED", refundVersion: 1, amount: replacement.replacementAmount,
            method: replacement.replacementMethod, purpose: replacement.replacementPurpose, recipientBasis,
            recipientAuthorizationId: authorizationId, authorizingAdminId } : null },
      } });
      const result = { ...success, refundId: target.id, refundVersion: terminalVersion };
      return refundId ? { ...result, successorRefundId: refundId, successorRefundVersion: 1 } : result;
    }

    await tx.auditLog.create({ data: {
      userId: actorId, action: refundId ? "SALE_REFUND_PLAN_CREATED" : "SALE_REFUND_RECIPIENT_AUTHORIZED",
      entityType: refundId ? "SaleRefund" : "SaleRefundRecipientAuthorization",
      entityId: refundId ?? authorizationId!, reason,
      afterData: {
        ...evidence, saleId: input.saleId, cancellationId: input.cancellationId, refundId,
        recipientAuthorizationId: authorizationId, authorizingAdminId, commandId: committed.id,
        amount: "amount" in input ? input.amount : null, method: "method" in input ? input.method : null,
        recipientBasis, revisionVersion: revision.version, refundVersion: refundId ? 1 : null,
      },
    } });
    return refundId ? { ...success, refundId, refundVersion: 1 } : { ...success, authorizationId: authorizationId! };
  }, databaseFailure);
}
