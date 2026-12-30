import { Suspense } from "react";
import { connection } from "next/server";
import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth-guards";
import { getSriLankaCreatedAtRange } from "@/lib/customer-created-date";
import { DataTableToolbar } from "@/components/common/data-table-toolbar";
import { PageWorkspace } from "@/components/layout/page-workspace";
import { AppHeaderDetails } from "@/components/layout/app-header-details";
import { CheckCircle2, ReceiptText, ShoppingBag, Wallet } from "lucide-react";
import { buildSalesCustomerSearch } from "./_lib/sales-search";
import {
  buildSalesDirectoryUrl,
  calculateSalesFinancialSummary,
  parseSalesDirectoryParams,
  salesDirectoryOrderBy,
  salesStatusWhere,
  type RawSalesDirectoryParams,
} from "./_lib/sales-directory";
import { formatCents } from "./_lib/calculations";
import {
  SalesDirectoryTable,
  type SalesDirectoryRow,
} from "./_components/sales-directory-table";
import { SalesDirectoryPreferences } from "./_components/sales-directory-preferences";
import {
  SalesStatistics,
  SalesToolbarActions,
} from "./_components/sales-statistics";
import { SalesSelectionProvider } from "./_components/sales-selection-provider";
import { SalesSearchModeSelect } from "./_components/sales-search-mode";
import { SalesDirectoryFilters } from "./_components/sales-directory-filters";

type SalesPageProps = { searchParams: Promise<RawSalesDirectoryParams> };
type InstallmentSummary = {
  saleId: string;
  installmentCount: number;
  firstDueDate: Date;
  firstInstallmentAmount: string;
  finalDueDate: Date;
  finalInstallmentAmount: string;
  nextUnpaidDueDate: Date | null;
};
type LatestPaymentSummary = {
  saleId: string;
  paymentDate: Date;
  amount: string;
  collectedBy: string;
};
type ItemSummary = {
  saleId: string;
  distinctProducts: number;
  totalQuantity: number;
};

function SalesFallback() {
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3" role="status">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {Array.from({ length: 4 }, (_, index) => (
          <div key={index} className="h-24 animate-pulse rounded-xl bg-muted" />
        ))}
      </div>
      <div className="h-14 animate-pulse rounded-xl bg-muted" />
      <div className="min-h-72 flex-1 animate-pulse rounded-xl bg-muted" />
      <span className="sr-only">Loading sales directory...</span>
    </div>
  );
}

function formatDecimalLKR(value: Prisma.Decimal) {
  const [integer, fraction] = value.toFixed(2).split(".");
  return `LKR\u00a0${integer.replace(/\B(?=(\d{3})+(?!\d))/g, ",")}.${fraction}`;
}

export default function SalesPage({ searchParams }: SalesPageProps) {
  return (
    <Suspense fallback={<SalesFallback />}>
      <SalesContent searchParams={searchParams} />
    </Suspense>
  );
}

