import "server-only";

import { createHash, randomUUID } from "node:crypto";
import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { acquireSaleLifecycleLock } from "@/lib/sale-lifecycle-lock";
import { assertSaleFinancialMutationAllowed } from "@/lib/sale-cancellation";
import { changeCost, costPoolSelect, restoredCost } from "@/lib/inventory-cost";
import { lockInventoryProducts } from "@/lib/inventory-lock";
import { commissionDifference, lockEmployeeCommission } from "@/lib/employee-commission-adjustment";
import { salesCommissionAmount } from "@/lib/employee-commission-money";
import { allocateCommissionPayment, applyCommissionCredits, commissionBalances, decimalCents, monetaryCents, remainingSettlementAssumption, reverseSettlementAssumption } from "@/lib/employee-commission-balances";
import {
  calculateCorrectedSaleTotal,
  calculateCorrectionFinancialImpact,
  planCorrectedInstallments,
  saleCorrectionCents,
} from "@/lib/sale-correction";

const ACTIVE_CANCELLATIONS = ["REQUESTED", "APPROVED", "SETTLEMENT_PENDING"] as const;

export type SaleCorrectionDraft = {
  saleId: string;
  requestKey: string;
  reason: string;
  expectedUpdatedAt: string;
  salesEmployeeId: string;
  inventoryRecordingErrorConfirmed?: boolean;
  lines: Array<{ saleItemId?: string; productId: string; productBrandId: string | null; quantity: number; unitPrice: string }>;
  monthlyAmount: string;
  firstDueDate: string;
};

type NormalizedDraft = SaleCorrectionDraft & { reason: string; inventoryRecordingErrorConfirmed: boolean; lines: Array<{ saleItemId?: string; productId: string; productBrandId: string | null; quantity: number; unitPrice: string }> };
type ActionResult<T = never> = { success: true; value: T } | { success: false; error: string };

export type HistoricalSaleReconciliationScope = {
  billNumber: "3481";
  productName: "Vintage Putu";
  correctUnitPrice: "19900.00";
  saleItemId: string;
};

const saleSelect = {
  id: true,
  billNumber: true,
  status: true,
  saleDate: true,
  collectionSuspendedAt: true,
  updatedAt: true,
  totalAmount: true,
  advancePayment: true,
  salesEmployeeId: true,
  salesEmployee: { select: { fullName: true } },
  items: {
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: {
      id: true,
      productId: true,
      productBrandId: true,
      productName: true,
      effective: true,
      quantity: true,
      unitPrice: true,
      lineTotal: true,
      stockDeducted: true,
      product: { select: { id: true, name: true, isActive: true, stockInitialized: true, ...costPoolSelect, salesCommission: true } },
      productBrand: { select: { id: true, productId: true, isActive: true, stockInitialized: true, ...costPoolSelect, salesCommission: true, brand: { select: { name: true, isActive: true } } } },
      commissionSources: { orderBy: [{ postedAt: "desc" }, { id: "desc" }], select: { id: true, employeeId: true, businessDate: true, quantity: true, unitCommission: true, amount: true, postedAt: true } },
      inventoryMovements: {
        where: { direction: "OUT", type: { in: ["SALE_ISSUE", "SALE_CORRECTION"] } },
        orderBy: [{ postingOrder: "desc" }, { id: "desc" }],
        select: {
          id: true, type: true, quantity: true, postingOrder: true, movementCost: true,
          correctionRestorations: { where: { type: "SALE_CORRECTION", direction: "IN" }, select: { quantity: true } },
          correction: { select: { sequence: true } },
        },
      },
    },
  },
  payments: {
    where: { status: "POSTED" },
    orderBy: [{ paymentDate: "asc" }, { createdAt: "asc" }, { id: "asc" }],
    select: { id: true, amount: true, status: true, updatedAt: true },
  },
  installments: {
    where: { scheduleCurrent: true },
    orderBy: [{ dueDate: "asc" }, { installmentNumber: "asc" }, { id: "asc" }],
    select: {
      id: true,
      installmentNumber: true,
      dueDate: true,
      scheduledAmount: true,
      allocations: {
        where: { payment: { status: "POSTED" } },
        orderBy: [{ paymentId: "asc" }, { id: "asc" }],
        select: { id: true, amount: true, paymentId: true },
      },
    },
  },
  cancellations: {
    where: { status: { in: [...ACTIVE_CANCELLATIONS] } },
    select: { id: true, status: true },
  },
} satisfies Prisma.SaleSelect;

type CorrectionSale = Prisma.SaleGetPayload<{ select: typeof saleSelect }>;
function currentSalesCommissionSource(item: CorrectionSale["items"][number], employeeId: string | null) {
  return employeeId ? item.commissionSources.find((source) => source.employeeId === employeeId) ?? null : null;
}
type CommissionAdjustmentSnapshot = { sourceId: string; revision: number; amount: Prisma.Decimal };
type AddedCatalogueEntry = {
  product: { id: string; name: string; isActive: boolean; stockInitialized: boolean; stockQuantity: number; knownInventoryCost: Prisma.Decimal; inventoryCostKnown: boolean; salesCommission: Prisma.Decimal | null };
  brand: { id: string; productId: string; isActive: boolean; stockInitialized: boolean; stockQuantity: number; knownInventoryCost: Prisma.Decimal; inventoryCostKnown: boolean; salesCommission: Prisma.Decimal | null; brand: { name: string; isActive: boolean } } | null;
  hasVariants: boolean;
};
const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const money = (value: Prisma.Decimal) => value.toFixed(2);
const day = (value: Date) => value.toISOString().slice(0, 10);

async function latestCommissionAdjustments(db: Pick<Prisma.TransactionClient, "employeeCommissionAdjustment">, sourceIds: string[]) {
  if (!sourceIds.length) return new Map<string, CommissionAdjustmentSnapshot>();
  const rows = await db.employeeCommissionAdjustment.findMany({
    where: { sourceType: "SALES", sourceId: { in: sourceIds } },
    orderBy: [{ sourceId: "asc" }, { revision: "desc" }],
    select: { sourceId: true, revision: true, amount: true },
  });
  const latest = new Map<string, CommissionAdjustmentSnapshot>();
  for (const row of rows) if (!latest.has(row.sourceId)) latest.set(row.sourceId, row);
  return latest;
}

async function loadAddedCatalogue(db: Pick<Prisma.TransactionClient, "product" | "productBrand">, draft: NormalizedDraft) {
  const entries = new Map<string, AddedCatalogueEntry>();
  for (const line of draft.lines) {
    const key = `${line.productId}\u0000${line.productBrandId ?? ""}`;
    if (entries.has(key)) continue;
    const product = await db.product.findUnique({ where: { id: line.productId }, select: {
      id: true, name: true, isActive: true, stockInitialized: true,
      ...costPoolSelect, salesCommission: true, _count: { select: { productBrands: true } },
    } });
    if (!product) continue;
    const brand = line.productBrandId ? await db.productBrand.findUnique({ where: { id: line.productBrandId }, select: {
      id: true, productId: true, isActive: true, stockInitialized: true,
      ...costPoolSelect, salesCommission: true, brand: { select: { name: true, isActive: true } },
    } }) : null;
    entries.set(key, { product, brand, hasVariants: product._count.productBrands > 0 });
  }
  return entries;
}

function payloadDigestForDraft(draft: NormalizedDraft) {
  return digest({
    version: 1,
    saleId: draft.saleId,
    reason: draft.reason,
    expectedUpdatedAt: draft.expectedUpdatedAt,
    salesEmployeeId: draft.salesEmployeeId,
    ...(draft.inventoryRecordingErrorConfirmed ? { inventoryRecordingErrorConfirmed: true } : {}),
    lines: draft.lines,
    monthlyAmount: draft.monthlyAmount,
    firstDueDate: draft.firstDueDate,
  });
}

