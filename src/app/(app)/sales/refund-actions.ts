"use server";

import { getActiveSession } from "@/lib/auth-guards";
import {
  authorizeRefundRecipientInput, createRefundPlanInput, replaceRefundPlanInput, withdrawRefundPlanInput,
} from "@/lib/sale-refund-planning-command";
import {
  applyRefundPlanningCommand, refundPlanningFailure, type RefundAuthorizationResult, type RefundPlanResult, type RefundReplacementResult,
} from "@/lib/sale-refund-planning";

export async function authorizeSaleRefundRecipient(input: unknown): Promise<RefundAuthorizationResult> {
  try {
    const session = await getActiveSession();
    if (session?.user.role !== "ADMIN") return refundPlanningFailure("FORBIDDEN");
    const parsed = authorizeRefundRecipientInput.safeParse(input);
    if (!parsed.success) return refundPlanningFailure("VALIDATION");
    return await applyRefundPlanningCommand(session.user.id, { operation: "AUTHORIZE_REFUND_RECIPIENT", input: parsed.data });
  } catch {
    console.error("Sale refund recipient authorization request failed.");
    return refundPlanningFailure("UNAVAILABLE");
  }
}

export async function withdrawSaleRefundPlan(input: unknown): Promise<RefundPlanResult> {
  try {
    const session = await getActiveSession();
    if (session?.user.role !== "ADMIN") return refundPlanningFailure("FORBIDDEN");
    const parsed = withdrawRefundPlanInput.safeParse(input);
    if (!parsed.success) return refundPlanningFailure("VALIDATION");
    return await applyRefundPlanningCommand(session.user.id, { operation: "WITHDRAW_REFUND_PLAN", input: parsed.data });
  } catch {
    console.error("Sale refund withdrawal request failed.");
    return refundPlanningFailure("UNAVAILABLE");
  }
}

export async function replaceSaleRefundPlan(input: unknown): Promise<RefundReplacementResult> {
  try {
    const session = await getActiveSession();
    if (session?.user.role !== "ADMIN") return refundPlanningFailure("FORBIDDEN");
    const parsed = replaceRefundPlanInput.safeParse(input);
    if (!parsed.success) return refundPlanningFailure("VALIDATION");
    return await applyRefundPlanningCommand(session.user.id, { operation: "REPLACE_REFUND_PLAN", input: parsed.data });
  } catch {
    console.error("Sale refund replacement request failed.");
    return refundPlanningFailure("UNAVAILABLE");
  }
}

export async function createSaleRefundPlan(input: unknown): Promise<RefundPlanResult> {
  try {
    const session = await getActiveSession();
    if (session?.user.role !== "ADMIN" && session?.user.role !== "STAFF") return refundPlanningFailure("FORBIDDEN");
    const parsed = createRefundPlanInput.safeParse(input);
    if (!parsed.success) return refundPlanningFailure("VALIDATION");
    return await applyRefundPlanningCommand(session.user.id, { operation: "CREATE_REFUND_PLAN", input: parsed.data });
  } catch {
    console.error("Sale refund planning request failed.");
    return refundPlanningFailure("UNAVAILABLE");
  }
}
