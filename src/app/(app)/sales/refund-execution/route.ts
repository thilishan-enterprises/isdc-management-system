import { z } from "zod";
import { getActiveSession } from "@/lib/auth-guards";
import { Prisma } from "@/generated/prisma/client";
import { getSaleSettlementDetails } from "@/lib/sale-settlement-read";
import { runSettlementTransaction } from "@/lib/sale-settlement-management";

const identifier = z.string().trim().min(1).max(100);
const version = z.number().int().positive().max(2_147_483_647);
const reason = z.string().trim().min(1).max(2000);
const evidenceLocator = z.string().trim().min(1).max(200);
const verification = z.strictObject({ evidenceLocator, reason });
const incidentReview = verification.extend({ incidentId: identifier, incidentVersion: version });
const reviewedAmount = z.string().regex(/^\d{1,10}\.\d{2}$/);
const requestSchema = z.strictObject({
  saleId: identifier, cancellationId: identifier, settlementId: identifier,
  approvedRevisionId: identifier, expectedRevisionVersion: version,
  refundId: identifier, expectedRefundVersion: version, idempotencyKey: identifier.max(64),
  attemptId: identifier.nullable(), expectedAttemptVersion: version.nullable(),
  command: z.discriminatedUnion("operation", [
    z.strictObject({ operation: z.literal("CLAIM_REFUND_EXECUTION"), evidence: z.strictObject({
      returnExceptionId: identifier.optional(), destinationVerificationId: identifier.optional(),
    }) }),
    z.strictObject({ operation: z.literal("APPROVE_REFUND_RETURN_EXCEPTION"), evidence: verification.extend({
      reviewDigest: z.string().regex(/^[0-9a-f]{64}$/),
    }) }),
    z.strictObject({ operation: z.literal("VERIFY_REFUND_DESTINATION"), evidence: z.strictObject({
      namespaceId: identifier, destinationIdentityToken: z.string().regex(/^dest_[A-Za-z0-9_-]{8,150}$/),
      maskedDestination: z.string().trim().min(1).max(80), beneficiaryDisplay: z.string().min(1).max(200),
      verificationMethod: z.string().trim().min(1).max(120), evidenceLocator,
    }) }),
    z.strictObject({ operation: z.literal("MARK_REFUND_MOVEMENT_UNCERTAIN"), evidence: verification }),
    z.strictObject({ operation: z.literal("VERIFY_REFUND_NO_MOVEMENT"), evidence: verification }),
    z.strictObject({ operation: z.literal("CLOSE_FAILED_REFUND"), evidence: verification }),
    z.strictObject({ operation: z.literal("CONFIRM_REFUND_DISBURSEMENT"), evidence: verification.extend({
      movedAt: z.iso.datetime({ offset: true }), recipient: z.string().min(1).max(200),
      amount: reviewedAmount, handoverActorId: identifier,
      namespaceId: identifier.optional(), reference: z.string().min(1).max(200).optional(),
      incidentId: identifier.optional(), incidentVersion: version.optional(),
    }) }),
    z.strictObject({ operation: z.literal("OPEN_REFUND_INCIDENT"), evidence: z.strictObject({
      facts: reason, evidenceLocator,
      blockScope: z.enum(["REFUND", "SETTLEMENT"]).optional(),
      kind: z.enum(["INCORRECT_RECIPIENT", "INCORRECT_DESTINATION", "UNEXPECTED_AMOUNT",
        "CONFLICTING_REFERENCE", "DISPUTED_MOVEMENT"]),
    }) }),
    z.strictObject({ operation: z.literal("REVIEW_REFUND_INCIDENT"), evidence: incidentReview }),
    z.strictObject({ operation: z.literal("RESOLVE_REFUND_INCIDENT"), evidence: incidentReview.extend({
      resolution: z.literal("VERIFIED_NO_MOVEMENT"),
    }) }),
    z.strictObject({ operation: z.literal("CLAIM_REFUND_RECOVERY"), evidence: verification.extend({
      amount: reviewedAmount, method: z.enum(["CASH", "BANK_TRANSFER"]), namespaceId: identifier.optional(),
    }) }),
    z.strictObject({ operation: z.literal("MARK_REFUND_RECOVERY_UNCERTAIN"), evidence: verification }),
    z.strictObject({ operation: z.literal("VERIFY_REFUND_RECOVERY_FAILED"), evidence: verification }),
    z.strictObject({ operation: z.literal("CONFIRM_REFUND_RECOVERY"), evidence: verification.extend({
      movedAt: z.iso.datetime({ offset: true }), amount: reviewedAmount, receivingActorId: identifier,
      namespaceId: identifier.optional(), reference: z.string().min(1).max(200).optional(),
      incidentId: identifier.optional(), incidentVersion: version.optional(),
    }) }),
    z.strictObject({ operation: z.literal("CLEAR_REFUND_RECOVERY"), evidence: verification.extend({ reversalId: identifier }) }),
  ]),
});

