"use client";

import { useState } from "react";
import { AppInput } from "@/components/common/app-input";
import { EmployeeForm } from "../forms";
import { correctCommission } from "./adjustment-actions";
import { DisclosureSummary } from "@/components/common/disclosure-summary";
import { formatSettlementMoney } from "@/lib/financial-settlement-format";

export function AdjustmentForm({ id, type, revision, amount }: { id: string; type: string; revision: number; amount: string }) {
  const [requestKey, setRequestKey] = useState("");
  return <details className="group space-y-2 rounded-lg border bg-muted/20 p-2" onToggle={event => {
    if (event.currentTarget.open && !requestKey) setRequestKey(crypto.randomUUID());
  }}>
    <DisclosureSummary className="text-sm font-medium">{amount ? "Correct commission" : "Resolve commission"}</DisclosureSummary>
    {requestKey && <EmployeeForm save={correctCommission} label="Save correction" trackDraft
      confirm="Save the corrected commission and preserve the original calculation?">
      <input type="hidden" name="sourceId" value={id} />
      <input type="hidden" name="sourceType" value={type} />
      <input type="hidden" name="revision" value={revision} />
      <input type="hidden" name="requestKey" value={requestKey} />
      <p className="rounded-md bg-muted/50 p-2 text-xs text-muted-foreground">Current recorded amount: <strong className="tabular-nums text-foreground">{amount ? formatSettlementMoney(amount) : "Unresolved"}</strong>. The new value will be recorded as an audited correction; the original source remains preserved.</p>
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="grid gap-1">Corrected commission (LKR)
          <AppInput name="amount" inputMode="decimal" defaultValue={amount} maxLength={15} required />
        </label>
        <label className="grid gap-1">Reason
          <AppInput name="reason" maxLength={500} required />
        </label>
      </div>
    </EmployeeForm>}
  </details>;
}
