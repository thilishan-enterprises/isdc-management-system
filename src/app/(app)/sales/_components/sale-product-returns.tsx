"use client";

import { useLayoutEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  Boxes,
  CheckCircle2,
  ClipboardCheck,
  PackageCheck,
} from "lucide-react";
import { AppSelect } from "@/components/common/app-select";
import { ConfirmationDialog } from "@/components/common/confirmation-dialog";
import { useUnsavedChangesGuard } from "@/components/common/unsaved-changes-guard";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { notify } from "@/lib/notify";
import {
  useFormDirtyState,
  useUnsavedChanges,
} from "@/hooks/use-unsaved-changes";
import { calculateSaleReturnProgress } from "@/lib/sale-return-progress";
import {
  approveCustomerRetainedGoods,
  confirmInspectedSaleReturnDisposition,
  confirmSaleReturnPlan,
  createDraftSaleReturnPlan,
  recordSaleReturnInspection,
  recordSaleReturnReceipt,
  restoreSaleReturnStock,
  updateDraftSaleReturnPlan,
  voidSaleReturnPlan,
} from "../management-actions";

type Plan = {
  id: string;
  saleItemId: string;
  status: "DRAFT" | "CONFIRMED" | "VOIDED";
  type: "RETURN_EXPECTED" | "RETAINED_BY_CUSTOMER" | "MISSING_UNRESOLVED";
  quantity: number;
  reason: string | null;
  updatedAt: string;
  voidReason: string | null;
  approvedAt: string | null;
  disposition: { id: string } | null;
};
type InspectionItem = {
  id: string;
  quantity: number;
  outcome: "RESTOCKABLE" | "NOT_RESTOCKABLE";
  conditionFinding: string;
  inspection: { id: string; finalizedAt: string | null; inspectedAt: string };
  disposition: { id: string } | null;
};
type Receipt = {
  id: string;
  receivedAt: string;
  reference: string | null;
  notes: string | null;
  finalizedAt: string | null;
  items: Array<{
    id: string;
    saleItemId: string;
    quantity: number;
    inspections: InspectionItem[];
  }>;
};
type Disposition = {
  id: string;
  saleItemId: string;
  type:
    | "RETURNED_RESTOCKABLE"
    | "RETURNED_NOT_RESTOCKABLE"
    | "RETAINED_BY_CUSTOMER"
    | "MISSING_UNRESOLVED";
  quantity: number;
  reason: string | null;
  settlementReference: string | null;
  approvedAt: string | null;
  originalProductName: string;
  originalBrandName: string | null;
  sourceIssueMovementId: string | null;
  sourceIssueMovement: null | {
    id: string;
    type: string;
    saleId: string | null;
    saleItemId: string | null;
    productId: string;
    productBrandId: string | null;
  };
  inspectionItem: null | {
    outcome: string;
    quantity: number;
    inspection: { finalizedAt: string | null };
    receiptItem: { receipt: { finalizedAt: string | null } };
  };
  inventoryMovement: null | { id: string; quantity: number; createdAt: string };
  destination: {
    kind: "PRODUCT" | "BRAND";
    exists: boolean;
    active: boolean;
    ownershipValid: boolean;
    stockQuantity: number | null;
  };
};
type Workspace = {
  id: string;
  status: string;
  plans: Plan[];
  receipts: Receipt[];
  dispositions: Disposition[];
} | null;
export type SaleProductReturnsProps = {
  readOnly?: boolean;
  role: "ADMIN" | "STAFF";
  saleId: string;
  billNumber: string;
  cancellationId: string;
  cancellationUpdatedAt: string;
  items: Array<{
    id: string;
    productName: string;
    brandName: string | null;
    quantity: number;
    stockDeducted: boolean;
  }>;
  workspace: Workspace;
};

