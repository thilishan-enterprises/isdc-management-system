import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { collectionDate, collectionDay, collectionDayMs } from "./collection-money";
import { collectionSearch } from "./collections";
import { directoryWindow } from "./directory-pagination";

type DueRow = { id: string; bill: string; customer: string; suspended: boolean; outstanding: Prisma.Decimal; overdue: Prisma.Decimal;
  dueToday: Prisma.Decimal; upcoming: Prisma.Decimal; nextDue: Date; regular: Prisma.Decimal };

function balances(today: Date) {
  const tomorrow = new Date(today.valueOf() + collectionDayMs);
  return Prisma.sql`
    WITH paid AS (
      SELECT "saleId", sum(amount) AS total FROM "Payment" WHERE status='POSTED' GROUP BY "saleId"
    ), allocated AS (
      SELECT a."installmentId", sum(a.amount) AS total, bool_and(p."saleId"=i."saleId") AS valid
      FROM "PaymentAllocation" a JOIN "Payment" p ON p.id=a."paymentId" AND p.status='POSTED'
      JOIN "Installment" i ON i.id=a."installmentId"
      GROUP BY a."installmentId"
    ), schedule AS (
      SELECT i."saleId", sum(i."scheduledAmount"-coalesce(a.total,0)) AS outstanding,
        coalesce(sum(i."scheduledAmount"-coalesce(a.total,0)) FILTER (WHERE i."dueDate"<${today}),0) AS overdue,
        coalesce(sum(i."scheduledAmount"-coalesce(a.total,0)) FILTER (WHERE i."dueDate">=${today} AND i."dueDate"<${tomorrow}),0) AS "dueToday",
        coalesce(sum(i."scheduledAmount"-coalesce(a.total,0)) FILTER (WHERE i."dueDate">=${tomorrow}),0) AS upcoming,
        min(i."dueDate") FILTER (WHERE i."scheduledAmount">coalesce(a.total,0)) AS "nextDue",
        max(i."scheduledAmount") FILTER (WHERE i."installmentNumber"=1) AS regular,
        bool_and(i."scheduledAmount">=coalesce(a.total,0) AND coalesce(a.valid,true)) AS valid
      FROM "Installment" i LEFT JOIN allocated a ON a."installmentId"=i.id
      GROUP BY i."saleId"
    ), eligible AS (
      SELECT s.id, s."billNumber" AS bill, s."salesEmployeeId", s."customerId", s."collectionSuspendedAt" IS NOT NULL AS suspended,
        EXISTS (SELECT 1 FROM "SaleCancellation" c WHERE c."saleId"=s.id AND c.status IN ('REQUESTED','APPROVED','SETTLEMENT_PENDING')) AS "cancellationActive",
        schedule.outstanding, schedule.overdue, schedule."dueToday", schedule.upcoming, schedule."nextDue", schedule.regular
      FROM "Sale" s JOIN schedule ON schedule."saleId"=s.id LEFT JOIN paid ON paid."saleId"=s.id
      WHERE s.status='ACTIVE' AND schedule.valid AND schedule.outstanding>0
        AND schedule.outstanding=s."totalAmount"-s."advancePayment"-coalesce(paid.total,0)
    )`;
}

export async function collectionOverview(day: string) {
  const today = collectionDate(day)!;
  const tomorrow = new Date(today.valueOf() + collectionDayMs);
  const [daily, month, balance] = await Promise.all([
    prisma.payment.aggregate({ where: { status: "POSTED", paymentDate: { gte: today, lt: tomorrow } }, _sum: { amount: true }, _count: true }),
    prisma.payment.aggregate({ where: { status: "POSTED", paymentDate: { gte: collectionDate(`${day.slice(0, 7)}-01`)!, lt: tomorrow } }, _sum: { amount: true } }),
    prisma.$queryRaw<{ total: Prisma.Decimal; suspended: Prisma.Decimal }[]>`${balances(today)}
      SELECT coalesce(sum(outstanding) FILTER (WHERE NOT suspended AND NOT "cancellationActive"),0) AS total,
        coalesce(sum(outstanding) FILTER (WHERE suspended),0) AS suspended FROM eligible`,
  ]);
  return { today: daily._sum.amount, count: daily._count, month: month._sum.amount, outstanding: balance[0].total, suspended: balance[0].suspended };
}

type PageInput = Parameters<typeof directoryWindow>[0];

