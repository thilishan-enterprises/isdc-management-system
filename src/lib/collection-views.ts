import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { collectionDate, collectionDay, collectionDayMs } from "./collection-money";
import { collectionSearch } from "./collections";
import { directoryPageSize, directoryWindow } from "./directory-pagination";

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
      WHERE i."scheduleCurrent"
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

export type CustomerFinancialSummary = {
  totalSales: string;
  activeSales: string;
  activeSalesAmount: string;
  totalReceived: string;
  outstanding: string;
};

export async function customerFinancialSummaries(customerIds: string[]) {
  const ids = [...new Set(customerIds.filter(id => typeof id === "string" && id.length > 0))];
  if (!ids.length) return new Map<string, CustomerFinancialSummary>();
  const rows = await prisma.$queryRaw<{ customerId: string; totalSales: Prisma.Decimal; activeSales: bigint; activeSalesAmount: Prisma.Decimal;
    totalReceived: Prisma.Decimal; outstanding: Prisma.Decimal }[]>`
    WITH posted AS (
      SELECT "saleId", sum(amount) AS amount
      FROM "Payment" WHERE status='POSTED' GROUP BY "saleId"
    )
    SELECT s."customerId",
      coalesce(sum(s."totalAmount") FILTER (WHERE s.status <> 'CANCELLED'),0) AS "totalSales",
      count(*) FILTER (WHERE s.status='ACTIVE') AS "activeSales",
      coalesce(sum(s."totalAmount") FILTER (WHERE s.status='ACTIVE'),0) AS "activeSalesAmount",
      coalesce(sum(s."advancePayment" + coalesce(p.amount,0)),0) AS "totalReceived",
      coalesce(sum(s."totalAmount" - s."advancePayment" - coalesce(p.amount,0)) FILTER (WHERE s.status='ACTIVE'),0) AS outstanding
    FROM "Sale" s LEFT JOIN posted p ON p."saleId"=s.id
    WHERE s."customerId" IN (${Prisma.join(ids)})
    GROUP BY s."customerId"`;
  return new Map(rows.map(row => [row.customerId, {
    totalSales: row.totalSales.toFixed(2),
    activeSales: row.activeSales.toString(),
    activeSalesAmount: row.activeSalesAmount.toFixed(2),
    totalReceived: row.totalReceived.toFixed(2),
    outstanding: row.outstanding.toFixed(2),
  }]));
}

type PageInput = Parameters<typeof directoryWindow>[0];

