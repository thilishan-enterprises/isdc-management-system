import { Suspense } from "react";
import { connection } from "next/server";
import { requireUser } from "@/lib/auth-guards";
import { collectionDay } from "@/lib/collection-money";
import { employeeDay } from "@/lib/employee-dates";
import { prisma } from "@/lib/prisma";
import { DailyCommissionEvidence } from "../../employees/[id]/daily-commission-evidence";
import { commissionBalances, decimalCents } from "@/lib/employee-commission-balances";
import { dateText } from "@/lib/employee-dates";
import { EmployeeForm } from "../../employees/forms";
import { catchUpCommissionSettlements } from "../../employees/commissions/payment-actions";
import { directoryLinks, directoryWindow } from "@/lib/directory-pagination";
import { DataTable } from "@/components/common/data-table";
import { DataTableToolbar } from "@/components/common/data-table-toolbar";
import { DirectoryContent } from "@/components/layout/page-workspace";
import Link from "next/link";
import { CommissionFilters } from "./commission-filters";
import { formatSettlementMoney } from "@/lib/financial-settlement-format";
import { HeaderBackLink } from "@/components/common/header-back-link";
import { buttonVariants } from "@/components/ui/button";
import { CommissionPaymentForm } from "../../employees/commissions/payment-form";

type Props = { searchParams: Promise<{ employee?: string; day?: string; page?: string; size?: string; status?: string; q?: string }> };

export default function EmployeeCommissionsPage(props: Props) {
  return <Suspense fallback={<p role="status">Loading employee commissions…</p>}><CommissionReport {...props} /></Suspense>;
}

