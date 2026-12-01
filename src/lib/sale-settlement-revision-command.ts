import { createHash } from "node:crypto";
import { z } from "zod";
import { parseSettlementMoney } from "./sale-settlement-financials";

const identifier = z.string().trim().min(1).max(100);
export const approveSettlementInput = z.strictObject({
  saleId: identifier, cancellationId: identifier, settlementId: identifier, revisionId: identifier,
  expectedVersion: z.int().positive().max(2_147_483_646), idempotencyKey: identifier,
});

const amount = z.string().max(13).transform((value, ctx) => {
  try {
    return parseSettlementMoney(value).toFixed(2);
  } catch {
    ctx.addIssue({ code: "custom", message: "Enter an exact amount with up to two decimal places." });
    return z.NEVER;
  }
});
const optionalText = (limit: number) => z.string().trim().max(limit).nullish().transform(value => value || null);

export const proposeSettlementInput = approveSettlementInput.extend({
  proposedRetainedAmount: amount,
  retentionReason: optionalText(2_000),
  supportingReference: optionalText(200),
}).superRefine((input, ctx) => {
  if (input.proposedRetainedAmount !== "0.00" && (!input.retentionReason || !input.supportingReference)) {
    ctx.addIssue({ code: "custom", message: "Positive retention requires a reason and supporting reference." });
  }
});

export type RevisionScope = z.infer<typeof approveSettlementInput>;
export type RevisionMutation =
  | { operation: "PROPOSE"; input: z.infer<typeof proposeSettlementInput> }
  | { operation: "APPROVE"; input: RevisionScope };

export function revisionCommandDigest(actorId: string, mutation: RevisionMutation) {
  const { saleId, cancellationId, settlementId, revisionId, expectedVersion } = mutation.input;
  const proposal = mutation.operation === "PROPOSE" ? {
    proposedRetainedAmount: mutation.input.proposedRetainedAmount,
    retentionReason: mutation.input.retentionReason,
    supportingReference: mutation.input.supportingReference,
  } : null;
  return createHash("sha256").update(JSON.stringify({
    version: 1, operation: mutation.operation, actorId, saleId, cancellationId,
    settlementId, revisionId, expectedVersion, proposal,
  })).digest("hex");
}
export function hasExplicitSettlementProposal(
  scope: Omit<RevisionScope, "idempotencyKey" | "expectedVersion">,
  version: number,
  proposal: {
    actorId: string; proposedRetainedAmount: string;
    retentionReason: string | null; supportingReference: string | null;
  },
  commands: readonly { actorId: string; expectedVersion: number | null; resultVersion: number; payloadDigest: string }[],
) {
  if (commands.length !== 1) return false;
  const [command] = commands;
  const { actorId, ...values } = proposal;
  const parsed = proposeSettlementInput.safeParse({
    ...scope, ...values, expectedVersion: command.expectedVersion, idempotencyKey: "evidence",
  });
  return command.actorId === actorId && command.resultVersion === version &&
    command.expectedVersion === version - 1 && parsed.success &&
    parsed.data.retentionReason === values.retentionReason &&
    parsed.data.supportingReference === values.supportingReference &&
    revisionCommandDigest(actorId, { operation: "PROPOSE", input: parsed.data }) === command.payloadDigest;
}