function normalizeDraft(value: unknown): NormalizedDraft | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const input = value as Partial<SaleCorrectionDraft>;
  if (typeof input.saleId !== "string" || !input.saleId.trim() || input.saleId.length > 100 ||
      typeof input.requestKey !== "string" || !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(input.requestKey) ||
      typeof input.reason !== "string" || input.reason.trim().length < 5 || input.reason.trim().length > 2_000 ||
      typeof input.expectedUpdatedAt !== "string" || !Number.isFinite(Date.parse(input.expectedUpdatedAt)) ||
      typeof input.salesEmployeeId !== "string" || input.salesEmployeeId.length > 100 ||
      (input.inventoryRecordingErrorConfirmed !== undefined && typeof input.inventoryRecordingErrorConfirmed !== "boolean") ||
      new Date(input.expectedUpdatedAt).toISOString() !== input.expectedUpdatedAt ||
      typeof input.monthlyAmount !== "string" || typeof input.firstDueDate !== "string" ||
      !Array.isArray(input.lines) || input.lines.length < 1 || input.lines.length > 100) return null;
  const lines: NormalizedDraft["lines"] = [];
  for (const raw of input.lines) {
    if (!raw || (raw.saleItemId !== undefined && (typeof raw.saleItemId !== "string" || !raw.saleItemId.trim() || raw.saleItemId.length > 100)) ||
        typeof raw.productId !== "string" || !raw.productId.trim() || raw.productId.length > 100 ||
        (raw.productBrandId !== null && (typeof raw.productBrandId !== "string" || !raw.productBrandId.trim() || raw.productBrandId.length > 100)) ||
        !Number.isSafeInteger(raw.quantity) || raw.quantity < 1 || raw.quantity > 2_147_483_647 || typeof raw.unitPrice !== "string") return null;
    try {
      if (saleCorrectionCents(raw.unitPrice) <= BigInt(0)) return null;
    } catch { return null; }
    lines.push({ ...(raw.saleItemId ? { saleItemId: raw.saleItemId.trim() } : {}), productId: raw.productId.trim(), productBrandId: raw.productBrandId, quantity: raw.quantity, unitPrice: raw.unitPrice.trim() });
  }
  if (new Set(lines.flatMap((line) => line.saleItemId ? [line.saleItemId] : [])).size !== lines.filter((line) => line.saleItemId).length ||
      new Set(lines.map((line) => `${line.productId}\u0000${line.productBrandId ?? ""}`)).size !== lines.length) return null;
  lines.sort((a, b) => (a.saleItemId ?? "").localeCompare(b.saleItemId ?? "") || a.productId.localeCompare(b.productId) || (a.productBrandId ?? "").localeCompare(b.productBrandId ?? ""));
  try {
    if (saleCorrectionCents(input.monthlyAmount) <= BigInt(0)) return null;
  } catch { return null; }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.firstDueDate) ||
      new Date(`${input.firstDueDate}T00:00:00.000Z`).toISOString().slice(0, 10) !== input.firstDueDate) return null;
  return {
    saleId: input.saleId.trim(),
    requestKey: input.requestKey.toLowerCase(),
    reason: input.reason.trim(),
    expectedUpdatedAt: input.expectedUpdatedAt,
    salesEmployeeId: input.salesEmployeeId.trim(),
    inventoryRecordingErrorConfirmed: input.inventoryRecordingErrorConfirmed === true,
    lines,
    monthlyAmount: input.monthlyAmount,
    firstDueDate: input.firstDueDate,
  };
}

function currentStateEvidence(sale: CorrectionSale, latestAdjustments: Map<string, CommissionAdjustmentSnapshot>) {
  return {
    id: sale.id,
    billNumber: sale.billNumber,
    status: sale.status,
    collectionSuspendedAt: sale.collectionSuspendedAt?.toISOString() ?? null,
    updatedAt: sale.updatedAt.toISOString(),
    totalAmount: money(sale.totalAmount),
    advancePayment: money(sale.advancePayment),
    salesEmployeeId: sale.salesEmployeeId,
    items: sale.items.map((item) => ({
      id: item.id,
      productId: item.productId,
      productBrandId: item.productBrandId,
      productName: item.productName,
      quantity: item.quantity,
      unitPrice: money(item.unitPrice),
      lineTotal: money(item.lineTotal),
      effective: item.effective,
      stockDeducted: item.stockDeducted,
      inventoryPool: item.productBrand ? {
        id: item.productBrand.id, productId: item.productBrand.productId, active: item.productBrand.isActive && item.productBrand.brand.isActive,
        initialized: item.productBrand.stockInitialized, quantity: item.productBrand.stockQuantity,
        knownInventoryCost: item.productBrand.knownInventoryCost.toFixed(2), inventoryCostKnown: item.productBrand.inventoryCostKnown,
        salesCommission: item.productBrand.salesCommission?.toFixed(2) ?? null,
      } : {
        id: item.product.id, productId: item.product.id, active: item.product.isActive,
        initialized: item.product.stockInitialized, quantity: item.product.stockQuantity,
        knownInventoryCost: item.product.knownInventoryCost.toFixed(2), inventoryCostKnown: item.product.inventoryCostKnown,
        salesCommission: item.product.salesCommission?.toFixed(2) ?? null,
      },
      commissionSources: item.commissionSources.map((source) => ({ id: source.id, employeeId: source.employeeId, quantity: source.quantity,
        unitCommission: source.unitCommission?.toFixed(2) ?? null, amount: source.amount?.toFixed(2) ?? null, postedAt: source.postedAt.toISOString() })),
      outboundMovements: item.inventoryMovements.map((movement) => ({
        id: movement.id, type: movement.type, correctionSequence: movement.correction?.sequence ?? null, quantity: movement.quantity,
        postingOrder: movement.postingOrder?.toString() ?? null, movementCost: movement.movementCost?.toFixed(2) ?? null,
        restoredQuantity: movement.correctionRestorations.reduce((sum, restoration) => sum + restoration.quantity, 0),
      })),
    })),
    payments: sale.payments.map((payment) => ({ id: payment.id, amount: money(payment.amount), updatedAt: payment.updatedAt.toISOString() })),
    installments: sale.installments.map((installment) => ({
      id: installment.id,
      installmentNumber: installment.installmentNumber,
      dueDate: day(installment.dueDate),
      scheduledAmount: money(installment.scheduledAmount),
      allocations: installment.allocations.map((allocation) => ({
        id: allocation.id,
        paymentId: allocation.paymentId,
        amount: money(allocation.amount),
      })),
    })),
    activeCancellations: sale.cancellations,
    latestCommissionAdjustments: [...latestAdjustments.values()].map((entry) => ({ sourceId: entry.sourceId, revision: entry.revision, amount: money(entry.amount) })),
  };
}

type CommissionPostingEvidence = {
  payments: Array<{ id: string; employeeId: string; kind: string; postedAt: string; amount: string; allocations: Array<{ businessDate: string; amount: string }> }>;
  balances: Array<{ employeeId: string; days: Array<{ businessDate: string; earned: string; unpaid: string; paid: string; unresolved: number }> }>;
};

async function commissionPostingEvidence(db: Prisma.TransactionClient, employeeIds: string[]): Promise<CommissionPostingEvidence> {
  const ids = [...new Set(employeeIds.filter(Boolean))].sort();
  if (!ids.length) return { payments: [], balances: [] };
  const [payments, balances] = await Promise.all([
    db.employeeCommissionPayment.findMany({ where: { employeeId: { in: ids } }, orderBy: [{ employeeId: "asc" }, { postedAt: "asc" }, { id: "asc" }],
      select: { id: true, employeeId: true, kind: true, postedAt: true, amount: true,
        allocations: { orderBy: [{ businessDate: "asc" }, { paymentId: "asc" }], select: { businessDate: true, amount: true } } } }),
    Promise.all(ids.map(async (employeeId) => ({ employeeId, days: await commissionBalances(employeeId, db) }))),
  ]);
  return { payments: payments.map((payment) => ({ id: payment.id, employeeId: payment.employeeId, kind: payment.kind,
    postedAt: payment.postedAt.toISOString(), amount: money(payment.amount), allocations: payment.allocations.map((allocation) => ({
      businessDate: day(allocation.businessDate), amount: money(allocation.amount) })) })),
    balances: balances.map(({ employeeId, days }) => ({ employeeId, days: days.map((row) => ({ businessDate: day(row.businessDate),
      earned: money(row.earned), unpaid: money(row.unpaid), paid: money(row.paid), unresolved: row.unresolved })) })) };
}

function stateFailure(sale: CorrectionSale, expectedUpdatedAt: string) {
  if (sale.updatedAt.toISOString() !== expectedUpdatedAt) return "This sale changed after it was opened. Reload and review it again.";
  if (sale.status !== "ACTIVE") return "Financial corrections are available only for active, nonterminal sales.";
  if (sale.cancellations.length) return "This sale has an active cancellation operation. Resolve it before making a correction.";
  return null;
}

