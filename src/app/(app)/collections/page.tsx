import { Suspense, type ReactNode } from "react";
import Link from "next/link";
import { connection } from "next/server";
import { ArrowDownToLine, CalendarClock, History, Layers, Plus } from "lucide-react";
import { Prisma } from "@/generated/prisma/client";
import { PageHeader } from "@/components/layout/page-header";
import { PageWorkspace } from "@/components/layout/page-workspace";
import { DataTable, type DataTableColumn, type DataTableRow } from "@/components/common/data-table";
import { DataTableToolbar, type DataTableFilter } from "@/components/common/data-table-toolbar";
import { buttonVariants } from "@/components/ui/button";
import { UnsavedChangesLink } from "@/components/common/unsaved-changes-guard";
import { requireUser } from "@/lib/auth-guards";
import { prisma } from "@/lib/prisma";
import { collectionDay, collectionDate, collectionDayMs } from "@/lib/collection-money";
import { readCollectionSale } from "@/lib/collections";
import { batchHistory, collectionDue, collectionOverview, collectionPageSize, paymentHistory, type PaymentHistoryRow } from "@/lib/collection-views";
import { CollectionForm } from "./collection-form";
import { CollectionStats } from "./collection-stats";

type Params = Record<string, string | string[] | undefined>;
const currency = new Intl.NumberFormat("en-LK", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const timestamp = new Intl.DateTimeFormat("en-LK", { timeZone: "Asia/Colombo", dateStyle: "medium", timeStyle: "short" });
const money = (value: { toString(): string } | number | null) => value === null ? "—" : `LKR ${currency.format(Number(value))}`;
const text = (params: Params, key: string) => typeof params[key] === "string" ? params[key].slice(0, 100).trim() : "";

const tabs = [
  { key: "overview", label: "Overview", icon: ArrowDownToLine },
  { key: "due", label: "Due & overdue", icon: CalendarClock },
  { key: "payments", label: "Payment History", icon: History },
  { key: "batches", label: "Batch History", icon: Layers },
] as const;

export function CollectionsLoading() {
  return <div role="status" className="space-y-3">
    <span className="sr-only">Loading collections…</span>
    <div className="h-10 animate-pulse rounded-lg bg-muted" />
    <div className="h-48 animate-pulse rounded-xl bg-muted" />
  </div>;
}

export default function CollectionsPage({ searchParams }: { searchParams: Promise<Params> }) {
  return <Suspense fallback={<CollectionsLoading />}><CollectionsContent searchParams={searchParams} /></Suspense>;
}

const paymentColumns: DataTableColumn[] = [
  { key: "bill", header: "Bill / customer", sortable: true },
  { key: "date", header: "Collection date", sortable: true },
  { key: "amount", header: "Amount", sortable: true, align: "right", className: "tabular-nums" },
  { key: "method", header: "Method / type" },
  { key: "collector", header: "Collected by" },
  { key: "details", header: "Payment details" },
];

function paymentRows(rows: PaymentHistoryRow[]): DataTableRow[] {
  return rows.map(row => ({ id: row.id, cells: {
    bill: <><strong>{row.sale.billNumber}</strong><span className="block max-w-56 break-words text-xs text-muted-foreground">{(row.sale.customerSnapshot ?? row.sale.customer).fullName}</span></>,
    date: collectionDay(row.paymentDate),
    amount: <strong>{money(row.amount)}</strong>,
    method: <>{row.method === "CASH" ? "Cash" : row.method === "BANK_TRANSFER" ? "Bank transfer" : "Not recorded"}
      <span className="block text-xs text-muted-foreground">{row.collectionBatch.kind === "INDIVIDUAL" ? "Individual" : row.collectionBatch.kind === "BATCH" ? "Batch" : "Historical group"}</span></>,
    collector: row.collectedBy.fullName,
    details: <details className="max-w-72"><summary className="cursor-pointer font-medium text-primary">Details</summary>
      <p className="mt-1 break-all text-xs">Reference {row.id}</p>
      <p className="text-xs text-muted-foreground">{row.status === "POSTED" ? "Posted" : "Voided"} · {row.collectionBatch.enteredBy.username} · {timestamp.format(row.createdAt)}</p>
      {row.collectionBatch.kind !== "INDIVIDUAL" && <Link className="block text-xs text-primary underline" href={`/collections?view=payments&receipt=${row.collectionBatch.id}`}>View collection group</Link>}
      {row.notes && <p className="wrap-anywhere whitespace-pre-wrap">{row.notes}</p>}
      {row.allocations.length > 0 ? <ul className="mt-1 space-y-1 text-xs">{row.allocations.map(allocation =>
        <li key={allocation.id}>Installment {allocation.installment.installmentNumber} · {collectionDay(allocation.installment.dueDate)} · {money(allocation.amount)}</li>)}</ul> :
        <p className="text-xs text-muted-foreground">No allocation recorded.</p>}
    </details>,
  } }));
}

async function CollectionGroup({ id }: { id: string }) {
  const group = await prisma.collectionBatch.findUnique({
    where: { id },
    select: { collectionDate: true, kind: true, enteredBy: { select: { username: true } },
      payments: { select: { amount: true, status: true, collectedBy: { select: { fullName: true } } } } },
  });
  if (!group) return null;
  const total = group.payments.filter(row => row.status === "POSTED")
    .reduce((sum, row) => sum.plus(row.amount), new Prisma.Decimal(0));
  const collectors = [...new Set(group.payments.map(row => row.collectedBy.fullName))];
  return <div className="space-y-2 rounded-xl border border-border/70 bg-card px-3.5 py-2.5">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="min-w-0">
        <h2 className="text-sm font-semibold">{group.kind === "BATCH" ? "Batch details" : "Collection details"}</h2>
        <p className="break-all text-xs text-muted-foreground">Reference {id}</p>
      </div>
      <Link className={buttonVariants({ variant: "outline", size: "sm" })} href={group.kind === "INDIVIDUAL" ? "/collections?view=payments" : "/collections?view=batches"}>
        {group.kind === "INDIVIDUAL" ? "Back to Payment History" : "Back to Batch History"}
      </Link>
    </div>
    <dl className="grid grid-cols-2 gap-2 rounded-lg bg-muted/50 p-2 text-xs md:grid-cols-5">
      {[
        ["Collection date", collectionDay(group.collectionDate)], ["Collector", collectors.join(", ") || "—"],
        ["Recorded by", group.enteredBy.username], ["Payments", group.payments.length], ["Total posted", money(total)],
      ].map(([label, value]) => <div key={label} className="min-w-0">
        <dt className="text-muted-foreground">{label}</dt><dd className="wrap-anywhere font-medium tabular-nums">{value}</dd>
      </div>)}
    </dl>
  </div>;
}

async function CollectionsContent({ searchParams }: { searchParams: Promise<Params> }) {
  await connection();
  await requireUser();
  const params = await searchParams;
  const view = tabs.find(tab => tab.key === text(params, "view"))?.key ?? "overview";
  const today = collectionDay();
  const query = text(params, "q");
  const employee = text(params, "employee");
  const receipt = text(params, "receipt");
  const record = text(params, "record");
  const bill = text(params, "bill");
  const showForm = record !== "" || text(params, "mode") === "record";
  const page = Math.max(1, Math.min(100000, Number.parseInt(text(params, "page"), 10) || 1));
  const filter = Object.fromEntries(Object.entries(params).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
  const collectors = await prisma.employee.findMany({ where: { isActive: true }, orderBy: [{ fullName: "asc" }, { id: "asc" }], select: { id: true, fullName: true } });
  const direction = text(params, "direction") === "asc" ? "asc" : "desc";
  const sort = text(params, "sort") || "date";
  const pageHref = (value: number) => "/collections?" + new URLSearchParams({ ...filter, page: String(value) });
  const sortHref = (key: string, next: "asc" | "desc") => {
    const values = new URLSearchParams({ ...filter, sort: key, direction: next });
    values.delete("page");
    return "/collections?" + values;
  };
  const tableProps = { page, pageHref, pageSize: collectionPageSize, density: "compact" as const };
  let content: ReactNode;
  if (showForm) {
    const initial = record ? await readCollectionSale(record, today) : null;
    content = <CollectionForm key={record || "individual"} today={today} collectors={collectors} initialBill={initial} />;
  } else if (view === "overview") {
    const values = await collectionOverview(today);
    const recent = await paymentHistory({ query: "", employee: "", from: null, to: null, method: "", kind: "", status: "POSTED", receipt: "", bill: "", direction: "desc", sort: "date" }, 1);
    const metrics = [
      ["Today’s collections", money(values.today ?? 0), "text-emerald-700 dark:text-emerald-300"],
      ["Payments recorded for today", String(values.count), ""],
      ["This month", money(values.month ?? 0), ""],
      ["Collectible outstanding", money(values.outstanding), ""],
    ];
    content = <>
      <CollectionStats>{metrics.map(([label, value, tone]) =>
        <div key={label} className="min-w-0 rounded-xl border border-border/70 bg-card px-3.5 py-2.5">
          <p className="text-xs font-medium text-muted-foreground">{label}</p>
          <p className={"mt-1 wrap-anywhere text-base font-semibold tracking-tight tabular-nums " + tone}>{value}</p>
        </div>)}</CollectionStats>
      {Number(values.suspended) > 0 && <Link href="/collections?view=due&period=suspended" className="inline-flex text-xs text-amber-800 underline dark:text-amber-300">
        Suspended outstanding debt · {money(values.suspended)}
      </Link>}
      <DataTable {...tableProps} page={1} hidePagination columns={paymentColumns} rows={paymentRows(recent.slice(0, 6))}
        emptyTitle="No collections recorded" emptyDescription="Recorded payments will appear here." />
    </>;
  } else if (view === "due") {
    const rows = await collectionDue(query, employee, text(params, "period"), page);
    const columns: DataTableColumn[] = [
      { key: "bill", header: "Bill / customer" }, { key: "outstanding", header: "Outstanding", align: "right" },
      { key: "overdue", header: "Overdue", align: "right" }, { key: "today", header: "Due today", align: "right" },
      { key: "next", header: "Next unpaid due" }, { key: "regular", header: "Regular installment", align: "right" },
      { key: "action", header: "Action" },
    ];
    content = <DataTable {...tableProps} hasNextPage={rows.length > collectionPageSize} columns={columns}
      rows={rows.slice(0, collectionPageSize).map(row => ({ id: row.id, cells: {
        bill: <><strong>{row.bill}</strong><span className="block text-xs text-muted-foreground">{row.customer}</span></>,
        outstanding: <strong className="tabular-nums">{money(row.outstanding)}</strong>,
        overdue: <span className={Number(row.overdue) > 0 ? "font-medium text-amber-700 tabular-nums dark:text-amber-300" : "tabular-nums"}>{money(row.overdue)}</span>,
        today: <span className="tabular-nums">{money(row.dueToday)}</span>,
        next: collectionDay(row.nextDue), regular: <span className="tabular-nums">{money(row.regular)}</span>,
        action: <Link className={buttonVariants({ size: "sm", variant: "outline" })} href={"/collections?mode=record&record=" + row.id}>{row.suspended ? "Review suspension" : "Record Collection"}</Link>,
      } }))} emptyTitle="No collectible bills" />;
  } else if (view === "batches") {
    const rows = await batchHistory(query, employee, page);
    const columns: DataTableColumn[] = [
      { key: "reference", header: "Batch reference" }, { key: "date", header: "Collection date" },
      { key: "collector", header: "Collector" }, { key: "count", header: "Payments", align: "right" },
      { key: "total", header: "Total posted", align: "right" }, { key: "details", header: "Reconciliation" },
    ];
    content = <DataTable {...tableProps} hasNextPage={rows.length > collectionPageSize} columns={columns}
      rows={rows.slice(0, collectionPageSize).map(row => {
        const posted = row.payments.filter(payment => payment.status === "POSTED");
        const sum = (method?: string) => posted.filter(payment => !method || payment.method === method)
          .reduce((total, payment) => total.plus(payment.amount), new Prisma.Decimal(0));
        const people = [...new Set(row.payments.map(payment => payment.collectedBy.fullName))];
        const known = !posted.some(payment => !payment.method);
        return { id: row.id, cells: {
          reference: <Link className="text-xs font-medium text-primary underline-offset-2 hover:underline" href={"/collections?view=payments&receipt=" + row.id}>{row.id}</Link>,
          date: collectionDay(row.collectionDate), collector: people.join(", ") || "—", count: row.payments.length,
          total: <strong className="tabular-nums">{money(sum())}</strong>,
          details: <details className="text-xs"><summary className="cursor-pointer font-medium text-primary">Details</summary>
            {row.kind === null && <p>Historical group</p>}
            <p>Cash {known ? money(sum("CASH")) : "Not recorded"}</p>
            <p>Bank transfer {known ? money(sum("BANK_TRANSFER")) : "Not recorded"}</p>
            <p className="text-muted-foreground">{row.enteredBy.username} · {timestamp.format(row.createdAt)}</p>
          </details>,
        } };
      })} emptyTitle="No matching batches" />;
  } else {
    const from = text(params, "period") === "today" ? collectionDate(today) : collectionDate(text(params, "from"));
    const end = text(params, "period") === "today" ? collectionDate(today) : collectionDate(text(params, "to"));
    const rows = await paymentHistory({ query, employee, from, to: end ? new Date(end.valueOf() + collectionDayMs) : null,
      method: text(params, "method"), kind: text(params, "kind"), status: text(params, "status"), receipt, bill, direction, sort }, page);
    content = <DataTable {...tableProps} hasNextPage={rows.length > collectionPageSize} columns={paymentColumns}
      rows={paymentRows(rows.slice(0, collectionPageSize))} sort={sort} direction={direction} sortHref={sortHref} emptyTitle="No matching payments" />;
  }
  const actions = <>
    {showForm ? <UnsavedChangesLink href="/collections" className={buttonVariants({ variant: "outline" })}>Back to Collections</UnsavedChangesLink> :
      <Link href="/collections?mode=record" className={buttonVariants()}><Plus className="size-4" />Record Collection</Link>}
    <UnsavedChangesLink href="/collections/batch" className={buttonVariants({ variant: "outline" })}><Layers className="size-4" />Batch Collection</UnsavedChangesLink>
  </>;
  return <PageWorkspace scrollMode="shell" header={showForm ? <PageHeader compact title="Record Collection" actions={actions} /> :
    <div className="flex flex-wrap items-center justify-between gap-2">
      <nav aria-label="Collections views" className="flex flex-wrap gap-1 rounded-lg bg-muted/55 p-1">
        {tabs.map(({ key, label, icon: Icon }) => <Link key={key} href={key === "overview" ? "/collections" : "/collections?view=" + key}
          aria-current={key === view ? "page" : undefined} className={buttonVariants({ size: "sm", variant: key === view ? "outline" : "ghost" })}><Icon className="size-4" />{label}</Link>)}
      </nav>
      <div className="flex flex-wrap gap-2">{actions}</div>
    </div>}>
    <div className="min-w-0 space-y-3 pb-3">
      {!showForm && view !== "overview" && <CollectionFilters key={view} view={view} collectors={collectors} />}
      {receipt && !showForm && view === "payments" && <CollectionGroup id={receipt} />}
      {content}
    </div>
  </PageWorkspace>;
}

function CollectionFilters({ view, collectors }: { view: string; collectors: { id: string; fullName: string }[] }) {
  function field(name: string, label: string, options: [string, string][]): DataTableFilter {
    return { name, label, placeholder: options[0][1], className: "min-w-32 flex-1 sm:flex-none",
      options: options.slice(1).map(([value, title]) => ({ label: title, value })) };
  }
  const filters = [
    field("employee", view === "due" ? "Original salesperson" : "Collector", [["", "All"], ...collectors.map(row => [row.id, row.fullName] as [string, string])]),
    ...(view === "due" ? [field("period", "Due", [["", "All collectible"], ["today", "Due today"], ["overdue", "Overdue"], ["upcoming", "Upcoming"], ["suspended", "Collections Suspended"]])] : []),
    ...(view === "payments" ? [
      field("period", "Date", [["", "Any date"], ["today", "Today"]]),
      field("method", "Method", [["", "All methods"], ["CASH", "Cash"], ["BANK_TRANSFER", "Bank transfer"]]),
      field("kind", "Type", [["", "All entries"], ["INDIVIDUAL", "Individual"], ["BATCH", "Batch"]]),
      field("status", "Status", [["", "All statuses"], ["POSTED", "Posted"], ["VOIDED", "Voided"]]),
    ] : []),
  ];
  return <div className="overflow-hidden rounded-xl border border-border/70 bg-card [&>div]:border-b-0">
    <DataTableToolbar searchPlaceholder="Bill, customer or reference" filters={filters}
      dateRangeFilter={view === "payments" ? { label: "Collection date range", startName: "from", endName: "to" } : undefined} />
  </div>;
}
