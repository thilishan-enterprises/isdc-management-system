import { Suspense } from "react";
import { connection } from "next/server";
import Link from "next/link";
import {
  Activity,
  Banknote,
  Boxes,
  CalendarDays,
  Copyright,
  PackageX,
  ReceiptText,
  TrendingDown,
  Users,
  Wallet,
} from "lucide-react";
import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { getActiveSession } from "@/lib/auth-guards";
import { collectionDay } from "@/lib/collection-money";
import { collectionOverview } from "@/lib/collection-views";
import {
  dashboardMonthRange,
  DASHBOARD_SALE_STATUSES,
} from "@/lib/dashboard-metrics";
import { StatCard } from "@/components/dashboard/stat-card";
import {
  MonthlyPerformanceChart,
  MonthlyWriteOffChart,
  type MonthlyPerformance,
} from "@/components/dashboard/monthly-performance-chart";

function formatCurrency(value: Prisma.Decimal | number) {
  const fixed = new Prisma.Decimal(value).toFixed(2);
  const [whole, fraction] = fixed.split(".");
  return `LKR ${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",")}.${fraction}`;
}

function formatCount(value: number | bigint) {
  return String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

function formatBusinessDay(value: string) {
  const [year, month, day] = value.split("-");
  const months = [
    "Jan",
    "Feb",
    "Mar",
    "Apr",
    "May",
    "Jun",
    "Jul",
    "Aug",
    "Sep",
    "Oct",
    "Nov",
    "Dec",
  ];
  return `${Number(day)} ${months[Number(month) - 1]} ${year}`;
}

function DashboardFallback() {
  return (
    <div
      className="mx-auto w-full max-w-screen-2xl space-y-5"
      role="status"
      aria-label="Loading dashboard"
    >
      <div className="h-20 animate-pulse rounded-xl bg-muted" />
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
        {Array.from({ length: 9 }, (_, i) => (
          <div key={i} className="h-28 animate-pulse rounded-xl bg-muted" />
        ))}
      </div>
      <div className="h-80 animate-pulse rounded-xl bg-muted" />
      <span className="sr-only">Loading business performance...</span>
    </div>
  );
}

export default function DashboardPage() {
  return (
    <Suspense fallback={<DashboardFallback />}>
      <DashboardContent />
    </Suspense>
  );
}

async function DashboardContent() {
  await connection();
  const session = await getActiveSession();
  const now = new Date();
  const day = collectionDay(now);
  const { firstMonth, currentMonth, months } = dashboardMonthRange(now);

  const [
    customerCount,
    activeSaleCount,
    salesTotals,
    productQuantity,
    postedTotals,
    lossTotals,
    monthly,
    balances,
  ] = await Promise.all([
    prisma.customer.count(),
    prisma.sale.count({ where: { status: "ACTIVE" } }),
    prisma.sale.aggregate({
      where: { status: { in: [...DASHBOARD_SALE_STATUSES] } },
      _sum: { totalAmount: true },
    }),
    prisma.saleItem.aggregate({
      where: {
        effective: true,
        sale: { status: { in: [...DASHBOARD_SALE_STATUSES] } },
      },
      _sum: { quantity: true },
    }),
    prisma.payment.aggregate({
      where: { status: "POSTED" },
      _sum: { amount: true },
    }),
    prisma.collectionRestrictionEvent.aggregate({
      where: { action: "WRITE_OFF", writtenOffAmount: { not: null } },
      _sum: { writtenOffAmount: true },
    }),
    prisma.$queryRaw<
      {
        monthKey: string;
        sales: Prisma.Decimal;
        collections: Prisma.Decimal;
        writeOffs: Prisma.Decimal;
      }[]
    >`
      WITH months AS (SELECT generate_series(${firstMonth}::date - interval '11 months', ${firstMonth}::date, interval '1 month')::date AS month)
      SELECT to_char(m.month, 'YYYY-MM') AS "monthKey",
        coalesce((SELECT sum(s."totalAmount") FROM "Sale" s WHERE s.status IN ('ACTIVE','PAID','WRITTEN_OFF')
          AND date_trunc('month',(s."saleDate" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Colombo') = m.month),0) AS sales,
        coalesce((SELECT sum(p.amount) FROM "Payment" p WHERE p.status='POSTED'
          AND date_trunc('month',(p."paymentDate" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Colombo') = m.month),0) AS collections,
        coalesce((SELECT sum(w."writtenOffAmount") FROM "CollectionRestrictionEvent" w WHERE w.action='WRITE_OFF'
          AND w."writtenOffAmount" IS NOT NULL
          AND date_trunc('month',(w."createdAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Colombo') = m.month),0) AS "writeOffs"
      FROM months m ORDER BY m.month`,
    collectionOverview(day),
    prisma.payment.findMany({
      where: { status: "POSTED" },
      orderBy: [{ paymentDate: "desc" }, { createdAt: "desc" }, { id: "desc" }],
      take: 6,
      select: {
        id: true,
        amount: true,
        paymentDate: true,
        sale: {
          select: {
            billNumber: true,
            customer: { select: { fullName: true } },
          },
        },
        collectedBy: { select: { fullName: true } },
      },
    }),
  ]);

  const chartData: MonthlyPerformance[] = months.map(({ key, label }) => {
    const row = monthly.find((item) => item.monthKey === key);
    return {
      label: key === currentMonth ? `${label}*` : label,
      sales: Number(row?.sales ?? 0),
      collections: Number(row?.collections ?? 0),
      writeOffs: Number(row?.writeOffs ?? 0),
    };
  });
  const name =
    session?.user.name?.trim() || session?.user.username?.trim() || "there";
  const totalOutstanding = balances.outstanding.plus(balances.suspended);
  const lossAmount = lossTotals._sum.writtenOffAmount ?? new Prisma.Decimal(0);

  const cards = [
    {
      title: "Total customers",
      value: formatCount(customerCount),
      description: "Customer records",
      icon: <Users className="size-4" />,
      href: "/customers",
      tone: "blue" as const,
    },
    {
      title: "Active sales",
      value: formatCount(activeSaleCount),
      description: "Sales currently in progress",
      icon: <Activity className="size-4" />,
      href: "/sales?status=ACTIVE",
      tone: "indigo" as const,
    },
    {
      title: "Total sales amount",
      value: formatCurrency(
        salesTotals._sum.totalAmount ?? new Prisma.Decimal(0),
      ),
      description: "Active, paid and written off",
      tooltip: "Cancelled sales are excluded.",
      icon: <ReceiptText className="size-4" />,
      href: "/reports?category=sales",
      tone: "violet" as const,
    },
    {
      title: "Total collections",
      value: formatCurrency(postedTotals._sum.amount ?? new Prisma.Decimal(0)),
      description: "Payments received from customers",
      tooltip: "Voided payments are excluded.",
      icon: <Banknote className="size-4" />,
      href: "/collections?view=payments",
      tone: "emerald" as const,
    },
    {
      title: "Outstanding balance",
      value: formatCurrency(totalOutstanding),
      description: "Amount remaining to collect",
      tooltip: "Includes balances on temporarily suspended active sales.",
      icon: <Wallet className="size-4" />,
      href: "/collections",
      tone: "amber" as const,
    },
    {
      title: "Products sold",
      value: formatCount(productQuantity._sum.quantity ?? 0),
      description: "Products sold across recorded sales",
      tooltip:
        "Counts effective sale lines; physical returns do not reduce this gross total.",
      icon: <Boxes className="size-4" />,
      href: "/reports?category=sales",
      tone: "cyan" as const,
    },
    {
      title: "Total loss amount",
      value: formatCurrency(lossAmount),
      description: "Balances formally written off",
      icon: <TrendingDown className="size-4" />,
      href: "/reports?category=receivables",
      tone: "rose" as const,
    },
    {
      title: "Loss product count",
      value: "Not tracked",
      description: "Loss quantities are not recorded",
      tooltip:
        "The system records write-off amounts, but not a reliable quantity of products lost.",
      icon: <PackageX className="size-4" />,
      href: "/reports?category=inventory",
      tone: "slate" as const,
    },
    {
      title: "Monthly collections",
      value: formatCurrency(balances.month ?? new Prisma.Decimal(0)),
      description: "Collections received so far this month",
      icon: <CalendarDays className="size-4" />,
      href: "/collections?view=payments",
      tone: "teal" as const,
    },
  ];

  return (
    <div className="mx-auto w-full max-w-screen-2xl space-y-5 sm:space-y-6">
      <section
        className="flex flex-wrap items-end justify-between gap-3 rounded-xl border border-border/70 bg-card px-4 py-3.5 sm:px-5"
        aria-label="Welcome"
      >
        <div className="min-w-0">
          <p className="text-lg font-semibold tracking-tight">
            Welcome back, {name} <span aria-hidden="true">👋</span>
          </p>
          <p className="mt-1 text-sm text-muted-foreground">
            Manage your sales, collections, inventory and customers in one
            place.
          </p>
        </div>
        <span className="inline-flex shrink-0 items-center gap-2 rounded-lg bg-muted px-2.5 py-1.5 text-xs font-medium text-muted-foreground">
          <CalendarDays className="size-3.5" />
          {formatBusinessDay(day)}
        </span>
      </section>

      <section
        aria-label="Business performance metrics"
        className="grid min-w-0 gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4"
      >
        {cards.map((card) => (
          <Link
            key={card.title}
            href={card.href}
            className="h-full min-w-0 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <StatCard
              title={card.title}
              value={card.value}
              valueClassName="text-[clamp(0.85rem,1.5vw,1.35rem)]"
              description={card.description}
              descriptionTooltip={card.tooltip}
              icon={card.icon}
              tone={card.tone}
            />
          </Link>
        ))}
      </section>

      <section
        aria-label="Business performance trends"
        className="grid min-w-0 gap-4 xl:grid-cols-[minmax(0,1.7fr)_minmax(18rem,1fr)]"
      >
        <MonthlyPerformanceChart data={chartData} />
        <MonthlyWriteOffChart data={chartData} />
      </section>

      <p className="-mb-3 flex flex-wrap items-center justify-center gap-1.5 text-center text-xs text-muted-foreground">
        <Copyright className="size-3.5 shrink-0" aria-label="Copyright" />
        <span>
          {new Date().getFullYear()} Thilishan Enterprises. All rights reserved
        </span>
      </p>
    </div>
  );
}
