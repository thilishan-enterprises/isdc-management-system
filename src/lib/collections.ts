import { createHash, randomUUID } from "node:crypto";
import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { DraftPostingError, lockDraftForPosting, retireUserDraft, type DraftRef } from "@/lib/user-drafts";
import { acquireSaleLifecycleLocks } from "@/lib/sale-lifecycle-lock";
import { ACTIVE_CANCELLATION_STATUSES } from "@/lib/sale-cancellation";
import { normalizePhone } from "@/lib/customer-contact";
import { preferCurrentCustomerProfile } from "@/lib/customer-display";
import { employedOnSql } from "@/lib/employee-employment";
import { DriverRateChanged, recordDriverDecision, type DriverDecision } from "@/lib/employee-driver";
import { lockCommissionRates, parseCommissionRate } from "@/lib/commission-settings";
import { lockEmployeeCommission } from "@/lib/employee-commission-adjustment";
import { lockVehicleDriverDays, lockVehiclesForShare, recordVehicleDriverDay } from "@/lib/vehicle-management";
import { allocateCollection, collectionCents, collectionDate, collectionDay, collectionDecimal, overdueCollectionCents, remainingCollectionCents } from "./collection-money";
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
  items: { where: { effective: true }, orderBy: { id: "asc" }, take: 4, select: { productName: true } },
  cancellations: { where: { status: { in: [...ACTIVE_CANCELLATION_STATUSES] } }, take: 1, select: { id: true } },
  payments: { where: { status: "POSTED" }, orderBy: { id: "asc" }, select: { id: true, amount: true, updatedAt: true } },
  installments: {
    where: { scheduleCurrent: true },
    orderBy: [{ dueDate: "asc" }, { installmentNumber: "asc" }, { id: "asc" }],
    select: { id: true, dueDate: true, installmentNumber: true, scheduledAmount: true,
      allocations: { select: { amount: true, payment: { select: { saleId: true, status: true } } } } },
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
    remaining: remainingCollectionCents(cents(row.scheduledAmount), row.allocations.map(entry => ({ amount: cents(entry.amount), status: entry.payment.status }))),
    foreignAllocation: row.allocations.some(entry => entry.payment.status === "POSTED" && entry.payment.saleId !== sale.id),
  }));
  const unpaid = installments.filter(item => item.remaining > 0);
  const consistent = installments.every(row => row.remaining >= 0 && !row.foreignAllocation) &&
    installments.reduce((sum, row) => sum + row.remaining, 0) === outstanding;
  const customer = preferCurrentCustomerProfile(sale.customer, sale.customerSnapshot);
  const manageable = sale.status === "ACTIVE" && sale.cancellations.length === 0 && outstanding > 0 && consistent;
  const suspended = sale.collectionSuspendedAt !== null;
  return {
    id: sale.id, bill: sale.billNumber, customer: customer.fullName, mobile: customer.mobile,
    products: sale.items.map(item => item.productName).join(", "),
    saleDay: collectionDay(sale.saleDate), outstanding, status: sale.status,
    total: cents(sale.totalAmount), advance: cents(sale.advancePayment), posted, suspended,
    cancellationActive: sale.cancellations.length > 0, manageable,
    eligible: manageable && !suspended,
    overdue: overdueCollectionCents(unpaid, day),
    nextDue: unpaid[0]?.due ?? null, regular: sale.installments.find(row => row.installmentNumber === 1)?.scheduledAmount.toFixed(2) ?? null,
    installments: unpaid.map(({ id, number, due, remaining }) => ({ id, number, due, remaining })),
    revision: hash([sale.updatedAt, sale.status, sale.collectionSuspendedAt, sale.cancellations, outstanding, sale.payments, installments]),
  };
}

export type CollectionSale = ReturnType<typeof summarize>;

