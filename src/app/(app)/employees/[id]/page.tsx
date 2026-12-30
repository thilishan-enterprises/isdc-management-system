import { directoryWindow } from "@/lib/directory-pagination";
import { Suspense } from "react";
import Link from "next/link";
import { connection } from "next/server";
import { notFound } from "next/navigation";
import { UserRound } from "lucide-react";
import { DataTable, type DataTableColumn, type DataTableRow } from "@/components/common/data-table";
import { HeaderBackLink } from "@/components/common/header-back-link";
import { buttonVariants, Button } from "@/components/ui/button";
import { requireAdmin } from "@/lib/auth-guards";
import { prisma } from "@/lib/prisma";
import { Prisma } from "@/generated/prisma/client";
import { collectionDay } from "@/lib/collection-money";
import { attendanceLabels, dateLabel, dateText, describeEmployeeAttendance, employeeMonth } from "@/lib/employee-dates";
import { employeeActivity, employeeCollectionsPage, employeeSalesPage } from "@/lib/employee-views";
import { changeEmployeeStatus, recordEmploymentChange } from "../actions";
import { DateField, TextField } from "../forms";
import { EmployeeActionDialog } from "../action-dialog";
import { employeeReturn } from "../links";
import { ExportLinks } from "../selection";
import { DailyCommissionDialog } from "./daily-commission-dialog";
import { DailyCommissionEvidence } from "./daily-commission-evidence";
import { commissionBalances } from "@/lib/employee-commission-balances";
import { formatSettlementMoney } from "@/lib/financial-settlement-format";

const tabs = [["activity", "Daily Activity"], ["sales", "Sales"], ["collections", "Collections"], ["commissions", "Commissions"], ["personal", "Personal Information"]] as const;
const sum = (money: (Prisma.Decimal | null)[]) => money.reduce<Prisma.Decimal>((total, amount) => total.plus(amount ?? 0), new Prisma.Decimal(0));
const format = (amount: Prisma.Decimal) => formatSettlementMoney(amount.toFixed(2));
const weekday = new Intl.DateTimeFormat("en", { weekday: "short", timeZone: "UTC" });
const titleCase = (value: string) => value.toLowerCase().replaceAll("_", " ").replace(/^./, letter => letter.toUpperCase());
import { EmployeeLoading } from "../loading-state";

type EmployeeDetailsProps = {
  params: Promise<{ id: string }>; searchParams: Promise<{ back?: string; month?: string; tab?: string; page?: string; size?: string; report?: string }>;
};

export default function EmployeeDetails(props: EmployeeDetailsProps) {
  return (
    <Suspense fallback={<EmployeeLoading label="Loading employee details" />}>
      <EmployeeDetailsContent {...props} />
    </Suspense>
  );
}

