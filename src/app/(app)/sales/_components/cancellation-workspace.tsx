"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  Check,
  ChevronRight,
  CircleAlert,
  ClipboardCheck,
  Flag,
  Landmark,
  LockKeyhole,
  PackageCheck,
  Wallet,
} from "lucide-react";
import { useUnsavedChangesGuard } from "@/components/common/unsaved-changes-guard";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { formatSettlementMoney as money } from "@/lib/financial-settlement-format";
import type {
  SaleSettlementDetails,
  SaleSettlementReadResult,
} from "@/lib/sale-settlement-details";
import {
  SaleCancellationForm,
  type CancellationSale,
} from "./sale-cancellation-form";
import { SaleFinancialSettlement } from "./sale-financial-settlement";
import {
  SaleProductReturns,
  type SaleProductReturnsProps,
} from "./sale-product-returns";

const stages = {
  approval: "Cancellation Approval",
  returns: "Product Returns",
  settlement: "Financial Settlement",
  refund: "Customer Refund",
  completion: "Complete Cancellation",
} as const;
const stageIcons = {
  approval: ClipboardCheck,
  returns: PackageCheck,
  settlement: Landmark,
  refund: Wallet,
  completion: Flag,
};
export type CancellationStage = keyof typeof stages;

export function cancellationLabel(status: string | undefined) {
  switch (status) {
    case "REQUESTED":
      return "Awaiting approval";
    case "APPROVED":
      return "Cancellation approved";
    case "SETTLEMENT_PENDING":
      return "Cancellation in progress";
    case "COMPLETED":
      return "Cancellation completed";
    case "ABANDONED":
      return "Cancellation abandoned";
    case "REJECTED":
      return "Request rejected";
    default:
      return "Ready to request cancellation";
  }
}