export async function collectionDue(query: string, employee: string, period: string, params: PageInput) {
  const filter = period === "overdue" ? Prisma.sql`AND e.overdue>0` :
    period === "today" ? Prisma.sql`AND e."dueToday">0` : period === "upcoming" ? Prisma.sql`AND e.upcoming>0` : Prisma.empty;
  const pattern = `%${query.replace(/[\\%_]/g, match => `\\${match}`)}%`;
  const eligible = balances(collectionDate(collectionDay())!);
  const where = Prisma.sql`FROM eligible e
    JOIN "Customer" c ON c.id=e."customerId"
    LEFT JOIN "SaleCustomerSnapshot" cs ON cs."saleId"=e.id
    WHERE ${period === "suspended" ? Prisma.sql`e.suspended` : Prisma.sql`NOT e.suspended AND NOT e."cancellationActive"`}
      ${employee ? Prisma.sql`AND e."salesEmployeeId"=${employee}` : Prisma.empty}
      ${query ? Prisma.sql`AND (e.bill ILIKE ${pattern} OR c."fullName" ILIKE ${pattern} OR cs."fullName" ILIKE ${pattern})` : Prisma.empty}
      ${filter}`;
  const [total] = await prisma.$queryRaw<{ count: bigint }[]>`${eligible} SELECT count(*) AS count ${where}`;
  const window = directoryWindow(params, Number(total.count));
  const rows = await prisma.$queryRaw<DueRow[]>`
    ${eligible} SELECT e.*, coalesce(cs."fullName",c."fullName") AS customer ${where}
    ORDER BY e."nextDue", e.bill, e.id LIMIT ${window.take} OFFSET ${window.skip}`;
  return { rows, window };
}

const historyFields = {
  id: true, amount: true, paymentDate: true, method: true, status: true, notes: true, createdAt: true,
  collectedBy: { select: { fullName: true } },
  sale: { select: { id: true, billNumber: true, salesEmployee: { select: { fullName: true } },
    customer: { select: { fullName: true } }, customerSnapshot: { select: { fullName: true } } } },
  collectionBatch: { select: { id: true, kind: true, enteredBy: { select: { username: true } } } },
  allocations: { orderBy: [{ installment: { dueDate: "asc" } }, { id: "asc" }],
    select: { id: true, amount: true, installment: { select: { installmentNumber: true, dueDate: true } } } },
} satisfies Prisma.PaymentSelect;

export type PaymentHistoryRow = Prisma.PaymentGetPayload<{ select: typeof historyFields }>;

export function paymentDetails(id: string) {
  return prisma.payment.findUnique({ where: { id }, select: {
    ...historyFields, collectionExpense: true, expenseDescription: true, commissionAmount: true,
  } });
}

export async function paymentHistory(filters: { query: string; employee: string; from: Date | null; to: Date | null; method: string; kind: string; status: string; receipt: string; bill: string; direction: "asc" | "desc"; sort: string }, params: PageInput) {
  const order: Prisma.PaymentOrderByWithRelationInput = filters.sort === "amount" ? { amount: filters.direction } :
    filters.sort === "bill" ? { sale: { billNumber: filters.direction } } : { paymentDate: filters.direction };
  const where: Prisma.PaymentWhereInput = {
      AND: [
        ...(filters.query ? [{ OR: [{ id: { contains: filters.query } }, { sale: collectionSearch(filters.query) }] }] : []),
        ...(filters.bill ? [{ saleId: filters.bill }] : []),
      ],
      ...(filters.receipt ? { collectionBatchId: filters.receipt } : {}),
      ...(filters.employee ? { collectedById: filters.employee } : {}),
      ...(filters.from || filters.to ? { paymentDate: { gte: filters.from ?? undefined, lt: filters.to ?? undefined } } : {}),
      ...(filters.method === "CASH" || filters.method === "BANK_TRANSFER" ? { method: filters.method } : {}),
      ...(filters.status === "POSTED" || filters.status === "VOIDED" ? { status: filters.status } : {}),
      ...(filters.kind === "INDIVIDUAL" || filters.kind === "BATCH" ? { collectionBatch: { kind: filters.kind } } : {}),
  };
  const window = directoryWindow(params, await prisma.payment.count({ where }));
  const rows = await prisma.payment.findMany({
    where, select: historyFields, orderBy: [order, { id: "asc" }], skip: window.skip, take: window.take,
  });
  return { rows, window };
}

export async function batchHistory(query: string, employee: string, params: PageInput) {
  const where: Prisma.CollectionBatchWhereInput = {
      AND: [
        { OR: [{ kind: "BATCH" }, { kind: null }] },
        ...(query ? [{ OR: [{ id: { contains: query } }, { payments: { some: { sale: collectionSearch(query) } } }] }] : []),
      ],
      ...(employee ? { payments: { some: { collectedById: employee } } } : {}),
  };
  const window = directoryWindow(params, await prisma.collectionBatch.count({ where }));
  const rows = await prisma.collectionBatch.findMany({
    where, orderBy: [{ collectionDate: "desc" }, { id: "asc" }], skip: window.skip, take: window.take,
    select: {
      id: true, collectionDate: true, createdAt: true, kind: true, enteredBy: { select: { username: true } },
      payments: { select: { amount: true, method: true, status: true, collectedBy: { select: { fullName: true } } } },
    },
  });
  return { rows, window };
}
