"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {

  Ban,
  CheckCircle2,
  CircleX,
  ClipboardX,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  useFormDirtyState,
  useUnsavedChanges,
} from "@/hooks/use-unsaved-changes";

import { notify } from "@/lib/notify";
import { MAX_CANCELLATION_REASON_LENGTH } from "@/lib/sale-cancellation";
import {
  approveSaleSettlement,
  approveSaleSettlementAmendment,
  discardSaleSettlementAmendment,
  initializeSaleSettlement,
  openSaleSettlementAmendment,
  proposeSaleSettlement,
  proposeSaleSettlementAmendment,
  readSaleSettlement,
} from "../settlement-actions";
import {
  authorizeSaleRefundRecipient,
  createSaleRefundPlan,
  replaceSaleRefundPlan,
  withdrawSaleRefundPlan,
} from "../refund-actions";
import {
  abandonSaleCancellation,
  approveCustomerRetainedGoods,
  approveSaleCancellation,
  beginSaleCancellationSettlement,
  confirmInspectedSaleReturnDisposition,
  confirmSaleReturnPlan,
  createDraftSaleReturnPlan,
  recordSaleReturnInspection,
  recordSaleReturnReceipt,
  rejectSaleCancellation,
  requestSaleCancellation,
  updateDraftSaleReturnPlan,
  voidSaleReturnPlan,
} from "../management-actions";

// Keep the reviewed Phase 3B.4 server-action references available for
// authenticated integration tests and the future Product Returns UI. This
// phase intentionally adds no functional return controls.
void [
  // Register the authenticated action for the integration harness without a UI control.
  initializeSaleSettlement,
  proposeSaleSettlement,
  approveSaleSettlement,
  openSaleSettlementAmendment,
  proposeSaleSettlementAmendment,
  approveSaleSettlementAmendment,
  discardSaleSettlementAmendment,
  readSaleSettlement,
  authorizeSaleRefundRecipient,
  replaceSaleRefundPlan,
  withdrawSaleRefundPlan,
  createSaleRefundPlan,
  createDraftSaleReturnPlan,
  updateDraftSaleReturnPlan,
  confirmSaleReturnPlan,
  voidSaleReturnPlan,
  recordSaleReturnReceipt,
  recordSaleReturnInspection,
  confirmInspectedSaleReturnDisposition,
  approveCustomerRetainedGoods,
];

type Props = {
  role: "ADMIN" | "STAFF";

  sale: {
    id: string;
    billNumber: string;
    status: string;
    saleDate: string;
    updatedAt: string;
    totalAmount: string;
    advancePayment: string;
    postedCollections: string;
    grossReceived: string;
    outstanding: string;
    customer: { fullName: string; nic: string; mobile: string };
    items: Array<{
      id: string;
      productName: string;
      brandName: string | null;
      quantity: number;
      lineTotal: string;
    }>;
    cancellation: null | {
      id: string;
      status: string;
      reason: string;
      grossReceivedSnapshot: string;
      createdAt: string;
      updatedAt: string;
      approvedAt: string | null;
      rejectionReason: string | null;
      abandonmentReason: string | null;
    };
  };
};

export type CancellationSale = Props["sale"];

