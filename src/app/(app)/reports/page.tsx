import Link from "next/link";
import { connection } from "next/server";
import { requireAdmin } from "@/lib/auth-guards";
import { businessReport, reportCategories, validateReportFilters, type ReportCategory, type ReportRow } from "@/lib/business-reports";
import { collectionDay } from "@/lib/collection-money";
import { PageHeader } from "@/components/layout/page-header";
import { PageWorkspace } from "@/components/layout/page-workspace";
import { DirectoryContent } from "@/components/layout/page-workspace";
import { DataTable, type DataTableColumn, type DataTableRow } from "@/components/common/data-table";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

export const instant = false;

const titles: Record<ReportCategory, string> = {
  overview: "Business Overview", sales: "Sales Reports", collections: "Collection Reports", receivables: "Receivables & Installments",
  "employee-commission": "Employee & Commission", inventory: "Inventory", "vehicle-expense": "Vehicle & Expense",
};
const categoryOptions = reportCategories.map((category) => ({ value: category, label: titles[category] }));
const groupOptions: Record<ReportCategory, { value: string; label: string }[]> = {
  overview: [{ value: "status", label: "Sale status" }],
  sales: [{ value: "employee", label: "Salesperson" }, { value: "product", label: "Product / brand" }, { value: "area", label: "Customer area" }, { value: "status", label: "Sale status" }],
  collections: [{ value: "collector", label: "Collector" }, { value: "method", label: "Payment method" }, { value: "area", label: "Customer area" }, { value: "status", label: "Payment status" }],
  receivables: [{ value: "aging", label: "Aging band" }, { value: "customer", label: "Customer" }, { value: "area", label: "Customer area" }],
  "employee-commission": [{ value: "earning", label: "Earning activity" }, { value: "payment", label: "Payment activity" }, { value: "event", label: "Ledger events" }, { value: "activity", label: "Employment, attendance & tasks" }],
  inventory: [{ value: "stock", label: "Current stock pools" }, { value: "movement", label: "Historical movements" }],
  "vehicle-expense": [{ value: "expense", label: "Expense register" }, { value: "activity", label: "Vehicle-day activity" }, { value: "sale-association", label: "Sale associations" }, { value: "snapshot", label: "Maintenance snapshot" }],
};
const saleAssociationColumns: DataTableColumn[] = [
  { key: "event_id", header: "Event ID" }, { key: "sequence", header: "Sequence", align: "right" }, { key: "event", header: "Event" },
  { key: "bill", header: "Bill" }, { key: "vehicle", header: "Vehicle" }, { key: "sale_date", header: "Sale date" },
  { key: "recorded_at", header: "Recorded at" }, { key: "association_status", header: "Association status" },
  { key: "driver_linkage", header: "Driver linkage" }, { key: "driver_assignment", header: "Driver-vehicle assignment" },
  { key: "actor", header: "Recorded by" }, { key: "reason", header: "Reason" },
];
const amountLabels = new Set(["total", "advance", "outstanding", "overdue", "amount", "expense", "scheduled", "allocated", "unpaid", "stored_cost", "known_cost"]);
const columnsByCategory: Record<ReportCategory, DataTableColumn[]> = {
  overview: [
    { key: "bill", header: "Bill" }, { key: "customer", header: "Customer" }, { key: "date", header: "Sale date" },
    { key: "status", header: "Status" }, { key: "total", header: "Contract value", align: "right" },
  ],
  sales: [
    { key: "bill", header: "Bill" }, { key: "customer", header: "Customer" }, { key: "date", header: "Sale date" },
    { key: "status", header: "Status" }, { key: "quantity", header: "Effective qty", align: "right" },
    { key: "total", header: "Contract value", align: "right" }, { key: "advance", header: "Advance", align: "right" },
    { key: "outstanding", header: "Current due", align: "right" },
  ],
  collections: [
    { key: "bill", header: "Bill" }, { key: "collector", header: "Collector" }, { key: "date", header: "Payment date" },
    { key: "status", header: "Status" }, { key: "method", header: "Method" }, { key: "amount", header: "Receipt value", align: "right" },
    { key: "expense", header: "Recorded expense", align: "right" }, { key: "batch", header: "Receipt group" },
  ],
  receivables: [
    { key: "bill", header: "Bill" }, { key: "customer", header: "Customer" }, { key: "installmentNumber", header: "Installment" },
    { key: "due_date", header: "Due date" }, { key: "scheduled", header: "Scheduled", align: "right" },
    { key: "allocated", header: "Posted allocated", align: "right" }, { key: "unpaid", header: "Unpaid obligation", align: "right" },
    { key: "agingBand", header: "Aging" },
  ],
  "employee-commission": [
    { key: "event_type", header: "Event" }, { key: "employee", header: "Employee (current label)" }, { key: "employee_status", header: "Current status" }, { key: "business_date", header: "Earning date" },
    { key: "payment_date", header: "Payment date" }, { key: "posted_at", header: "Posted at" }, { key: "event_status", header: "Kind / status" },
    { key: "amount", header: "Signed amount", align: "right" }, { key: "reference", header: "Source reference" }, { key: "context", header: "Source context" },
  ],
  inventory: [
    { key: "product", header: "Product" }, { key: "variant", header: "Variant / pool" }, { key: "type", header: "Movement" }, { key: "direction", header: "Direction" },
    { key: "quantity", header: "Magnitude", align: "right" }, { key: "signed_quantity", header: "Stock effect", align: "right" },
    { key: "stored_cost", header: "Stored cost", align: "right" }, { key: "business_date", header: "Business date" }, { key: "recorded_at", header: "Recorded at" }, { key: "return_disposition_id", header: "Return disposition" },
    { key: "initialized", header: "Quantity state" }, { key: "known_cost", header: "Known cost", align: "right" }, { key: "cost_status", header: "Cost status" }, { key: "stock_status", header: "Stock status" },
  ],
  "vehicle-expense": [
    { key: "source_type", header: "Source" }, { key: "id", header: "Source id" }, { key: "vehicle", header: "Vehicle" }, { key: "employee", header: "Employee" },
    { key: "business_date", header: "Business date" }, { key: "recorded_at", header: "Recorded at" }, { key: "type", header: "Type" },
    { key: "amount", header: "Known amount", align: "right" }, { key: "cost_status", header: "Cost status" }, { key: "status", header: "Payment status" }, { key: "description", header: "Description" },
    { key: "day", header: "Activity day" }, { key: "source_count", header: "Source links", align: "right" },
    { key: "registration", header: "Registration" }, { key: "last_maintenance_date", header: "Last recorded date" }, { key: "latest_recorded_maintenance", header: "Latest event date" }, { key: "next_maintenance_date", header: "Next scheduled date" }, { key: "maintenance_status", header: "Schedule status" },
  ],
};

