"use client";

import { useCallback, useEffect, useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, Plus, Save, ShieldCheck, Trash2 } from "lucide-react";
import { AppSelect } from "@/components/common/app-select";
import { AppSearchSelect, type AppSearchOption } from "@/components/common/app-search-select";
import { AppDatePicker } from "@/components/common/app-date-picker";
import { AppInput } from "@/components/common/app-input";
import { AppTextarea } from "@/components/common/app-textarea";
import { FormField } from "@/components/common/form-field";
import { useFormDirtyState, useUnsavedChanges } from "@/hooks/use-unsaved-changes";
import { useUnsavedChangesGuard } from "@/components/common/unsaved-changes-guard";
import { notify } from "@/lib/notify";
import { Button } from "@/components/ui/button";
import { ConfirmationDialog } from "@/components/common/confirmation-dialog";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { MAX_SALE_NOTES_LENGTH } from "../_lib/sale-edit";
import { hasSaleMetadataCorrection, MAX_SALE_METADATA_CORRECTION_REASON_LENGTH } from "../_lib/sale-edit";
import { CollectionAreaSelect } from "./collection-area-select";
import { applySaleFinancialCorrection, reviewSaleFinancialCorrection, updateSaleMetadata } from "../management-actions";
import { searchSaleCatalogue } from "../catalogue-actions";

type SaleEditDetails = {
  id: string;
  billNumber: string;
  status: string;
  updatedAt: string;
  saleDate: string;
  notes: string;
  salesEmployeeId: string;
  salesEmployee: { fullName: string; isActive: boolean } | null;
  customerSnapshotAvailable: boolean;
  customerId: string | null;
  customerUpdatedAt: string;
  customer: {
    fullName: string;
    nic: string;
    mobile: string;
    additionalMobile: string | null;
    address: string;
    area: string | null;
    guarantorDetails: string | null;
  };
  totalAmount: string;
  advancePayment: string;
  outstandingAmount: string;
  items: Array<{
    id: string;
    productId: string;
    productBrandId: string | null;
    productName: string;
    brandName: string | null;
    quantity: number;
    unitPrice: string;
    lineTotal: string;
  }>;
  installments: Array<{ id: string; installmentNumber: number; dueDate: string; scheduledAmount: string }>;
};

