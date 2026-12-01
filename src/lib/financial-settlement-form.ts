import type { SaleSettlementDetails, SettlementRefundDetails } from "./sale-settlement-details";

// Presentation validation mirrors the existing settlement action limits.
export const retentionReasonLimit = 2_000;
export const retentionReferenceLimit = 200;
export const amendmentReasonLimit = 2_000;

export type RetentionFields = { amount: string; reason: string; reference: string };

function cents(value: string) {
  const match = /^(\d{1,10})(?:\.(\d{1,2}))?$/.exec(value);
  return match ? BigInt(match[1]) * BigInt(100) + BigInt((match[2] ?? "").padEnd(2, "0")) : null;
}

function decimal(value: bigint) {
  return `${value / BigInt(100)}.${(value % BigInt(100)).toString().padStart(2, "0")}`;
}

export function validateRefundAmount(value: string, capacity?: string | null) {
  const amount = cents(value);
  if (amount === null || amount === BigInt(0)) {
    return { amount: null, remaining: null, error: "Enter a positive refund amount with up to two decimal places." };
  }
  const limit = capacity ? cents(capacity) : null;
  if (capacity !== undefined && (limit === null || amount > limit)) {
    return { amount: null, remaining: null, error: "The amount exceeds the available refund capacity." };
  }
  return { amount: decimal(amount), remaining: limit === null ? null : decimal(limit - amount), error: null };
}

export function reservationAfterWithdrawal(unreserved: string | undefined, reservation: string) {
  const available = cents(unreserved ?? "");
  const released = cents(reservation);
  return available === null || released === null ? null : decimal(available + released);
}

export function refundIntent<T extends object>(previous: { key: string; payload: T; planIntentId?: string } | null,
  payload: T, authorize: boolean, newId: () => string) {
  if (previous && JSON.stringify(previous.payload) === JSON.stringify(payload)) return previous;
  return { key: newId(), payload, ...(authorize ? { planIntentId: newId() } : {}) };
}

export function validateRetention(fields: RetentionFields, capturedGross: string) {
  const errors: Partial<Record<keyof RetentionFields, string>> = {};
  const amount = cents(fields.amount);
  const gross = cents(capturedGross);
  const reason = fields.reason.trim();
  const reference = fields.reference.trim();
  if (amount === null) errors.amount = "Enter a nonnegative amount with up to two decimal places.";
  else if (gross === null || amount > gross) errors.amount = "Retention cannot exceed the captured gross.";
  if (reason.length > retentionReasonLimit || reason.includes("\0")) errors.reason = "Enter a valid retention reason of up to 2,000 characters.";
  if (reference.length > retentionReferenceLimit || reference.includes("\0")) errors.reference = "Enter a valid supporting reference of up to 200 characters.";
  if (amount !== null && amount > BigInt(0)) {
    if (!reason) errors.reason = "Enter a reason for positive retention.";
    if (!reference) errors.reference = "Enter a supporting reference for positive retention.";
  }
  const valid = amount !== null && gross !== null && !Object.keys(errors).length;
  return { errors, requiresEvidence: amount !== null && amount > BigInt(0), proposal: valid ? {
    proposedRetainedAmount: decimal(amount), retentionReason: reason || null, supportingReference: reference || null,
  } : null, obligation: amount !== null && gross !== null && amount <= gross ? decimal(gross - amount) : null };
}

export type RefundOperation = "createRefundPlan" | "authorizeRecipient" | "withdrawRefund" | "replaceRefund";
export type RefundFields = { amount: string; method: "CASH" | "BANK_TRANSFER"; purpose: string; recipient: string; reason: string; name: string };

export function refundTerms(details: Pick<SaleSettlementDetails, "refunds" | "recipientAuthorizations" | "originalRefundRecipient">, operation: RefundOperation, target: Pick<SettlementRefundDetails, "maximumReplacementAmount"> | undefined, fields: RefundFields) {
  const replacement = operation === "replaceRefund";
  const authorize = operation === "authorizeRecipient";
  const withdraw = operation === "withdrawRefund";
  const capacity = replacement ? target?.maximumReplacementAmount ?? null : authorize ? undefined : details.refunds?.operationalAvailable ?? null;
  const options = details.recipientAuthorizations.filter(record => record.planIntentId && (record.method === "CASH" || record.method === "BANK_TRANSFER") &&
    (replacement ? record.useForReplacement.allowed : record.useForNewPlan.allowed));
  const selected = options.find(record => record.id === fields.recipient);
  const amount = validateRefundAmount(fields.amount, capacity);
  const errors: Partial<Record<keyof RefundFields, string>> = {};
  if (!withdraw && amount.error) errors.amount = amount.error;
  if (!authorize && !withdraw && !fields.purpose.trim()) errors.purpose = "Enter a refund purpose.";
  if ((replacement || authorize || withdraw) && !fields.reason.trim()) errors.reason = "Enter a reason.";
  if (authorize && !fields.name.trim()) errors.name = "Enter the alternative recipient’s name.";
  if (!authorize && !withdraw && fields.recipient === "original" && !details.originalRefundRecipient) {
    errors.recipient = "The original customer could not be verified. Select an authorized alternative recipient or ask an administrator to review the sale.";
  }
  if (!authorize && !withdraw && fields.recipient !== "original" && (!selected ||
      selected.amount !== amount.amount || selected.method !== fields.method)) {
    errors.recipient = "Select an unused authorization that matches this amount and method.";
  }
  for (const key of ["name", "reason", "purpose"] as const) {
    if (fields[key].includes("\0") || fields[key].trim().length > (key === "name" ? 200 : 2_000)) errors[key] = "Enter valid text within the character limit.";
  }
  const recipient = selected ? { mode: "AUTHORIZED_ALTERNATIVE", recipientAuthorizationId: selected.id, planIntentId: selected.planIntentId }
    : { mode: "ORIGINAL_CUSTOMER" };
  return { options, selected, amount, capacity, errors, payload: {
    createRefundPlan: { amount: amount.amount, method: fields.method, purpose: fields.purpose.trim(), recipient },
    authorizeRecipient: { amount: amount.amount, method: fields.method, recipient: fields.name.trim(), authorizationReason: fields.reason.trim() },
    withdrawRefund: { withdrawalReason: fields.reason.trim() },
    replaceRefund: { replacementAmount: amount.amount, replacementMethod: fields.method,
      replacementPurpose: fields.purpose.trim(), replacementReason: fields.reason.trim(), recipient },
  }[operation] };
}
