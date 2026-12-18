// Amounts fit within Decimal(12, 2) and within JavaScript's safe integer range.
export function collectionCents(value: string) {
  if (!/^\d{1,10}(?:\.\d{1,2})?$/.test(value)) return null;
  const [whole, fraction = ""] = value.split(".");
  return Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
}

export function collectionDecimal(cents: number) {
  return `${Math.trunc(cents / 100)}.${String(cents % 100).padStart(2, "0")}`;
}

export function allocateCollection<T extends { remaining: number }>(installments: T[], amount: number) {
  let unapplied = amount;
  const allocations = [];
  for (const installment of installments) {
    if (unapplied <= 0) break;
    const applied = Math.min(installment.remaining, unapplied);
    if (applied > 0) allocations.push({ ...installment, applied });
    unapplied -= applied;
  }
  return { allocations, unapplied };
}

export function overdueCollectionCents<T extends { due: string; remaining: number }>(installments: T[], collectionDay: string) {
  return installments.reduce((sum, installment) =>
    installment.due <= collectionDay && installment.remaining > 0
      ? sum + installment.remaining
      : sum, 0);
}

export function remainingCollectionCents<T extends { amount: number; status: string }>(scheduled: number, allocations: T[]) {
  return scheduled - allocations.reduce((sum, allocation) =>
    allocation.status === "POSTED" ? sum + allocation.amount : sum, 0);
}

export function collectionAmountShortcut(cents: number) {
  return collectionDecimal(cents);
}

export function compareAllocationToInstallmentDue(actual: string, due: string) {
  const actualCents = collectionCents(actual);
  const dueCents = collectionCents(due);
  if (actualCents === null || dueCents === null) return null;
  return actualCents > dueCents
    ? "Overpaid"
    : actualCents < dueCents
      ? "Underpaid"
      : "Exact Payment";
}

export function collectionBalanceAfter(beforeCents: number, paymentCents: number) {
  const remainingCents = beforeCents - paymentCents;
  return { settled: remainingCents === 0, remainingCents };
}

const businessFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Colombo", year: "numeric", month: "2-digit", day: "2-digit",
});

export function collectionDay(date = new Date()) {
  return businessFormatter.format(date);
}

export function collectionDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const result = new Date(`${value}T00:00:00+05:30`);
  return !Number.isNaN(result.valueOf()) && collectionDay(result) === value ? result : null;
}

export const collectionDayMs = 86_400_000;
