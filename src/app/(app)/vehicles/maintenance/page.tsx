import Link from "next/link";
import { Suspense } from "react";
import { connection } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth-guards";
import { collectionDay } from "@/lib/collection-money";
import { latestMaintenanceDate, vehicleMaintenanceStatus } from "@/lib/vehicle-management";
import { directoryLinks, directoryWindow } from "@/lib/directory-pagination";
import { DataTable } from "@/components/common/data-table";
import { DataTableToolbar } from "@/components/common/data-table-toolbar";
import { DirectoryContent } from "@/components/layout/page-workspace";
import { VehicleActionDialog } from "../vehicle-action-dialog";
import { Skeleton } from "@/components/ui/skeleton";

const labels = { OVERDUE: "Overdue", DUE_TODAY: "Due today", DUE_SOON: "Due soon", UP_TO_DATE: "Up to date", NOT_SCHEDULED: "Not scheduled" };
function daysTo(value: string | null, today: string) { return value ? Math.floor((Date.parse(`${value}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400000) : null; }
function dateLabel(value: Date | null) { return value ? new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "2-digit", month: "short", year: "numeric" }).format(value) : "Not recorded"; }
function badge(state: keyof typeof labels) {
  const tone = state === "OVERDUE" ? "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300" : state === "DUE_TODAY" || state === "DUE_SOON" ? "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-300" : state === "UP_TO_DATE" ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300" : "border-border bg-muted text-muted-foreground";
  return <span className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-medium ${tone}`}>{labels[state]}</span>;
}

type MaintenanceQuery = { q?: string; status?: string; page?: string; size?: string };
export default function MaintenanceWorkspace({ searchParams }: { searchParams: Promise<MaintenanceQuery> }) {
  return <Suspense fallback={<MaintenanceFallback />}><MaintenanceContent searchParams={searchParams} /></Suspense>;
}

async function MaintenanceContent({ searchParams }: { searchParams: Promise<MaintenanceQuery> }) {
  await connection(); await requireUser();
  const today = collectionDay();
  const params = await searchParams;
  const query = typeof params.q === "string" ? params.q.trim().slice(0, 100) : "";
  const status = Object.hasOwn(labels, params.status ?? "") ? params.status! as keyof typeof labels : "";
  const vehicles = await prisma.vehicle.findMany({ where: query ? { OR: [{ name: { contains: query, mode: "insensitive" } }, { registrationNumber: { contains: query, mode: "insensitive" } }] } : {}, orderBy: [{ name: "asc" }, { registrationNumber: "asc" }], select: { id: true, name: true, registrationNumber: true, vehicleType: true, isActive: true, version: true, notes: true, currentOdometerKm: true, licenceExpiryDate: true, insuranceExpiryDate: true, lastMaintenanceDate: true, nextMaintenanceDate: true, maintenance: { orderBy: [{ maintenanceDate: "desc" }, { createdAt: "desc" }], take: 1, select: { maintenanceDate: true } } } });
  const sorted = vehicles.map(vehicle => {
    const last = latestMaintenanceDate(vehicle.lastMaintenanceDate, vehicle.maintenance.map(row => row.maintenanceDate));
    const next = vehicle.nextMaintenanceDate?.toISOString().slice(0, 10) ?? null;
    const state = vehicleMaintenanceStatus(next, today);
    const remaining = daysTo(next, today);
    return { ...vehicle, last, next, state, remaining };
  }).filter(vehicle => !status || vehicle.state === status)
    .sort((a, b) => (a.state === "OVERDUE" ? 0 : a.state === "DUE_TODAY" ? 1 : a.state === "DUE_SOON" ? 2 : a.state === "UP_TO_DATE" ? 3 : 4) - (b.state === "OVERDUE" ? 0 : b.state === "DUE_TODAY" ? 1 : b.state === "DUE_SOON" ? 2 : b.state === "UP_TO_DATE" ? 3 : 4) || (a.remaining ?? Infinity) - (b.remaining ?? Infinity) || a.name.localeCompare(b.name));
  const window = directoryWindow(params, sorted.length);
  const pageRows = sorted.slice(window.skip, window.skip + window.take);
  const links = directoryLinks("/vehicles/maintenance", { q: query || undefined, status: status || undefined, size: window.pageSize === 25 ? undefined : String(window.pageSize) });
  return <DirectoryContent>
    <DataTableToolbar standalone searchPlaceholder="Search vehicles..." filters={[{ name: "status", label: "Maintenance status", value: status, placeholder: "All statuses", options: Object.entries(labels).map(([value, label]) => ({ value, label })), advanced: true }]} />
    <DataTable fillHeight nowrap columns={[{ key: "vehicle", header: "Vehicle" }, { key: "registration", header: "Registration Number" }, { key: "odometer", header: "Last Odometer" }, { key: "licence", header: "License Expiry Date" }, { key: "insurance", header: "Insurance Expiry Date" }, { key: "last", header: "Last Maintenance" }, { key: "next", header: "Next Maintenance" }, { key: "status", header: "Maintenance Status" }, { key: "remaining", header: "Days Remaining / Overdue" }, { key: "action", header: "Record" }]} rows={pageRows.map(vehicle => {
      const data = { id: vehicle.id, name: vehicle.name, registrationNumber: vehicle.registrationNumber, vehicleType: vehicle.vehicleType, notes: vehicle.notes, version: vehicle.version, isActive: vehicle.isActive, currentOdometerKm: vehicle.currentOdometerKm, licenceExpiryDate: vehicle.licenceExpiryDate?.toISOString().slice(0, 10) ?? "", insuranceExpiryDate: vehicle.insuranceExpiryDate?.toISOString().slice(0, 10) ?? "", lastMaintenanceDate: vehicle.last?.toISOString().slice(0, 10) ?? "", nextMaintenanceDate: vehicle.next ?? "" };
      return { id: vehicle.id, href: `/vehicles/${vehicle.id}?section=maintenance`, cells: { vehicle: <Link href={`/vehicles/${vehicle.id}?section=maintenance`} className="font-medium text-primary hover:underline">{vehicle.name}</Link>, registration: vehicle.registrationNumber, odometer: vehicle.currentOdometerKm === null ? "Not recorded" : `${vehicle.currentOdometerKm.toLocaleString("en-LK")} km`, licence: dateLabel(vehicle.licenceExpiryDate), insurance: dateLabel(vehicle.insuranceExpiryDate), last: dateLabel(vehicle.last), next: vehicle.next ? dateLabel(vehicle.nextMaintenanceDate) : "Not scheduled", status: badge(vehicle.state), remaining: vehicle.remaining === null ? "—" : vehicle.remaining < 0 ? `${Math.abs(vehicle.remaining)} days overdue` : vehicle.remaining === 0 ? "Due today" : `${vehicle.remaining} days`, action: <VehicleActionDialog vehicle={data} mode="maintenance">Record maintenance</VehicleActionDialog> } };
    })} page={window.page} pageSize={window.pageSize} totalRows={sorted.length} pageHref={links.pageHref} pageSizeHref={links.pageSizeHref} emptyTitle="No vehicles match" emptyDescription="Try another maintenance filter." />
  </DirectoryContent>;
}

function MaintenanceFallback() {
  return <DirectoryContent><div role="status" aria-label="Loading vehicle maintenance" aria-busy="true" className="flex min-h-0 flex-1 flex-col gap-3"><Skeleton className="h-14 w-full rounded-xl" /><div className="min-h-0 flex-1 space-y-2 overflow-hidden rounded-xl border p-3">{Array.from({ length: 9 }, (_, index) => <Skeleton key={index} className="h-10 w-full" />)}</div></div></DirectoryContent>;
}
