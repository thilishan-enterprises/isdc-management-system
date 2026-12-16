"use server";

import { revalidatePath } from "next/cache";
import { Prisma } from "@/generated/prisma/client";
import { getActiveSession } from "@/lib/auth-guards";
import { collectionDate, collectionDay } from "@/lib/collection-money";
import { prisma } from "@/lib/prisma";
import { findCollectionSales, postCollections, readCollectionSale, readCollectionSales, type CollectionCommand } from "@/lib/collections";

export async function searchCollectionBills(query: string, employeeId: string, day: string, restricted = false) {
  if (!await getActiveSession() || typeof query !== "string" || typeof employeeId !== "string" ||
    query.length > 100 || employeeId.length > 100 || !collectionDate(day)) return [];
  const sales = await findCollectionSales(query.trim(), employeeId, day, restricted === true);
  return sales.map(({ id, bill, customer, mobile, products, outstanding, suspended, status }) =>
    ({ id, bill, customer, mobile, products, outstanding, suspended, status }));
}

export async function reviewCollectionBill(id: string, day: string) {
  if (!await getActiveSession() || typeof id !== "string" || !id || id.length > 100 ||
    !collectionDate(day) || day > collectionDay()) return null;
  return readCollectionSale(id, day);
}

export async function reviewDraftCollectionBills(references: { id: string; day: string }[]) {
  if (!await getActiveSession() || !Array.isArray(references) || references.length > 101 ||
    references.some(row => !row || typeof row.id !== "string" || !row.id || row.id.length > 100 ||
      typeof row.day !== "string" || row.day.length !== 10)) return null;
  return readCollectionSales(references);
}

export async function saveCollections(command: CollectionCommand, draft?: import("@/lib/user-drafts").DraftRef) {
  const session = await getActiveSession();
  if (!session || !["ADMIN", "STAFF"].includes(session.user.role)) return { success: false as const, error: "Sign in to record a collection." };
  if (typeof command?.reviewedCollectionRate !== "string" || typeof command.reviewedDriverRate !== "string") {
    return { success: false as const, error: "Reload the collection form and review the commission preview." };
  }
  const result = await postCollections(session.user.id, command, draft ? { actor: session.user, ref: draft } : undefined);
  if (result.success) {
    revalidatePath("/collections");
    revalidatePath("/sales");
    revalidatePath("/dashboard");
    revalidatePath("/vehicles");
    revalidatePath("/vehicles/directory");
  }
  return result;
}

export async function correctCollectionExpenseAttribution(form: FormData) {
  const session = await getActiveSession();
  if (!session || !["ADMIN", "STAFF"].includes(session.user.role)) return { success: false as const, error: "Sign in with an authorized account." };
  const source = String(form.get("source") ?? ""), id = String(form.get("id") ?? "");
  const rawType = String(form.get("type") ?? ""), vehicleId = String(form.get("vehicleId") ?? "");
  const reason = String(form.get("reason") ?? "").trim(), version = Number(form.get("version"));
  if (!["PAYMENT", "BATCH"].includes(source) || !id || id.length > 100 || !Number.isSafeInteger(version) || version < 0 ||
      !["", "FUEL", "OTHER", "GENERAL"].includes(rawType) || vehicleId.length > 100 || reason.length < 5 || reason.length > 500) {
    return { success: false as const, error: "Choose a classification and vehicle, and enter a reason of at least five characters." };
  }
  const type = rawType || null;
  try {
    await prisma.$transaction(async tx => {
      let eventDate: Date, before: { type: string | null; vehicleId: string | null; version: number; amount: Prisma.Decimal; commission: Prisma.Decimal };
      if (source === "PAYMENT") {
        const [row] = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "Payment" WHERE id=${id} FOR UPDATE`;
        if (!row) throw new Error("Collection payment not found.");
        const payment = await tx.payment.findUnique({ where: { id }, select: { paymentDate: true, status: true, collectionExpense: true, collectionExpenseType: true, collectionExpenseVehicleId: true, expenseAttributionVersion: true, amount: true, commissionAmount: true } });
        if (!payment || payment.status !== "POSTED" || !payment.collectionExpense?.gt(0)) throw new Error("This collection expense is unavailable for attribution.");
        if (payment.expenseAttributionVersion !== version) throw new Error("Expense attribution changed. Refresh before saving.");
        eventDate = payment.paymentDate;
        before = { type: payment.collectionExpenseType, vehicleId: payment.collectionExpenseVehicleId, version: payment.expenseAttributionVersion, amount: payment.collectionExpense, commission: payment.commissionAmount };
        await tx.payment.update({ where: { id }, data: { collectionExpenseType: type as "FUEL" | "OTHER" | "GENERAL" | null, collectionExpenseVehicleId: vehicleId || null, expenseAttributionVersion: { increment: 1 } } });
      } else {
        const [row] = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "CollectionBatch" WHERE id=${id} FOR UPDATE`;
        if (!row) throw new Error("Collection batch not found.");
        const batch = await tx.collectionBatch.findUnique({ where: { id }, select: { collectionDate: true, sharedExpenseType: true, sharedExpenseVehicleId: true, expenseAttributionVersion: true, commissionSource: { select: { sharedExpense: true, amount: true } } } });
        if (!batch?.commissionSource?.sharedExpense.gt(0)) throw new Error("This shared collection expense is unavailable for attribution.");
        if (batch.expenseAttributionVersion !== version) throw new Error("Expense attribution changed. Refresh before saving.");
        eventDate = batch.collectionDate;
        before = { type: batch.sharedExpenseType, vehicleId: batch.sharedExpenseVehicleId, version: batch.expenseAttributionVersion, amount: batch.commissionSource.sharedExpense, commission: batch.commissionSource.amount };
        await tx.collectionBatch.update({ where: { id }, data: { sharedExpenseType: type as "FUEL" | "OTHER" | "GENERAL" | null, sharedExpenseVehicleId: vehicleId || null, expenseAttributionVersion: { increment: 1 } } });
      }
      if (vehicleId) {
        const eligible = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "Vehicle" WHERE id=${vehicleId}
          AND ("isActive" OR ("deactivatedAt" IS NOT NULL AND ${eventDate}::date <= "deactivatedAt")) FOR SHARE`;
        if (!eligible.length) throw new Error("Select a vehicle eligible on the original expense date.");
      }
      await tx.auditLog.create({ data: { userId: session.user.id, entityType: source === "PAYMENT" ? "Payment" : "CollectionBatch", entityId: id,
        action: "COLLECTION_EXPENSE_ATTRIBUTION_CORRECTED", reason,
        beforeData: { type: before.type, vehicleId: before.vehicleId, version: before.version },
        afterData: { type, vehicleId: vehicleId || null, version: before.version + 1, originalAmount: before.amount.toFixed(2), originalCommission: before.commission.toFixed(2) } } });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    revalidatePath("/collections"); revalidatePath("/vehicles"); revalidatePath("/vehicles/directory");
    return { success: true as const };
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034") return { success: false as const, error: "A concurrent change prevented saving. Refresh and review the attribution." };
    if (error instanceof Error && /not found|unavailable|changed|eligible/i.test(error.message)) return { success: false as const, error: error.message };
    console.error("Collection expense attribution could not be confirmed.");
    return { success: false as const, error: "Could not save the attribution. Refresh and check the collection record." };
  }
}
