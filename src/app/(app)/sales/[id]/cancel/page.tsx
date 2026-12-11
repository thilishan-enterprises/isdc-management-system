import { Suspense } from "react";
import { connection } from "next/server";
import { notFound } from "next/navigation";
import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth-guards";
import { CancellationWorkspace } from "../../_components/cancellation-workspace";

import { readSaleSettlement } from "../../settlement-actions";

type Props = { params: Promise<{ id: string }>; searchParams: Promise<{ returnTo?: string | string[] }> };

function safeReturnTo(value: string | string[] | undefined) {
  return typeof value === "string" && (value === "/sales" || value.startsWith("/sales?")) ? value : "/sales";
}

export default function CancelSalePage(props: Props) {
  return <Suspense fallback={<div className="h-72 animate-pulse rounded-xl bg-muted" />}><CancelSaleContent {...props} /></Suspense>;
}

async function CancelSaleContent({ params, searchParams }: Props) {
  await connection();
  const session = await requireUser();
  const [{ id }, query] = await Promise.all([params, searchParams]);
  if (!id || id.length > 100) notFound();
  const sale = await prisma.sale.findUnique({
    where: { id },
    select: {
      id: true, billNumber: true, status: true, saleDate: true, totalAmount: true,
      advancePayment: true, updatedAt: true,
      customer: { select: { fullName: true, nic: true, mobile: true } },
      customerSnapshot: { select: { fullName: true, nic: true, mobile: true } },
      items: { where: { effective: true }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: { id: true, productName: true, quantity: true, stockDeducted: true, lineTotal: true, productBrand: { select: { brand: { select: { name: true } } } } } },
      payments: { orderBy: [{ paymentDate: "desc" }, { id: "desc" }], select: { id: true, amount: true, status: true, paymentDate: true } },
      cancellations: {
        orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 1,
        select: {
          id: true, status: true, reason: true, grossReceivedSnapshot: true, createdAt: true, updatedAt: true, approvedAt: true, rejectionReason: true, abandonmentReason: true,
          settlement: { select: { id: true } },
          productReturn: {
            select: {
              id: true, status: true,
              planItems: { orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: { id: true, saleItemId: true, status: true, type: true, quantity: true, reason: true, updatedAt: true, voidReason: true, approvedAt: true, disposition: { select: { id: true } } } },
              receipts: { orderBy: [{ receivedAt: "desc" }, { id: "desc" }], select: { id: true, receivedAt: true, reference: true, notes: true, finalizedAt: true, items: { orderBy: { id: "asc" }, select: { id: true, saleItemId: true, quantity: true, inspections: { select: { id: true, quantity: true, outcome: true, conditionFinding: true, inspection: { select: { id: true, finalizedAt: true, inspectedAt: true } }, disposition: { select: { id: true } } } } } } } },
              dispositions: { orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: {
                id: true, saleItemId: true, type: true, quantity: true, reason: true, settlementReference: true, approvedAt: true, originalProductId: true, originalProductBrandId: true, originalProductName: true, originalBrandName: true, sourceIssueMovementId: true,
                inventoryMovement: { select: { id: true, quantity: true, createdAt: true } },
                sourceIssueMovement: { select: { id: true, type: true, saleId: true, saleItemId: true, productId: true, productBrandId: true } },
                inspectionItem: { select: { outcome: true, quantity: true, inspection: { select: { finalizedAt: true } }, receiptItem: { select: { receipt: { select: { finalizedAt: true } } } } } },
              } },
            },
          },
        },
      },
    },
  });
  if (!sale) notFound();
  const posted = sale.payments.reduce((sum, payment) => payment.status === "POSTED" ? sum.plus(payment.amount) : sum, new Prisma.Decimal(0));
  const gross = sale.advancePayment.plus(posted);
  const outstanding = Prisma.Decimal.max(0, sale.totalAmount.minus(gross));
  const customer = sale.customerSnapshot ?? sale.customer;
  const cancellation = sale.cancellations[0] ?? null;
  const settlementScope = cancellation?.settlement ? {
    saleId: sale.id, cancellationId: cancellation.id, settlementId: cancellation.settlement.id,
  } : null;
  const role = session.user.role === "ADMIN" ? "ADMIN" : "STAFF";
  const dispositionProductIds = cancellation?.productReturn?.dispositions.map((entry) => entry.originalProductId) ?? [];
  const dispositionBrandIds = cancellation?.productReturn?.dispositions.map((entry) => entry.originalProductBrandId).filter((value): value is string => Boolean(value)) ?? [];
  const [returnProducts, returnBrands] = await Promise.all([
    dispositionProductIds.length ? prisma.product.findMany({ where: { id: { in: dispositionProductIds } }, select: { id: true, isActive: true, stockQuantity: true } }) : [],
    dispositionBrandIds.length ? prisma.productBrand.findMany({ where: { id: { in: dispositionBrandIds } }, select: { id: true, productId: true, isActive: true, stockQuantity: true } }) : [],
  ]);
  const returnProductById = new Map(returnProducts.map((entry) => [entry.id, entry]));
  const returnBrandById = new Map(returnBrands.map((entry) => [entry.id, entry]));
  const returnWorkspace = cancellation?.productReturn ? {
    id: cancellation.productReturn.id,
    status: cancellation.productReturn.status,
    plans: cancellation.productReturn.planItems.map((plan) => ({ ...plan, updatedAt: plan.updatedAt.toISOString(), approvedAt: plan.approvedAt?.toISOString() ?? null })),
    receipts: cancellation.productReturn.receipts.map((receipt) => ({ ...receipt, receivedAt: receipt.receivedAt.toISOString(), finalizedAt: receipt.finalizedAt?.toISOString() ?? null, items: receipt.items.map((item) => ({ ...item, inspections: item.inspections.map((inspection) => ({ ...inspection, inspection: { ...inspection.inspection, finalizedAt: inspection.inspection.finalizedAt?.toISOString() ?? null, inspectedAt: inspection.inspection.inspectedAt.toISOString() } })) })) })),
    dispositions: cancellation.productReturn.dispositions.map((entry) => {
      const product = returnProductById.get(entry.originalProductId) ?? null;
      const brand = entry.originalProductBrandId ? returnBrandById.get(entry.originalProductBrandId) ?? null : null;
      return { ...entry, approvedAt: entry.approvedAt?.toISOString() ?? null, inspectionItem: entry.inspectionItem ? { ...entry.inspectionItem, inspection: { finalizedAt: entry.inspectionItem.inspection.finalizedAt?.toISOString() ?? null }, receiptItem: { receipt: { finalizedAt: entry.inspectionItem.receiptItem.receipt.finalizedAt?.toISOString() ?? null } } } : null, inventoryMovement: entry.inventoryMovement ? { ...entry.inventoryMovement, createdAt: entry.inventoryMovement.createdAt.toISOString() } : null, destination: entry.originalProductBrandId ? { kind: "BRAND" as const, exists: Boolean(brand), active: Boolean(product?.isActive && brand?.isActive), ownershipValid: brand?.productId === entry.originalProductId, stockQuantity: brand?.stockQuantity ?? null } : { kind: "PRODUCT" as const, exists: Boolean(product), active: Boolean(product?.isActive), ownershipValid: true, stockQuantity: product?.stockQuantity ?? null } };
    }),
  } : null;
  const initial = settlementScope ? await readSaleSettlement(settlementScope) : null;
  return <CancellationWorkspace initial={initial} scope={settlementScope} role={role} returnTo={safeReturnTo(query.returnTo)} sale={{
    id: sale.id, billNumber: sale.billNumber, status: sale.status, saleDate: sale.saleDate.toISOString(), updatedAt: sale.updatedAt.toISOString(),
    totalAmount: sale.totalAmount.toFixed(2), advancePayment: sale.advancePayment.toFixed(2), postedCollections: posted.toFixed(2), grossReceived: gross.toFixed(2), outstanding: outstanding.toFixed(2),
    customer, items: sale.items.map((item) => ({ id: item.id, productName: item.productName, brandName: item.productBrand?.brand.name ?? null, quantity: item.quantity, lineTotal: item.lineTotal.toFixed(2) })),
    cancellation: cancellation ? { ...cancellation, grossReceivedSnapshot: cancellation.grossReceivedSnapshot.toFixed(2), createdAt: cancellation.createdAt.toISOString(), updatedAt: cancellation.updatedAt.toISOString(), approvedAt: cancellation.approvedAt?.toISOString() ?? null } : null,
  }} returns={cancellation?.status === "SETTLEMENT_PENDING" || cancellation?.status === "COMPLETED" ? {
    readOnly: cancellation.status === "COMPLETED" || Boolean(initial?.success && initial.details.returns.ready && !initial.details.completion.blocks.includes("RETURNS")),
    role,
    saleId: sale.id,
    billNumber: sale.billNumber,
    cancellationId: cancellation.id,
    cancellationUpdatedAt: cancellation.updatedAt.toISOString(),
    items: sale.items.map((item) => ({ id: item.id, productName: item.productName, brandName: item.productBrand?.brand.name ?? null, quantity: item.quantity, stockDeducted: item.stockDeducted })),
    workspace: returnWorkspace,
  } : null} />
  ;
}