export async function findCollectionSales(query: string, employeeId: string, day: string, restricted = false) {
  const search = query.trim();
  if (!search && !employeeId) return [];
  const availability = restricted
    ? { OR: [{ status: "ACTIVE" as const, collectionSuspendedAt: { not: null } }, { status: "WRITTEN_OFF" as const }] }
    : collectibleWhere;
  const find = (conditions: Prisma.SaleWhereInput[]) =>
    prisma.sale.findMany({
      where: {
        AND: [availability, ...conditions, ...(employeeId ? [{ salesEmployeeId: employeeId }] : [])],
      },
      orderBy: [{ billNumber: "asc" }, { id: "asc" }],
      take: 20,
      select: readFields,
    });
  const present = (rows: Awaited<ReturnType<typeof find>>) =>
    rows.map((sale) => summarize(sale, day)).filter((sale) => restricted || sale.eligible);

  if (/^\d{4}$/.test(search)) {
    const exact = await prisma.sale.findFirst({
      where: { billNumber: { equals: search, mode: "insensitive" } },
      select: { ...readFields, salesEmployeeId: true },
    });
    if (exact) {
      if (employeeId && exact.salesEmployeeId !== employeeId) return [];
      const sale = summarize(exact, day);
      const available = restricted
        ? sale.status === "WRITTEN_OFF" || (sale.status === "ACTIVE" && sale.suspended)
        : sale.eligible;
      return available ? [sale] : [];
    }
  }

  // Four-digit bill numbers are handled by the exact lookup above. Shorter
  // numeric input may be a partial bill number; avoid a redundant contains
  // query for four-digit customer/contact searches with no exact bill.
  if (/^\d{1,3}$/.test(search)) {
    const billMatches = await find([
      { billNumber: { contains: search, mode: "insensitive" } },
    ]);
    if (billMatches.length) return present(billMatches);
  }

  return present(await find(search ? [collectionSearch(search)] : []));
}

export async function readCollectionSale(id: string, day: string, db: Prisma.TransactionClient = prisma) {
  const sale = await db.sale.findUnique({ where: { id }, select: readFields });
  return sale ? summarize(sale, day) : null;
}

export async function readCollectionSales(references: { id: string; day: string }[]) {
  const ids = [...new Set(references.map(row => row.id))];
  const rows = await prisma.sale.findMany({ where: { id: { in: ids } }, select: readFields });
  const sales = new Map(rows.map(row => [row.id, row]));
  return references.map(({ id, day }) => {
    const sale = sales.get(id);
    return sale ? summarize(sale, day) : null;
  });
}

export type CollectionEntry = {
  saleId: string; amount: string; method: "CASH" | "BANK_TRANSFER"; notes: string; revision: string; expense?: ExpenseInput;
  day?: string; employeeId?: string; driverDecision?: DriverDecision; vehicleId?: string;
};
export function collectionEntryDigestValue(entry: CollectionEntry) {
  const expense = parseCollectionExpense(entry.expense);
  return [entry.saleId, entry.amount, entry.method, entry.notes, entry.revision,
    expense ? [expense.cents, expense.description, expense.type ?? null, expense.vehicleId ?? null] : null,
    entry.day ?? null, entry.employeeId ?? null, entry.driverDecision ?? null, entry.vehicleId ?? null];
}
type CollectionDraft = { actor: Parameters<typeof lockDraftForPosting>[1]; ref: DraftRef };
export type CollectionCommand = {
  requestKey: string; kind: "INDIVIDUAL" | "BATCH" | "MULTI_PAYMENT"; day: string; employeeId: string; entries: CollectionEntry[];
  vehicleId?: string;
  sharedExpense?: ExpenseInput;
  reviewedSettingsVersion?: number;
  reviewedCollectionRate?: string;
  reviewedDriverRate?: string;
  driverDecision?: DriverDecision;
};

class CollectionError extends Error {
  constructor(message: string, readonly saleId?: string) { super(message); }
}

class CollectionRateChanged extends Error {
  constructor(readonly previous: string | null, readonly current: string) {
    super("Review the current collection commission before posting.");
  }
}

function verifyCollectionRate(command: CollectionCommand, rates: Awaited<ReturnType<typeof lockCommissionRates>>) {
  if (command.reviewedCollectionRate !== undefined) {
    const reviewed = parseCommissionRate("collectionRate", command.reviewedCollectionRate);
    if (!reviewed?.eq(rates.collectionRate)) throw new CollectionRateChanged(reviewed?.toFixed(2) ?? null, rates.collectionRate.toFixed(2));
  } else if (command.reviewedSettingsVersion !== undefined && command.reviewedSettingsVersion !== rates.version) {
    throw new CollectionError("Commission settings changed. Refresh and review the payments again.");
  }
}

