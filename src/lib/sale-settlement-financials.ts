import { Prisma } from "@/generated/prisma/client";
import type { SaleRefundStatus } from "@/generated/prisma/enums";

const Decimal = Prisma.Decimal.clone({ precision: 50 });
const maximum = new Decimal("9999999999.99");

export function parseSettlementMoney(value: string) {
  if (!/^[0-9]{1,10}(?:\.[0-9]{1,2})?$/.test(value)) {
    throw new Error("INVALID_MONEY");
  }
  const amount = new Decimal(value);
  if (amount.gt(maximum)) throw new Error("MONEY_OVERFLOW");
  return amount;
}

export function fitsRefundReservation(
  amount: string, available: Prisma.Decimal, originalReservation?: Prisma.Decimal,
) {
  return available.plus(originalReservation ?? 0).gte(parseSettlementMoney(amount));
}

type Refund = {
  id: string;
  amount: string;
  status: SaleRefundStatus;
  initiatedAt?: unknown;
  paidAt?: unknown;
  confirmedByUserId?: string | null;
  failedAt?: unknown;
  failureReason?: string | null;
  terminalAt?: unknown;
  terminalByUserId?: string | null;
  terminalReason?: string | null;
  reversals: readonly { id: string; amount: string; awaitingClearance?: boolean }[];
};

function isEarlierTimestamp(value: unknown, minimum: unknown) {
  return value instanceof Date && minimum instanceof Date && value < minimum;
}

export function calculateSettlementFinancials(input: {
  advance: string;
  payments: readonly { amount: string; status: "POSTED" | "VOIDED" }[];
  retained: string;
  refunds: readonly Refund[];
}) {
  const zero = new Decimal(0);
  const posted = input.payments.reduce((sum, payment) =>
    payment.status === "POSTED" ? sum.plus(parseSettlementMoney(payment.amount)) : sum, zero);
  const gross = parseSettlementMoney(input.advance).plus(posted);
  if (gross.gt(maximum)) throw new Error("MONEY_OVERFLOW");
  const retained = parseSettlementMoney(input.retained);
  let disbursed = zero;
  let reversed = zero;
  let reserved = zero;
  let unclearedRecovery = zero;
  const refundIds = new Set<string>();
  const reversalIds = new Set<string>();
  const inconsistent = () => { throw new Error("INCONSISTENT_FINANCIAL_EVIDENCE"); };

  for (const refund of input.refunds) {
    const amount = parseSettlementMoney(refund.amount);
    if (amount.isZero() || refundIds.has(refund.id)) inconsistent();
    refundIds.add(refund.id);
    if (refund.status === "PAID" || refund.status === "PARTIALLY_REVERSED" || refund.status === "REVERSED") {
      if (!refund.initiatedAt || !refund.paidAt || !refund.confirmedByUserId || refund.failedAt ||
          refund.failureReason != null || isEarlierTimestamp(refund.paidAt, refund.initiatedAt)) inconsistent();
      let refundReversed = zero;
      for (const reversal of refund.reversals) {
        const reversalAmount = parseSettlementMoney(reversal.amount);
        if (reversalAmount.isZero() || reversalIds.has(reversal.id)) inconsistent();
        reversalIds.add(reversal.id);
        refundReversed = refundReversed.plus(reversalAmount);
        if (reversal.awaitingClearance) unclearedRecovery = unclearedRecovery.plus(reversalAmount);
      }
      if (refundReversed.gt(amount) ||
          (refund.status === "PAID" && !refundReversed.isZero()) ||
          (refund.status === "PARTIALLY_REVERSED" && (refundReversed.isZero() || refundReversed.eq(amount))) ||
          (refund.status === "REVERSED" && !refundReversed.eq(amount))) inconsistent();
      disbursed = disbursed.plus(amount);
      reversed = reversed.plus(refundReversed);
    } else {
      if (refund.paidAt || refund.confirmedByUserId || refund.reversals.length) inconsistent();
      if (refund.status === "WITHDRAWN" || refund.status === "SUPERSEDED") {
        if (refund.initiatedAt || refund.failedAt || refund.failureReason != null ||
            !refund.terminalAt || !refund.terminalByUserId || !refund.terminalReason?.trim()) inconsistent();
      } else if (refund.status === "FAILED") {
        if (!refund.initiatedAt || !refund.failedAt || !refund.failureReason?.trim() ||
            isEarlierTimestamp(refund.failedAt, refund.initiatedAt)) inconsistent();
      } else if (refund.status === "PLANNED" || refund.status === "INITIATED") {
        if (refund.failedAt || refund.failureReason != null || Boolean(refund.initiatedAt) !== (refund.status === "INITIATED")) inconsistent();
        reserved = reserved.plus(amount);
      } else inconsistent();
    }
  }

  const obligation = gross.minus(retained);
  const net = disbursed.minus(reversed);
  const remaining = obligation.minus(net);
  const available = remaining.minus(reserved);
  const operationalAvailable = available.minus(unclearedRecovery);
  if (obligation.lt(0) || net.lt(0) || operationalAvailable.lt(0)) inconsistent();
  return { posted, gross, retained, obligation, disbursed, reversed, net, remaining, reserved, available,
    unclearedRecovery, operationalAvailable };
}
