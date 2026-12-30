import { calculateCorrectionFinancialImpact, planCorrectedInstallments, saleCorrectionCents, saleCorrectionMoney } from "@/lib/sale-correction-core";

export type SaleEditPreviewLine = {
  productId: string;
  productBrandId: string | null;
  quantity: number;
  unitPrice: string;
};

export function calculateSaleEditPreview(input: {
  advancePayment: string;
  postedPayments: string;
  currentInstallments: readonly { installmentNumber: number }[];
  monthlyAmount: string;
  firstDueDate: string;
  lines: readonly SaleEditPreviewLine[];
}) {
  if (!input.lines.length || input.lines.length > 100) return null;
  const identities = new Set<string>();
  let totalCents = BigInt(0);
  try {
    for (const line of input.lines) {
      if (!Number.isSafeInteger(line.quantity) || line.quantity < 1 || line.quantity > 2_147_483_647) return null;
      const identity = `${line.productId}\u0000${line.productBrandId ?? ""}`;
      if (identities.has(identity)) return null;
      identities.add(identity);
      const unitCents = saleCorrectionCents(line.unitPrice);
      if (unitCents === BigInt(0)) return null;
      totalCents += unitCents * BigInt(line.quantity);
    }
    const total = saleCorrectionMoney(totalCents);
    const impact = calculateCorrectionFinancialImpact({
      currentTotal: total,
      proposedTotal: total,
      advance: input.advancePayment,
      payments: [{ amount: input.postedPayments, status: "POSTED" }],
    });
    const schedule = planCorrectedInstallments({
      currentInstallments: input.currentInstallments,
      outstanding: impact.proposedOutstanding,
      monthlyAmount: input.monthlyAmount,
      firstDueDate: input.firstDueDate,
    });
    return {
      total,
      received: impact.grossReceived,
      outstanding: impact.proposedOutstanding,
      lineCount: input.lines.length,
      overpaid: impact.blockedByOverpayment,
      schedule,
    };
  } catch {
    return null;
  }
}
