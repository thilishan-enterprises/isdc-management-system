import { createHash } from "node:crypto";
import { z } from "zod";
import { approveSettlementInput, proposeSettlementInput, revisionCommandDigest } from "./sale-settlement-revision-command";

const reason = z.string().trim().min(1).max(2000).refine(value => !value.includes("\0"));
const predecessor = {
  currentApprovedRevisionId: approveSettlementInput.shape.revisionId,
  expectedApprovedRevisionVersion: z.int().positive().max(2_147_483_647),
};
export const openAmendmentInput = approveSettlementInput.omit({ revisionId: true, expectedVersion: true })
  .extend({ ...predecessor, amendmentReason: reason });
export const approveAmendmentInput = approveSettlementInput.extend(predecessor);
export const proposeAmendmentInput = proposeSettlementInput.safeExtend(predecessor);
export const discardAmendmentInput = approveAmendmentInput.extend({ discardReason: reason });

export type AmendmentMutation =
  | { operation: "OPEN_AMENDMENT"; input: z.infer<typeof openAmendmentInput> }
  | { operation: "PROPOSE"; input: z.infer<typeof proposeAmendmentInput> }
  | { operation: "APPROVE_AMENDMENT"; input: z.infer<typeof approveAmendmentInput> }
  | { operation: "DISCARD_AMENDMENT"; input: z.infer<typeof discardAmendmentInput> };

export function hasHistoricalRefundExecution(refund: {
  status: string; initiatedAt: Date | null; paidAt: Date | null; confirmedByUserId: string | null;
  failedAt: Date | null; failureReason: string | null; reference: string | null; reversals: readonly unknown[];
}) {
  return !["PLANNED", "WITHDRAWN", "SUPERSEDED"].includes(refund.status) ||
    Boolean(refund.initiatedAt || refund.paidAt || refund.confirmedByUserId || refund.failedAt ||
      refund.failureReason !== null || refund.reference !== null || refund.reversals.length);
}

export function classifyAmendmentGuard(cause?: { originalCode?: string; originalMessage?: string }) {
  if (cause?.originalCode !== "23514") return null;
  if (cause.originalMessage === "Refund execution or ambiguous history prevents amendment") return "REFUND_EXECUTION";
  if (cause.originalMessage === "Amendment approval requires the reviewed proposal command") return "INVALID_PROPOSAL";
  return null;
}

export function amendmentDigest(actorId: string, mutation: AmendmentMutation) {
  // PostgreSQL verifies the existing PROPOSE digest. Its revision ID binds the immutable predecessor;
  // the service separately checks that predecessor's immutable reviewed version, including on replay.
  if (mutation.operation === "PROPOSE") return revisionCommandDigest(actorId, mutation);
  const { input } = mutation;
  return createHash("sha256").update(JSON.stringify([
    1, mutation.operation, actorId, input.saleId, input.cancellationId, input.settlementId,
    input.currentApprovedRevisionId, input.expectedApprovedRevisionVersion,
    "revisionId" in input ? [input.revisionId, input.expectedVersion] : null,
    "amendmentReason" in input ? input.amendmentReason : "discardReason" in input ? input.discardReason : null,
  ]), "utf8").digest("hex");
}

export function amendmentReplay(actorId: string, mutation: AmendmentMutation, stored: {
  operation: string; actorId: string; revisionId: string; predecessorRevisionId: string | null;
  settlementId: string | null; expectedVersion: number | null; resultVersion: number; payloadDigest: string;
}, revision: { id: string; predecessorId: string | null; revisionNumber: number } | undefined) {
  const { input, operation } = mutation;
  const expected = "expectedVersion" in input ? input.expectedVersion : input.expectedApprovedRevisionVersion;
  const propose = operation === "PROPOSE";
  if (!revision || revision.revisionNumber < 2 || revision.predecessorId !== input.currentApprovedRevisionId ||
      revision.id !== stored.revisionId || ("revisionId" in input && revision.id !== input.revisionId) ||
      stored.operation !== operation || stored.actorId !== actorId ||
      stored.settlementId !== (propose ? null : input.settlementId) ||
      stored.predecessorRevisionId !== (propose ? null : input.currentApprovedRevisionId) ||
      stored.expectedVersion !== expected || stored.resultVersion !== (operation === "OPEN_AMENDMENT" ? 1 : expected + 1) ||
      stored.payloadDigest !== amendmentDigest(actorId, mutation)) return null;
  return { success: true as const, revisionId: stored.revisionId, version: stored.resultVersion,
    predecessorRevisionId: input.currentApprovedRevisionId, predecessorVersion: input.expectedApprovedRevisionVersion, replayed: true };
}
