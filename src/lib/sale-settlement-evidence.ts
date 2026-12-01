import { createHash } from "node:crypto";
import { calculateSettlementFinancials, parseSettlementMoney } from "./sale-settlement-financials";

export function canonicalSettlementEvidence(
  saleId: string,
  advance: string,
  postedPayments: readonly { id: string; amount: string }[],
) {
  const seen = new Set<string>();
  const payments = postedPayments.map(({ id, amount }) => {
    if (!id || seen.has(id)) throw new Error("INCONSISTENT_FINANCIAL_EVIDENCE");
    seen.add(id);
    return { id, amount: parseSettlementMoney(amount).toFixed(2) };
  }).sort((left, right) => left.id < right.id ? -1 : left.id > right.id ? 1 : 0);
  const evidence = { version: 1, saleId, advance: parseSettlementMoney(advance).toFixed(2), payments };
  const totals = calculateSettlementFinancials({
    advance,
    payments: payments.map(({ amount }) => ({ amount, status: "POSTED" })),
    retained: "0",
    refunds: [],
  });
  return {
    evidence,
    digest: createHash("sha256").update(JSON.stringify(evidence)).digest("hex"),
    posted: totals.posted.toFixed(2),
    gross: totals.gross.toFixed(2),
  };
}
