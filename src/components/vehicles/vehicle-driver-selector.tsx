"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AppSearchSelect,
  type AppSearchOption,
} from "@/components/common/app-search-select";
import {
  getVehicleDriverContext,
  searchVehicleOptions,
} from "@/app/(app)/vehicles/actions";
import { vehicleMaintenanceStatus } from "@/lib/vehicle-maintenance-status";

type Context = { assigned: boolean; vehicles: AppSearchOption[] };

export function VehicleDriverSelector({
  employeeId,
  day,
  value,
  onChange,
  disabled = false,
  id = "driver-vehicle",
  restoredId,
}: {
  employeeId: string;
  day: string;
  value: string;
  onChange: (vehicleId: string) => void;
  disabled?: boolean;
  id?: string;
  restoredId?: string;
}) {
  const [current, setCurrent] = useState<AppSearchOption | null>(null);
  const contextKey = `${employeeId}:${day}`;
  const [loaded, setLoaded] = useState<{
    key: string;
    context: Context;
  } | null>(null);
  const changeRef = useRef(onChange);
  useEffect(() => {
    changeRef.current = onChange;
  }, [onChange]);
  useEffect(() => {
    let active = true;
    if (!day) {
      return () => {
        active = false;
      };
    }
    void getVehicleDriverContext(employeeId, day, restoredId).then((result) => {
      if (!active) return;
      if (restoredId !== undefined) {
        setCurrent(
          restoredId
            ? (result.restored ?? {
                value: restoredId,
                label: "Saved vehicle unavailable",
              })
            : null,
        );
        setLoaded({ key: contextKey, context: result });
        return;
      }
      setCurrent(null);
      changeRef.current("");
      if (result.vehicles.length === 1) {
        setCurrent(result.vehicles[0]);
        changeRef.current(result.vehicles[0].value);
      }
      setLoaded({ key: contextKey, context: result });
    });
    return () => {
      active = false;
    };
  }, [employeeId, day, contextKey, restoredId]);

  const search = useCallback(
    async (query: string) => {
      const rows = await searchVehicleOptions(query, day, employeeId);
      return rows.map((row) => {
        const status = vehicleMaintenanceStatus(row.maintenanceDate, day);
        const warning =
          status === "OVERDUE"
            ? " · maintenance overdue"
            : status === "DUE_TODAY"
              ? " · maintenance due today"
              : status === "DUE_SOON"
                ? " · maintenance due soon"
                : "";
        return { value: row.value, label: row.label + warning };
      });
    },
    [day, employeeId],
  );
  const selected = useMemo(
    () =>
      current?.value === value
        ? current
        : (loaded?.context.vehicles.find((item) => item.value === value) ??
          null),
    [current, value, loaded],
  );
  const contextReady = loaded?.key === contextKey;
  const visibleContext = contextReady
    ? loaded.context
    : { assigned: false, vehicles: [] };
  return (
    <div className="space-y-1.5">
      {visibleContext.assigned && (
        <div className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
          <span>Vehicle association for this Driver date:</span>
          {visibleContext.vehicles.length ? (
            visibleContext.vehicles.map((item) => (
              <span
                key={item.value}
                className="rounded-full bg-muted px-2 py-0.5"
              >
                {item.label}
              </span>
            ))
          ) : (
            <span>None yet</span>
          )}
        </div>
      )}
      <div className="max-w-xl">
        <label htmlFor={id} className="mb-1 block text-xs font-medium">
          Vehicle (optional)
        </label>
        <AppSearchSelect
          id={id}
          label="Vehicle"
          value={selected}
          onChange={(item) => {
            setCurrent(item);
            onChange(item?.value ?? "");
          }}
          search={search}
          searchPlaceholder="Search vehicles"
          placeholder="No vehicle selected"
          emptyMessage="No active vehicles found"
          disabled={disabled || !day || !contextReady}
          clearable
        />
        {Boolean(day) && !contextReady && (
          <p className="mt-1 text-xs text-muted-foreground">
            Loading vehicle availability…
          </p>
        )}
      </div>
    </div>
  );
}
