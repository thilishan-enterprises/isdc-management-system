"use client";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatSettlementMoney as money } from "@/lib/financial-settlement-format";
import { refundTerms, reservationAfterWithdrawal, type RefundFields, type RefundOperation } from "@/lib/financial-settlement-form";
import type { SaleSettlementDetails, SettlementRefundDetails } from "@/lib/sale-settlement-details";

export function RefundFieldsForm({ operation, details, target, fields, onChange, attempted, disabled, id }: {
  operation: RefundOperation; details: SaleSettlementDetails; target?: SettlementRefundDetails; fields: RefundFields;
  onChange: (next: RefundFields) => void; attempted: boolean; disabled: boolean; id: string;
}) {
  const replacing = operation === "replaceRefund";
  const authorizing = operation === "authorizeRecipient";
  const withdrawing = operation === "withdrawRefund";
  const planning = !authorizing && !withdrawing;
  const original = details.originalRefundRecipient;
  const terms = refundTerms(details, operation, target, fields);
  function field(key: keyof RefundFields) {
    const error = attempted ? terms.errors[key] : undefined;
    return { id: `${id}-${key}`, "aria-required": true, "aria-invalid": Boolean(error), "aria-describedby": error ? `${id}-${key}-error` : undefined };
  }
  function error(key: keyof RefundFields) {
    return attempted && terms.errors[key] && <p id={`${id}-${key}-error`} className="text-xs text-destructive">{terms.errors[key]}</p>;
  }
  function context(rows: Array<[string, string]>) {
    return <dl className="grid grid-cols-2 gap-2 rounded-lg border bg-muted/25 p-3">
      {rows.map(([label, value]) => <div className="min-w-0" key={label}>
        <dt className="text-xs text-muted-foreground">{label}</dt><dd className="break-words text-sm tabular-nums">{value}</dd>
      </div>)}
    </dl>;
  }
  const selectClass = "h-9 w-full min-w-0 rounded-md border border-input bg-background px-2 text-sm focus-visible:ring-2 focus-visible:ring-ring";
  return <div className="space-y-3">
    {context([
      ["Approved revision", String(details.currentApproval?.number ?? "Unavailable")],
      ["Approved refund obligation", money(details.approval?.obligation)],
      ["Existing reservations", money(details.refunds?.reserved)], ["Available to plan", money(details.refunds?.operationalAvailable)],
      ...(target ? [["Original planned amount", money(target.amount)], ["Original method", target.method === "CASH" ? "Cash" : "Bank transfer"],
        ["Original recipient", target.recipientDisplay ?? "Unavailable"], ["Plan status", "Planned"]] as Array<[string, string]> : []),
    ])}
    {planning && <div className="space-y-1">
      <Label htmlFor={field("recipient").id}>Refund recipient</Label>
      <select {...field("recipient")} className={selectClass} disabled={disabled} value={fields.recipient} onChange={event => {
        const authorization = terms.options.find(record => record.id === event.target.value);
        onChange({ ...fields, recipient: event.target.value, ...(authorization ? {
          amount: authorization.amount, method: authorization.method === "BANK_TRANSFER" ? "BANK_TRANSFER" : "CASH",
        } : {}) });
      }}>
        <option value="original">{original ? `Original sale customer: ${original.recipient}` : "Original customer unavailable"}</option>
        <option value="alternative">Use alternative authorization…</option>
        {terms.options.map(record => <option key={record.id} value={record.id}>{record.recipientDisplay} · {money(record.amount)} · {record.method === "CASH" ? "Cash" : "Bank transfer"}</option>)}
      </select>
      {error("recipient")}
      {fields.recipient === "original" && original && <p className="wrap-anywhere text-sm">Selected recipient: <strong>{original.recipient}</strong></p>}
      {fields.recipient === "original" && <p className="text-xs text-muted-foreground">{original ? `Recipient source: ${original.recipientBasis === "SALE_CUSTOMER_SNAPSHOT" ? "Sale-time customer snapshot" : "Current linked customer"}` : "The original customer could not be verified."}</p>}
      {fields.recipient === "alternative" && <p className="text-xs text-muted-foreground">Select a matching unused authorization from this approval.</p>}
      {terms.selected && <>
        <p className="wrap-anywhere text-sm">Selected recipient: <strong>{terms.selected.recipientDisplay}</strong></p>
        <p className="text-xs text-muted-foreground">Recipient source: Alternative recipient authorization. This authorization fixes the amount and method.</p>
      </>}
    </div>}
    {!withdrawing && <div className="grid items-end gap-2 min-[390px]:grid-cols-2">
      <div className="min-w-0 space-y-1"><Label htmlFor={field("amount").id}>{replacing ? "Replacement amount (LKR)" : "Refund amount (LKR)"}</Label>
        <Input {...field("amount")} inputMode="decimal" disabled={disabled} readOnly={Boolean(terms.selected)} className="read-only:bg-muted read-only:text-foreground" value={fields.amount}
          onChange={event => onChange({ ...fields, amount: event.target.value })} />{error("amount")}</div>
      <div className="min-w-0 space-y-1"><Label htmlFor={field("method").id}>Refund method</Label>
        {terms.selected ? <Input {...field("method")} readOnly className="bg-muted text-foreground" value={fields.method === "CASH" ? "Cash" : "Bank transfer"} /> : <select {...field("method")} className={selectClass} disabled={disabled} value={fields.method}
          onChange={event => onChange({ ...fields, method: event.target.value === "BANK_TRANSFER" ? "BANK_TRANSFER" : "CASH" })}>
          <option value="CASH">Cash</option><option value="BANK_TRANSFER">Bank transfer</option>
        </select>}</div>
    </div>}
    {authorizing && <div className="space-y-1"><Label htmlFor={field("name").id}>Alternative recipient name</Label>
      <Input {...field("name")} maxLength={200} disabled={disabled} value={fields.name}
        onChange={event => onChange({ ...fields, name: event.target.value })} />{error("name")}</div>}
    {planning && <div className="space-y-1"><Label htmlFor={field("purpose").id}>{replacing ? "Replacement purpose" : "Refund purpose"}</Label>
      <Input {...field("purpose")} maxLength={2000} disabled={disabled} value={fields.purpose}
        onChange={event => onChange({ ...fields, purpose: event.target.value })} />{error("purpose")}</div>}
    {operation !== "createRefundPlan" && <div className="space-y-1"><Label htmlFor={field("reason").id}>
      {authorizing ? "Authorization reason" : replacing ? "Replacement reason" : "Withdrawal reason"}</Label>
      <textarea {...field("reason")} className="min-h-16 w-full rounded-lg border bg-background px-3 py-2 text-sm focus-visible:ring-2 focus-visible:ring-ring"
        maxLength={2000} disabled={disabled} value={fields.reason} onChange={event => onChange({ ...fields, reason: event.target.value })} />{error("reason")}</div>}
    {planning && context([
      [replacing ? "Maximum replacement amount" : "Available refund amount", money(terms.capacity)],
      ["Planned refund amount", money(terms.amount.amount)], ["Remaining available amount", money(terms.amount.remaining)],
    ])}
    {withdrawing && target && context([
      ["Reservation to release", money(target.amount)],
      ["Available after withdrawal", money(reservationAfterWithdrawal(details.refunds?.operationalAvailable, target.amount))],
    ])}
  </div>;
}
