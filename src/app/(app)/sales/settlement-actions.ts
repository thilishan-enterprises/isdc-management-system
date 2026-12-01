"use server";

import { z } from "zod";
import { getActiveSession } from "@/lib/auth-guards";
import { getSaleSettlementDetails } from "@/lib/sale-settlement-read";
import { initializeSettlementInput } from "@/lib/sale-settlement-initialization";
import { approveSettlementInput, proposeSettlementInput } from "@/lib/sale-settlement-revision-command";
import { approveAmendmentInput, discardAmendmentInput, openAmendmentInput, proposeAmendmentInput,
  type AmendmentMutation } from "@/lib/sale-settlement-amendment-command";
import { mutateSettlementAmendment, type AmendmentResult } from "@/lib/sale-settlement-amendment";
import {
  initializeSettlement,
  mutateSettlementRevision,
  runSettlementTransaction,
  settlementFailure,
  type InitializeSettlementResult,
} from "@/lib/sale-settlement-management";

const completionScope = z.strictObject({
  saleId: z.string().min(1).max(100),
  cancellationId: z.string().min(1).max(100),
  settlementId: z.string().min(1).max(100),
  requestKey: z.uuid(),
});
const completeInput = completionScope.extend({ digest: z.string().regex(/^[0-9a-f]{64}$/) });
const incidentInput = completionScope.extend({ observation: z.strictObject({
  movement: z.enum(["PAYOUT", "RECOVERY", "UNCONFIRMED"]),
  amount: z.string().regex(/^\d{1,10}\.\d{2}$/).nullable(),
  observedAt: z.iso.datetime({ offset: true }),
  facts: z.string().trim().min(1).max(2000),
  evidenceLocator: z.string().trim().min(1).max(200),
}) });
type TerminalResult = { success: true; replayed: boolean } | {
  success: false; code: "FORBIDDEN" | "BLOCKED" | "CONFLICT" | "UNAVAILABLE";
};

export async function completeSaleCancellation(input: unknown): Promise<TerminalResult> {
  const session = await getActiveSession().catch(() => null);
  if (session?.user.role !== "ADMIN") return { success: false, code: "FORBIDDEN" };
  const parsed = completeInput.safeParse(input);
  if (!parsed.success) return { success: false, code: "CONFLICT" };
  const d = parsed.data;
  return runSettlementTransaction<TerminalResult>(async tx => {
    const [row] = await tx.$queryRaw<{ result: TerminalResult }[]>`
      SELECT settlement_guard.complete_sale_cancellation(${session.user.id},${d.saleId},${d.cancellationId},
        ${d.settlementId},${d.requestKey},${d.digest}) AS result
    `;
    return row.result;
  }, terminalUnavailable);
}

export async function recordCompletedSaleIncident(input: unknown): Promise<TerminalResult> {
  const session = await getActiveSession().catch(() => null);
  if (session?.user.role !== "ADMIN") return { success: false, code: "FORBIDDEN" };
  const parsed = incidentInput.safeParse(input);
  if (!parsed.success) return { success: false, code: "CONFLICT" };
  const d = parsed.data;
  return runSettlementTransaction<TerminalResult>(async tx => {
    const [row] = await tx.$queryRaw<{ result: TerminalResult }[]>`
      SELECT settlement_guard.record_completed_cancellation_incident(${session.user.id},${d.saleId},${d.cancellationId},
        ${d.settlementId},${d.requestKey},${JSON.stringify(d.observation)}::jsonb) AS result
    `;
    return row.result;
  }, terminalUnavailable);
}

function terminalUnavailable(): TerminalResult {
  console.error("Guarded cancellation command failed.");
  return { success: false, code: "UNAVAILABLE" };
}

export async function readSaleSettlement(input: unknown) {
  return getSaleSettlementDetails(input);
}

export async function initializeSaleSettlement(input: unknown): Promise<InitializeSettlementResult> {
  try {
    const session = await getActiveSession();
    if (session?.user.role !== "ADMIN") return settlementFailure("FORBIDDEN");
    const parsed = initializeSettlementInput.safeParse(input);
    if (!parsed.success) return settlementFailure("VALIDATION");
    return await initializeSettlement(session.user.id, parsed.data);
  } catch {
    console.error("Sale settlement initialization action failed.");
    return settlementFailure("UNAVAILABLE");
  }
}

export async function proposeSaleSettlement(input: unknown): Promise<InitializeSettlementResult> {
  return reviseSettlement("PROPOSE", input);
}

export async function approveSaleSettlement(input: unknown): Promise<InitializeSettlementResult> {
  return reviseSettlement("APPROVE", input);
}

export async function openSaleSettlementAmendment(input: unknown): Promise<AmendmentResult> {
  return amend("OPEN_AMENDMENT", input);
}

export async function proposeSaleSettlementAmendment(input: unknown): Promise<AmendmentResult> {
  return amend("PROPOSE", input);
}

export async function approveSaleSettlementAmendment(input: unknown): Promise<AmendmentResult> {
  return amend("APPROVE_AMENDMENT", input);
}

export async function discardSaleSettlementAmendment(input: unknown): Promise<AmendmentResult> {
  return amend("DISCARD_AMENDMENT", input);
}

async function amend(operation: AmendmentMutation["operation"], input: unknown): Promise<AmendmentResult> {
  try {
    const session = await getActiveSession();
    if (session?.user.role !== "ADMIN") return settlementFailure("FORBIDDEN");
    const actorId = session.user.id;
    switch (operation) {
      case "OPEN_AMENDMENT": {
        const parsed = openAmendmentInput.safeParse(input);
        return parsed.success ? await mutateSettlementAmendment(actorId, { operation, input: parsed.data }) : settlementFailure("VALIDATION");
      }
      case "PROPOSE": {
        const parsed = proposeAmendmentInput.safeParse(input);
        return parsed.success ? await mutateSettlementAmendment(actorId, { operation, input: parsed.data }) : settlementFailure("VALIDATION");
      }
      case "APPROVE_AMENDMENT": {
        const parsed = approveAmendmentInput.safeParse(input);
        return parsed.success ? await mutateSettlementAmendment(actorId, { operation, input: parsed.data }) : settlementFailure("VALIDATION");
      }
      case "DISCARD_AMENDMENT": {
        const parsed = discardAmendmentInput.safeParse(input);
        return parsed.success ? await mutateSettlementAmendment(actorId, { operation, input: parsed.data }) : settlementFailure("VALIDATION");
      }
    }
  } catch {
    console.error("Sale settlement amendment action failed.");
    return settlementFailure("UNAVAILABLE");
  }
}

async function reviseSettlement(operation: "PROPOSE" | "APPROVE", input: unknown) {
  try {
    const session = await getActiveSession();
    if (session?.user.role !== "ADMIN") return settlementFailure("FORBIDDEN");
    if (operation === "PROPOSE") {
      const parsed = proposeSettlementInput.safeParse(input);
      if (!parsed.success) return settlementFailure("VALIDATION");
      return await mutateSettlementRevision(session.user.id, { operation, input: parsed.data });
    }
    const parsed = approveSettlementInput.safeParse(input);
    if (!parsed.success) return settlementFailure("VALIDATION");
    return await mutateSettlementRevision(session.user.id, { operation, input: parsed.data });
  } catch {
    console.error("Sale settlement revision action failed.");
    return settlementFailure("UNAVAILABLE");
  }
}