async function EmployeeDetailsContent({ params, searchParams }: EmployeeDetailsProps) {
  await connection();
  await requireAdmin();
  const { id } = await params;
  const input = await searchParams;
  const employee = await prisma.employee.findUnique({ where: { id }, include: {
    employmentPeriods: { orderBy: { startsOn: "desc" } },
    user: { select: { username: true, role: true, isActive: true } }, _count: { select: { sales: { where: { status: "ACTIVE" } } } },
  } });
  if (!employee) notFound();
  const tab = tabs.find(([key]) => input.tab === key)?.[0] ?? "activity";
  const back = employeeReturn(input.back);
  const month = employeeMonth(typeof input.month === "string" ? input.month : "");
  const path = "/employees/" + encodeURIComponent(id);
  const href = (target: string, extra: Record<string, string> = {}) => path + "?" + new URLSearchParams({ month: month.month, back, tab: target, ...extra });
  const resigned = Boolean(employee.resignationDate && dateText(employee.resignationDate) < collectionDay());
  const status = resigned ? "Resigned" : employee.isActive ? "Active" : "Inactive";
  let window: ReturnType<typeof directoryWindow> | undefined;
  let rows: DataTableRow[] = [];
  let columns: DataTableColumn[] = [];
  let summary: React.ReactNode;
  
  if (tab === "personal") {
    const fields = [
      ["Full name", employee.fullName], ["NIC", employee.nic], ["Primary mobile", employee.mobile],
      ["Additional mobile", employee.additionalMobile], ["Residential address", employee.address],
      ["Joining date", dateLabel(employee.joiningDate)], ["Resignation date", dateLabel(employee.resignationDate)],
      ["Employee status", employee.isActive ? "Active" : "Inactive"],
      ["Linked account", employee.user ? employee.user.username + " · " + employee.user.role + (employee.user.isActive ? "" : " · Disabled") : null],
      ["Created", employee.createdAt.toISOString()], ["Updated", employee.updatedAt.toISOString()],
    ];
    const period = employee.employmentPeriods[0];
    const rejoin = Boolean(period?.endsOn);
    const employmentHistory = await prisma.auditLog.findMany({
      where: { entityType: "EmployeeEmploymentPeriod", entityId: { in: employee.employmentPeriods.map(item => item.id) } },
      select: { id: true, action: true, reason: true, createdAt: true, user: { select: { username: true } } },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    });
    summary = <><dl className="grid gap-3 rounded-xl border bg-card p-4 sm:grid-cols-2 lg:grid-cols-3">{fields.map(([label, value]) => <div key={label}>
      <dt className="text-xs text-muted-foreground">{label}</dt><dd className="wrap-anywhere text-sm font-medium">{value || "Not recorded"}</dd>
    </div>)}</dl>
      <section className="space-y-3 rounded-xl border bg-card p-4">
        <h2 className="font-semibold">Employment history</h2>
        {period ? <>
          <ul className="grid gap-1 text-sm">{employee.employmentPeriods.map(item =>
            <li key={item.id}>{dateText(item.startsOn)} to {item.endsOn ? dateText(item.endsOn) : "Present"}</li>)}</ul>
          {employmentHistory.length > 0 && <details className="text-sm">
            <summary className="cursor-pointer">Employment changes</summary>
            <ul className="space-y-1 pt-2">{employmentHistory.map(event => <li key={event.id}>
              {titleCase(event.action)} · {event.user.username} · {collectionDay(event.createdAt)} · {event.reason}
            </li>)}</ul>
          </details>}
          <div className="flex flex-wrap gap-2">
            <EmployeeActionDialog trigger={rejoin ? "Record rejoining" : "Record resignation"} title={rejoin ? "Record rejoining" : "Record resignation"}
              description="Employment periods and historical activity are preserved." save={recordEmploymentChange} label={rejoin ? "Record rejoining" : "Record resignation"}>
              <input type="hidden" name="id" value={id} />
              <input type="hidden" name="version" value={employee.profileVersion} />
              <input type="hidden" name="change" value={rejoin ? "rejoin" : "resign"} />
              <DateField name="day" label={rejoin ? "First day back" : "Last day of employment"} required />
              <TextField name="reason" label="Reason" maxLength={500} required />
            </EmployeeActionDialog>
            <EmployeeActionDialog key={employee.profileVersion} trigger={employee.isActive ? "Deactivate employee" : "Reactivate employee"}
              title={employee.isActive ? "Deactivate employee" : "Reactivate employee"}
              description={`${employee._count.sales} active sales are currently assigned. Existing attribution and linked account records are preserved.`}
              save={changeEmployeeStatus} label={employee.isActive ? "Deactivate employee" : "Reactivate employee"}>
              <input type="hidden" name="id" value={id} /><input type="hidden" name="version" value={employee.profileVersion} />
              <TextField name="reason" label="Reason" required maxLength={500} />
            </EmployeeActionDialog>
          </div>
        </> : <p className="text-sm text-muted-foreground">Joining date has not been recorded.</p>}
      </section></>;
  } else if (tab === "sales") {
    const result = await employeeSalesPage(id, month, input);
    const sales = result.records;
    window = result.window;
    columns = [{ key: "bill", header: "Bill / customer" }, { key: "day", header: "Sale date" },
      { key: "total", header: "Registered amount", align: "right" }, { key: "advance", header: "Advance", align: "right" }, { key: "status", header: "Status" }];
    rows = sales.map(sale => ({
      id: sale.id, href: "/sales?q=" + encodeURIComponent(sale.billNumber), cells: {
        bill: <><Link href={"/sales?q=" + encodeURIComponent(sale.billNumber)} className="font-semibold hover:underline">{sale.billNumber}</Link>
          <p className="text-muted-foreground">{(sale.customerSnapshot ?? sale.customer).fullName}</p></>,
        day: dateText(sale.saleDate), total: format(sale.totalAmount), advance: format(sale.advancePayment), status: titleCase(sale.status),
      },
    }));
  } else if (tab === "collections") {
    const result = await employeeCollectionsPage(id, month, input);
    const payments = result.records;
    window = result.window;
    columns = [{ key: "bill", header: "Bill / customer" }, { key: "day", header: "Collection date" },
      { key: "total", header: "Amount", align: "right" }, { key: "method", header: "Method" }, { key: "status", header: "Status" }, { key: "batch", header: "Collection group" }];
    rows = payments.flatMap(payment => {
      if (!payment.sale) return [];
      const detail = "/collections?" + new URLSearchParams({ view: "payments", payment: payment.id });
      return [{ id: payment.id, href: detail, cells: {
        bill: <><Link href={detail} className="font-semibold hover:underline">{payment.sale.billNumber}</Link>
          <p className="text-muted-foreground">{(payment.sale.customerSnapshot ?? payment.sale.customer).fullName}</p></>,
        day: collectionDay(payment.paymentDate), total: format(payment.amount), method: payment.method ? titleCase(payment.method) : "Not recorded",
        status: titleCase(payment.status), batch: <details className="min-w-40"><summary className="cursor-pointer">{payment.collectionBatch.kind ? titleCase(payment.collectionBatch.kind) : "Historical group"}</summary>
          <p>{payment.collectionBatchId}</p><p>Recorded by {payment.collectionBatch.enteredBy.username}</p>
          <p>Sold by {payment.sale.salesEmployee?.fullName ?? "Not recorded"}</p></details>,
      } }];
    });
  } else {
    const days = await employeeActivity(id, month);
    const [commissionDays, settlementEvents] = await Promise.all([
      commissionBalances(id),
      prisma.employeeCommissionPaymentAllocation.findMany({
        where: { businessDate: { gte: month.start, lt: month.end }, payment: { employeeId: id } },
        select: { amount: true, payment: { select: { kind: true } } },
      }),
    ]);
    const history = tab === "commissions" ? await prisma.auditLog.findMany({
      where: { entityType: "EmployeeAssignment", entityId: { in: days.flatMap(day => day.assignments.map(row => row.id)) } },
      orderBy: [{ createdAt: "desc" }, { id: "asc" }], include: { user: { select: { username: true } } },
    }) : [];
    const attendanceHistory = tab === "activity" ? await prisma.auditLog.findMany({
      where: { entityType: "EmployeeAttendance", entityId: { in: days.flatMap(day => day.attendance ? [day.attendance.id] : []) } },
      orderBy: [{ createdAt: "desc" }, { id: "asc" }], include: { user: { select: { username: true } } },
    }) : [];
    const prepared = days.map(entry => {
      const balance = commissionDays.find(item => dateText(item.businessDate) === entry.day);
      const active = entry.assignments.filter(row => !row.cancelledAt);
      const sales = entry.sales.reduce((count, row) => count + row._count._all, 0);
      const payments = entry.collections.reduce((count, row) => count + row._count._all, 0);
      const gross = sum(entry.sales.map(row => row._sum.totalAmount));
      const collected = sum(entry.collections.map(row => row._sum.amount));
      const recordedSales = sales > 0 && !active.some(row => row.taskType.kind === "SALES");
      const recordedCollections = payments > 0 && !active.some(row => row.taskType.kind === "COLLECTIONS");
      const tasks = entry.assignments.map(row => {
        const sources = row.taskType.kind === "SALES" ? sales : row.taskType.kind === "COLLECTIONS" ? payments : null;
        return { content: <div key={row.id} className="space-y-0.5">
          <p className="font-medium">{row.taskType.name}{row.cancelledAt ? " · Cancelled" : ""}</p>
          {sources !== null && <p className="text-muted-foreground">{sources} recorded {row.taskType.kind === "SALES" ? "sales" : "posted collections"}</p>}
        </div> };
      });
      const source = entry.commission;
      const unresolved = source ? source._count._all - source._count.amount : 0;
      const attendance = describeEmployeeAttendance(entry.day, employee, Boolean(sales || payments || active.length),
        entry.attendance?.resetAt ? undefined : entry.attendance?.status);
      return { gross, collected, attendance,
        row: { id: entry.day, ...(tab === "activity" && { href: href(tab, { report: entry.day }) }), cells: {
          day: tab === "activity" ? <Link href={href(tab, { report: entry.day })} scroll={false}
            className="whitespace-nowrap font-semibold underline-offset-2 hover:underline focus-visible:rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{entry.day} · {weekday.format(new Date(entry.day))}</Link>
            : <details className="space-y-1"><summary className="cursor-pointer font-semibold">{entry.day} · {weekday.format(new Date(entry.day))}</summary>
            {entry.attendance?.notes && !entry.attendance.resetAt && <p>{entry.attendance.notes}</p>}
            <Link className="text-primary hover:underline" href={"/employees/assignments?" + new URLSearchParams({ day: entry.day, employee: id })}>Open daily workspace</Link>
          </details>,
          attendance: <><span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${attendance.label === "Present" ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300" : attendance.label === "Absent" ? "bg-rose-500/10 text-rose-700 dark:text-rose-300" : attendance.label === "In progress" ? "bg-sky-500/10 text-sky-700 dark:text-sky-300" : "bg-muted text-muted-foreground"}`}>{attendance.label}</span><p className="text-xs text-muted-foreground">{attendance.manual ? "Manual override" : "Automatic"}</p>
            {attendance.conflict && <p className="text-amber-700 dark:text-amber-300">Activity requires review</p>}</>,
          tasks: <div className="space-y-1">{tasks.map(task => task.content)}
            {!tasks.length && !recordedSales && !recordedCollections && "No activity"}
            {(recordedSales || recordedCollections) && <p className="text-muted-foreground">
              Recorded activity · {[recordedSales && "Sales", recordedCollections && "Collections"].filter(Boolean).join(", ")}
            </p>}
          </div>,
          paid: balance ? format(balance.paid) : "—",
          balance: balance ? balance.unpaid.lt(0) ? "Credit " + format(balance.unpaid.abs()) : format(balance.unpaid) : "—",
          sales: <>{format(gross)}<p className="text-muted-foreground">{sales} sales</p></>,
          collections: <>{format(collected)}<p className="text-muted-foreground">{payments} posted</p></>,
          commission: <>
            {tab === "activity" ? <>
              {balance ? format(balance.earned) : "—"}
              {!!balance?.unresolved && <p className="text-amber-700 dark:text-amber-300">{balance.unresolved} unresolved</p>}
            </> : source ? <>
              {source._sum.amount ? <>Sales earned {format(source._sum.amount)}</> : "Sales commission incomplete"}
              {unresolved > 0 && <p className="text-amber-700 dark:text-amber-300">{unresolved} unresolved sale {unresolved === 1 ? "item" : "items"}</p>}
            </> : "No posted sales commission"}
            {tab !== "activity" && entry.collectionCommission && <p>Collections earned {format(entry.collectionCommission)}</p>}
            {tab !== "activity" && entry.driver?.amount && <p>Driver earned {format(entry.driver.amount)}</p>}
          </>,
        } } satisfies DataTableRow };
    });
    columns = tab === "activity" ? [
      { key: "day", header: "Date" }, { key: "tasks", header: "Assigned tasks / actual duties" }, { key: "attendance", header: "Attendance" },
      { key: "commission", header: "Total commission" }, { key: "paid", header: "Paid / settled" }, { key: "balance", header: "Remaining balance" },
    ] : [{ key: "day", header: "Date" }, { key: "tasks", header: "Assigned duties / activity" }, { key: "sales", header: "Gross sales", align: "right" },
      { key: "collections", header: "Posted collections", align: "right" }, { key: "commission", header: "Commission" }];
    rows = prepared.map(day => day.row);
    const monthBalances = commissionDays.filter(row => row.businessDate >= month.start && row.businessDate < month.end);
    const monthEvents = settlementEvents.filter(item => item.payment.kind === "MANUAL");
    const assumptionEvents = settlementEvents.filter(item => item.payment.kind === "AUTOMATIC" || item.payment.kind === "REVERSE_ASSUMPTION");
    const metrics = [
      ["Attendance", `${prepared.filter(day => day.attendance.label === "Present").length} present · ${prepared.filter(day => day.attendance.label === "Absent").length} absent`],
      ["Known earnings", format(sum(monthBalances.map(day => day.earned)))],
      ["Confirmed payments", format(sum(monthEvents.map(row => row.amount)))],
      ["Assumed settlement", format(sum(assumptionEvents.map(row => row.amount)))],
      ["Remaining payable", format(sum(monthBalances.filter(day => day.unpaid.gt(0)).map(day => day.unpaid)))],
    ];
    const secondaryMetrics = [
      ["Outstanding across all months", format(sum(commissionDays.filter(day => day.unpaid.gt(0)).map(day => day.unpaid)))],
      ["Available carry-forward credit", format(sum(commissionDays.filter(day => day.unpaid.lt(0)).map(day => day.unpaid.abs())))],
      ["Unresolved items · month", String(monthBalances.reduce((total, day) => total + (day.businessDate >= month.start && day.businessDate < month.end ? day.unresolved : 0), 0))],
    ];
    summary = <>
      <section className="space-y-2 rounded-xl border bg-card p-3">
        <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-5">{metrics.map(([label, value]) => <div key={label} className="min-w-0 rounded-lg bg-muted/40 p-2">
          <dt className="text-xs text-muted-foreground">{label}</dt><dd className="text-sm font-semibold tabular-nums">{value}</dd>
        </div>)}</dl>
        <details className="text-xs">
          <summary className="cursor-pointer font-medium text-muted-foreground">More monthly details</summary>
          <dl className="mt-2 grid gap-2 sm:grid-cols-3">{secondaryMetrics.map(([label, value]) => <div key={label} className="rounded-lg bg-muted/30 p-2">
            <dt className="text-muted-foreground">{label}</dt><dd className="font-semibold tabular-nums">{value}</dd>
          </div>)}</dl>
        </details>
      </section>
      {tab === "commissions" && <section className="space-y-2 rounded-xl border bg-card p-3 text-sm">
        <h3 className="font-semibold">Recorded commission activity</h3>
        <p className="text-xs text-muted-foreground">Earnings, confirmed payments and settlement assumptions are shown separately. An assumption does not confirm cash payment.</p>
        <details>
          <summary className="cursor-pointer font-medium">Historical assignment-rate audit</summary>
          {history.length ? <ul className="mt-2 space-y-1 text-xs">{history.map(event => {
            const before = event.beforeData as { rate?: string; day?: string } | null;
            const after = event.afterData as { rate?: string; day?: string } | null;
            return <li key={event.id}>{after?.day?.slice(0, 10)} · {titleCase(event.action)} · {before?.rate ?? "—"} → {after?.rate ?? "—"}% · {event.user.username} · {event.createdAt.toISOString()}{event.reason ? " · " + event.reason : ""}</li>;
          })}</ul> : <p className="text-xs text-muted-foreground">No assignment changes this month.</p>}
        </details>
      </section>}
      {attendanceHistory.length > 0 && <details className="rounded-xl border bg-card p-3 text-xs">
        <summary className="cursor-pointer font-medium">Attendance history</summary>
        {attendanceHistory.map(event => {
          const before = event.beforeData as { status?: keyof typeof attendanceLabels } | null;
          const after = event.afterData as { status?: keyof typeof attendanceLabels; day?: string } | null;
          return <p key={event.id}>{after?.day?.slice(0, 10)} · {before?.status ? attendanceLabels[before.status] : "Not recorded"} → {after?.status && attendanceLabels[after.status]} · {event.user.username} · {event.createdAt.toISOString()}</p>;
        })}
      </details>}
    </>;
  }
  return <>
    <section className="space-y-3 rounded-xl border bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary"><UserRound className="size-5" /></span>
          <div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><h2 className="wrap-anywhere text-lg font-semibold">{employee.fullName}</h2>
            <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${status === "Active" ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300" : "bg-muted text-muted-foreground"}`}>{status}</span></div>
            <p className="wrap-anywhere text-xs text-muted-foreground">Joined {dateLabel(employee.joiningDate)}{employee.resignationDate ? " · Left " + dateLabel(employee.resignationDate) : ""}</p></div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link className={buttonVariants({ size: "sm", variant: "outline" })} href={path + "/edit?" + new URLSearchParams({ back })}>Edit Employee</Link>
          <HeaderBackLink href={back}>Employees directory</HeaderBackLink>
        </div>
      </div>
    </section>
    <nav aria-label="Employee details" className="flex flex-wrap gap-2 border-b pb-2">{tabs.map(([key, label]) =>
      <Link key={key} href={href(key)} aria-current={tab === key ? "page" : undefined}
        className={tab === key ? "rounded-md bg-primary/10 px-2.5 py-1.5 text-xs font-medium text-primary" : "rounded-md px-2.5 py-1.5 text-xs text-muted-foreground hover:text-primary"}>{label}</Link>)}</nav>
    {tab !== "personal" && <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-card p-3">
      <form action={path} className="flex flex-wrap items-center gap-2">
        <input type="hidden" name="tab" value={tab} /><input type="hidden" name="back" value={back} />
        <input type="month" name="month" aria-label="Activity month" defaultValue={month.month} max={collectionDay().slice(0, 7)} className="h-9 rounded-lg border bg-background px-2 text-sm" />
        <Button size="sm" variant="outline" type="submit">Show month</Button>
      </form>
      <ExportLinks scope={tab} filters={{ id, month: month.month }} />
      {tab === "commissions" && <><ExportLinks scope="commission-ledger" filters={{ id, month: month.month }} label="Export detailed ledger" />
        <ExportLinks scope="commission-payments" filters={{ id, month: month.month }} label="Export payments" /></>}
    </div>}
    {summary}
    {tab === "activity" && typeof input.report === "string" && month.days.includes(input.report) &&
      <DailyCommissionDialog day={input.report} closeHref={href(tab)}>
        <DailyCommissionEvidence employeeId={id} day={input.report} />
      </DailyCommissionDialog>}
    {columns.length > 0 && <DataTable columns={columns} rows={rows}
      page={window?.page ?? 1} pageSize={window?.pageSize ?? (rows.length || 1)} totalRows={window?.totalRows} hidePagination={!window}
      pageHref={next => href(tab, { page: String(next), size: String(window?.pageSize ?? 25) })}
      pageSizeHref={window ? size => href(tab, { page: "1", size: String(size) }) : undefined} />}
  </>;
}