type EditableValues = {
  billNumber: string;
  collectionArea: string;
  guarantorDetails: string;
  notes: string;
  salesEmployeeId: string;
  customerFullName: string;
  customerNic: string;
  customerMobile: string;
  customerAdditionalMobile: string;
  customerAddress: string;
};
type SaleCorrectionDraft = {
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
type SaleCorrectionReview = {
  stateDigest: string;
  payloadDigest: string;
  draft: SaleCorrectionDraft;
  value: {
    financials: {
      currentTotal: string;
      proposedTotal: string;
      grossReceived: string;
      currentOutstanding: string;
      proposedOutstanding: string;
    };
    scheduleSummary: { count: number; firstDueDate: string | null; monthlyAmount: string; total: string };
    lines: Array<{ id: string | null; productId: string; productBrandId: string | null; productName: string; brandName: string | null; quantity: number; unitPrice: string; lineTotal: string }>;
    schedule: Array<{ installmentNumber: number; dueDate: string; scheduledAmount: string }>;
    inventoryImpact: string;
    commissionImpact: string;
  };
};
type CorrectionProductSelection = { product: AppSearchOption; brand: AppSearchOption | null };
type AddedCorrectionLine = { key: string; selection: CorrectionProductSelection | null; quantity: string; unitPrice: string };

function formatLKR(value: string) {
  return new Intl.NumberFormat("en-LK", {
    style: "currency",
    currency: "LKR",
    minimumFractionDigits: 2,
  }).format(Number(value));
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat("en-LK", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Colombo" }).format(new Date(value));
}

function ReadOnlyField({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
      <dd className="mt-1 break-words text-sm font-medium">{value}</dd>
    </div>
  );
}

export function SaleEditForm({
  sale,
  employees,
  role,
  returnTo,
}: {
  sale: SaleEditDetails;
  employees: Array<{ id: string; fullName: string }>;
  role: "ADMIN" | "STAFF";
  returnTo: string;
}) {
  const router = useRouter();
  const initialValues = useMemo<EditableValues>(
    () => ({
      billNumber: sale.billNumber,
      collectionArea: sale.customer.area ?? "",
      guarantorDetails: sale.customer.guarantorDetails ?? "",
      notes: sale.notes,
      salesEmployeeId: sale.salesEmployeeId,
      customerFullName: sale.customer.fullName,
      customerNic: sale.customer.nic,
      customerMobile: sale.customer.mobile,
      customerAdditionalMobile: sale.customer.additionalMobile ?? "",
      customerAddress: sale.customer.address,
    }),
    [sale.billNumber, sale.customer.fullName, sale.customer.nic, sale.customer.mobile, sale.customer.additionalMobile, sale.customer.address, sale.customer.area, sale.customer.guarantorDetails, sale.notes, sale.salesEmployeeId],
  );
  const [values, setValues] = useState(initialValues);
  const [adminPassword, setAdminPassword] = useState("");
  const [metadataCorrectionReason, setMetadataCorrectionReason] = useState("");
  const [customerProfileChoice, setCustomerProfileChoice] = useState<"sale-only" | "profile">("sale-only");
  const [confirmCustomerProfileUpdate, setConfirmCustomerProfileUpdate] = useState(false);
  const [saved, setSaved] = useState(false);
  const [nextDestination, setNextDestination] = useState<string | null>(null);
  const [correctionPrices, setCorrectionPrices] = useState(() => Object.fromEntries(sale.items.map((item) => [item.id, item.unitPrice])));
  const [correctionQuantities, setCorrectionQuantities] = useState(() => Object.fromEntries(sale.items.map((item) => [item.id, String(item.quantity)])));
  const [correctionSelections, setCorrectionSelections] = useState<Record<string, CorrectionProductSelection>>(() => Object.fromEntries(sale.items.map((item) => [item.id, {
    product: { value: item.productId, label: item.productName },
    brand: item.productBrandId ? { value: item.productBrandId, label: item.brandName ?? "Selected brand" } : null,
  }])));
  const [removedCorrectionItems, setRemovedCorrectionItems] = useState<Set<string>>(() => new Set());
  const [addedCorrectionLines, setAddedCorrectionLines] = useState<AddedCorrectionLine[]>([]);
  const [monthlyAmount, setMonthlyAmount] = useState(sale.installments[0]?.scheduledAmount ?? sale.outstandingAmount);
  const [firstDueDate, setFirstDueDate] = useState(() => sale.installments[0]?.dueDate.slice(0, 10) ?? "");
  const [correctionReason, setCorrectionReason] = useState("");
  const [correctionSalesEmployeeId, setCorrectionSalesEmployeeId] = useState(sale.salesEmployeeId);
  const [correctionRecordingErrorConfirmed, setCorrectionRecordingErrorConfirmed] = useState(false);
  const [review, setReview] = useState<SaleCorrectionReview | null>(null);
  const [correctionSaved, setCorrectionSaved] = useState(false);
  const [pending, startTransition] = useTransition();
  const { requestNavigation } = useUnsavedChangesGuard();
  const metadataDirty = useFormDirtyState(initialValues, values) && !saved;
  const correctionDirty = role === "ADMIN" && !correctionSaved && (
    correctionReason.trim().length > 0 || correctionSalesEmployeeId !== sale.salesEmployeeId || monthlyAmount !== (sale.installments[0]?.scheduledAmount ?? sale.outstandingAmount) ||
    firstDueDate !== (sale.installments[0]?.dueDate.slice(0, 10) ?? "") || sale.items.some((item) =>
      correctionPrices[item.id] !== item.unitPrice || correctionQuantities[item.id] !== String(item.quantity) ||
      correctionSelections[item.id]?.product.value !== item.productId || (correctionSelections[item.id]?.brand?.value ?? null) !== item.productBrandId) ||
    correctionRecordingErrorConfirmed || removedCorrectionItems.size > 0 || addedCorrectionLines.length > 0
  );
  const needsRecordingErrorConfirmation = sale.items.some((item) => Number(correctionQuantities[item.id] ?? item.quantity) < item.quantity ||
    correctionSelections[item.id]?.product.value !== item.productId || (correctionSelections[item.id]?.brand?.value ?? null) !== item.productBrandId) ||
    removedCorrectionItems.size > 0 || addedCorrectionLines.length > 0;
  const dirty = metadataDirty || correctionDirty;
  const metadataCorrectionRequired = hasSaleMetadataCorrection(initialValues, values);
  const customerPersonalDetailsChanged = values.customerFullName !== initialValues.customerFullName || values.customerNic !== initialValues.customerNic ||
    values.customerMobile !== initialValues.customerMobile || values.customerAdditionalMobile !== initialValues.customerAdditionalMobile || values.customerAddress !== initialValues.customerAddress;
  const salespersonOptions = useMemo(() => {
    const options = employees.map((employee) => ({
      value: employee.id,
      label: employee.fullName,
    }));
    if (
      sale.salesEmployeeId &&
      sale.salesEmployee &&
      !employees.some((employee) => employee.id === sale.salesEmployeeId)
    ) {
      options.unshift({
        value: sale.salesEmployeeId,
        label: `${sale.salesEmployee.fullName} (Inactive)`,
      });
    }
    return [{ value: "unassigned", label: "Unassigned" }, ...options];
  }, [employees, sale.salesEmployee, sale.salesEmployeeId]);
  const salespersonSearch = useCallback(async (query: string) => {
    const normalized = query.trim().toLocaleLowerCase();
    return salespersonOptions.filter((option) => !normalized || option.label.toLocaleLowerCase().includes(normalized));
  }, [salespersonOptions]);
  const discard = useCallback(() => {
    setValues(initialValues);
    setAdminPassword("");
    setMetadataCorrectionReason("");
  }, [initialValues]);
  useUnsavedChanges(dirty, { onDiscard: discard });

  useEffect(() => {
    if (saved && nextDestination) router.push(nextDestination);
  }, [nextDestination, router, saved]);

  function save() {
    if (pending) return;
    if (customerProfileChoice === "profile" && customerPersonalDetailsChanged && sale.customerId && !confirmCustomerProfileUpdate) {
      setConfirmCustomerProfileUpdate(true);
      return;
    }
    if (values.notes.trim().length > MAX_SALE_NOTES_LENGTH) {
      notify.error("Notes are too long", {
        description: `Use ${MAX_SALE_NOTES_LENGTH.toLocaleString()} characters or fewer.`,
      });
      return;
    }
    if (metadataCorrectionRequired && metadataCorrectionReason.trim().length < 5) {
      notify.error("Correction reason required", { description: "Explain why the bill number or sale-time details are being corrected." });
      return;
    }
    if (role === "STAFF" && !adminPassword.trim()) {
      notify.error("Administrator authorization required", {
        description: "Enter an active administrator's password to save changes.",
      });
      return;
    }

    startTransition(async () => {
      try {
        const result = await updateSaleMetadata({
          id: sale.id,
          billNumber: values.billNumber,
          collectionArea: values.collectionArea,
          guarantorDetails: values.guarantorDetails,
          notes: values.notes,
          salesEmployeeId: values.salesEmployeeId,
          ...(values.customerFullName !== sale.customer.fullName ? { customerFullName: values.customerFullName } : {}),
          ...(values.customerNic !== sale.customer.nic ? { customerNic: values.customerNic } : {}),
          ...(values.customerMobile !== sale.customer.mobile ? { customerMobile: values.customerMobile } : {}),
          ...(values.customerAdditionalMobile !== (sale.customer.additionalMobile ?? "") ? { customerAdditionalMobile: values.customerAdditionalMobile } : {}),
          ...(values.customerAddress !== sale.customer.address ? { customerAddress: values.customerAddress } : {}),
          correctionReason: metadataCorrectionReason,
          originalUpdatedAt: sale.updatedAt,
          customerProfileChoice: customerProfileChoice === "profile" && customerPersonalDetailsChanged && sale.customerId ? "profile" : "sale-only",
          expectedCustomerUpdatedAt: sale.customerUpdatedAt,
          adminPassword: role === "STAFF" ? adminPassword : undefined,
        });
        if (!result.success) {
          notify.error("Unable to update sale", {
            description: result.error ?? "Please try again.",
          });
          return;
        }
        if (!result.changed) {
          notify.info("No changes to save");
          setAdminPassword("");
          return;
        }
        notify.success("Sale updated successfully", {
          description: `Bill ${values.billNumber} was updated.`,
        });
        setSaved(true);
        setConfirmCustomerProfileUpdate(false);
        setNextDestination(returnTo);
      } catch {
        notify.error("Unable to update sale", {
          description: "Please try again.",
        });
      }
    });
  }

  function reviewCorrection() {
    if (role !== "ADMIN" || sale.status !== "ACTIVE") return;
    if (addedCorrectionLines.some((line) => !line.selection)) {
      notify.error("Choose a product for every added line");
      return;
    }
    const draft: SaleCorrectionDraft = {
      saleId: sale.id,
      requestKey: crypto.randomUUID(),
      reason: correctionReason,
      expectedUpdatedAt: sale.updatedAt,
      salesEmployeeId: correctionSalesEmployeeId,
      inventoryRecordingErrorConfirmed: correctionRecordingErrorConfirmed,
      lines: [...sale.items.filter((item) => !removedCorrectionItems.has(item.id)).map((item) => ({ saleItemId: item.id, productId: correctionSelections[item.id]?.product.value ?? item.productId,
        productBrandId: correctionSelections[item.id] ? correctionSelections[item.id].brand?.value ?? null : item.productBrandId,
        quantity: Number(correctionQuantities[item.id] ?? item.quantity), unitPrice: correctionPrices[item.id] ?? item.unitPrice })),
        ...addedCorrectionLines.flatMap((line) => line.selection ? [{ productId: line.selection.product.value, productBrandId: line.selection.brand?.value ?? null,
          quantity: Number(line.quantity), unitPrice: line.unitPrice }] : [])],
      monthlyAmount,
      firstDueDate,
    };
    startTransition(async () => {
      const result = await reviewSaleFinancialCorrection(draft);
      if (!result.success) { setReview(null); notify.error("Correction review unavailable", { description: result.error }); return; }
      setReview({ stateDigest: result.value.stateDigest, payloadDigest: result.value.payloadDigest, draft, value: result.value });
    });
  }

  function applyCorrection() {
    if (!review || role !== "ADMIN") return;
    startTransition(async () => {
      const result = await applySaleFinancialCorrection(review.draft, review.stateDigest, review.payloadDigest);
      if (!result.success) { notify.error("Correction was not applied", { description: result.error }); setReview(null); return; }
      notify.success("Sale correction recorded", { description: `Correction #${result.value.sequence} was saved.` });
      setCorrectionPrices(Object.fromEntries(review.draft.lines.flatMap((line) => line.saleItemId ? [[line.saleItemId, line.unitPrice]] : [])));
      setCorrectionQuantities(Object.fromEntries(review.draft.lines.flatMap((line) => line.saleItemId ? [[line.saleItemId, String(line.quantity)]] : [])));
      setRemovedCorrectionItems(new Set());
      setAddedCorrectionLines([]);
      setCorrectionSaved(true);
      router.refresh();
    });
  }

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
            Sales Management
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight">Edit Sale</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Update sale-time customer details and descriptive information for bill {sale.billNumber}.
          </p>
        </div>
        <Button type="button" variant="outline" onClick={() => requestNavigation(() => router.push(returnTo))}>
          <ArrowLeft className="size-4" />
          Back to Sales
        </Button>
      </div>

      {role === "ADMIN" && sale.status === "ACTIVE" && <Card size="sm">
        <CardHeader className="border-b">
          <CardTitle>Financial Sale Correction</CardTitle>
          <CardDescription>Correct the salesperson, products, quantities, selling prices, or remaining installment terms. Salesperson changes preserve original commission sources and payments while reconciling entitlement and forward credits.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 md:grid-cols-2">
          <div className="space-y-1.5 md:col-span-2"><FormField label="Corrected salesperson" htmlFor="correction-salesperson" description={`Current salesperson: ${sale.salesEmployee?.fullName ?? "Unassigned"}. Historical commission rates on unchanged items are preserved.`}>
            <AppSearchSelect id="correction-salesperson" label="Corrected salesperson" value={salespersonOptions.find((option) => option.value === correctionSalesEmployeeId) ?? null}
              search={salespersonSearch} searchPlaceholder="Search employees" placeholder="Select salesperson" disabled={pending}
              onChange={(option) => { if (!option || option.value === "unassigned") return; setCorrectionSalesEmployeeId(option.value); setCorrectionSaved(false); setReview(null); }} />
          </FormField></div>
          {sale.items.map((item) => <div className="space-y-3 rounded-lg border border-border/60 p-3" key={item.id}>
            <label className="flex items-center gap-2 text-xs text-muted-foreground"><input type="checkbox" checked={removedCorrectionItems.has(item.id)} disabled={pending} onChange={(event) => { setCorrectionSaved(false); setCorrectionRecordingErrorConfirmed(false); setRemovedCorrectionItems((current) => { const next = new Set(current); if (event.target.checked) next.add(item.id); else next.delete(item.id); return next; }); setReview(null); }} className="accent-primary" />Remove this incorrectly recorded line</label>
            <FormField label="Product" htmlFor={`correction-product-${item.id}`}>
              <AppSearchSelect id={`correction-product-${item.id}`} label="Product" value={correctionSelections[item.id]?.product ?? { value: item.productId, label: item.productName }}
                search={(query) => searchSaleCatalogue("product", query)} searchPlaceholder="Search products" placeholder="Select product" disabled={pending}
                onChange={(option) => { if (!option) return; setCorrectionSaved(false); setCorrectionRecordingErrorConfirmed(false); setCorrectionSelections((current) => ({ ...current, [item.id]: { product: option, brand: null } })); setReview(null); }} />
            </FormField>
            <FormField label="Brand or variant" htmlFor={`correction-brand-${item.id}`} description="Required when the selected product has active variants.">
              <AppSearchSelect id={`correction-brand-${item.id}`} label="Brand or variant" value={correctionSelections[item.id]?.brand ?? null}
                search={(query) => searchSaleCatalogue("brand", query, undefined, undefined, correctionSelections[item.id]?.product.value ?? item.productId)}
                searchPlaceholder="Search brands" placeholder="Select brand or no brand" clearable disabled={pending}
                onChange={(option) => { setCorrectionSaved(false); setCorrectionRecordingErrorConfirmed(false); setCorrectionSelections((current) => ({ ...current, [item.id]: { product: current[item.id]?.product ?? { value: item.productId, label: item.productName }, brand: option } })); setReview(null); }} />
            </FormField>
            <FormField label="Corrected quantity" htmlFor={`correction-quantity-${item.id}`} description={`Original quantity: ${item.quantity}. Reductions restore only eligible original issue evidence.`}>
              <AppInput id={`correction-quantity-${item.id}`} type="number" min={1} step="1" inputMode="numeric" value={correctionQuantities[item.id] ?? String(item.quantity)} disabled={pending} onChange={(event) => { setCorrectionSaved(false); setCorrectionRecordingErrorConfirmed(false); setCorrectionQuantities((current) => ({ ...current, [item.id]: event.target.value })); setReview(null); }} />
            </FormField>
            <label className="text-sm font-medium" htmlFor={`correction-price-${item.id}`}>{item.productName} · {item.brandName ?? "No brand"} ({item.quantity})</label>
            <input id={`correction-price-${item.id}`} type="number" min="0.01" step="0.01" inputMode="decimal" value={correctionPrices[item.id] ?? item.unitPrice} disabled={pending} onChange={(event) => { setCorrectionSaved(false); setCorrectionPrices((current) => ({ ...current, [item.id]: event.target.value })); setReview(null); }} className="h-9 w-full rounded-lg border border-input bg-background px-3 text-sm tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring/30 disabled:opacity-50" />
          </div>)}
          <div className="space-y-3 md:col-span-2">
            {addedCorrectionLines.map((line) => <div key={line.key} className="grid gap-3 rounded-lg border border-dashed border-border/80 p-3 sm:grid-cols-2">
              <div className="space-y-1.5"><label className="text-sm font-medium" htmlFor={`added-product-${line.key}`}>Added product</label><AppSearchSelect id={`added-product-${line.key}`} label="Added product" value={line.selection?.product ?? null} search={(query) => searchSaleCatalogue("product", query)} searchPlaceholder="Search products" placeholder="Select product" disabled={pending}
                onChange={(option) => { if (!option) return; setCorrectionSaved(false); setCorrectionRecordingErrorConfirmed(false); setAddedCorrectionLines((rows) => rows.map((row) => row.key === line.key ? { ...row, selection: { product: option, brand: null } } : row)); setReview(null); }} /></div>
              <div className="space-y-1.5"><label className="text-sm font-medium" htmlFor={`added-brand-${line.key}`}>Brand or variant</label><AppSearchSelect id={`added-brand-${line.key}`} label="Brand or variant" value={line.selection?.brand ?? null} search={(query) => searchSaleCatalogue("brand", query, undefined, undefined, line.selection?.product.value)} searchPlaceholder="Search brands" placeholder="Select brand or no brand" clearable disabled={pending || !line.selection}
                onChange={(option) => { setCorrectionSaved(false); setAddedCorrectionLines((rows) => rows.map((row) => row.key === line.key && row.selection ? { ...row, selection: { ...row.selection, brand: option } } : row)); setReview(null); }} /></div>
              <div className="space-y-1.5"><label className="text-sm font-medium" htmlFor={`added-quantity-${line.key}`}>Quantity</label><AppInput id={`added-quantity-${line.key}`} type="number" min={1} step="1" value={line.quantity} disabled={pending} onChange={(event) => { setCorrectionSaved(false); setReview(null); setAddedCorrectionLines((rows) => rows.map((row) => row.key === line.key ? { ...row, quantity: event.target.value } : row)); }} /></div>
              <div className="space-y-1.5"><label className="text-sm font-medium" htmlFor={`added-price-${line.key}`}>Unit selling price</label><AppInput id={`added-price-${line.key}`} type="number" min="0.01" step="0.01" value={line.unitPrice} disabled={pending} onChange={(event) => { setCorrectionSaved(false); setReview(null); setAddedCorrectionLines((rows) => rows.map((row) => row.key === line.key ? { ...row, unitPrice: event.target.value } : row)); }} /></div>
              <div className="sm:col-span-2"><Button type="button" variant="outline" size="sm" disabled={pending} onClick={() => { setCorrectionSaved(false); setAddedCorrectionLines((rows) => rows.filter((row) => row.key !== line.key)); setReview(null); }}><Trash2 className="size-4" />Remove added row</Button></div>
            </div>)}
            <Button type="button" variant="outline" disabled={pending} onClick={() => { setCorrectionSaved(false); setCorrectionRecordingErrorConfirmed(false); setAddedCorrectionLines((rows) => [...rows, { key: crypto.randomUUID(), selection: null, quantity: "1", unitPrice: "0.00" }]); setReview(null); }}><Plus className="size-4" />Add omitted product</Button>
          </div>
          <div className="space-y-1.5"><label className="text-sm font-medium" htmlFor="correction-monthly-amount">Remaining monthly installment</label><input id="correction-monthly-amount" type="number" min="0.01" step="0.01" inputMode="decimal" value={monthlyAmount} disabled={pending} onChange={(event) => { setCorrectionSaved(false); setMonthlyAmount(event.target.value); setReview(null); }} className="h-9 w-full rounded-lg border border-input bg-background px-3 text-sm tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring/30 disabled:opacity-50" /></div>
          <div className="space-y-1.5"><label className="text-sm font-medium" htmlFor="correction-first-due-date">First remaining due date</label><AppDatePicker id="correction-first-due-date" value={firstDueDate} onChange={(value) => { setCorrectionSaved(false); setFirstDueDate(value); setReview(null); }} allowTyping /></div>
          {needsRecordingErrorConfirmation && <label className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-xs md:col-span-2"><input type="checkbox" checked={correctionRecordingErrorConfirmed} disabled={pending} onChange={(event) => { setCorrectionSaved(false); setCorrectionRecordingErrorConfirmed(event.target.checked); setReview(null); }} className="mt-0.5 accent-primary" /><span>I confirm these changes correct an original recording error. This is not a physical return or exchange; physical goods must use Product Returns.</span></label>}
          <div className="space-y-1.5 md:col-span-2"><label className="text-sm font-medium" htmlFor="correction-reason">Correction reason</label><textarea id="correction-reason" minLength={5} maxLength={2000} value={correctionReason} disabled={pending} onChange={(event) => { setCorrectionSaved(false); setCorrectionReason(event.target.value); setReview(null); }} className="min-h-20 w-full resize-y rounded-lg border border-input bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/30 disabled:opacity-50" /></div>
        </CardContent>
        {review && <div className="border-t bg-muted/20 px-4 py-3 text-sm">
          <h3 className="font-semibold">Authoritative review</h3>
          <dl className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            <ReadOnlyField label="Sale total" value={`${formatLKR(review.value.financials.currentTotal)} → ${formatLKR(review.value.financials.proposedTotal)}`} />
            <ReadOnlyField label="Salesperson" value={`${sale.salesEmployee?.fullName ?? "Unassigned"} → ${salespersonOptions.find((option) => option.value === review.draft.salesEmployeeId)?.label ?? "Unassigned"}`} />
            <ReadOnlyField label="Gross receipts (unchanged)" value={formatLKR(review.value.financials.grossReceived)} />
            <ReadOnlyField label="Outstanding balance" value={`${formatLKR(review.value.financials.currentOutstanding)} → ${formatLKR(review.value.financials.proposedOutstanding)}`} />
            <ReadOnlyField label="Remaining installments" value={`${review.value.scheduleSummary.count} · ${review.value.scheduleSummary.firstDueDate ? formatDate(review.value.scheduleSummary.firstDueDate) : "None"}`} />
            <ReadOnlyField label="Inventory impact" value={review.value.inventoryImpact} />
          </dl>
          <div className="mt-3 rounded-lg border bg-card p-3">
            <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Commission impact</h4>
            <div className="grid gap-2 sm:grid-cols-2">
              {review.value.commissionImpact.split("; ").map((impact, index) => {
                const match = impact.match(/^([^:]+):\s*(.*)$/);
                const employeeId = match?.[1];
                const employeeName = employeeId === sale.salesEmployeeId
                  ? sale.salesEmployee?.fullName
                  : salespersonOptions.find((option) => option.value === employeeId)?.label;
                const content = match?.[2] ?? impact;
                return <div key={`${employeeId ?? "commission"}-${index}`} className="min-w-0 rounded-md bg-muted/30 px-3 py-2 text-xs leading-5">
                  {employeeName && <span className="font-medium">{employeeName}: </span>}{content}
                </div>;
              })}
            </div>
          </div>
          <div className="mt-4 grid gap-3 lg:grid-cols-2">
            <div className="min-w-0 overflow-x-auto rounded-lg border bg-card p-3">
              <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Current effective items</h4>
              <table className="w-full text-left text-xs"><thead><tr><th>Product / brand</th><th className="text-right">Qty</th><th className="text-right">Price</th><th className="text-right">Total</th></tr></thead><tbody>
                {sale.items.map((item) => <tr key={item.id} className="border-t"><td>{item.productName} / {item.brandName ?? "No brand"}</td><td className="text-right">{item.quantity}</td><td className="text-right">{formatLKR(item.unitPrice)}</td><td className="text-right">{formatLKR(item.lineTotal)}</td></tr>)}
              </tbody></table>
            </div>
            <div className="min-w-0 overflow-x-auto rounded-lg border bg-card p-3">
              <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Corrected effective items</h4>
              <table className="w-full text-left text-xs"><thead><tr><th>Product / brand</th><th className="text-right">Qty</th><th className="text-right">Price</th><th className="text-right">Total</th></tr></thead><tbody>
                {review.value.lines.map((line, index) => <tr key={`${line.id ?? "new"}-${line.productId}-${line.productBrandId ?? "none"}-${index}`} className="border-t"><td>{line.productName} / {line.brandName ?? "No brand"}</td><td className="text-right">{line.quantity}</td><td className="text-right">{formatLKR(line.unitPrice)}</td><td className="text-right">{formatLKR(line.lineTotal)}</td></tr>)}
              </tbody></table>
            </div>
          </div>
          <div className="mt-3 overflow-x-auto rounded-lg border bg-card p-3">
            <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Remaining installment schedule</h4>
            {review.value.schedule.length ? <table className="w-full text-left text-xs"><thead><tr><th>Installment</th><th>Due date</th><th className="text-right">Amount</th></tr></thead><tbody>
              {review.value.schedule.map((installment) => <tr key={`${installment.installmentNumber}-${installment.dueDate}`} className="border-t"><td>#{installment.installmentNumber}</td><td>{formatDate(installment.dueDate)}</td><td className="text-right">{formatLKR(installment.scheduledAmount)}</td></tr>)}
            </tbody></table> : <p className="text-xs text-muted-foreground">No remaining installments.</p>}
          </div>
          <div className="mt-3 flex flex-wrap justify-end gap-2"><Button type="button" variant="outline" disabled={pending} onClick={() => setReview(null)}>Discard review</Button><Button type="button" disabled={pending} onClick={applyCorrection}><ShieldCheck className="size-4" />{pending ? "Applying..." : "Apply reviewed correction"}</Button></div>
        </div>}
        {!review && <div className="flex justify-end border-t bg-muted/30 px-4 py-3"><Button type="button" disabled={pending || correctionReason.trim().length < 5 || !firstDueDate || (needsRecordingErrorConfirmation && !correctionRecordingErrorConfirmed)} onClick={reviewCorrection}>{pending ? "Preparing review..." : "Review financial correction"}</Button></div>}
      </Card>}

      <Card size="sm">
        <CardHeader className="border-b">
          <CardTitle>Sale and customer details</CardTitle>
          <CardDescription>Update this sale&apos;s saved details. Financial corrections use the audited workflow above.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <FormField label="Customer Name" htmlFor="saleCustomerFullName" required>
            <AppInput id="saleCustomerFullName" maxLength={150} value={values.customerFullName} disabled={pending} onChange={(event) => setValues((current) => ({ ...current, customerFullName: event.target.value }))} />
          </FormField>
          <FormField label="NIC" htmlFor="saleCustomerNic" required>
            <AppInput id="saleCustomerNic" inputMode="numeric" maxLength={12} value={values.customerNic} disabled={pending} onChange={(event) => setValues((current) => ({ ...current, customerNic: event.target.value.replace(/\D/g, "").slice(0, 12) }))} />
          </FormField>
          <FormField label="Primary Mobile" htmlFor="saleCustomerMobile" required>
            <AppInput id="saleCustomerMobile" type="tel" inputMode="numeric" maxLength={10} value={values.customerMobile} disabled={pending} onChange={(event) => setValues((current) => ({ ...current, customerMobile: event.target.value.replace(/\D/g, "").slice(0, 10) }))} />
          </FormField>
          <FormField label="Additional Mobile" htmlFor="saleCustomerAdditionalMobile">
            <AppInput id="saleCustomerAdditionalMobile" type="tel" inputMode="numeric" maxLength={15} value={values.customerAdditionalMobile} disabled={pending} onChange={(event) => setValues((current) => ({ ...current, customerAdditionalMobile: event.target.value.replace(/\D/g, "").slice(0, 15) }))} />
          </FormField>
          <FormField label="Address" htmlFor="saleCustomerAddress">
            <AppTextarea id="saleCustomerAddress" maxLength={1000} value={values.customerAddress} disabled={pending} onChange={(event) => setValues((current) => ({ ...current, customerAddress: event.target.value }))} />
          </FormField>
          <FormField label="Bill Number" htmlFor="saleBillNumber" required description={sale.status === "PAID" ? "Paid sales keep their historical bill number." : "Enter a unique four-digit bill number."}>
            <AppInput id="saleBillNumber" inputMode="numeric" maxLength={4} value={values.billNumber} disabled={pending || sale.status === "PAID"} onChange={(event) => setValues((current) => ({ ...current, billNumber: event.target.value.replace(/\D/g, "").slice(0, 4) }))} />
          </FormField>
          <div className="min-w-0 space-y-1.5">
            <CollectionAreaSelect id="saleCollectionArea" value={values.collectionArea} onChange={(collectionArea) => setValues((current) => ({ ...current, collectionArea }))} disabled={pending} />
          </div>
          <FormField label="Guarantor Information" htmlFor="saleGuarantorDetails">
            <AppTextarea id="saleGuarantorDetails" maxLength={2000} value={values.guarantorDetails} disabled={pending} onChange={(event) => setValues((current) => ({ ...current, guarantorDetails: event.target.value }))} />
          </FormField>
          {sale.customerId && customerPersonalDetailsChanged && <fieldset className="rounded-lg border border-border/70 p-3 sm:col-span-2 lg:col-span-3">
            <legend className="px-1 text-sm font-medium">Customer profile</legend>
            <p className="mb-3 text-xs text-muted-foreground">Choose whether these personal detail changes also update the linked customer record. Other sale snapshots stay unchanged.</p>
            <div className="grid gap-2 sm:grid-cols-2">
              <label className="flex cursor-pointer items-start gap-2 rounded-md border p-2.5 text-sm"><input type="radio" name="customerProfileChoice" value="sale-only" checked={customerProfileChoice === "sale-only"} disabled={pending} onChange={() => setCustomerProfileChoice("sale-only")} className="mt-0.5 accent-primary" /><span><span className="block font-medium">This sale only</span><span className="text-xs text-muted-foreground">Keep the linked customer profile unchanged.</span></span></label>
              <label className="flex cursor-pointer items-start gap-2 rounded-md border p-2.5 text-sm"><input type="radio" name="customerProfileChoice" value="profile" checked={customerProfileChoice === "profile"} disabled={pending} onChange={() => setCustomerProfileChoice("profile")} className="mt-0.5 accent-primary" /><span><span className="block font-medium">Update customer profile too</span><span className="text-xs text-muted-foreground">Update this sale and its linked customer record.</span></span></label>
            </div>
          </fieldset>}
          {metadataCorrectionRequired && <FormField label="Metadata Correction Reason" htmlFor="saleMetadataCorrectionReason" required description="This reason is stored with the before-and-after audit evidence.">
            <AppTextarea id="saleMetadataCorrectionReason" minLength={5} maxLength={MAX_SALE_METADATA_CORRECTION_REASON_LENGTH} value={metadataCorrectionReason} disabled={pending} onChange={(event) => setMetadataCorrectionReason(event.target.value)} />
          </FormField>}
          <div className="space-y-1.5">
            <label className="text-sm font-medium" htmlFor="salesEmployeeId">Salesperson</label>
            <AppSelect
              value={values.salesEmployeeId || "unassigned"}
              onValueChange={(value) => setValues((current) => ({ ...current, salesEmployeeId: value === "unassigned" ? "" : value }))}
              options={salespersonOptions}
              disabled
            />
            <p className="text-xs text-muted-foreground">Salesperson attribution is available through the audited financial correction workflow for active sales.</p>
          </div>
          <div className="space-y-1.5 lg:row-span-2">
            <div className="flex items-center justify-between gap-2"><label className="text-sm font-medium" htmlFor="saleNotes">Sale Notes</label><span className="text-xs text-muted-foreground">{values.notes.trim().length}/{MAX_SALE_NOTES_LENGTH}</span></div>
            <textarea id="saleNotes" value={values.notes} disabled={pending} maxLength={MAX_SALE_NOTES_LENGTH} onChange={(event) => setValues((current) => ({ ...current, notes: event.target.value }))} className="min-h-32 w-full resize-y rounded-lg border border-input bg-background px-3 py-2 text-sm outline-none transition-shadow placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring/30 disabled:cursor-not-allowed disabled:opacity-50" placeholder="Optional notes about this sale" />
          </div>
          {role === "STAFF" && <div className="space-y-1.5"><label className="text-sm font-medium" htmlFor="adminPassword">Administrator Password</label><input id="adminPassword" type="password" autoComplete="current-password" value={adminPassword} disabled={pending} onChange={(event) => setAdminPassword(event.target.value)} className="h-9 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/30 disabled:opacity-50" /><p className="text-xs text-muted-foreground">An active administrator must approve this update.</p></div>}
        </CardContent>
        <div className="flex flex-wrap justify-end gap-2 border-t bg-muted/30 px-4 py-3">
          <Button type="button" variant="outline" disabled={pending} onClick={() => requestNavigation(() => router.push(returnTo))}>Cancel</Button>
          <Button type="button" disabled={pending} onClick={save}><Save className="size-4" />{pending ? "Saving..." : "Save Changes"}</Button>
        </div>
      </Card>
      <ConfirmationDialog open={confirmCustomerProfileUpdate} title="Update the customer profile?" description="This will update the linked customer record and this sale. Other historical sale snapshots will stay unchanged." confirmLabel="Update profile and sale" cancelLabel="Keep sale only" pending={pending} tone="neutral" compact onConfirm={save} onCancel={() => { setConfirmCustomerProfileUpdate(false); setCustomerProfileChoice("sale-only"); }} />
    </div>
  );
}
