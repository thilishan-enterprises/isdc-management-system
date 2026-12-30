"use client";

import {
  collectionCents,
  collectionDay,
  collectionDecimal,
} from "@/lib/collection-money";
import { SaleCollectionActions } from "./sale-collection-actions";

import { useRef, useState } from "react";
import { Dialog } from "@base-ui/react/dialog";
import {
  CalendarDays,
  CarFront,
  CreditCard,
  FileText,
  Package,
  ReceiptText,
  UserRound,
  Wallet,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { WhatsAppPhone } from "@/components/common/whatsapp-phone";
import { getSaleVehicleAssociationDetails, type RecentSaleDetails, type SaleVehicleAssociationDetails } from "../actions";
import { calculateRecentSaleFinancials } from "../_lib/recent-sale-financials";
import { formatSaleCurrency } from "../_lib/sales-display";
import { requestSaleDetails } from "./sale-details-request";
import { SaleVehicleAssociationPanel } from "./sale-vehicle-association-panel";
import { saleHistoryItemKey } from "./sale-history-item-key";

export type RecentSaleRow = {
  id: string;
  billNumber: string;
  customerName: string;
  totalAmount: string;
  advancePayment: string;
  outstandingAmount: string;
  firstInstallmentAmount: string | null;
  saleDate: string;
  salesmanName: string | null;
};

function formatLKR(value: string | number) {
  return formatSaleCurrency(value);
}

function formatCentsLKR(cents: number | null) {
  return cents == null ? "N/A" : formatLKR(cents / 100);
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat("en-LK", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Colombo",
  }).format(new Date(value));
}

export function StatusBadge({ status }: { status: string }) {
  const styles =
    status === "PAID"
      ? "border-emerald-500/20 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
      : status === "CANCELLED" || status === "WRITTEN_OFF"
        ? "border-destructive/20 bg-destructive/10 text-destructive"
        : status === "COLLECTIONS_SUSPENDED"
          ? "border-amber-500/20 bg-amber-500/10 text-amber-800 dark:text-amber-300"
          : status === "ACTIVE"
            ? "border-emerald-500/20 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
            : "border-blue-500/20 bg-blue-500/10 text-blue-700 dark:text-blue-400";

  return (
    <span
      className={`inline-flex rounded-full border px-2.5 py-1 text-[11px] font-semibold ${styles}`}
    >
      {status.replaceAll("_", " ")}
    </span>
  );
}

function SummaryCard({
  icon: Icon,
  label,
  value,
}: {
  icon: typeof Wallet;
  label: string;
  value: string;
}) {
  return (
    <div className="rounded-lg border border-border/70 bg-muted/20 p-3">
      <div className="flex items-center gap-2 text-muted-foreground">
        <Icon className="size-3.5" aria-hidden="true" />
        <span className="text-[11px] font-medium uppercase tracking-wide">
          {label}
        </span>
      </div>
      <p className="mt-2 text-sm font-semibold tabular-nums">{value}</p>
    </div>
  );
}

function DetailSection({
  icon: Icon,
  title,
  children,
}: {
  icon: typeof Wallet;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="overflow-hidden rounded-xl border border-border/70">
      <div className="flex items-center gap-2 border-b border-border/60 bg-muted/25 px-4 py-2.5">
        <Icon className="size-4 text-muted-foreground" aria-hidden="true" />
        <h3 className="text-sm font-semibold">{title}</h3>
      </div>
      <div className="p-4">{children}</div>
    </section>
  );
}

