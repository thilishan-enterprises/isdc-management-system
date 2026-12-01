import { createHash } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { acquireSaleLifecycleLock } from "@/lib/sale-lifecycle-lock";
import { collectionDay, collectionDecimal } from "@/lib/collection-money";
import { readCollectionSale } from "@/lib/collections";

export const restrictionReasons = ["Repeated late payments", "Customer misconduct", "Unable to contact customer",
  "Customer financial difficulties", "Customer dispute", "Management decision", "Other"] as const;
export type RestrictionAction = "SUSPEND" | "RESUME" | "WRITE_OFF";
export type RestrictionCommand = {
  saleId: string; action: RestrictionAction; revision: string; requestKey: string; reason: string; explanation: string;
  reviewedAmount: number;
};

export async function readRestrictions(id: string) {
  const sale = await readCollectionSale(id, collectionDay());
  if (!sale) return null;
  const events = await prisma.collectionRestrictionEvent.findMany({
    where: { saleId: id }, orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { id: true, action: true, reason: true, explanation: true, createdAt: true, outstanding: true,
      writtenOffAmount: true, actor: { select: { username: true } } },
  });
  return { sale, events: events.map(event => ({
    ...event, outstanding: event.outstanding.toFixed(2), writtenOffAmount: event.writtenOffAmount?.toFixed(2) ?? null,
    createdAt: event.createdAt.toISOString(), actor: event.actor.username,
  })) };
}

export async function applyRestriction(actor: string, input: RestrictionCommand) {
  const fail = (error: string) => ({ success: false as const, error });
  if (!input || typeof input.saleId !== "string" || input.saleId.length < 1 || input.saleId.length > 100 ||
    !["SUSPEND", "RESUME", "WRITE_OFF"].includes(input.action) ||
    typeof input.requestKey !== "string" || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(input.requestKey) ||
    typeof input.revision !== "string" || !/^[a-f0-9]{64}$/.test(input.revision) ||
    !Number.isSafeInteger(input.reviewedAmount) || input.reviewedAmount <= 0 ||
    !restrictionReasons.some(reason => reason === input.reason) ||
    typeof input.explanation !== "string" || input.explanation.trim().length < 5 || input.explanation.trim().length > 2000) {
    return fail("Select a reason and enter a supporting explanation of 5 to 2,000 characters.");
  }
  const explanation = input.explanation.trim();
  const digest = createHash("sha256").update(JSON.stringify([input.saleId, input.action, input.revision,
    input.reason, explanation, input.reviewedAmount])).digest("hex");
  try {
    return await prisma.$transaction(async tx => {
      const [user] = await tx.$queryRaw<{ employeeId: string | null }[]>`
        SELECT "employeeId" FROM "User" WHERE id=${actor} AND "isActive" AND role IN ('ADMIN','STAFF') FOR SHARE
      `;
      if (!user) return fail("Your account is unavailable.");
      if (user.employeeId) {
        const rows = await tx.$queryRaw`SELECT 1 FROM "Employee" WHERE id=${user.employeeId} AND "isActive" FOR SHARE` as unknown[];
        if (!rows.length) return fail("Your account is unavailable.");
      }
      await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtext(${actor}), hashtext(${input.requestKey}))`;
      const prior = await tx.collectionRestrictionEvent.findUnique({
        where: { actorId_requestKey: { actorId: actor, requestKey: input.requestKey } },
      });
      if (prior) return prior.digest === digest ? { success: true as const, id: prior.id } : fail("This request was already used.");
      await acquireSaleLifecycleLock(tx, input.saleId);
      const sale = await readCollectionSale(input.saleId, collectionDay(), tx);
      if (!sale) return fail("Sale not found.");
      if (sale.cancellationActive) return fail("An active cancellation prevents this operation.");
      if (sale.status === "WRITTEN_OFF") return fail("This sale has already been written off.");
      if (!sale.manageable) return fail("This sale is no longer eligible.");
      if (sale.revision !== input.revision || sale.outstanding !== input.reviewedAmount) return fail("The sale changed. Refresh and review the current balance.");
      if (input.action === "SUSPEND" && sale.suspended) return fail("Collections are already suspended.");
      if (input.action === "RESUME" && !sale.suspended) return fail("Collections are not suspended.");

      const writeOff = input.action === "WRITE_OFF";
      const now = new Date();
      const snapshot = {
        total: collectionDecimal(sale.total), advance: collectionDecimal(sale.advance),
        postedPayments: collectionDecimal(sale.posted), outstanding: collectionDecimal(sale.outstanding),
        collectibleAfter: input.action === "RESUME" ? collectionDecimal(sale.outstanding) : "0.00",
        suspendedBefore: sale.suspended,
      };
      const event = await tx.collectionRestrictionEvent.create({
        data: { saleId: sale.id, actorId: actor, action: input.action, reason: input.reason, explanation, snapshot,
          outstanding: snapshot.outstanding, writtenOffAmount: writeOff ? snapshot.outstanding : null,
          requestKey: input.requestKey, digest, createdAt: now },
      });
      await tx.sale.update({ where: { id: sale.id }, data: {
        collectionSuspendedAt: input.action === "SUSPEND" ? now : null,
        ...(writeOff ? { status: "WRITTEN_OFF" } : {}),
      } });
      await tx.auditLog.create({ data: { userId: actor, action: `SALE_COLLECTION_${input.action}`, entityType: "Sale",
        entityId: sale.id, reason: input.reason, afterData: { eventId: event.id, explanation, ...snapshot } } });
      return { success: true as const, id: event.id };
    });
  } catch {
    console.error("Sale collection restriction could not be confirmed.");
    return { ...fail("Could not confirm the operation. Retry the same review to check whether it was recorded."), uncertain: true as const };
  }
}
