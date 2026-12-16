import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import { connection } from "next/server";
import { Prisma } from "@/generated/prisma/client";
import { VehicleOverviewControls } from "./vehicle-overview-controls";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth-guards";
import { collectionDay } from "@/lib/collection-money";
import {
  latestMaintenanceDate,
  vehicleMaintenanceStatus,
} from "@/lib/vehicle-management";
import { formatSettlementMoney } from "@/lib/financial-settlement-format";

function formatMoney(value: Prisma.Decimal) {
  return formatSettlementMoney(value.toFixed(2));
}
function dayValue(date: Date | null) {
  return date?.toISOString().slice(0, 10) ?? null;
}
function displayDate(date: Date | null) {
  return date
    ? new Intl.DateTimeFormat("en-GB", {
        timeZone: "UTC",
        day: "2-digit",
        month: "short",
        year: "numeric",
      }).format(date)
    : "Not recorded";
}
function monthBounds(month: string) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return null;
  const [year, value] = month.split("-").map(Number);
  return {
    start: new Date(Date.UTC(year, value - 1, 1)),
    end: new Date(Date.UTC(year, value, 1)),
  };
}

type PageProps = {
  searchParams: Promise<{
    month?: string;
    inactive?: string;
  }>;
};

export default function VehicleOverviewPage({ searchParams }: PageProps) {
  return (
    <Suspense fallback={<VehicleOverviewFallback />}>
      <VehicleOverview searchParams={searchParams} />
    </Suspense>
  );
}

