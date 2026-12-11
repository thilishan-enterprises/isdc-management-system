"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AppSearchSelect, type AppSearchOption } from "@/components/common/app-search-select";
import { getVehicleDriverContext, searchVehicleOptions } from "@/app/(app)/vehicles/actions";

export function VehicleOptionPicker({ id, day, employeeId, value, onChange, preferredVehicleId, disabled = false }: {
  id: string; day: string; employeeId?: string; value: string; onChange: (value: string) => void; preferredVehicleId?: string; disabled?: boolean;
}) {
  const [options, setOptions] = useState<AppSearchOption[]>([]);
  const [current, setCurrent] = useState<AppSearchOption | null>(null);
  const changeRef = useRef(onChange);
  const valueRef = useRef(value);
  useEffect(() => { changeRef.current = onChange; }, [onChange]);
  useEffect(() => { valueRef.current = value; }, [value]);
  useEffect(() => {
    let active = true;
    const load = async () => {
      const [associated, eligible] = await Promise.all([
        employeeId ? getVehicleDriverContext(employeeId, day) : Promise.resolve({ assigned: false, vehicles: [] }),
        searchVehicleOptions("", day, employeeId),
      ]);
      if (!active) return;
      const merged = [...associated.vehicles, ...eligible.map(row => ({ value: row.value, label: row.label }))];
      const unique = [...new Map(merged.map(option => [option.value, option])).values()];
      setOptions(unique);
      const preferred = preferredVehicleId ?? associated.vehicles[0]?.value;
      if (!valueRef.current && preferred && unique.some(option => option.value === preferred)) {
        const option = unique.find(item => item.value === preferred)!;
        setCurrent(option); changeRef.current(option.value);
      }
    };
    if (day) void load();
    return () => { active = false; };
  }, [day, employeeId, preferredVehicleId]);
  const search = useCallback(async (query: string) => (await searchVehicleOptions(query, day, employeeId)).map(row => ({ value: row.value, label: row.label })), [day, employeeId]);
  const selected = current?.value === value ? current : options.find(option => option.value === value) ?? null;
  return <AppSearchSelect id={id} label="Expense vehicle" value={selected} onChange={option => { setCurrent(option); onChange(option?.value ?? ""); }}
    search={search} searchPlaceholder="Search vehicles" placeholder="No vehicle attribution" emptyMessage="No eligible vehicles" disabled={disabled} clearable />;
}