export function CancellationWorkspace({
  sale,
  role,
  returnTo,
  initial,
  scope,
  returns,
}: {
  sale: CancellationSale;
  role: "ADMIN" | "STAFF";
  returnTo: string;
  initial: SaleSettlementReadResult | null;
  scope: {
    saleId: string;
    cancellationId: string;
    settlementId: string;
  } | null;
  returns: SaleProductReturnsProps | null;
}) {
  const [selected, setSelected] = useState<CancellationStage | null>(null);
  const [updated, setUpdated] = useState<{
    base: typeof initial;
    details: SaleSettlementDetails;
  } | null>(null);
  const { requestNavigation } = useUnsavedChangesGuard();
  const router = useRouter();
  const details =
    updated?.base === initial
      ? updated.details
      : initial?.success
        ? initial.details
        : null;
  const status =
    details?.identity.cancellationStatus ?? sale.cancellation?.status;
  const completed = status === "COMPLETED";
  const active = completed || status === "SETTLEMENT_PENDING";
  const blocks = details?.completion.blocks ?? [];
  const returnAttention =
    blocks.includes("RETURNS") || blocks.includes("RESTORATION");
  const financialAttention =
    !details?.currentApproval ||
    blocks.some(
      (block) => block === "OPEN_AMENDMENT" || block === "STALE_FINANCIAL",
    );
  const refundAttention = blocks.some((block) =>
    [
      "INCIDENT",
      "MOVEMENT",
      "ATTEMPT_NOT_CLOSED",
      "RECOVERY_CLEARANCE",
    ].includes(block),
  );
  const recommended: CancellationStage = completed
    ? "completion"
    : !active
      ? "approval"
      : refundAttention
        ? "refund"
        : returnAttention
          ? "returns"
          : financialAttention
            ? "settlement"
            : blocks.length
              ? "refund"
              : "completion";
  const stage =
    selected && (active || selected === "approval") ? selected : recommended;
  const done = {
    approval: active || status === "APPROVED",
    returns: completed || Boolean(details?.returns.ready && !returnAttention),
    settlement: completed || !financialAttention,
    refund:
      completed ||
      Boolean(
        details?.currentApproval &&
        details.refunds &&
        !financialAttention &&
        !blocks.some((block) =>
          [
            "REFUND_DUE",
            "RESERVATIONS",
            "AMBIGUOUS_REFUND",
            "INCIDENT",
            "MOVEMENT",
            "ATTEMPT_NOT_CLOSED",
            "RECOVERY_CLEARANCE",
          ].includes(block),
        ),
      ),
    completion: completed,
  };
  function navigate(next: CancellationStage) {
    if (next !== stage && (active || next === "approval"))
      requestNavigation(() => setSelected(next));
  }
  return (
    <div className="mx-auto w-full min-w-0 space-y-4">
      <header className="space-y-3 rounded-xl border bg-card p-3 sm:p-4">
        <nav
          aria-label="Breadcrumb"
          className="flex items-center gap-2 text-xs text-muted-foreground"
        >
          <Button
            variant="ghost"
            size="sm"
            className="h-7 px-2 text-xs"
            onClick={() => requestNavigation(() => router.push(returnTo))}
          >
            <ArrowLeft aria-hidden="true" />
            Back to Sales
          </Button>
          <ChevronRight aria-hidden="true" className="size-3" />
          <span aria-current="page">Cancellation</span>
        </nav>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">
              Sale Cancellation
            </h1>
            <p className="mt-0.5 wrap-anywhere text-sm">
              Bill {sale.billNumber} · {sale.customer.fullName}
            </p>
          </div>
          <p
            className={cn(
              "rounded-full border px-2.5 py-1 text-xs font-medium",
              completed
                ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300"
                : "bg-muted/65",
            )}
          >
            {cancellationLabel(status)}
          </p>
        </div>
        <dl className="grid grid-cols-2 gap-x-3 gap-y-2 rounded-lg bg-muted/55 p-3 sm:grid-cols-3">
          {[
            ["Original sale amount", sale.totalAmount],
            ["Total money received", sale.grossReceived],
            [
              completed
                ? "Historical unpaid sale balance"
                : "Unpaid sale balance",
              sale.outstanding,
            ],
          ].map(([label, value]) => (
            <div className="min-w-0" key={label}>
              <dt className="text-xs text-muted-foreground">{label}</dt>
              <dd className="mt-0.5 wrap-anywhere text-sm font-semibold tabular-nums sm:text-base">
                {money(value)}
              </dd>
            </div>
          ))}
        </dl>
        {completed && (
          <p className="text-xs text-muted-foreground">
            The unpaid sale balance is historical. The cancelled sale is closed
            to collection.
          </p>
        )}
        <details className="text-sm">
          <summary className="cursor-pointer text-muted-foreground">
            Customer, products and sale history
          </summary>
          <div className="mt-2 space-y-1 border-t pt-2 text-xs wrap-anywhere">
            <p>
              NIC {sale.customer.nic} · Mobile {sale.customer.mobile}
            </p>
            <p>
              Advance {money(sale.advancePayment)} · Posted collections{" "}
              {money(sale.postedCollections)}
            </p>
            <ul>
              {sale.items.map((item) => (
                <li key={item.id}>
                  {item.productName}
                  {item.brandName && ` · ${item.brandName}`} × {item.quantity} ·{" "}
                  {money(item.lineTotal)}
                </li>
              ))}
            </ul>
          </div>
        </details>
      </header>
      <div className="space-y-2">
        <p className="text-xs font-medium text-muted-foreground">
          {Object.values(done).filter(Boolean).length} of 5 stages complete
        </p>
        <nav
          aria-label="Cancellation stages"
          className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-5"
        >
          {(Object.keys(stages) as CancellationStage[]).map((key) => {
            const current = key === stage;
            const locked = !active && key !== "approval";
            const blocked =
              !done[key] &&
              active &&
              ((key === "returns" && returnAttention) ||
                (key === "refund" && refundAttention) ||
                (key === "settlement" &&
                  blocks.some(
                    (block) =>
                      block === "OPEN_AMENDMENT" || block === "STALE_FINANCIAL",
                  )) ||
                (key === "completion" && blocks.length > 0));
            const Icon = done[key]
              ? Check
              : locked
                ? LockKeyhole
                : blocked
                  ? CircleAlert
                  : stageIcons[key];
            const description = done[key]
              ? "Complete"
              : locked
                ? "Locked"
                : recommended === key
                  ? "Suggested next"
                  : blocked
                    ? "Needs attention"
                    : "Pending";
            return (
              <button
                key={key}
                type="button"
                aria-label={stages[key]}
                aria-describedby={`cancellation-stage-${key}-status`}
                aria-current={current ? "step" : undefined}
                disabled={locked}
                onClick={() => navigate(key)}
                className={cn(
                  "flex min-h-14 min-w-0 items-center gap-2 rounded-lg border px-2 py-1.5 text-left text-xs focus-visible:outline-2 focus-visible:outline-ring sm:px-2.5 cursor-pointer enabled:hover:bg-muted/60 enabled:focus-visible:outline-2 enabled:focus-visible:outline-ring",
                  current
                    ? "border-primary/55 bg-primary/8"
                    : "bg-card enabled:hover:bg-muted/60",
                  locked && "bg-muted/40 text-muted-foreground",
                )}
              >
                <span
                  className={cn(
                    "grid size-6 shrink-0 place-items-center rounded-md bg-muted text-muted-foreground",
                    done[key] &&
                      "bg-emerald-500/10 text-emerald-800 dark:text-emerald-300",
                    blocked &&
                      "bg-amber-500/10 text-amber-800 dark:text-amber-300",
                    current &&
                      !done[key] &&
                      !blocked &&
                      "bg-primary/10 text-primary",
                  )}
                >
                  <Icon aria-hidden="true" className="size-3.5" />
                </span>
                <span className="min-w-0">
                  <span className="block font-semibold">{stages[key]}</span>
                  <span
                    id={`cancellation-stage-${key}-status`}
                    className="block text-[11px] text-muted-foreground"
                  >
                    {description}
                  </span>
                </span>
              </button>
            );
          })}
        </nav>
      </div>
      {stage === "approval" && <SaleCancellationForm role={role} sale={sale} />}
      {stage === "returns" &&
        (returns ? (
          <SaleProductReturns key={returns.cancellationId} {...returns} />
        ) : (
          <p className="text-sm text-muted-foreground">
            No Product Returns evidence is available.
          </p>
        ))}
      {active && (
        <div hidden={stage === "approval" || stage === "returns"}>
          <SaleFinancialSettlement
            scope={scope}
            initial={initial}
            stage={
              stage === "refund" || stage === "completion"
                ? stage
                : "settlement"
            }
            navigate={navigate}
            onDetails={(next) => setUpdated({ base: initial, details: next })}
          />
        </div>
      )}
    </div>
  );
}