function fmt(value: string) {
  return new Intl.NumberFormat("en-LK", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(value));
}

function queryHref(category: ReportCategory, from: string, to: string) {
  return `/reports?${new URLSearchParams(category === "receivables" ? { category } : { category, from, to })}`;
}

function exportHref(filters: Awaited<ReturnType<typeof validateReportFilters>>) {
  const params = new URLSearchParams({ category: filters.category, groupBy: filters.groupBy });
  if (filters.category !== "receivables") { params.set("from", filters.from); params.set("to", filters.to); }
  if (filters.status) params.set("status", filters.status);
  if (filters.type) params.set("type", filters.type);
  if (filters.query) params.set("query", filters.query);
  if (filters.dateBasis) params.set("dateBasis", filters.dateBasis);
  if (filters.employeeId) params.set("employeeId", filters.employeeId);
  if (filters.vehicleId) params.set("vehicleId", filters.vehicleId);
  if (filters.productId) params.set("productId", filters.productId);
  return `/reports/export?${params.toString()}`;
}

function datesForPreset(preset: string, today: string) {
  const day = new Date(`${today}T00:00:00Z`);
  const start = (date: Date) => date.toISOString().slice(0, 10);
  const addDays = (d: Date, n: number) => new Date(d.valueOf() + n * 86_400_000);
  if (preset === "today") return [today, today];
  if (preset === "yesterday") return [start(addDays(day, -1)), start(addDays(day, -1))];
  if (preset === "this-week") { const d = (day.getUTCDay() + 6) % 7; return [start(addDays(day, -d)), today]; }
  if (preset === "last-week") { const d = (day.getUTCDay() + 6) % 7; return [start(addDays(day, -d - 7)), start(addDays(day, -d - 1))]; }
  if (preset === "last-month") { const first = new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth() - 1, 1)); const end = new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), 0)); return [start(first), start(end)]; }
  if (preset === "this-year") return [`${today.slice(0, 4)}-01-01`, today];
  return [`${today.slice(0, 7)}-01`, today];
}

