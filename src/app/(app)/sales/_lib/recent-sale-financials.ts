import { parseMoneyToCents } from "./calculations";

type InstallmentAmount = { scheduledAmount: string };

export function calculateRecentSaleFinancials(input: {
  totalAmount: string;
  advancePayment: string;
  postedPayments: readonly { amount: string }[];
  installments: readonly InstallmentAmount[];
}) {
  const totalCents = parseMoneyToCents(input.totalAmount) ?? 0;
  const advanceCents = parseMoneyToCents(input.advancePayment) ?? 0;
  const collectedCents = input.postedPayments.reduce(
    (sum, payment) => sum + (parseMoneyToCents(payment.amount) ?? 0),
    0,
  );
  const scheduledCents = input.installments.map(
    (entry) => parseMoneyToCents(entry.scheduledAmount) ?? 0,
  );
  const regularInstallmentCents =
    scheduledCents.length > 1 &&
    scheduledCents
      .slice(0, -1)
      .every((amount) => amount === scheduledCents[0])
      ? scheduledCents[0]
      : null;

  return {
    totalCents,
    advanceCents,
    collectedCents,
    outstandingCents: Math.max(0, totalCents - advanceCents - collectedCents),
    regularInstallmentCents,
    finalInstallmentCents:
      scheduledCents.length > 0
        ? scheduledCents[scheduledCents.length - 1]
        : null,
  };
}
