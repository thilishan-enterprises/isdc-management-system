"use client";

import { useCallback, useContext, useEffect, useState } from "react";
import { Checkbox } from "@/components/ui/checkbox";
import { formatSettlementMoney } from "@/lib/financial-settlement-format";
import { AppSearchSelect, type AppSearchOption } from "@/components/common/app-search-select";
import { searchVehicleOptions, getVehicleDriverContext } from "@/app/(app)/vehicles/actions";
import { ConfirmedDriverRate, useMarkEmployeeDraft } from "../forms";

type Task = { id: string; name: string; kind: string };

export function AssignmentTaskPicker({ tasks, driverTaskId, driverAmount, employeeId, day }: {
  tasks: Task[]; driverTaskId: string; driverAmount?: string; employeeId: string; day: string;
}) {
  const reviewedDriverRate = useContext(ConfirmedDriverRate) ?? driverAmount;
  const markDirty = useMarkEmployeeDraft();
  const [selected, setSelected] = useState<string[]>([]);
  const [vehicles, setVehicles] = useState<AppSearchOption[]>([]);
  const [initialVehicleIds, setInitialVehicleIds] = useState<string[]>([]);
  const [vehicleChoice, setVehicleChoice] = useState<AppSearchOption | null>(null);
  const [removalReason, setRemovalReason] = useState("");
  const contextKey = `${employeeId}:${day}`;
  const [loaded, setLoaded] = useState<{ key: string; vehicles: AppSearchOption[]; assigned: boolean } | null>(null);
  const driverSelected = selected.includes(driverTaskId);
  useEffect(() => {
    let active = true;
    if (employeeId) void getVehicleDriverContext(employeeId, day).then(context => {
      if (active) { setVehicles(context.vehicles); setInitialVehicleIds(context.vehicles.map(vehicle => vehicle.value)); setVehicleChoice(null); setRemovalReason(""); setLoaded({ key: contextKey, vehicles: context.vehicles, assigned: context.assigned }); }
    });
    return () => { active = false; };
  }, [employeeId, day, contextKey]);
  const search = useCallback(async (query: string) => {
    const existing = new Set(vehicles.map(vehicle => vehicle.value));
    return (await searchVehicleOptions(query, day, employeeId)).filter(vehicle => !existing.has(vehicle.value)).map(vehicle => ({ value: vehicle.value, label: vehicle.label }));
  }, [day, employeeId, vehicles]);
  function addVehicle(vehicle: AppSearchOption | null) {
    if (vehicle && !vehicles.some(row => row.value === vehicle.value)) {
      markDirty();
      setVehicles(rows => [...rows, vehicle]);
      setVehicleChoice(null);
    }
  }
  const hasDriverAssignment = loaded?.key === contextKey && loaded.assigned;
  if (loaded?.key !== contextKey) return <fieldset className="space-y-2 rounded-xl border p-3"><legend className="px-1 text-xs font-medium">Assigned duties</legend><p className="text-xs text-muted-foreground">Loading Driver and vehicle assignments…</p>{tasks.map(task => selected.includes(task.id) ? <input key={task.id} type="hidden" name="taskTypeIds" value={task.id} /> : null)}</fieldset>;
  return <fieldset className="space-y-2 rounded-xl border bg-muted/10 p-3">
    <legend className="px-1 text-xs font-medium">Assigned duties</legend>
    <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
      <span>Select one or more tasks</span><span aria-live="polite" className="tabular-nums">{selected.length} selected</span>
    </div>
    <div className="grid gap-2 sm:grid-cols-2">
      {tasks.map(task => <label key={task.id} className={`flex min-h-11 items-start gap-3 rounded-lg border p-2.5 text-sm transition-colors ${selected.includes(task.id) ? "border-primary/40 bg-primary/5" : "bg-card hover:bg-muted/40"}`}>
        <Checkbox name="taskTypeIds" value={task.id} checked={selected.includes(task.id)} onCheckedChange={checked => {
          markDirty();
          setSelected(current => checked === true ? [...current, task.id] : current.filter(id => id !== task.id));
        }} />
        <span className="min-w-0"><span className="font-medium">{task.name}</span>
          {task.id === driverTaskId && <span className="mt-0.5 block text-xs text-muted-foreground">Daily commission applies</span>}
        </span>
      </label>)}
    </div>
    {(driverSelected || hasDriverAssignment) && <div className="space-y-2 rounded-lg bg-primary/5 p-2">
      <p className="text-xs text-primary">{driverSelected && !hasDriverAssignment ? `Driver duty selected${reviewedDriverRate ? ` · daily commission preview ${formatSettlementMoney(reviewedDriverRate)}` : ""}.` : "Existing Driver duty and commission remain unchanged."} Vehicle association is optional.</p>
      {driverSelected && reviewedDriverRate !== undefined && <input type="hidden" name="reviewedDriverRate" value={reviewedDriverRate} />}
      {hasDriverAssignment && <input type="hidden" name="vehicleManagementIntent" value="1" />}
      {vehicles.map(vehicle => <div key={vehicle.value} className="flex items-center justify-between gap-2 rounded-md border bg-card px-2 py-1.5 text-xs"><span>{vehicle.label}</span><button type="button" className="text-destructive underline" onClick={() => { markDirty(); setVehicles(rows => rows.filter(item => item.value !== vehicle.value)); if (initialVehicleIds.includes(vehicle.value)) setRemovalReason(" "); }}>Remove association</button><input type="hidden" name="vehicleIds" value={vehicle.value} /></div>)}
      {initialVehicleIds.some(id => !vehicles.some(vehicle => vehicle.value === id)) && <label className="grid gap-1 text-xs">Reason for removing vehicle association<input className="h-9 rounded-lg border bg-background px-3" minLength={5} maxLength={500} value={removalReason.trim()} onChange={event => setRemovalReason(event.target.value)} required /><input type="hidden" name="vehicleRemovalReason" value={removalReason} /></label>}
      {employeeId && <div className="max-w-lg"><AppSearchSelect id="assignment-vehicle" label="Vehicle" value={vehicleChoice} onChange={addVehicle} search={search} searchPlaceholder="Search vehicles" placeholder="Add vehicle (optional)" emptyMessage="No additional vehicles available" /></div>}
    </div>}
  </fieldset>;
}
