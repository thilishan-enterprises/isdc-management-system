"use client";

import { useState } from "react";
import { CarFront, History } from "lucide-react";
import { Dialog } from "@base-ui/react/dialog";
import { Button } from "@/components/ui/button";
import { mutateSaleVehicle } from "../management-actions";
import type { SaleVehicleAssociationDetails } from "../actions";

type Association = SaleVehicleAssociationDetails;
type Operation = "CHANGE" | "REMOVE" | "REACTIVATE";

function label(value: string) {
  return value.toLowerCase().replaceAll("_", " ").replace(/\b\w/g, (character) => character.toUpperCase());
}

function date(value: string) {
  return new Intl.DateTimeFormat("en-LK", { dateStyle: "medium", timeZone: "Asia/Colombo" }).format(new Date(value));
}

export function SaleVehicleAssociationPanel({ saleId, saleStatus, association, allowMutations = false, onChanged }: {
  saleId: string;
  saleStatus: string;
  association: Association | null;
  allowMutations?: boolean;
  onChanged?: () => void;
}) {
  const [operation, setOperation] = useState<Operation | null>(null);
  const [vehicleId, setVehicleId] = useState("");
  const [reason, setReason] = useState("");
  const [operationKey, setOperationKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  if (!association) {
    return <div className="space-y-2">
      <p className="text-xs leading-5 text-muted-foreground">No sale vehicle association was recorded for this sale. Registration history is preserved; a first-time association cannot be added after registration.</p>
      <p className="text-xs text-muted-foreground">This is separate from driver duty and driver-vehicle assignment.</p>
    </div>;
  }

  const status = saleStatus === "CANCELLED" ? "Cancelled" : association.active ? "Active" : "Removed";
  const openConfirmation = (next: Operation) => {
    setOperation(next);
    setVehicleId(next === "REACTIVATE" ? association.vehicleId : "");
    setOperationKey(crypto.randomUUID());
    setMessage("");
  };
  const dismiss = () => {
    if (busy) return;
    setOperation(null);
    setOperationKey("");
  };
  const updateVehicle = (value: string) => { setVehicleId(value); setOperationKey(""); };
  const updateReason = (value: string) => { setReason(value); setOperationKey(""); };

  async function confirmOperation() {
    if (!operation || !association || !association.writeAvailable) return;
    const selectedVehicleId = vehicleId || (operation === "REACTIVATE" ? association.vehicleId : "");
    const stableOperationKey = operationKey || crypto.randomUUID();
    setOperationKey(stableOperationKey);
    setBusy(true);
    setMessage("");
    try {
      const result = await mutateSaleVehicle({
        saleId,
        operation,
        ...(operation === "REMOVE" ? {} : { requestedVehicleId: selectedVehicleId }),
        expectedVersion: association.version,
        operationKey: stableOperationKey,
        reason,
      });
      if (!result.success) {
        setMessage(result.error);
        return;
      }
      setMessage(`${label(result.value.eventType)} saved.`);
      setOperation(null);
      setOperationKey("");
      onChanged?.();
    } catch {
      setMessage("The association update could not be confirmed. Retry this operation or refresh the sale details.");
    } finally {
      setBusy(false);
    }
  }

  return <div className="space-y-3">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="flex min-w-0 items-start gap-2.5">
        <CarFront className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
        <div className="min-w-0">
          <p className="mt-1 text-xs leading-5 text-muted-foreground">The vehicle associated with this sale is distinct from driver duty, driver-vehicle assignments and driver earnings.</p>
        </div>
      </div>
      <span className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold ${status === "Active" ? "border-emerald-500/20 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300" : status === "Cancelled" ? "border-destructive/20 bg-destructive/10 text-destructive" : "border-border bg-muted text-muted-foreground"}`}>{status} association</span>
    </div>

    <dl className="grid gap-3 rounded-lg bg-muted/25 p-3 text-xs sm:grid-cols-2">
      <div className="min-w-0"><dt className="text-muted-foreground">Current associated vehicle</dt><dd className="mt-1 break-words font-medium">{association.active ? association.vehicleLabel ?? "Vehicle label unavailable" : "None"}</dd></div>
      <div><dt className="text-muted-foreground">Driver-vehicle assignment linkage</dt><dd className="mt-1 font-medium">{label(association.driverLinkageState)}</dd></div>
    </dl>

    {allowMutations && association.writeAvailable && saleStatus !== "CANCELLED" && <div className="flex flex-wrap gap-2" aria-label="Sale vehicle lifecycle controls">
      {association.active ? <>
        <Button type="button" size="sm" variant="outline" onClick={() => openConfirmation("CHANGE")}>Change vehicle</Button>
        <Button type="button" size="sm" variant="outline" onClick={() => openConfirmation("REMOVE")}>Remove association</Button>
      </> : <Button type="button" size="sm" variant="outline" onClick={() => openConfirmation("REACTIVATE")}>Reactivate association</Button>}
    </div>}

    {message && <p role="status" className="break-words rounded-md border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-xs">{message}</p>}

    <div className="border-t border-border/60 pt-3">
      <h4 className="flex items-center gap-2 text-xs font-semibold"><History className="size-3.5" aria-hidden="true" />Association history</h4>
      <ol className="mt-2 space-y-2">
        {[...association.events].reverse().map((event) => <li key={event.id} className="min-w-0 rounded-lg border border-border/60 p-3 text-xs">
          <div className="flex flex-wrap items-start justify-between gap-2"><span className="font-semibold">{label(event.eventType)} · sequence {event.sequence}</span><span className="text-muted-foreground">{date(event.createdAt)}</span></div>
          <p className="mt-1 break-words">{event.vehicleLabel ?? "No vehicle"} · {event.active ? "Active association" : event.eventType === "SALE_CANCELLED" ? "Cancelled association" : "Removed association"}</p>
          <p className="mt-1 text-muted-foreground">Driver-vehicle assignment: {event.hasDriverVehicleAssignment ? "linked by this event" : "not created by this event"}</p>
          <p className="mt-1 text-muted-foreground">Recorded by {event.actor}{event.reason ? ` · ${event.reason}` : ""}</p>
        </li>)}
      </ol>
    </div>

    <Dialog.Root open={operation !== null} onOpenChange={(open) => { if (!open) dismiss(); }}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-50 bg-black/45" />
        <Dialog.Viewport className="fixed inset-0 z-50 grid place-items-center overflow-y-auto p-3 sm:p-6">
          <Dialog.Popup className="w-full max-w-lg rounded-xl border bg-card p-4 shadow-xl sm:p-5">
            <Dialog.Title className="text-base font-semibold">Confirm {operation ? label(operation) : "association update"}</Dialog.Title>
            <Dialog.Description className="mt-1 text-sm text-muted-foreground">This records a new sale vehicle history event. Driver duty and earnings are not changed by the sale association.</Dialog.Description>
            <div className="mt-4 space-y-3">
              {operation !== "REMOVE" && <label className="grid gap-1.5 text-xs font-medium">Vehicle
                <select aria-label="Sale association vehicle" value={vehicleId || (operation === "REACTIVATE" ? association.vehicleId : "")} onChange={(event) => updateVehicle(event.target.value)} className="min-h-10 w-full rounded-lg border border-input bg-background px-3 text-sm">
                  <option value="">Select vehicle</option>
                  {association.vehicles.map((vehicle) => <option key={vehicle.id} value={vehicle.id}>{vehicle.label}</option>)}
                </select>
              </label>}
              <label className="grid gap-1.5 text-xs font-medium">Reason (required)
                <textarea aria-label="Sale association reason" value={reason} onChange={(event) => updateReason(event.target.value)} maxLength={500} rows={3} className="w-full resize-y rounded-lg border border-input bg-background px-3 py-2 text-sm" placeholder="Explain why this association is changing" />
              </label>
              <p className="text-xs text-muted-foreground">A reason is required and will be preserved in association history.</p>
              <p className="text-xs text-muted-foreground">Current version {association.version}. The operation key remains stable for retries of this confirmed request.</p>
              {message && <p role="alert" className="break-words rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive">{message}</p>}
              <div className="flex flex-wrap justify-end gap-2 pt-1">
                <Button type="button" variant="outline" disabled={busy} onClick={dismiss}>Cancel</Button>
                <Button type="button" disabled={busy || reason.trim().length < 1 || reason.trim().length > 500 || (operation !== "REMOVE" && !(vehicleId || (operation === "REACTIVATE" ? association.vehicleId : "")))} onClick={() => void confirmOperation()}>{busy ? "Saving…" : "Confirm association update"}</Button>
              </div>
            </div>
          </Dialog.Popup>
        </Dialog.Viewport>
      </Dialog.Portal>
    </Dialog.Root>
  </div>;
}