function ReportBars({ title, rows }: { title: string; rows: { label: string; value: string }[] }) {
  const max = Math.max(1, ...rows.map((row) => Math.abs(Number(row.value))));
  return <Card size="sm"><CardHeader><CardTitle>{title}</CardTitle></CardHeader><CardContent>
    {rows.length ? <div className="space-y-3" aria-label={`${title} chart`}>
      {rows.map((row) => <div key={row.label} className="grid grid-cols-[minmax(5rem,8rem)_1fr_auto] items-center gap-2 text-xs">
        <span className="truncate text-muted-foreground">{row.label}</span><span className="h-2 overflow-hidden rounded bg-muted" aria-hidden="true"><span className={`block h-full rounded ${Number(row.value) < 0 ? "bg-destructive" : "bg-primary"}`} style={{ width: `${Math.max(2, Math.abs(Number(row.value)) / max * 100)}%` }} /></span>
        <span className="tabular-nums">LKR {fmt(row.value)}</span>
      </div>)}
    </div> : <p className="text-sm text-muted-foreground">No activity in this period.</p>}
    {rows.length > 0 && <p className="mt-3 text-xs text-muted-foreground">Values are in LKR; table and labels provide the exact amounts.</p>}
  </CardContent></Card>;
}

function reportColumns(category: ReportCategory, groupBy: string) {
  return category === "vehicle-expense" && groupBy === "sale-association" ? saleAssociationColumns : columnsByCategory[category];
}

function reportTableRows(rows: ReportRow[], category: ReportCategory, groupBy: string): DataTableRow[] {
  return rows.map(({ id, cells }) => ({ id, cells: Object.fromEntries(reportColumns(category, groupBy).map(({ key }) => {
    const value = cells[key] ?? "—";
    return [key, amountLabels.has(key) && value !== "—" ? `LKR ${fmt(String(value))}` : value];
  })) }));
}