export function SaleCancellationForm({ role, sale }: Props) {
  const router = useRouter();

  const [reason, setReason] = useState("");
  const [decision, setDecision] = useState<"reject" | "abandon" | null>(null);
  const [adminPassword, setAdminPassword] = useState("");
  const [pending, startTransition] = useTransition();
  const initial = useMemo(() => ({ reason: "", adminPassword: "" }), []);
  const dirty = useFormDirtyState(initial, { reason, adminPassword });
  useUnsavedChanges(dirty, {
    onDiscard: () => {
      setReason("");
      setAdminPassword("");
      setDecision(null);
    },
  });
  const active =
    sale.cancellation &&
    ["REQUESTED", "APPROVED", "SETTLEMENT_PENDING"].includes(
      sale.cancellation.status,
    )
      ? sale.cancellation
      : null;
  const canRequest = !active && ["ACTIVE", "PAID"].includes(sale.status);

  function execute(
    label: string,
    operation: () => Promise<{ success: boolean; error?: string }>,
  ) {
    if (pending) return;
    startTransition(async () => {
      const result = await operation().catch(() => ({
        success: false,
        error: "Please try again.",
      }));
      if (!result.success) {
        notify.error(`Unable to ${label.toLowerCase()}`, {
          description: result.error,
        });
        return;
      }
      notify.success(label, {
        description: `Bill ${sale.billNumber} was updated.`,
      });
      setReason("");
      setAdminPassword("");
      setDecision(null);
      router.refresh();
    });
  }

  const transitionInput = active
    ? {
        saleId: sale.id,
        cancellationId: active.id,
        originalUpdatedAt: active.updatedAt,
        reason,
        adminPassword: role === "STAFF" ? adminPassword : undefined,
      }
    : null;

  return (
      <Card size="sm">
        <CardHeader className="border-b">
          <CardTitle>Cancellation Approval</CardTitle>
          <CardDescription>
            {sale.cancellation?.status === "COMPLETED"
              ? "Cancellation completed."
              : active
                ? active.status === "REQUESTED" ? "Awaiting approval" : active.status === "APPROVED" ? "Cancellation approved" : "Cancellation in progress"
                : "No active cancellation request."}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {role === "STAFF" && active?.status === "REQUESTED" && <p className="text-sm text-muted-foreground">Ask an administrator to review and approve this request.</p>}
          {role === "STAFF" && active?.status === "APPROVED" && <p className="text-sm text-muted-foreground">Ask an administrator to open the cancellation workspace.</p>}
          {sale.cancellation && (
            <div className="rounded-lg bg-muted/50 p-3 text-sm">
              <p className="font-medium">
                Request reason
              </p>
              <p className="mt-1 text-muted-foreground">
                {sale.cancellation.reason}
              </p>
              <details className="mt-2 border-t pt-2 text-xs text-muted-foreground">
                <summary className="cursor-pointer font-medium">Request history</summary>
                <ol className="mt-2 space-y-1 border-s ps-3">
                  <li>Requested · {new Date(sale.cancellation.createdAt).toLocaleDateString("en-LK")}</li>
                  {sale.cancellation.approvedAt && <li>Approved · {new Date(sale.cancellation.approvedAt).toLocaleDateString("en-LK")}</li>}
                  {sale.cancellation.rejectionReason && <li>Rejected · {sale.cancellation.rejectionReason}</li>}
                  {sale.cancellation.abandonmentReason && <li>Abandoned · {sale.cancellation.abandonmentReason}</li>}
                </ol>
              </details>
            </div>
          )}
          {(canRequest || decision) && (
            <div className="space-y-1.5">
              <div className="flex justify-between">
                <label
                  htmlFor="cancellationReason"
                  className="text-sm font-medium"
                >
                  {canRequest ? "Cancellation reason" : "Decision reason"}
                </label>
                <span className="text-xs text-muted-foreground">
                  {reason.trim().length}/{MAX_CANCELLATION_REASON_LENGTH}
                </span>
              </div>
              <textarea
                id="cancellationReason"
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                maxLength={MAX_CANCELLATION_REASON_LENGTH}
                disabled={pending}
                className="min-h-20 w-full rounded-lg border border-input bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/30"
              />
            </div>
          )}
          {role === "STAFF" &&
            (canRequest || decision) && (
              <div className="space-y-1.5">
                <label
                  htmlFor="cancellationAdminPassword"
                  className="text-sm font-medium"
                >
                  Administrator Password
                </label>
                <input
                  id="cancellationAdminPassword"
                  type="password"
                  autoComplete="current-password"
                  value={adminPassword}
                  onChange={(event) => setAdminPassword(event.target.value)}
                  disabled={pending}
                  className="h-9 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/30"
                />
              </div>
            )}
        </CardContent>
        <div className="flex flex-wrap justify-end gap-2 border-t bg-muted/20 px-4 py-3">
          {canRequest && (
            <Button
              type="button"
              disabled={
                pending ||
                !reason.trim() || (role === "STAFF" && !adminPassword)
              }
              onClick={() =>
                execute("Cancellation requested", () =>
                  requestSaleCancellation({
                    saleId: sale.id,
                    reason,
                    originalUpdatedAt: sale.updatedAt,
                    adminPassword: role === "STAFF" ? adminPassword : undefined,
                  }),
                )
              }
            >
              <ClipboardX className="size-4" />
              Request Cancellation
            </Button>
          )}
          {active?.status === "REQUESTED" && role === "ADMIN" && (
            <>
              <Button
                type="button"
                variant="outline"
                disabled={pending || (decision === "reject" && !reason.trim())}
                onClick={() =>
                  decision !== "reject" ? (setReason(""), setDecision("reject")) : execute("Cancellation rejected", () =>
                    rejectSaleCancellation(transitionInput!),
                  )
                }
              >
                <CircleX className="size-4" />
                {decision === "reject" ? "Confirm rejection" : "Reject"}
              </Button>
              <Button
                type="button"
                disabled={pending}
                onClick={() =>
                  execute("Cancellation approved", () =>
                    approveSaleCancellation(transitionInput!),
                  )
                }
              >
                <CheckCircle2 className="size-4" />
                Approve
              </Button>
            </>
          )}
          {(active?.status === "REQUESTED" ||
            active?.status === "APPROVED") && (
            <Button
              type="button"
              variant="destructive"
              disabled={
                pending ||
                (decision === "abandon" && (!reason.trim() || (role === "STAFF" && !adminPassword)))
              }
              onClick={() =>
                decision !== "abandon" ? (setReason(""), setDecision("abandon")) : execute("Cancellation abandoned", () =>
                  abandonSaleCancellation(transitionInput!),
                )
              }
            >
              <Ban className="size-4" />
              {decision === "abandon" ? "Confirm abandonment" : "Abandon"}
            </Button>
          )}
          {active?.status === "APPROVED" && role === "ADMIN" && (
            <Button
              type="button"
              disabled={pending}
              onClick={() =>
                execute("Settlement planning opened", () =>
                  beginSaleCancellationSettlement(transitionInput!),
                )
              }
            >
              Continue cancellation
            </Button>
          )}
        </div>
      </Card>
  );
}
