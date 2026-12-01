import type { Prisma } from "@/generated/prisma/client";
import { settlementCapability } from "./sale-settlement-capabilities";
import type {
  SaleSettlementDetails, SettlementBlock, SettlementCapability, SettlementRefundDetails, SettlementRevisionDetails,
} from "./sale-settlement-details";

type History = NonNullable<SaleSettlementDetails["executionHistory"]>;
type Actions = NonNullable<SaleSettlementDetails["executionActions"]>;

export async function readRefundExecutionActions(tx: Prisma.TransactionClient, input: {
  settlementId: string;
  reviewingAdminId: string;
  terminal: boolean;
  current: SettlementRevisionDetails | null;
  revisions: SettlementRevisionDetails[];
  ordinary: SettlementBlock[];
  plans: SettlementRefundDetails[];
  history: History;
  returnEvidence: SaleSettlementDetails["executionReturnEvidence"];
}): Promise<Actions> {
  const enabled = !input.terminal && process.env.REFUND_CASH_COMMANDS_ENABLED === "true";
  const paused = process.env.REFUND_CASH_NEW_CLAIMS_PAUSED === "true";
  const configured = enabled ? await tx.refundReferenceNamespace.findMany({
    where: { active: true, OR: [{ kind: "PHYSICAL_CASH" }, { kind: "BANK", originatingAccount: { active: true } }] },
    orderBy: [{ issuerKey: "asc" }, { id: "asc" }],
    select: { id: true, kind: true, issuerKey: true, originatingAccount: { select: { maskedLabel: true } } },
  }) : [];
  const namespaces = configured.filter(row => row.kind !== "SYSTEM_CASH").map(row => ({
    id: row.id, kind: row.kind as "BANK" | "PHYSICAL_CASH", issuer: row.issuerKey, maskedOrigin: row.originatingAccount?.maskedLabel ?? null,
  }));
  const reviewedDestinations = enabled ? await tx.$queryRaw<{ id: string; refundId: string; namespaceId: string; maskedDestination: string }[]>`
    WITH latest AS (
      SELECT DISTINCT ON (v."refundId") v.id,v."refundId",v."forwardSequence",v."originatingAccountId",v."maskedDestination",
        c."movementEvidence"->'evidence'->>'namespaceId' AS "namespaceId"
      FROM "RefundDestinationVerification" v JOIN "SaleSettlementCommand" c ON c.id=v."commandId"
      WHERE v."settlementId"=${input.settlementId}
      ORDER BY v."refundId",v."forwardSequence" DESC,v."verifiedAt" DESC,v.id DESC
    )
    SELECT v.id,v."refundId",v."namespaceId",v."maskedDestination" FROM latest v
    JOIN "RefundReferenceNamespace" ns ON ns.id=v."namespaceId" AND ns.active AND ns.kind='BANK'
      AND ns."originatingAccountId"=v."originatingAccountId"
    JOIN "RefundOriginAccount" a ON a.id=v."originatingAccountId" AND a.active
    WHERE v."forwardSequence"=1+COALESCE((SELECT max(sequence) FROM "RefundMovementAttempt"
      WHERE "refundId"=v."refundId" AND direction='FORWARD'),0)
  ` : [];
  const exceptionDigest = input.returnEvidence?.reviewDigest;
  const reviewedExceptions = enabled && exceptionDigest ? await tx.$queryRaw<{ id: string; refundId: string }[]>`
    WITH latest AS (
      SELECT DISTINCT ON (e."refundId") e.id,e."refundId",e."scopeDigest",e."forwardSequence"
      FROM "RefundReturnException" e WHERE e."settlementId"=${input.settlementId}
      ORDER BY e."refundId",e."forwardSequence" DESC,e."approvedAt" DESC,e.id DESC
    )
    SELECT e.id,e."refundId" FROM latest e WHERE e."scopeDigest"=${exceptionDigest}
      AND e."forwardSequence"=1+COALESCE((SELECT max(sequence) FROM "RefundMovementAttempt"
        WHERE "refundId"=e."refundId" AND direction='FORWARD'),0)
  ` : [];
  const destinationByRefund = new Map(reviewedDestinations.map(row => [row.refundId,row]));
  const exceptionByRefund = new Map(reviewedExceptions.map(row => [row.refundId,row.id]));
  const proofNamespaces = enabled ? await tx.$queryRaw<{ attemptId: string; namespaceId: string }[]>`
    SELECT a.id AS "attemptId", c."movementEvidence"->'evidence'->>'namespaceId' AS "namespaceId"
    FROM "RefundMovementAttempt" a
    JOIN "RefundDestinationVerification" v ON v.id=a."destinationVerificationId"
    JOIN "SaleSettlementCommand" c ON c.id=v."commandId"
    WHERE a."settlementId"=${input.settlementId}
    UNION ALL
    SELECT a.id AS "attemptId", c."movementEvidence"->'evidence'->>'namespaceId' AS "namespaceId"
    FROM "RefundMovementAttempt" a
    JOIN "SaleSettlementCommand" c ON c."movementAttemptId"=a.id AND c.operation='CLAIM_REFUND_RECOVERY'
    WHERE a."settlementId"=${input.settlementId} AND c."movementEvidence"->'evidence'->>'namespaceId' IS NOT NULL
  ` : [];
  const proofNamespaceByAttempt = new Map(proofNamespaces.map(row => [row.attemptId,row.namespaceId]));
  const revisionById = new Map(input.revisions.map(row => [row.id,row]));
  const activeIncidents = input.history.incidents.filter(row => row.status !== "RESOLVED");
  const plans = input.plans.map(plan => {
    const attempts = input.history.attempts.filter(row => row.refundId === plan.id);
    const forward = attempts.filter(row => row.direction === "FORWARD").at(-1);
    const recovery = attempts.filter(row => row.direction === "RECOVERY").at(-1);
    const revision = plan.approvedRevisionId ? revisionById.get(plan.approvedRevisionId) : undefined;
    const incident = activeIncidents.some(row => row.blockScope === "SETTLEMENT" || row.refundId === plan.id);
    const reviewedDestination = destinationByRefund.get(plan.id);
    const exceptionId = exceptionByRefund.get(plan.id) ?? null;
    const base: SettlementBlock[] = [
      ...(input.terminal ? ["INELIGIBLE_LIFECYCLE" as const] : !enabled ? ["EXECUTION_DISABLED" as const] : []),
      ...(plan.historical || !revision || !plan.version ? ["HISTORICAL_EVIDENCE" as const] : []),
    ];
    const gate = (reasons: SettlementBlock[] = []): SettlementCapability => settlementCapability([...base, ...reasons], revision, plan.version);
    const claimBlocks: SettlementBlock[] = [...input.ordinary,
      ...(plan.approvedRevisionId !== input.current?.id ? ["OLD_APPROVAL" as const] : []),
      ...(incident ? ["REFUND_INCIDENT" as const] : []),
      ...((plan.status === "PLANNED" && !forward) || (plan.status === "INITIATED" && forward?.status === "VERIFIED_NO_MOVEMENT")
        ? [] : ["MOVEMENT_STATE_MISMATCH" as const]),
    ];
    const hasBankNamespace = namespaces.some(row => row.kind === "BANK");
    const active = (attempt?: History["attempts"][number]) => attempt?.status === "OPEN" || attempt?.status === "UNCERTAIN";
    const movement = (allowed: boolean, disallowIncident = true) => gate([
      ...(!allowed ? ["MOVEMENT_STATE_MISMATCH" as const] : []),
      ...(incident && disallowIncident ? ["REFUND_INCIDENT" as const] : []),
    ]);
    return {
      refundId: plan.id, forwardAttemptId: forward?.id ?? null, forwardAttemptVersion: forward?.version ?? null,
      recoveryAttemptId: recovery?.id ?? null, recoveryAttemptVersion: recovery?.version ?? null,
      returnExceptionId: exceptionId, destinationVerificationId: reviewedDestination?.id ?? null,
      reviewedNamespaceId: reviewedDestination?.namespaceId ?? null,
      reviewedMaskedDestination: reviewedDestination?.maskedDestination ?? null,
      forwardProofNamespaceId: forward ? proofNamespaceByAttempt.get(forward.id) ?? null : null,
      recoveryProofNamespaceId: recovery ? proofNamespaceByAttempt.get(recovery.id) ?? null : null,
      claim: gate([...claimBlocks,
        ...(paused ? ["EXECUTION_DISABLED" as const] : []),
        ...(!input.returnEvidence?.resolved && !exceptionId ? ["RETURNS_EXCEPTION_REQUIRED" as const] : []),
        ...(plan.method === "BANK_TRANSFER" && !reviewedDestination ? ["DESTINATION_VERIFICATION_REQUIRED" as const] : []),
      ]),
      approveReturnException: gate([...claimBlocks, ...(input.returnEvidence && !input.returnEvidence.resolved
        ? [] : ["MOVEMENT_STATE_MISMATCH" as const])]),
      verifyDestination: gate([...claimBlocks,
        ...(plan.method !== "BANK_TRANSFER" ? ["MOVEMENT_STATE_MISMATCH" as const] : []),
        ...(!hasBankNamespace ? ["REFERENCE_NAMESPACE_UNAVAILABLE" as const] : []),
      ]),
      confirm: movement(plan.status === "INITIATED" && active(forward)),
      markUncertain: movement(plan.status === "INITIATED" && active(forward), false),
      verifyNoMovement: movement(plan.status === "INITIATED" && active(forward)),
      close: movement(plan.status === "INITIATED" && forward?.status === "VERIFIED_NO_MOVEMENT"),
      openIncident: gate(),
      claimRecovery: gate([
        ...(paused ? ["EXECUTION_DISABLED" as const] : []),
        ...(incident ? ["REFUND_INCIDENT" as const] : []),
        ...((plan.status === "PAID" || plan.status === "PARTIALLY_REVERSED") && forward?.status === "CONFIRMED" && !active(recovery)
          ? [] : ["MOVEMENT_STATE_MISMATCH" as const]),
      ]),
      markRecoveryUncertain: movement(active(recovery), false),
      verifyRecoveryFailed: movement(active(recovery)),
      confirmRecovery: movement(active(recovery)),
      recoveries: input.history.recoveries.filter(row => row.refundId === plan.id && row.attemptId !== null)
        .flatMap(row => {
          const attempt = attempts.find(record => record.id === row.attemptId);
          return attempt ? [{ reversalId: row.id, attemptId: attempt.id, attemptVersion: attempt.version,
            clear: movement(row.cleared === false && attempt.status === "CONFIRMED") }] : [];
        }),
    };
  });
  return { reviewingAdminId: input.reviewingAdminId, namespaces, plans, incidents: input.history.incidents.map(row => {
    const plan = input.plans.find(record => record.id === row.refundId);
    const attempt = input.history.attempts.find(record => record.id === row.relatedAttemptId);
    const status = attempt?.status;
    const projection = plans.find(record => record.refundId === row.refundId);
    const matchingAttempt = (projection?.forwardAttemptId ?? null) === row.relatedAttemptId ||
      (attempt?.direction === "RECOVERY" && projection?.recoveryAttemptId === row.relatedAttemptId);
    const recoveryState = attempt?.direction === "RECOVERY" && (plan?.status === "PAID" || plan?.status === "PARTIALLY_REVERSED");
    const eligible = enabled && matchingAttempt && Boolean(plan && !plan.historical);
    return { id: row.id, review: eligible && row.status === "OPEN",
      resolveNoMovement: eligible && row.kind === "DISPUTED_MOVEMENT" && row.status === "UNDER_REVIEW" &&
        (plan?.status === "PLANNED" || plan?.status === "INITIATED" || recoveryState) && status !== "CONFIRMED",
      reconcileOrdinaryMovement: eligible && row.kind === "DISPUTED_MOVEMENT" && row.status === "UNDER_REVIEW" &&
        (plan?.status === "INITIATED" || recoveryState) && (status === "OPEN" || status === "UNCERTAIN") &&
        !activeIncidents.some(other => other.id !== row.id && (other.refundId === row.refundId || other.blockScope === "SETTLEMENT")),
    };
  }) };
}
