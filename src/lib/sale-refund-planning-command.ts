import { createHash } from "node:crypto";
import { z } from "zod";
import { parseSettlementMoney } from "./sale-settlement-financials";

const bounded = (limit: number) => z.string().trim().min(1).max(limit).refine(value => !value.includes("\0"));
const method = z.enum(["CASH", "BANK_TRANSFER"]);
const amount = z.string().max(13).transform((value, ctx) => {
  try {
    const parsed = parseSettlementMoney(value);
    if (parsed.gt(0)) return parsed.toFixed(2);
  } catch {
    // The same validation error applies to any unsupported amount.
  }
  ctx.addIssue({ code: "custom", message: "Enter a positive amount with up to two decimal places." });
  return z.NEVER;
});
const scope = {
  saleId: bounded(100), cancellationId: bounded(100), settlementId: bounded(100),
  approvedRevisionId: bounded(100), expectedRevisionVersion: z.int().positive().max(2_147_483_647),
  amount, method,
};
const recipientSelection = z.discriminatedUnion("mode", [
  z.strictObject({ mode: z.literal("ORIGINAL_CUSTOMER") }),
  z.strictObject({ mode: z.literal("AUTHORIZED_ALTERNATIVE"), recipientAuthorizationId: bounded(100), planIntentId: bounded(100) }),
]);
export const authorizeRefundRecipientInput = z.strictObject({
  ...scope, planIntentId: bounded(100), recipient: bounded(200), authorizationReason: bounded(2_000),
  idempotencyKey: bounded(100),
});
export const createRefundPlanInput = z.strictObject({
  ...scope, purpose: bounded(2_000), idempotencyKey: bounded(64),
  recipient: recipientSelection,
});
const { amount: refundAmount, method: refundMethod, ...revisionScope } = scope;
const target = {
  ...revisionScope, refundId: bounded(100), expectedRefundVersion: z.int().positive().max(2_147_483_647),
  idempotencyKey: bounded(64),
};
export const withdrawRefundPlanInput = z.strictObject({ ...target, withdrawalReason: bounded(2_000) });
export const replaceRefundPlanInput = z.strictObject({
  ...target, replacementReason: bounded(2_000), replacementAmount: refundAmount, replacementMethod: refundMethod,
  replacementPurpose: bounded(2_000), recipient: recipientSelection,
});
export type RefundManagementCommand =
  | { operation: "WITHDRAW_REFUND_PLAN"; input: z.infer<typeof withdrawRefundPlanInput> }
  | { operation: "REPLACE_REFUND_PLAN"; input: z.infer<typeof replaceRefundPlanInput> };
export type RefundPlanningCommand =
  | { operation: "AUTHORIZE_REFUND_RECIPIENT"; input: z.infer<typeof authorizeRefundRecipientInput> }
  | { operation: "CREATE_REFUND_PLAN"; input: z.infer<typeof createRefundPlanInput> };

function sha256(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value), "utf8").digest("hex");
}

export function isRefundCapacityGuard(cause?: { originalCode?: string; originalMessage?: string }) {
  return cause?.originalCode === "23514" &&
    cause.originalMessage === "Refund evidence is unsupported or exceeds the approved obligation";
}

export function isUnusedRefundPlan(refund: {
  status: string; version: number | null; recipientBasis: string | null; purpose: string | null;
  reference: string | null; initiatedAt: unknown; paidAt: unknown; confirmedByUserId: string | null;
  failedAt: unknown; failureReason: string | null; reversals: readonly unknown[]; terminalAt: unknown;
  terminalByUserId: string | null; terminalReason: string | null; supersededByRevisionId: string | null;
  _count: { replacementRefunds: number };
}) {
  return refund.status === "PLANNED" && refund.version !== null && refund.version < 2_147_483_647 &&
    Boolean(refund.recipientBasis && refund.purpose) && refund.reference === null &&
    !refund.initiatedAt && !refund.paidAt && !refund.confirmedByUserId && !refund.failedAt &&
    refund.failureReason === null && !refund.reversals.length && !refund.terminalAt && !refund.terminalByUserId &&
    refund.terminalReason === null && !refund.supersededByRevisionId && !refund._count.replacementRefunds;
}

export function refundRecipientIntentDigest(input: {
  settlementId: string; approvedRevisionId: string; amount: string;
  method: string; recipient: string; planIntentId: string;
}) {
  return sha256([1, input.settlementId, input.approvedRevisionId, input.amount, input.method, input.recipient, input.planIntentId]);
}

export function refundPlanningCommandDigest(actorId: string, command: RefundPlanningCommand) {
  const { saleId, cancellationId, settlementId, approvedRevisionId, expectedRevisionVersion, amount, method } = command.input;
  const payload = command.operation === "AUTHORIZE_REFUND_RECIPIENT"
    ? [command.input.planIntentId, command.input.recipient, command.input.authorizationReason]
    : [command.input.purpose, command.input.recipient.mode,
      ...(command.input.recipient.mode === "AUTHORIZED_ALTERNATIVE"
        ? [command.input.recipient.recipientAuthorizationId, command.input.recipient.planIntentId] : [])];
  return sha256([1, command.operation, actorId, saleId, cancellationId, settlementId, approvedRevisionId,
    expectedRevisionVersion, amount, method, payload]);
}