function assertHistoricalReconciliationScope(sale: CorrectionSale, draft: NormalizedDraft, scope: HistoricalSaleReconciliationScope) {
  if (scope.billNumber !== "3481" || scope.productName !== "Vintage Putu" || scope.correctUnitPrice !== "19900.00" || sale.billNumber.trim() !== scope.billNumber) {
    throw new Error("Historical reconciliation scope does not match bill 3481.");
  }
  const effectiveItems = sale.items.filter((item) => item.effective);
  const target = effectiveItems.find((item) => item.id === scope.saleItemId);
  if (!target || target.productName.trim() !== scope.productName) throw new Error("Historical reconciliation target is not the effective Vintage Putu line.");
  const proposed = draft.lines.find((line) => line.saleItemId === target.id);
  if (!proposed || proposed.productId !== target.productId || proposed.productBrandId !== target.productBrandId || proposed.quantity !== target.quantity || proposed.unitPrice !== scope.correctUnitPrice) {
    throw new Error("Historical reconciliation may only set the identified Vintage Putu line to LKR 19,900.00.");
  }
  if (draft.lines.length !== effectiveItems.length || draft.salesEmployeeId !== (sale.salesEmployeeId ?? "") || draft.lines.some((line) => {
    const current = effectiveItems.find((item) => item.id === line.saleItemId);
    return !current || current.productId !== line.productId || current.productBrandId !== line.productBrandId || current.quantity !== line.quantity ||
      (current.id !== target.id && money(current.unitPrice) !== line.unitPrice);
  })) throw new Error("Historical reconciliation cannot change products, quantities, brands, or salesperson attribution.");
  for (const item of effectiveItems) {
    if (item.id !== target.id && BigInt(item.quantity) * saleCorrectionCents(money(item.unitPrice)) !== saleCorrectionCents(money(item.lineTotal))) {
      throw new Error("Another sale line is inconsistent; the one-time bill 3481 reconciliation cannot proceed.");
    }
  }
  const storedLines = effectiveItems.reduce((sum, item) => sum + saleCorrectionCents(money(item.lineTotal)), BigInt(0));
  const targetLineMatches = BigInt(target.quantity) * saleCorrectionCents(scope.correctUnitPrice) === saleCorrectionCents(money(target.lineTotal));
  if (targetLineMatches) {
    if (target.quantity === 1 && money(target.unitPrice) === scope.correctUnitPrice &&
        effectiveItems.length === 2 && storedLines === saleCorrectionCents("46700.00") &&
        money(sale.totalAmount) === "56600.00" && effectiveItems.some((item) =>
          item.productName.trim() === "Steel Half Amlari" && item.quantity === 1 && money(item.unitPrice) === "26800.00")) return;
    throw new Error("The sale does not match the reviewed parent-total-only discrepancy.");
  }
  if (storedLines !== saleCorrectionCents(money(sale.totalAmount))) {
    throw new Error("The stored sale total has an unexpected inconsistency outside the approved stale-line pattern.");
  }
}

