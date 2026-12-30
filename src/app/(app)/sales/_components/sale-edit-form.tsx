"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  useTransition,
} from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, Plus, Save, Trash2 } from "lucide-react";
import { AppSelect } from "@/components/common/app-select";
import {
  AppSearchSelect,
  type AppSearchOption,
} from "@/components/common/app-search-select";
import { AppDatePicker } from "@/components/common/app-date-picker";
import { AppInput } from "@/components/common/app-input";
import { AppTextarea } from "@/components/common/app-textarea";
import { FormField } from "@/components/common/form-field";
import {
  useFormDirtyState,
  useUnsavedChanges,
} from "@/hooks/use-unsaved-changes";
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
import {
  hasSaleMetadataCorrection,
} from "../_lib/sale-edit";
import { CollectionAreaSelect } from "./collection-area-select";
import {
  reviewSaleFinancialCorrection,
  saveUnifiedSaleEdit,
} from "../management-actions";
import {
  searchSaleCatalogue,
  searchSaleProductPage,
} from "../catalogue-actions";
import { calculateSaleEditPreview } from "@/lib/sale-edit-preview";
import {
  saleCorrectionCents,
  saleCorrectionMoney,
} from "@/lib/sale-correction-core";

type SaleEditDetails = {
  id: string;
  billNumber: string;
  status: string;
  updatedAt: string;
  saleDate: string;
  notes: string;
  salesEmployeeId: string;
  salesEmployee: { fullName: string; isActive: boolean } | null;
  saleVehicle: {
    id: string;
    vehicleId: string;
    active: boolean;
    version: number;
    label: string;
    hasLinkedDriverDay: boolean;
  } | null;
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
  postedPayments: string;
  outstandingAmount: string;
  items: Array<{
    id: string;
    productId: string;
    productBrandId: string | null;
    productName: string;
    categoryId: string | null;
    categoryName: string | null;
    brandName: string | null;
    quantity: number;
    unitPrice: string;
    lineTotal: string;
  }>;
  installments: Array<{
    id: string;
    installmentNumber: number;
    dueDate: string;
    scheduledAmount: string;
  }>;
  payments: Array<{
    id: string;
    paymentDate: string;
    amount: string;
    status: string;
    collector: string | null;
    collectorEmployeeId: string;
    method: "CASH" | "BANK_TRANSFER" | null;
    notes: string;
    updatedAt: string;
  }>;
};

type EditableValues = {
  saleDate: string;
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
  lines: Array<{
    saleItemId?: string;
    productId: string;
    productBrandId: string | null;
    quantity: number;
    unitPrice: string;
  }>;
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
    scheduleSummary: {
      count: number;
      firstDueDate: string | null;
      monthlyAmount: string;
      total: string;
    };
    lines: Array<{
      id: string | null;
      productId: string;
      productBrandId: string | null;
      productName: string;
      brandName: string | null;
      quantity: number;
      unitPrice: string;
      lineTotal: string;
    }>;
    schedule: Array<{
      installmentNumber: number;
      dueDate: string;
      scheduledAmount: string;
    }>;
    inventoryImpact: string;
    commissionImpact: string;
  };
};
type CorrectionProductSelection = {
  product: AppSearchOption;
  brand: AppSearchOption | null;
  category: AppSearchOption | null;
};
type AddedCorrectionLine = {
  key: string;
  selection: CorrectionProductSelection | null;
  category: AppSearchOption | null;
  quantity: string;
  unitPrice: string;
};

type CatalogueSearchSelectProps = Omit<
  React.ComponentProps<typeof AppSearchSelect>,
  "search" | "searchPage"
> & { categoryId?: string };

function SaleProductCatalogueSelect({ categoryId, ...props }: CatalogueSearchSelectProps) {
  const searchPage = useCallback(
    (query: string, cursor?: string) =>
      searchSaleProductPage(query, categoryId, undefined, cursor),
    [categoryId],
  );
  return <AppSearchSelect {...props} searchPage={searchPage} />;
}
type PaymentCorrectionDraft = {
  key: string;
  kind: "ADD_PAYMENT" | "REPLACE_PAYMENT" | "REVERSE_PAYMENT";
  paymentId?: string;
  expectedPaymentUpdatedAt?: string;
  amount: string;
  date: string;
  collectorEmployeeId: string;
  method: "CASH" | "BANK_TRANSFER";
  notes: string;
  evidenceKind: "RECEIPT" | "REFUND" | "RECORDING_ERROR";
  evidenceReference: string;
};

function formatLKR(value: string) {
  return new Intl.NumberFormat("en-LK", {
    style: "currency",
    currency: "LKR",
    minimumFractionDigits: 2,
  }).format(Number(value));
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat("en-LK", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Colombo",
  }).format(new Date(value));
}