async function VehicleOverview({ searchParams }: PageProps) {
  await connection();
  await requireUser();

  const query = await searchParams;
  const today = collectionDay();
  const month =
    query.month && monthBounds(query.month) ? query.month : today.slice(0, 7);
  const period = monthBounds(month)!;
  const includeInactive = query.inactive === "1";
  const vehicles = await prisma.vehicle.findMany({
    where: includeInactive ? {} : { isActive: true },
    orderBy: [
      { isActive: "desc" },
      { name: "asc" },
      { registrationNumber: "asc" },
    ],
    select: {
      id: true,
      name: true,
      registrationNumber: true,
      vehicleType: true,
      isActive: true,
      currentOdometerKm: true,
      licenceExpiryDate: true,
      insuranceExpiryDate: true,
      lastMaintenanceDate: true,
      nextMaintenanceDate: true,
      maintenance: {
        orderBy: [
          { maintenanceDate: "desc" },
          { createdAt: "desc" },
          { id: "desc" },
        ],
        take: 1,
        select: { maintenanceDate: true },
      },
    },
  });
  const ids = vehicles.map((vehicle) => vehicle.id);
  const [
    driverDays,
    serviceHistory,
    standalone,
    paymentExpenses,
    batchExpenses,
    monthlyDays,
  ] = await Promise.all([
    prisma.vehicleDriverDay.findMany({
      where: {
        vehicleId: { in: ids },
        day: new Date(`${today}T00:00:00Z`),
        isActive: true,
      },
      select: {
        vehicleId: true,
        employee: { select: { fullName: true } },
        sources: { where: { isActive: true }, select: { sourceType: true } },
      },
    }),
    prisma.vehicleMaintenance.findMany({
      where: { vehicleId: { in: ids } },
      orderBy: [{ maintenanceDate: "desc" }, { createdAt: "desc" }],
      select: { vehicleId: true, maintenanceDate: true },
    }),
    prisma.vehicleExpense.findMany({
      where: {
        vehicleId: { in: ids },
        expenseDate: { gte: period.start, lt: period.end },
      },
      select: { vehicleId: true, type: true, amount: true },
    }),
    prisma.payment.findMany({
      where: {
        collectionExpenseVehicleId: { in: ids },
        paymentDate: { gte: period.start, lt: period.end },
        collectionExpense: { gt: 0 },
      },
      select: {
        collectionExpenseVehicleId: true,
        collectionExpenseType: true,
        collectionExpense: true,
      },
    }),
    prisma.collectionBatch.findMany({
      where: {
        sharedExpenseVehicleId: { in: ids },
        collectionDate: { gte: period.start, lt: period.end },
      },
      select: {
        sharedExpenseVehicleId: true,
        sharedExpenseType: true,
        commissionSource: { select: { sharedExpense: true } },
      },
    }),
    prisma.vehicleDriverDay.findMany({
      where: {
        vehicleId: { in: ids },
        day: { gte: period.start, lt: period.end },
        isActive: true,
      },
      select: { vehicleId: true, day: true },
    }),
  ]);
  const todayByVehicle = new Map<
    string,
    { names: string[]; duties: Set<string> }
  >();
  for (const row of driverDays) {
    const value = todayByVehicle.get(row.vehicleId) ?? {
      names: [],
      duties: new Set<string>(),
    };
    value.names.push(row.employee.fullName);
    for (const source of row.sources)
      value.duties.add(
        source.sourceType === "SALES"
          ? "Sales"
          : source.sourceType === "COLLECTION" || source.sourceType === "BATCH"
            ? "Collections"
            : "Driver assignment",
      );
    todayByVehicle.set(row.vehicleId, value);
  }
  const latestService = new Map<string, Date | null>();
  for (const vehicle of vehicles)
    latestService.set(
      vehicle.id,
      latestMaintenanceDate(
        vehicle.lastMaintenanceDate,
        serviceHistory
          .filter((row) => row.vehicleId === vehicle.id)
          .map((row) => row.maintenanceDate),
      ),
    );
  const costs = new Map<
    string,
    {
      fuel: Prisma.Decimal;
      other: Prisma.Decimal;
      maintenance: Prisma.Decimal;
      unknownMaintenance: number;
    }
  >();
  function sums(id: string) {
    const value = costs.get(id) ?? {
      fuel: new Prisma.Decimal(0),
      other: new Prisma.Decimal(0),
      maintenance: new Prisma.Decimal(0),
      unknownMaintenance: 0,
    };
    costs.set(id, value);
    return value;
  }
  for (const row of standalone) {
    const total = sums(row.vehicleId);
    if (row.type === "FUEL") total.fuel = total.fuel.plus(row.amount);
    else total.other = total.other.plus(row.amount);
  }
  for (const row of paymentExpenses)
    if (row.collectionExpenseVehicleId && row.collectionExpense) {
      const total = sums(row.collectionExpenseVehicleId);
      if (row.collectionExpenseType === "FUEL")
        total.fuel = total.fuel.plus(row.collectionExpense);
      else total.other = total.other.plus(row.collectionExpense);
    }
  for (const row of batchExpenses)
    if (
      row.sharedExpenseVehicleId &&
      row.commissionSource?.sharedExpense.gt(0)
    ) {
      const total = sums(row.sharedExpenseVehicleId);
      if (row.sharedExpenseType === "FUEL")
        total.fuel = total.fuel.plus(row.commissionSource.sharedExpense);
      else total.other = total.other.plus(row.commissionSource.sharedExpense);
    }
  const monthlyMaintenance = await prisma.vehicleMaintenance.findMany({
    where: {
      vehicleId: { in: ids },
      maintenanceDate: { gte: period.start, lt: period.end },
    },
    select: { vehicleId: true, cost: true },
  });
  for (const row of monthlyMaintenance) {
    const total = sums(row.vehicleId);
    if (row.cost === null) total.unknownMaintenance += 1;
    else total.maintenance = total.maintenance.plus(row.cost);
  }
  const assignedDays = new Map<string, Set<string>>();
  for (const row of monthlyDays) {
    const set = assignedDays.get(row.vehicleId) ?? new Set<string>();
    set.add(dayValue(row.day)!);
    assignedDays.set(row.vehicleId, set);
  }

  const activeVehicleCount = vehicles.filter((vehicle) => vehicle.isActive).length;
  const assignedToday = todayByVehicle.size;
  const attentionCount = vehicles.filter((vehicle) => {
    if (!vehicle.isActive) return false;
    const status = vehicleMaintenanceStatus(dayValue(vehicle.nextMaintenanceDate), today);
    if (status === "OVERDUE" || status === "DUE_TODAY") return true;
    return status === "DUE_SOON" && vehicle.nextMaintenanceDate !== null &&
      Date.parse(`${dayValue(vehicle.nextMaintenanceDate)}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`) <= 7 * 86400000;
  }).length;
  const expenseTotal = [...costs.values()].reduce((total, value) => total.plus(value.fuel).plus(value.other).plus(value.maintenance), new Prisma.Decimal(0));

  const rows: [string, (vehicle: (typeof vehicles)[number]) => ReactNode][] = [
    ["Registration Number", (vehicle) => vehicle.registrationNumber],
    ["Vehicle Type", (vehicle) => vehicle.vehicleType ?? "Not specified"],
    ["Status", (vehicle) => (vehicle.isActive ? "Active" : "Inactive")],
    ["Last Odometer", (vehicle) => vehicle.currentOdometerKm === null ? "Not recorded" : `${vehicle.currentOdometerKm.toLocaleString("en-LK")} km`],
    ["License Expiry Date", (vehicle) => displayDate(vehicle.licenceExpiryDate)],
    ["Insurance Expiry Date", (vehicle) => displayDate(vehicle.insuranceExpiryDate)],
    [
      "Last Maintenance",
      (vehicle) => displayDate(latestService.get(vehicle.id) ?? null),
    ],
    ["Next Maintenance", (vehicle) => displayDate(vehicle.nextMaintenanceDate)],
    [
      "Maintenance Status",
      (vehicle) => (
        <MaintenanceBadge
          status={vehicleMaintenanceStatus(
            dayValue(vehicle.nextMaintenanceDate),
            today,
          )}
        />
      ),
    ],
    [
      "Today's Drivers",
      (vehicle) =>
        todayByVehicle.get(vehicle.id)?.names.join(", ") || "Not assigned",
    ],
    [
      "Today's Usage",
      (vehicle) =>
        [...(todayByVehicle.get(vehicle.id)?.duties ?? [])].join(", ") || "—",
    ],
    [
      "Days Assigned",
      (vehicle) => String(assignedDays.get(vehicle.id)?.size ?? 0),
    ],
    [
      "Fuel Expenses",
      (vehicle) =>
        formatMoney(costs.get(vehicle.id)?.fuel ?? new Prisma.Decimal(0)),
    ],
    [
      "Maintenance Costs",
      (vehicle) => (
        <span>
          {formatMoney(
            costs.get(vehicle.id)?.maintenance ?? new Prisma.Decimal(0),
          )}
          {Boolean(costs.get(vehicle.id)?.unknownMaintenance) && (
            <span
              className="ms-1 text-xs text-muted-foreground"
              title="One or more maintenance records have an unknown cost"
            >
              · cost incomplete
            </span>
          )}
        </span>
      ),
    ],
    [
      "Other Expenses",
      (vehicle) =>
        formatMoney(costs.get(vehicle.id)?.other ?? new Prisma.Decimal(0)),
    ],
    [
      "Total Recorded Expenses",
      (vehicle) => (
        <strong>
          {formatMoney(
            (costs.get(vehicle.id)?.fuel ?? new Prisma.Decimal(0))
              .plus(costs.get(vehicle.id)?.maintenance ?? 0)
              .plus(costs.get(vehicle.id)?.other ?? 0),
          )}
        </strong>
      ),
    ],
  ];

  return (
    <div className="space-y-3">
      <VehicleOverviewControls month={month} active={activeVehicleCount} assignedToday={assignedToday} attention={attentionCount} expenses={formatMoney(expenseTotal)} />
      {vehicles.length ? (
        <div
          className="overflow-x-auto rounded-xl border bg-card shadow-sm"
          tabIndex={0}
          role="region"
          aria-label="Vehicle comparison table"
        >
          <table className="w-max min-w-full border-separate border-spacing-0 text-left text-xs">
            <thead className="sticky top-0 z-20 bg-muted/95 backdrop-blur">
              <tr>
                <th className="sticky left-0 z-30 w-36 min-w-36 max-w-36 border-b border-r bg-muted px-3 py-3 font-semibold sm:w-48 sm:min-w-48 sm:max-w-48">
                  Vehicle Information
                </th>
                {vehicles.map((vehicle) => (
                  <th
                    key={vehicle.id}
                    className="w-44 min-w-44 max-w-56 border-b px-3 py-3 font-semibold sm:min-w-52"
                  >
                    <Link
                      className="block max-w-44 truncate text-sm text-primary hover:underline"
                      href={`/vehicles/${vehicle.id}`}
                    >
                      {vehicle.name}
                    </Link>
                    <span className="mt-1 block font-normal text-muted-foreground">
                      {vehicle.registrationNumber}
                    </span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.flatMap(([label, value], index) => [
                ...(index === 0 || index === 6 || index === 9 || index === 12
                  ? [<tr key={`group-${index}`} className="bg-muted/60"><th className="sticky left-0 z-10 w-36 min-w-36 max-w-36 border-b border-r bg-muted/90 px-3 py-2 text-left text-[10px] font-semibold uppercase tracking-wide text-muted-foreground sm:w-48 sm:min-w-48 sm:max-w-48">{index === 0 ? "General information" : index === 6 ? "Maintenance" : index === 9 ? "Driver assignments" : "Monthly expenses"}</th><td colSpan={vehicles.length} className="border-b bg-muted/60 p-0" /></tr>]
                  : []),
                <tr key={label} className="even:bg-muted/20">
                  <th
                    scope="row"
                    className="sticky left-0 z-10 w-36 min-w-36 max-w-36 border-b border-r bg-card px-3 py-2.5 text-xs font-medium sm:w-48 sm:min-w-48 sm:max-w-48"
                  >
                    {label}
                  </th>
                  {vehicles.map((vehicle) => (
                    <td
                      key={vehicle.id}
                      className="w-44 min-w-44 max-w-56 border-b px-3 py-2.5 align-top sm:min-w-52"
                    >
                      {value(vehicle)}
                    </td>
                  ))}
                </tr>,
              ])}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="rounded-xl border border-dashed bg-card px-5 py-12 text-center">
          <h2 className="text-sm font-semibold">No vehicles registered</h2>
          <p className="mt-1 text-xs text-muted-foreground">
            Register a vehicle to begin tracking maintenance and Driver
            assignments.
          </p>
        </div>
      )}
      <p className="text-[11px] text-muted-foreground">
        Days Assigned counts distinct dates on which the vehicle had at least
        one active driver assignment. Assignments do not confirm a journey.
        Maintenance totals omit costs that were not recorded.
      </p>
    </div>
  );
}

function VehicleOverviewFallback() {
  return (
    <div className="space-y-3" role="status" aria-busy="true">
      {/* Filter toolbar skeleton */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card p-3">
        <div className="flex items-center gap-2"><div className="h-9 w-40 animate-pulse rounded-lg bg-muted" /><div className="h-9 w-24 animate-pulse rounded-lg bg-muted" /></div>
        <div className="flex items-center gap-2"><div className="h-8 w-32 animate-pulse rounded-lg bg-muted" /><div className="h-8 w-16 animate-pulse rounded-lg bg-muted" /></div>
      </div>

      {/* Vehicle comparison table skeleton */}
      <div className="overflow-hidden rounded-xl border bg-card shadow-sm">
        <div className="flex border-b bg-muted/40">
          {Array.from({ length: 4 }).map((_, index) => (
            <div
              key={index}
              className="min-w-48 flex-1 border-r p-3 last:border-r-0"
            >
              <div className="h-4 w-28 animate-pulse rounded bg-muted" />
              <div className="mt-2 h-3 w-20 animate-pulse rounded bg-muted" />
            </div>
          ))}
        </div>

        {Array.from({ length: 13 }).map((_, rowIndex) => (
          <div key={rowIndex} className="flex border-b last:border-b-0">
            {Array.from({ length: 4 }).map((_, columnIndex) => (
              <div
                key={columnIndex}
                className="min-w-48 flex-1 border-r px-3 py-3 last:border-r-0"
              >
                <div
                  className={`h-3 animate-pulse rounded bg-muted ${
                    columnIndex === 0 ? "w-32" : "w-24"
                  }`}
                />
              </div>
            ))}
          </div>
        ))}
      </div>

      <span className="sr-only">Loading vehicle overview...</span>
    </div>
  );
}

function MaintenanceBadge({
  status,
}: {
  status: ReturnType<typeof vehicleMaintenanceStatus>;
}) {
  const labels = {
    OVERDUE: "Overdue",
    DUE_TODAY: "Due today",
    DUE_SOON: "Due soon",
    UP_TO_DATE: "Up to date",
    NOT_SCHEDULED: "Not scheduled",
  };
  const styles = {
    OVERDUE: "bg-rose-500/10 text-rose-700 dark:text-rose-300",
    DUE_TODAY: "bg-amber-500/10 text-amber-800 dark:text-amber-300",
    DUE_SOON: "bg-amber-500/10 text-amber-800 dark:text-amber-300",
    UP_TO_DATE: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
    NOT_SCHEDULED: "bg-muted text-muted-foreground",
  };
  return (
    <span
      className={`inline-flex rounded-full px-2 py-0.5 font-medium ${styles[status]}`}
    >
      {labels[status]}
    </span>
  );
}