export default async function ReportsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await connection();
  await requireAdmin();
  const raw = await searchParams;
  const flat = Object.fromEntries(Object.entries(raw).map(([key, value]) => [key, Array.isArray(value) ? value[0] : value]));
  const filters = validateReportFilters(flat);
  const report = await businessReport(filters);
  const presets = ["today", "yesterday", "this-week", "last-week", "this-month", "last-month", "this-year"];
  const salesTable = reportTableRows(report.rows, filters.category, filters.groupBy);
  const detailTitle = filters.category === "receivables" ? "Current unpaid installment obligations" : filters.category === "collections" ? "Receipt activity" : filters.category === "employee-commission" ? filters.groupBy === "activity" ? "Employment, attendance and task facts" : "Commission and employee ledger events" : filters.category === "inventory" ? filters.groupBy === "stock" ? "Current stock pools" : "Historical inventory movements" : filters.category === "vehicle-expense" ? filters.groupBy === "activity" ? "Vehicle-day assignments" : filters.groupBy === "sale-association" ? "Sale vehicle association events" : filters.groupBy === "snapshot" ? "Current maintenance schedule snapshot" : "Source-keyed expense register" : "Sales supporting records";
  const pageParams = filters.category === "receivables" ? { category: filters.category, query: filters.query, groupBy: filters.groupBy } :
    { category: filters.category, from: filters.from, to: filters.to, query: filters.query, status: filters.status, type: filters.type, groupBy: filters.groupBy, dateBasis: filters.dateBasis, employeeId: filters.employeeId, vehicleId: filters.vehicleId, productId: filters.productId };
  const links = (page: number, size?: number) => {
    const p = new URLSearchParams(Object.entries(pageParams).filter(([, value]) => Boolean(value)) as [string, string][]);
    p.set("page", String(page)); if (size) p.set("size", String(size)); return `/reports?${p}`;
  };

  return <PageWorkspace scrollMode="content" className="gap-4">
    <PageHeader title={titles[filters.category]} description="Period activity and current financial positions, with source limitations stated alongside each measure." />
    <div className="flex min-w-0 gap-2 overflow-x-auto border-b border-border/70 pb-2" aria-label="Report categories">
      {categoryOptions.map((option) => <Link key={option.value} href={queryHref(option.value, filters.from, filters.to)} aria-current={option.value === filters.category ? "page" : undefined}
        className={`shrink-0 rounded-lg px-3 py-2 text-sm ${option.value === filters.category ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground"}`}>{option.label}</Link>)}
    </div>
    <form key={filters.category} method="get" action="/reports" className="flex flex-wrap items-end gap-2 rounded-xl border border-border/70 bg-card p-3">
      <input type="hidden" name="category" value={filters.category} />
      {filters.category !== "receivables" && !(filters.category === "vehicle-expense" && filters.groupBy === "snapshot") && <>
        <label className="grid gap-1 text-xs text-muted-foreground">From<input aria-label="From date" className="h-9 rounded-lg border border-input bg-background px-2 text-sm text-foreground" type="date" name="from" defaultValue={filters.from} /></label>
        <label className="grid gap-1 text-xs text-muted-foreground">To<input aria-label="To date" className="h-9 rounded-lg border border-input bg-background px-2 text-sm text-foreground" type="date" name="to" defaultValue={filters.to} /></label>
      </>}
      {filters.category === "sales" && <label className="grid gap-1 text-xs text-muted-foreground">Sale status<select name="status" defaultValue={filters.status} className="h-9 rounded-lg border border-input bg-background px-2 text-sm text-foreground">
        <option value="">All statuses</option><option value="ACTIVE">Active</option><option value="PAID">Paid</option><option value="CANCELLED">Cancelled</option><option value="WRITTEN_OFF">Written off</option>
      </select></label>}
      {filters.category === "vehicle-expense" && filters.groupBy === "expense" && <label className="grid gap-1 text-xs text-muted-foreground">Payment status<select name="status" defaultValue={filters.status} className="h-9 rounded-lg border border-input bg-background px-2 text-sm text-foreground"><option value="">All statuses</option><option value="POSTED">Posted</option><option value="VOIDED">Voided</option><option value="RECORDED">Other recorded costs</option></select></label>}
      {(["employee-commission", "inventory"].includes(filters.category) || filters.category === "vehicle-expense" && filters.groupBy !== "snapshot") && <label className="grid gap-1 text-xs text-muted-foreground">Date basis<select name="dateBasis" defaultValue={filters.dateBasis} className="h-9 rounded-lg border border-input bg-background px-2 text-sm text-foreground">
        {(filters.category === "employee-commission" ? [["earning", "Earning / business date"], ["payment", "Payment date"], ["posted", "Posted at"]] : [["business", "Business date"], ["recorded", "Recorded date"]]).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select></label>}
      {filters.category !== "overview" && <label className="grid gap-1 text-xs text-muted-foreground">Group by<select name="groupBy" defaultValue={filters.groupBy} className="h-9 rounded-lg border border-input bg-background px-2 text-sm text-foreground">
        {groupOptions[filters.category].map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select></label>}
      {filters.category !== "overview" && <label className="grid gap-1 text-xs text-muted-foreground">{["sales","collections","receivables"].includes(filters.category) ? "Bill or customer" : "Search"}<input name="query" defaultValue={filters.query} maxLength={80} className="h-9 w-48 rounded-lg border border-input bg-background px-2 text-sm text-foreground" placeholder={["sales","collections","receivables"].includes(filters.category) ? "Search bills or names" : "Search report records"} /></label>}
      {filters.category === "inventory" && filters.groupBy === "movement" && <label className="grid gap-1 text-xs text-muted-foreground">Movement type<select name="type" defaultValue={filters.type} className="h-9 rounded-lg border border-input bg-background px-2 text-sm text-foreground"><option value="">All movement types</option>{["OPENING_STOCK","STOCK_IN","SALE_ISSUE","RETURN_RESTOCK","DELETION_RESTOCK","MANUAL_ADJUSTMENT","REVERSAL","SALE_CORRECTION"].map(type=><option key={type} value={type}>{type.replaceAll("_"," ")}</option>)}</select></label>}
      {filters.category === "vehicle-expense" && filters.groupBy === "expense" && <label className="grid gap-1 text-xs text-muted-foreground">Expense type<select name="type" defaultValue={filters.type} className="h-9 rounded-lg border border-input bg-background px-2 text-sm text-foreground"><option value="">All types</option>{["FUEL","OTHER","GENERAL","MAINTENANCE"].map(type=><option key={type} value={type}>{type}</option>)}</select></label>}
      {filters.category === "employee-commission" && <label className="grid gap-1 text-xs text-muted-foreground">Employee ID<input name="employeeId" defaultValue={filters.employeeId} maxLength={80} className="h-9 w-48 rounded-lg border border-input bg-background px-2 text-sm text-foreground" /></label>}
      {filters.category === "inventory" && <label className="grid gap-1 text-xs text-muted-foreground">Product / pool ID<input name="productId" defaultValue={filters.productId} maxLength={80} className="h-9 w-48 rounded-lg border border-input bg-background px-2 text-sm text-foreground" /></label>}
      {filters.category === "vehicle-expense" && <label className="grid gap-1 text-xs text-muted-foreground">Vehicle ID<input name="vehicleId" defaultValue={filters.vehicleId} maxLength={80} className="h-9 w-48 rounded-lg border border-input bg-background px-2 text-sm text-foreground" /></label>}
      <button className="h-9 rounded-lg bg-primary px-3 text-sm font-medium text-primary-foreground" type="submit">Apply filters</button>
      <Link href={exportHref(filters)} className="inline-flex h-9 items-center rounded-lg border border-input px-3 text-sm hover:bg-muted">Download CSV</Link>
      <Link className="inline-flex h-9 items-center rounded-lg border border-input px-3 text-sm hover:bg-muted" href={`/reports?category=${filters.category}`}>Clear filters</Link>
      <p className="basis-full text-xs text-muted-foreground">CSV exports up to 10,000 matching detail rows. Narrow the filters if the export exceeds this limit.</p>
      {filters.category !== "receivables" && !(filters.category === "vehicle-expense" && filters.groupBy === "snapshot") && <div className="flex basis-full flex-wrap gap-1 pt-1" aria-label="Date presets">{presets.map((preset) => {
        const [from, to] = datesForPreset(preset, collectionDay());
        return <Link key={preset} className="rounded-md px-2 py-1 text-xs capitalize text-muted-foreground hover:bg-muted hover:text-foreground" href={queryHref(filters.category, from, to)}>{preset.replaceAll("-", " ")}</Link>;
      })}</div>}
    </form>
    <DirectoryContent>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {report.summary.map((metric) => <Card key={metric.label} size="sm"><CardHeader className="pb-1"><CardTitle className="text-xs font-medium text-muted-foreground">{metric.label}</CardTitle></CardHeader>
          <CardContent><p className="text-xl font-semibold tabular-nums">{metric.format === "currency" ? `LKR ${fmt(metric.value)}` : metric.value}</p>
            <p className="mt-1 text-xs leading-5 text-muted-foreground">{metric.note}</p></CardContent></Card>)}
      </div>
      {report.trends.length > 0 && <ReportBars title={filters.category === "collections" ? "Posted receipts by month" : "Current effective contract sales by month"} rows={report.trends} />}
      {report.secondaryTrends.length > 0 && <ReportBars title={report.secondaryTitle} rows={report.secondaryTrends} />}
      {report.tertiaryTrends.length > 0 && <ReportBars title={report.tertiaryTitle} rows={report.tertiaryTrends} />}
      {report.groups.length > 0 && <ReportBars title={filters.category === "overview" ? "Current aging distribution" : filters.category === "receivables" && filters.groupBy === "customer" ? "Current outstanding by customer (top 10)" : filters.category === "receivables" && filters.groupBy === "area" ? "Current outstanding by area (top 10)" : filters.category === "receivables" ? "Current aging distribution" : `${groupOptions[filters.category].find((option) => option.value === filters.groupBy)?.label ?? "Report"} breakdown (top groups)`} rows={report.groups} />}
      <aside className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-3 text-sm" aria-label="Data completeness notes">
        <h2 className="font-medium">Reporting basis and completeness</h2><ul className="mt-1 list-disc space-y-1 pl-5 text-xs leading-5 text-muted-foreground">{report.notices.map((notice) => <li key={notice}>{notice}</li>)}</ul>
      </aside>
      <DataTable columns={reportColumns(filters.category, filters.groupBy)} rows={salesTable} title={detailTitle}
        description={`Generated ${new Intl.DateTimeFormat("en-LK", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Colombo" }).format(new Date(report.generatedAt))} Colombo time. Page-level database snapshot. ${filters.category === "receivables" ? "Live current balances, not period-end historical balances." : filters.category === "vehicle-expense" && filters.groupBy === "snapshot" ? "Current vehicle and maintenance schedule state, not a period-end historical snapshot." : `Period ${filters.from} through ${filters.to}.`}`}
        page={filters.page} pageSize={filters.size} totalRows={report.totalRows} pageHref={(page) => links(page)} pageSizeHref={(size) => links(1, size)}
        emptyTitle="No matching records" emptyDescription="Try a different period or clear the current filters." />
    </DirectoryContent>
  </PageWorkspace>;
}