const key = (prefix: string) => `${prefix}-${crypto.randomUUID()}`;
const labelType = (value: string) =>
  value
    .toLowerCase()
    .replaceAll("_", " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());

function restorationBlock(disposition: Disposition) {
  if (disposition.inventoryMovement) return "Already restored";
  if (disposition.type !== "RETURNED_RESTOCKABLE")
    return "Not classified as restockable";
  if (!disposition.inspectionItem?.receiptItem.receipt.finalizedAt)
    return "Finalized receipt evidence is missing";
  if (
    !disposition.inspectionItem.inspection.finalizedAt ||
    disposition.inspectionItem.outcome !== "RESTOCKABLE" ||
    disposition.inspectionItem.quantity !== disposition.quantity
  )
    return "Finalized restockable inspection evidence is missing";
  if (!disposition.sourceIssueMovementId || !disposition.sourceIssueMovement)
    return "Verified SALE_ISSUE provenance is missing";
  if (!disposition.destination.exists)
    return disposition.destination.kind === "BRAND"
      ? "Original ProductBrand destination is missing"
      : "Original Product destination is missing";
  if (!disposition.destination.ownershipValid)
    return "Inventory ownership does not match the original Product";
  if (!disposition.destination.active)
    return "Original inventory destination is inactive and requires review";
  return null;
}

export function SaleProductReturns({
  readOnly,
  role,
  saleId,
  billNumber,
  cancellationId,
  cancellationUpdatedAt,
  items,
  workspace,
}: SaleProductReturnsProps) {
  const router = useRouter();
  const { requestNavigation } = useUnsavedChangesGuard();
  const [pending, startTransition] = useTransition();
  const [adminPassword, setAdminPassword] = useState("");
  const [planItem, setPlanItem] = useState(items[0]?.id ?? "");
  const [planType, setPlanType] = useState("RETURN_EXPECTED");
  const [planQuantity, setPlanQuantity] = useState("1");
  const [planReason, setPlanReason] = useState("");
  const [editingPlanId, setEditingPlanId] = useState<string | null>(null);
  const [planDefaults, setPlanDefaults] = useState({ item: items[0]?.id ?? "", type: "RETURN_EXPECTED", quantity: "1", reason: "" });
  const [receiptQuantities, setReceiptQuantities] = useState<
    Record<string, string>
  >({});
  const [receiptReference, setReceiptReference] = useState("");
  const [receiptNotes, setReceiptNotes] = useState("");
  const [inspectionSource, setInspectionSource] = useState("");
  const [inspectionQuantity, setInspectionQuantity] = useState("1");
  const [inspectionOutcome, setInspectionOutcome] = useState("RESTOCKABLE");
  const [inspectionFinding, setInspectionFinding] = useState("");
  const [retainedArrangement, setRetainedArrangement] = useState("");
  const [retainedReference, setRetainedReference] = useState("");
  const [voidReason, setVoidReason] = useState("");
  const [selectedRestorations, setSelectedRestorations] = useState<string[]>(
    [],
  );
  const [restorationReason, setRestorationReason] = useState("");
  const [restoreDialogOpen, setRestoreDialogOpen] = useState(false);

  const dirty = useFormDirtyState(
    {
      planItem: planDefaults.item,
      planType: planDefaults.type,
      planQuantity: planDefaults.quantity,
      planReason: planDefaults.reason,
      receiptReference: "",
      receiptNotes: "",
      receiptQuantities: {},
      inspectionSource: "",
      inspectionQuantity: "1",
      inspectionFinding: "",
      retainedArrangement: "",
      retainedReference: "",
      voidReason: "",
      selectedRestorations: [],
      restorationReason: "",
    },
    {
      planItem,
      planType,
      planQuantity,
      planReason,
      receiptReference,
      receiptNotes,
      receiptQuantities: Object.fromEntries(
        Object.entries(receiptQuantities).filter(([, value]) => value !== ""),
      ),
      inspectionSource,
      inspectionQuantity,
      inspectionFinding,
      retainedArrangement,
      retainedReference,
      voidReason,
      selectedRestorations,
      restorationReason,
    },
  );
  useUnsavedChanges(dirty, {
    onDiscard: () => {
      resetPlanning(planDefaults.item);
      setReceiptReference("");
      setReceiptNotes("");
      setReceiptQuantities({});
      setInspectionSource("");
      setInspectionQuantity("1");
      setInspectionFinding("");
      setRetainedArrangement("");
      setRetainedReference("");
      setVoidReason("");
      setSelectedRestorations([]);
      setRestorationReason("");
      setAdminPassword("");
    },
  });

  const plans = workspace?.plans ?? [],
    receipts = workspace?.receipts ?? [],
    dispositions = workspace?.dispositions ?? [];
  const itemById = useMemo(
    () => new Map(items.map((item) => [item.id, item])),
    [items],
  );
  const receiptItems = receipts.flatMap((receipt) =>
    receipt.items.map((item) => ({ ...item, receipt })),
  );
  const inspectionItems = receiptItems.flatMap((receiptItem) =>
    receiptItem.inspections.map((inspection) => ({
      ...inspection,
      receiptItem,
    })),
  );
  const eligibleRestorations = dispositions.filter(
    (entry) => !restorationBlock(entry),
  );
  const blockedRestorations = dispositions.filter((entry) =>
    restorationBlock(entry),
  );
  const progress = items.map((item) =>
    calculateSaleReturnProgress({
      saleItemId: item.id,
      productName: item.productName,
      soldQuantity: item.quantity,
      plans: plans.filter((plan) => plan.saleItemId === item.id),
      receivedQuantities: receiptItems
        .filter((entry) => entry.saleItemId === item.id)
        .map((entry) => entry.quantity),
      inspectedQuantities: inspectionItems
        .filter((entry) => entry.receiptItem.saleItemId === item.id)
        .map((entry) => entry.quantity),
      dispositions: dispositions
        .filter((entry) => entry.saleItemId === item.id)
        .map((entry) => ({
          type: entry.type,
          quantity: entry.quantity,
          restoredQuantity: entry.inventoryMovement?.quantity ?? 0,
        })),
    }),
  );
  function run(
    title: string,
    operation: () => Promise<{ success: boolean; error?: string }>,
    clear?: () => void,
  ) {
    if (pending) return;
    startTransition(async () => {
      const result = await operation().catch(() => ({
        success: false,
        error: "Please try again.",
      }));
      if (!result.success) {
        notify.error(title, { description: result.error });
        return;
      }
      clear?.();
      notify.success(title, { description: `Bill ${billNumber} was updated.` });
      router.refresh();
    });
  }

  function confirmDisposition(
    entry: InspectionItem & { receiptItem: { saleItemId: string } },
  ) {
    if (pending) return;
    startTransition(async () => {
      const result = await confirmInspectedSaleReturnDisposition({
        saleId,
        cancellationId,
        expectedCancellationUpdatedAt: cancellationUpdatedAt,
        inspectionItemId: entry.id,
        idempotencyKey: key("disposition"),
        reason: entry.conditionFinding,
        adminPassword: consumeApprovalPassword(),
      }).catch(() => ({ success: false as const, error: "Please try again." }));
      if (!result.success) {
        notify.error("Unable to confirm disposition", {
          description: result.error,
        });
        return;
      }
      if ("unresolvedProvenance" in result && result.unresolvedProvenance)
        notify.warning("Inventory provenance requires review", {
          description:
            "The physical inspection remains preserved, but no restockable disposition was created.",
        });
      else
        notify.success("Disposition confirmed", {
          description: `Bill ${billNumber} was updated.`,
        });
      router.refresh();
    });
  }

  function consumeApprovalPassword() {
    if (role !== "STAFF") return undefined;
    setAdminPassword("");
    return adminPassword;
  }

  function destinationKey(entry: Disposition) {
    const source = entry.sourceIssueMovement!;
    return entry.destination.kind === "BRAND"
      ? `brand:${source.productBrandId}`
      : `product:${source.productId}`;
  }

  const selectedDispositionRows = eligibleRestorations.filter((entry) =>
    selectedRestorations.includes(entry.id),
  );
  const projectedByDestination = new Map<
    string,
    { name: string; current: number; selected: number }
  >();
  for (const entry of eligibleRestorations) {
    const destination = destinationKey(entry);
    const projection = projectedByDestination.get(destination) ?? {
      name: [entry.originalProductName, entry.originalBrandName]
        .filter(Boolean)
        .join(" · "),
      current: entry.destination.stockQuantity ?? 0,
      selected: 0,
    };
    if (selectedRestorations.includes(entry.id))
      projection.selected += entry.quantity;
    projectedByDestination.set(destination, projection);
  }
  const editingPlan = plans.find((plan) => plan.id === editingPlanId) ?? null;
  const eligibleItems = progress.filter(item => item.remainingUnplannedQuantity > 0);

  const [selectedOperation, selectOperation] = useState<string | null>(null);
  const operations = [
    { key: "plan", label: "Arrange returns", available: eligibleItems.length > 0 },
    { key: "receive", label: "Receive returned products", available: progress.some(item => item.remainingExpectedReceiptQuantity > 0) },
    { key: "inspect", label: "Check product condition", available: progress.some(item => item.remainingUninspectedQuantity > 0) },
    { key: "confirm", label: "Confirm return outcome", available: progress.some(item => item.remainingDispositionQuantity > 0) },
    { key: "retained", label: "Approve products kept by customer", available: plans.some(plan => plan.status === "DRAFT" && plan.type === "RETAINED_BY_CUSTOMER") },
    { key: "restore", label: "Return eligible products to stock", available: progress.some(item => item.eligibleForFutureRestorationQuantity > 0) },
  ].filter(operation => operation.available);
  const suggested = operations[0];
  const openOperation = operations.find(operation => operation.key === selectedOperation);
  const planningOpen = selectedOperation === "plan" && (Boolean(editingPlan) || Boolean(openOperation));
  const current = planningOpen ? "plan" : openOperation?.key;
  const planningPanel = useRef<HTMLDivElement>(null);
  const planningFocusRequested = useRef(false);

  function focusPlanning() {
    const panel = planningPanel.current;
    if (!panel) return;
    const productPicker = panel.querySelector<HTMLButtonElement>('[role="combobox"]');
    (productPicker && !productPicker.disabled ? productPicker : panel).focus();
  }

  useLayoutEffect(() => {
    if (planningOpen && planningFocusRequested.current) {
      planningFocusRequested.current = false;
      focusPlanning();
    }
  }, [planningOpen]);

  function resetPlanning(item: string, plan?: Plan) {
    const defaults = { item, type: plan?.type ?? "RETURN_EXPECTED", quantity: String(plan?.quantity ?? 1), reason: plan?.reason ?? "" };
    setPlanDefaults(defaults);
    setPlanItem(defaults.item);
    setPlanType(defaults.type);
    setPlanQuantity(defaults.quantity);
    setPlanReason(defaults.reason);
    setEditingPlanId(plan?.id ?? null);
  }

  const planningDirty = planItem !== planDefaults.item || planType !== planDefaults.type ||
    planQuantity !== planDefaults.quantity || planReason !== planDefaults.reason;

  function closePlanning() {
    resetPlanning(eligibleItems[0]?.saleItemId ?? "");
    selectOperation(null);
  }

  function chooseOperation(operation: string) {
    if (operation === "plan") {
      if (planningOpen) focusPlanning();
      else {
        if (!editingPlan && !planningDirty) resetPlanning(eligibleItems[0]?.saleItemId ?? "");
        planningFocusRequested.current = true;
      }
    }
    selectOperation(operation);
  }
  const itemsSummary = <ul className="divide-y overflow-hidden rounded-lg bg-muted/45 text-sm">{progress.map(item => {
    return <li key={item.saleItemId} className="space-y-1.5 px-3 py-2.5">
      <p className="font-semibold wrap-anywhere">{item.productName} · <span className="font-normal tabular-nums text-muted-foreground">{item.soldQuantity} sold</span></p>
      {itemById.get(item.saleItemId)?.stockDeducted === false && <p className="text-xs text-muted-foreground">
        No stock was deducted for this sale. Record receipt and inspection here, then review the physical count before adjusting inventory.
      </p>}
      <ul aria-label="Recorded quantities" className="flex flex-wrap gap-x-3 gap-y-1 text-xs tabular-nums text-muted-foreground">
        <li>{item.physicallyReceivedQuantity} received</li>
        <li>{item.confirmedCustomerRetainedQuantity} kept by customer</li>
        <li>{item.previouslyRestoredQuantity} returned to stock</li>
      </ul>
      {(item.remainingUnplannedQuantity || item.remainingExpectedReceiptQuantity || item.remainingUninspectedQuantity || item.remainingDispositionQuantity || item.eligibleForFutureRestorationQuantity || item.unresolvedQuantity) > 0 &&
        <p className="text-xs text-amber-700 dark:text-amber-300">
          {[
            [item.remainingUnplannedQuantity,"to arrange"], [item.remainingExpectedReceiptQuantity,"to receive"],
            [item.remainingUninspectedQuantity,"to inspect"], [item.remainingDispositionQuantity,"awaiting outcome"],
            [item.eligibleForFutureRestorationQuantity,"to restore"], [item.unresolvedQuantity,"unresolved"],
          ].filter(([count]) => Boolean(count)).map(([count,label]) => `${count} ${label}`).join(" · ")}
        </p>}
    </li>;
  })}</ul>;
  const evidenceHistory = (
    <details className="space-y-2"><summary className="cursor-pointer text-sm font-semibold">Return evidence and restoration history</summary>
    <History
      title="Return plans"
      rows={plans.map(
        (row) =>
          `${itemById.get(row.saleItemId)?.productName ?? "Product"} · ${row.quantity} · ${labelType(row.type)} · ${labelType(row.status)}`,
      )}
    />
    <History
      title="Received products"
      rows={receipts.map(
        (row) =>
          `${new Date(row.receivedAt).toLocaleDateString("en-LK")} · ${row.items.reduce((sum, item) => sum + item.quantity, 0)} unit(s)${row.reference ? ` · ${row.reference}` : ""}`,
      )}
    />
    <History
      title="Inspections"
      rows={inspectionItems.map(
        (row) =>
          `${itemById.get(row.receiptItem.saleItemId)?.productName ?? "Product"} · ${row.quantity} · ${labelType(row.outcome)} · ${row.conditionFinding}`,
      )}
    />
    <History
      title="Return outcomes and stock restoration"
      rows={dispositions.map(
        (row) =>
          `${row.originalProductName} · ${row.quantity} · ${labelType(row.type)}${row.inventoryMovement ? ` · ${row.inventoryMovement.quantity} restored` : ""}`,
      )}
    />
    </details>
  );
  if (readOnly)
    return (
      <Card
        size="sm"
        id="product-returns"
        className="mx-auto mt-4 w-full scroll-mt-4"
      >
        <CardHeader className="border-b">
          <CardTitle>Product Returns</CardTitle>
          <CardDescription>
            Return obligations resolved. Review the recorded evidence below.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-2 pt-3">
          {itemsSummary}
          {evidenceHistory}
        </CardContent>
      </Card>
    );

  return (
    <section id="product-returns" aria-label="Product Returns" className="space-y-3">
      <div className="space-y-2 rounded-lg border bg-card p-3">
        <h2 className="text-sm font-semibold">Product Returns</h2>
        {itemsSummary}
        {suggested && <p className="rounded-md bg-primary/8 px-2.5 py-1.5 text-xs"><strong>Suggested next</strong> · {suggested.label}{role === "STAFF" && suggested.key === "retained" ? " · Ask an administrator to approve." : ""}</p>}
        <div className="flex flex-wrap gap-1.5">
          {operations.map(operation => <Button key={operation.key} type="button" size="sm"
            variant={operation.key === (current ?? suggested?.key) ? "default" : "outline"} aria-pressed={current === operation.key}
            aria-controls={operation.key === "plan" ? "sale-return-planning" : undefined}
            onClick={() => chooseOperation(operation.key)}>{operation.label}</Button>)}
        </div>
      </div>
      <div className="rounded-md border bg-card p-3">{evidenceHistory}</div>
      {role === "STAFF" && (plans.some(plan => plan.status !== "VOIDED") || current === "confirm" || current === "restore") && (
            <div className="flex gap-2">
              <Input
                aria-label="Administrator password for protected actions"
                type="password"
                value={adminPassword}
                onChange={(event) => setAdminPassword(event.target.value)}
                placeholder="Administrator password for protected actions"
                autoComplete="current-password"
              />
              <Button
                type="button"
                variant="outline"
                disabled={!adminPassword || pending}
                onClick={() => setAdminPassword("")}
              >
                Clear password
              </Button>
            </div>
          )}
      <div id="sale-return-planning" ref={planningPanel} tabIndex={-1} hidden={!planningOpen}><Card size="sm">
        <CardHeader className="border-b">
          <CardTitle>Return planning</CardTitle>
          <CardDescription>
            Classify sold quantities before recording physical evidence.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3 pt-4">
          <div className="grid gap-2 md:grid-cols-[2fr_1.4fr_100px_2fr_auto]">
            <AppSelect
              value={planItem}
              onValueChange={setPlanItem}
              disabled={Boolean(editingPlan)}
              options={items.filter(item => editingPlan || eligibleItems.some(entry => entry.saleItemId === item.id)).map((item) => ({
                value: item.id,
                label: `${item.productName}${item.brandName ? ` · ${item.brandName}` : ""} (sold ${item.quantity})`,
              }))}
            />
            <AppSelect
              value={planType}
              onValueChange={setPlanType}
              options={[
                { value: "RETURN_EXPECTED", label: "Return expected" },
                {
                  value: "RETAINED_BY_CUSTOMER",
                  label: "Retained by customer",
                },
                { value: "MISSING_UNRESOLVED", label: "Missing / unresolved" },
              ]}
            />
            <Input
              type="number"
              min={1}
              value={planQuantity}
              onChange={(event) => setPlanQuantity(event.target.value)}
            />
            <Input
              value={planReason}
              onChange={(event) => setPlanReason(event.target.value)}
              placeholder="Reason / arrangement"
            />
            <Button
              disabled={pending || !planItem || Number(planQuantity) < 1}
              onClick={() =>
                run(
                  editingPlan ? "Return plan updated" : "Return plan created",
                  () =>
                    editingPlan
                      ? updateDraftSaleReturnPlan({
                          saleId,
                          cancellationId,
                          expectedCancellationUpdatedAt: cancellationUpdatedAt,
                          planId: editingPlan.id,
                          expectedPlanUpdatedAt: editingPlan.updatedAt,
                          type: planType,
                          quantity: Number(planQuantity),
                          reason: planReason,
                        })
                      : createDraftSaleReturnPlan({
                          saleId,
                          cancellationId,
                          expectedCancellationUpdatedAt: cancellationUpdatedAt,
                          saleItemId: planItem,
                          type: planType,
                          quantity: Number(planQuantity),
                          reason: planReason,
                          idempotencyKey: key("plan"),
                        }),
                  closePlanning,
                )
              }
            >
              {editingPlan ? "Save plan" : "Add plan"}
            </Button>
          </div>
          <Button type="button" variant="outline" size="sm" disabled={pending}
            onClick={() => { if (planningDirty) requestNavigation(closePlanning); else closePlanning(); }}>
            Close planning
          </Button>
        </CardContent>
      </Card></div>
      <Card size="sm">
        <CardHeader><CardTitle>Return arrangements</CardTitle></CardHeader>
        <CardContent>
          <div className="divide-y rounded-lg border">
            {plans.length === 0 ? (
              <p className="p-3 text-sm text-muted-foreground">
                No return plans yet.
              </p>
            ) : (
              plans.map((plan) => (
                <div
                  key={plan.id}
                  className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm"
                >
                  <span className="min-w-0 flex-1">
                    <strong>
                      {itemById.get(plan.saleItemId)?.productName}
                    </strong>{" "}
                    · {labelType(plan.type)} · {plan.quantity}{" "}
                    <span className="text-muted-foreground">
                      ({plan.status})
                    </span>
                    {plan.voidReason ? ` · ${plan.voidReason}` : ""}
                  </span>
                  {plan.status === "DRAFT" && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={pending}
                      onClick={() => requestNavigation(() => {
                        resetPlanning(plan.saleItemId, plan);
                        selectOperation("plan");
                      })}
                    >
                      Edit
                    </Button>
                  )}
                  {plan.status === "DRAFT" &&
                    plan.type !== "RETAINED_BY_CUSTOMER" && (
                      <Button
                        size="sm"
                        disabled={
                          pending || (role === "STAFF" && !adminPassword)
                        }
                        onClick={() =>
                          run("Return plan confirmed", () =>
                            confirmSaleReturnPlan({
                              saleId,
                              cancellationId,
                              expectedCancellationUpdatedAt:
                                cancellationUpdatedAt,
                              planId: plan.id,
                              expectedPlanUpdatedAt: plan.updatedAt,
                              adminPassword: consumeApprovalPassword(),
                            }),
                          )
                        }
                      >
                        Confirm
                      </Button>
                    )}
                  {plan.status === "CONFIRMED" && !plan.disposition && (
                    <>
                      <Input
                        className="h-8 w-48"
                        value={voidReason}
                        onChange={(event) => setVoidReason(event.target.value)}
                        placeholder="Correction reason"
                      />
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={
                          pending ||
                          !voidReason.trim() ||
                          (role === "STAFF" && !adminPassword)
                        }
                        onClick={() =>
                          run(
                            "Return plan voided",
                            () =>
                              voidSaleReturnPlan({
                                saleId,
                                cancellationId,
                                expectedCancellationUpdatedAt:
                                  cancellationUpdatedAt,
                                planId: plan.id,
                                expectedPlanUpdatedAt: plan.updatedAt,
                                reason: voidReason,
                                adminPassword: consumeApprovalPassword(),
                              }),
                            () => setVoidReason(""),
                          )
                        }
                      >
                        Void
                      </Button>
                    </>
                  )}
                </div>
              ))
            )}
          </div>
          </CardContent>
      </Card>

      <div>
        <div hidden={current !== "receive"}><Card size="sm">
          <CardHeader className="border-b">
            <CardTitle>Receive returned products</CardTitle>
            <CardDescription>
              Record finalized partial or multi-item receipt batches.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 pt-4">
            {items.map((item) => {
              const expected = plans
                .filter(
                  (plan) =>
                    plan.saleItemId === item.id &&
                    plan.status === "CONFIRMED" &&
                    plan.type === "RETURN_EXPECTED",
                )
                .reduce((sum, plan) => sum + plan.quantity, 0);
              const received = receiptItems
                .filter((entry) => entry.saleItemId === item.id)
                .reduce((sum, entry) => sum + entry.quantity, 0);
              return (
                <div
                  key={item.id}
                  className="grid grid-cols-[1fr_90px] items-center gap-2"
                >
                  <label className="text-sm">
                    {item.productName}
                    <span className="ml-2 text-xs text-muted-foreground">
                      expected {expected}, received {received}, remaining{" "}
                      {Math.max(0, expected - received)}
                    </span>
                  </label>
                  <Input
                    type="number"
                    min={0}
                    max={Math.max(0, expected - received)}
                    value={receiptQuantities[item.id] ?? ""}
                    onChange={(event) =>
                      setReceiptQuantities((current) => ({
                        ...current,
                        [item.id]: event.target.value,
                      }))
                    }
                  />
                </div>
              );
            })}
            <div className="grid gap-2 sm:grid-cols-2">
              <Input
                value={receiptReference}
                onChange={(event) => setReceiptReference(event.target.value)}
                placeholder="Receipt reference"
              />
              <Input
                value={receiptNotes}
                onChange={(event) => setReceiptNotes(event.target.value)}
                placeholder="Receipt notes"
              />
            </div>
            <Button
              className="w-full"
              disabled={
                pending ||
                !Object.values(receiptQuantities).some(
                  (value) => Number(value) > 0,
                )
              }
              onClick={() =>
                run(
                  "Physical receipt recorded",
                  () =>
                    recordSaleReturnReceipt({
                      saleId,
                      cancellationId,
                      expectedCancellationUpdatedAt: cancellationUpdatedAt,
                      idempotencyKey: key("receipt"),
                      reference: receiptReference,
                      notes: receiptNotes,
                      items: items
                        .map((item) => ({
                          saleItemId: item.id,
                          quantity: Number(receiptQuantities[item.id] ?? 0),
                        }))
                        .filter((entry) => entry.quantity > 0),
                    }),
                  () => {
                    setReceiptQuantities({});
                    setReceiptReference("");
                    setReceiptNotes("");
                  },
                )
              }
            >
              <PackageCheck className="size-4" />
              Record receipt batch
            </Button>
            <History
              title="Finalized receipts"
              rows={receipts.map(
                (entry) =>
                  `${new Date(entry.receivedAt).toLocaleString("en-LK", { timeZone: "Asia/Colombo" })} · ${entry.items.reduce((sum, item) => sum + item.quantity, 0)} unit(s)${entry.reference ? ` · ${entry.reference}` : ""}`,
              )}
            />
          </CardContent>
        </Card></div>

        <div hidden={current !== "inspect"}><Card size="sm">
          <CardHeader className="border-b">
            <CardTitle>Check product condition</CardTitle>
            <CardDescription>
              Classify finalized receipt quantities without changing stock.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 pt-4">
            <AppSelect
              value={inspectionSource}
              onValueChange={setInspectionSource}
              placeholder="Select receipt item"
              options={receiptItems
                .filter((entry) => entry.receipt.finalizedAt)
                .map((entry) => {
                  const inspected = entry.inspections.reduce(
                    (sum, item) => sum + item.quantity,
                    0,
                  );
                  return {
                    value: entry.id,
                    label: `${itemById.get(entry.saleItemId)?.productName} · received ${entry.quantity}, remaining ${Math.max(0, entry.quantity - inspected)}`,
                    disabled: inspected >= entry.quantity,
                  };
                })}
            />
            <div className="grid gap-2 sm:grid-cols-[100px_1fr]">
              <Input
                type="number"
                min={1}
                value={inspectionQuantity}
                onChange={(event) => setInspectionQuantity(event.target.value)}
              />
              <AppSelect
                value={inspectionOutcome}
                onValueChange={setInspectionOutcome}
                options={[
                  { value: "RESTOCKABLE", label: "Suitable for resale" },
                  { value: "NOT_RESTOCKABLE", label: "Not suitable for resale" },
                ]}
              />
            </div>
            <Input
              value={inspectionFinding}
              onChange={(event) => setInspectionFinding(event.target.value)}
              placeholder="Condition findings"
            />
            <Button
              className="w-full"
              disabled={
                pending || !inspectionSource || !inspectionFinding.trim()
              }
              onClick={() =>
                run(
                  "Inspection recorded",
                  () =>
                    recordSaleReturnInspection({
                      saleId,
                      cancellationId,
                      expectedCancellationUpdatedAt: cancellationUpdatedAt,
                      idempotencyKey: key("inspection"),
                      items: [
                        {
                          receiptItemId: inspectionSource,
                          quantity: Number(inspectionQuantity),
                          outcome: inspectionOutcome,
                          conditionFinding: inspectionFinding,
                        },
                      ],
                    }),
                  () => {
                    setInspectionSource("");
                    setInspectionQuantity("1");
                    setInspectionFinding("");
                  },
                )
              }
            >
              <ClipboardCheck className="size-4" />
              Record inspection
            </Button>
            <History
              title="Finalized inspections"
              rows={inspectionItems.map(
                (entry) =>
                  `${itemById.get(entry.receiptItem.saleItemId)?.productName} · ${entry.quantity} · ${labelType(entry.outcome)} · ${entry.conditionFinding}`,
              )}
            />
          </CardContent>
        </Card></div>
      </div>

      <div hidden={current !== "confirm"}><Card size="sm">
        <CardHeader className="border-b">
          <CardTitle>Confirm return outcome</CardTitle>
          <CardDescription>
            Confirm exact finalized inspection evidence. Missing provenance
            remains blocked, not damaged.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-2 pt-4">
          {inspectionItems.filter((entry) => !entry.disposition).length ===
          0 ? (
            <p className="text-sm text-muted-foreground">
              No inspection evidence awaiting disposition.
            </p>
          ) : (
            inspectionItems
              .filter((entry) => !entry.disposition)
              .map((entry) => (
                <div
                  key={entry.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-sm"
                >
                  <span>
                    {itemById.get(entry.receiptItem.saleItemId)?.productName} ·{" "}
                    {entry.quantity} · {labelType(entry.outcome)}
                  </span>
                  <Button
                    size="sm"
                    disabled={pending || (role === "STAFF" && !adminPassword)}
                    onClick={() => confirmDisposition(entry)}
                  >
                    <CheckCircle2 className="size-4" />
                    Confirm
                  </Button>
                </div>
              ))
          )}
        </CardContent>
      </Card></div>

      <div hidden={current !== "retained"}><Card size="sm">
        <CardHeader className="border-b">
          <CardTitle>Customer-retained approval</CardTitle>
          <CardDescription>
            ADMIN-only product approval. This does not approve a financial
            retained amount.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3 pt-4">
          {plans
            .filter(
              (plan) =>
                plan.status === "DRAFT" && plan.type === "RETAINED_BY_CUSTOMER",
            )
            .map((plan) => (
              <div key={plan.id} className="rounded-lg border p-3">
                <p className="text-sm font-medium">
                  {itemById.get(plan.saleItemId)?.productName} · {plan.quantity}{" "}
                  unit(s)
                </p>
                <div className="mt-2 grid gap-2 md:grid-cols-[1fr_1fr_auto]">
                  <Input
                    value={retainedArrangement}
                    onChange={(event) =>
                      setRetainedArrangement(event.target.value)
                    }
                    placeholder="Documented arrangement"
                  />
                  <Input
                    value={retainedReference}
                    onChange={(event) =>
                      setRetainedReference(event.target.value)
                    }
                    placeholder="Supporting reference"
                  />
                  <Button
                    disabled={
                      pending ||
                      role !== "ADMIN" ||
                      !retainedArrangement.trim() ||
                      !retainedReference.trim()
                    }
                    onClick={() =>
                      run(
                        "Customer-retained goods approved",
                        () =>
                          approveCustomerRetainedGoods({
                            saleId,
                            cancellationId,
                            expectedCancellationUpdatedAt:
                              cancellationUpdatedAt,
                            planId: plan.id,
                            expectedPlanUpdatedAt: plan.updatedAt,
                            idempotencyKey: key("retained"),
                            arrangement: retainedArrangement,
                            settlementReference: retainedReference,
                          }),
                        () => {
                          setRetainedArrangement("");
                          setRetainedReference("");
                        },
                      )
                    }
                  >
                    Approve
                  </Button>
                </div>
                {role !== "ADMIN" && (
                  <p className="mt-2 text-xs text-amber-700 dark:text-amber-300">
                    An active ADMIN session is required.
                  </p>
                )}
              </div>
            ))}
          {!plans.some(
            (plan) =>
              plan.status === "DRAFT" && plan.type === "RETAINED_BY_CUSTOMER",
          ) && (
            <p className="text-sm text-muted-foreground">
              No customer-retained plans await approval.
            </p>
          )}
        </CardContent>
      </Card></div>

      <div hidden={current !== "restore"}><Card size="sm">
        <CardHeader className="border-b">
          <CardTitle>Return eligible products to stock</CardTitle>
          <CardDescription>
            Only verified eligible dispositions can increase available
            inventory.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3 pt-4">
          <div className="space-y-2">
            {eligibleRestorations.map((entry) => (
              <label
                key={entry.id}
                className="flex items-center gap-3 rounded-lg border px-3 py-2 text-sm"
              >
                <input
                  type="checkbox"
                  checked={selectedRestorations.includes(entry.id)}
                  onChange={(event) =>
                    setSelectedRestorations((current) =>
                      event.target.checked
                        ? [...current, entry.id]
                        : current.filter((id) => id !== entry.id),
                    )
                  }
                />
                <span className="flex-1">
                  <strong>
                    {entry.originalProductName}
                    {entry.originalBrandName
                      ? ` · ${entry.originalBrandName}`
                      : ""}
                  </strong>
                  <span className="block text-xs text-muted-foreground">
                    {entry.quantity} unit(s) ·{" "}
                    {entry.destination.kind === "BRAND"
                      ? "ProductBrand"
                      : "Product"}{" "}
                    · current {entry.destination.stockQuantity} · projected{" "}
                    {(entry.destination.stockQuantity ?? 0) +
                      (projectedByDestination.get(destinationKey(entry))
                        ?.selected ?? 0)}
                  </span>
                </span>
              </label>
            ))}
            {eligibleRestorations.length === 0 && (
              <p className="text-sm text-muted-foreground">
                No dispositions are currently eligible for restoration.
              </p>
            )}
          </div>
          {blockedRestorations.length > 0 && (
            <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-3">
              <p className="text-sm font-medium">
                Blocked or completed dispositions
              </p>
              {blockedRestorations.map((entry) => (
                <p
                  key={entry.id}
                  className="mt-1 text-xs text-muted-foreground"
                >
                  {entry.originalProductName}
                  {entry.originalBrandName
                    ? ` · ${entry.originalBrandName}`
                    : ""}{" "}
                  · {entry.quantity}: {restorationBlock(entry)}
                </p>
              ))}
            </div>
          )}
          <Input
            value={restorationReason}
            onChange={(event) => setRestorationReason(event.target.value)}
            placeholder="Inventory restoration reason"
          />
          <Button
            className="w-full"
            disabled={
              pending ||
              selectedRestorations.length === 0 ||
              !restorationReason.trim() ||
              (role === "STAFF" && !adminPassword)
            }
            onClick={() => setRestoreDialogOpen(true)}
          >
            <Boxes className="size-4" />
            Review restoration
          </Button>
          <History
            title="Immutable restoration history"
            rows={dispositions
              .filter((entry) => entry.inventoryMovement)
              .map(
                (entry) =>
                  `${entry.originalProductName}${entry.originalBrandName ? ` · ${entry.originalBrandName}` : ""} · ${entry.inventoryMovement!.quantity} unit(s) · ${new Date(entry.inventoryMovement!.createdAt).toLocaleString("en-LK", { timeZone: "Asia/Colombo" })}`,
              )}
          />
        </CardContent>
      </Card></div>

      <ConfirmationDialog compact
        open={restoreDialogOpen}
        title="Restore Verified Inventory?"
        description="This changes available inventory and creates permanent movement evidence."
        confirmLabel="Restore Inventory"
        pending={pending}
        confirmDisabled={
          selectedDispositionRows.length === 0 ||
          (role === "STAFF" && !adminPassword)
        }
        onCancel={() => {
          setRestoreDialogOpen(false);
          setAdminPassword("");
        }}
        onConfirm={() =>
          run(
            "Inventory restored",
            () =>
              restoreSaleReturnStock({
                saleId,
                cancellationId,
                expectedCancellationUpdatedAt: cancellationUpdatedAt,
                dispositionIds: selectedDispositionRows.map(
                  (entry) => entry.id,
                ),
                idempotencyKey: key("restoration"),
                reason: restorationReason,
                adminPassword: consumeApprovalPassword(),
              }),
            () => {
              setRestoreDialogOpen(false);
              setSelectedRestorations([]);
              setRestorationReason("");
              setAdminPassword("");
            },
          )
        }
      >
        <div className="rounded-lg border bg-muted/25 p-3 text-sm">
          <p className="font-medium">
            {selectedDispositionRows.reduce(
              (sum, entry) => sum + entry.quantity,
              0,
            )}{" "}
            total unit(s)
          </p>
          {[...projectedByDestination]
            .filter(([, entry]) => entry.selected > 0)
            .map(([destination, entry]) => (
              <p
                key={destination}
                className="mt-1 text-xs text-muted-foreground"
              >
                {entry.name} · {entry.selected} selected · current{" "}
                {entry.current} · projected {entry.current + entry.selected}
              </p>
            ))}
        </div>
      </ConfirmationDialog>
    </section>
  );
}

function History({ title, rows }: { title: string; rows: string[] }) {
  return (
    <div className="rounded-lg border bg-muted/15 p-3">
      <p className="text-xs font-medium">{title}</p>
      {rows.length === 0 ? (
        <p className="mt-1 text-xs text-muted-foreground">No records.</p>
      ) : (
        <ul className="mt-1 space-y-1 border-s ps-3 text-xs text-muted-foreground">
          {rows.map((row, index) => <li key={`${row}-${index}`} className="wrap-anywhere">{row}</li>)}
        </ul>
      )}
    </div>
  );
}
