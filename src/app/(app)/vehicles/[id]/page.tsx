import Link from "next/link";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Banknote, CalendarClock, CarFront, Fuel, History, Info as InfoIcon, Pencil, ReceiptText, Users, Wrench } from "lucide-react";
import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth-guards";
import { collectionDay } from "@/lib/collection-money";
import { formatSettlementMoney } from "@/lib/financial-settlement-format";
import { HeaderBackLink } from "@/components/common/header-back-link";
import { ModuleNavigation, type ModuleDestination } from "@/components/common/module-navigation";
import { AppMonthPicker } from "@/components/common/app-month-picker";
import { VehicleActionDialog } from "../vehicle-action-dialog";
import { StatCard } from "@/components/dashboard/stat-card";
import { Skeleton } from "@/components/ui/skeleton";
import { latestMaintenanceDate, vehicleMaintenanceStatus } from "@/lib/vehicle-management";

type Section = "drivers" | "sale-associations" | "maintenance" | "expenses" | "information";
type Params = { params: Promise<{ id: string }>; searchParams: Promise<{ month?: string; section?: string; back?: string }> };
const sections: readonly ModuleDestination[] = [["?section=drivers", "Driver History", Users], ["?section=sale-associations", "Sale Associations", ReceiptText], ["?section=maintenance", "Maintenance", Wrench], ["?section=expenses", "Expenses", Fuel], ["?section=information", "Information", InfoIcon]];
function monthBounds(month: string) { if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return null; const [year, m] = month.split("-").map(Number); return { start: new Date(Date.UTC(year, m - 1, 1)), end: new Date(Date.UTC(year, m, 1)) }; }
function d(value: Date | null) { return value?.toISOString().slice(0, 10) ?? null; }
function dateLabel(value: Date | null) { return value ? new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "2-digit", month: "short", year: "numeric" }).format(value) : "Not recorded"; }
function money(value: string) { return formatSettlementMoney(value); }

export default function VehicleDetails(props: Params) {
  return <Suspense fallback={<VehicleDetailsFallback />}><VehicleDetailsContent {...props} /></Suspense>;
}

