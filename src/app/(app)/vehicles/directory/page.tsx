import Link from "next/link";
import { Suspense } from "react";
import { connection } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth-guards";
import { collectionDay } from "@/lib/collection-money";
import { directoryLinks, directoryWindow } from "@/lib/directory-pagination";
import { DataTable } from "@/components/common/data-table";
import { DataTableToolbar } from "@/components/common/data-table-toolbar";
import { DirectoryContent } from "@/components/layout/page-workspace";
import { latestMaintenanceDate, vehicleMaintenanceStatus } from "@/lib/vehicle-management";
import { Skeleton } from "@/components/ui/skeleton";
import { VehicleDirectorySelection } from "./selection";

type Query = { q?: string; status?: string; maintenance?: string; page?: string; size?: string };
const maintenanceNames = { OVERDUE: "Overdue", DUE_TODAY: "Due today", DUE_SOON: "Due soon", UP_TO_DATE: "Up to date", NOT_SCHEDULED: "Not scheduled" };
const statusNames = { ACTIVE: "Active", INACTIVE: "Inactive" };
function dateLabel(value: Date | null) {
  return value ? new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "2-digit", month: "short", year: "numeric" }).format(value) : "Not recorded";
}
function statusBadge(value: keyof typeof maintenanceNames) {
  const classes = value === "OVERDUE" ? "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300"
    : value === "DUE_TODAY" || value === "DUE_SOON" ? "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-300"
      : value === "UP_TO_DATE" ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300"
        : "border-border bg-muted text-muted-foreground";
  return <span className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-medium ${classes}`}>{maintenanceNames[value]}</span>;
}

export default function VehicleDirectory({ searchParams }: { searchParams: Promise<Query> }) {
  return <Suspense fallback={<VehicleDirectoryFallback />}><VehicleDirectoryContent searchParams={searchParams} /></Suspense>;
}

async function VehicleDirectoryContent({ searchParams }: { searchParams: Promise<Query> }) {
  await connection(); await requireUser();
  const params = await searchParams;
  const query = typeof params.q === "string" ? params.q.trim().slice(0, 100) : "";
  const status = params.status === "INACTIVE" ? "INACTIVE" : params.status === "ALL_VEHICLES" ? "ALL" : "ACTIVE";
  const today = collectionDay();
  const rows = await prisma.vehicle.findMany({
    where: { ...(status === "ACTIVE" ? { isActive: true } : status === "INACTIVE" ? { isActive: false } : {}), ...(query ? { OR: [{ name: { contains: query, mode: "insensitive" } }, { registrationNumber: { contains: query, mode: "insensitive" } }] } : {}) },
    orderBy: [{ isActive: "desc" }, { name: "asc" }, { registrationNumber: "asc" }],
    select: { id: true, name: true, registrationNumber: true, vehicleType: true, isActive: true, currentOdometerKm: true, licenceExpiryDate: true, insuranceExpiryDate: true, lastMaintenanceDate: true, nextMaintenanceDate: true, maintenance: { orderBy: [{ maintenanceDate: "desc" }, { createdAt: "desc" }], take: 1, select: { maintenanceDate: true } } },
  });
  const filtered = rows.map(row => ({ ...row, last: latestMaintenanceDate(row.lastMaintenanceDate, row.maintenance.map(item => item.maintenanceDate)), maintenanceStatus: vehicleMaintenanceStatus(row.nextMaintenanceDate?.toISOString().slice(0, 10) ?? null, today) }))
    .filter(row => !params.maintenance || !Object.hasOwn(maintenanceNames, params.maintenance) || row.maintenanceStatus === params.maintenance);
  const window = directoryWindow(params, filtered.length);
  const pageRows = filtered.slice(window.skip, window.skip + window.take);
  const preserved = { q: query || undefined, status: status === "ACTIVE" ? undefined : status === "ALL" ? "ALL_VEHICLES" : status, maintenance: params.maintenance && Object.hasOwn(maintenanceNames, params.maintenance) ? params.maintenance : undefined, size: window.pageSize === 25 ? undefined : String(window.pageSize) };
  const links = directoryLinks("/vehicles/directory", preserved);
  const returnParams = new URLSearchParams();
  if (preserved.q) returnParams.set("q", preserved.q);
  if (preserved.status) returnParams.set("status", preserved.status);
  if (preserved.maintenance) returnParams.set("maintenance", preserved.maintenance);
  if (window.page > 1) returnParams.set("page", String(window.page));
  if (preserved.size) returnParams.set("size", preserved.size);
  const returnTo = `/vehicles/directory${returnParams.size ? `?${returnParams}` : ""}`;
  return <DirectoryContent>
    <DataTableToolbar standalone searchPlaceholder="Search vehicle name or registration..." filters={[
      { name: "status", label: "Vehicle status", value: status === "ALL" ? "ALL_VEHICLES" : status, placeholder: "All vehicles", options: [{ value: "ACTIVE", label: "Active" }, { value: "INACTIVE", label: "Inactive" }, { value: "ALL_VEHICLES", label: "All vehicles" }], advanced: true },
      { name: "maintenance", label: "Maintenance", value: params.maintenance, placeholder: "All maintenance", options: Object.entries(maintenanceNames).map(([value, label]) => ({ value, label })), advanced: true },
    ]} clearFilterKeys={[]} actions={<Link href="/vehicles/new" className="inline-flex h-8 items-center justify-center rounded-lg bg-primary px-3 text-xs font-medium text-primary-foreground hover:bg-primary/90">Register Vehicle</Link>} />
    <DataTable fillHeight nowrap columns={[
      { key: "vehicle", header: "Vehicle" }, { key: "registration", header: "Registration Number" }, { key: "type", header: "Vehicle Type" },
      { key: "odometer", header: "Last Odometer" }, { key: "licence", header: "License Expiry Date" }, { key: "insurance", header: "Insurance Expiry Date" },
      { key: "last", header: "Last Maintenance" }, { key: "next", header: "Next Maintenance" }, { key: "maintenance", header: "Maintenance Status" }, { key: "status", header: "Vehicle Status" },
    ]} selectable selectionScope="catalogue" selectionContent={<VehicleDirectorySelection />} rows={pageRows.map(row => ({ id: row.id, href: `/vehicles/${row.id}?back=${encodeURIComponent(returnTo)}`, cells: {
      vehicle: <Link href={`/vehicles/${row.id}?back=${encodeURIComponent(returnTo)}`} className="font-medium text-primary hover:underline">{row.name}</Link>, registration: row.registrationNumber, type: row.vehicleType ?? "Not specified",
      odometer: row.currentOdometerKm === null ? "Not recorded" : `${row.currentOdometerKm.toLocaleString("en-LK")} km`, licence: dateLabel(row.licenceExpiryDate), insurance: dateLabel(row.insuranceExpiryDate),
      last: dateLabel(row.last), next: row.nextMaintenanceDate ? dateLabel(row.nextMaintenanceDate) : "Not scheduled", maintenance: statusBadge(row.maintenanceStatus),
      status: <span className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ${row.isActive ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300" : "bg-muted text-muted-foreground"}`}>{row.isActive ? statusNames.ACTIVE : statusNames.INACTIVE}</span>,
    } }))} page={window.page} pageSize={window.pageSize} totalRows={filtered.length} pageHref={links.pageHref} pageSizeHref={links.pageSizeHref} emptyTitle="No vehicles found" emptyDescription="Try changing the search or filters." />
  </DirectoryContent>;
}

function VehicleDirectoryFallback() {
  return <DirectoryContent><div role="status" aria-label="Loading vehicle directory" aria-busy="true" className="flex min-h-0 flex-1 flex-col gap-3"><Skeleton className="h-14 w-full rounded-xl" /><div className="min-h-0 flex-1 space-y-2 overflow-hidden rounded-xl border p-3">{Array.from({ length: 9 }, (_, index) => <Skeleton key={index} className="h-10 w-full" />)}</div></div></DirectoryContent>;
}
