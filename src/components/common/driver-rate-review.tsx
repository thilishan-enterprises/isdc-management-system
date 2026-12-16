"use client";

import { ConfirmationDialog } from "./confirmation-dialog";
import type { DriverRateChange } from "@/lib/employee-driver";

export function DriverRateReview({ change, onAccept, onCancel }: {
  change?: DriverRateChange;
  onAccept: (amount: string) => void;
  onCancel: () => void;
}) {
  return <ConfirmationDialog compact tone="neutral" open={!!change} title="Review daily Driver commission"
    description="The current rate applies to a new Driver earning. Review the rate, then submit the form again when ready."
    confirmLabel="Use Current Rate" onCancel={onCancel} onConfirm={() => { if (change) onAccept(change.current); }}>
    {change && <dl className="space-y-1 text-sm">
      <div><dt className="font-medium">Previously reviewed</dt><dd>{change.previous === null ? "No saved rate" : `LKR ${change.previous}`}</dd></div>
      <div><dt className="font-medium">Current daily amount</dt><dd>LKR {change.current}</dd></div>
    </dl>}
  </ConfirmationDialog>;
}
