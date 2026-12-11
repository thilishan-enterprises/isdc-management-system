"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Eye, Pencil, Archive, RotateCcw } from "lucide-react";
import { useRecordSelection } from "@/components/common/record-selection-provider";
import { selectionActionClass } from "@/components/common/data-table-selection-toolbar";
import { VehicleActionDialog } from "../vehicle-action-dialog";
import { readVehicleSelectionInfo } from "../actions";

type VehicleInfo = NonNullable<Awaited<ReturnType<typeof readVehicleSelectionInfo>>>;

export function VehicleDirectorySelection() {
  const { selectedIds } = useRecordSelection();
  const params = useSearchParams();
  const returnTo = `/vehicles/directory${params.size ? `?${params.toString()}` : ""}`;
  const id = selectedIds.length === 1 ? selectedIds[0] : null;
  const [refreshKey, setRefreshKey] = useState(0);
  const [loaded, setLoaded] = useState<{ id: string; generation: number; vehicle: VehicleInfo | null } | null>(null);

  useEffect(() => {
    let active = true;
    if (id) void readVehicleSelectionInfo(id).then(vehicle => { if (active) setLoaded({ id, generation: refreshKey, vehicle }); }).catch(() => { if (active) setLoaded({ id, generation: refreshKey, vehicle: null }); });
    return () => { active = false; };
  }, [id, refreshKey]);

  const vehicle = id && loaded?.id === id && loaded.generation === refreshKey ? loaded.vehicle : null;
  if (!id || !vehicle) return null;
  return <>
    <Link href={`/vehicles/${id}?back=${encodeURIComponent(returnTo)}`} title="View vehicle" aria-label="View vehicle" className={selectionActionClass}><Eye aria-hidden="true" />View</Link>
    <VehicleActionDialog vehicle={vehicle} mode="edit" onSaved={() => setRefreshKey(value => value + 1)}><Pencil aria-hidden="true" />Edit</VehicleActionDialog>
    <VehicleActionDialog vehicle={vehicle} mode="status" onSaved={() => setRefreshKey(value => value + 1)}>{vehicle.isActive ? <><Archive aria-hidden="true" />Deactivate</> : <><RotateCcw aria-hidden="true" />Reactivate</>}</VehicleActionDialog>
  </>;
}