async function SalesContent({ searchParams }: SalesPageProps) {
  await connection();
  const session = await requireUser();
  const params = parseSalesDirectoryParams(await searchParams);
  const saleDateRange = getSriLankaCreatedAtRange(
    params.saleFrom,
    params.saleTo,
  );
  const conditions: Prisma.SaleWhereInput[] = [];
  if (params.q)
    conditions.push(buildSalesCustomerSearch(params.q, params.searchMode));
  conditions.push(salesStatusWhere(params.status));
  if (params.salesman) conditions.push({ salesEmployeeId: params.salesman });
  if (saleDateRange) conditions.push({ saleDate: saleDateRange });
  if (params.area)
    conditions.push({
      OR: [
        {
          customer: {
            is: { area: { equals: params.area, mode: "insensitive" } },
          },
        },
        {
          customerSnapshot: {
            is: { area: { equals: params.area, mode: "insensitive" } },
          },
        },
      ],
    });
  const where: Prisma.SaleWhereInput = conditions.length
    ? { AND: conditions }
    : {};

  const loadSalesPage = (page: number) =>
    prisma.sale.findMany({
      where,
      orderBy: salesDirectoryOrderBy(params.sort, params.direction),
      skip: (page - 1) * params.pageSize,
      take: params.pageSize,
      select: {
        id: true,
        billNumber: true,
        saleDate: true,
        totalAmount: true,
        advancePayment: true,
        status: true,
        collectionSuspendedAt: true,
        createdAt: true,
        updatedAt: true,
        customer: {
          select: {
            fullName: true,
            nic: true,
            mobile: true,
            additionalMobile: true,
            address: true,
            area: true,
          },
        },
        customerSnapshot: {
          select: {
            fullName: true,
            nic: true,
            mobile: true,
            additionalMobile: true,
            address: true,
            area: true,
          },
        },
        salesEmployee: { select: { fullName: true } },
        items: {
          where: { effective: true },
          select: {
            productName: true,
            quantity: true,
            productBrand: { select: { brand: { select: { name: true } } } },
          },
        },
      },
    });

  const [totalRows, stats, salesmen, snapshotAreas, customerAreas, requestedSales] =
    await Promise.all([
      prisma.sale.count({ where }),
      params.statisticsVisible
        ? Promise.all([
            prisma.sale.count({
              where: { AND: [where, { status: "ACTIVE" }] },
            }),
            prisma.sale.aggregate({
              where,
              _sum: { totalAmount: true, advancePayment: true },
            }),
            prisma.payment.aggregate({
              where: { status: "POSTED", sale: { is: where } },
              _sum: { amount: true },
            }),
          ])
        : Promise.resolve(null),
      prisma.employee.findMany({
        where: { sales: { some: {} } },
        orderBy: { fullName: "asc" },
        select: { id: true, fullName: true },
      }),
      prisma.saleCustomerSnapshot.findMany({
        where: { area: { not: null } },
        distinct: ["area"],
        orderBy: { area: "asc" },
        select: { area: true },
      }),
      prisma.customer.findMany({
        where: { area: { not: null } },
        distinct: ["area"],
        orderBy: { area: "asc" },
        select: { area: true },
      }),
      loadSalesPage(params.page),
    ]);
  const totalPages = Math.max(1, Math.ceil(totalRows / params.pageSize));
  const currentPage = Math.min(params.page, totalPages);
  const sales =
    currentPage === params.page
      ? requestedSales
      : await loadSalesPage(currentPage);

  const saleIds = sales.map((sale) => sale.id);
  const [paymentGroups, itemGroups, installmentRows, latestPaymentRows] =
    saleIds.length === 0
      ? ([[], [], [], []] as const)
      : await Promise.all([
          prisma.payment.groupBy({
            by: ["saleId"],
            where: { saleId: { in: saleIds }, status: "POSTED" },
            _sum: { amount: true },
            _count: { _all: true },
          }),
          prisma.$queryRaw<
            ItemSummary[]
          >`SELECT "saleId", COUNT(DISTINCT "productId")::integer AS "distinctProducts", COALESCE(SUM(quantity), 0)::integer AS "totalQuantity" FROM "SaleItem" WHERE "saleId" IN (${Prisma.join(saleIds)}) AND effective GROUP BY "saleId"`,
          prisma.$queryRaw<InstallmentSummary[]>`
        SELECT i."saleId" AS "saleId", COUNT(*)::integer AS "installmentCount",
          (ARRAY_AGG(i."dueDate" ORDER BY i."installmentNumber" ASC))[1] AS "firstDueDate",
          ((ARRAY_AGG(i."scheduledAmount" ORDER BY i."installmentNumber" ASC))[1])::text AS "firstInstallmentAmount",
          (ARRAY_AGG(i."dueDate" ORDER BY i."installmentNumber" DESC))[1] AS "finalDueDate",
          ((ARRAY_AGG(i."scheduledAmount" ORDER BY i."installmentNumber" DESC))[1])::text AS "finalInstallmentAmount",
          (SELECT next_i."dueDate" FROM "Installment" next_i
            LEFT JOIN (SELECT pa."installmentId", SUM(pa.amount) AS paid FROM "PaymentAllocation" pa INNER JOIN "Payment" p ON p.id = pa."paymentId" AND p.status = 'POSTED' GROUP BY pa."installmentId") allocation ON allocation."installmentId" = next_i.id
            WHERE next_i."saleId" = i."saleId" AND next_i."scheduleCurrent" AND COALESCE(allocation.paid, 0) < next_i."scheduledAmount"
            ORDER BY next_i."installmentNumber" ASC LIMIT 1) AS "nextUnpaidDueDate"
        FROM "Installment" i WHERE i."saleId" IN (${Prisma.join(saleIds)}) AND i."scheduleCurrent" GROUP BY i."saleId"`,
          prisma.$queryRaw<LatestPaymentSummary[]>`
        SELECT DISTINCT ON (p."saleId") p."saleId" AS "saleId", p."paymentDate" AS "paymentDate", p.amount::text AS amount, e."fullName" AS "collectedBy"
        FROM "Payment" p INNER JOIN "Employee" e ON e.id = p."collectedById"
        WHERE p.status = 'POSTED' AND p."saleId" IN (${Prisma.join(saleIds)})
        ORDER BY p."saleId", p."paymentDate" DESC, p."createdAt" DESC, p.id DESC`,
        ]);

  const paymentsBySale = new Map(
    paymentGroups.map((group) => [group.saleId, group]),
  );
  const itemsBySale = new Map(itemGroups.map((group) => [group.saleId, group]));
  const installmentsBySale = new Map(
    installmentRows.map((entry) => [entry.saleId, entry]),
  );
  const latestPaymentsBySale = new Map(
    latestPaymentRows.map((entry) => [entry.saleId, entry]),
  );
  const rows: SalesDirectoryRow[] = sales.map((sale) => {
    // Bill identity comes from its sale-time snapshot. Authorized sale edits
    // may correct this sale's snapshot without changing other bills.
    const customer = sale.customerSnapshot ?? sale.customer;
    const payment = paymentsBySale.get(sale.id);
    const item = itemsBySale.get(sale.id);
    const installment = installmentsBySale.get(sale.id);
    const latestPayment = latestPaymentsBySale.get(sale.id);
    const postedCollections = String(payment?._sum.amount ?? "0");
    const financials = calculateSalesFinancialSummary({
      saleTotal: String(sale.totalAmount),
      advance: String(sale.advancePayment),
      postedCollections,
    });
    return {
      id: sale.id,
      billNumber: sale.billNumber,
      customerName: customer.fullName,
      nic: customer.nic,
      mobile: customer.mobile,
      additionalMobile: customer.additionalMobile,
      address: customer.address,
      area: customer.area,
      saleDate: sale.saleDate.toISOString(),
      productLineCount: item?.distinctProducts ?? 0,
      totalQuantity: item?.totalQuantity ?? 0,
      productNames: Array.from(
        new Set(sale.items.map((entry) => entry.productName)),
      ),
      brands: Array.from(
        new Set(
          sale.items
            .map((entry) => entry.productBrand?.brand.name)
            .filter((value): value is string => Boolean(value)),
        ),
      ),
      salesman: sale.salesEmployee?.fullName ?? null,
      totalAmount: String(sale.totalAmount),
      advancePayment: String(sale.advancePayment),
      postedCollections,
      outstandingAmount: formatCents(financials.outstandingCents),
      totalReceived: formatCents(financials.totalReceivedCents),
      paymentProgress: financials.progress,
      status:
        sale.status === "ACTIVE" && sale.collectionSuspendedAt
          ? "COLLECTIONS_SUSPENDED"
          : sale.status,
      installmentCount: installment?.installmentCount ?? 0,
      firstDueDate: installment?.firstDueDate.toISOString() ?? null,
      firstInstallmentAmount: installment?.firstInstallmentAmount ?? null,
      nextUnpaidDueDate: installment?.nextUnpaidDueDate?.toISOString() ?? null,
      finalDueDate: installment?.finalDueDate.toISOString() ?? null,
      finalInstallmentAmount: installment?.finalInstallmentAmount ?? null,
      paymentCount: payment?._count._all ?? 0,
      latestPaymentDate: latestPayment?.paymentDate.toISOString() ?? null,
      latestPaymentAmount: latestPayment?.amount ?? null,
      lastCollectedBy: latestPayment?.collectedBy ?? null,
      registeredAt: sale.createdAt.toISOString(),
      updatedAt: sale.updatedAt.toISOString(),
    };
  });

  const [activeSales, saleAggregates, paymentAggregates] = stats ?? [
    0,
    null,
    null,
  ];
  const totalAmount = new Prisma.Decimal(saleAggregates?._sum.totalAmount ?? 0);
  const advanceAmount = new Prisma.Decimal(
    saleAggregates?._sum.advancePayment ?? 0,
  );
  const collectedAmount = new Prisma.Decimal(
    paymentAggregates?._sum.amount ?? 0,
  );
  const totalReceived = advanceAmount.plus(collectedAmount);
  const outstanding = Prisma.Decimal.max(
    new Prisma.Decimal(0),
    totalAmount.minus(totalReceived),
  );
  const summaryCards = [
    {
      label: "Total Sales",
      value: totalRows.toLocaleString("en-LK"),
      icon: ShoppingBag,
    },
    {
      label: "Active Sales",
      value: activeSales.toLocaleString("en-LK"),
      icon: ReceiptText,
    },
    {
      label: "Total Received",
      value: formatDecimalLKR(totalReceived),
      icon: CheckCircle2,
    },
    {
      label: "Unpaid sale balance",
      value: formatDecimalLKR(outstanding),
      icon: Wallet,
    },
  ];
  const areaOptions = Array.from(
    new Set(
      [...snapshotAreas, ...customerAreas]
        .map((entry) => entry.area?.trim())
        .filter((value): value is string => Boolean(value)),
    ),
  ).sort((a, b) => a.localeCompare(b));
  return (
    <SalesSelectionProvider>
      <SalesDirectoryPreferences
        key={`${params.optionalColumns.join(",")}:${params.statisticsVisible}`}
        initialColumns={params.optionalColumns}
        initialStatisticsVisible={params.statisticsVisible}
      >
        <AppHeaderDetails count={totalRows} countLabel="sales" />
        <PageWorkspace
          scrollMode="table"
          header={
            <SalesStatistics>
              {summaryCards.map((card, index) => {
                  const Icon = card.icon;
                  const money = card.value.startsWith("LKR ");
                  const accent = ["bg-sky-500/10 text-sky-700 dark:text-sky-300", "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300", "bg-violet-500/10 text-violet-700 dark:text-violet-300", "bg-amber-500/10 text-amber-700 dark:text-amber-300"][index] ?? "bg-primary/10 text-primary";
                  return (
                    <div key={card.label} className="flex min-h-[68px] min-w-0 items-center gap-3 rounded-xl border bg-card px-3 py-2.5">
                      <span className={`grid size-9 shrink-0 place-items-center rounded-lg ${accent}`}><Icon className="size-4" aria-hidden="true" /></span>
                      <div className="min-w-0">
                        <p className="text-xs leading-5 font-semibold tracking-tight tabular-nums sm:text-lg">{money ? <><span className="mr-1 sm:mr-1.5">LKR</span><span className="whitespace-nowrap">{card.value.slice(4)}</span></> : card.value}</p>
                        <p className="text-xs text-muted-foreground">{card.label}</p>
                      </div>
                    </div>
                  );
              })}
            </SalesStatistics>
          }
          toolbar={
            <div data-sales-directory-toolbar className="rounded-xl border border-border/70 bg-card shadow-sm [&>div]:border-b-0">
              <DataTableToolbar
                compactFiltersOnMobile
                searchLeading={
                  <SalesSearchModeSelect mode={params.searchMode} />
                }
                searchPlaceholder={
                  params.searchMode === "bill"
                    ? "Exact bill number..."
                    : "Customer, NIC, mobile or address..."
                }
                actionSelectionScope="sales"
                actions={
                  <div className="flex flex-wrap items-center gap-2">
                    <SalesDirectoryFilters
                      key={`${params.status}:${params.salesman}:${params.area}:${params.saleFrom}:${params.saleTo}`}
                      values={{ ...params, status: params.status === "ALL" ? "" : params.status }}
                      salespeople={salesmen.map((employee) => ({ value: employee.id, label: employee.fullName }))}
                      areas={areaOptions}
                    />
                    <SalesToolbarActions exportHref={buildSalesDirectoryUrl(params).replace(/^\/sales/, "/sales/exports")} />
                  </div>
                }
              />
            </div>
          }
        >
          <SalesDirectoryTable
              sales={rows}
              role={session.user.role}
              params={{ ...params, page: currentPage }}
              page={currentPage}
              totalRows={totalRows}
            />
        </PageWorkspace>
      </SalesDirectoryPreferences>
    </SalesSelectionProvider>
  );
}
