import { createHash } from "node:crypto";
import { z } from "zod";
import { canonicalSettlementEvidence } from "./sale-settlement-evidence";
import { parseSettlementMoney } from "./sale-settlement-financials";

const identifier = z.string().trim().min(1).max(100);
export const initializeSettlementInput = z.strictObject({
  saleId: identifier,
  cancellationId: identifier,
  settlementId: identifier,
  idempotencyKey: identifier,
  expectedVersion: z.union([z.null(), z.int().positive().max(2_147_483_647)]),
});

export type InitializeSettlementInput = z.infer<typeof initializeSettlementInput>;

export function initializeSettlementDigest(actorId: string, input: InitializeSettlementInput) {
  const { saleId, cancellationId, settlementId, expectedVersion } = input;
  return createHash("sha256").update(JSON.stringify({
    version: 1, operation: "INITIALIZE", actorId, saleId, cancellationId,
    settlementId, expectedVersion,
  })).digest("hex");
}

export function matchesInitializationReplay(
  command: {
    operation: string; actorId: string; expectedVersion: number | null;
    resultVersion: number; payloadDigest: string;
    revision: { settlementId: string; revisionNumber: number };
  },
  actorId: string,
  input: InitializeSettlementInput,
) {
  return command.operation === "INITIALIZE" && command.actorId === actorId &&
    command.expectedVersion === input.expectedVersion && command.resultVersion === 1 &&
    command.revision.settlementId === input.settlementId && command.revision.revisionNumber === 1 &&
    command.payloadDigest === initializeSettlementDigest(actorId, input);
}

export function canInitializeSettlement(parent: {
  status: string;
  approvedRetainedAmount: { toString(): string };
  retentionReason: string | null;
  retentionApprovedAt: Date | null;
  retentionApprovedByUserId: string | null;
  completedAt: Date | null;
  completedByUserId: string | null;
  currentApprovedRevisionId: string | null;
  _count: { refunds: number };
}) {
  return parent.status === "DRAFT" && parent.approvedRetainedAmount.toString() === "0" &&
    parent.retentionReason === null && parent.retentionApprovedAt === null &&
    parent.retentionApprovedByUserId === null && parent.completedAt === null &&
    parent.completedByUserId === null && parent.currentApprovedRevisionId === null &&
    parent._count.refunds === 0;
}

const evidenceIdentifier = z.string().min(1);
const storedEvidenceSchema = z.strictObject({
  version: z.literal(1),
  saleId: evidenceIdentifier,
  advance: z.string(),
  payments: z.array(z.strictObject({ id: evidenceIdentifier, amount: z.string() })),
});

type AuthoritativeEvidence = ReturnType<typeof canonicalSettlementEvidence>;

export function reconcileSettlementEvidence(
  captured: {
    financialEvidence: unknown;
    financialDigest: string;
    advanceSnapshot: { toString(): string };
    postedSnapshot: { toString(): string };
    grossSnapshot: { toString(): string };
  },
  current: AuthoritativeEvidence,
): { status: "MATCH" | "STALE" | "INVALID" } {
  const parsed = storedEvidenceSchema.safeParse(captured.financialEvidence);
  if (!parsed.success || parsed.data.saleId !== current.evidence.saleId) return { status: "INVALID" };
  try {
    const { saleId, advance, payments } = parsed.data;
    const original = canonicalSettlementEvidence(saleId, advance, payments);
    if (original.digest !== captured.financialDigest ||
        original.evidence.advance !== advance ||
        original.evidence.payments.some((payment, index) =>
          payment.id !== payments[index].id || payment.amount !== payments[index].amount) ||
        !parseSettlementMoney(captured.advanceSnapshot.toString()).eq(advance) ||
        !parseSettlementMoney(captured.postedSnapshot.toString()).eq(original.posted) ||
        !parseSettlementMoney(captured.grossSnapshot.toString()).eq(original.gross)) {
      return { status: "INVALID" };
    }
    return { status: original.digest === current.digest &&
      advance === current.evidence.advance && original.posted === current.posted &&
      original.gross === current.gross ? "MATCH" : "STALE" };
  } catch {
    return { status: "INVALID" };
  }
}
