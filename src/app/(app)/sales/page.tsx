import { Suspense } from "react";
import { connection } from "next/server";
import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth-guards";
import { getSriLankaCreatedAtRange } from "@/lib/customer-created-date";
import { DataTableToolbar } from "@/components/common/data-table-toolbar";
import { PageWorkspace } from "@/components/layout/page-workspace";
import { AppHeaderDetails } from "@/components/layout/app-header-details";
import { CheckCircle2, Download, ReceiptText, ShoppingBag, Upload, Wallet } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { buildSalesCustomerSearch } from "./_lib/sales-search";
import { buildSalesDirectoryUrl, calculateSalesFinancialSummary, parseSalesDirectoryParams, salesStatusWhere, type RawSalesDirectoryParams } from "./_lib/sales-directory";
import { formatCents } from "./_lib/calculations";
import { SalesColumnSelector } from "./_components/sales-column-selector";
import { SalesDirectoryTable, type SalesDirectoryRow } from "./_components/sales-directory-table";
import { SalesDirectoryPreferences } from "./_components/sales-directory-preferences";
import { SalesStatistics, ShowSalesStatisticsButton } from "./_components/sales-statistics";
import { SalesSelectionProvider } from "./_components/sales-selection-provider";

type SalesPageProps = { searchParams: Promise<RawSalesDirectoryParams> };
type InstallmentSummary = { saleId: string; installmentCount: number; firstDueDate: Date; firstInstallmentAmount: string; finalDueDate: Date; finalInstallmentAmount: string; nextUnpaidDueDate: Date | null };
type LatestPaymentSummary = { saleId: string; paymentDate: Date; amount: string; collectedBy: string };

function SalesFallback() {
  return <div className="flex min-h-0 flex-1 flex-col gap-3" role="status">
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{Array.from({ length: 4 }, (_, index) => <div key={index} className="h-24 animate-pulse rounded-xl bg-muted" />)}</div>
    <div className="h-14 animate-pulse rounded-xl bg-muted" />
    <div className="min-h-72 flex-1 animate-pulse rounded-xl bg-muted" />
    <span className="sr-only">Loading sales directory...</span>
  </div>;
}

function formatDecimalLKR(value: Prisma.Decimal) {
  const [integer, fraction] = value.toFixed(2).split(".");
  return `LKR\u00a0${integer.replace(/\B(?=(\d{3})+(?!\d))/g, ",")}.${fraction}`;
}

function saleOrderBy(sort: ReturnType<typeof parseSalesDirectoryParams>["sort"], direction: "asc" | "desc"): Prisma.SaleOrderByWithRelationInput[] {
  const primary: Prisma.SaleOrderByWithRelationInput =
    sort === "bill" ? { billNumber: direction }
      : sort === "customer" ? { customerSnapshot: { fullName: direction } }
        : sort === "nic" ? { customerSnapshot: { nic: direction } }
          : sort === "salesman" ? { salesEmployee: { fullName: direction } }
            : sort === "total" ? { totalAmount: direction }
              : sort === "advance" ? { advancePayment: direction }
                : sort === "status" ? { status: direction }
                  : sort === "registered" ? { createdAt: direction }
                    : { saleDate: direction };
  return [primary, { createdAt: "desc" }, { id: "desc" }];
}

export default function SalesPage({ searchParams }: SalesPageProps) {
  return <Suspense fallback={<SalesFallback />}><SalesContent searchParams={searchParams} /></Suspense>;
}

