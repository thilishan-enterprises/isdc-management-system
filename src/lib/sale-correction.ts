import { Prisma } from "@/generated/prisma/client";

const MAX_SALE_CENTS = BigInt("999999999999");

export class SaleCorrectionValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SaleCorrectionValidationError";
  }
}

export function saleCorrectionCents(value: unknown) {
  if (typeof value !== "string" || !/^\d{1,10}(?:\.\d{1,2})?$/.test(value)) {
    throw new SaleCorrectionValidationError("Enter a valid amount with up to two decimal places.");
  }
  const [whole, fraction = ""] = value.split(".");
  const cents = BigInt(whole) * BigInt(100) + BigInt(fraction.padEnd(2, "0"));
  if (cents > MAX_SALE_CENTS) {
    throw new SaleCorrectionValidationError("The amount is outside the supported sale range.");
  }
  return cents;
}

export function saleCorrectionMoney(cents: bigint) {
  if (cents < BigInt(0) || cents > MAX_SALE_CENTS) {
    throw new SaleCorrectionValidationError("The amount is outside the supported sale range.");
  }
  return `${cents / BigInt(100)}.${String(cents % BigInt(100)).padStart(2, "0")}`;
}

export type SaleCorrectionLineInput = {
  productId: string;
  productBrandId: string | null;
  quantity: number;
  unitPrice: string;
};

export function calculateCorrectedSaleTotal(lines: readonly SaleCorrectionLineInput[]) {
  if (!Array.isArray(lines) || lines.length < 1 || lines.length > 100) {
    throw new SaleCorrectionValidationError("A corrected sale must contain between 1 and 100 product lines.");
  }
  let total = BigInt(0);
  const identities = new Set<string>();
  for (const line of lines) {
    if (!line || typeof line.productId !== "string" || !line.productId || line.productId.length > 100 ||
        (line.productBrandId !== null && (typeof line.productBrandId !== "string" || !line.productBrandId || line.productBrandId.length > 100)) ||
        !Number.isSafeInteger(line.quantity) || line.quantity < 1 || line.quantity > 2_147_483_647) {
      throw new SaleCorrectionValidationError("One or more corrected product lines are invalid.");
    }
    const identity = `${line.productId}\u0000${line.productBrandId ?? ""}`;
    if (identities.has(identity)) {
      throw new SaleCorrectionValidationError("A product and brand can appear only once in the corrected sale.");
    }
    identities.add(identity);
    const unitPrice = saleCorrectionCents(line.unitPrice);
    if (unitPrice === BigInt(0)) {
      throw new SaleCorrectionValidationError("Selling prices must be greater than zero.");
    }
    total += unitPrice * BigInt(line.quantity);
    if (total > MAX_SALE_CENTS) {
      throw new SaleCorrectionValidationError("The corrected sale total is outside the supported range.");
    }
  }
  return saleCorrectionMoney(total);
}

export function calculateCorrectionFinancialImpact(input: {
  currentTotal: string;
  proposedTotal: string;
  advance: string;
  payments: readonly { amount: string; status: "POSTED" | "VOIDED" }[];
}) {
  const currentTotal = saleCorrectionCents(input.currentTotal);
  const proposedTotal = saleCorrectionCents(input.proposedTotal);
  const advance = saleCorrectionCents(input.advance);
  const payments = input.payments.reduce((sum, payment) =>
    payment.status === "POSTED" ? sum + saleCorrectionCents(payment.amount) : sum, BigInt(0));
  const received = advance + payments;
  if (received > MAX_SALE_CENTS) {
    throw new SaleCorrectionValidationError("Posted receipts exceed the supported financial range.");
  }
  const overpayment = received > proposedTotal ? received - proposedTotal : BigInt(0);
  return {
    currentTotal: saleCorrectionMoney(currentTotal),
    proposedTotal: saleCorrectionMoney(proposedTotal),
    advance: saleCorrectionMoney(advance),
    postedCollections: saleCorrectionMoney(payments),
    grossReceived: saleCorrectionMoney(received),
    currentOutstanding: saleCorrectionMoney(currentTotal > received ? currentTotal - received : BigInt(0)),
    proposedOutstanding: saleCorrectionMoney(proposedTotal > received ? proposedTotal - received : BigInt(0)),
    overpayment: saleCorrectionMoney(overpayment),
    blockedByOverpayment: overpayment > BigInt(0),
  };
}

