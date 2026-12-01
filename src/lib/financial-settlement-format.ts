import type { SettlementReconciliation } from "./sale-settlement-details";

export function reconciliationLabel(value: SettlementReconciliation) {
  return {
    MATCH: "Matches live evidence",
    STALE: "Financial evidence changed",
    INVALID: "Evidence could not be verified",
    NOT_APPLICABLE: "Not applicable",
  }[value];
}

export function retentionEvidence(amount: string, evidence: string | null) {
  return evidence || (amount === "0.00" ? "Not required" : "Unavailable");
}

const lkr = new Intl.NumberFormat("en-LK", {
  style: "currency", currency: "LKR", minimumFractionDigits: 2, maximumFractionDigits: 2,
});
const localDate = new Intl.DateTimeFormat("en-LK", {
  dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Colombo",
});

export function formatSettlementMoney(value: string | null | undefined) {
  const parts = value?.match(/^(-?)(\d+)\.(\d{2})$/);
  if (!parts) return "Unavailable";
  const whole = BigInt(parts[2]);
  const signed = parts[1] ? (whole === BigInt(0) ? -0 : -whole) : whole;
  return lkr.formatToParts(signed).map(part => part.type === "fraction" ? parts[3] : part.value).join("");
}

export function formatSettlementDate(value: string | null) {
  return value ? localDate.format(new Date(value)) : "Unavailable";
}