function calculateReview(sale: CorrectionSale, draft: NormalizedDraft, latestAdjustments: Map<string, CommissionAdjustmentSnapshot>, catalogue: Map<string, AddedCatalogueEntry>, commissionEvidence: CommissionPostingEvidence, historicalScope?: HistoricalSaleReconciliationScope) {
  const unavailable = stateFailure(sale, draft.expectedUpdatedAt);
  if (unavailable) throw new Error(unavailable);
  if (historicalScope) assertHistoricalReconciliationScope(sale, draft, historicalScope);
  const effectiveItems = sale.items.filter((item) => item.effective);
  let recordedLineTotal = BigInt(0);
  for (const item of effectiveItems) {
    const expectedLineTotal = BigInt(item.quantity) * saleCorrectionCents(money(item.unitPrice));
    if (expectedLineTotal !== saleCorrectionCents(money(item.lineTotal)) && item.id !== historicalScope?.saleItemId) {
      throw new Error("This sale already has inconsistent product arithmetic. Run the read-only Financial Integrity Audit and resolve the historical evidence before correcting it.");
    }
    recordedLineTotal += saleCorrectionCents(money(item.lineTotal));
  }
  if (!historicalScope && recordedLineTotal !== saleCorrectionCents(money(sale.totalAmount))) {
    throw new Error("This sale total does not match its effective product lines. Run the read-only Financial Integrity Audit and resolve the historical evidence before correcting it.");
  }
  if (draft.lines.some((line) => line.saleItemId && !effectiveItems.some((item) => item.id === line.saleItemId))) {
    throw new Error("A correction line refers to a sale item that is no longer effective. Reload and review the sale again.");
  }
  const replacementLines = draft.lines.filter((line) => line.saleItemId && effectiveItems.some((item) => item.id === line.saleItemId && (item.productId !== line.productId || item.productBrandId !== line.productBrandId)));
  const replacementIds = new Set(replacementLines.flatMap((line) => line.saleItemId ? [line.saleItemId] : []));
  const hasQuantityDecrease = effectiveItems.some((item) => (draft.lines.find((line) => line.saleItemId === item.id)?.quantity ?? 0) < item.quantity);
  const hasAddedLines = draft.lines.some((line) => !line.saleItemId) || replacementLines.length > 0;
  if (hasQuantityDecrease && !draft.inventoryRecordingErrorConfirmed) {
    throw new Error("Confirm that the original sale quantity was recorded incorrectly. Physical returns must use Product Returns.");
  }
  if (hasAddedLines && !draft.inventoryRecordingErrorConfirmed) {
    throw new Error("Confirm that omitted sale products are being recorded as an original entry correction.");
  }
  const quantityIncreases = [] as Array<{
    saleItemId: string; delta: number; previousQuantity: number; newQuantity: number;
    productId: string; productBrandId: string | null; productName: string;
    stockId: string; previousStock: number; resultingStock: number;
    costEvidence: ReturnType<typeof changeCost>["evidence"];
    commissionSourceId: string; employeeId: string; previousCommission: Prisma.Decimal; nextCommission: Prisma.Decimal;
    unitCommission: Prisma.Decimal; revision: number;
  }>;
  const quantityDecreases = [] as Array<{
    saleItemId: string; delta: number; previousQuantity: number; newQuantity: number;
    productId: string; productBrandId: string | null; productName: string; stockId: string | null;
    commissionSourceId: string; employeeId: string; businessDate: Date;
    previousCommission: Prisma.Decimal; nextCommission: Prisma.Decimal; unitCommission: Prisma.Decimal | null; revision: number;
    restorations: Array<{ sourceMovementId: string; sourceMovementType: string; quantity: number; restoreCost: string | null;
      previousStock: number; resultingStock: number; costEvidence: ReturnType<typeof changeCost>["evidence"] }>;
  }>;
  for (const item of effectiveItems) {
    const line = draft.lines.find((candidate) => candidate.saleItemId === item.id);
    if (replacementIds.has(item.id)) {
      const source = currentSalesCommissionSource(item, sale.salesEmployeeId);
      if (!source || source.employeeId !== sale.salesEmployeeId || source.amount === null) {
        throw new Error("This replacement has missing or unresolved original commission evidence. Resolve the original entitlement before replacing the line.");
      }
      const latest = latestAdjustments.get(source.id);
      const currentCommission = latest?.amount ?? source.amount;
      if (currentCommission.lt(0)) throw new Error("The existing commission entitlement is inconsistent; resolve its history before replacing this line.");
      const restorations: Array<{ sourceMovementId: string; sourceMovementType: string; quantity: number; restoreCost: string | null;
        previousStock: number; resultingStock: number; costEvidence: ReturnType<typeof changeCost>["evidence"] }> = [];
      const originalPool = item.productBrand ?? item.product;
      if (item.stockDeducted) {
        let remaining = item.quantity;
        let poolState: Parameters<typeof changeCost>[0] = originalPool;
        for (const movement of item.inventoryMovements) {
          const alreadyRestored = movement.correctionRestorations.reduce((sum, row) => sum + row.quantity, 0);
          const available = movement.quantity - alreadyRestored;
          if (available <= 0) continue;
          const units = Math.min(remaining, available);
          const restoreCost = movement.movementCost === null ? null : restoredCost(movement.movementCost, movement.quantity, alreadyRestored, units);
          const cost = changeCost(poolState, units, restoreCost, restoreCost === null ? "UNKNOWN" : "ORIGINAL_SALE");
          restorations.push({ sourceMovementId: movement.id, sourceMovementType: movement.type, quantity: units, restoreCost,
            previousStock: poolState.stockQuantity, resultingStock: cost.balance.stockQuantity, costEvidence: cost.evidence });
          poolState = cost.balance;
          remaining -= units;
          if (remaining === 0) break;
        }
        if (remaining > 0) throw new Error("Verified original outbound inventory movements do not contain enough unrestored units for this replacement.");
      }
      quantityDecreases.push({ saleItemId: item.id, delta: item.quantity, previousQuantity: item.quantity, newQuantity: 0,
        productId: item.productId, productBrandId: item.productBrandId, productName: item.productName,
        stockId: item.stockDeducted ? originalPool.id : null, commissionSourceId: source.id, employeeId: source.employeeId,
        businessDate: source.businessDate, previousCommission: currentCommission, nextCommission: new Prisma.Decimal(0),
        unitCommission: source.unitCommission, revision: (latest?.revision ?? 0) + 1, restorations });
      continue;
    }
    if (!line || line.quantity < item.quantity) {
      const nextQuantity = line?.quantity ?? 0;
      const delta = item.quantity - nextQuantity;
      const source = currentSalesCommissionSource(item, sale.salesEmployeeId);
      if (!source || source.employeeId !== sale.salesEmployeeId || source.amount === null || source.unitCommission === null) {
        throw new Error("This quantity decrease has missing or unresolved original commission evidence. Correct the commission basis before reducing quantity.");
      }
      const latest = latestAdjustments.get(source.id);
      const currentCommission = latest?.amount ?? source.amount;
      const expectedCommission = salesCommissionAmount(source.unitCommission, item.quantity);
      const nextCommission = salesCommissionAmount(source.unitCommission, nextQuantity);
      if (expectedCommission === null || nextCommission === null || !currentCommission.eq(expectedCommission)) {
        throw new Error("The existing commission entitlement does not prove a single original per-unit basis for this quantity decrease. Resolve its commission history first.");
      }
      const restorations: Array<{ sourceMovementId: string; sourceMovementType: string; quantity: number; restoreCost: string | null;
        previousStock: number; resultingStock: number; costEvidence: ReturnType<typeof changeCost>["evidence"] }> = [];
      const pool = item.productBrand ?? item.product;
      if (item.stockDeducted) {
        let remaining = delta;
        let poolState: Parameters<typeof changeCost>[0] = pool;
        for (const movement of item.inventoryMovements) {
          const alreadyRestored = movement.correctionRestorations.reduce((sum, row) => sum + row.quantity, 0);
          const available = movement.quantity - alreadyRestored;
          if (available <= 0) continue;
          const units = Math.min(remaining, available);
          const restoreCost = movement.movementCost === null ? null
            : restoredCost(movement.movementCost, movement.quantity, alreadyRestored, units);
          const cost = changeCost(poolState, units, restoreCost, restoreCost === null ? "UNKNOWN" : "ORIGINAL_SALE");
          restorations.push({ sourceMovementId: movement.id, sourceMovementType: movement.type, quantity: units, restoreCost,
            previousStock: poolState.stockQuantity, resultingStock: cost.balance.stockQuantity, costEvidence: cost.evidence });
          poolState = cost.balance;
          remaining -= units;
          if (remaining === 0) break;
        }
        if (remaining > 0) throw new Error("Verified original outbound inventory movements do not contain enough unrestored units for this quantity decrease.");
      }
      quantityDecreases.push({
        saleItemId: item.id, delta, previousQuantity: item.quantity, newQuantity: nextQuantity,
        productId: item.productId, productBrandId: item.productBrandId, productName: item.productName,
        stockId: item.stockDeducted ? pool.id : null,
        commissionSourceId: source.id, employeeId: source.employeeId, businessDate: source.businessDate,
        previousCommission: currentCommission, nextCommission, unitCommission: source.unitCommission,
        revision: (latest?.revision ?? 0) + 1, restorations,
      });
      continue;
    }
    if (line.quantity === item.quantity) continue;
    const delta = line.quantity - item.quantity;
    if (!item.stockDeducted) throw new Error("This sale line used deferred inventory. Additional quantity cannot be issued until the original inventory state is verified.");
    const pool = item.productBrand ?? item.product;
    const initialized = item.productBrand ? item.productBrand.stockInitialized : item.product.stockInitialized;
    const active = item.productBrand ? item.productBrand.isActive && item.productBrand.brand.isActive : item.product.isActive;
    if (!active || !initialized) throw new Error("Additional quantity requires an active product, active brand and initialized inventory pool.");
    if (pool.stockQuantity < delta) throw new Error(`Insufficient stock for ${item.productName}: ${delta} additional unit(s) requested, ${pool.stockQuantity} available.`);
    const stockChange = changeCost(pool, -delta, null, "AVERAGE");
    const source = currentSalesCommissionSource(item, sale.salesEmployeeId);
    if (!source || source.employeeId !== sale.salesEmployeeId || source.amount === null) {
      throw new Error("The existing sales commission source is missing, unresolved, or belongs to another salesperson. Reconcile that commission history before increasing quantity.");
    }
    const unitCommission = item.productBrand ? item.productBrand.salesCommission : item.product.salesCommission;
    if (unitCommission === null) throw new Error("The applicable sales commission rate is unknown. Resolve the commission basis before increasing quantity.");
    const latest = latestAdjustments.get(source.id);
    const currentCommission = latest?.amount ?? source.amount;
    const additionalCommission = salesCommissionAmount(unitCommission, delta);
    if (additionalCommission === null) throw new Error("The additional sales commission entitlement cannot be determined.");
    quantityIncreases.push({
      saleItemId: item.id, delta, previousQuantity: item.quantity, newQuantity: line.quantity,
      productId: item.productId, productBrandId: item.productBrandId, productName: item.productName,
      stockId: pool.id, previousStock: pool.stockQuantity, resultingStock: stockChange.balance.stockQuantity,
      costEvidence: stockChange.evidence, commissionSourceId: source.id, employeeId: source.employeeId,
      previousCommission: currentCommission, nextCommission: currentCommission.plus(additionalCommission),
      unitCommission, revision: (latest?.revision ?? 0) + 1,
    });
  }
  const addedItems = draft.lines.filter((line) => !line.saleItemId || replacementIds.has(line.saleItemId)).map((line) => {
    const entry = catalogue.get(`${line.productId}\u0000${line.productBrandId ?? ""}`);
    if (!entry) throw new Error("A newly added product or brand is unavailable. Refresh the catalogue and review the correction again.");
    const pool = entry.brand ?? entry.product;
    if (line.productBrandId && !entry.brand) throw new Error("The selected product brand is unavailable.");
    if (!line.productBrandId && entry.hasVariants) throw new Error("Select an active brand for this product.");
    if (!entry.product.isActive || (entry.brand && (!entry.brand.isActive || !entry.brand.brand.isActive))) {
      throw new Error("New sale lines require an active product and active brand.");
    }
    if (entry.brand && entry.brand.productId !== entry.product.id) throw new Error("The selected brand does not belong to the selected product.");
    if (!draft.salesEmployeeId) throw new Error("Assign an active salesperson before adding sale products so their commission can be recorded.");
    if (!pool.stockInitialized) throw new Error("New sale lines require initialized inventory.");
    if (pool.stockQuantity < line.quantity) throw new Error(`Insufficient stock for ${entry.product.name}: ${line.quantity} unit(s) requested, ${pool.stockQuantity} available.`);
    const unitCommission = entry.brand ? entry.brand.salesCommission : entry.product.salesCommission;
    if (unitCommission === null) throw new Error("The applicable sales commission rate is unknown. Resolve the commission basis before adding a sale line.");
    const stockChange = changeCost(pool, -line.quantity, null, "AVERAGE");
    const commission = salesCommissionAmount(unitCommission, line.quantity);
    if (commission === null) throw new Error("The added line commission entitlement cannot be determined.");
    return { ...line, productName: entry.product.name, brandName: entry.brand?.brand.name ?? null,
      stockId: pool.id, previousStock: pool.stockQuantity, resultingStock: stockChange.balance.stockQuantity,
      costEvidence: stockChange.evidence, unitCommission, commission };
  });
  if (draft.salesEmployeeId !== (sale.salesEmployeeId ?? "")) {
    if (!draft.salesEmployeeId) throw new Error("A sale with product commission sources must retain an assigned salesperson.");
  }
  const commissionTransfers = [] as Array<{
    saleItemId: string; sourceId: string; oldEmployeeId: string; newEmployeeId: string; businessDate: Date;
    quantity: number; productName: string; brandName: string | null; unitCommission: Prisma.Decimal | null;
    amount: Prisma.Decimal; revision: number;
  }>;
  if (draft.salesEmployeeId !== (sale.salesEmployeeId ?? "")) {
    for (const item of effectiveItems) {
      const line = draft.lines.find((candidate) => candidate.saleItemId === item.id);
      if (!line || replacementIds.has(item.id)) continue;
      const source = currentSalesCommissionSource(item, sale.salesEmployeeId);
      if (!source || source.amount === null) {
        throw new Error(`The original commission entitlement for ${item.productName} is missing or unresolved. Reconcile its historical basis before changing salesperson attribution.`);
      }
      const latest = latestAdjustments.get(source.id);
      const quantityChange = [...quantityIncreases, ...quantityDecreases].find((row) => row.saleItemId === item.id);
      const amount = quantityChange?.nextCommission ?? latest?.amount ?? source.amount;
      if (amount.lt(0)) throw new Error("The current sales commission entitlement is negative. Resolve its history before changing salesperson attribution.");
      commissionTransfers.push({ saleItemId: item.id, sourceId: source.id, oldEmployeeId: source.employeeId,
        newEmployeeId: draft.salesEmployeeId, businessDate: source.businessDate, quantity: line.quantity,
        productName: item.productName, brandName: item.productBrand?.brand.name ?? null,
        unitCommission: source.unitCommission, amount,
        revision: (latest?.revision ?? 0) + (quantityChange ? 2 : 1) });
    }
  }
  const correctedExistingLines: Array<{ id: string | null; productId: string; productBrandId: string | null; productName: string; brandName: string | null; quantity: number; unitPrice: string }> = effectiveItems.flatMap((item) => {
    const line = draft.lines.find((candidate) => candidate.saleItemId === item.id);
    if (!line || replacementIds.has(item.id)) return [];
    return { id: item.id, productId: item.productId, productBrandId: item.productBrandId, productName: item.productName, brandName: item.productBrand?.brand.name ?? null,
      quantity: line.quantity, unitPrice: line.unitPrice };
  });
  const correctedLines = [...correctedExistingLines, ...addedItems.map((line) => ({ id: null, productId: line.productId, productBrandId: line.productBrandId,
    productName: line.productName, brandName: line.brandName, quantity: line.quantity, unitPrice: line.unitPrice }))];
  const proposedTotal = calculateCorrectedSaleTotal(correctedLines);
  const financials = calculateCorrectionFinancialImpact({
    currentTotal: money(sale.totalAmount),
    proposedTotal,
    advance: money(sale.advancePayment),
    payments: sale.payments.map((payment) => ({ amount: money(payment.amount), status: "POSTED" as const })),
  });
  if (financials.blockedByOverpayment) {
    throw new Error(`Correction blocked: posted receipts exceed the proposed sale total by LKR ${financials.overpayment}. Resolve the excess through an authorized workflow first.`);
  }
  const scheduleRemaining = sale.installments.reduce((sum, installment) => {
    const applied = installment.allocations.reduce((allocationSum, allocation) => allocationSum + saleCorrectionCents(money(allocation.amount)), BigInt(0));
    const scheduled = saleCorrectionCents(money(installment.scheduledAmount));
    if (applied > scheduled) throw new Error("The current installment schedule has inconsistent payment allocations.");
    return sum + scheduled - applied;
  }, BigInt(0));
  if (scheduleRemaining !== saleCorrectionCents(financials.currentOutstanding)) {
    throw new Error("The current installment schedule does not reconcile to the authoritative outstanding balance. Resolve the schedule inconsistency before correcting this sale.");
  }
  const schedule = planCorrectedInstallments({
    currentInstallments: sale.installments.map((installment) => ({ installmentNumber: installment.installmentNumber })),
    outstanding: financials.proposedOutstanding,
    monthlyAmount: draft.monthlyAmount,
    firstDueDate: draft.firstDueDate,
  });
  const transferGroups = new Map<string, { employeeId: string; businessDate: Date; amount: Prisma.Decimal }>();
  for (const transfer of commissionTransfers) {
    const key = `${transfer.oldEmployeeId}\u0000${day(transfer.businessDate)}`;
    const group = transferGroups.get(key);
    if (group) group.amount = group.amount.plus(transfer.amount);
    else transferGroups.set(key, { employeeId: transfer.oldEmployeeId, businessDate: transfer.businessDate, amount: transfer.amount });
  }
  const settlementImpacts = [...transferGroups.values()].map((transfer) => {
    const oldDays = commissionEvidence.balances.find((row) => row.employeeId === transfer.employeeId)?.days ?? [];
    const dateKey = day(transfer.businessDate);
    const oldBalance = oldDays.find((row) => row.businessDate === dateKey);
    const actualPaid = commissionEvidence.payments.filter((payment) => payment.employeeId === transfer.employeeId && payment.kind === "MANUAL")
      .flatMap((payment) => payment.allocations.filter((allocation) => allocation.businessDate === dateKey))
      .reduce((sum, allocation) => sum.plus(allocation.amount), new Prisma.Decimal(0));
    const assumedPaid = commissionEvidence.payments.filter((payment) => payment.employeeId === transfer.employeeId && ["AUTOMATIC", "REVERSE_ASSUMPTION"].includes(payment.kind))
      .flatMap((payment) => payment.allocations.filter((allocation) => allocation.businessDate === dateKey))
      .reduce((sum, allocation) => sum.plus(allocation.amount), new Prisma.Decimal(0));
    const openEmployeeCredits = oldDays
      .filter((row) => new Prisma.Decimal(row.unpaid).lt(0)).map((row) => `${row.businessDate}: ${money(new Prisma.Decimal(row.unpaid).neg())}`) ?? [];
    const unpaidAfterCorrection = new Prisma.Decimal(oldBalance?.unpaid ?? 0).minus(transfer.amount);
    const assumptionReversal = unpaidAfterCorrection.lt(0) && assumedPaid.gt(0)
      ? Prisma.Decimal.min(unpaidAfterCorrection.neg(), assumedPaid) : new Prisma.Decimal(0);
    const adjustedDays = oldDays.map((row) => ({ businessDate: new Date(`${row.businessDate}T00:00:00.000Z`),
      earned: new Prisma.Decimal(row.earned).minus(row.businessDate === dateKey ? transfer.amount : 0),
      unpaid: new Prisma.Decimal(row.unpaid).minus(row.businessDate === dateKey ? transfer.amount.minus(assumptionReversal) : 0),
      paid: new Prisma.Decimal(row.paid), unresolved: row.unresolved }));
    const projected = allocateCommissionPayment(adjustedDays, BigInt(0)).credit.reduce((sum, row) => sum + row.value, BigInt(0));
    return `${transfer.employeeId}: confirmed commission paid ${money(actualPaid)}; assumed settlement ${money(assumedPaid)}; day balance ${oldBalance?.unpaid ?? "0.00"}; projected new forward credit ${decimalCents(projected)}; existing employee credit ${openEmployeeCredits.join(", ") || "none"}`;
  });
  const evidence = { ...currentStateEvidence(sale, latestAdjustments), commissionPostingEvidence: commissionEvidence, addedCatalogue: addedItems.map((line) => ({
    productId: line.productId, productBrandId: line.productBrandId, poolId: line.stockId,
    active: true, stockInitialized: true, stockQuantity: line.previousStock,
    knownInventoryCost: (catalogue.get(`${line.productId}\u0000${line.productBrandId ?? ""}`)!.brand ?? catalogue.get(`${line.productId}\u0000${line.productBrandId ?? ""}`)!.product).knownInventoryCost.toFixed(2),
    inventoryCostKnown: (catalogue.get(`${line.productId}\u0000${line.productBrandId ?? ""}`)!.brand ?? catalogue.get(`${line.productId}\u0000${line.productBrandId ?? ""}`)!.product).inventoryCostKnown,
    unitCommission: line.unitCommission.toFixed(2),
  })) };
  const payloadDigest = payloadDigestForDraft(draft);
  const stateDigest = digest(evidence);
  return {
    sale: { id: sale.id, billNumber: sale.billNumber, status: sale.status, suspended: Boolean(sale.collectionSuspendedAt) },
    stateDigest,
    payloadDigest,
    financials,
    lines: correctedLines.map((line) => ({ ...line, lineTotal: new Prisma.Decimal(line.unitPrice).mul(line.quantity).toFixed(2) })),
    schedule,
    scheduleSummary: {
      monthlyAmount: draft.monthlyAmount,
      firstDueDate: schedule[0]?.dueDate ?? null,
      count: schedule.length,
      total: financials.proposedOutstanding,
    },
    inventoryImpact: [...quantityIncreases.map((row) => `${row.productName}: issue ${row.delta}; stock ${row.previousStock} → ${row.resultingStock}; cost ${row.costEvidence.movementCost ?? "unknown"} (${row.costEvidence.costBasis})`),
      ...addedItems.map((row) => `${row.productName}${row.brandName ? ` / ${row.brandName}` : ""}: add ${row.quantity}; stock ${row.previousStock} → ${row.resultingStock}; cost ${row.costEvidence.movementCost ?? "unknown"} (${row.costEvidence.costBasis})`),
      ...quantityDecreases.flatMap((row) => row.restorations.map((entry) => `${replacementIds.has(row.saleItemId) ? "replace original" : "restore"} ${entry.quantity} of ${row.productName} from ${entry.sourceMovementType}; stock ${entry.previousStock} → ${entry.resultingStock}; cost ${entry.restoreCost ?? "unknown"}`)),
      ...quantityDecreases.filter((row) => row.stockId === null).map((row) => `${row.productName}: no stock was originally deducted; no inventory change`)].join("; ") || "No change",
    commissionImpact: [...quantityIncreases.map((row) => `${row.employeeId}: entitlement ${money(row.previousCommission)} → ${money(row.nextCommission)} at ${money(row.unitCommission)}/unit`),
      ...quantityDecreases.map((row) => `${row.employeeId}: entitlement ${money(row.previousCommission)} → ${money(row.nextCommission)}${row.unitCommission ? ` at ${money(row.unitCommission)}/unit` : "; historical unit rate unresolved"}`)]
      .concat(addedItems.map((row) => `${draft.salesEmployeeId || "Unassigned"}: new entitlement ${money(row.commission)} at ${money(row.unitCommission)}/unit`),
        commissionTransfers.map((row) => `${row.oldEmployeeId}: ${money(row.amount)} → 0; ${row.newEmployeeId}: additional entitlement ${money(row.amount)} using the preserved historical basis`),
        settlementImpacts).join("; ") || "No change",
    quantityIncreases,
    quantityDecreases,
    addedItems,
    commissionTransfers,
    beforeData: evidence,
  };
}

