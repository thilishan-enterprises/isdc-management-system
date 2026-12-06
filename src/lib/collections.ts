import { createHash } from "node:crypto";
import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { acquireSaleLifecycleLocks } from "@/lib/sale-lifecycle-lock";
import { ACTIVE_CANCELLATION_STATUSES } from "@/lib/sale-cancellation";
import { normalizePhone } from "@/lib/customer-contact";
import { employedOnSql } from "@/lib/employee-employment";
import { recordDriverDecision, type DriverDecision } from "@/lib/employee-driver";
import { lockEmployeeCommission } from "@/lib/employee-commission-adjustment";
import { allocateCollection, collectionCents, collectionDate, collectionDay, collectionDecimal } from "./collection-money";
import { parseCollectionExpense, reconcileCollectionExpenses, type ExpenseInput } from "./collection-expenses";

export const collectibleWhere = {
  status: "ACTIVE",
  collectionSuspendedAt: null,
  cancellations: { none: { status: { in: [...ACTIVE_CANCELLATION_STATUSES] } } },
} satisfies Prisma.SaleWhereInput;

export function collectionSearch(query: string): Prisma.SaleWhereInput {
  const contains = { contains: query, mode: "insensitive" as const };
  const number = normalizePhone(query);
  const contact = {
    OR: [
      { fullName: contains }, { nic: contains },
      ...(number.length >= 3 ? [{ mobile: { contains: number } }, { additionalMobile: { contains: number } }] : []),
    ],
  };
  return { OR: [{ billNumber: contains }, { customer: contact }, { customerSnapshot: contact }] };
}

const readFields = {
  id: true, billNumber: true, saleDate: true, status: true, updatedAt: true, totalAmount: true, advancePayment: true,
  collectionSuspendedAt: true,
  customer: { select: { fullName: true, mobile: true } },
  customerSnapshot: { select: { fullName: true, mobile: true } },
  items: { orderBy: { id: "asc" }, take: 4, select: { productName: true } },
  cancellations: { where: { status: { in: [...ACTIVE_CANCELLATION_STATUSES] } }, take: 1, select: { id: true } },
  payments: { where: { status: "POSTED" }, orderBy: { id: "asc" }, select: { id: true, amount: true, updatedAt: true } },
  installments: {
    orderBy: [{ dueDate: "asc" }, { installmentNumber: "asc" }, { id: "asc" }],
    select: { id: true, dueDate: true, installmentNumber: true, scheduledAmount: true,
      allocations: { where: { payment: { status: "POSTED" } }, select: { amount: true, payment: { select: { saleId: true } } } } },
  },
} satisfies Prisma.SaleSelect;

