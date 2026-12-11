import { collectionCents, collectionDecimal } from "./collection-money";

export type ExpenseInput = { amount: string; description: string; type?: "FUEL" | "OTHER" | "GENERAL"; vehicleId?: string };

export function parseCollectionExpense(expense: ExpenseInput | undefined) {
  if (!expense) return { cents: 0, description: "", type: undefined, vehicleId: undefined };
  if (typeof expense.amount !== "string" || typeof expense.description !== "string" || expense.description.length > 1000 ||
    (expense.type !== undefined && !["FUEL", "OTHER", "GENERAL"].includes(expense.type)) ||
    (expense.vehicleId !== undefined && (typeof expense.vehicleId !== "string" || expense.vehicleId.length > 100))) return null;
  const amount = collectionCents(expense.amount.trim() || "0");
  const description = expense.description.trim();
  if (amount === null || (amount > 0 && !description)) return null;
  return { cents: amount, description, type: amount > 0 ? expense.type : undefined, vehicleId: amount > 0 ? expense.vehicleId : undefined };
}

export function collectionCommissionCents(net: number, rate: string) {
  const hundredths = collectionCents(rate);
  if (hundredths === null || hundredths > 10000) throw new Error("Invalid collection commission rate.");
  return Number((BigInt(net) * BigInt(hundredths) + BigInt(5000)) / BigInt(10000));
}

export function reconcileCollectionExpenses(
  entries: readonly { gross: number; expense: number }[],
  shared: number,
  rate: string,
) {
  if (entries.some(entry => entry.expense > entry.gross)) return null;
  const gross = entries.reduce((sum, entry) => sum + entry.gross, 0);
  const entryExpenses = entries.reduce((sum, entry) => sum + entry.expense, 0);
  const entryNet = gross - entryExpenses;
  const net = entryNet - shared;
  if (net < 0) return null;
  const amount = collectionCommissionCents(net, rate);
  let runningNet = BigInt(0);
  let allocated = BigInt(0);
  const denominator = BigInt(entryNet);
  const allocations = entries.map(entry => {
    runningNet += BigInt(entry.gross - entry.expense);
    const cumulative = denominator ? (BigInt(amount) * runningNet + denominator / BigInt(2)) / denominator : BigInt(0);
    const share = Number(cumulative - allocated);
    allocated = cumulative;
    return collectionDecimal(share);
  });
  return { gross, entryExpenses, net, amount, allocations };
}