function parseSaleDay(value: unknown) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isNaN(date.valueOf()) || date.toISOString().slice(0, 10) !== value ? null : date;
}

function addAnchoredMonths(anchor: Date, offset: number) {
  const targetMonth = anchor.getUTCMonth() + offset;
  const targetYear = anchor.getUTCFullYear() + Math.floor(targetMonth / 12);
  const normalizedMonth = ((targetMonth % 12) + 12) % 12;
  const lastDay = new Date(Date.UTC(targetYear, normalizedMonth + 1, 0)).getUTCDate();
  const day = Math.min(anchor.getUTCDate(), lastDay);
  return new Date(Date.UTC(targetYear, normalizedMonth, day)).toISOString().slice(0, 10);
}

export function planCorrectedInstallments(input: {
  currentInstallments: readonly { installmentNumber: number }[];
  outstanding: string;
  monthlyAmount: string;
  firstDueDate: string;
}) {
  const outstanding = saleCorrectionCents(input.outstanding);
  const monthlyAmount = saleCorrectionCents(input.monthlyAmount);
  const anchor = parseSaleDay(input.firstDueDate);
  if (monthlyAmount === BigInt(0) || !anchor || !Array.isArray(input.currentInstallments) ||
      input.currentInstallments.some(row => !Number.isSafeInteger(row.installmentNumber) || row.installmentNumber < 1)) {
    throw new SaleCorrectionValidationError("Enter valid remaining installment terms.");
  }
  const lastNumber = input.currentInstallments.reduce((maximum, row) => Math.max(maximum, row.installmentNumber), 0);
  const planned = [];
  let remainder = outstanding;
  for (let offset = 0; remainder > BigInt(0); offset += 1) {
    if (offset >= 1_200 || lastNumber + offset + 1 > 2_147_483_647) {
      throw new SaleCorrectionValidationError("The remaining schedule exceeds the supported number of installments.");
    }
    const amount = remainder < monthlyAmount ? remainder : monthlyAmount;
    planned.push({
      installmentNumber: lastNumber + offset + 1,
      dueDate: addAnchoredMonths(anchor, offset),
      scheduledAmount: saleCorrectionMoney(amount),
    });
    remainder -= amount;
  }
  return planned;
}

export function planInventoryQuantityDelta(input: {
  current: readonly { productId: string; productBrandId: string | null; quantity: number; stockDeducted: boolean }[];
  proposed: readonly { productId: string; productBrandId: string | null; quantity: number }[];
}) {
  const quantities = new Map<string, { productId: string; productBrandId: string | null; currentQuantity: number; currentIssued: number; deferred: boolean; proposedIssued: number }>();
  for (const line of input.current) {
    const key = `${line.productId}\u0000${line.productBrandId ?? ""}`;
    const entry = quantities.get(key) ?? { productId: line.productId, productBrandId: line.productBrandId, currentQuantity: 0, currentIssued: 0, deferred: false, proposedIssued: 0 };
    entry.currentQuantity += line.quantity;
    if (line.stockDeducted) entry.currentIssued += line.quantity;
    else entry.deferred = true;
    quantities.set(key, entry);
  }
  for (const line of input.proposed) {
    const key = `${line.productId}\u0000${line.productBrandId ?? ""}`;
    const entry = quantities.get(key) ?? { productId: line.productId, productBrandId: line.productBrandId, currentQuantity: 0, currentIssued: 0, deferred: false, proposedIssued: 0 };
    entry.proposedIssued += line.quantity;
    quantities.set(key, entry);
  }
  return [...quantities.values()]
    .map((entry) => {
      const deferredStateConflict = entry.deferred && entry.proposedIssued !== entry.currentQuantity;
      const issueDelta = entry.deferred ? 0 : entry.proposedIssued - entry.currentIssued;
      return { ...entry, issueDelta, deferredStateConflict };
    })
    .filter((entry) => entry.issueDelta !== 0 || entry.deferredStateConflict)
    .sort((a, b) => a.productId.localeCompare(b.productId) || (a.productBrandId ?? "").localeCompare(b.productBrandId ?? ""));
}

export function saleCorrectionDecimal(cents: bigint) {
  return new Prisma.Decimal(saleCorrectionMoney(cents));
}