function previewLineTotal(unitPrice: string, quantity: string | number) {
  try {
    const count = BigInt(quantity);
    if (count < BigInt(1) || count > BigInt(2_147_483_647))
      return "Enter a valid quantity";
    return formatLKR(
      saleCorrectionMoney(saleCorrectionCents(unitPrice) * count),
    );
  } catch {
    return "Enter a valid price and quantity";
  }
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
  writesEnabled,
  vehicleWritesEnabled,
  vehicles,
}: {
  sale: SaleEditDetails;
  employees: Array<{ id: string; fullName: string }>;
  role: "ADMIN" | "STAFF";
  returnTo: string;
  writesEnabled: boolean;
  vehicleWritesEnabled: boolean;
  vehicles: Array<{ id: string; name: string; registrationNumber: string }>;
}) {
  const router = useRouter();
  const initialValues = useMemo<EditableValues>(
    () => ({
      saleDate: sale.saleDate.slice(0, 10),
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
    [
      sale.saleDate,
      sale.billNumber,
      sale.customer.fullName,
      sale.customer.nic,
      sale.customer.mobile,
      sale.customer.additionalMobile,
      sale.customer.address,
      sale.customer.area,
      sale.customer.guarantorDetails,
      sale.notes,
      sale.salesEmployeeId,
    ],
  );
  const [values, setValues] = useState(initialValues);
  const [advancePayment, setAdvancePayment] = useState(sale.advancePayment);
  const [advanceEvidenceKind, setAdvanceEvidenceKind] = useState<
    "RECEIPT" | "REFUND" | "RECORDING_ERROR"
  >("RECEIPT");
  const [advanceEvidenceReference, setAdvanceEvidenceReference] = useState("");
  const [evidenceVerified, setEvidenceVerified] = useState(false);
  const [advanceRequestKey, setAdvanceRequestKey] = useState(() =>
    crypto.randomUUID(),
  );
  const [replanRequestKey, setReplanRequestKey] = useState(() =>
    crypto.randomUUID(),
  );
  const [unifiedRequestKey, setUnifiedRequestKey] = useState(() =>
    crypto.randomUUID(),
  );
  const [paymentCorrections, setPaymentCorrections] = useState<
    PaymentCorrectionDraft[]
  >([]);
  const [paymentEditor, setPaymentEditor] =
    useState<PaymentCorrectionDraft | null>(null);
  const [selectedVehicleId, setSelectedVehicleId] = useState(
    sale.saleVehicle?.vehicleId ?? "",
  );
  const [vehicleOperationKey, setVehicleOperationKey] = useState(() =>
    crypto.randomUUID(),
  );
  const [adminPassword, setAdminPassword] = useState("");
  const [customerProfileChoice, setCustomerProfileChoice] = useState<
    "sale-only" | "profile"
  >("sale-only");
  const [confirmCustomerProfileUpdate, setConfirmCustomerProfileUpdate] =
    useState(false);
  const [saved, setSaved] = useState(false);
  const [nextDestination, setNextDestination] = useState<string | null>(null);
  const [correctionPrices, setCorrectionPrices] = useState(() =>
    Object.fromEntries(sale.items.map((item) => [item.id, item.unitPrice])),
  );
  const [correctionQuantities, setCorrectionQuantities] = useState(() =>
    Object.fromEntries(
      sale.items.map((item) => [item.id, String(item.quantity)]),
    ),
  );
  const [correctionSelections, setCorrectionSelections] = useState<
    Record<string, CorrectionProductSelection>
  >(() =>
    Object.fromEntries(
      sale.items.map((item) => [
        item.id,
        {
          product: { value: item.productId, label: item.productName },
          brand: item.productBrandId
            ? {
                value: item.productBrandId,
                label: item.brandName ?? "Selected brand",
              }
            : null,
          category:
            item.categoryId && item.categoryName
              ? { value: item.categoryId, label: item.categoryName }
              : null,
        },
      ]),
    ),
  );
  const [removedCorrectionItems, setRemovedCorrectionItems] = useState<
    Set<string>
  >(() => new Set());
  const [addedCorrectionLines, setAddedCorrectionLines] = useState<
    AddedCorrectionLine[]
  >([]);
  const [monthlyAmount, setMonthlyAmount] = useState(
    sale.installments[0]?.scheduledAmount ?? sale.outstandingAmount,
  );
  const [firstDueDate, setFirstDueDate] = useState(
    () => sale.installments[0]?.dueDate.slice(0, 10) ?? "",
  );
  const [correctionReason, setCorrectionReason] = useState("");
  const [correctionSalesEmployeeId, setCorrectionSalesEmployeeId] = useState(
    sale.salesEmployeeId,
  );
  const [review, setReview] = useState<SaleCorrectionReview | null>(null);
  const [correctionSaved, setCorrectionSaved] = useState(false);
  const [pending, startTransition] = useTransition();
  const { requestNavigation } = useUnsavedChangesGuard();
  const metadataDirty = useFormDirtyState(initialValues, values) && !saved;
  const vehicleChanged = Boolean(
    sale.saleVehicle?.active &&
    selectedVehicleId &&
    selectedVehicleId !== sale.saleVehicle.vehicleId,
  );
  const correctionDirty =
    !correctionSaved &&
    (advancePayment !== sale.advancePayment ||
      paymentCorrections.length > 0 ||
      monthlyAmount !==
        (sale.installments[0]?.scheduledAmount ?? sale.outstandingAmount) ||
      firstDueDate !== (sale.installments[0]?.dueDate.slice(0, 10) ?? "") ||
      (role === "ADMIN" &&
        (correctionSalesEmployeeId !== sale.salesEmployeeId ||
          firstDueDate !== (sale.installments[0]?.dueDate.slice(0, 10) ?? "") ||
          sale.items.some(
            (item) =>
              correctionPrices[item.id] !== item.unitPrice ||
              correctionQuantities[item.id] !== String(item.quantity) ||
              correctionSelections[item.id]?.product.value !== item.productId ||
              (correctionSelections[item.id]?.brand?.value ?? null) !==
                item.productBrandId,
          ) ||
          removedCorrectionItems.size > 0 ||
          addedCorrectionLines.length > 0)));
  const productPreview = useMemo(() => {
    const lines = [
      ...sale.items
        .filter((item) => !removedCorrectionItems.has(item.id))
        .map((item) => ({
          productId:
            correctionSelections[item.id]?.product.value ?? item.productId,
          productBrandId: correctionSelections[item.id]?.brand?.value ?? null,
          quantity: Number(correctionQuantities[item.id] ?? item.quantity),
          unitPrice: correctionPrices[item.id] ?? item.unitPrice,
        })),
      ...addedCorrectionLines.flatMap((line) =>
        line.selection
          ? [
              {
                productId: line.selection.product.value,
                productBrandId: line.selection.brand?.value ?? null,
                quantity: Number(line.quantity),
                unitPrice: line.unitPrice,
              },
            ]
          : [],
      ),
    ];
    if (addedCorrectionLines.some((line) => !line.selection)) return null;
    try {
      let postedCents = saleCorrectionCents(sale.postedPayments);
      for (const command of paymentCorrections) {
        const original = command.paymentId
          ? sale.payments.find((payment) => payment.id === command.paymentId)
          : null;
        if (original) postedCents -= saleCorrectionCents(original.amount);
        if (command.kind !== "REVERSE_PAYMENT")
          postedCents += saleCorrectionCents(command.amount);
      }
      if (postedCents < BigInt(0)) return null;
      return calculateSaleEditPreview({
        advancePayment,
        postedPayments: saleCorrectionMoney(postedCents),
        currentInstallments: sale.installments.map(({ installmentNumber }) => ({
          installmentNumber,
        })),
        monthlyAmount,
        firstDueDate,
        lines,
      });
    } catch {
      return null;
    }
  }, [
    advancePayment,
    addedCorrectionLines,
    correctionPrices,
    correctionQuantities,
    correctionSelections,
    firstDueDate,
    monthlyAmount,
    paymentCorrections,
    removedCorrectionItems,
    sale.installments,
    sale.items,
    sale.payments,
    sale.postedPayments,
  ]);
  const dirty = metadataDirty || correctionDirty || vehicleChanged;
  const metadataCorrectionRequired =
    hasSaleMetadataCorrection(initialValues, values) ||
    values.saleDate !== initialValues.saleDate;
  const productCorrectionDirty =
    role === "ADMIN" &&
    sale.status === "ACTIVE" &&
    (correctionSalesEmployeeId !== sale.salesEmployeeId ||
      monthlyAmount !==
        (sale.installments[0]?.scheduledAmount ?? sale.outstandingAmount) ||
      firstDueDate !== (sale.installments[0]?.dueDate.slice(0, 10) ?? "") ||
      sale.items.some(
        (item) =>
          correctionPrices[item.id] !== item.unitPrice ||
          correctionQuantities[item.id] !== String(item.quantity) ||
          correctionSelections[item.id]?.product.value !== item.productId ||
          (correctionSelections[item.id]?.brand?.value ?? null) !==
            item.productBrandId,
      ) ||
      removedCorrectionItems.size > 0 ||
      addedCorrectionLines.length > 0);
  const paymentPlanChanged =
    monthlyAmount !==
      (sale.installments[0]?.scheduledAmount ?? sale.outstandingAmount) ||
    firstDueDate !== (sale.installments[0]?.dueDate.slice(0, 10) ?? "");
  const protectedCorrectionNeedsReason =
    metadataCorrectionRequired ||
    vehicleChanged ||
    productCorrectionDirty ||
    paymentPlanChanged ||
    advancePayment !== sale.advancePayment ||
    paymentCorrections.length > 0;
  const cashEvidenceNeedsVerification =
    (advancePayment !== sale.advancePayment &&
      advanceEvidenceKind !== "RECORDING_ERROR") ||
    paymentCorrections.some(
      (command) => command.evidenceKind !== "RECORDING_ERROR",
    );
  const customerPersonalDetailsChanged =
    values.customerFullName !== initialValues.customerFullName ||
    values.customerNic !== initialValues.customerNic ||
    values.customerMobile !== initialValues.customerMobile ||
    values.customerAdditionalMobile !==
      initialValues.customerAdditionalMobile ||
    values.customerAddress !== initialValues.customerAddress;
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
  const salespersonSearch = useCallback(
    async (query: string) => {
      const normalized = query.trim().toLocaleLowerCase();
      return salespersonOptions.filter(
        (option) =>
          !normalized || option.label.toLocaleLowerCase().includes(normalized),
      );
    },
    [salespersonOptions],
  );
  const categorySearch = useCallback(
    (query: string) => searchSaleCatalogue("category", query),
    [],
  );
  const vehicleOptions = useMemo(() => {
    const options = vehicles.map((vehicle) => ({
      value: vehicle.id,
      label: `${vehicle.name} · ${vehicle.registrationNumber}`,
    }));
    if (
      sale.saleVehicle &&
      !options.some((option) => option.value === sale.saleVehicle?.vehicleId)
    )
      options.unshift({
        value: sale.saleVehicle.vehicleId,
        label: `${sale.saleVehicle.label} (inactive)`,
      });
    return options;
  }, [sale.saleVehicle, vehicles]);
  const vehicleSearch = useCallback(
    async (query: string) => {
      const normalized = query.trim().toLocaleLowerCase();
      return vehicleOptions.filter(
        (option) =>
          !normalized || option.label.toLocaleLowerCase().includes(normalized),
      );
    },
    [vehicleOptions],
  );
  const discard = useCallback(() => {
    setValues(initialValues);
    setAdminPassword("");
  }, [initialValues]);
  useUnsavedChanges(dirty, { onDiscard: discard });

  useEffect(() => {
    if (saved && nextDestination) router.push(nextDestination);
  }, [nextDestination, router, saved]);

  function save() {
    if (pending) return;
    if (!writesEnabled) {
      notify.error("Sale editing is unavailable", {
        description:
          "The unified save path is disabled until runtime acceptance is complete.",
      });
      return;
    }
    if (!dirty) {
      notify.info("No changes to save");
      return;
    }
    if (protectedCorrectionNeedsReason && correctionReason.trim().length < 1) {
      notify.error("Reason for changes required", {
        description: "Enter a reason for this audited correction.",
      });
      return;
    }
    if (vehicleChanged && correctionReason.trim().length > 500) {
      notify.error("Reason for changes is too long", {
        description: "Use 500 characters or fewer when changing a sale vehicle.",
      });
      return;
    }
    if (productCorrectionDirty && !review) {
      reviewCorrection();
      return;
    }
    if (
      customerProfileChoice === "profile" &&
      customerPersonalDetailsChanged &&
      sale.customerId &&
      !confirmCustomerProfileUpdate
    ) {
      setConfirmCustomerProfileUpdate(true);
      return;
    }
    if (values.notes.trim().length > MAX_SALE_NOTES_LENGTH) {
      notify.error("Notes are too long", {
        description: `Use ${MAX_SALE_NOTES_LENGTH.toLocaleString()} characters or fewer.`,
      });
      return;
    }
    if (
      advancePayment !== sale.advancePayment &&
      !advanceEvidenceReference.trim()
    ) {
      notify.error("Down-payment evidence required", {
        description:
          "Enter the verified receipt, refund, or recording-error reference.",
      });
      return;
    }
    if (cashEvidenceNeedsVerification && !evidenceVerified) {
      notify.error("Evidence verification required", {
        description:
          "Confirm that the authorized administrator inspected each receipt or refund reference before saving.",
      });
      return;
    }
    if (role === "STAFF" && !adminPassword.trim()) {
      notify.error("Administrator authorization required", {
        description:
          "Enter an active administrator's password to save changes.",
      });
      return;
    }

    startTransition(async () => {
      try {
        const paymentCommands: Array<Record<string, unknown>> = [];
        if (advancePayment !== sale.advancePayment)
          paymentCommands.push({
            saleId: sale.id,
            requestKey: advanceRequestKey,
            expectedUpdatedAt: sale.updatedAt,
            reason: correctionReason,
            kind: "ADVANCE",
            nextAdvance: advancePayment,
            monthlyAmount,
            firstDueDate,
            evidence: {
              kind: advanceEvidenceKind,
              reference: advanceEvidenceReference.trim(),
            },
          });
        if (
          role === "STAFF" &&
          (monthlyAmount !==
            (sale.installments[0]?.scheduledAmount ?? sale.outstandingAmount) ||
            firstDueDate !== (sale.installments[0]?.dueDate.slice(0, 10) ?? ""))
        ) {
          paymentCommands.push({
            saleId: sale.id,
            requestKey: replanRequestKey,
            expectedUpdatedAt: sale.updatedAt,
            reason: correctionReason,
            kind: "REPLAN",
            monthlyAmount,
            firstDueDate,
          });
        }
        for (const payment of paymentCorrections) {
          const common = {
            saleId: sale.id,
            requestKey: payment.key,
            expectedUpdatedAt: sale.updatedAt,
            reason: correctionReason,
            paymentId: payment.paymentId,
            expectedPaymentUpdatedAt: payment.expectedPaymentUpdatedAt,
            monthlyAmount,
            firstDueDate,
          };
          paymentCommands.push(
            payment.kind === "REVERSE_PAYMENT"
              ? {
                  ...common,
                  kind: payment.kind,
                  evidence: {
                    kind: payment.evidenceKind,
                    reference: payment.evidenceReference.trim(),
                  },
                }
              : {
                  ...common,
                  kind: payment.kind,
                  payment: {
                    amount: payment.amount,
                    date: payment.date,
                    collectorEmployeeId: payment.collectorEmployeeId,
                    method: payment.method,
                    notes: payment.notes,
                  },
                  evidence: {
                    kind: payment.evidenceKind,
                    reference: payment.evidenceReference.trim(),
                  },
                },
          );
        }
        const result = await saveUnifiedSaleEdit({
          requestKey: unifiedRequestKey,
          saleDate: values.saleDate,
          evidenceVerified,
          metadata: {
            id: sale.id,
            billNumber: values.billNumber,
            collectionArea: values.collectionArea,
            guarantorDetails: values.guarantorDetails,
            notes: values.notes,
            salesEmployeeId: productCorrectionDirty
              ? correctionSalesEmployeeId
              : values.salesEmployeeId,
            ...(values.customerFullName !== sale.customer.fullName
              ? { customerFullName: values.customerFullName }
              : {}),
            ...(values.customerNic !== sale.customer.nic
              ? { customerNic: values.customerNic }
              : {}),
            ...(values.customerMobile !== sale.customer.mobile
              ? { customerMobile: values.customerMobile }
              : {}),
            ...(values.customerAdditionalMobile !==
            (sale.customer.additionalMobile ?? "")
              ? { customerAdditionalMobile: values.customerAdditionalMobile }
              : {}),
            ...(values.customerAddress !== sale.customer.address
              ? { customerAddress: values.customerAddress }
              : {}),
            correctionReason: correctionReason.trim(),
            originalUpdatedAt: sale.updatedAt,
            customerProfileChoice:
              customerProfileChoice === "profile" &&
              customerPersonalDetailsChanged &&
              sale.customerId
                ? "profile"
                : "sale-only",
            expectedCustomerUpdatedAt: sale.customerUpdatedAt,
            adminPassword: role === "STAFF" ? adminPassword : undefined,
          },
          ...(review && productCorrectionDirty
            ? {
                correction: {
                  draft: review.draft,
                  stateDigest: review.stateDigest,
                  payloadDigest: review.payloadDigest,
                },
              }
            : {}),
          ...(vehicleChanged && sale.saleVehicle
            ? {
                vehicleChange: {
                  operationKey: vehicleOperationKey,
                  expectedVersion: sale.saleVehicle.version,
                  requestedVehicleId: selectedVehicleId,
                  reason: correctionReason.trim(),
                },
              }
            : {}),
          paymentCorrections: paymentCommands,
        });
        if (!result.success) {
          notify.error("Unable to update sale", {
            description: result.error ?? "Please try again.",
          });
          return;
        }
        notify.success("Sale updated successfully", {
          description: `Bill ${values.billNumber} was updated.`,
        });
        setUnifiedRequestKey(crypto.randomUUID());
        setAdvanceRequestKey(crypto.randomUUID());
        setReplanRequestKey(crypto.randomUUID());
        setVehicleOperationKey(crypto.randomUUID());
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
      lines: [
        ...sale.items
          .filter((item) => !removedCorrectionItems.has(item.id))
          .map((item) => ({
            saleItemId: item.id,
            productId:
              correctionSelections[item.id]?.product.value ?? item.productId,
            productBrandId: correctionSelections[item.id]
              ? (correctionSelections[item.id].brand?.value ?? null)
              : item.productBrandId,
            quantity: Number(correctionQuantities[item.id] ?? item.quantity),
            unitPrice: correctionPrices[item.id] ?? item.unitPrice,
          })),
        ...addedCorrectionLines.flatMap((line) =>
          line.selection
            ? [
                {
                  productId: line.selection.product.value,
                  productBrandId: line.selection.brand?.value ?? null,
                  quantity: Number(line.quantity),
                  unitPrice: line.unitPrice,
                },
              ]
            : [],
        ),
      ],
      monthlyAmount,
      firstDueDate,
    };
    startTransition(async () => {
      const result = await reviewSaleFinancialCorrection(draft);
      if (!result.success) {
        setReview(null);
        notify.error("Correction review unavailable", {
          description: result.error,
        });
        return;
      }
      setReview({
        stateDigest: result.value.stateDigest,
        payloadDigest: result.value.payloadDigest,
        draft,
        value: result.value,
      });
    });
  }

  function startPaymentCorrection(
    kind: PaymentCorrectionDraft["kind"],
    payment?: SaleEditDetails["payments"][number],
  ) {
    setPaymentEditor({
      key: crypto.randomUUID(),
      kind,
      paymentId: payment?.id,
      expectedPaymentUpdatedAt: payment?.updatedAt,
      amount: payment?.amount ?? "",
      date: payment?.paymentDate.slice(0, 10) ?? values.saleDate,
      collectorEmployeeId:
        payment?.collectorEmployeeId ?? employees[0]?.id ?? "",
      method: payment?.method ?? "CASH",
      notes: payment?.notes ?? "",
      evidenceKind: kind === "ADD_PAYMENT" ? "RECEIPT" : "RECORDING_ERROR",
      evidenceReference: "",
    });
  }

  function queuePaymentCorrection() {
    if (!paymentEditor) return;
    const evidenceReferenceRequired = paymentEditor.evidenceKind !== "RECORDING_ERROR";
    if (
      paymentEditor.paymentId &&
      paymentCorrections.some(
        (row) => row.paymentId === paymentEditor.paymentId,
      )
    ) {
      notify.error("This posted payment already has a queued correction");
      return;
    }
    if (
      (evidenceReferenceRequired && !paymentEditor.evidenceReference.trim()) ||
      (paymentEditor.kind !== "REVERSE_PAYMENT" &&
        (!paymentEditor.amount || !paymentEditor.collectorEmployeeId))
    ) {
      notify.error(
        "Payment details and applicable verified financial evidence are required",
      );
      return;
    }
    setPaymentCorrections((current) => [...current, paymentEditor]);
    setEvidenceVerified(false);
    setPaymentEditor(null);
    setReview(null);
  }

  function updatePaymentEditor(
    update: (current: PaymentCorrectionDraft) => PaymentCorrectionDraft,
  ) {
    setEvidenceVerified(false);
    setPaymentEditor((current) => (current ? update(current) : current));
  }

  return (
    <div className="flex min-w-0 w-full flex-col gap-4">
      <Card size="sm">
        <CardHeader className="flex flex-row items-start justify-between gap-3 border-b">
          <div className="min-w-0">
            <CardTitle>Customer &amp; Bill Information</CardTitle>
            <CardDescription>
              Sale-time customer details and bill identity.
            </CardDescription>
          </div>
          <Button
            type="button"
            variant="outline"
            className="shrink-0"
            onClick={() => requestNavigation(() => router.push(returnTo))}
          >
            <ArrowLeft className="size-4" />
            Back to Sales
          </Button>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <FormField
            label="Bill Number"
            htmlFor="saleBillNumber"
            required
            description={
              sale.status === "PAID"
                ? "Paid sales keep their historical bill number."
                : "Enter a unique four-digit bill number."
            }
          >
            <AppInput
              id="saleBillNumber"
              inputMode="numeric"
              maxLength={4}
              value={values.billNumber}
              disabled={pending || sale.status === "PAID"}
              onChange={(event) =>
                setValues((current) => ({
                  ...current,
                  billNumber: event.target.value.replace(/\D/g, "").slice(0, 4),
                }))
              }
            />
          </FormField>
          <FormField
            label="Customer Name"
            htmlFor="saleCustomerFullName"
            required
          >
            <AppInput
              id="saleCustomerFullName"
              maxLength={150}
              value={values.customerFullName}
              disabled={pending}
              onChange={(event) =>
                setValues((current) => ({
                  ...current,
                  customerFullName: event.target.value,
                }))
              }
            />
          </FormField>
          <FormField label="Address" htmlFor="saleCustomerAddress">
            <AppInput
              id="saleCustomerAddress"
              maxLength={1000}
              value={values.customerAddress}
              disabled={pending}
              onChange={(event) =>
                setValues((current) => ({
                  ...current,
                  customerAddress: event.target.value,
                }))
              }
            />
          </FormField>
          <FormField label="NIC" htmlFor="saleCustomerNic" required>
            <AppInput
              id="saleCustomerNic"
              inputMode="numeric"
              maxLength={12}
              value={values.customerNic}
              disabled={pending}
              onChange={(event) =>
                setValues((current) => ({
                  ...current,
                  customerNic: event.target.value
                    .replace(/\D/g, "")
                    .slice(0, 12),
                }))
              }
            />
          </FormField>
          <FormField
            label="Primary Mobile"
            htmlFor="saleCustomerMobile"
            required
          >
            <AppInput
              id="saleCustomerMobile"
              type="tel"
              inputMode="numeric"
              maxLength={10}
              value={values.customerMobile}
              disabled={pending}
              onChange={(event) =>
                setValues((current) => ({
                  ...current,
                  customerMobile: event.target.value
                    .replace(/\D/g, "")
                    .slice(0, 10),
                }))
              }
            />
          </FormField>
          <FormField
            label="Other Mobile"
            htmlFor="saleCustomerAdditionalMobile"
          >
            <AppInput
              id="saleCustomerAdditionalMobile"
              type="tel"
              inputMode="numeric"
              maxLength={15}
              value={values.customerAdditionalMobile}
              disabled={pending}
              onChange={(event) =>
                setValues((current) => ({
                  ...current,
                  customerAdditionalMobile: event.target.value
                    .replace(/\D/g, "")
                    .slice(0, 15),
                }))
              }
            />
          </FormField>
          {sale.customerId && customerPersonalDetailsChanged && (
            <fieldset className="rounded-lg border border-border/70 p-3 sm:col-span-2 lg:col-span-3">
              <legend className="px-1 text-sm font-medium">
                Customer profile
              </legend>
              <p className="mb-3 text-xs text-muted-foreground">
                Choose whether these personal detail changes also update the
                linked customer record. Other sale snapshots stay unchanged.
              </p>
              <div className="grid gap-2 sm:grid-cols-2">
                <label className="flex cursor-pointer items-start gap-2 rounded-md border p-2.5 text-sm">
                  <input
                    type="radio"
                    name="customerProfileChoice"
                    value="sale-only"
                    checked={customerProfileChoice === "sale-only"}
                    disabled={pending}
                    onChange={() => setCustomerProfileChoice("sale-only")}
                    className="mt-0.5 accent-primary"
                  />
                  <span>
                    <span className="block font-medium">This sale only</span>
                    <span className="text-xs text-muted-foreground">
                      Keep the linked customer profile unchanged.
                    </span>
                  </span>
                </label>
                <label className="flex cursor-pointer items-start gap-2 rounded-md border p-2.5 text-sm">
                  <input
                    type="radio"
                    name="customerProfileChoice"
                    value="profile"
                    checked={customerProfileChoice === "profile"}
                    disabled={pending}
                    onChange={() => setCustomerProfileChoice("profile")}
                    className="mt-0.5 accent-primary"
                  />
                  <span>
                    <span className="block font-medium">
                      Update customer profile too
                    </span>
                    <span className="text-xs text-muted-foreground">
                      Update this sale and its linked customer record.
                    </span>
                  </span>
                </label>
              </div>
            </fieldset>
          )}
          {role === "STAFF" && (
            <div className="space-y-1.5">
              <label className="text-sm font-medium" htmlFor="adminPassword">
                Administrator Password
              </label>
              <input
                id="adminPassword"
                type="password"
                autoComplete="current-password"
                value={adminPassword}
                disabled={pending}
                onChange={(event) => setAdminPassword(event.target.value)}
                className="h-9 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/30 disabled:opacity-50"
              />
              <p className="text-xs text-muted-foreground">
                An active administrator must approve this update.
              </p>
            </div>
          )}
        </CardContent>
      </Card>
      {!(role === "ADMIN" && sale.status === "ACTIVE") && (
        <Card size="sm">
          <CardHeader className="border-b">
            <CardTitle>Products</CardTitle>
          </CardHeader>
          <CardContent className="grid w-full min-w-0 grid-cols-1 gap-3">
            {sale.items.map((item) => (
              <div
                key={item.id}
                className="grid w-full min-w-0 gap-3 rounded-lg border border-border/60 p-3 sm:grid-cols-2 xl:grid-cols-5"
              >
                <ReadOnlyField label="Product" value={item.productName} />
                <ReadOnlyField
                  label="Brand or variant"
                  value={item.brandName ?? "No brand"}
                />
                <ReadOnlyField label="Quantity" value={String(item.quantity)} />
                <ReadOnlyField
                  label="Unit price"
                  value={formatLKR(item.unitPrice)}
                />
                <ReadOnlyField
                  label="Line total"
                  value={formatLKR(item.lineTotal)}
                />
              </div>
            ))}
          </CardContent>
        </Card>
      )}
      {role === "ADMIN" && sale.status === "ACTIVE" && (
        <Card size="sm">
          <CardHeader className="border-b">
            <CardTitle>Products</CardTitle>
            <CardDescription>
              Correct product lines through the reviewed inventory and
              commission correction workflow.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid w-full min-w-0 grid-cols-1 gap-4">
            <div className="border-b pb-2">
              <h3 className="text-sm font-semibold">Products</h3>
              <p className="mt-1 text-xs text-muted-foreground">
                Current product lines and reviewed recording corrections.
              </p>
            </div>
            {sale.items.map((item) => (
              <div
                data-product-edit-line="existing"
                className="col-span-full grid w-full min-w-0 gap-3 rounded-lg border border-border/60 p-3 sm:grid-cols-2 xl:grid-cols-6"
                key={item.id}
              >
                <label className="flex items-center gap-2 text-xs text-muted-foreground sm:col-span-2 xl:col-span-6">
                  <input
                    type="checkbox"
                    checked={removedCorrectionItems.has(item.id)}
                    disabled={pending}
                    onChange={(event) => {
                      setCorrectionSaved(false);
                      setRemovedCorrectionItems((current) => {
                        const next = new Set(current);
                        if (event.target.checked) next.add(item.id);
                        else next.delete(item.id);
                        return next;
                      });
                      setReview(null);
                    }}
                    className="accent-primary"
                  />
                  Remove this incorrectly recorded line
                </label>
                <FormField
                  label="Category"
                  htmlFor={`correction-category-${item.id}`}
                >
                  <AppSearchSelect
                    id={`correction-category-${item.id}`}
                    label="Category"
                    value={correctionSelections[item.id]?.category ?? null}
                    search={categorySearch}
                    searchPlaceholder="Search categories"
                    placeholder="Select category"
                    clearable
                    disabled={pending}
                    onChange={(option) => {
                      setCorrectionSaved(false);
                      setCorrectionSelections((current) => ({
                        ...current,
                        [item.id]: {
                          ...(current[item.id] ?? {
                            product: {
                              value: item.productId,
                              label: item.productName,
                            },
                            brand: null,
                          }),
                          category: option,
                          brand: null,
                        },
                      }));
                      setReview(null);
                    }}
                  />
                </FormField>
                <FormField
                  label="Product"
                  htmlFor={`correction-product-${item.id}`}
                >
                  <SaleProductCatalogueSelect
                    id={`correction-product-${item.id}`}
                    label="Product"
                    categoryId={correctionSelections[item.id]?.category?.value}
                    value={
                      correctionSelections[item.id]?.product ?? {
                        value: item.productId,
                        label: item.productName,
                      }
                    }
                    searchPlaceholder="Search products"
                    placeholder="Select product"
                    disabled={pending}
                    onChange={(option) => {
                      if (!option) return;
                      setCorrectionSaved(false);
                      setCorrectionSelections((current) => ({
                        ...current,
                        [item.id]: {
                          product: option,
                          brand: null,
                          category: current[item.id]?.category ?? null,
                        },
                      }));
                      setReview(null);
                    }}
                  />
                </FormField>
                <FormField
                  label="Brand or variant"
                  htmlFor={`correction-brand-${item.id}`}
                  description="Required when the selected product has active variants."
                >
                  <AppSearchSelect
                    id={`correction-brand-${item.id}`}
                    label="Brand or variant"
                    value={correctionSelections[item.id]?.brand ?? null}
                    search={(query) =>
                      searchSaleCatalogue(
                        "brand",
                        query,
                        correctionSelections[item.id]?.category?.value,
                        undefined,
                        correctionSelections[item.id]?.product.value ??
                          item.productId,
                      )
                    }
                    searchPlaceholder="Search brands"
                    placeholder="Select brand or no brand"
                    clearable
                    disabled={pending}
                    onChange={(option) => {
                      setCorrectionSaved(false);
                      setCorrectionSelections((current) => ({
                        ...current,
                        [item.id]: {
                          product: current[item.id]?.product ?? {
                            value: item.productId,
                            label: item.productName,
                          },
                          brand: option,
                          category: current[item.id]?.category ?? null,
                        },
                      }));
                      setReview(null);
                    }}
                  />
                </FormField>
                <FormField
                  label="Corrected quantity"
                  htmlFor={`correction-quantity-${item.id}`}
                  description={`Original quantity: ${item.quantity}. Reductions restore only eligible original issue evidence.`}
                >
                  <AppInput
                    id={`correction-quantity-${item.id}`}
                    type="number"
                    min={1}
                    step="1"
                    inputMode="numeric"
                    value={
                      correctionQuantities[item.id] ?? String(item.quantity)
                    }
                    disabled={pending}
                    onChange={(event) => {
                      setCorrectionSaved(false);
                      setCorrectionQuantities((current) => ({
                        ...current,
                        [item.id]: event.target.value,
                      }));
                      setReview(null);
                    }}
                  />
                </FormField>
                <FormField
                  label="Corrected unit selling price"
                  htmlFor={`correction-price-${item.id}`}
                  description={`Original: ${item.productName} · ${item.brandName ?? "No brand"} · quantity ${item.quantity}`}
                >
                  <AppInput
                    id={`correction-price-${item.id}`}
                    type="number"
                    min="0.01"
                    step="0.01"
                    inputMode="decimal"
                    value={correctionPrices[item.id] ?? item.unitPrice}
                    disabled={pending}
                    onChange={(event) => {
                      setCorrectionSaved(false);
                      setCorrectionPrices((current) => ({
                        ...current,
                        [item.id]: event.target.value,
                      }));
                      setReview(null);
                    }}
                  />
                </FormField>
                <ReadOnlyField
                  label="Line total"
                  value={
                    removedCorrectionItems.has(item.id)
                      ? "Removed"
                      : previewLineTotal(
                          correctionPrices[item.id] ?? item.unitPrice,
                          correctionQuantities[item.id] ?? item.quantity,
                        )
                  }
                />
              </div>
            ))}
            <div className="col-span-full grid w-full min-w-0 grid-cols-1 gap-3">
              {addedCorrectionLines.map((line) => (
                <div
                  data-product-edit-line="added"
                  key={line.key}
                  className="col-span-full grid w-full min-w-0 gap-3 rounded-lg border border-border/60 p-3 sm:grid-cols-2 xl:grid-cols-6"
                >
                  <FormField
                    label="Category"
                    htmlFor={`added-category-${line.key}`}
                  >
                    <AppSearchSelect
                      id={`added-category-${line.key}`}
                      label="Category"
                      value={line.category}
                      search={categorySearch}
                      searchPlaceholder="Search categories"
                      placeholder="Select category"
                      clearable
                      disabled={pending}
                      onChange={(option) => {
                        setCorrectionSaved(false);
                        setAddedCorrectionLines((rows) =>
                          rows.map((row) =>
                            row.key === line.key
                              ? {
                                  ...row,
                                  category: option,
                                  selection: row.selection
                                    ? {
                                        ...row.selection,
                                        category: option,
                                        brand: null,
                                      }
                                    : null,
                                }
                              : row,
                          ),
                        );
                        setReview(null);
                      }}
                    />
                  </FormField>
                  <FormField
                    label="Product"
                    htmlFor={`added-product-${line.key}`}
                  >
                  <SaleProductCatalogueSelect
                      id={`added-product-${line.key}`}
                      label="Product"
                    categoryId={line.category?.value}
                      value={line.selection?.product ?? null}
                      searchPlaceholder="Search products"
                      placeholder="Select product"
                      disabled={pending}
                      onChange={(option) => {
                        if (!option) return;
                        setCorrectionSaved(false);
                        setAddedCorrectionLines((rows) =>
                          rows.map((row) =>
                            row.key === line.key
                              ? {
                                  ...row,
                                  selection: {
                                    product: option,
                                    brand: null,
                                    category: row.category,
                                  },
                                }
                              : row,
                          ),
                        );
                        setReview(null);
                      }}
                    />
                  </FormField>
                  <FormField
                    label="Brand or variant"
                    htmlFor={`added-brand-${line.key}`}
                  >
                    <AppSearchSelect
                      id={`added-brand-${line.key}`}
                      label="Brand or variant"
                      value={line.selection?.brand ?? null}
                      search={(query) =>
                        searchSaleCatalogue(
                          "brand",
                          query,
                          line.category?.value,
                          undefined,
                          line.selection?.product.value,
                        )
                      }
                      searchPlaceholder="Search brands"
                      placeholder="Select brand or no brand"
                      clearable
                      disabled={pending || !line.selection}
                      onChange={(option) => {
                        setCorrectionSaved(false);
                        setAddedCorrectionLines((rows) =>
                          rows.map((row) =>
                            row.key === line.key && row.selection
                              ? {
                                  ...row,
                                  selection: {
                                    ...row.selection,
                                    brand: option,
                                  },
                                }
                              : row,
                          ),
                        );
                        setReview(null);
                      }}
                    />
                  </FormField>
                  <FormField
                    label="Quantity"
                    htmlFor={`added-quantity-${line.key}`}
                  >
                    <AppInput
                      id={`added-quantity-${line.key}`}
                      type="number"
                      min={1}
                      step="1"
                      value={line.quantity}
                      disabled={pending}
                      onChange={(event) => {
                        setCorrectionSaved(false);
                        setReview(null);
                        setAddedCorrectionLines((rows) =>
                          rows.map((row) =>
                            row.key === line.key
                              ? { ...row, quantity: event.target.value }
                              : row,
                          ),
                        );
                      }}
                    />
                  </FormField>
                  <FormField
                    label="Unit price"
                    htmlFor={`added-price-${line.key}`}
                  >
                    <AppInput
                      id={`added-price-${line.key}`}
                      type="number"
                      min="0.01"
                      step="0.01"
                      value={line.unitPrice}
                      disabled={pending}
                      onChange={(event) => {
                        setCorrectionSaved(false);
                        setReview(null);
                        setAddedCorrectionLines((rows) =>
                          rows.map((row) =>
                            row.key === line.key
                              ? { ...row, unitPrice: event.target.value }
                              : row,
                          ),
                        );
                      }}
                    />
                  </FormField>
                  <div className="flex flex-col justify-end gap-2">
                    <ReadOnlyField
                      label="Line total"
                      value={
                        line.selection
                          ? previewLineTotal(line.unitPrice, line.quantity)
                          : "Select a product"
                      }
                    />
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={pending}
                      onClick={() => {
                        setCorrectionSaved(false);
                        setAddedCorrectionLines((rows) =>
                          rows.filter((row) => row.key !== line.key),
                        );
                        setReview(null);
                      }}
                    >
                      <Trash2 className="size-4" />
                      Remove
                    </Button>
                  </div>
                </div>
              ))}
              <Button
                type="button"
                variant="outline"
                disabled={pending}
                onClick={() => {
                  setCorrectionSaved(false);
                  setAddedCorrectionLines((rows) => [
                    ...rows,
                    {
                      key: crypto.randomUUID(),
                      selection: null,
                      category: null,
                      quantity: "1",
                      unitPrice: "0.00",
                    },
                  ]);
                  setReview(null);
                }}
              >
                <Plus className="size-4" />
                Add product
              </Button>
            </div>
          </CardContent>
          {review && (
            <div className="border-t bg-muted/20 px-4 py-3 text-sm">
              <h3 className="font-semibold">Authoritative review</h3>
              <dl className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                <ReadOnlyField
                  label="Sale total"
                  value={`${formatLKR(review.value.financials.currentTotal)} → ${formatLKR(review.value.financials.proposedTotal)}`}
                />
                <ReadOnlyField
                  label="Salesperson"
                  value={`${sale.salesEmployee?.fullName ?? "Unassigned"} → ${salespersonOptions.find((option) => option.value === review.draft.salesEmployeeId)?.label ?? "Unassigned"}`}
                />
                <ReadOnlyField
                  label="Gross receipts (unchanged)"
                  value={formatLKR(review.value.financials.grossReceived)}
                />
                <ReadOnlyField
                  label="Outstanding balance"
                  value={`${formatLKR(review.value.financials.currentOutstanding)} → ${formatLKR(review.value.financials.proposedOutstanding)}`}
                />
                <ReadOnlyField
                  label="Remaining installments"
                  value={`${review.value.scheduleSummary.count} · ${review.value.scheduleSummary.firstDueDate ? formatDate(review.value.scheduleSummary.firstDueDate) : "None"}`}
                />
                <ReadOnlyField
                  label="Inventory impact"
                  value={review.value.inventoryImpact}
                />
              </dl>
              <div className="mt-3 rounded-lg border bg-card p-3">
                <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Commission impact
                </h4>
                <div className="grid gap-2 sm:grid-cols-2">
                  {review.value.commissionImpact
                    .split("; ")
                    .map((impact, index) => {
                      const match = impact.match(/^([^:]+):\s*(.*)$/);
                      const employeeId = match?.[1];
                      const employeeName =
                        employeeId === sale.salesEmployeeId
                          ? sale.salesEmployee?.fullName
                          : salespersonOptions.find(
                              (option) => option.value === employeeId,
                            )?.label;
                      const content = match?.[2] ?? impact;
                      return (
                        <div
                          key={`${employeeId ?? "commission"}-${index}`}
                          className="min-w-0 rounded-md bg-muted/30 px-3 py-2 text-xs leading-5"
                        >
                          {employeeName && (
                            <span className="font-medium">
                              {employeeName}:{" "}
                            </span>
                          )}
                          {content}
                        </div>
                      );
                    })}
                </div>
              </div>
              <div className="mt-4 grid gap-3 lg:grid-cols-2">
                <div className="min-w-0 overflow-x-auto rounded-lg border bg-card p-3">
                  <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    Current effective items
                  </h4>
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr>
                        <th>Product / brand</th>
                        <th className="text-right">Qty</th>
                        <th className="text-right">Price</th>
                        <th className="text-right">Total</th>
                      </tr>
                    </thead>
                    <tbody>
                      {sale.items.map((item) => (
                        <tr key={item.id} className="border-t">
                          <td>
                            {item.productName} / {item.brandName ?? "No brand"}
                          </td>
                          <td className="text-right">{item.quantity}</td>
                          <td className="text-right">
                            {formatLKR(item.unitPrice)}
                          </td>
                          <td className="text-right">
                            {formatLKR(item.lineTotal)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="min-w-0 overflow-x-auto rounded-lg border bg-card p-3">
                  <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    Corrected effective items
                  </h4>
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr>
                        <th>Product / brand</th>
                        <th className="text-right">Qty</th>
                        <th className="text-right">Price</th>
                        <th className="text-right">Total</th>
                      </tr>
                    </thead>
                    <tbody>
                      {review.value.lines.map((line, index) => (
                        <tr
                          key={`${line.id ?? "new"}-${line.productId}-${line.productBrandId ?? "none"}-${index}`}
                          className="border-t"
                        >
                          <td>
                            {line.productName} / {line.brandName ?? "No brand"}
                          </td>
                          <td className="text-right">{line.quantity}</td>
                          <td className="text-right">
                            {formatLKR(line.unitPrice)}
                          </td>
                          <td className="text-right">
                            {formatLKR(line.lineTotal)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
              <div className="mt-3 overflow-x-auto rounded-lg border bg-card p-3">
                <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Remaining installment schedule
                </h4>
                {review.value.schedule.length ? (
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr>
                        <th>Installment</th>
                        <th>Due date</th>
                        <th className="text-right">Amount</th>
                      </tr>
                    </thead>
                    <tbody>
                      {review.value.schedule.map((installment) => (
                        <tr
                          key={`${installment.installmentNumber}-${installment.dueDate}`}
                          className="border-t"
                        >
                          <td>#{installment.installmentNumber}</td>
                          <td>{formatDate(installment.dueDate)}</td>
                          <td className="text-right">
                            {formatLKR(installment.scheduledAmount)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <p className="text-xs text-muted-foreground">
                    No remaining installments.
                  </p>
                )}
              </div>
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-muted-foreground">
                  Review this plan, then use Save Changes at the end of the
                  form.
                </p>
                <Button
                  type="button"
                  variant="outline"
                  disabled={pending}
                  onClick={() => setReview(null)}
                >
                  Discard review
                </Button>
              </div>
            </div>
          )}
        </Card>
      )}

      <Card size="sm">
        <CardHeader className="border-b">
          <CardTitle>Payment Plan</CardTitle>
          <CardDescription>
            Change the down payment or remaining installment terms.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <FormField label="Down Payment" htmlFor="saleAdvancePayment">
            <AppInput
              id="saleAdvancePayment"
              type="number"
              min="0"
              step="0.01"
              inputMode="decimal"
              value={advancePayment}
              disabled={pending || sale.status !== "ACTIVE" || !writesEnabled}
              onChange={(event) => {
                setAdvancePayment(event.target.value);
                setAdvanceRequestKey(crypto.randomUUID());
                setEvidenceVerified(false);
              }}
            />
          </FormField>
          <FormField
            label="Monthly Installment"
            htmlFor="correction-monthly-amount"
          >
            <AppInput
              id="correction-monthly-amount"
              type="number"
              min="0.01"
              step="0.01"
              inputMode="decimal"
              value={monthlyAmount}
              disabled={pending || sale.status !== "ACTIVE" || !writesEnabled}
              onChange={(event) => {
                setCorrectionSaved(false);
                setMonthlyAmount(event.target.value);
                setReview(null);
              }}
            />
          </FormField>
          <FormField
            label="First Installment Date"
            htmlFor="correction-first-due-date"
          >
            <AppDatePicker
              id="correction-first-due-date"
              value={firstDueDate}
              onChange={(value) => {
                setCorrectionSaved(false);
                setFirstDueDate(value);
                setReview(null);
              }}
              disabled={pending || sale.status !== "ACTIVE" || !writesEnabled}
              allowTyping
            />
          </FormField>
          {advancePayment !== sale.advancePayment && (
            <>
              <FormField
                label="Down-payment evidence type"
                htmlFor="advanceEvidenceKind"
              >
                <AppSelect
                  id="advanceEvidenceKind"
                  value={advanceEvidenceKind}
                  options={[
                    { value: "RECEIPT", label: "Receipt" },
                    { value: "REFUND", label: "Verified refund" },
                    { value: "RECORDING_ERROR", label: "Recording error" },
                  ]}
                  disabled={pending}
                  onValueChange={(value) => {
                    setAdvanceEvidenceKind(value as typeof advanceEvidenceKind);
                    setEvidenceVerified(false);
                  }}
                />
              </FormField>
              <FormField
                label="Evidence reference"
                htmlFor="advanceEvidenceReference"
              >
                <AppInput
                  id="advanceEvidenceReference"
                  value={advanceEvidenceReference}
                  maxLength={200}
                  disabled={pending}
                  onChange={(event) => {
                    setAdvanceEvidenceReference(event.target.value);
                    setEvidenceVerified(false);
                  }}
                />
              </FormField>
            </>
          )}
          {role === "ADMIN" &&
            sale.status === "ACTIVE" &&
            productCorrectionDirty &&
            !review && (
              <div className="flex items-end">
                <Button
                  type="button"
                  disabled={
                    pending ||
                    (protectedCorrectionNeedsReason && correctionReason.trim().length < 1) ||
                    !firstDueDate
                  }
                  onClick={reviewCorrection}
                >
                  {pending
                    ? "Preparing review..."
                    : "Review product correction"}
                </Button>
              </div>
            )}
        </CardContent>
      </Card>

      <Card size="sm">
        <CardHeader className="border-b">
          <CardTitle>Sale &amp; Collection Details</CardTitle>
          <CardDescription>
            Collection area is descriptive sale information. Salesperson
            attribution changes use the audited financial correction workflow.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <FormField
            label="Sale Date"
            htmlFor="saleDate"
            required
            description={
              sale.saleVehicle?.hasLinkedDriverDay
                ? "For a linked vehicle, the same employee must already have Driver duty on the new date. Existing duty and earnings are not moved."
                : "Date the sale was recorded."
            }
          >
            <AppDatePicker
              id="saleDate"
              value={values.saleDate}
              onChange={(saleDate) => {
                setValues((current) => ({ ...current, saleDate }));
                setReview(null);
              }}
              disabled={pending || sale.status === "PAID"}
              allowTyping
            />
          </FormField>
          <div className="min-w-0 space-y-1.5">
            {role === "ADMIN" && sale.status === "ACTIVE" ? (
              <FormField
                label="Corrected salesperson"
                htmlFor="correction-salesperson"
                description={`Current salesperson: ${sale.salesEmployee?.fullName ?? "Unassigned"}. Historical driver-duty attribution and commission rates on unchanged items are preserved.`}
              >
                <AppSearchSelect
                  id="correction-salesperson"
                  label="Corrected salesperson"
                  value={
                    salespersonOptions.find(
                      (option) => option.value === correctionSalesEmployeeId,
                    ) ?? null
                  }
                  search={salespersonSearch}
                  searchPlaceholder="Search employees"
                  placeholder="Select salesperson"
                  disabled={pending}
                  onChange={(option) => {
                    if (!option || option.value === "unassigned") return;
                    setCorrectionSalesEmployeeId(option.value);
                    setCorrectionSaved(false);
                    setReview(null);
                  }}
                />
              </FormField>
            ) : (
              <>
                <label
                  className="text-sm font-medium"
                  htmlFor="salesEmployeeId"
                >
                  Salesperson
                </label>
                <AppSelect
                  id="salesEmployeeId"
                  value={values.salesEmployeeId || "unassigned"}
                  options={salespersonOptions}
                  disabled
                />
                <p className="text-xs text-muted-foreground">
                  Salesperson changes require the authorized financial
                  correction workflow.
                </p>
              </>
            )}
          </div>
          <div className="min-w-0 space-y-1.5">
            <FormField label="Collection area" htmlFor="saleCollectionArea">
              <CollectionAreaSelect
                id="saleCollectionArea"
                value={values.collectionArea}
                onChange={(collectionArea) =>
                  setValues((current) => ({ ...current, collectionArea }))
                }
                disabled={pending}
              />
            </FormField>
          </div>
          {sale.saleVehicle?.active && (
            <div className="min-w-0 sm:col-span-2">
              <FormField
                label="Associated sale vehicle"
                htmlFor="saleVehicleCorrection"
                description={`Current association: ${sale.saleVehicle.label}. Vehicle history remains separate from driver duty and earnings.`}
              >
                <AppSearchSelect
                  id="saleVehicleCorrection"
                  label="Associated sale vehicle"
                  value={
                    vehicleOptions.find(
                      (option) => option.value === selectedVehicleId,
                    ) ?? null
                  }
                  search={vehicleSearch}
                  searchPlaceholder="Search vehicles"
                  placeholder="Select vehicle"
                  disabled={
                    pending ||
                    role !== "ADMIN" ||
                    !vehicleWritesEnabled ||
                    !writesEnabled
                  }
                  onChange={(option) => {
                    if (option) {
                      setSelectedVehicleId(option.value);
                      setVehicleOperationKey(crypto.randomUUID());
                    }
                  }}
                />
              </FormField>
              {!vehicleWritesEnabled && role === "ADMIN" && (
                <p className="mt-1 text-xs text-muted-foreground">
                  Sale vehicle changes are unavailable until their write gate is
                  enabled after runtime acceptance.
                </p>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      <Card size="sm">
        <CardHeader className="border-b">
          <CardTitle>Recorded Payments</CardTitle>
          <CardDescription>
            Corrections preserve the original payment row and record an audited
            reversal before any replacement.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {sale.payments.length ? (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[42rem] text-left text-sm">
                <thead>
                  <tr className="text-xs text-muted-foreground">
                    <th className="py-2">Date</th>
                    <th>Amount</th>
                    <th>Method</th>
                    <th>Status</th>
                    <th>Collected by</th>
                    <th className="text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {sale.payments.map((payment) => (
                    <tr key={payment.id} className="border-t">
                      <td className="py-2">
                        {formatDate(payment.paymentDate)}
                      </td>
                      <td className="tabular-nums">
                        {formatLKR(payment.amount)}
                      </td>
                      <td>{payment.method ?? "—"}</td>
                      <td>{payment.status}</td>
                      <td>{payment.collector ?? "—"}</td>
                      <td className="text-right">
                        {payment.status === "POSTED" && (
                          <span className="inline-flex gap-1">
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              className="border-emerald-700/25 bg-emerald-500/5 text-emerald-800 hover:bg-emerald-500/10 dark:border-emerald-300/25 dark:text-emerald-200"
                              disabled={pending || !writesEnabled}
                              onClick={() =>
                                startPaymentCorrection(
                                  "REPLACE_PAYMENT",
                                  payment,
                                )
                              }
                            >
                              Edit
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              className="border-destructive/30 bg-destructive/5 text-destructive hover:bg-destructive/10"
                              disabled={pending || !writesEnabled}
                              onClick={() =>
                                startPaymentCorrection(
                                  "REVERSE_PAYMENT",
                                  payment,
                                )
                              }
                            >
                              Remove
                            </Button>
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">
              No recorded payments.
            </p>
          )}
          {paymentCorrections.length > 0 && (
            <div className="mt-3 space-y-2">
              {paymentCorrections.map((command) => (
                <div
                  key={command.key}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-muted/20 px-3 py-2 text-xs"
                >
                  <span>
                    {command.kind === "ADD_PAYMENT"
                      ? "Add payment"
                      : command.kind === "REPLACE_PAYMENT"
                        ? "Edit posted payment"
                        : "Reverse posted payment"}
                    :{" "}
                    {command.kind === "REVERSE_PAYMENT"
                      ? command.evidenceKind
                      : formatLKR(command.amount)}
                  </span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="border-destructive/30 bg-destructive/5 text-destructive hover:bg-destructive/10"
                    disabled={pending}
                    onClick={() =>
                      setPaymentCorrections((rows) =>
                        rows.filter((row) => row.key !== command.key),
                      )
                    }
                  >
                    Remove change
                  </Button>
                </div>
              ))}
            </div>
          )}
          <div className="mt-3 flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={
                pending ||
                !writesEnabled ||
                sale.status !== "ACTIVE" ||
                Boolean(paymentEditor)
              }
              onClick={() => startPaymentCorrection("ADD_PAYMENT")}
            >
              <Plus className="size-4" />
              Add recorded payment
            </Button>
          </div>
          {paymentEditor && (
            <div className="mt-4 grid gap-3 rounded-lg border bg-muted/10 p-3 sm:grid-cols-2 lg:grid-cols-3">
              <div className="sm:col-span-2 lg:col-span-3 flex items-center justify-between gap-2">
                <p className="text-sm font-semibold">
                  {paymentEditor.kind === "ADD_PAYMENT"
                    ? "Record payment"
                    : paymentEditor.kind === "REPLACE_PAYMENT"
                      ? "Edit posted payment"
                      : "Reverse posted payment"}
                </p>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="border border-input bg-background text-foreground hover:bg-muted"
                  disabled={pending}
                  onClick={() => setPaymentEditor(null)}
                >
                  Cancel
                </Button>
              </div>
              {paymentEditor.kind !== "REVERSE_PAYMENT" && (
                <>
                  <FormField label="Amount" htmlFor="payment-correction-amount">
                    <AppInput
                      id="payment-correction-amount"
                      type="number"
                      min="0.01"
                      step="0.01"
                      value={paymentEditor.amount}
                      disabled={pending}
                      onChange={(event) =>
                        updatePaymentEditor((current) => ({
                          ...current,
                          amount: event.target.value,
                        }))
                      }
                    />
                  </FormField>
                  <FormField
                    label="Payment date"
                    htmlFor="payment-correction-date"
                  >
                    <AppDatePicker
                      id="payment-correction-date"
                      value={paymentEditor.date}
                      onChange={(date) =>
                        updatePaymentEditor((current) => ({ ...current, date }))
                      }
                      allowTyping
                    />
                  </FormField>
                  <FormField
                    label="Collected by"
                    htmlFor="payment-correction-collector"
                  >
                    <AppSearchSelect
                      id="payment-correction-collector"
                      label="Collected by"
                      value={
                        salespersonOptions.find(
                          (option) =>
                            option.value === paymentEditor.collectorEmployeeId,
                        ) ?? {
                          value: paymentEditor.collectorEmployeeId,
                          label:
                            sale.payments.find(
                              (row) =>
                                row.collectorEmployeeId ===
                                paymentEditor.collectorEmployeeId,
                            )?.collector ?? "Select collector",
                        }
                      }
                      search={salespersonSearch}
                      searchPlaceholder="Search employees"
                      placeholder="Select collector"
                      disabled={pending}
                      onChange={(option) => {
                        if (option)
                          updatePaymentEditor((current) => ({
                            ...current,
                            collectorEmployeeId: option.value,
                          }));
                      }}
                    />
                  </FormField>
                  <FormField label="Method" htmlFor="payment-correction-method">
                    <AppSelect
                      id="payment-correction-method"
                      value={paymentEditor.method}
                      options={[
                        { value: "CASH", label: "Cash" },
                        { value: "BANK_TRANSFER", label: "Bank transfer" },
                      ]}
                      disabled={pending}
                      onValueChange={(value) =>
                        updatePaymentEditor((current) => ({
                          ...current,
                          method: value as "CASH" | "BANK_TRANSFER",
                        }))
                      }
                    />
                  </FormField>
                  <FormField
                    label="Payment notes"
                    htmlFor="payment-correction-notes"
                  >
                    <AppInput
                      id="payment-correction-notes"
                      maxLength={1000}
                      value={paymentEditor.notes}
                      disabled={pending}
                      onChange={(event) =>
                        updatePaymentEditor((current) => ({
                          ...current,
                          notes: event.target.value,
                        }))
                      }
                    />
                  </FormField>
                </>
              )}
              <FormField
                label="Evidence type"
                htmlFor="payment-correction-evidence-kind"
              >
                <AppSelect
                  id="payment-correction-evidence-kind"
                  value={paymentEditor.evidenceKind}
                  options={[
                    { value: "RECEIPT", label: "Verified receipt" },
                    { value: "REFUND", label: "Verified refund" },
                    { value: "RECORDING_ERROR", label: "Recording error" },
                  ]}
                  disabled={pending}
                  onValueChange={(value) =>
                    updatePaymentEditor((current) => ({
                      ...current,
                      evidenceKind:
                        value as PaymentCorrectionDraft["evidenceKind"],
                    }))
                  }
                />
              </FormField>
              <FormField
                label="Evidence reference"
                htmlFor="payment-correction-evidence-reference"
                description={paymentEditor.evidenceKind === "RECORDING_ERROR" ? "Optional for a recording correction; receipt and refund references are required." : "Required for a receipt or refund."}
              >
                <AppInput
                  id="payment-correction-evidence-reference"
                  maxLength={200}
                  value={paymentEditor.evidenceReference}
                  disabled={pending}
                  onChange={(event) =>
                    updatePaymentEditor((current) => ({
                      ...current,
                      evidenceReference: event.target.value,
                    }))
                  }
                />
              </FormField>
              <div className="flex items-end">
                <Button
                  type="button"
                  disabled={pending || !writesEnabled}
                  onClick={queuePaymentCorrection}
                >
                  Queue correction
                </Button>
              </div>
            </div>
          )}
          {cashEvidenceNeedsVerification && (
            <div className="mt-4">
              <label className="flex items-start gap-2 rounded-md border border-amber-500/30 bg-amber-500/5 p-3 text-xs text-muted-foreground">
                <input
                  type="checkbox"
                  checked={evidenceVerified}
                  disabled={pending}
                  onChange={(event) => setEvidenceVerified(event.target.checked)}
                  className="mt-0.5 accent-primary"
                />
                <span>
                  I confirm the authorized administrator inspected every receipt
                  or refund reference in this save.
                </span>
              </label>
            </div>
          )}
        </CardContent>
      </Card>

      <Card size="sm">
        <CardHeader className="border-b">
          <CardTitle>Additional Details</CardTitle>
          <CardDescription>
            Optional guarantor information and notes.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <details className="rounded-lg border border-border/70 px-3 py-2">
            <summary className="cursor-pointer py-1 text-sm font-semibold">
              Guarantor and sale notes
            </summary>
            <div className="mt-3 grid gap-4 sm:grid-cols-2">
              <FormField
                label="Guarantor Information"
                htmlFor="saleGuarantorDetails"
              >
                <AppTextarea
                  id="saleGuarantorDetails"
                  className="min-h-32"
                  maxLength={2000}
                  value={values.guarantorDetails}
                  disabled={pending}
                  onChange={(event) =>
                    setValues((current) => ({
                      ...current,
                      guarantorDetails: event.target.value,
                    }))
                  }
                />
              </FormField>
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-sm font-medium" htmlFor="saleNotes">
                    Sale Notes
                  </label>
                  <span className="text-xs text-muted-foreground">
                    {values.notes.trim().length}/{MAX_SALE_NOTES_LENGTH}
                  </span>
                </div>
                <AppTextarea
                  id="saleNotes"
                  className="min-h-32"
                  value={values.notes}
                  disabled={pending}
                  maxLength={MAX_SALE_NOTES_LENGTH}
                  onChange={(event) =>
                    setValues((current) => ({
                      ...current,
                      notes: event.target.value,
                    }))
                  }
                  placeholder="Optional notes about this sale"
                />
              </div>
            </div>
          </details>
        </CardContent>
      </Card>

      <FormField
        label="Reason for changes"
        htmlFor="reason-for-changes"
        required={protectedCorrectionNeedsReason}
        description="Optional for ordinary edits. Required when a change needs audited correction evidence."
      >
        <AppTextarea
          id="reason-for-changes"
          minLength={protectedCorrectionNeedsReason ? 1 : undefined}
          maxLength={vehicleChanged ? 500 : 2000}
          value={correctionReason}
          disabled={pending}
          onChange={(event) => {
            setCorrectionSaved(false);
            setCorrectionReason(event.target.value);
            setReview(null);
          }}
        />
      </FormField>

      <Card size="sm">
        <CardHeader className="border-b">
          <CardTitle>Sale Summary</CardTitle>
          <CardDescription>
            Totals, receipts, outstanding balance and remaining installments
            update as you edit.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <ReadOnlyField
            label="Current sale total"
            value={formatLKR(sale.totalAmount)}
          />
          <ReadOnlyField
            label="Proposed sale total"
            value={
              productPreview
                ? formatLKR(productPreview.total)
                : "Complete valid product lines to preview"
            }
          />
          <ReadOnlyField
            label="Proposed down payment"
            value={formatLKR(advancePayment)}
          />
          <ReadOnlyField
            label="Proposed posted collections"
            value={
              productPreview
                ? formatLKR(
                    saleCorrectionMoney(
                      saleCorrectionCents(productPreview.received) -
                        saleCorrectionCents(advancePayment),
                    ),
                  )
                : "Enter valid payment changes"
            }
          />
          <ReadOnlyField
            label="Total received"
            value={
              productPreview
                ? formatLKR(productPreview.received)
                : "Unavailable until product lines are valid"
            }
          />
          <ReadOnlyField
            label="Proposed outstanding"
            value={
              productPreview
                ? formatLKR(productPreview.outstanding)
                : "Unavailable until product lines are valid"
            }
          />
          <ReadOnlyField
            label="Proposed product lines"
            value={
              productPreview
                ? String(productPreview.lineCount)
                : "Review product entries"
            }
          />
          <ReadOnlyField
            label="Payment status"
            value={
              productPreview?.overpaid
                ? "Reconciliation required"
                : productPreview?.outstanding === "0.00"
                  ? "PAID"
                  : "ACTIVE"
            }
          />
          <ReadOnlyField
            label="Proposed installments"
            value={
              productPreview
                ? `${productPreview.schedule.length}${productPreview.schedule[0] ? ` · first due ${formatDate(productPreview.schedule[0].dueDate)}` : ""}`
                : "Enter valid payment plan terms"
            }
          />
        </CardContent>
      </Card>

      {!writesEnabled && (
        <p className="rounded-md border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-xs text-muted-foreground">
          Unified sale edits are disabled until the prepared migration and
          runtime acceptance are complete.
        </p>
      )}
      <div className="flex flex-wrap justify-end gap-2 border-t bg-muted/30 px-4 py-3">
        <Button
          type="button"
          variant="outline"
          disabled={pending}
          onClick={() => requestNavigation(() => router.push(returnTo))}
        >
          Cancel
        </Button>
        <Button
          type="button"
          disabled={pending || !writesEnabled || !dirty}
          onClick={save}
        >
          <Save className="size-4" />
          {pending ? "Saving..." : "Save Changes"}
        </Button>
      </div>

      <ConfirmationDialog
        open={confirmCustomerProfileUpdate}
        title="Update the customer profile?"
        description="This will update the linked customer record and this sale. Other historical sale snapshots will stay unchanged."
        confirmLabel="Update profile and sale"
        cancelLabel="Keep sale only"
        pending={pending}
        tone="neutral"
        compact
        onConfirm={save}
        onCancel={() => {
          setConfirmCustomerProfileUpdate(false);
          setCustomerProfileChoice("sale-only");
        }}
      />
    </div>
  );
}