export async function reviewSaleCorrection(actorId: string, rawDraft: unknown): Promise<ActionResult<ReturnType<typeof calculateReview>>> {
  const draft = normalizeDraft(rawDraft);
  if (!draft) return { success: false, error: "Enter a valid correction reason, product price and remaining installment schedule." };
  try {
    const sale = await prisma.sale.findUnique({ where: { id: draft.saleId }, select: saleSelect });
    if (!sale) return { success: false, error: "Sale not found." };
    if (draft.salesEmployeeId !== (sale.salesEmployeeId ?? "")) {
      const employee = await prisma.employee.findFirst({ where: { id: draft.salesEmployeeId, isActive: true }, select: { id: true } });
      if (!employee) return { success: false, error: "Choose an active employee as the corrected salesperson." };
    }
    const sources = sale.items.flatMap((item) => item.commissionSources.map((source) => source.id));
    const adjustments = await latestCommissionAdjustments(prisma, sources);
    const catalogue = await loadAddedCatalogue(prisma, draft);
    const employeeIds = [...new Set([...sale.items.flatMap((item) => item.commissionSources.map((source) => source.employeeId)), draft.salesEmployeeId])].filter(Boolean);
    const postingEvidence = await commissionPostingEvidence(prisma as unknown as Prisma.TransactionClient, employeeIds);
    return { success: true, value: calculateReview(sale, draft, adjustments, catalogue, postingEvidence) };
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : "Unable to prepare the correction review." };
  }
}