async function VehicleDetailsContent({ params, searchParams }: Params) {
  await connection(); const session = await requireUser();
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const vehicle = await prisma.vehicle.findUnique({ where: { id } });
  if (!vehicle) notFound();
  const today = collectionDay();
  const section: Section = ["drivers", "sale-associations", "maintenance", "expenses", "information"].includes(query.section ?? "") ? query.section as Section : "drivers";
  const back = query.back && /^\/vehicles\/directory(?:\?|$)/.test(query.back) ? query.back : "/vehicles/directory";
  const month = query.month && monthBounds(query.month) ? query.month : today.slice(0, 7);
  const period = monthBounds(month)!;
  const [driverDays, maintenance, schedules, standalone, payments, batches, auditHistory] = await Promise.all([
    section === "drivers" ? prisma.vehicleDriverDay.findMany({ where: { vehicleId: id, day: { gte: period.start, lt: period.end } }, orderBy: [{ day: "desc" }, { employee: { fullName: "asc" } }], select: { id: true, day: true, isActive: true, removalReason: true, removedBy: { select: { username: true } }, employee: { select: { id: true, fullName: true } }, sources: { orderBy: { createdAt: "asc" }, select: { sourceType: true, isActive: true } } } }) : Promise.resolve([]),
    section === "maintenance" || section === "expenses" ? prisma.vehicleMaintenance.findMany({ where: { vehicleId: id, ...(section === "expenses" ? { maintenanceDate: { gte: period.start, lt: period.end } } : {}) }, orderBy: [{ maintenanceDate: "desc" }, { createdAt: "desc" }], select: { id: true, maintenanceDate: true, description: true, cost: true, scheduledNextDate: true, createdAt: true, actor: { select: { username: true } } } }) : Promise.resolve([]),
    section === "maintenance" ? prisma.vehicleMaintenanceSchedule.findMany({ where: { vehicleId: id }, orderBy: { createdAt: "desc" }, take: 20, select: { id: true, nextDate: true, reason: true, createdAt: true, actor: { select: { username: true } } } }) : Promise.resolve([]),
    section === "expenses" ? prisma.vehicleExpense.findMany({ where: { vehicleId: id, expenseDate: { gte: period.start, lt: period.end } }, orderBy: [{ expenseDate: "desc" }, { createdAt: "desc" }], select: { id: true, expenseDate: true, type: true, amount: true, description: true } }) : Promise.resolve([]),
    section === "expenses" ? prisma.payment.findMany({ where: { collectionExpenseVehicleId: id, paymentDate: { gte: period.start, lt: period.end }, collectionExpense: { gt: 0 } }, orderBy: [{ paymentDate: "desc" }, { createdAt: "desc" }], select: { id: true, collectionBatchId: true, paymentDate: true, collectionExpenseType: true, collectionExpense: true, expenseDescription: true } }) : Promise.resolve([]),
    section === "expenses" ? prisma.collectionBatch.findMany({ where: { sharedExpenseVehicleId: id, collectionDate: { gte: period.start, lt: period.end } }, orderBy: [{ collectionDate: "desc" }, { createdAt: "desc" }], select: { id: true, collectionDate: true, sharedExpenseType: true, commissionSource: { select: { sharedExpense: true, sharedDescription: true } } } }) : Promise.resolve([]),
    section === "information" ? prisma.auditLog.findMany({ where: { entityType: "Vehicle", entityId: id }, orderBy: { createdAt: "desc" }, take: 20, select: { id: true, action: true, reason: true, createdAt: true, user: { select: { username: true } } } }) : Promise.resolve([]),
  ]);
  const saleAssociationEvents = section === "sale-associations" ? await prisma.$queryRaw<{
    id: string; sequence: number; eventType: string; previousVehicleLabel: string | null; newVehicleLabel: string | null;
    newActive: boolean; newDriverLinkageState: string; saleDateAtEvent: Date; createdAt: Date; reason: string | null;
    driverSourceType: string | null; driverSourceId: string | null; vehicleDriverDayId: string | null; actorName: string;
    saleId: string; billNumber: string; saleStatus: string; customerName: string;
  }[]>`SELECT event.id,event.sequence,event."eventType"::text AS "eventType",event."previousVehicleLabel",event."newVehicleLabel",
      event."newActive",event."newDriverLinkageState"::text AS "newDriverLinkageState",event."saleDateAtEvent",event."createdAt",event.reason,
      event."driverSourceType",event."driverSourceId",event."vehicleDriverDayId",actor.username AS "actorName",
      sale.id AS "saleId",sale."billNumber",sale.status::text AS "saleStatus",coalesce(snapshot."fullName",customer."fullName") AS "customerName"
    FROM "SaleVehicleEvent" event JOIN "SaleVehicle" association ON association.id=event."saleVehicleId"
    JOIN "Sale" sale ON sale.id=association."saleId" JOIN "User" actor ON actor.id=event."actorId"
    JOIN "Customer" customer ON customer.id=sale."customerId" LEFT JOIN "SaleCustomerSnapshot" snapshot ON snapshot."saleId"=sale.id
    WHERE event."previousVehicleId"=${id} OR event."newVehicleId"=${id}
    ORDER BY event."createdAt" DESC,event.sequence DESC,event.id DESC` : [];
  const linkedDriverDayIds = [...new Set(saleAssociationEvents.flatMap(event => event.driverSourceType && event.driverSourceId && event.vehicleDriverDayId ? [event.vehicleDriverDayId] : []))];
  const linkedDriverDays = linkedDriverDayIds.length ? await prisma.vehicleDriverDay.findMany({ where: { id: { in: linkedDriverDayIds } }, select: { id: true, vehicleId: true, day: true } }) : [];
  const linkedDriverDaysById = new Map(linkedDriverDays.map(day => [day.id, day]));
  const newest = section === "maintenance" ? latestMaintenanceDate(vehicle.lastMaintenanceDate, maintenance.map(row => row.maintenanceDate)) : vehicle.lastMaintenanceDate;
  const maintenanceStatus = vehicleMaintenanceStatus(d(vehicle.nextMaintenanceDate), today);
  const entries = [
    ...standalone.map(row => ({ id: `expense-${row.id}`, date: row.expenseDate, type: row.type === "FUEL" ? "Fuel" : "Other vehicle expense", description: row.description, source: "Standalone vehicle expense", amount: row.amount.toFixed(2), href: null as string | null })),
    ...payments.map(row => ({ id: `payment-${row.id}`, date: row.paymentDate, type: row.collectionExpenseType === "FUEL" ? "Fuel" : row.collectionExpenseType === "OTHER" ? "Other vehicle expense" : "General collection expense", description: row.expenseDescription ?? "Collection expense", source: "Individual Collection expense", amount: row.collectionExpense?.toFixed(2) ?? "0.00", href: `/collections?view=payments&receipt=${encodeURIComponent(row.collectionBatchId)}` })),
    ...batches.flatMap(row => row.commissionSource && row.commissionSource.sharedExpense.gt(0) ? [{ id: `batch-${row.id}`, date: row.collectionDate, type: row.sharedExpenseType === "FUEL" ? "Fuel" : row.sharedExpenseType === "OTHER" ? "Other vehicle expense" : "General collection expense", description: row.commissionSource.sharedDescription ?? "Shared collection expense", source: "Batch Collection expense", amount: row.commissionSource.sharedExpense.toFixed(2), href: `/collections?view=payments&receipt=${encodeURIComponent(row.id)}` }] : []),
    ...maintenance.filter(row => row.maintenanceDate >= period.start && row.maintenanceDate < period.end).map(row => ({ id: `maintenance-${row.id}`, date: row.maintenanceDate, type: "Maintenance", description: row.description, source: "Maintenance record", amount: row.cost?.toFixed(2) ?? "Unknown", href: null })),
  ].sort((a, b) => +b.date - +a.date);
  const totals = entries.reduce((sum, row) => row.amount === "Unknown" ? sum : sum.plus(row.amount), new Prisma.Decimal(0));
  const expenseSum = (predicate: (row: (typeof entries)[number]) => boolean) => entries.reduce((sum, row) => !predicate(row) || row.amount === "Unknown" ? sum : sum.plus(row.amount), new Prisma.Decimal(0));
  const fuelTotal = expenseSum(row => row.type === "Fuel");
  const maintenanceTotal = expenseSum(row => row.type === "Maintenance");
  const otherTotal = expenseSum(row => row.type !== "Fuel" && row.type !== "Maintenance");
  const unknownMaintenanceCosts = entries.filter(row => row.type === "Maintenance" && row.amount === "Unknown").length;
  const data = { id: vehicle.id, name: vehicle.name, registrationNumber: vehicle.registrationNumber, vehicleType: vehicle.vehicleType, notes: vehicle.notes, version: vehicle.version, isActive: vehicle.isActive, currentOdometerKm: vehicle.currentOdometerKm, licenceExpiryDate: d(vehicle.licenceExpiryDate) ?? "", insuranceExpiryDate: d(vehicle.insuranceExpiryDate) ?? "", lastMaintenanceDate: d(newest) ?? "", nextMaintenanceDate: d(vehicle.nextMaintenanceDate) ?? "" };
  const badge = { OVERDUE: "Overdue", DUE_TODAY: "Due today", DUE_SOON: "Due soon", UP_TO_DATE: "Up to date", NOT_SCHEDULED: "Not scheduled" }[maintenanceStatus];
  const destinations: ModuleDestination[] = sections.map(([href, label, icon]) => [`/vehicles/${id}${href}${month ? `&month=${month}` : ""}&back=${encodeURIComponent(back)}`, label, icon]);
  const active = `/vehicles/${id}?section=${section}&month=${month}&back=${encodeURIComponent(back)}`;
  return <div className="space-y-4">
    <section aria-label="Vehicle identity and actions" className="flex min-w-0 flex-wrap items-center justify-between gap-3 rounded-xl border bg-card p-3">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="max-w-full truncate text-base font-semibold tracking-tight">{vehicle.name}</h2>
          <span className={`inline-flex h-6 items-center rounded-full px-2 text-[11px] font-medium ${vehicle.isActive ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300" : "bg-muted text-muted-foreground"}`}>{vehicle.isActive ? "Active" : "Inactive"}</span>
        </div>
        <p className="mt-0.5 text-xs text-muted-foreground">{vehicle.registrationNumber}{vehicle.vehicleType ? ` Â· ${vehicle.vehicleType}` : " Â· Type not specified"}</p>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <VehicleActionDialog vehicle={data} mode="maintenance"><Wrench className="size-3.5" />Record Maintenance</VehicleActionDialog>
        <VehicleActionDialog vehicle={data} mode="assign"><Users className="size-3.5" />Assign Driver</VehicleActionDialog>
        <VehicleActionDialog vehicle={data} mode="expense"><Fuel className="size-3.5" />Record Expense</VehicleActionDialog>
        <VehicleActionDialog vehicle={data} mode="edit"><Pencil className="size-3.5" />Edit Vehicle</VehicleActionDialog>
        <VehicleActionDialog vehicle={data} mode="status" quiet>{vehicle.isActive ? "Deactivate" : "Reactivate"}</VehicleActionDialog>
        <HeaderBackLink href={back}>Vehicle Directory</HeaderBackLink>
      </div>
    </section>
    <section className="grid gap-3 sm:grid-cols-3" aria-label="Vehicle summary">
      <Summary label="Last Maintenance" value={dateLabel(newest)} icon={<History className="size-4" />} />
      <Summary label="Next Maintenance" value={dateLabel(vehicle.nextMaintenanceDate)} icon={<CalendarClock className="size-4" />} />
      <Summary label="Maintenance Status" value={badge} icon={<Wrench className="size-4" />} status={maintenanceStatus} />
    </section>
    <ModuleNavigation label="Vehicle details" destinations={destinations} active={active} />
    {section === "sale-associations" && <section className="space-y-3 rounded-xl border bg-card p-3 sm:p-4"><div><h2 className="text-sm font-semibold">Sale Vehicle Association History</h2><p className="text-xs leading-5 text-muted-foreground">These events record which vehicle was associated with a sale. They are separate from driver-vehicle assignments, employee driver duty, earnings and trips.</p></div><div className="space-y-2">{saleAssociationEvents.map(event => { const linkedDay = event.vehicleDriverDayId ? linkedDriverDaysById.get(event.vehicleDriverDayId) : undefined; const eventVehicle = event.newVehicleLabel ?? event.previousVehicleLabel ?? "No vehicle label"; const state = event.saleStatus === "CANCELLED" || event.eventType === "SALE_CANCELLED" ? "Cancelled" : event.newActive ? "Active" : "Removed"; return <article key={event.id} className="grid min-w-0 gap-2 rounded-lg border border-border/70 p-3 text-xs sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]"><div className="min-w-0 space-y-1"><h3 className="font-semibold">{event.eventType.replaceAll("_", " ")} · sequence {event.sequence}</h3><p className="break-words">{eventVehicle}</p><p className="text-muted-foreground">{state} sale association · sale date {dateLabel(event.saleDateAtEvent)}</p><p className="break-words text-muted-foreground">Sale: <Link className="text-primary hover:underline" href={`/sales?q=${encodeURIComponent(event.billNumber)}&searchMode=bill`}>Bill {event.billNumber}</Link> · {event.customerName}</p></div><div className="min-w-0 space-y-1"><p className="text-muted-foreground">Recorded {dateLabel(event.createdAt)} by {event.actorName}</p><p className="break-words">Reason: {event.reason ?? "Not recorded"}</p><p className="break-words text-muted-foreground">Driver linkage state: {event.newDriverLinkageState.replaceAll("_", " ")}</p>{event.driverSourceType && event.driverSourceId && event.vehicleDriverDayId && linkedDay ? <Link className="inline-flex max-w-full break-all text-primary hover:underline" href={`/vehicles/${linkedDay.vehicleId}?section=drivers&month=${collectionDay(linkedDay.day).slice(0, 7)}`}>Open linked driver-day assignment · {event.id}</Link> : <span className="text-muted-foreground">No driver-day assignment linked by this event</span>}</div></article>; })}</div>{!saleAssociationEvents.length && <Empty>No sale vehicle association events for this vehicle.</Empty>}</section>}
    {section === "drivers" && <section className="space-y-3 rounded-xl border bg-card p-3 sm:p-4"><div className="flex flex-wrap items-center justify-between gap-2"><div><h2 className="text-sm font-semibold">Driver History</h2><p className="text-xs text-muted-foreground">Daily employee and vehicle assignments, not journey records.</p></div><AppMonthPicker value={month} label="Assignment month" /></div><Table headers={["Date", "Driver", "Duties / sources", "Assignment status"]}>{driverDays.map(row => { const displaySources = row.isActive ? row.sources.filter(source => source.isActive) : row.sources; return <tr key={row.id} className={`border-b last:border-0 ${row.isActive ? "" : "opacity-70"}`}><td className="py-2">{dateLabel(row.day)}</td><td>{session.user.role === "ADMIN" ? <Link className="text-primary hover:underline" href={`/employees/${row.employee.id}`}>{row.employee.fullName}</Link> : row.employee.fullName}</td><td>{[...new Set(displaySources.map(source => source.sourceType === "SALES" ? "Sales" : ["COLLECTION", "BATCH"].includes(source.sourceType) ? "Collections" : "Manual assignment"))].join(", ") || "Driver assignment"}</td><td>{row.isActive ? "Active assignment" : `Removed${row.removalReason ? ` Â· ${row.removalReason}` : ""}`}{row.removedBy ? ` Â· ${row.removedBy.username}` : ""}</td></tr>; })}</Table>{!driverDays.length && <Empty>No vehicle assignments recorded for this month.</Empty>}</section>}
    {section === "maintenance" && <section className="space-y-3 rounded-xl border bg-card p-3 sm:p-4"><div className="flex flex-wrap items-center justify-between gap-2"><div><h2 className="text-sm font-semibold">Maintenance History</h2><p className="text-xs text-muted-foreground">Completed service and schedule changes are kept separately.</p></div><div className="flex gap-2"><VehicleActionDialog vehicle={data} mode="schedule">Schedule service</VehicleActionDialog></div></div><Table headers={["Date", "Description", "Cost", "Next date at event", "Recorded by"]}>{maintenance.map(row => <tr key={row.id} className="border-b last:border-0"><td className="py-2">{dateLabel(row.maintenanceDate)}</td><td>{row.description}</td><td>{row.cost === null ? "Unknown" : money(row.cost.toFixed(2))}</td><td>{dateLabel(row.scheduledNextDate)}</td><td>{row.actor.username}</td></tr>)}</Table>{!maintenance.length && <Empty>{vehicle.lastMaintenanceDate ? `Opening maintenance information: ${dateLabel(vehicle.lastMaintenanceDate)}. No service details or cost were recorded.` : "No completed maintenance recorded."}</Empty>}<h3 className="pt-2 text-xs font-semibold">Schedule history</h3><div className="divide-y">{schedules.map(row => <div key={row.id} className="flex flex-wrap justify-between gap-2 py-2 text-xs"><span>{row.nextDate ? dateLabel(row.nextDate) : "Schedule cleared"}{row.reason ? ` Â· ${row.reason}` : ""}</span><span className="text-muted-foreground">{row.actor.username} Â· {dateLabel(row.createdAt)}</span></div>)}</div></section>}
    {section === "expenses" && <section className="space-y-3 rounded-xl border bg-card p-3 sm:p-4"><div className="flex flex-wrap items-center justify-between gap-2"><div><h2 className="text-sm font-semibold">Vehicle Expenses</h2><p className="text-xs text-muted-foreground">Original Collection and Maintenance records remain the financial source.</p></div><div className="flex flex-wrap items-center gap-2"><AppMonthPicker value={month} label="Expense month" /></div></div><p className="text-[11px] text-muted-foreground">Selected period: {month}. {unknownMaintenanceCosts ? `${unknownMaintenanceCosts} maintenance ${unknownMaintenanceCosts === 1 ? "cost was" : "costs were"} not recorded and ${unknownMaintenanceCosts === 1 ? "is" : "are"} excluded from totals.` : "All recorded maintenance costs are known."}</p>
      <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4"><StatCard title="Fuel expenses" value={money(fuelTotal.toFixed(2))} icon={<Fuel className="size-4" />} tone="amber" className="shadow-none hover:translate-y-0" /><StatCard title="Maintenance costs" value={money(maintenanceTotal.toFixed(2))} description={unknownMaintenanceCosts ? `${unknownMaintenanceCosts} unknown cost${unknownMaintenanceCosts > 1 ? "s" : ""} excluded` : undefined} icon={<Wrench className="size-4" />} tone="violet" className="shadow-none hover:translate-y-0" /><StatCard title="Other expenses" value={money(otherTotal.toFixed(2))} icon={<Banknote className="size-4" />} tone="blue" className="shadow-none hover:translate-y-0" /><StatCard title="Total recorded expenses" value={money(totals.toFixed(2))} description="Known amounts for this period" icon={<Banknote className="size-4" />} tone="emerald" className="shadow-none hover:translate-y-0" /></div>
      <Table headers={["Date", "Expense Type", "Description", "Source", "Amount"]}>{entries.map(row => <tr key={row.id} className="border-b last:border-0"><td className="py-2">{dateLabel(row.date)}</td><td>{row.type}</td><td>{row.description}</td><td>{row.href ? <Link href={row.href} className="text-primary hover:underline">{row.source}</Link> : row.source}</td><td className="text-right tabular-nums">{row.amount === "Unknown" ? row.amount : money(row.amount)}</td></tr>)}</Table>{!entries.length && <Empty>No recorded vehicle expenses for this month.</Empty>}</section>}
    {section === "information" && <section className="space-y-4 rounded-xl border bg-card p-3 sm:p-4"><div className="flex items-center gap-2"><CarFront className="size-4 text-primary" /><h2 className="text-sm font-semibold">Vehicle Information</h2></div><dl className="grid gap-2 text-xs sm:grid-cols-2 xl:grid-cols-3"><Info label="Vehicle name" value={vehicle.name} /><Info label="Registration number" value={vehicle.registrationNumber} /><Info label="Vehicle type" value={vehicle.vehicleType ?? "Not specified"} /><Info label="Status" value={vehicle.isActive ? "Active" : "Inactive"} /><Info label="Last maintenance" value={dateLabel(vehicle.lastMaintenanceDate)} /><Info label="Next maintenance" value={dateLabel(vehicle.nextMaintenanceDate)} /><Info label="Notes" value={vehicle.notes ?? "None"} /></dl><div className="space-y-2 border-t pt-3"><h3 className="text-xs font-semibold">Vehicle activity</h3><div className="divide-y">{auditHistory.map(row => <div key={row.id} className="flex flex-wrap items-start justify-between gap-2 py-2 text-xs"><div><p className="font-medium">{({ VEHICLE_REGISTERED: "Vehicle registered", VEHICLE_METADATA_UPDATED: "Vehicle details updated", VEHICLE_DEACTIVATED: "Vehicle deactivated", VEHICLE_REACTIVATED: "Vehicle reactivated", VEHICLE_MAINTENANCE_RESCHEDULED: "Maintenance schedule changed" } as Record<string, string>)[row.action] ?? row.action}</p>{row.reason && <p className="mt-0.5 text-muted-foreground">{row.reason}</p>}</div><span className="text-muted-foreground">{row.user.username} Â· {dateLabel(row.createdAt)}</span></div>)}{!auditHistory.length && <p className="py-3 text-xs text-muted-foreground">No vehicle activity has been recorded.</p>}</div></div></section>}
  </div>;
}