async function postMultiplePayments(actor: string, command: CollectionCommand, digest: string, recovery?: CollectionDraft) {
  const { requestKey, entries } = command;
  const saleId = entries[0]?.saleId;
  if (!saleId || command.vehicleId || command.driverDecision) {
    throw new CollectionError("Multiple-payment details must be recorded separately for each payment.");
  }
  return await prisma.$transaction(async tx => {
    const draft = recovery && await lockDraftForPosting(tx, recovery.actor, "COLLECTION", recovery.ref);
    if (draft?.receipt) return replayDraftCollection(draft.receipt, digest);
    if (draft) matchDraftCollection(draft.payload, command);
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
    const prior = await tx.collectionSubmission.findUnique({ where: { enteredByUserId_requestKey: { enteredByUserId: actor, requestKey } } });
    if (prior) {
      if (prior.requestDigest !== digest) throw new CollectionError("This request has already been used. Review the saved payments before trying again.");
      if (draft) await retireUserDraft(tx, draft, `${digest}:${prior.id}`);
      return { success: true as const, id: prior.id };
    }
    const priorSingle = await tx.collectionBatch.findUnique({ where: { enteredByUserId_requestKey: { enteredByUserId: actor, requestKey } } });
    if (priorSingle) throw new CollectionError("This request key was already used for another collection.");

    const days = entries.map(entry => entry.day!);
    if (entries.some(entry => entry.day! > collectionDay())) throw new CollectionError("A payment date cannot be later than today.", saleId);
    const employeeIds = [...new Set(entries.map(entry => entry.employeeId!))].sort();
    const activeEmployees = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM "Employee"
      WHERE id IN (${Prisma.join(employeeIds)}) AND "isActive"
      ORDER BY id FOR SHARE
    `;
    if (activeEmployees.length !== employeeIds.length)
      throw new CollectionError("Select an active collector.", saleId);
    const employmentChecks = [
      ...new Map(
        entries.map((entry) => [
          `${entry.employeeId!}\0${entry.day!}`,
          entry,
        ]),
      ).values(),
    ];
    for (const entry of employmentChecks) {
      const employed = await tx.$queryRaw<{ id: string }[]>`
        SELECT e.id FROM "Employee" e WHERE e.id=${entry.employeeId!} AND ${employedOnSql(entry.day!)}
      `;
      if (!employed.length) throw new CollectionError("A collector was outside their employment period on the payment date.", saleId);
    }

    await acquireSaleLifecycleLocks(tx, [saleId]);
    const stored = await tx.sale.findUnique({ where: { id: saleId }, select: readFields });
    const sale = stored ? summarize(stored, days[0]) : null;
    if (!sale?.eligible) throw new CollectionError(sale?.status === "WRITTEN_OFF" ? "This bill was written off." :
      sale?.suspended ? "Collections are suspended for this bill." : "This bill is no longer eligible for collection.", saleId);
    let outstanding = sale.outstanding;
    const installments = sale.installments.map(row => ({ ...row }));
    const reviewed = entries.map(entry => {
      if (entry.revision !== sale.revision) throw new CollectionError("This bill changed. Refresh its balance and review the payments again.", saleId);
      if (entry.day! < sale.saleDay) throw new CollectionError("A payment date cannot be earlier than the sale date.", saleId);
      const amount = collectionCents(entry.amount);
      if (!amount || amount > outstanding) throw new CollectionError("Combined payments must be positive and within the bill's outstanding balance.", saleId);
      const allocation = allocateCollection(installments, amount);
      if (allocation.unapplied) throw new CollectionError("The installment schedule could not be reconciled.", saleId);
      for (const row of allocation.allocations) {
        const current = installments.find(item => item.id === row.id);
        if (current) current.remaining -= row.applied;
      }
      outstanding -= amount;
      const expense = parseCollectionExpense(entry.expense);
      if (!expense || expense.cents > amount) throw new CollectionError("Enter a valid expense and description within its payment.", saleId);
      return { entry, amount, allocation: allocation.allocations, expense };
    });

    const settings = await lockCommissionRates(tx);
    verifyCollectionRate(command, settings);
    for (const employeeId of employeeIds) await lockEmployeeCommission(tx, employeeId);
    const driverOrder = [...reviewed].sort((a, b) =>
      a.entry.employeeId!.localeCompare(b.entry.employeeId!) || a.entry.day!.localeCompare(b.entry.day!) ||
      entries.indexOf(a.entry) - entries.indexOf(b.entry));
    for (const row of driverOrder) {
      const entry = row.entry;
      if (entry.vehicleId && entry.driverDecision === "decline") throw new CollectionError("A vehicle association requires Driver duty.", saleId);
      const driver = entry.vehicleId && entry.driverDecision !== "assign" && entry.driverDecision !== "suggested"
        ? "assign" : entry.driverDecision;
      if (driver) await recordDriverDecision(tx, entry.employeeId!, new Date(entry.day! + "T00:00:00Z"), actor, driver,
        "COLLECTIONS", command.reviewedDriverRate);
    }
    await lockVehicleDriverDays(tx, reviewed.flatMap(row => row.entry.vehicleId ? [{
      employeeId: row.entry.employeeId!, vehicleId: row.entry.vehicleId,
      day: new Date(row.entry.day! + "T00:00:00Z"),
    }] : []));
    const attributedVehicleIds = [...new Set(reviewed.flatMap(row => [
      ...(row.expense.cents && row.expense.vehicleId ? [row.expense.vehicleId] : []),
      ...(row.entry.vehicleId ? [row.entry.vehicleId] : []),
    ]))].sort();
    const vehicleChecks = new Map<string, { vehicleId: string; day: string }>();
    for (const vehicleId of attributedVehicleIds) {
      for (const entry of reviewed.filter(row => row.entry.vehicleId === vehicleId || row.expense.vehicleId === vehicleId)) {
        const day = entry.entry.day!;
        vehicleChecks.set(`${vehicleId}\0${day}`, { vehicleId, day });
      }
    }
    for (const { vehicleId, day } of vehicleChecks.values()) {
      const vehicleDate = collectionDate(day)!;
      const valid = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM "Vehicle" WHERE id=${vehicleId}
          AND ("isActive" OR ("deactivatedAt" IS NOT NULL AND ${vehicleDate}::date <= "deactivatedAt"))
        FOR SHARE
      `;
      if (!valid.length) throw new CollectionError("A payment vehicle is no longer eligible for its date.", saleId);
    }

    const submission = await tx.collectionSubmission.create({ data: { enteredByUserId: actor, requestKey, requestDigest: digest } });
    const recorded = await Promise.all(reviewed.map(async (row, index) => {
      const entryDay = row.entry.day!;
      const collectionDateValue = collectionDate(entryDay)!;
      const batchKey = randomUUID();
      const batchDigest = hash([digest, index, collectionEntryDigestValue(row.entry)]);
      const batch = await tx.collectionBatch.create({ data: {
        collectionDate: collectionDateValue, enteredByUserId: actor, kind: "INDIVIDUAL",
        requestKey: batchKey, requestDigest: batchDigest, submissionId: submission.id,
      } });
      return { ...row, index, batch };
    }));
    const vehicleOrder = recorded.filter(row => row.entry.vehicleId).sort((a, b) =>
      a.entry.employeeId!.localeCompare(b.entry.employeeId!) || a.entry.vehicleId!.localeCompare(b.entry.vehicleId!) ||
      a.entry.day!.localeCompare(b.entry.day!) || a.index - b.index);
    for (const row of vehicleOrder) {
      await recordVehicleDriverDay(tx, {
        actorId: actor, employeeId: row.entry.employeeId!, vehicleId: row.entry.vehicleId!,
        day: new Date(row.entry.day! + "T00:00:00Z"), sourceType: "COLLECTION", sourceId: row.batch.id,
      });
    }
    for (const row of recorded) {
      const entryDay = row.entry.day!;
      const collectionDateValue = collectionDate(entryDay)!;
      const employeeId = row.entry.employeeId!;
      const expenseTotals = reconcileCollectionExpenses([{ gross: row.amount, expense: row.expense.cents }], 0, settings.collectionRate.toFixed(2));
      if (!expenseTotals) throw new CollectionError("The payment expenses cannot exceed its gross amount.", saleId);
      await tx.employeeCollectionCommission.create({ data: {
        batchId: row.batch.id, employeeId, businessDate: new Date(entryDay + "T00:00:00Z"), postedAt: new Date(),
        rate: settings.collectionRate, settingsVersion: settings.version,
        gross: collectionDecimal(expenseTotals.gross), entryExpenses: collectionDecimal(expenseTotals.entryExpenses),
        sharedExpense: "0.00", sharedDescription: null, net: collectionDecimal(expenseTotals.net), amount: collectionDecimal(expenseTotals.amount),
      } });
      const amount = new Prisma.Decimal(collectionDecimal(row.amount));
      const payment = await tx.payment.create({ data: {
        saleId, collectionBatchId: row.batch.id, collectedById: employeeId, paymentDate: collectionDateValue,
        amount, method: row.entry.method, notes: row.entry.notes.trim() || null,
        commissionRate: settings.collectionRate, commissionAmount: collectionDecimal(expenseTotals.amount),
        collectionExpense: collectionDecimal(row.expense.cents), expenseDescription: row.expense.description || null,
        collectionExpenseType: row.expense.cents ? row.expense.type ?? null : null,
        collectionExpenseVehicleId: row.expense.cents ? row.expense.vehicleId ?? null : null,
        allocations: { createMany: { data: row.allocation.map(item => ({ installmentId: item.id, amount: collectionDecimal(item.applied) })) } },
      } });
      await tx.auditLog.create({ data: {
        userId: actor, action: "COLLECTION_POSTED", entityType: "Payment", entityId: payment.id,
        afterData: { saleId, submissionId: submission.id, batchId: row.batch.id, collectorId: employeeId, day: entryDay, method: row.entry.method, amount: amount.toFixed(2) },
      } });
    }
    await tx.sale.update({ where: { id: saleId }, data: { status: outstanding === 0 ? "PAID" : "ACTIVE" } });
    await tx.auditLog.create({ data: {
      userId: actor, action: "MULTI_PAYMENT_COLLECTION_POSTED", entityType: "CollectionSubmission", entityId: submission.id,
      afterData: { saleId, payments: reviewed.length, gross: collectionDecimal(reviewed.reduce((sum, row) => sum + row.amount, 0)), batchIds: recorded.map(row => row.batch.id) },
    } });
    if (draft) await retireUserDraft(tx, draft, `${digest}:${submission.id}`);
    return { success: true as const, id: submission.id };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted, timeout: 45_000 });
}