export function refundManagementCommandDigest(actorId: string, command: RefundManagementCommand) {
  const { saleId, cancellationId, settlementId, approvedRevisionId, expectedRevisionVersion, refundId, expectedRefundVersion } = command.input;
  const terms = command.operation === "WITHDRAW_REFUND_PLAN" ? [command.input.withdrawalReason] : [
    command.input.replacementReason, command.input.replacementAmount, command.input.replacementMethod,
    command.input.replacementPurpose, command.input.recipient.mode,
    ...(command.input.recipient.mode === "AUTHORIZED_ALTERNATIVE"
      ? [command.input.recipient.recipientAuthorizationId, command.input.recipient.planIntentId] : []),
  ];
  return sha256([1, command.operation, actorId, saleId, cancellationId, settlementId, approvedRevisionId,
    expectedRevisionVersion, refundId, expectedRefundVersion, terms]);
}

export function interpretRefundManagementReplay(actorId: string, command: RefundManagementCommand, stored: {
  operation: string; actorId: string; settlementId: string | null; revisionId: string;
  expectedVersion: number | null; resultVersion: number; payloadDigest: string;
  targetRefundId: string | null; expectedRefundVersion: number | null;
  recipientAuthorizationId: string | null; resultRefundId: string | null; resultRefundVersion: number | null;
}) {
  const { input } = command;
  if (stored.operation !== command.operation || stored.actorId !== actorId ||
      stored.settlementId !== input.settlementId || stored.revisionId !== input.approvedRevisionId ||
      stored.expectedVersion !== input.expectedRevisionVersion || stored.resultVersion !== input.expectedRevisionVersion ||
      stored.targetRefundId !== input.refundId || stored.expectedRefundVersion !== input.expectedRefundVersion ||
      stored.payloadDigest !== refundManagementCommandDigest(actorId, command)) return null;

  const result = { success: true as const, approvedRevisionId: stored.revisionId, revisionVersion: stored.resultVersion, replayed: true };
  const terminalVersion = input.expectedRefundVersion + 1;
  if (command.operation === "WITHDRAW_REFUND_PLAN") {
    return stored.resultRefundId === null && stored.recipientAuthorizationId === null && stored.resultRefundVersion === terminalVersion
      ? { ...result, refundId: input.refundId, refundVersion: terminalVersion } : null;
  }
  const selection = command.input.recipient;
  const authorizationId = selection.mode === "AUTHORIZED_ALTERNATIVE" ? selection.recipientAuthorizationId : null;
  return stored.resultRefundId && stored.resultRefundId !== input.refundId && stored.resultRefundVersion === 1 &&
    stored.recipientAuthorizationId === authorizationId
    ? { ...result, refundId: input.refundId, refundVersion: terminalVersion, successorRefundId: stored.resultRefundId, successorRefundVersion: 1 }
    : null;
}

export function resolveOriginalRefundRecipient(snapshot: string | null, linked: string) {
  // PostgreSQL btrim considers ASCII spaces when deciding snapshot precedence.
  const preferred = snapshot !== null && snapshot.replace(/^ +| +$/g, "") !== "";
  const recipient = preferred ? snapshot : linked;
  if (!recipient?.trim() || [...recipient].length > 200 || recipient.includes("\0")) return null;
  return { recipient, recipientBasis: preferred ? "SALE_CUSTOMER_SNAPSHOT" as const : "LINKED_CUSTOMER_CURRENT" as const };
}

export function interpretRefundPlanningReplay(actorId: string, command: RefundPlanningCommand, stored: {
  operation: string; actorId: string; settlementId: string | null; revisionId: string;
  expectedVersion: number | null; resultVersion: number; payloadDigest: string;
  recipientAuthorizationId: string | null; resultRefundId: string | null; resultRefundVersion: number | null;
}) {
  const { input } = command;
  if (stored.operation !== command.operation || stored.actorId !== actorId ||
      stored.settlementId !== input.settlementId || stored.revisionId !== input.approvedRevisionId ||
      stored.expectedVersion !== input.expectedRevisionVersion || stored.resultVersion !== input.expectedRevisionVersion ||
      stored.payloadDigest !== refundPlanningCommandDigest(actorId, command)) return null;

  const result = { success: true as const, approvedRevisionId: stored.revisionId, revisionVersion: stored.resultVersion, replayed: true };
  if (command.operation === "AUTHORIZE_REFUND_RECIPIENT") {
    return stored.recipientAuthorizationId && stored.resultRefundId === null && stored.resultRefundVersion === null
      ? { ...result, authorizationId: stored.recipientAuthorizationId } : null;
  }
  const selection = command.input.recipient;
  const authorization = selection.mode === "AUTHORIZED_ALTERNATIVE" ? selection.recipientAuthorizationId : null;
  return stored.resultRefundId && stored.resultRefundVersion === 1 && stored.recipientAuthorizationId === authorization
    ? { ...result, refundId: stored.resultRefundId, refundVersion: stored.resultRefundVersion } : null;
}