export function DetailsContent({
  sale,
  allowAssociationMutations = false,
}: {
  sale: RecentSaleDetails;
  allowAssociationMutations?: boolean;
}) {
  const financials = calculateRecentSaleFinancials({
    totalAmount: sale.totalAmount,
    advancePayment: sale.advancePayment,
    postedPayments: sale.payments,
    installments: sale.installments,
  });
  const firstInstallment = sale.installments[0] ?? null;
  const finalInstallment = sale.installments.at(-1) ?? null;
  const visibleInstallments = sale.installments.slice(0, 12);
  const currentInstallmentNumbers = new Set(
    sale.installments.map((entry) => entry.installmentNumber),
  );
  const applied = new Map<number, number>();
  for (const payment of sale.payments) {
    for (const allocation of payment.allocations) {
      applied.set(
        allocation.installmentNumber,
        (applied.get(allocation.installmentNumber) ?? 0) +
          (collectionCents(allocation.amount) ?? 0),
      );
    }
  }

  const [association, setAssociation] = useState<SaleVehicleAssociationDetails | null>(null);
  const [associationLoaded, setAssociationLoaded] = useState(false);
  const [associationLoading, setAssociationLoading] = useState(false);
  const [associationError, setAssociationError] = useState("");
  const associationRequestVersion = useRef(0);
  const associationRequestPending = useRef(false);

  async function loadAssociation(force = false) {
    if (!force && (associationLoaded || associationRequestPending.current)) return;
    const version = ++associationRequestVersion.current;
    associationRequestPending.current = true;
    setAssociationLoading(true);
    setAssociationError("");
    try {
      const result = await getSaleVehicleAssociationDetails(sale.id);
      if (version !== associationRequestVersion.current) return;
      if (!result.success) {
        setAssociationError(result.error);
        return;
      }
      setAssociation(result.association);
      setAssociationLoaded(true);
    } catch {
      if (version === associationRequestVersion.current) {
        setAssociationError("Sale vehicle details could not be loaded. Try again.");
      }
    } finally {
      if (version === associationRequestVersion.current) {
        associationRequestPending.current = false;
        setAssociationLoading(false);
      }
    }
  }

  return (
    <div className="space-y-4">
      {sale.cancellation && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/8 px-4 py-3 text-sm">
          <p className="font-semibold">
            Cancellation{" "}
            {sale.cancellation.status.replaceAll("_", " ").toLowerCase()}
          </p>
          <p className="mt-1 text-muted-foreground">
            {sale.cancellation.reason}
          </p>
        </div>
      )}
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <SummaryCard
          icon={ReceiptText}
          label="Sale Total"
          value={formatLKR(sale.totalAmount)}
        />
        <SummaryCard
          icon={Wallet}
          label="Down Payment"
          value={formatLKR(sale.advancePayment)}
        />
        <SummaryCard
          icon={CreditCard}
          label={
            sale.status === "WRITTEN_OFF" || sale.status === "CANCELLED"
              ? "Historical unpaid balance"
              : "Outstanding"
          }
          value={formatCentsLKR(financials.outstandingCents)}
        />
        <SummaryCard
          icon={CalendarDays}
          label="Monthly Installment"
          value={formatCentsLKR(financials.regularInstallmentCents)}
        />
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <DetailSection icon={UserRound} title="Customer details">
          <dl className="grid gap-x-4 gap-y-3 text-xs sm:grid-cols-2">
            <div>
              <dt className="text-muted-foreground">Customer name</dt>
              <dd className="mt-1 font-medium [overflow-wrap:anywhere]">
                {sale.customer.fullName}
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">NIC</dt>
              <dd className="mt-1 font-medium">{sale.customer.nic}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Primary mobile</dt>
              <dd className="mt-1 font-medium">
                <WhatsAppPhone phone={sale.customer.mobile} />
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Additional mobile</dt>
              <dd className="mt-1 font-medium">
                <WhatsAppPhone
                  phone={sale.customer.additionalMobile}
                  emptyLabel="N/A"
                />
              </dd>
            </div>
            <div className="sm:col-span-2">
              <dt className="text-muted-foreground">Address</dt>
              <dd className="mt-1 font-medium leading-5">
                {sale.customer.address}
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Collection area</dt>
              <dd className="mt-1 font-medium">
                {sale.customer.area || "N/A"}
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Guarantor details</dt>
              <dd className="mt-1 whitespace-pre-wrap font-medium [overflow-wrap:anywhere]">
                {sale.customer.guarantorDetails || "N/A"}
              </dd>
            </div>
          </dl>
        </DetailSection>

        <DetailSection icon={FileText} title="Sale information">
          <dl className="grid gap-x-4 gap-y-3 text-xs sm:grid-cols-2">
            <div>
              <dt className="text-muted-foreground">Bill number</dt>
              <dd className="mt-1 font-semibold">{sale.billNumber}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Dispatch / sale date</dt>
              <dd className="mt-1 font-medium">{formatDate(sale.saleDate)}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Salesman</dt>
              <dd className="mt-1 font-medium">
                {sale.salesEmployee?.fullName || "N/A"}
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Salesman mobile</dt>
              <dd className="mt-1 font-medium">
                <WhatsAppPhone
                  phone={sale.salesEmployee?.mobile}
                  emptyLabel="N/A"
                />
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Status</dt>
              <dd className="mt-1">
                <StatusBadge status={sale.status} />
              </dd>
            </div>
            <div className="sm:col-span-2">
              <dt className="text-muted-foreground">Notes</dt>
              <dd className="mt-1 whitespace-pre-wrap font-medium leading-5 [overflow-wrap:anywhere]">
                {sale.notes || "N/A"}
              </dd>
            </div>
          </dl>
        </DetailSection>
      </div>

      <DetailSection icon={Package} title="Purchased products">
        <div className="min-w-0">
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full min-w-[620px] text-left">
              <thead className="text-muted-foreground">
                <tr>
                  <th>Product</th>
                  <th>Brand</th>
                  <th className="text-right">Quantity</th>
                  <th className="text-right">Unit price</th>
                  <th className="text-right">Line total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {sale.items.map((item) => (
                  <tr key={item.id}>
                    <td className="font-medium">{item.productName}</td>
                    <td className="text-muted-foreground">
                      {item.brandName || "N/A"}
                    </td>
                    <td className="text-right tabular-nums">{item.quantity}</td>
                    <td className="text-right tabular-nums">
                      {formatLKR(item.unitPrice)}
                    </td>
                    <td className="text-right font-medium tabular-nums">
                      {formatLKR(item.lineTotal)}
                      {item.recordedCost !== undefined && (
                        <span className="block whitespace-nowrap text-xs font-normal text-muted-foreground">
                          {item.recordedCost === null ||
                          item.originalGrossProfit == null
                            ? "Cost not recorded"
                            : `Cost ${formatLKR(item.recordedCost)} ? Original gross profit ${formatLKR(item.originalGrossProfit)}`}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="grid gap-3 md:hidden">
            {sale.items.map((item) => (
              <article
                key={item.id}
                className="min-w-0 rounded-lg border border-border/60 bg-background p-3"
              >
                <h4 className="font-medium leading-5 [overflow-wrap:anywhere]">
                  {item.productName}
                </h4>
                <p className="mt-0.5 text-xs text-muted-foreground [overflow-wrap:anywhere]">
                  Brand: {item.brandName || "N/A"}
                </p>
                <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 border-t border-border/60 pt-3 text-xs">
                  <div>
                    <dt className="text-muted-foreground">Quantity</dt>
                    <dd className="mt-0.5 font-medium tabular-nums">
                      {item.quantity}
                    </dd>
                  </div>
                  <div className="min-w-0 text-right">
                    <dt className="text-muted-foreground">Unit price</dt>
                    <dd className="mt-0.5 font-medium tabular-nums [overflow-wrap:anywhere]">
                      {formatLKR(item.unitPrice)}
                    </dd>
                  </div>
                  <div className="col-span-2 min-w-0">
                    <dt className="text-muted-foreground">Line total</dt>
                    <dd className="mt-0.5 font-semibold tabular-nums [overflow-wrap:anywhere]">
                      {formatLKR(item.lineTotal)}
                    </dd>
                    {item.recordedCost !== undefined && (
                      <p className="mt-1 text-xs font-normal leading-5 text-muted-foreground [overflow-wrap:anywhere]">
                        {item.recordedCost === null ||
                        item.originalGrossProfit == null
                          ? "Cost not recorded"
                          : `Cost ${formatLKR(item.recordedCost)} · Original gross profit ${formatLKR(item.originalGrossProfit)}`}
                      </p>
                    )}
                  </div>
                </dl>
              </article>
            ))}
          </div>
        </div>
      </DetailSection>
      <DetailSection icon={CreditCard} title="Posted payment history">
        {sale.payments.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            No posted collections have been recorded for this sale.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px]">
              <thead className="text-muted-foreground">
                <tr>
                  <th className="text-left">Payment date</th>
                  <th className="text-left">Collected by</th>
                  <th className="text-left">Allocated installments</th>
                  <th className="min-w-[150px] whitespace-nowrap text-right">
                    Actual amount
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {sale.payments.map((payment) => (
                  <tr key={payment.id}>
                    <td>{collectionDay(new Date(payment.paymentDate))}</td>
                    <td>{payment.collectedBy}</td>
                    <td className="text-muted-foreground">
                      {payment.allocations.length > 0
                        ? payment.allocations.map((entry, index) => (
                            <span key={entry.installmentNumber}>
                              {index > 0 && ", "}#{entry.installmentNumber} (
                              {formatLKR(entry.amount)})
                              {!currentInstallmentNumbers.has(
                                entry.installmentNumber,
                              ) && " · Historical"}
                            </span>
                          ))
                        : "Unallocated"}
                    </td>
                    <td className="min-w-[150px] whitespace-nowrap text-right font-semibold tabular-nums">
                      {formatLKR(payment.amount)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </DetailSection>

      <details className="group overflow-hidden rounded-xl border border-border/70">
        <summary className="flex cursor-pointer list-none items-center gap-2 border-b border-border/60 bg-muted/25 px-4 py-2.5 [&::-webkit-details-marker]:hidden">
          <CalendarDays
            className="size-4 text-muted-foreground"
            aria-hidden="true"
          />
          <span className="text-sm font-semibold">Installment information</span>
          <span className="ms-auto text-xs text-muted-foreground group-open:hidden">
            Show
          </span>
          <span className="ms-auto hidden text-xs text-muted-foreground group-open:block">
            Hide
          </span>
        </summary>
        <div className="p-4">
          {sale.installments.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              No installment schedule exists for this fully paid sale.
            </p>
          ) : (
            <div className="space-y-3">
              <dl className="grid gap-3 text-xs sm:grid-cols-4">
                <div>
                  <dt className="text-muted-foreground">First due date</dt>
                  <dd className="mt-1 font-medium">
                    {formatDate(firstInstallment!.dueDate)}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">First amount</dt>
                  <dd className="mt-1 font-medium tabular-nums">
                    {formatLKR(firstInstallment!.scheduledAmount)}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Installments</dt>
                  <dd className="mt-1 font-medium tabular-nums">
                    {sale.installments.length}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Final amount</dt>
                  <dd className="mt-1 font-medium tabular-nums">
                    {finalInstallment
                      ? formatLKR(finalInstallment.scheduledAmount)
                      : "N/A"}
                  </dd>
                </div>
              </dl>
              <div className="overflow-x-auto rounded-lg border border-border/60">
                <table className="w-full min-w-[420px]">
                  <thead className="bg-muted/30 text-muted-foreground">
                    <tr>
                      <th className="text-left">Installment</th>
                      <th className="text-left">Due date</th>
                      <th className="text-right">Scheduled amount</th>
                      <th className="text-right">
                        {sale.status === "CANCELLED"
                          ? "Historical unpaid"
                          : "Remaining"}
                      </th>
                      <th className="text-left">Payment status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/60">
                    {visibleInstallments.map((entry) => {
                      const scheduled =
                        collectionCents(entry.scheduledAmount) ?? 0;
                      const remaining = Math.max(
                        0,
                        scheduled - (applied.get(entry.installmentNumber) ?? 0),
                      );
                      return (
                        <tr key={entry.installmentNumber}>
                          <td>#{entry.installmentNumber}</td>
                          <td>{formatDate(entry.dueDate)}</td>
                          <td className="text-right font-medium tabular-nums">
                            {formatLKR(entry.scheduledAmount)}
                          </td>
                          <td className="text-right tabular-nums">
                            {formatLKR(collectionDecimal(remaining))}
                          </td>
                          <td>
                            {remaining === 0
                              ? "Paid"
                              : remaining < scheduled
                                ? "Part paid"
                                : "Unpaid"}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {sale.installments.length > visibleInstallments.length && (
                <p className="text-[11px] text-muted-foreground">
                  Showing the first {visibleInstallments.length} of{" "}
                  {sale.installments.length} scheduled installments.
                </p>
              )}
            </div>
          )}
        </div>
      </details>

      <details
        className="group overflow-hidden rounded-xl border border-border/70"
        onToggle={(event) => {
          if (event.currentTarget.open) void loadAssociation();
        }}
      >
        <summary className="flex cursor-pointer list-none items-center gap-2 border-b border-border/60 bg-muted/25 px-4 py-2.5 [&::-webkit-details-marker]:hidden">
          <CarFront className="size-4 text-muted-foreground" aria-hidden="true" />
          <span className="text-sm font-semibold">Sale vehicle association</span>
          <span className="ms-auto text-xs text-muted-foreground group-open:hidden">Show</span>
          <span className="ms-auto hidden text-xs text-muted-foreground group-open:block">Hide</span>
        </summary>
        <div className="p-4" role="region" aria-label="Sale vehicle association">
          {associationLoading && <p role="status" className="text-xs text-muted-foreground">Loading sale vehicle history…</p>}
          {associationError && <div role="alert" className="flex flex-wrap items-center justify-between gap-2 text-xs text-destructive">
            <span>{associationError}</span>
            <Button type="button" size="sm" variant="outline" onClick={() => void loadAssociation(true)}>Retry</Button>
          </div>}
          {!associationLoading && associationLoaded && <SaleVehicleAssociationPanel
            saleId={sale.id}
            saleStatus={sale.status}
            association={association}
            allowMutations={allowAssociationMutations}
            onChanged={() => void loadAssociation(true)}
          />}
        </div>
      </details>

      {sale.corrections.length > 0 && (
        <details className="group overflow-hidden rounded-xl border border-border/70">
          <summary className="flex cursor-pointer list-none items-center gap-2 border-b border-border/60 bg-muted/25 px-4 py-2.5 [&::-webkit-details-marker]:hidden">
            <FileText
              className="size-4 text-muted-foreground"
              aria-hidden="true"
            />
            <span className="text-sm font-semibold">
              Financial correction history
            </span>
            <span className="ms-auto text-xs text-muted-foreground group-open:hidden">
              Show
            </span>
            <span className="ms-auto hidden text-xs text-muted-foreground group-open:block">
              Hide
            </span>
          </summary>
          <div className="space-y-3 p-4">
            {sale.corrections.map((entry) => {
              const before =
                entry.beforeData && typeof entry.beforeData === "object"
                  ? (entry.beforeData as Record<string, unknown>)
                  : {};
              const after =
                entry.afterData && typeof entry.afterData === "object"
                  ? (entry.afterData as Record<string, unknown>)
                  : {};
              const items = Array.isArray(after.items) ? after.items : [];
              const beforeItems = Array.isArray(before.items)
                ? before.items
                : [];
              const replacements = Array.isArray(after.replacements)
                ? after.replacements
                : [];
              const salesperson =
                after.salesperson && typeof after.salesperson === "object"
                  ? (after.salesperson as Record<string, unknown>)
                  : null;
              const commissionTransfers = Array.isArray(
                after.commissionTransfers,
              )
                ? after.commissionTransfers
                : [];
              const scheduleAfter =
                entry.scheduleAfter && typeof entry.scheduleAfter === "object"
                  ? (entry.scheduleAfter as Record<string, unknown>)
                  : {};
              const scheduleItems = Array.isArray(scheduleAfter.installments)
                ? scheduleAfter.installments
                : [];
              return (
                <article
                  key={entry.id}
                  className="rounded-lg border border-border/60 p-3 text-xs"
                >
                  <div className="flex flex-wrap justify-between gap-2">
                    <p className="font-semibold">
                      Correction #{entry.sequence} ·{" "}
                      {formatDate(entry.createdAt)}
                    </p>
                    <p className="text-muted-foreground">
                      Administrator: {entry.administrator}
                    </p>
                  </div>
                  <p className="mt-2 whitespace-pre-wrap">{entry.reason}</p>
                  <div className="mt-2 grid gap-2 sm:grid-cols-2">
                    <p>
                      Sale total:{" "}
                      {typeof before.totalAmount === "string"
                        ? formatLKR(before.totalAmount)
                        : "—"}{" "}
                      →{" "}
                      {typeof after.totalAmount === "string"
                        ? formatLKR(after.totalAmount)
                        : "—"}
                    </p>
                    <p>
                      Schedule revision: {entry.scheduleRevisionId ?? "None"}
                    </p>
                    {salesperson && (
                      <p>
                        Salesperson:{" "}
                        {String(
                          (salesperson.before as Record<string, unknown> | null)
                            ?.name ?? "Unassigned",
                        )}{" "}
                        →{" "}
                        {String(
                          (salesperson.after as Record<string, unknown> | null)
                            ?.name ?? "Unassigned",
                        )}
                      </p>
                    )}
                  </div>
                  {commissionTransfers.length > 0 && (
                    <ul className="mt-2 space-y-1 text-muted-foreground">
                      {commissionTransfers.map((raw) => {
                        const transfer =
                          raw && typeof raw === "object"
                            ? (raw as Record<string, unknown>)
                            : {};
                        return (
                          <li key={saleHistoryItemKey(raw, [transfer.oldEmployeeId, transfer.newEmployeeId, transfer.productName])}>
                            {String(transfer.productName ?? "Sale item")}:
                            original entitlement adjusted to zero; corrected
                            entitlement{" "}
                            {typeof transfer.entitlement === "string"
                              ? formatLKR(transfer.entitlement)
                              : "unresolved"}{" "}
                            using preserved historical rate{" "}
                            {typeof transfer.preservedUnitRate === "string"
                              ? formatLKR(transfer.preservedUnitRate)
                              : "unresolved"}
                          </li>
                        );
                      })}
                    </ul>
                  )}
                  {items.length > 0 && (
                    <ul className="mt-2 space-y-1 text-muted-foreground">
                      {items.map((raw) => {
                        const item =
                          raw && typeof raw === "object"
                            ? (raw as Record<string, unknown>)
                            : {};
                        return (
                          <li key={saleHistoryItemKey(raw, [item.productId, item.productBrandId, item.quantity, item.unitPrice])}>
                            {String(item.productName ?? "Product")} · qty{" "}
                            {String(item.quantity ?? "—")} · unit{" "}
                            {typeof item.unitPrice === "string"
                              ? formatLKR(item.unitPrice)
                              : "—"}
                          </li>
                        );
                      })}
                    </ul>
                  )}
                  {replacements.length > 0 && (
                    <ul className="mt-2 space-y-1">
                      {replacements.map((raw) => {
                        const replacement =
                          raw && typeof raw === "object"
                            ? (raw as Record<string, unknown>)
                            : {};
                        const original = beforeItems
                          .map((value) =>
                            value && typeof value === "object"
                              ? (value as Record<string, unknown>)
                              : {},
                          )
                          .find(
                            (item) =>
                              item.id === replacement.originalSaleItemId,
                          );
                        const corrected = items
                          .map((value) =>
                            value && typeof value === "object"
                              ? (value as Record<string, unknown>)
                              : {},
                          )
                          .find(
                            (item) =>
                              item.productId ===
                                replacement.replacementProductId &&
                              item.productBrandId ===
                                replacement.replacementProductBrandId,
                          );
                        return (
                          <li key={saleHistoryItemKey(raw, [replacement.replacementProductId, replacement.replacementProductBrandId])} className="text-muted-foreground">
                            Replaced{" "}
                            {String(
                              original?.productName ??
                                replacement.originalProductId ??
                                "original item",
                            )}{" "}
                            / {String(original?.brandName ?? "No brand")} with{" "}
                            {String(
                              corrected?.productName ??
                                replacement.replacementProductId ??
                                "replacement",
                            )}{" "}
                            / {String(corrected?.brandName ?? "No brand")}
                          </li>
                        );
                      })}
                    </ul>
                  )}
                  {scheduleItems.length > 0 && (
                    <div className="mt-2 rounded-md bg-muted/30 p-2">
                      <p className="font-medium">
                        Remaining schedule after correction
                      </p>
                      <ul className="mt-1 grid gap-x-3 sm:grid-cols-2">
                        {scheduleItems.map((raw) => {
                          const installment =
                            raw && typeof raw === "object"
                              ? (raw as Record<string, unknown>)
                              : {};
                          return (
                            <li key={saleHistoryItemKey(raw, [installment.installmentNumber, installment.dueDate])}>
                              #{String(installment.installmentNumber ?? "")} ·{" "}
                              {String(installment.dueDate ?? "")} ·{" "}
                              {typeof installment.scheduledAmount === "string"
                                ? formatLKR(installment.scheduledAmount)
                                : "—"}
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  )}
                  <p className="mt-2 text-muted-foreground">
                    Inventory evidence:{" "}
                    {entry.inventoryMovementIds.length
                      ? entry.inventoryMovementIds.join(", ")
                      : "None"}
                  </p>
                  <p className="text-muted-foreground">
                    Commission evidence:{" "}
                    {entry.commissionAdjustmentIds.length
                      ? entry.commissionAdjustmentIds.join(", ")
                      : "None"}
                  </p>
                  <p className="text-muted-foreground">
                    Commission source references:{" "}
                    {entry.commissionSourceIds.length
                      ? entry.commissionSourceIds.join(", ")
                      : "None"}
                  </p>
                  <p className="text-muted-foreground">
                    Employee credit references:{" "}
                    {entry.commissionCreditIds.length
                      ? entry.commissionCreditIds.join(", ")
                      : "None"}
                  </p>
                </article>
              );
            })}
          </div>
        </details>
      )}
    </div>
  );
}

export function RecentSalesTable({ sales }: { sales: RecentSaleRow[] }) {
  const [open, setOpen] = useState(false);
  const [selectedRow, setSelectedRow] = useState<RecentSaleRow | null>(null);
  const [details, setDetails] = useState<RecentSaleDetails | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const requestVersion = useRef(0);
  const originRef = useRef<HTMLElement | null>(null);

  async function openSale(row: RecentSaleRow, origin: HTMLElement) {
    const version = ++requestVersion.current;
    originRef.current = origin;
    setSelectedRow(row);
    setDetails(null);
    setError("");
    setLoading(true);
    setOpen(true);

    try {
      const result = await requestSaleDetails(row.id);
      if (version !== requestVersion.current) return;
      if (result.success) setDetails(result.sale);
      else setError(result.error);
    } catch {
      if (version === requestVersion.current) {
        setError("Sale details could not be loaded. Please try again.");
      }
    } finally {
      if (version === requestVersion.current) setLoading(false);
    }
  }

  function refreshDetails(saleId: string) {
    const version = requestVersion.current;
    void requestSaleDetails(saleId).then((result) => {
      if (version === requestVersion.current && selectedRow?.id === saleId && result.success) {
        setDetails(result.sale);
      }
    }).catch(() => undefined);
  }

  function closeDialog() {
    requestVersion.current += 1;
    setOpen(false);
    requestAnimationFrame(() => originRef.current?.focus());
  }

  return (
    <>
      <div className="flex items-center gap-2.5 border-b border-border/70 px-4 py-3.5 sm:px-5">
        <div className="flex size-8 items-center justify-center rounded-lg bg-primary/10 text-primary">
          <ReceiptText className="size-4" />
        </div>
        <div>
          <h2 className="text-sm font-semibold">Recent sales</h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Select a sale to view its complete details.
          </p>
        </div>
      </div>

      {sales.length === 0 ? (
        <div className="flex flex-col items-center justify-center px-5 py-10 text-center">
          <FileText className="size-6 text-muted-foreground" />
          <p className="mt-2 text-sm font-semibold">No sales registered yet</p>
          <p className="mt-1 text-xs text-muted-foreground">
            Your latest sale registrations will appear here.
          </p>
        </div>
      ) : (
        <div className="min-w-0">
          <div className="hidden overflow-x-auto xl:block">
            <table className="w-full min-w-[760px] text-left">
              <thead>
                <tr className="border-b border-border/70 bg-muted/35">
                  {[
                    "Bill No.",
                    "Customer Name",
                    "Sale Total",
                    "Down Payment",
                    "Balance",
                    "First Installment",
                    "Sales Date",
                    "Salesman",
                  ].map((label) => (
                    <th
                      key={label}
                      className={`uppercase tracking-wide text-muted-foreground ${["Sale Total", "Down Payment", "Balance", "First Installment"].includes(label) ? "text-right" : ""}`}
                    >
                      {label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {sales.map((sale) => (
                  <tr
                    key={sale.id}
                    tabIndex={0}
                    aria-label={`View sale ${sale.billNumber} for ${sale.customerName}`}
                    className="cursor-pointer transition-colors hover:bg-muted/35 focus-visible:bg-primary/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/40"
                    onClick={(event) =>
                      void openSale(sale, event.currentTarget)
                    }
                    onKeyDown={(event) => {
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        void openSale(sale, event.currentTarget);
                      }
                    }}
                  >
                    <td className="whitespace-nowrap font-semibold text-primary">
                      {sale.billNumber}
                    </td>
                    <td className="max-w-[220px] whitespace-normal font-medium [overflow-wrap:anywhere]">
                      {sale.customerName}
                    </td>
                    <td className="whitespace-nowrap text-right font-medium tabular-nums">
                      {formatLKR(sale.totalAmount)}
                    </td>
                    <td className="whitespace-nowrap text-right text-muted-foreground tabular-nums">
                      {formatLKR(sale.advancePayment)}
                    </td>
                    <td className="whitespace-nowrap text-right font-semibold tabular-nums text-foreground">
                      {formatLKR(sale.outstandingAmount)}
                    </td>
                    <td className="whitespace-nowrap text-right tabular-nums">
                      {sale.firstInstallmentAmount
                        ? formatLKR(sale.firstInstallmentAmount)
                        : "N/A"}
                    </td>
                    <td className="whitespace-nowrap text-muted-foreground">
                      {formatDate(sale.saleDate)}
                    </td>
                    <td className="whitespace-nowrap font-medium">
                      {sale.salesmanName || "N/A"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="divide-y divide-border/60 xl:hidden">
            {sales.map((sale) => (
              <button
                key={sale.id}
                type="button"
                aria-label={`View sale ${sale.billNumber} for ${sale.customerName}`}
                className="block w-full min-w-0 p-3 text-left transition-colors hover:bg-muted/35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/50 sm:px-4"
                onClick={(event) => void openSale(sale, event.currentTarget)}
              >
                <span className="flex min-w-0 items-center justify-between gap-3">
                  <span className="min-w-0 font-semibold text-primary [overflow-wrap:anywhere]">
                    {sale.billNumber}
                  </span>
                  <span className="shrink-0 text-xs text-muted-foreground">
                    {formatDate(sale.saleDate)}
                  </span>
                </span>
                <span className="mt-1 block font-medium leading-5 [overflow-wrap:anywhere]">
                  {sale.customerName}
                </span>
                <span className="mt-3 grid grid-cols-2 gap-3 border-t border-border/60 pt-2.5">
                  <span className="min-w-0">
                    <span className="block text-[11px] text-muted-foreground">
                      Sale total
                    </span>
                    <span className="mt-0.5 block font-semibold tabular-nums [overflow-wrap:anywhere]">
                      {formatLKR(sale.totalAmount)}
                    </span>
                  </span>
                  <span className="min-w-0 text-right">
                    <span className="block text-[11px] text-muted-foreground">
                      Outstanding balance
                    </span>
                    <span className="mt-0.5 block font-semibold tabular-nums [overflow-wrap:anywhere]">
                      {formatLKR(sale.outstandingAmount)}
                    </span>
                  </span>
                  <span className="min-w-0">
                    <span className="block text-[11px] text-muted-foreground">
                      Down payment
                    </span>
                    <span className="mt-0.5 block text-xs tabular-nums [overflow-wrap:anywhere]">
                      {formatLKR(sale.advancePayment)}
                    </span>
                  </span>
                  <span className="min-w-0 text-right">
                    <span className="block text-[11px] text-muted-foreground">
                      First installment
                    </span>
                    <span className="mt-0.5 block text-xs tabular-nums [overflow-wrap:anywhere]">
                      {sale.firstInstallmentAmount
                        ? formatLKR(sale.firstInstallmentAmount)
                        : "N/A"}
                    </span>
                  </span>
                </span>
                <span className="mt-2 flex min-w-0 items-center justify-between gap-3 text-xs">
                  <span className="min-w-0 text-muted-foreground [overflow-wrap:anywhere]">
                    Salesperson: {sale.salesmanName || "N/A"}
                  </span>
                  <span className="shrink-0 font-medium text-primary">
                    View details
                  </span>
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      <Dialog.Root
        open={open}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) closeDialog();
        }}
      >
        <Dialog.Portal>
          <Dialog.Backdrop className="fixed inset-0 z-50 bg-black/60 backdrop-blur-[2px] data-closed:animate-out data-closed:fade-out-0 data-open:animate-in data-open:fade-in-0" />
          <Dialog.Viewport className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto p-2 sm:p-5">
            <Dialog.Popup className="flex max-h-[96dvh] w-full max-w-6xl flex-col overflow-hidden rounded-xl border border-border bg-background shadow-2xl outline-none data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 sm:max-h-[92vh]">
              <div className="sticky top-0 z-10 flex shrink-0 flex-wrap items-start justify-between gap-3 border-b border-border/70 bg-background px-4 py-3.5 sm:px-5">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Dialog.Title className="text-base font-semibold">
                      Bill {selectedRow?.billNumber}
                    </Dialog.Title>
                    {details && (
                      <StatusBadge
                        status={
                          details.suspended
                            ? "COLLECTIONS_SUSPENDED"
                            : details.status
                        }
                      />
                    )}
                  </div>
                  <Dialog.Description className="mt-1 text-xs text-muted-foreground">
                    {selectedRow?.customerName}
                    {selectedRow
                      ? ` · ${formatDate(selectedRow.saleDate)}`
                      : ""}
                  </Dialog.Description>
                </div>
                <div className="flex max-w-full flex-wrap items-center justify-end gap-2">
                  {details && <SaleCollectionActions
                    key={details.id}
                    saleId={details.id}
                    onChanged={() => refreshDetails(details.id)}
                  />}
                  <Dialog.Close
                    render={
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label="Close sale details"
                      />
                    }
                  >
                    <X className="size-4" />
                  </Dialog.Close>
                </div>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto p-3 sm:p-5">
                {loading && (
                  <div
                    className="flex min-h-56 items-center justify-center text-sm text-muted-foreground"
                    role="status"
                  >
                    Loading sale details...
                  </div>
                )}
                {!loading && error && (
                  <div
                    className="rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive"
                    role="alert"
                  >
                    <p>{error}</p>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="mt-3"
                      onClick={() =>
                        selectedRow &&
                        originRef.current &&
                        void openSale(selectedRow, originRef.current)
                      }
                    >
                      Try again
                    </Button>
                  </div>
                )}
                {!loading && details && (
                  <>
                    <DetailsContent key={details.id} sale={details} allowAssociationMutations />
                  </>
                )}
              </div>
            </Dialog.Popup>
          </Dialog.Viewport>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  );
}