async function pagedDirectoryQuery<T>(
  params: PageInput,
  countRows: () => Promise<number | bigint>,
  fetchRows: (window: Pick<ReturnType<typeof directoryWindow>, "skip" | "take">) => Promise<T[]>,
) {
  const pageSize = directoryPageSize(params.size);
  const rawPage = typeof params.page === "string" && /^\d+$/.test(params.page)
    ? Number(params.page)
    : 1;
  const requestedPage = Math.max(1, rawPage);
  if (!Number.isSafeInteger(rawPage) || requestedPage > Math.floor(Number.MAX_SAFE_INTEGER / pageSize)) {
    const totalRows = Number(await countRows());
    const window = directoryWindow(params, totalRows);
    return { rows: await fetchRows(window), window };
  }

  const requestedWindow = {
    skip: (requestedPage - 1) * pageSize,
    take: pageSize,
  };
  const [count, requestedRows] = await Promise.all([countRows(), fetchRows(requestedWindow)]);
  const window = directoryWindow(params, Number(count));
  if (window.totalRows === 0) return { rows: [], window };
  if (window.page === requestedPage) return { rows: requestedRows, window };
  return { rows: await fetchRows(window), window };
}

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
      ${query ? Prisma.sql`AND (e.bill ILIKE ${pattern}
        OR c."fullName" ILIKE ${pattern} OR c.nic ILIKE ${pattern} OR c.mobile ILIKE ${pattern}
        OR c."additionalMobile" ILIKE ${pattern} OR c.address ILIKE ${pattern}
        OR cs."fullName" ILIKE ${pattern} OR cs.nic ILIKE ${pattern} OR cs.mobile ILIKE ${pattern}
        OR cs."additionalMobile" ILIKE ${pattern} OR cs.address ILIKE ${pattern})` : Prisma.empty}
      ${filter}`;
  return pagedDirectoryQuery(
    params,
    async () => {
      const [total] = await prisma.$queryRaw<{ count: bigint }[]>`${eligible} SELECT count(*) AS count ${where}`;
      return total.count;
    },
    window => prisma.$queryRaw<DueRow[]>`
      ${eligible} SELECT e.*, c."fullName" AS customer ${where}
      ORDER BY e."nextDue", e.bill, e.id LIMIT ${window.take} OFFSET ${window.skip}`,
  );
}

const historyFields = {
  id: true, amount: true, paymentDate: true, method: true, status: true, notes: true, createdAt: true,
  collectedBy: { select: { fullName: true } },
  sale: { select: { id: true, billNumber: true, salesEmployee: { select: { fullName: true } },
    customer: { select: { fullName: true } }, customerSnapshot: { select: { fullName: true } } } },
  collectionBatch: { select: { id: true, submissionId: true, kind: true, enteredBy: { select: { username: true } } } },
  allocations: { orderBy: [{ installment: { dueDate: "asc" } }, { id: "asc" }],
    select: { id: true, amount: true, installment: { select: { installmentNumber: true, dueDate: true, scheduledAmount: true } } } },
} satisfies Prisma.PaymentSelect;

export type PaymentHistoryRow = Prisma.PaymentGetPayload<{ select: typeof historyFields }>;

export function paymentDetails(id: string) {
  return prisma.payment.findUnique({ where: { id }, select: {
    ...historyFields, collectionExpense: true, expenseDescription: true, commissionAmount: true,
    collectionExpenseType: true, collectionExpenseVehicleId: true, expenseAttributionVersion: true,
    collectionExpenseVehicle: { select: { name: true, registrationNumber: true } },
  } });
}

export async function paymentHistory(filters: { query: string; employee: string; from: Date | null; to: Date | null; method: string; kind: string; status: string; receipt: string; bill: string; direction: "asc" | "desc"; sort: string }, params: PageInput) {
  const order: Prisma.PaymentOrderByWithRelationInput = filters.sort === "amount" ? { amount: filters.direction } :
    filters.sort === "bill" ? { sale: { billNumber: filters.direction } } : { paymentDate: filters.direction };
  const where: Prisma.PaymentWhereInput = {
      // The regular directory represents live sales; a collection-group
      // view also retains linked historical payments without a live Sale row.
      ...(filters.receipt ? {} : { saleId: { not: null } }),
      AND: [
        ...(filters.query ? [{ OR: [{ id: { contains: filters.query } }, { sale: collectionSearch(filters.query) }] }] : []),
        ...(filters.bill ? [{ saleId: filters.bill }] : []),
      ],
      ...(filters.receipt ? { OR: [
        { collectionBatchId: filters.receipt },
        { collectionBatch: { submissionId: filters.receipt } },
      ] } : {}),
      ...(filters.employee ? { collectedById: filters.employee } : {}),
      ...(filters.from || filters.to ? { paymentDate: { gte: filters.from ?? undefined, lt: filters.to ?? undefined } } : {}),
      ...(filters.method === "CASH" || filters.method === "BANK_TRANSFER" ? { method: filters.method } : {}),
      ...(filters.status === "POSTED" || filters.status === "VOIDED" ? { status: filters.status } : {}),
      ...(filters.kind === "INDIVIDUAL" || filters.kind === "BATCH" ? { collectionBatch: { kind: filters.kind } } : {}),
  };
  return pagedDirectoryQuery(
    params,
    () => prisma.payment.count({ where }),
    window => prisma.payment.findMany({
      where, select: historyFields, orderBy: [order, { id: "asc" }], skip: window.skip, take: window.take,
    }),
  );
}

export async function batchHistory(query: string, employee: string, params: PageInput) {
  const where: Prisma.CollectionBatchWhereInput = {
      AND: [
        { OR: [{ kind: "BATCH" }, { kind: null }] },
        ...(query ? [{ OR: [{ id: { contains: query } }, { payments: { some: { sale: collectionSearch(query) } } }] }] : []),
      ],
      ...(employee ? { payments: { some: { collectedById: employee } } } : {}),
  };
  return pagedDirectoryQuery(
    params,
    () => prisma.collectionBatch.count({ where }),
    window => prisma.collectionBatch.findMany({
      where, orderBy: [{ collectionDate: "desc" }, { id: "asc" }], skip: window.skip, take: window.take,
      select: {
        id: true, collectionDate: true, createdAt: true, kind: true, enteredBy: { select: { username: true } },
        payments: { select: { amount: true, method: true, status: true, collectedBy: { select: { fullName: true } } } },
      },
    }),
  );
}