async function SalesContent({ searchParams }: SalesPageProps) {
  await connection();
  await requireUser();
  const params = parseSalesDirectoryParams(await searchParams);
  const saleDateRange = getSriLankaCreatedAtRange(params.saleFrom, params.saleTo);
  const conditions: Prisma.SaleWhereInput[] = [];
  if (params.q) conditions.push(buildSalesCustomerSearch(params.q));
  conditions.push(salesStatusWhere(params.status));
  if (params.salesman) conditions.push({ salesEmployeeId: params.salesman });
  if (saleDateRange) conditions.push({ saleDate: saleDateRange });
  if (params.area) conditions.push({ OR: [
    { customerSnapshot: { is: { area: { equals: params.area, mode: "insensitive" } } } },
    { AND: [{ customerSnapshot: { is: null } }, { customer: { is: { area: { equals: params.area, mode: "insensitive" } } } }] },
  ] });
  const where: Prisma.SaleWhereInput = conditions.length ? { AND: conditions } : {};

  const [totalRows, activeSales, saleAggregates, paymentAggregates, salesmen, snapshotAreas, customerAreas] = await Promise.all([
    prisma.sale.count({ where }),
    prisma.sale.count({ where: { AND: [where, { status: "ACTIVE" }] } }),
    prisma.sale.aggregate({ where, _sum: { totalAmount: true, advancePayment: true } }),
    prisma.payment.aggregate({ where: { status: "POSTED", sale: { is: where } }, _sum: { amount: true } }),
    prisma.employee.findMany({ where: { sales: { some: {} } }, orderBy: { fullName: "asc" }, select: { id: true, fullName: true } }),
    prisma.saleCustomerSnapshot.findMany({ where: { area: { not: null } }, distinct: ["area"], orderBy: { area: "asc" }, select: { area: true } }),
    prisma.customer.findMany({ where: { area: { not: null } }, distinct: ["area"], orderBy: { area: "asc" }, select: { area: true } }),
  ]);
  const totalPages = Math.max(1, Math.ceil(totalRows / params.pageSize));
  const currentPage = Math.min(params.page, totalPages);

  const sales = await prisma.sale.findMany({
    where,
    orderBy: saleOrderBy(params.sort, params.direction),
    skip: (currentPage - 1) * params.pageSize,
    take: params.pageSize,
    select: {
      id: true, billNumber: true, saleDate: true, totalAmount: true, advancePayment: true, status: true, collectionSuspendedAt: true, createdAt: true, updatedAt: true,
      customer: { select: { fullName: true, nic: true, mobile: true, additionalMobile: true, address: true, area: true } },
      customerSnapshot: { select: { fullName: true, nic: true, mobile: true, additionalMobile: true, address: true, area: true } },
      salesEmployee: { select: { fullName: true } },
      items: { where: { effective: true }, select: { productName: true, quantity: true, productBrand: { select: { brand: { select: { name: true } } } } } },
    },
  });

  const saleIds = sales.map((sale) => sale.id);
  const [paymentGroups, itemGroups, installmentRows, latestPaymentRows] = saleIds.length === 0
    ? [[], [], [], []] as const
    : await Promise.all([
      prisma.payment.groupBy({ by: ["saleId"], where: { saleId: { in: saleIds }, status: "POSTED" }, _sum: { amount: true }, _count: { _all: true } }),
      prisma.saleItem.groupBy({ by: ["saleId"], where: { saleId: { in: saleIds }, effective: true }, _sum: { quantity: true }, _count: { _all: true } }),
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

  const paymentsBySale = new Map(paymentGroups.map((group) => [group.saleId, group]));
  const itemsBySale = new Map(itemGroups.map((group) => [group.saleId, group]));
  const installmentsBySale = new Map(installmentRows.map((entry) => [entry.saleId, entry]));
  const latestPaymentsBySale = new Map(latestPaymentRows.map((entry) => [entry.saleId, entry]));
  const rows: SalesDirectoryRow[] = sales.map((sale) => {
    const customer = sale.customerSnapshot ?? sale.customer;
    const payment = paymentsBySale.get(sale.id);
    const item = itemsBySale.get(sale.id);
    const installment = installmentsBySale.get(sale.id);
    const latestPayment = latestPaymentsBySale.get(sale.id);
    const postedCollections = String(payment?._sum.amount ?? "0");
    const financials = calculateSalesFinancialSummary({ saleTotal: String(sale.totalAmount), advance: String(sale.advancePayment), postedCollections });
    return {
      id: sale.id, billNumber: sale.billNumber, customerName: customer.fullName, nic: customer.nic, mobile: customer.mobile,
      additionalMobile: customer.additionalMobile, address: customer.address, area: customer.area, saleDate: sale.saleDate.toISOString(),
      productLineCount: item?._count._all ?? 0, totalQuantity: item?._sum.quantity ?? 0,
      productNames: Array.from(new Set(sale.items.map((entry) => entry.productName))),
      brands: Array.from(new Set(sale.items.map((entry) => entry.productBrand?.brand.name).filter((value): value is string => Boolean(value)))),
      salesman: sale.salesEmployee?.fullName ?? null, totalAmount: String(sale.totalAmount), advancePayment: String(sale.advancePayment), postedCollections,
      outstandingAmount: formatCents(financials.outstandingCents), totalReceived: formatCents(financials.totalReceivedCents), paymentProgress: financials.progress, status: sale.status === "ACTIVE" && sale.collectionSuspendedAt ? "COLLECTIONS_SUSPENDED" : sale.status,
      installmentCount: installment?.installmentCount ?? 0, firstDueDate: installment?.firstDueDate.toISOString() ?? null,
      firstInstallmentAmount: installment?.firstInstallmentAmount ?? null, nextUnpaidDueDate: installment?.nextUnpaidDueDate?.toISOString() ?? null,
      finalDueDate: installment?.finalDueDate.toISOString() ?? null, finalInstallmentAmount: installment?.finalInstallmentAmount ?? null,
      paymentCount: payment?._count._all ?? 0, latestPaymentDate: latestPayment?.paymentDate.toISOString() ?? null,
      latestPaymentAmount: latestPayment?.amount ?? null, lastCollectedBy: latestPayment?.collectedBy ?? null,
      registeredAt: sale.createdAt.toISOString(), updatedAt: sale.updatedAt.toISOString(),
    };
  });

  const totalAmount = new Prisma.Decimal(saleAggregates._sum.totalAmount ?? 0);
  const advanceAmount = new Prisma.Decimal(saleAggregates._sum.advancePayment ?? 0);
  const collectedAmount = new Prisma.Decimal(paymentAggregates._sum.amount ?? 0);
  const totalReceived = advanceAmount.plus(collectedAmount);
  const outstanding = Prisma.Decimal.max(
    new Prisma.Decimal(0),
    totalAmount.minus(totalReceived),
  );
  const summaryCards = [
    { label: "Total Sales", value: totalRows.toLocaleString("en-LK"), icon: ShoppingBag },
    { label: "Active Sales", value: activeSales.toLocaleString("en-LK"), icon: ReceiptText },
    { label: "Total Received", value: formatDecimalLKR(totalReceived), icon: CheckCircle2 },
    { label: "Unpaid sale balance", value: formatDecimalLKR(outstanding), icon: Wallet },
  ];
  const areaOptions = Array.from(new Set([...snapshotAreas, ...customerAreas].map((entry) => entry.area?.trim()).filter((value): value is string => Boolean(value)))).sort((a, b) => a.localeCompare(b));
  const filters = [
    { name: "status", label: "Sale Status", placeholder: "All Statuses", value: params.status === "ALL" ? "" : params.status, className: "w-full sm:w-[145px]", options: [{ label: "Active", value: "ACTIVE" }, { label: "Collections Suspended", value: "COLLECTIONS_SUSPENDED" }, { label: "Paid", value: "PAID" }, { label: "Cancelled", value: "CANCELLED" }, { label: "Written Off", value: "WRITTEN_OFF" }] },
    { name: "salesman", label: "Salesman", placeholder: "All Salesmen", value: params.salesman, options: salesmen.map((employee) => ({ label: employee.fullName, value: employee.id })) },
    { name: "area", label: "Collection Area", placeholder: "All Areas", value: params.area, options: areaOptions.map((area) => ({ label: area, value: area })) },
  ];

  return <SalesSelectionProvider><SalesDirectoryPreferences
    key={`${params.optionalColumns.join(",")}:${params.statisticsVisible}`}
    initialColumns={params.optionalColumns}
    initialStatisticsVisible={params.statisticsVisible}
  >
    <AppHeaderDetails count={totalRows} countLabel="sales" />
    <PageWorkspace scrollMode="table"
      header={<SalesStatistics>{summaryCards.map((card) => { const Icon = card.icon; return <div key={card.label} className="min-w-0 rounded-xl border border-border/70 bg-card p-2.5 shadow-sm sm:p-4"><div className="flex items-center justify-between gap-2 sm:gap-3"><p className="text-xs font-medium text-muted-foreground">{card.label}</p><div className="flex size-6 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary sm:size-8"><Icon className="size-3.5 sm:size-4" /></div></div><p className="mt-1 break-words text-base font-bold tracking-tight tabular-nums sm:mt-3 sm:text-xl">{card.value}</p></div>; })}</SalesStatistics>}
      toolbar={<div className="overflow-hidden rounded-xl border border-border/70 bg-card shadow-sm [&>div]:border-b-0"><DataTableToolbar compactFiltersOnMobile searchPlaceholder="Search bill, customer, NIC, mobile or address..." filters={filters} dateRangeFilter={{ label: "Sale Date", startName: "saleFrom", endName: "saleTo" }} actionSelectionScope="sales" actions={<><ShowSalesStatisticsButton /><SalesColumnSelector /></>} unselectedActions={<><a href={buildSalesDirectoryUrl(params).replace(/^\/sales/, "/sales/exports")} download className="inline-flex h-9 shrink-0 items-center justify-center gap-2 rounded-lg border border-input bg-background px-3.5 text-sm font-medium transition-colors hover:bg-muted"><Download className="size-4" />Export</a><Tooltip><TooltipTrigger render={<span role="button" tabIndex={0} aria-label="Sales import unavailable" className="inline-flex" />}><Button type="button" variant="outline" className="h-9 gap-2" disabled><Upload className="size-4" />Import</Button></TooltipTrigger><TooltipContent>Sales import requires an approved validation and stock workflow.</TooltipContent></Tooltip></>} /></div>}>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col"><SalesDirectoryTable sales={rows} params={{ ...params, page: currentPage }} page={currentPage} totalRows={totalRows} /></div>
    </PageWorkspace>
  </SalesDirectoryPreferences></SalesSelectionProvider>;
}