function replayDraftCollection(receipt: string, digest: string) {
  const [originalDigest, id] = receipt.split(":");
  if (originalDigest !== digest || !id) throw new DraftPostingError();
  return { success: true as const, id };
}

function matchDraftCollection(payload: Prisma.JsonValue, command: CollectionCommand) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload) || !Array.isArray(payload.entries)) throw new DraftPostingError();
  const multi = command.kind === "MULTI_PAYMENT";
  const batch = command.kind === "BATCH";
  if ((!batch && payload.recordingMode !== (multi ? "MULTIPLE" : "SINGLE")) ||
    (!multi && (payload.day !== command.day || payload.employee !== command.employeeId ||
      (payload.vehicleId || undefined) !== command.vehicleId || (payload.driverDecision ?? undefined) !== command.driverDecision)) ||
    JSON.stringify(parseCollectionExpense(payload.sharedExpense as ExpenseInput | undefined)) !==
      JSON.stringify(parseCollectionExpense(command.sharedExpense))) throw new DraftPostingError();
  if (JSON.stringify(payload.entries.map(entry => collectionEntryDigestValue(entry as CollectionEntry))) !==
    JSON.stringify(command.entries.map(collectionEntryDigestValue))) throw new DraftPostingError();
}

export async function postCollections(actor: string, command: CollectionCommand, recovery?: CollectionDraft) {
  try {
    if (!command || typeof command !== "object") throw new CollectionError("Invalid collection details.");
    const { requestKey, kind, day, employeeId, entries } = command;
    if (typeof requestKey !== "string" || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(requestKey) ||
      !["INDIVIDUAL", "BATCH", "MULTI_PAYMENT"].includes(kind) || typeof day !== "string" ||
      typeof employeeId !== "string" || !employeeId || employeeId.length > 100 || !Array.isArray(entries) || entries.length < 1 || entries.length > 100 ||
      (kind === "INDIVIDUAL" && entries.length !== 1)) throw new CollectionError("Invalid collection details.");
    if (entries.some(entry => !entry || typeof entry.saleId !== "string" || !entry.saleId || entry.saleId.length > 100 ||
      typeof entry.amount !== "string" || !["CASH", "BANK_TRANSFER"].includes(entry.method) ||
      typeof entry.notes !== "string" || entry.notes.length > 1000 || typeof entry.revision !== "string" || !/^[0-9a-f]{64}$/.test(entry.revision))) {
      throw new CollectionError("One or more collection entries are invalid.");
    }
    const ids = entries.map(entry => entry.saleId);
    if (kind === "MULTI_PAYMENT") {
      if (entries.length < 2 || new Set(ids).size !== 1 || entries.some(entry =>
        typeof entry.day !== "string" || !collectionDate(entry.day) ||
        typeof entry.employeeId !== "string" || !entry.employeeId || entry.employeeId.length > 100 ||
        (entry.driverDecision !== undefined && !["assign", "decline", "suggested"].includes(entry.driverDecision)) ||
        (entry.vehicleId !== undefined && (typeof entry.vehicleId !== "string" || entry.vehicleId.length > 100)))) {
        throw new CollectionError("Multiple payments must contain at least two valid entries for one bill.");
      }
    } else if (new Set(ids).size !== ids.length) throw new CollectionError("A bill can appear only once in a batch.");
    const date = collectionDate(day);
    if (!date || day > collectionDay()) throw new CollectionError("Enter a valid collection date no later than today.");
    const shared = parseCollectionExpense(command.sharedExpense);
    if (!shared || ((kind === "INDIVIDUAL" || kind === "MULTI_PAYMENT") && shared.cents > 0)) throw new CollectionError("Enter a valid shared batch expense and description.");
    const version = command.reviewedSettingsVersion;
    if ([command.reviewedCollectionRate, command.reviewedDriverRate].some(rate =>
      rate !== undefined && (typeof rate !== "string" || rate.length > 16))) throw new CollectionError("Review the current commission rates.");
    const driver = command.driverDecision;
    if (driver !== undefined && driver !== "assign" && driver !== "decline" && driver !== "suggested") throw new CollectionError("Review the Driver assignment.");
    if (version !== undefined && (!Number.isSafeInteger(version) || version < 0)) throw new CollectionError("Review the current commission settings.");
    if (command.vehicleId !== undefined && (typeof command.vehicleId !== "string" || command.vehicleId.length > 100)) throw new CollectionError("Select a valid vehicle.");
    const digest = hash([kind, day, employeeId, command.vehicleId ?? null, entries.map(collectionEntryDigestValue),
      (() => { const parsed = parseCollectionExpense(command.sharedExpense); return [parsed?.cents ?? null, parsed?.description ?? null, parsed?.type ?? null, parsed?.vehicleId ?? null]; })(), version ?? null,
    ...(driver ? [{ driver }] : []),
    ...(command.reviewedCollectionRate !== undefined || command.reviewedDriverRate !== undefined
      ? [{ collectionRate: command.reviewedCollectionRate ?? null, driverRate: command.reviewedDriverRate ?? null }] : [])]);
    if (kind === "MULTI_PAYMENT") return await postMultiplePayments(actor, command, digest, recovery);
    return await prisma.$transaction(async tx => {
      const draft = recovery && await lockDraftForPosting(tx, recovery.actor, kind === "BATCH" ? "BATCH" : "COLLECTION", recovery.ref);
      if (draft?.receipt) return replayDraftCollection(draft.receipt, digest);
      if (draft) matchDraftCollection(draft.payload, command);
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
        if (draft) await retireUserDraft(tx, draft, `${digest}:${prior.id}`);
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
      const settings = await lockCommissionRates(tx);
      verifyCollectionRate(command, settings);
      await lockEmployeeCommission(tx, employeeId);
      const rate = settings.collectionRate;
      const totals = reconcileCollectionExpenses(reviewed.map(row => ({ gross: row.amount, expense: row.expense.cents })), shared.cents, rate.toFixed(2));
      if (!totals) throw new CollectionError("Total expenses cannot exceed gross collections.");
      const businessDate = new Date(day + "T00:00:00Z");
      if (driver) await recordDriverDecision(tx, employeeId, businessDate, actor, driver, "COLLECTIONS", command.reviewedDriverRate);
      if (command.vehicleId) {
        if (driver === "decline") throw new CollectionError("A vehicle association requires the Driver duty.");
        if (driver !== "assign" && driver !== "suggested") await recordDriverDecision(tx, employeeId, businessDate, actor, "assign",
          "COLLECTIONS", command.reviewedDriverRate);
      }
      if (command.vehicleId) await lockVehicleDriverDays(tx, [{ employeeId, vehicleId: command.vehicleId, day: businessDate }]);
      const attributedVehicleIds = [...new Set([
        ...reviewed.flatMap(row => row.expense.cents ? row.expense.vehicleId ? [row.expense.vehicleId] : [] : []),
        ...(shared.cents && shared.vehicleId ? [shared.vehicleId] : []),
        ...(command.vehicleId ? [command.vehicleId] : []),
      ])].sort((left, right) => left.localeCompare(right));
      await lockVehiclesForShare(tx, attributedVehicleIds);
      const expenseVehicleIds = attributedVehicleIds.filter(id => id !== command.vehicleId);
      if (expenseVehicleIds.length) {
        const validVehicles = await tx.$queryRaw<{ id: string }[]>`
          SELECT id FROM "Vehicle" WHERE id IN (${Prisma.join(expenseVehicleIds)})
            AND ("isActive" OR ("deactivatedAt" IS NOT NULL AND ${date}::date <= "deactivatedAt"))
          ORDER BY id
        `;
        if (validVehicles.length !== expenseVehicleIds.length) throw new CollectionError("A collection expense vehicle is no longer eligible for this date.");
      }
      const batch = await tx.collectionBatch.create({
        data: { collectionDate: date, enteredByUserId: actor, kind, requestKey, requestDigest: digest,
          sharedExpenseType: shared.cents ? shared.type ?? null : null,
          sharedExpenseVehicleId: shared.cents ? shared.vehicleId ?? null : null },
      });
      await tx.employeeCollectionCommission.create({
        data: { batchId: batch.id, employeeId, businessDate: new Date(day + "T00:00:00Z"), postedAt: new Date(), rate, settingsVersion: settings.version,
          gross: collectionDecimal(totals.gross), entryExpenses: collectionDecimal(totals.entryExpenses),
          sharedExpense: collectionDecimal(shared.cents), sharedDescription: shared.description || null,
          net: collectionDecimal(totals.net), amount: collectionDecimal(totals.amount) },
      });
      if (command.vehicleId) {
        await recordVehicleDriverDay(tx, { actorId: actor, employeeId, vehicleId: command.vehicleId, day: businessDate, sourceType: kind === "BATCH" ? "BATCH" : "COLLECTION", sourceId: batch.id });
      }
      for (const [index, { entry, sale, amount, allocations, expense }] of reviewed.entries()) {
        const decimal = new Prisma.Decimal(collectionDecimal(amount));
        const payment = await tx.payment.create({
          data: {
            saleId: sale.id, collectionBatchId: batch.id, collectedById: employeeId, paymentDate: date,
            amount: decimal, method: entry.method, notes: entry.notes.trim() || null,
            commissionRate: rate, commissionAmount: totals.allocations[index],
            collectionExpense: collectionDecimal(expense.cents), expenseDescription: expense.description || null,
            collectionExpenseType: expense.cents ? expense.type ?? null : null,
            collectionExpenseVehicleId: expense.cents ? expense.vehicleId ?? null : null,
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
      if (draft) await retireUserDraft(tx, draft, `${digest}:${batch.id}`);
      return { success: true as const, id: batch.id };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted, timeout: 45_000 });
  } catch (error) {
    if (error instanceof DriverRateChanged) return { success: false as const, error: error.message,
      rateChange: { field: "driver" as const, ...error.change } };
    if (error instanceof CollectionRateChanged) return { success: false as const, error: error.message,
      rateChange: { field: "collection" as const, previous: error.previous, current: error.current } };
    if (error instanceof DraftPostingError) return { success: false as const, error: error.message };
    if (error instanceof CollectionError) return { success: false as const, error: error.message, saleId: error.saleId };
    console.error("Collection transaction could not be confirmed.");
    return { success: false as const, uncertain: true as const, error: "Could not confirm the collection. Retry the same review to check whether it was recorded." };
  }
}
