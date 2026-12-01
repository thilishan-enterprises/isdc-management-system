import { calculateSettlementFinancials } from "./sale-settlement-financials";
import type { SettlementRefundSummary } from "./sale-settlement-details";

export function summarizeSettlementRefunds(
  gross: string, retained: string, refunds: Parameters<typeof calculateSettlementFinancials>[0]["refunds"],
): SettlementRefundSummary {
  // The gross is the obligation basis here. It is not an advance-payment record.
  const totals = calculateSettlementFinancials({ advance: gross, payments: [], retained, refunds });
  return {
    disbursed: totals.disbursed.toFixed(2), reversed: totals.reversed.toFixed(2),
    netRefunded: totals.net.toFixed(2), reserved: totals.reserved.toFixed(2),
    remaining: totals.remaining.toFixed(2), unreserved: totals.available.toFixed(2),
    unclearedRecovery: totals.unclearedRecovery.toFixed(2), operationalAvailable: totals.operationalAvailable.toFixed(2),
  };
}