async function CommissionReport({ searchParams }: Props) {
  await connection();
  const { user } = await requireUser();
  const params = await searchParams;
  const today = collectionDay();
  const day = typeof params.day === "string" && employeeDay(params.day) && params.day <= today ? params.day : today;
  const query = (params.q ?? "").trim().toLocaleLowerCase();
  const allowedStatuses = ["OUTSTANDING", "PARTIAL", "CONFIRMED", "ASSUMED", "INCOMPLETE", "EXCEPTION"];
  const statusFilter = allowedStatuses.includes(params.status ?? "") ? params.status! : "";
  const staff = await prisma.employee.findMany({ select: { id: true, fullName: true }, orderBy: [{ fullName: "asc" }, { id: "asc" }] });
  const employee = staff.find(item => item.id === params.employee);
  const balances = employee ? await commissionBalances(employee.id) : [];
  const businessDate = employeeDay(day)!;
  const matches = staff.filter(item => !query || item.fullName.toLocaleLowerCase().includes(query));
  const ids = employee ? [] : matches.map(item => item.id);
  const [daily, payments, policies, adjustmentDays, duties] = employee ? [[], [], [], [], []] as const : await Promise.all([
    Promise.all(ids.map(async id => [id, (await commissionBalances(id)).find(row => +row.businessDate === +businessDate)] as const)),
    prisma.employeeCommissionPaymentAllocation.findMany({ where: { businessDate, payment: { employeeId: { in: ids } } },
      select: { amount: true, payment: { select: { employeeId: true, kind: true } } } }),
    prisma.employeeCommissionDayPolicy.findMany({ where: { employeeId: { in: ids }, businessDate }, select: { employeeId: true, state: true } }),
    prisma.employeeCommissionAdjustment.findMany({ where: { employeeId: { in: ids }, businessDate }, select: { employeeId: true } }),
    prisma.employeeAssignment.findMany({ where: { employeeId: { in: ids }, day: businessDate, cancelledAt: null }, select: {
      employeeId: true, taskType: { select: { name: true } },
    } }),
  ]);
  const summaries = matches.map(item => {
    const balance = daily.find(([id]) => id === item.id)?.[1];
    const entries = payments.filter(row => row.payment.employeeId === item.id);
    const state = policies.find(policy => policy.employeeId === item.id)?.state;
    const hasAdjustment = adjustmentDays.some(row => row.employeeId === item.id);
    const status = balance?.unresolved ? "INCOMPLETE"
      : state === "UNPAID" || state === "REVERSED" ? "EXCEPTION"
        : balance?.unpaid.gt(0) ? balance.paid.gt(0) ? "PARTIAL" : "OUTSTANDING"
          : state === "ASSUMED" ? "ASSUMED" : entries.some(row => row.payment.kind === "MANUAL") ? "CONFIRMED"
            : entries.some(row => row.payment.kind === "CREDIT") ? "CONFIRMED" : "";
    return { item, balance, entries, hasAdjustment, status };
  }).filter(row => !statusFilter || row.status === statusFilter);
  const window = directoryWindow(params, summaries.length);
  const visible = summaries.slice(window.skip, window.skip + window.take);
  return <DirectoryContent enabled={!employee}>
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-2">
        <div><h2 className="text-base font-semibold">Daily commission overview</h2><p className="text-sm text-muted-foreground">Review posted earnings, confirmed payments and settlement assumptions for a business date.</p></div>
        <div className="flex flex-wrap items-center gap-2">
          {user.role === "ADMIN" && <Link className={buttonVariants({ size: "sm", variant: "outline" })} href="/employees/commissions/settings">Commission settings</Link>}
          <Link className={buttonVariants({ size: "sm", variant: "outline" })} href="/sales/product-commissions">Product commissions</Link>
          {employee && <HeaderBackLink href={"/sales/employee-commissions?day=" + day}>Daily overview</HeaderBackLink>}
        </div>
      </div>
    </header>
    {user.role === "ADMIN" && <EmployeeForm save={catchUpCommissionSettlements} label="Run settlement catch-up"
      confirm="Review up to 30 eligible elapsed employee days using the configured activation date.">
      <p className="text-sm text-muted-foreground">Catch-up records policy assumptions about eligible daily commissions.</p>
    </EmployeeForm>}
    <CommissionFilters employees={staff.map(item => ({ value: item.id, label: item.fullName }))} employeeId={employee?.id ?? ""} day={day} today={today} status={statusFilter} query={params.q ?? ""} />
    {employee && <>
      <DailyCommissionEvidence employeeId={employee.id} day={day} />
      {balances.some(row => row.unpaid.gt(0)) && <CommissionPaymentForm employeeId={employee.id} today={today} />}
      <details className="group rounded-lg border bg-card p-3" open>
        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 font-medium [&::-webkit-details-marker]:hidden">Outstanding balances and credits <span aria-hidden="true" className="text-muted-foreground">⌄</span></summary>
        <ul className="space-y-1 pt-2 text-sm">{balances.filter(row => !row.unpaid.isZero() || row.unresolved > 0).map(row =>
          <li key={dateText(row.businessDate)}>{dateText(row.businessDate)} · {row.unpaid.lt(0) ? "Credit" : "Outstanding"} {formatSettlementMoney(row.unpaid.abs().toFixed(2))}
            {row.unresolved > 0 && " · Includes unresolved commission sources"}</li>)}</ul>
      </details>
    </>}
    {!employee && <>
      <DataTableToolbar standalone searchPlaceholder="Search employee name" filters={[{ name: "status", label: "Settlement status", value: statusFilter, options: [
        { value: "OUTSTANDING", label: "Outstanding" }, { value: "PARTIAL", label: "Partially settled" }, { value: "CONFIRMED", label: "Confirmed paid" },
        { value: "ASSUMED", label: "Assumed settled" }, { value: "INCOMPLETE", label: "Incomplete" }, { value: "EXCEPTION", label: "Manual exception" },
      ]}]} />
      <DataTable {...window} {...directoryLinks("/sales/employee-commissions", { ...params, day, status: statusFilter, q: params.q })} fillHeight
      columns={[{ key: "employee", header: "Employee" }, { key: "duties", header: "Assigned tasks" },
        { key: "earned", header: "Known commission" }, { key: "unresolved", header: "Unresolved" },
        { key: "paid", header: "Confirmed" }, { key: "assumed", header: "Assumed" },
        { key: "outstanding", header: "Outstanding" }, { key: "status", header: "Settlement status" }]}
      rows={visible.map(({ item, balance, entries, hasAdjustment }) => {
        const confirmed = entries.filter(row => row.payment.kind === "MANUAL")
          .reduce<bigint>((sum, row) => sum + BigInt(row.amount.toFixed(2).replace(".", "")), BigInt(0));
        const assumed = entries.filter(row => row.payment.kind === "AUTOMATIC" || row.payment.kind === "REVERSE_ASSUMPTION")
          .reduce<bigint>((sum, row) => sum + BigInt(row.amount.toFixed(2).replace(".", "")), BigInt(0));
        const policy = policies.find(row => row.employeeId === item.id)?.state;
        const status = balance?.unresolved ? "Incomplete"
          : policy === "UNPAID" || policy === "REVERSED" ? "Manual exception"
            : balance?.unpaid.gt(0) ? hasAdjustment ? "Outstanding adjustment" : balance.paid.gt(0) ? "Partially settled" : "Outstanding"
              : policy === "ASSUMED" ? "Assumed settled" : entries.some(row => row.payment.kind === "MANUAL") ? "Confirmed paid"
                : entries.some(row => row.payment.kind === "CREDIT") ? "Credit applied" : balance?.earned.gt(0) ? "Settled" : "No earnings";
        const href = "/sales/employee-commissions?" + new URLSearchParams({ employee: item.id, day, ...(params.status ? { status: params.status } : {}), ...(params.q ? { q: params.q } : {}) });
        return { id: item.id, href, cells: {
          employee: <Link href={href} className="font-medium hover:underline">{item.fullName}</Link>,
          duties: duties.filter(row => row.employeeId === item.id).map(row => row.taskType.name).join(", ") || "—",
          earned: balance ? formatSettlementMoney(balance.earned.toFixed(2)) : "—", unresolved: balance?.unresolved || "—",
          paid: confirmed ? formatSettlementMoney(decimalCents(confirmed)) : "—", assumed: assumed ? formatSettlementMoney(decimalCents(assumed)) : "—",
          outstanding: balance?.unpaid.gt(0) ? formatSettlementMoney(balance.unpaid.toFixed(2)) : "—",
          status: <span className={`inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${status === "Outstanding" || status === "Outstanding adjustment" || status === "Manual exception" || status === "Incomplete" ? "bg-amber-500/10 text-amber-800 dark:text-amber-300" : status === "Confirmed paid" || status === "Assumed settled" ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300" : "bg-muted text-muted-foreground"}`}>{status}</span>,
        } };
      })} />
    </>}
  </DirectoryContent>;
}
