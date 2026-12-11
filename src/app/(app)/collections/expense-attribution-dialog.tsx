"use client";

import { useCallback, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Dialog } from "@base-ui/react/dialog";
import { AppSearchSelect, type AppSearchOption } from "@/components/common/app-search-select";
import { AppSelect } from "@/components/common/app-select";
import { AppTextarea } from "@/components/common/app-textarea";
import { FormField } from "@/components/common/form-field";
import { Button } from "@/components/ui/button";
import { notify } from "@/lib/notify";
import { searchVehicleOptions } from "@/app/(app)/vehicles/actions";
import { correctCollectionExpenseAttribution } from "./actions";

type Props = {
  source: "PAYMENT" | "BATCH"; id: string; day: string; amount: string; description: string;
  type: "FUEL" | "OTHER" | "GENERAL" | null; vehicleId: string | null; vehicleLabel: string | null; version: number;
};

export function ExpenseAttributionDialog(props: Props) {
  const router = useRouter();
  const [open, setOpen] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const [type, setType] = useState(props.type ?? ""), [vehicle, setVehicle] = useState<AppSearchOption | null>(
    props.vehicleId && props.vehicleLabel ? { value: props.vehicleId, label: props.vehicleLabel } : null);
  const search = useCallback((query: string) => searchVehicleOptions(query, props.day).then(rows => rows.map(row => ({ value: row.value, label: row.label }))), [props.day]);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (busy) return;
    setBusy(true); setError("");
    try {
      const result = await correctCollectionExpenseAttribution(new FormData(event.currentTarget));
      if (!result.success) { setError(result.error ?? "Could not update attribution."); return; }
      notify.success("Collection expense attribution updated"); setOpen(false); router.refresh();
    } catch { setError("Could not confirm the change. Refresh and check the collection record."); }
    finally { setBusy(false); }
  }
  return <>
    <Button type="button" size="sm" variant="outline" onClick={() => setOpen(true)}>Review vehicle attribution</Button>
    {open && <Dialog.Root open onOpenChange={value => { if (!value && !busy) { setOpen(false); setError(""); } }}>
      <Dialog.Portal><Dialog.Backdrop className="fixed inset-0 z-50 bg-black/60 backdrop-blur-[2px]" />
        <Dialog.Viewport className="fixed inset-0 z-50 grid place-items-center overflow-y-auto p-3">
          <Dialog.Popup className="flex max-h-[calc(100dvh-1.5rem)] w-full max-w-xl flex-col overflow-hidden rounded-xl border bg-background shadow-lg outline-none">
            <header className="border-b p-4"><Dialog.Title className="text-base font-semibold">Review vehicle attribution</Dialog.Title><Dialog.Description className="mt-1 text-xs text-muted-foreground">This changes only classification and vehicle attribution. The source expense, customer payment and commission remain unchanged.</Dialog.Description></header>
            <form onSubmit={submit} className="min-h-0 space-y-3 overflow-y-auto p-4">
              <input type="hidden" name="source" value={props.source} /><input type="hidden" name="id" value={props.id} /><input type="hidden" name="version" value={props.version} />
              <p className="rounded-lg bg-muted/50 p-2 text-xs">Original expense: <strong>{props.amount} LKR</strong>{props.description ? ` · ${props.description}` : ""}</p>
              <FormField label="Classification" htmlFor={`expense-attribution-type-${props.id}`}><AppSelect id={`expense-attribution-type-${props.id}`} name="type" value={type} onValueChange={setType} options={[{ value: "", label: "Unclassified" }, { value: "FUEL", label: "Fuel" }, { value: "OTHER", label: "Other vehicle expense" }, { value: "GENERAL", label: "General collection expense" }]} /></FormField>
              <FormField label="Vehicle (optional)" htmlFor={`expense-attribution-vehicle-${props.id}`}><AppSearchSelect id={`expense-attribution-vehicle-${props.id}`} label="Vehicle" value={vehicle} onChange={setVehicle} search={search} searchPlaceholder="Search vehicles" placeholder="No vehicle attribution" emptyMessage="No vehicle matches this expense date" clearable /></FormField>
              <input type="hidden" name="vehicleId" value={vehicle?.value ?? ""} />
              <FormField label="Reason for reviewing historical attribution" htmlFor={`expense-attribution-reason-${props.id}`} required><AppTextarea id={`expense-attribution-reason-${props.id}`} name="reason" required minLength={5} maxLength={500} rows={3} /></FormField>
              {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
              <footer className="flex justify-end gap-2 border-t pt-3"><Button type="button" variant="outline" disabled={busy} onClick={() => setOpen(false)}>Cancel</Button><Button type="submit" disabled={busy}>{busy ? "Saving…" : "Save attribution"}</Button></footer>
            </form>
          </Dialog.Popup>
        </Dialog.Viewport>
      </Dialog.Portal>
    </Dialog.Root>}
  </>;
}
