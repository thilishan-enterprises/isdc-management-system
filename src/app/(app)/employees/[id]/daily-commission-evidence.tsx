import { Prisma } from "@/generated/prisma/client";
import { describeEmployeeAttendance, employeeDay } from "@/lib/employee-dates";
import { prisma } from "@/lib/prisma";
import { AdjustmentForm } from "../commissions/adjustment-form";
import { EmployeeForm, TextField } from "../forms";
import { changeSettlementPolicy } from "../commissions/payment-actions";
import { collectionDate, collectionDay, collectionDayMs } from "@/lib/collection-money";
import { CommissionPaymentForm } from "../commissions/payment-form";
import { formatSettlementMoney } from "@/lib/financial-settlement-format";
import { DisclosureSummary } from "@/components/common/disclosure-summary";

const format = (amount: Prisma.Decimal) => formatSettlementMoney(amount.toFixed(2));
const businessDateLabel = (day: string) => new Intl.DateTimeFormat("en-LK", { dateStyle: "medium", timeZone: "Asia/Colombo" }).format(new Date(day + "T00:00:00+05:30"));

export async function DailyCommissionEvidence({ employeeId, day }: { employeeId: string; day: string }) {
  const date = employeeDay(day);
  if (!date) return null;
  const nextDay = new Date(+date + collectionDayMs);
  const localDay = collectionDate(day)!;
  const [sales, collections, driver, adjustments, payments, policy, employee, salesCount, collectionsCount] = await Promise.all([
    prisma.employeeCommissionSource.findMany({ where: { employeeId, businessDate: date },
      orderBy: { saleItemId: "asc" }, select: {
        id: true, productName: true, brandName: true, quantity: true, unitCommission: true, amount: true,
        saleItem: { select: { sale: { select: { billNumber: true, status: true } }, saleIdentity: { select: { originalBillNumber: true } } } },
      } }),
    prisma.employeeCollectionCommission.findMany({ where: { employeeId, businessDate: date },
      orderBy: [{ postedAt: "asc" }, { batchId: "asc" }] }),
    prisma.employeeDriverDay.findUnique({ where: { employeeId_day: { employeeId, day: date } },
      select: { assigned: true, amount: true, source: true } }),
    prisma.employeeCommissionAdjustment.findMany({ where: { employeeId, businessDate: date },
      orderBy: { revision: "desc" }, select: {
        id: true, postedAt: true, sourceType: true, sourceId: true, priorAmount: true,
        revision: true, amount: true, difference: true, reason: true,
      } }),
    prisma.employeeCommissionPaymentAllocation.findMany({ where: { businessDate: date, payment: { employeeId } },
      orderBy: [{ payment: { postedAt: "asc" } }, { paymentId: "asc" }], select: {
        paymentId: true, amount: true, payment: { select: { kind: true, actualDay: true, postedAt: true, reason: true } },
      } }),
    prisma.employeeCommissionDayPolicy.findUnique({ where: { employeeId_businessDate: { employeeId, businessDate: date } },
      select: { state: true } }),
    prisma.employee.findUnique({ where: { id: employeeId }, select: {
      fullName: true, joiningDate: true, resignationDate: true, employmentPeriods: true,
      attendance: { where: { day: date, resetAt: null }, select: { status: true } },
      assignments: { where: { day: date, cancelledAt: null }, select: { taskType: { select: { name: true, kind: true } } } },
    } }),
    prisma.sale.count({ where: { salesEmployeeId: employeeId, saleDate: { gte: date, lt: nextDay } } }),
    prisma.payment.count({ where: { collectedById: employeeId, status: "POSTED",
      paymentDate: { gte: localDay, lt: new Date(+localDay + collectionDayMs) } } }),
  ]);
  const duties = employee?.assignments.map(row => row.taskType.name) ?? [];
  if (salesCount && !employee?.assignments.some(row => row.taskType.kind === "SALES")) duties.push("Sales");
  if (collectionsCount && !employee?.assignments.some(row => row.taskType.kind === "COLLECTIONS")) duties.push("Collections");
  const attendance = employee && describeEmployeeAttendance(day, employee, duties.length > 0, employee.attendance[0]?.status);
  const corrected = (type: string, id: string, original: Prisma.Decimal | null) => {
    const latest = adjustments.find(row => row.sourceType === type && row.sourceId === id);
    return { amount: latest?.amount ?? original, revision: latest?.revision ?? 0 };
  };
  const driverId = employeeId + ":" + day;
  const amounts = [...sales.map(sale => corrected("SALES", sale.id, sale.amount).amount),
    ...collections.map(group => corrected("COLLECTIONS", group.batchId, group.amount).amount),
    corrected("DRIVER", driverId, driver?.amount ?? null).amount];
  const total = amounts.reduce<Prisma.Decimal>((sum, amount) => sum.plus(amount ?? 0), new Prisma.Decimal(0));
  const unresolved = sales.filter(sale => corrected("SALES", sale.id, sale.amount).amount === null).length;
  const paid = payments.reduce((sum, entry) => sum.plus(entry.amount), new Prisma.Decimal(0));
  const remaining = total.minus(paid);
  const confirmed = payments.filter(entry => entry.payment.kind === "MANUAL")
    .reduce((sum, entry) => sum.plus(entry.amount), new Prisma.Decimal(0));
  const assumed = payments.filter(entry => entry.payment.kind === "AUTOMATIC" || entry.payment.kind === "REVERSE_ASSUMPTION")
    .reduce((sum, entry) => sum.plus(entry.amount), new Prisma.Decimal(0));
  const creditApplied = payments.filter(entry => entry.payment.kind === "CREDIT")
    .reduce((sum, entry) => sum.plus(entry.amount), new Prisma.Decimal(0));
  const correctionForm = (type: string, id: string, original: Prisma.Decimal | null) => {
    const current = corrected(type, id, original);
    return <AdjustmentForm key={current.revision} id={id} type={type} revision={current.revision} amount={current.amount?.toFixed(2) ?? ""} />;
  };
  return <div className="space-y-3">
    <header className="flex flex-wrap items-start justify-between gap-3 rounded-xl border bg-card p-3">
      <div className="min-w-0"><h2 className="wrap-anywhere text-base font-semibold">{employee?.fullName ?? "Employee commission"}</h2>
        <p className="text-sm text-muted-foreground">Business date · {businessDateLabel(day)}</p>
        {duties.length > 0 && <p className="mt-1 text-sm">Duties · {[...new Set(duties)].join(", ")}</p>}</div>
      {attendance && <div className="text-right"><span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-medium ${attendance.label === "Present" ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300" : attendance.label === "Absent" ? "bg-rose-500/10 text-rose-700 dark:text-rose-300" : "bg-muted text-muted-foreground"}`}>{attendance.label}</span>
        <p className="mt-1 text-xs text-muted-foreground">{attendance.manual ? "Manual override" : "Automatic attendance"}</p>
        {attendance.conflict && <p className="text-xs text-amber-700 dark:text-amber-300">Activity requires review</p>}</div>}
    </header>
    <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-5">
      {[["Known earned", format(total)], ["Confirmed payments", format(confirmed)], ["Assumed settlement", format(assumed)],
        ["Credit applied", format(creditApplied)], ["Remaining payable", format(remaining.gt(0) ? remaining : new Prisma.Decimal(0))]]
        .map(([label, value]) => <div key={label} className="rounded-lg border bg-card p-3"><dt className="text-xs text-muted-foreground">{label}</dt><dd className="mt-1 text-sm font-semibold tabular-nums">{value}</dd></div>)}
      {remaining.lt(0) && <div className="rounded-lg border bg-primary/5 p-3"><dt className="text-xs text-muted-foreground">Available carry-forward credit</dt><dd className="mt-1 text-sm font-semibold tabular-nums">{format(remaining.abs())}</dd></div>}
    </dl>
    {unresolved > 0 && <p className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-2 text-sm text-amber-800 dark:text-amber-300">{unresolved} unresolved sale {unresolved === 1 ? "item" : "items"}; this total is incomplete.</p>}
    {payments.length > 0 && <section className="space-y-2 rounded-xl border bg-card p-3">
      <h3 className="text-sm font-semibold">Payment and settlement history</h3>
      <ul className="divide-y text-sm">{payments.map((entry, index) => <li key={entry.paymentId + ":" + index} className="flex flex-wrap items-center justify-between gap-2 py-2">
        <span className="min-w-0">{entry.payment.kind === "MANUAL" ? "Confirmed payment" : entry.payment.kind === "AUTOMATIC" ? "Settlement assumed" : entry.payment.kind === "CREDIT" ? "Credit application" : "Assumption reversal"}
          <span className="ml-2 text-xs text-muted-foreground">{entry.payment.actualDay ? businessDateLabel(entry.payment.actualDay.toISOString().slice(0, 10)) : "System record"}</span></span>
        <span className="shrink-0 font-medium tabular-nums">{format(entry.amount)}</span>
      </li>)}</ul>
    </section>}
    {(policy?.state === "UNPAID" || policy?.state === "REVERSED") && <p className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-2 text-sm">Automatic settlement is blocked for this date.</p>}
    {policy?.state === "UNPAID" && <details className="group rounded-lg border bg-card p-3">
      <DisclosureSummary className="text-sm font-medium">Restore automatic review</DisclosureSummary>
      <EmployeeForm save={changeSettlementPolicy} label="Restore automatic review" trackDraft
        confirm="Allow the next settlement run to review this date under the automatic policy?">
        <input type="hidden" name="employeeId" value={employeeId} />
        <input type="hidden" name="day" value={day} />
        <input type="hidden" name="restore" value="1" />
        <TextField name="reason" label="Reason" maxLength={500} required />
      </EmployeeForm>
    </details>}
    {policy?.state !== "UNPAID" && policy?.state !== "REVERSED" && <details className="group rounded-lg border bg-card p-3">
      <DisclosureSummary className="text-sm font-medium">{policy?.state === "ASSUMED" ? "Reverse the settlement assumption" : "Mark not paid automatically"}</DisclosureSummary>
      <EmployeeForm save={changeSettlementPolicy} label="Save settlement exception" trackDraft
        confirm="Prevent automatic settlement for this date and reverse any existing assumption? Confirmed payments are preserved.">
        <input type="hidden" name="employeeId" value={employeeId} />
        <input type="hidden" name="day" value={day} />
        <TextField name="reason" label="Reason" maxLength={500} required />
      </EmployeeForm>
    </details>}
    {sales.length > 0 && <section className="space-y-2 rounded-xl border bg-card p-3">
      <h3 className="flex items-center justify-between text-sm font-semibold">Sales <span className="tabular-nums">{format(sales.reduce((sum, row) => sum.plus(corrected("SALES", row.id, row.amount).amount ?? 0), new Prisma.Decimal(0)))}</span></h3>
      {sales.map(sale => <details key={sale.id} className="group rounded-lg border p-2">
        <DisclosureSummary className="text-sm">{sale.productName}{sale.brandName ? " · " + sale.brandName : ""} · {sale.amount ? format(corrected("SALES", sale.id, sale.amount).amount ?? new Prisma.Decimal(0)) : "Unresolved"}</DisclosureSummary>
        <div className="space-y-2 pt-2 text-sm"><p>Bill {sale.saleItem.sale?.billNumber ?? sale.saleItem.saleIdentity.originalBillNumber ?? "Archived sale"}{sale.saleItem.sale ? ` · ${sale.saleItem.sale.status.toLowerCase().replace("_", " ")}` : " · deleted sale"}</p>
        <p>{sale.quantity} units · {sale.unitCommission ? format(sale.unitCommission) + " per unit" : "Commission unknown"}</p>
        {correctionForm("SALES", sale.id, sale.amount)}</div>
      </details>)}
    </section>}
    {collections.length > 0 && <section className="space-y-2 rounded-xl border bg-card p-3">
      <h3 className="flex items-center justify-between text-sm font-semibold">Collections <span className="tabular-nums">{format(collections.reduce((sum, row) => sum.plus(corrected("COLLECTIONS", row.batchId, row.amount).amount ?? 0), new Prisma.Decimal(0)))}</span></h3>
      {collections.map(group => <details key={group.batchId} className="group rounded-lg border p-2">
        <DisclosureSummary className="text-sm">{format(corrected("COLLECTIONS", group.batchId, group.amount).amount ?? new Prisma.Decimal(0))} commission</DisclosureSummary>
        <div className="space-y-2 pt-2 text-sm"><p className="wrap-anywhere">Reference {group.batchId}</p>
        <p>Gross {format(group.gross)} · Entry expenses {format(group.entryExpenses)} · Shared expenses {format(group.sharedExpense)}</p>
        <p>Net {format(group.net)} · Rate {group.rate.toFixed(2)}%</p>
        {correctionForm("COLLECTIONS", group.batchId, group.amount)}</div>
      </details>)}
    </section>}
    {driver?.assigned && driver.amount && <section className="rounded-xl border bg-card p-3">
      <h3 className="flex items-center justify-between text-sm font-semibold">Driver <span className="tabular-nums">{format(corrected("DRIVER", driverId, driver.amount).amount ?? new Prisma.Decimal(0))}</span></h3><p className="mt-2 text-sm text-muted-foreground">{driver.source.toLowerCase()} assignment</p>
      {correctionForm("DRIVER", driverId, driver.amount)}
    </section>}
    {adjustments.length > 0 && <details className="group rounded-xl border bg-card p-3">
      <DisclosureSummary className="text-sm font-semibold">Commission corrections</DisclosureSummary>
      <ul className="mt-2 space-y-1">{adjustments.map(item => <li key={item.id} className="wrap-anywhere">
        {item.sourceType.toLowerCase()} · {item.priorAmount ? format(item.priorAmount) : "Unknown"} to {format(item.amount)}
        {" · "}{item.reason} · {item.postedAt.toISOString()}
      </li>)}</ul>
    </details>}
    {remaining.gt(0) && <CommissionPaymentForm employeeId={employeeId} today={collectionDay()} targetDay={day} outstanding={remaining.toFixed(2)} />}
  </div>;
}