function hash(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function cents(value: Prisma.Decimal) {
  const result = collectionCents(value.toFixed(2));
  if (result === null) throw new Error("Invalid stored collection amount");
  return result;
}

function summarize(sale: Prisma.SaleGetPayload<{ select: typeof readFields }>, day: string) {
  const posted = sale.payments.reduce((total, payment) => total + cents(payment.amount), 0);
  const outstanding = cents(sale.totalAmount) - cents(sale.advancePayment) - posted;
  const installments = sale.installments.map(row => ({
    id: row.id, number: row.installmentNumber, due: collectionDay(row.dueDate),
    scheduled: cents(row.scheduledAmount),
    remaining: cents(row.scheduledAmount) - row.allocations.reduce((total, entry) => total + cents(entry.amount), 0),
    foreignAllocation: row.allocations.some(entry => entry.payment.saleId !== sale.id),
  }));
  const unpaid = installments.filter(item => item.remaining > 0);
  const consistent = installments.every(row => row.remaining >= 0 && !row.foreignAllocation) &&
    installments.reduce((sum, row) => sum + row.remaining, 0) === outstanding;
  const customer = sale.customerSnapshot ?? sale.customer;
  const manageable = sale.status === "ACTIVE" && sale.cancellations.length === 0 && outstanding > 0 && consistent;
  const suspended = sale.collectionSuspendedAt !== null;
  return {
    id: sale.id, bill: sale.billNumber, customer: customer.fullName, mobile: customer.mobile,
    products: sale.items.map(item => item.productName).join(", "),
    saleDay: collectionDay(sale.saleDate), outstanding, status: sale.status,
    total: cents(sale.totalAmount), advance: cents(sale.advancePayment), posted, suspended,
    cancellationActive: sale.cancellations.length > 0, manageable,
    eligible: manageable && !suspended,
    overdue: unpaid.filter(row => row.due < day).reduce((sum, row) => sum + row.remaining, 0),
    nextDue: unpaid[0]?.due ?? null, regular: sale.installments.find(row => row.installmentNumber === 1)?.scheduledAmount.toFixed(2) ?? null,
    installments: unpaid.map(({ id, number, due, remaining }) => ({ id, number, due, remaining })),
    revision: hash([sale.updatedAt, sale.status, sale.collectionSuspendedAt, sale.cancellations, outstanding, sale.payments, installments]),
  };
}

export type CollectionSale = ReturnType<typeof summarize>;

export async function findCollectionSales(query: string, employeeId: string, day: string, restricted = false) {
  if (!query && !employeeId) return [];
  const rows = await prisma.sale.findMany({
    where: { AND: [restricted ? { OR: [{ status: "ACTIVE", collectionSuspendedAt: { not: null } }, { status: "WRITTEN_OFF" }] } : collectibleWhere, ...(query ? [collectionSearch(query)] : []), ...(employeeId ? [{ salesEmployeeId: employeeId }] : [])] },
    orderBy: [{ billNumber: "asc" }, { id: "asc" }], take: 20, select: readFields,
  });
  return rows.map(sale => summarize(sale, day)).filter(sale => restricted || sale.eligible);
}

export async function readCollectionSale(id: string, day: string, db: Prisma.TransactionClient = prisma) {
  const sale = await db.sale.findUnique({ where: { id }, select: readFields });
  return sale ? summarize(sale, day) : null;
}

export type CollectionEntry = { saleId: string; amount: string; method: "CASH" | "BANK_TRANSFER"; notes: string; revision: string; expense?: ExpenseInput };
export type CollectionCommand = {
  requestKey: string; kind: "INDIVIDUAL" | "BATCH"; day: string; employeeId: string; entries: CollectionEntry[];
  sharedExpense?: ExpenseInput;
  reviewedSettingsVersion?: number;
  driverDecision?: DriverDecision;
};

class CollectionError extends Error {
  constructor(message: string, readonly saleId?: string) { super(message); }
}

export async function postCollections(actor: string, command: CollectionCommand) {
  try {
    if (!command || typeof command !== "object") throw new CollectionError("Invalid collection details.");
    const { requestKey, kind, day, employeeId, entries } = command;
    if (typeof requestKey !== "string" || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(requestKey) ||
      !["INDIVIDUAL", "BATCH"].includes(kind) || typeof day !== "string" ||
      typeof employeeId !== "string" || !employeeId || employeeId.length > 100 || !Array.isArray(entries) || entries.length < 1 || entries.length > 100 ||
      (kind === "INDIVIDUAL" && entries.length !== 1)) throw new CollectionError("Invalid collection details.");
    if (entries.some(entry => !entry || typeof entry.saleId !== "string" || !entry.saleId || entry.saleId.length > 100 ||
      typeof entry.amount !== "string" || !["CASH", "BANK_TRANSFER"].includes(entry.method) ||
      typeof entry.notes !== "string" || entry.notes.length > 1000 || typeof entry.revision !== "string" || !/^[0-9a-f]{64}$/.test(entry.revision))) {
      throw new CollectionError("One or more collection entries are invalid.");
    }
    const ids = entries.map(entry => entry.saleId);
    if (new Set(ids).size !== ids.length) throw new CollectionError("A bill can appear only once in a batch.");
    const date = collectionDate(day);
    if (!date || day > collectionDay()) throw new CollectionError("Enter a valid collection date no later than today.");
    const shared = parseCollectionExpense(command.sharedExpense);
    if (!shared || (kind === "INDIVIDUAL" && shared.cents > 0)) throw new CollectionError("Enter a valid shared batch expense and description.");
    const version = command.reviewedSettingsVersion;
    const driver = command.driverDecision;
    if (driver !== undefined && driver !== "assign" && driver !== "decline" && driver !== "suggested") throw new CollectionError("Review the Driver assignment.");
    if (version !== undefined && (!Number.isSafeInteger(version) || version < 0)) throw new CollectionError("Review the current commission settings.");
    const digest = hash([kind, day, employeeId, entries.map(entry => [
      entry.saleId, entry.amount, entry.method, entry.notes, entry.revision, ...(entry.expense ? [entry.expense] : []),
    ]), ...(command.sharedExpense || version !== undefined ? [command.sharedExpense ?? null, version ?? null] : []),
    ...(driver ? [{ driver }] : [])]);
    return await prisma.$transaction(async tx => {
      const users = await tx.$queryRaw<{ employeeId: string | null }[]>`
        SELECT "employeeId" FROM "User" WHERE "id"=${actor} AND "isActive" FOR SHARE
      `;
      if (!users.length) throw new CollectionError("Your account is unavailable.");
      const accountEmployee = users[0].employeeId;
      if (accountEmployee) {
        const active = await tx.$queryRaw`SELECT 1 FROM "Employee" WHERE "id"=${accountEmployee} AND "isActive" FOR SHARE` as unknown[];
        if (!active.length) throw new CollectionError("Your account is unavailable.");
      }
      await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtext(${actor}), hashtext(${requestKey}))`;
      const prior = await tx.collectionBatch.findUnique({ where: { enteredByUserId_requestKey: { enteredByUserId: actor, requestKey } } });
      if (prior) {
        if (prior.requestDigest !== digest) throw new CollectionError("This request has already been used. Review the saved collection before trying again.");
        return { success: true as const, id: prior.id };
      }
      const collectors = await tx.$queryRaw<{ id: string }[]>`
        SELECT e.id FROM "Employee" e WHERE e.id=${employeeId} AND e."isActive"
        FOR SHARE OF e
      `;
      if (!collectors.length) throw new CollectionError("Select an active collector.");
      const eligible = await tx.$queryRaw<{ id: string }[]>`
        SELECT e.id FROM "Employee" e WHERE e.id=${employeeId} AND ${employedOnSql(day)}
      `;
      if (!eligible.length) throw new CollectionError("The collector was outside their employment period on this date.");
      await acquireSaleLifecycleLocks(tx, ids);
      const sales = await tx.sale.findMany({ where: { id: { in: ids } }, select: readFields });
      const byId = new Map(sales.map(sale => [sale.id, summarize(sale, day)]));
      const reviewed = entries.map(entry => {
        const sale = byId.get(entry.saleId);
        if (!sale?.eligible) throw new CollectionError(sale?.status === "WRITTEN_OFF" ? "This bill was written off." :
          sale?.suspended ? "Collections are suspended for this bill." : "This bill is no longer eligible for collection.", entry.saleId);
        if (day < sale.saleDay) throw new CollectionError("The collection date cannot be earlier than the sale date.", entry.saleId);
        if (sale.revision !== entry.revision) throw new CollectionError("This bill changed. Refresh its balance and review the allocation again.", entry.saleId);
        const amount = collectionCents(entry.amount);
        if (!amount || amount > sale.outstanding) throw new CollectionError("Enter a positive amount within the outstanding balance.", entry.saleId);
        const { allocations, unapplied } = allocateCollection(sale.installments, amount);
        if (unapplied) throw new CollectionError("The installment schedule could not be reconciled.", entry.saleId);
        const expense = parseCollectionExpense(entry.expense);
        if (!expense || expense.cents > amount) throw new CollectionError("Enter a valid expense and description within the customer payment.", entry.saleId);
        return { entry, sale, amount, allocations, expense };
      });
      const [settings] = await tx.$queryRaw<{ collectionRate: Prisma.Decimal; version: number }[]>`
        SELECT "collectionRate", version FROM "EmployeeCommissionSettings" WHERE id=1 FOR SHARE
      `;
      if (!settings) throw new CollectionError("Commission settings are unavailable.");
      await lockEmployeeCommission(tx, employeeId);
      if (version !== undefined && version !== settings.version) throw new CollectionError("Commission settings changed. Refresh and review the collection.");
      const rate = settings.collectionRate;
      const totals = reconcileCollectionExpenses(reviewed.map(row => ({ gross: row.amount, expense: row.expense.cents })), shared.cents, rate.toFixed(2));
      if (!totals) throw new CollectionError("Total expenses cannot exceed gross collections.");
      const batch = await tx.collectionBatch.create({
        data: { collectionDate: date, enteredByUserId: actor, kind, requestKey, requestDigest: digest },
      });
      await tx.employeeCollectionCommission.create({
        data: { batchId: batch.id, employeeId, businessDate: new Date(day + "T00:00:00Z"), postedAt: new Date(), rate, settingsVersion: settings.version,
          gross: collectionDecimal(totals.gross), entryExpenses: collectionDecimal(totals.entryExpenses),
          sharedExpense: collectionDecimal(shared.cents), sharedDescription: shared.description || null,
          net: collectionDecimal(totals.net), amount: collectionDecimal(totals.amount) },
      });
      if (driver) await recordDriverDecision(tx, employeeId, new Date(day + "T00:00:00Z"), actor, driver, "COLLECTIONS");
      for (const [index, { entry, sale, amount, allocations, expense }] of reviewed.entries()) {
        const decimal = new Prisma.Decimal(collectionDecimal(amount));
        const payment = await tx.payment.create({
          data: {
            saleId: sale.id, collectionBatchId: batch.id, collectedById: employeeId, paymentDate: date,
            amount: decimal, method: entry.method, notes: entry.notes.trim() || null,
            commissionRate: rate, commissionAmount: totals.allocations[index],
            collectionExpense: collectionDecimal(expense.cents), expenseDescription: expense.description || null,
            allocations: { createMany: { data: allocations.map(row => ({ installmentId: row.id, amount: collectionDecimal(row.applied) })) } },
          },
        });
        // Touch the locked sale even for partial payments so Serializable lifecycle writers cannot commit an old snapshot.
        await tx.sale.update({ where: { id: sale.id }, data: { status: amount === sale.outstanding ? "PAID" : "ACTIVE" } });
        await tx.auditLog.create({
          data: { userId: actor, action: "COLLECTION_POSTED", entityType: "Payment", entityId: payment.id,
            afterData: { saleId: sale.id, batchId: batch.id, collectorId: employeeId, day, method: entry.method, amount: decimal.toFixed(2) } },
        });
      }
      return { success: true as const, id: batch.id };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted, timeout: 45_000 });
  } catch (error) {
    if (error instanceof CollectionError) return { success: false as const, error: error.message, saleId: error.saleId };
    console.error("Collection transaction could not be confirmed.");
    return { success: false as const, uncertain: true as const, error: "Could not confirm the collection. Retry the same review to check whether it was recorded." };
  }
}