export async function reviewHistoricalSaleReconciliation(actorId: string, rawDraft: unknown, scope: HistoricalSaleReconciliationScope): Promise<ActionResult<ReturnType<typeof calculateReview>>> {
  const draft = normalizeDraft(rawDraft);
  if (!draft) return { success: false, error: "Historical reconciliation draft is invalid." };
  try {
    const sale = await prisma.sale.findUnique({ where: { id: draft.saleId }, select: saleSelect });
    if (!sale) return { success: false, error: "Sale not found." };
    const sources = sale.items.flatMap((item) => item.commissionSources.map((source) => source.id));
    const adjustments = await latestCommissionAdjustments(prisma, sources);
    const catalogue = await loadAddedCatalogue(prisma, draft);
    const employeeIds = [...new Set([...sale.items.flatMap((item) => item.commissionSources.map((source) => source.employeeId)), draft.salesEmployeeId])].filter(Boolean);
    const postingEvidence = await commissionPostingEvidence(prisma as unknown as Prisma.TransactionClient, employeeIds);
    return { success: true, value: calculateReview(sale, draft, adjustments, catalogue, postingEvidence, scope) };
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : "Unable to prepare the historical reconciliation review." };
  }
}

async function applySaleCorrectionInternal(actorId: string, rawDraft: unknown, expectedStateDigest: unknown, expectedPayloadDigest: unknown, historicalScope?: HistoricalSaleReconciliationScope): Promise<ActionResult<{ correctionId: string; sequence: number }>> {
  const draft = normalizeDraft(rawDraft);
  if (!draft || typeof expectedStateDigest !== "string" || !/^[\da-f]{64}$/.test(expectedStateDigest) ||
      typeof expectedPayloadDigest !== "string" || !/^[\da-f]{64}$/.test(expectedPayloadDigest)) {
    return { success: false, error: "Correction review is invalid. Prepare a new review." };
  }
  if (payloadDigestForDraft(draft) !== expectedPayloadDigest) {
    return { success: false, error: "Correction payload changed after review. Prepare and review it again." };
  }
  try {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        return await prisma.$transaction(async (tx) => {
          await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtext('sale-correction-request'), hashtext(${actorId + ":" + draft.requestKey}))`;
          const replay = await tx.saleCorrection.findUnique({ where: { actorId_requestKey: { actorId, requestKey: draft.requestKey } }, select: { id: true, sequence: true, requestDigest: true } });
          if (replay) {
            return replay.requestDigest === payloadDigestForDraft(draft)
              ? { success: true as const, value: { correctionId: replay.id, sequence: replay.sequence } }
              : { success: false as const, error: "This request identity was already used for a different correction." };
          }
          await acquireSaleLifecycleLock(tx, draft.saleId);
          await tx.$queryRaw`SELECT id FROM "Sale" WHERE id=${draft.saleId} FOR UPDATE`;
          await assertSaleFinancialMutationAllowed(tx, draft.saleId);
          const initialSale = await tx.sale.findUnique({ where: { id: draft.saleId }, select: saleSelect });
          if (!initialSale) return { success: false as const, error: "Sale not found." };
          await lockInventoryProducts(tx, [...initialSale.items.filter((item) => item.effective).map((item) => item.productId),
            ...draft.lines.map((line) => line.productId)]);
          const employeeIds = [...new Set([...initialSale.items.flatMap((item) => item.commissionSources.map((source) => source.employeeId)), draft.salesEmployeeId].filter(Boolean))].sort();
          for (const employeeId of employeeIds) await lockEmployeeCommission(tx, employeeId);
          const sale = await tx.sale.findUnique({ where: { id: draft.saleId }, select: saleSelect });
          if (!sale) return { success: false as const, error: "Sale not found." };
          const correctedEmployee = draft.salesEmployeeId ? await tx.employee.findUnique({ where: { id: draft.salesEmployeeId }, select: { fullName: true, isActive: true } }) : null;
          if (draft.salesEmployeeId !== (sale.salesEmployeeId ?? "")) {
            if (!correctedEmployee?.isActive) return { success: false as const, error: "Choose an active employee as the corrected salesperson." };
          }
          const sources = sale.items.flatMap((item) => item.commissionSources.map((source) => source.id));
          const adjustments = await latestCommissionAdjustments(tx, sources);
          const catalogue = await loadAddedCatalogue(tx, draft);
          const postingEvidence = await commissionPostingEvidence(tx, employeeIds);
          const review = calculateReview(sale, draft, adjustments, catalogue, postingEvidence, historicalScope);
          if (review.payloadDigest !== expectedPayloadDigest || review.stateDigest !== expectedStateDigest) {
            return { success: false as const, error: "Sale, payments or schedule changed after review. Prepare and review the correction again." };
          }
          await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtext('sale-correction-sequence'), hashtext(${sale.id}))`;
          const sequence = (await tx.saleCorrection.aggregate({ where: { saleId: sale.id }, _max: { sequence: true } }))._max.sequence ?? 0;
          const revision = (await tx.saleScheduleRevision.aggregate({ where: { saleId: sale.id }, _max: { revision: true } }))._max.revision ?? 0;
          const now = new Date();
          const afterData = {
            salesEmployeeId: { before: sale.salesEmployeeId, after: draft.salesEmployeeId },
            salesperson: { before: { id: sale.salesEmployeeId, name: sale.salesEmployee?.fullName ?? null },
              after: { id: draft.salesEmployeeId, name: correctedEmployee?.fullName ?? null } },
            commissionTransfers: review.commissionTransfers.map((row) => ({ saleItemId: row.saleItemId, productName: row.productName,
              oldEmployeeId: row.oldEmployeeId, newEmployeeId: row.newEmployeeId, sourceId: row.sourceId,
              entitlement: row.amount.toFixed(2), preservedUnitRate: row.unitCommission?.toFixed(2) ?? null })),
            totalAmount: review.financials.proposedTotal,
            outstandingAmount: review.financials.proposedOutstanding,
            status: review.financials.proposedOutstanding === "0.00" ? "PAID" : "ACTIVE",
            items: review.lines,
            schedule: review.schedule,
            quantityIncreases: review.quantityIncreases.map((row) => ({
              saleItemId: row.saleItemId, quantity: { before: row.previousQuantity, after: row.newQuantity },
              inventoryPoolId: row.stockId, stock: { before: row.previousStock, after: row.resultingStock },
              cost: row.costEvidence.movementCost, costBasis: row.costEvidence.costBasis,
              employeeId: row.employeeId, commissionSourceId: row.commissionSourceId,
              commission: { before: money(row.previousCommission), after: money(row.nextCommission), unitRate: money(row.unitCommission) },
            })),
            quantityDecreases: review.quantityDecreases.map((row) => ({
              saleItemId: row.saleItemId, quantity: { before: row.previousQuantity, after: row.newQuantity },
              inventoryRecordingErrorConfirmed: draft.inventoryRecordingErrorConfirmed,
              commissionSourceId: row.commissionSourceId,
              commission: { before: money(row.previousCommission), after: money(row.nextCommission), unitRate: row.unitCommission ? money(row.unitCommission) : null },
              restorations: row.restorations.map((entry) => ({ sourceMovementId: entry.sourceMovementId, quantity: entry.quantity, cost: entry.restoreCost, costBasis: entry.costEvidence.costBasis })),
            })),
            addedItems: review.addedItems.map((row) => ({ replacedSaleItemId: row.saleItemId ?? null, productId: row.productId, productBrandId: row.productBrandId,
              productName: row.productName, brandName: row.brandName, quantity: row.quantity, unitPrice: row.unitPrice,
              lineTotal: new Prisma.Decimal(row.unitPrice).mul(row.quantity).toFixed(2), stockPoolId: row.stockId,
              stock: { before: row.previousStock, after: row.resultingStock }, cost: row.costEvidence.movementCost,
              costBasis: row.costEvidence.costBasis, employeeId: draft.salesEmployeeId, commission: row.commission.toFixed(2),
              unitCommission: row.unitCommission.toFixed(2) })),
            replacements: review.addedItems.filter((row) => row.saleItemId).map((row) => ({
              originalSaleItemId: row.saleItemId,
              originalProductId: sale.items.find((item) => item.id === row.saleItemId)?.productId ?? null,
              originalProductBrandId: sale.items.find((item) => item.id === row.saleItemId)?.productBrandId ?? null,
              replacementProductId: row.productId,
              replacementProductBrandId: row.productBrandId,
            })),
          };
          const correction = await tx.saleCorrection.create({ data: {
            saleId: sale.id,
            actorId,
            sequence: sequence + 1,
            requestKey: draft.requestKey,
            requestDigest: review.payloadDigest,
            reason: draft.reason,
            beforeData: review.beforeData as Prisma.InputJsonValue,
            afterData: afterData as Prisma.InputJsonValue,
            impact: { ...review.financials, inventory: review.inventoryImpact, commission: review.commissionImpact,
              quantityIncreases: afterData.quantityIncreases, quantityDecreases: afterData.quantityDecreases,
              addedItems: afterData.addedItems } as Prisma.InputJsonValue,
          }, select: { id: true, sequence: true } });
          const beforeSchedule = sale.installments.map((installment) => ({
            id: installment.id,
            installmentNumber: installment.installmentNumber,
            dueDate: day(installment.dueDate),
            scheduledAmount: money(installment.scheduledAmount),
            allocations: installment.allocations.map((allocation) => ({ id: allocation.id, paymentId: allocation.paymentId, amount: money(allocation.amount) })),
          }));
          const scheduleRevision = await tx.saleScheduleRevision.create({ data: {
            saleId: sale.id,
            correctionId: correction.id,
            revision: revision + 1,
            effectiveAt: now,
            beforeData: { installments: beforeSchedule } as Prisma.InputJsonValue,
            afterData: { monthlyAmount: draft.monthlyAmount, firstDueDate: review.schedule[0]?.dueDate ?? null, installments: review.schedule } as Prisma.InputJsonValue,
          }, select: { id: true } });
          await tx.installment.updateMany({ where: { saleId: sale.id, scheduleCurrent: true }, data: { scheduleCurrent: false } });
          if (review.schedule.length) {
            await tx.installment.createMany({ data: review.schedule.map((installment) => ({
              saleId: sale.id,
              installmentNumber: installment.installmentNumber,
              dueDate: new Date(`${installment.dueDate}T00:00:00.000Z`),
              scheduledAmount: installment.scheduledAmount,
              scheduleCurrent: true,
            })) });
          }
          const inventoryMovementIds: string[] = [];
          const commissionAdjustmentIds: string[] = [];
          const commissionCreditIds: string[] = [];
          const inventoryBalances = new Map<string, Parameters<typeof changeCost>[0]>();
          const addedSaleItemIds: string[] = [];
          const addedCommissionSourceIds: string[] = [];
          for (const item of sale.items) {
            const pool = item.productBrand ?? item.product;
            inventoryBalances.set(pool.id, pool);
          }
          for (const decrease of review.quantityDecreases) {
            if (decrease.stockId && !inventoryBalances.has(decrease.stockId)) {
              const item = sale.items.find((row) => row.id === decrease.saleItemId)!;
              inventoryBalances.set(decrease.stockId, item.productBrand ?? item.product);
            }
          }
          for (const added of review.addedItems) {
            if (!draft.salesEmployeeId) throw new Error("SALESPERSON_REQUIRED");
            const entry = catalogue.get(`${added.productId}\u0000${added.productBrandId ?? ""}`);
            if (!entry) throw new Error("CATALOGUE_CHANGED");
            const priorPool = inventoryBalances.get(added.stockId) ?? (entry.brand ?? entry.product);
            const cost = changeCost(priorPool, -added.quantity, null, "AVERAGE");
            const stockWhere = { id: added.stockId, isActive: true, stockInitialized: true, stockQuantity: { gte: added.quantity } };
            const stockUpdate = added.productBrandId
              ? await tx.productBrand.updateMany({ where: { ...stockWhere, productId: added.productId }, data: cost.balance })
              : await tx.product.updateMany({ where: stockWhere, data: cost.balance });
            if (stockUpdate.count !== 1) throw new Error("INSUFFICIENT_STOCK");
            inventoryBalances.set(added.stockId, cost.balance);
            const lineTotal = new Prisma.Decimal(added.unitPrice).mul(added.quantity).toFixed(2);
            const item = await tx.saleItem.create({ data: {
              saleId: sale.id, productId: added.productId, productBrandId: added.productBrandId,
              productName: added.productName, quantity: added.quantity, unitPrice: added.unitPrice,
              lineTotal, stockDeducted: true, effective: true,
            }, select: { id: true } });
            addedSaleItemIds.push(item.id);
            const movement = await tx.inventoryMovement.create({ data: {
              productId: added.productId, productBrandId: added.productBrandId,
              productNameSnapshot: added.productName, productBrandIdSnapshot: added.productBrandId,
              brandNameSnapshot: added.brandName, type: "SALE_CORRECTION", direction: "OUT", quantity: added.quantity,
              previousStock: priorPool.stockQuantity, resultingStock: cost.balance.stockQuantity, ...cost.evidence,
              saleId: sale.id, saleItemId: item.id, correctionId: correction.id, businessDate: sale.saleDate,
              actorUserId: actorId, reason: draft.reason,
              originatingEventKey: `sale-correction:${correction.id}:${item.id}:issue`,
            }, select: { id: true } });
            inventoryMovementIds.push(movement.id);
            const source = await tx.employeeCommissionSource.create({ data: {
              employeeId: draft.salesEmployeeId, saleItemId: item.id, businessDate: sale.saleDate, postedAt: now,
              productName: added.productName, brandName: added.brandName, quantity: added.quantity,
              unitCommission: added.unitCommission, amount: added.commission,
            }, select: { id: true } });
            addedCommissionSourceIds.push(source.id);
          }
          for (const increase of review.quantityIncreases) {
            const item = sale.items.find((row) => row.id === increase.saleItemId);
            if (!item) throw new Error("SALE_ITEM_CHANGED");
            const pool = item.productBrand ?? item.product;
            const priorPool = inventoryBalances.get(increase.stockId) ?? pool;
            const cost = changeCost(priorPool, -increase.delta, null, "AVERAGE");
            const where = { id: increase.stockId, isActive: true, stockInitialized: true, stockQuantity: { gte: increase.delta } };
            const stockUpdate = item.productBrandId
              ? await tx.productBrand.updateMany({ where: { ...where, productId: item.productId }, data: cost.balance })
              : await tx.product.updateMany({ where, data: cost.balance });
            if (stockUpdate.count !== 1) throw new Error("INSUFFICIENT_STOCK");
            inventoryBalances.set(increase.stockId, cost.balance);
            const movement = await tx.inventoryMovement.create({ data: {
              productId: item.productId,
              productBrandId: item.productBrandId,
              productNameSnapshot: item.productName,
              productBrandIdSnapshot: item.productBrandId,
              brandNameSnapshot: item.productBrand?.brand.name ?? null,
              type: "SALE_CORRECTION",
              direction: "OUT",
              quantity: increase.delta,
              previousStock: priorPool.stockQuantity,
              resultingStock: cost.balance.stockQuantity,
              ...cost.evidence,
              saleId: sale.id,
              saleItemId: item.id,
              correctionId: correction.id,
              businessDate: sale.saleDate,
              actorUserId: actorId,
              reason: draft.reason,
              originatingEventKey: `sale-correction:${correction.id}:${item.id}:issue`,
            }, select: { id: true } });
            inventoryMovementIds.push(movement.id);
            if (!increase.nextCommission.eq(increase.previousCommission)) {
              const source = currentSalesCommissionSource(item, sale.salesEmployeeId)!;
              const adjustment = await tx.employeeCommissionAdjustment.create({ data: {
                employeeId: increase.employeeId,
                businessDate: source.businessDate,
                sourceType: "SALES",
                sourceId: increase.commissionSourceId,
                revision: increase.revision,
                priorAmount: increase.previousCommission,
                amount: increase.nextCommission,
                difference: commissionDifference(increase.nextCommission, increase.previousCommission),
                actorId,
                correctionId: correction.id,
                reason: draft.reason,
                requestKey: randomUUID(),
                postedAt: now,
              }, select: { id: true, difference: true } });
              commissionAdjustmentIds.push(adjustment.id);
            }
          }
          for (const decrease of review.quantityDecreases) {
            const item = sale.items.find((row) => row.id === decrease.saleItemId);
            if (!item) throw new Error("SALE_ITEM_CHANGED");
            for (const restoration of decrease.restorations) {
              if (!decrease.stockId) throw new Error("INVENTORY_SOURCE_UNAVAILABLE");
              const pool = inventoryBalances.get(decrease.stockId);
              if (!pool) throw new Error("INVENTORY_SOURCE_UNAVAILABLE");
              const cost = changeCost(pool, restoration.quantity, restoration.restoreCost, restoration.restoreCost === null ? "UNKNOWN" : "ORIGINAL_SALE");
              const where = { id: decrease.stockId, stockQuantity: pool.stockQuantity };
              const stockUpdate = item.productBrandId
                ? await tx.productBrand.updateMany({ where: { ...where, productId: item.productId }, data: cost.balance })
                : await tx.product.updateMany({ where, data: cost.balance });
              if (stockUpdate.count !== 1) throw new Error("INVENTORY_CHANGED");
              inventoryBalances.set(decrease.stockId, cost.balance);
              const movement = await tx.inventoryMovement.create({ data: {
                productId: item.productId,
                productBrandId: item.productBrandId,
                productNameSnapshot: item.productName,
                productBrandIdSnapshot: item.productBrandId,
                brandNameSnapshot: item.productBrand?.brand.name ?? null,
                type: "SALE_CORRECTION",
                direction: "IN",
                quantity: restoration.quantity,
                previousStock: pool.stockQuantity,
                resultingStock: cost.balance.stockQuantity,
                ...cost.evidence,
                saleId: sale.id,
                saleItemId: item.id,
                correctionId: correction.id,
                sourceMovementId: restoration.sourceMovementId,
                businessDate: sale.saleDate,
                actorUserId: actorId,
                reason: draft.reason,
                originatingEventKey: `sale-correction:${correction.id}:${restoration.sourceMovementId}:restore`,
              }, select: { id: true } });
              inventoryMovementIds.push(movement.id);
            }
            if (!decrease.nextCommission.eq(decrease.previousCommission)) {
              const adjustment = await tx.employeeCommissionAdjustment.create({ data: {
                employeeId: decrease.employeeId,
                businessDate: decrease.businessDate,
                sourceType: "SALES",
                sourceId: decrease.commissionSourceId,
                revision: decrease.revision,
                priorAmount: decrease.previousCommission,
                amount: decrease.nextCommission,
                difference: commissionDifference(decrease.nextCommission, decrease.previousCommission),
                actorId,
                correctionId: correction.id,
                reason: draft.reason,
                requestKey: randomUUID(),
                postedAt: now,
              }, select: { id: true, difference: true } });
              commissionAdjustmentIds.push(adjustment.id);
              if (adjustment.difference.lt(0)) {
                const assumed = await remainingSettlementAssumption(tx, decrease.employeeId, decrease.businessDate);
                if (assumed > BigInt(0)) {
                  const balance = (await commissionBalances(decrease.employeeId, tx)).find((row) => +row.businessDate === +decrease.businessDate);
                  if (balance?.unpaid.lt(0)) {
                    const excess = -monetaryCents(balance.unpaid);
                    await reverseSettlementAssumption(tx, decrease.employeeId, decrease.businessDate,
                      excess < assumed ? excess : assumed, actorId, draft.reason);
                  }
                }
                const balances = await commissionBalances(decrease.employeeId, tx);
                const sourceDay = +decrease.businessDate;
                const creditRows = balances.filter((row) => +row.businessDate === sourceDay || (+row.businessDate > sourceDay && row.unpaid.gt(0)));
                const creditPlan = allocateCommissionPayment(creditRows, BigInt(0));
                commissionCreditIds.push(...await applyCommissionCredits(tx, decrease.employeeId, creditPlan.credit));
              }
            }
          }
          for (const transfer of review.commissionTransfers) {
            if (!transfer.amount.eq(0)) {
              const adjustment = await tx.employeeCommissionAdjustment.create({ data: {
                employeeId: transfer.oldEmployeeId,
                businessDate: transfer.businessDate,
                sourceType: "SALES",
                sourceId: transfer.sourceId,
                revision: transfer.revision,
                priorAmount: transfer.amount,
                amount: new Prisma.Decimal(0),
                difference: commissionDifference(new Prisma.Decimal(0), transfer.amount),
                actorId,
                correctionId: correction.id,
                reason: draft.reason,
                requestKey: randomUUID(),
                postedAt: now,
              }, select: { id: true, difference: true } });
              commissionAdjustmentIds.push(adjustment.id);
              const assumed = await remainingSettlementAssumption(tx, transfer.oldEmployeeId, transfer.businessDate);
              if (assumed > BigInt(0)) {
                const balance = (await commissionBalances(transfer.oldEmployeeId, tx)).find((row) => +row.businessDate === +transfer.businessDate);
                if (balance?.unpaid.lt(0)) {
                  const excess = -monetaryCents(balance.unpaid);
                  await reverseSettlementAssumption(tx, transfer.oldEmployeeId, transfer.businessDate,
                    excess < assumed ? excess : assumed, actorId, draft.reason);
                }
              }
              const balances = await commissionBalances(transfer.oldEmployeeId, tx);
              const sourceDay = +transfer.businessDate;
              const creditRows = balances.filter((row) => +row.businessDate === sourceDay || (+row.businessDate > sourceDay && row.unpaid.gt(0)));
              const creditPlan = allocateCommissionPayment(creditRows, BigInt(0));
              commissionCreditIds.push(...await applyCommissionCredits(tx, transfer.oldEmployeeId, creditPlan.credit));
            }
            const source = await tx.employeeCommissionSource.create({ data: {
              employeeId: transfer.newEmployeeId,
              saleItemId: transfer.saleItemId,
              businessDate: transfer.businessDate,
              postedAt: now,
              productName: transfer.productName,
              brandName: transfer.brandName,
              quantity: transfer.quantity,
              unitCommission: transfer.unitCommission,
              amount: transfer.amount,
            }, select: { id: true } });
            addedCommissionSourceIds.push(source.id);
          }
          const replacedItemIds = new Set(review.quantityDecreases.filter((row) => row.newQuantity === 0).map((row) => row.saleItemId));
          const retainedItemIds = new Set(review.lines.flatMap((line) => line.id && !replacedItemIds.has(line.id) ? [line.id] : []));
          for (const line of review.lines) {
            if (!line.id || replacedItemIds.has(line.id)) continue;
            await tx.saleItem.update({ where: { id: line.id }, data: { quantity: line.quantity, unitPrice: line.unitPrice, lineTotal: line.lineTotal } });
          }
          for (const item of sale.items.filter((row) => row.effective && !retainedItemIds.has(row.id))) {
            await tx.saleItem.update({ where: { id: item.id }, data: { effective: false } });
          }
          for (const decrease of review.quantityDecreases.filter((row) => row.newQuantity === 0)) {
            await tx.saleItem.update({ where: { id: decrease.saleItemId }, data: { effective: false } });
          }
          const nextStatus = review.financials.proposedOutstanding === "0.00" ? "PAID" : "ACTIVE";
          await tx.sale.update({ where: { id: sale.id }, data: { totalAmount: review.financials.proposedTotal, status: nextStatus,
            salesEmployeeId: draft.salesEmployeeId || null } });
          await tx.auditLog.create({ data: {
            userId: actorId,
            action: "SALE_FINANCIAL_CORRECTED",
            entityType: "SaleCorrection",
            entityId: correction.id,
            reason: draft.reason,
            beforeData: { totalAmount: money(sale.totalAmount), status: sale.status },
            afterData: { ...afterData, addedSaleItemIds, addedCommissionSourceIds, scheduleRevisionId: scheduleRevision.id, correctionId: correction.id, inventoryMovementIds, commissionAdjustmentIds, commissionCreditIds },
          } });
          return { success: true as const, value: { correctionId: correction.id, sequence: correction.sequence } };
        }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, maxWait: 5_000, timeout: 30_000 });
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034" && attempt < 2) continue;
        throw error;
      }
    }
  } catch (error) {
    console.error("Sale correction transaction could not be confirmed.");
    return { success: false, error: error instanceof Error && /changed|correction|installment|schedule/i.test(error.message)
      ? error.message
      : "Unable to confirm the correction. Reload the sale and review the current financial details." };
  }
  return { success: false, error: "Sale data changed repeatedly. Review the current values and try again." };
}

export async function applySaleCorrection(actorId: string, rawDraft: unknown, expectedStateDigest: unknown, expectedPayloadDigest: unknown) {
  return applySaleCorrectionInternal(actorId, rawDraft, expectedStateDigest, expectedPayloadDigest);
}

export async function applyHistoricalSaleReconciliation(actorId: string, rawDraft: unknown, expectedStateDigest: unknown, expectedPayloadDigest: unknown, scope: HistoricalSaleReconciliationScope) {
  return applySaleCorrectionInternal(actorId, rawDraft, expectedStateDigest, expectedPayloadDigest, scope);
}

