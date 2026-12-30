"use server";

import { Prisma } from "@/generated/prisma/client";
import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth-guards";
import { authorizeCustomerMutation } from "@/lib/customer-admin-approval";
import { prisma } from "@/lib/prisma";
import { readSaleDeletionPlan, performSaleDeletionInTransaction, type SaleDeletionInput } from "@/lib/sale-deletion-management";
import { saleDeletionReviewFailureMessage } from "@/lib/sale-deletion-review-error";

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const digestPattern = /^[0-9a-f]{64}$/i;

export async function reviewSaleDeletion(rawSaleId: unknown) {
  const session = await requireUser();
  if (session.user.role !== "ADMIN" && session.user.role !== "STAFF") return { success: false as const, error: "Sale deletion is not authorized." };
  if (typeof rawSaleId !== "string" || !rawSaleId || rawSaleId.length > 150) return { success: false as const, error: "Sale identity is invalid." };
  try {
    const plan = await readSaleDeletionPlan(prisma as unknown as Prisma.TransactionClient, rawSaleId);
    if (!plan) return { success: false as const, error: "Sale or its stable historical identity was not found." };
    return { success: true as const, writeEnabled: process.env.SALE_DELETION_WRITES_ENABLED === "true", plan };
  } catch (error) {
    const message = saleDeletionReviewFailureMessage(error);
    console.error(message.startsWith("Sale deletion review is unavailable")
      ? "Sale deletion review unavailable: required schema migrations are pending."
      : "Sale deletion review failed due to an unexpected read error.");
    return { success: false as const, error: message };
  }
}

function validInput(input: unknown): input is SaleDeletionInput & { adminPassword?: string } {
  if (!input || typeof input !== "object" || Array.isArray(input)) return false;
  const value = input as Partial<SaleDeletionInput> & { adminPassword?: unknown };
  const allowedKeys = new Set(["saleId", "requestKey", "expectedUpdatedAt", "reviewDigest", "reason",
    "paymentEvidence", "advanceEvidence", "inventoryCorrectionReference", "adminPassword"]);
  if (Object.keys(value).some(key => !allowedKeys.has(key))) return false;
  if (typeof value.saleId !== "string" || !value.saleId || value.saleId.length > 150 ||
      typeof value.requestKey !== "string" || !uuidPattern.test(value.requestKey) ||
      typeof value.expectedUpdatedAt !== "string" || Number.isNaN(new Date(value.expectedUpdatedAt).getTime()) ||
      typeof value.reviewDigest !== "string" || !digestPattern.test(value.reviewDigest) ||
      (value.reason !== undefined && (typeof value.reason !== "string" || value.reason.trim().length > 2000)) ||
      !Array.isArray(value.paymentEvidence) || value.paymentEvidence.length > 500 ||
      (value.inventoryCorrectionReference !== undefined &&
        (typeof value.inventoryCorrectionReference !== "string" || value.inventoryCorrectionReference.length > 200)) ||
      (value.adminPassword !== undefined && typeof value.adminPassword !== "string")) return false;
  if (value.advanceEvidence && (typeof value.advanceEvidence !== "object" || Array.isArray(value.advanceEvidence) ||
      Object.keys(value.advanceEvidence).some(key => key !== "kind" && key !== "reference") ||
      !["RECONCILED", "VERIFIED_REFUND"].includes(value.advanceEvidence.kind) ||
      (value.advanceEvidence.reference !== undefined && (typeof value.advanceEvidence.reference !== "string" || value.advanceEvidence.reference.length > 200)) ||
      (value.advanceEvidence.kind === "VERIFIED_REFUND" && !value.advanceEvidence.reference?.trim()))) return false;
  return value.paymentEvidence.every(row => row && typeof row === "object" && !Array.isArray(row) &&
    Object.keys(row).every(key => key === "paymentId" || key === "kind" || key === "reference") &&
    typeof row.paymentId === "string" && row.paymentId.length <= 150 &&
    ["RECONCILED", "VERIFIED_REFUND"].includes(row.kind) &&
    (row.reference === undefined || (typeof row.reference === "string" && row.reference.length <= 200)) &&
    (row.kind !== "VERIFIED_REFUND" || Boolean(row.reference?.trim())));
}

export async function deleteSalePermanently(rawInput: unknown) {
  const session = await requireUser();
  if (session.user.role !== "ADMIN" && session.user.role !== "STAFF") return { success: false as const, error: "Sale deletion is not authorized." };
  if (process.env.SALE_DELETION_WRITES_ENABLED !== "true") return { success: false as const, error: "Permanent sale deletion is unavailable until its migration and runtime acceptance gates pass." };
  if (!validInput(rawInput)) return { success: false as const, error: "Sale deletion details are invalid." };
  const input = rawInput;
  const authorization = await authorizeCustomerMutation(session.user.id, input.adminPassword);
  if (!authorization) return { success: false as const, error: "Administrator authorization failed." };
  try {
    let result: Awaited<ReturnType<typeof performSaleDeletionInTransaction>> | undefined;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        result = await prisma.$transaction(tx => performSaleDeletionInTransaction(tx,
          { id: session.user.id, approvedById: authorization.approvedById }, input),
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, maxWait: 5_000, timeout: 30_000 });
        break;
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034" && attempt < 2) continue;
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
          return { success: false as const, error: "The bill or deletion request identity is already in use." };
        }
        throw error;
      }
    }
    if (!result) return { success: false as const, error: "Deletion outcome could not be confirmed. Review the bill before retrying." };
    if (!result.success) return result;
    if (!result.replayed) {
      for (const path of ["/sales", "/customers", "/collections", "/products", "/employees", "/vehicles", "/reports", "/dashboard"]) revalidatePath(path);
    }
    return { success: true as const, replayed: result.replayed, billNumber: result.billNumber };
  } catch {
    console.error("Permanent sale deletion failed; transaction rolled back.");
    return { success: false as const, error: "Deletion could not be completed. No partial deletion was committed." };
  }
}
