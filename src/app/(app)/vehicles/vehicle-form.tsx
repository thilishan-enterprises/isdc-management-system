"use client";

import { useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { AppInput } from "@/components/common/app-input";
import { AppSelect } from "@/components/common/app-select";
import { AppDatePicker } from "@/components/common/app-date-picker";
import { AppTextarea } from "@/components/common/app-textarea";
import { FormField } from "@/components/common/form-field";
import { UnsavedChangesLink } from "@/components/common/unsaved-changes-guard";
import { Button } from "@/components/ui/button";
import { notify } from "@/lib/notify";
import { useUnsavedChanges } from "@/hooks/use-unsaved-changes";
import { registerVehicle } from "./actions";

const types = [
  { value: "", label: "Not specified" },
  ...["Car", "Van", "Lorry", "Three-wheeler", "Motorcycle", "Other"].map(
    (value) => ({ value, label: value }),
  ),
];

export function VehicleRegistrationForm() {
  const router = useRouter();
  const [vehicleType, setVehicleType] = useState("");
  const [lastDate, setLastDate] = useState("");
  const [nextDate, setNextDate] = useState("");
  const [licenceExpiryDate, setLicenceExpiryDate] = useState("");
  const [insuranceExpiryDate, setInsuranceExpiryDate] = useState("");
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const posting = useRef(false);
  useUnsavedChanges(dirty);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (posting.current) return;
    posting.current = true;
    setBusy(true);
    try {
      const result = await registerVehicle(new FormData(event.currentTarget));
      if (!result.success) {
        notify.error(result.error);
        return;
      }
      setDirty(false);
      notify.success("Vehicle registered");
      router.push(`/vehicles/${result.id}`);
    } catch {
      notify.error(
        "Could not confirm the vehicle registration. Refresh and check the directory.",
      );
    } finally {
      posting.current = false;
      setBusy(false);
    }
  }
  return (
    <div className="mx-auto w-full">
      <form
        onSubmit={submit}
        onChange={() => setDirty(true)}
        className="space-y-4 rounded-xl border bg-card p-4 shadow-sm sm:p-5"
      >
        <section className="space-y-3">
          <h2 className="text-sm font-semibold">Vehicle information</h2>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            <FormField label="Vehicle name" htmlFor="vehicle-name" required>
              <AppInput
                id="vehicle-name"
                name="name"
                required
                maxLength={120}
                placeholder="e.g. Suzuki Every"
              />
            </FormField>
            <FormField
              label="Registration number"
              htmlFor="vehicle-registration"
              required
              description="Comparison ignores letter case and whitespace."
            >
              <AppInput
                id="vehicle-registration"
                name="registrationNumber"
                required
                maxLength={32}
                placeholder="WP PA-1234"
                autoCapitalize="characters"
              />
            </FormField>
            <FormField label="Vehicle type" htmlFor="vehicle-type">
              <AppSelect
                id="vehicle-type"
                value={vehicleType}
                onValueChange={(value) => {
                  setVehicleType(value);
                  setDirty(true);
                }}
                options={types}
                placeholder="Not specified"
              />
            </FormField>
          </div>
          <input type="hidden" name="vehicleType" value={vehicleType} />
        </section>
        <section className="space-y-3 border-t pt-4">
          <h2 className="text-sm font-semibold">Vehicle records</h2>
          <p className="text-xs text-muted-foreground">Odometer is the latest known reading; no reading history is implied.</p>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            <FormField label="Last odometer (km)" htmlFor="vehicle-odometer">
              <AppInput id="vehicle-odometer" name="currentOdometerKm" inputMode="numeric" pattern="[0-9]*" maxLength={10} placeholder="Not recorded" />
            </FormField>
            <FormField label="License expiry date" htmlFor="vehicle-licence-expiry">
              <AppDatePicker id="vehicle-licence-expiry" name="licenceExpiryDate" value={licenceExpiryDate} onChange={value => { setLicenceExpiryDate(value); setDirty(true); }} allowTyping />
            </FormField>
            <FormField label="Insurance expiry date" htmlFor="vehicle-insurance-expiry">
              <AppDatePicker id="vehicle-insurance-expiry" name="insuranceExpiryDate" value={insuranceExpiryDate} onChange={value => { setInsuranceExpiryDate(value); setDirty(true); }} allowTyping />
            </FormField>
          </div>
        </section>
        <section className="space-y-3 border-t pt-4">
          <h2 className="text-sm font-semibold">Known maintenance dates</h2>
          <p className="text-xs text-muted-foreground">
            These dates are optional opening information. No service description
            or cost is inferred.
          </p>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            <FormField
              label="Last maintenance date"
              htmlFor="vehicle-last-maintenance"
            >
              <AppDatePicker
                id="vehicle-last-maintenance"
                name="lastMaintenanceDate"
                value={lastDate}
                onChange={(value) => {
                  setLastDate(value);
                  setDirty(true);
                }}
                allowTyping
              />
            </FormField>
            <FormField
              label="Next maintenance date"
              htmlFor="vehicle-next-maintenance"
            >
              <AppDatePicker
                id="vehicle-next-maintenance"
                name="nextMaintenanceDate"
                value={nextDate}
                onChange={(value) => {
                  setNextDate(value);
                  setDirty(true);
                }}
                allowTyping
              />
            </FormField>
          </div>
        </section>
        <section className="space-y-3 border-t pt-4">
          <h2 className="text-sm font-semibold">Additional information</h2>
          <FormField
            label="Notes"
            htmlFor="vehicle-notes"
            description="Optional. Do not enter driver, payment or maintenance history here."
          >
            <AppTextarea
              id="vehicle-notes"
              name="notes"
              maxLength={2000}
              rows={3}
              placeholder="Optional vehicle notes"
            />
          </FormField>
        </section>
        <div className="flex flex-wrap justify-end gap-2 border-t pt-3">
          <Button
            nativeButton={false}
            render={<UnsavedChangesLink href="/vehicles/directory" />}
            variant="outline"
          >
            Cancel
          </Button>
          <Button type="submit" disabled={busy}>
            {busy ? "Registering…" : "Register Vehicle"}
          </Button>
        </div>
      </form>
    </div>
  );
}