function VehicleDetailsFallback() {
  return <div role="status" aria-label="Loading vehicle details" aria-busy="true" className="space-y-4"><div className="space-y-2"><Skeleton className="h-8 w-64 max-w-full" /><Skeleton className="h-4 w-80 max-w-full" /></div><div className="flex gap-2"><Skeleton className="h-9 w-36" /><Skeleton className="h-9 w-28" /><Skeleton className="h-9 w-32" /></div><div className="grid gap-3 sm:grid-cols-3"><Skeleton className="h-20 rounded-xl" /><Skeleton className="h-20 rounded-xl" /><Skeleton className="h-20 rounded-xl" /></div><Skeleton className="h-10 w-full" /><Skeleton className="h-56 w-full rounded-xl" /></div>;
}

function Summary({ label, value, icon, status }: { label: string; value: string; icon: React.ReactNode; status?: string }) { return <div className="flex min-w-0 items-center gap-3 rounded-xl border bg-card p-3"><span className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">{icon}</span><div className="min-w-0"><p className="text-[11px] text-muted-foreground">{label}</p><p className={`text-sm font-semibold ${status === "OVERDUE" ? "text-destructive" : ""}`}>{value}</p></div></div>; }
function Info({ label, value }: { label: string; value: string }) { return <div className="rounded-lg bg-muted/40 p-3"><dt className="text-muted-foreground">{label}</dt><dd className="mt-1 font-medium">{value}</dd></div>; }
function Table({ headers, children }: { headers: string[]; children: React.ReactNode }) { return <div className="overflow-x-auto rounded-lg border"><table className="w-full min-w-[36rem] text-left text-xs"><thead className="bg-muted/60 text-[11px] font-semibold text-muted-foreground"><tr>{headers.map(header => <th key={header} className="px-3 py-2.5">{header}</th>)}</tr></thead><tbody className="[&>tr>td]:px-3 [&>tr>td]:py-2.5 [&>tr>td]:align-top">{children}</tbody></table></div>; }
function Empty({ children }: { children: React.ReactNode }) { return <p className="rounded-lg border border-dashed px-4 py-6 text-center text-xs text-muted-foreground">{children}</p>; }