type Outcome = { success: true; movement: Prisma.JsonValue } | { success: false; code: "CONFLICT" | "INELIGIBLE" | "UNAVAILABLE" };
const externalErrors = {
  CONFLICT: "The command was already used with different details. Refresh before trying again.",
  INELIGIBLE: "The refund or its reviewed evidence no longer permits this operation. Refresh and review the refund.",
  UNAVAILABLE: "Unable to record the refund operation. Review the recorded outcome before attempting another movement.",
};

export async function POST(request: Request) {
  if (process.env.REFUND_CASH_COMMANDS_ENABLED !== "true") {
    return Response.json({ success: false, code: "UNAVAILABLE", error: externalErrors.UNAVAILABLE }, { status: 503 });
  }
  const origin = URL.parse(request.headers.get("origin") ?? "");
  if (!origin || origin.host !== request.headers.get("host") || origin.protocol !== new URL(request.url).protocol) {
    return Response.json({ success: false, code: "FORBIDDEN", error: "Access denied." }, { status: 403 });
  }
  const session = await getActiveSession();
  if (session?.user.role !== "ADMIN") {
    return Response.json({ success: false, code: "FORBIDDEN", error: "Active administrator access is required." },
      { status: session ? 403 : 401 });
  }
  const input = requestSchema.safeParse(await request.json().catch(() => null));
  if (!input.success) {
    return Response.json({ success: false, code: "VALIDATION", error: "Review the refund command and evidence." }, { status: 400 });
  }
  const d = input.data;
  if ((d.command.operation === "CLAIM_REFUND_EXECUTION" || d.command.operation === "CLAIM_REFUND_RECOVERY") &&
      process.env.REFUND_CASH_NEW_CLAIMS_PAUSED === "true") {
    return Response.json({ success: false, code: "UNAVAILABLE", error: "New refund movement claims are paused." }, { status: 503 });
  }
  const recovery = ["CLAIM_REFUND_RECOVERY", "MARK_REFUND_RECOVERY_UNCERTAIN", "VERIFY_REFUND_RECOVERY_FAILED",
    "CONFIRM_REFUND_RECOVERY", "CLEAR_REFUND_RECOVERY"].includes(d.command.operation);
  const command = d.command.operation === "MARK_REFUND_RECOVERY_UNCERTAIN" ? "MARK_REFUND_MOVEMENT_UNCERTAIN"
    : d.command.operation === "VERIFY_REFUND_RECOVERY_FAILED" ? "VERIFY_REFUND_NO_MOVEMENT" : d.command.operation;
  const procedure = recovery ? Prisma.sql`settlement_guard.apply_refund_recovery` : Prisma.sql`settlement_guard.apply_cash_refund`;
  const outcome = await runSettlementTransaction<Outcome>(async tx => {
    const [row] = await tx.$queryRaw<{ movement: Prisma.JsonValue }[]>`
      SELECT ${procedure}(
        ${session.user.id}::text, ${d.saleId}::text, ${d.cancellationId}::text, ${d.settlementId}::text,
        ${d.approvedRevisionId}::text, ${d.refundId}::text, ${d.idempotencyKey}::text,
        ${command}::"SaleSettlementCommandType", ${d.expectedRevisionVersion}::integer,
        ${d.expectedRefundVersion}::integer, ${d.attemptId}::text, ${d.expectedAttemptVersion}::integer,
        ${JSON.stringify(d.command.evidence)}::jsonb
      ) AS movement`;
    return { success: true, movement: row.movement };
  }, error => {
    const known = error instanceof Prisma.PrismaClientKnownRequestError ? error : undefined;
    const adapter = known?.meta?.driverAdapterError as { cause?: { originalCode?: string } } | undefined;
    const state = adapter?.cause?.originalCode ?? known?.meta?.code;
    if (state === "23505") return { success: false, code: "CONFLICT" };
    if (state === "23514" || state === "P0002") return { success: false, code: "INELIGIBLE" };
    console.error("Guarded cash refund command failed.");
    return { success: false, code: "UNAVAILABLE" };
  });
  if (!outcome.success) return Response.json({ ...outcome, error: externalErrors[outcome.code] },
    { status: outcome.code === "UNAVAILABLE" ? 503 : 409 });
  const refreshed = await getSaleSettlementDetails({
    saleId: d.saleId, cancellationId: d.cancellationId, settlementId: d.settlementId,
  });
  return Response.json({ ...outcome, details: refreshed.success ? refreshed.details : null,
    refreshRequired: !refreshed.success }, { headers: { "Cache-Control": "no-store" } });
}
