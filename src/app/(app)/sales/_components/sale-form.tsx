"use client";

import { DriverOption } from "../../employees/driver-option";
import { DriverRateReview } from "@/components/common/driver-rate-review";
import type { DriverRateChange } from "@/lib/employee-driver";
import { VehicleDriverSelector } from "@/components/vehicles/vehicle-driver-selector";
import type { DriverDecision } from "@/lib/employee-driver";

import {
  startTransition,
  useActionState,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import Link from "next/link";
import {
  checkSaleCustomerRecords,
  confirmSaleCustomerRecord,
  createSaleRegistration,
  getSaleCustomerForSelection,
  reviewDraftSaleIdentity,
  searchSaleCustomers,
} from "../actions";
import type { CustomerRecordCheckResult, SaleCustomerSearchOption } from "../actions";
import { SaleProductEntry, type ProductSelection, type SaleDraftItem, type SaleProductInputDraft } from "./sale-product-entry";
import { resolveSaleProduct } from "../catalogue-actions";
import { DraftStatus } from "@/components/common/draft-status";
import { useUserDraft } from "@/hooks/use-user-draft";
import { useUnsavedChanges } from "@/hooks/use-unsaved-changes";
import { CustomerRecordCheckDialog } from "./customer-record-check-dialog";
import { CollectionAreaSelect } from "./collection-area-select";
import { SaleCustomerSearch } from "./sale-customer-search";
import type { RecordChoice } from "./customer-record-check-dialog";
import { parseMoneyToCents } from "../_lib/calculations";
import {
  sanitizeSaleBillNumberInput,
  validateSaleRecordCheck,
  type SaleRecordCheckField,
} from "../_lib/record-check-validation";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Card, CardContent } from "@/components/ui/card";
import { AppInput } from "@/components/common/app-input";
import type { AppSearchOption } from "@/components/common/app-search-select";
import { AppTextarea } from "@/components/common/app-textarea";
import { FormField } from "@/components/common/form-field";
import { FormSectionTitle } from "@/components/common/form-section-title";
import { NumericStepperInput } from "@/components/common/numeric-stepper-input";
import { AppSelect } from "@/components/common/app-select";
import { AppDatePicker } from "@/components/common/app-date-picker";
import { notify } from "@/lib/notify";
import {
  AlertCircle,
  CalendarDays,
  CheckCircle2,
  ReceiptText,
  ShoppingBag,
  Trash2,
  UserRound,
  Wallet,
} from "lucide-react";

type EmployeeOption = {
  id: string;
  fullName: string;
  currentEligible: boolean;
};

type SaleFormProps = {
  employees: EmployeeOption[];
  today: string;
  canManageEmployees: boolean;
  currentDriverRate: string;
};

const formErrors: Record<string, string> = {
  invalid: "Please check the required fields and enter valid details.",
  amount: "Please check the sale amount and down payment.",
  installment: "Please enter a valid monthly installment amount and schedule.",
  duplicate: "That bill number is already registered.",
  verification:
    "Customer record verification expired or changed. Please check the record again.",
  product: "The selected product is no longer available.",
  "product-brand-required": "Please select a brand for this product.",
  "product-brand":
    "The selected brand is no longer available. Please select another brand.",
  stock:
    "There is not enough stock available for one or more selected products.",
  "draft-conflict": "The saved draft changed or expired. Review the latest draft before posting.",
  failed:
    "The sale could not be registered. Your entered details are preserved. Please try again.",
};

const formErrorTitles: Record<string, string> = {
  invalid: "Invalid sale details",
  amount: "Invalid sale amount",
  installment: "Invalid installment schedule",
  duplicate: "Bill number already registered",
  verification: "Customer verification required",
  "customer-conflict": "Customer record conflict",
  product: "Product unavailable",
  "product-brand-required": "Product brand required",
  "product-brand": "Product brand unavailable",
  stock: "Insufficient stock",
  "draft-conflict": "Draft changed",
  failed: "Sale registration failed",
};

function formatLKR(value: number) {
  return new Intl.NumberFormat("en-LK", {
    style: "currency",
    currency: "LKR",
    maximumFractionDigits: 2,
  }).format(Number.isFinite(value) ? value : 0);
}

function moneyInput(value: string) {
  if (value.trim() === "") return 0;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
}

function capitalizeNameWords(value: string) {
  return value.replace(/(^|[\s'’\-‐‑‒–—])(\p{L})/gu, (_match, separator: string, letter: string) =>
    separator + letter.toLocaleUpperCase(),
  );
}

function SummaryRow({
  label,
  value,
  muted,
}: {
  label: string;
  value: string;
  muted?: boolean;
}) {
  return (
    <div className="flex items-center justify-between gap-3 text-sm">
      <span
        className={
          muted ? "text-xs text-muted-foreground" : "text-muted-foreground"
        }
      >
        {label}
      </span>
      <span className="shrink-0 font-medium tabular-nums">{value}</span>
    </div>
  );
}

export function SaleForm({
  employees,
  canManageEmployees,
  today,
  currentDriverRate,
}: SaleFormProps) {
  const submitting = useRef(false);
  const [formState, formAction, isPending] = useActionState(
    async (
      previous: Awaited<ReturnType<typeof createSaleRegistration>>,
      data: FormData,
    ) => {
      try {
        return await createSaleRegistration(previous, data);
      } finally {
        submitting.current = false;
      }
    },
    {},
  );

  const [customerName, setCustomerName] = useState("");
  const [customerAddress, setCustomerAddress] = useState("");
  const [customerNic, setCustomerNic] = useState("");
  const [customerMobile, setCustomerMobile] = useState("");
  const [customerAdditionalMobile, setCustomerAdditionalMobile] = useState("");
  const [billNumber, setBillNumber] = useState("");
  const [recordVerified, setRecordVerified] = useState(false);
  const [noMatchNotice, setNoMatchNotice] = useState(false);
  const [checkingRecord, setCheckingRecord] = useState(false);
  const [checkResult, setCheckResult] =
    useState<CustomerRecordCheckResult | null>(null);
  const [selectedCustomerId, setSelectedCustomerId] = useState<string | null>(
    null,
  );
  const [searchSelectedCustomer, setSearchSelectedCustomer] = useState<AppSearchOption | null>(null);
  const [customerLookupQuery, setCustomerLookupQuery] = useState("");
  const [customerLookupMatches, setCustomerLookupMatches] = useState<SaleCustomerSearchOption[]>([]);
  const [customerLookupPendingQuery, setCustomerLookupPendingQuery] = useState("");
  const customerLookupVersion = useRef(0);
  const [verificationToken, setVerificationToken] = useState("");
  const [profileUpdateRequested, setProfileUpdateRequested] = useState(false);
  const [confirmingRecord, setConfirmingRecord] = useState(false);
  const [customerArea, setCustomerArea] = useState("");
  const [customerGuarantor, setCustomerGuarantor] = useState("");
  const [salesEmployeeId, setSalesEmployeeId] = useState("");
  const [driverDecision, setDriverDecision] = useState<DriverDecision>();
  const [vehicleId, setVehicleId] = useState("");
  const [showEmployeeError, setShowEmployeeError] = useState(false);
  const [submittedEmployee, setSubmittedEmployee] = useState("");
  const requestVersion = useRef(0);
  const lastNotifiedFormState = useRef<unknown>(null);
  const [saleDate, setSaleDate] = useState("");
  const [firstInstallmentDate, setFirstInstallmentDate] = useState("");
  const [selectedItems, setSelectedItems] = useState<SaleDraftItem[]>([]);
  const [advancePayment, setAdvancePayment] = useState("");
  const [monthlyInstallmentAmount, setMonthlyInstallmentAmount] = useState("");
  const [notes, setNotes] = useState("");
  const [driverRate, setDriverRate] = useState(currentDriverRate);
  const [acknowledgedRateChange, setAcknowledgedRateChange] = useState<DriverRateChange>();
  const driverChange = formState.driverRateChange !== acknowledgedRateChange ? formState.driverRateChange : undefined;
  const [productInput, setProductInput] = useState<SaleProductInputDraft | null>(null);
  const [restoredInput, setRestoredInput] = useState<{ key: string; initial?: { input: SaleProductInputDraft; selection: ProductSelection | null } }>();
  const [restoredDriver, setRestoredDriver] = useState<{ employee: string; day: string; decision?: DriverDecision; vehicle: string }>();
  const matchingDriver = restoredDriver?.employee === salesEmployeeId && restoredDriver.day === saleDate ? restoredDriver : undefined;
  const [draftReview, setDraftReview] = useState("");
  const draftPayload = {
    customerName, customerAddress, customerNic, customerMobile, customerAdditionalMobile, billNumber, selectedCustomerId,
    lookupCustomerId: searchSelectedCustomer?.value ?? null,
    customerArea, customerGuarantor, salesEmployeeId, driverDecision, vehicleId, saleDate, firstInstallmentDate,
    selectedItems: selectedItems.map(({ key, productId, productBrandId, productName, brandName, quantity, unitPrice }) =>
      ({ key, productId, productBrandId, productName, brandName, quantity, unitPrice })),
    advancePayment, monthlyInstallmentAmount, notes, profileUpdateRequested, productInput,
    driverRate: driverDecision === "assign" || driverDecision === "suggested" || vehicleId ? driverRate : undefined,
  };
  const draft = useUserDraft("SALE", draftPayload, Object.values(draftPayload).some(value =>
    Array.isArray(value) ? value.length > 0 : Boolean(value)), async data => {
    setCustomerName(data.customerName); setCustomerAddress(data.customerAddress); setCustomerNic(data.customerNic);
    setCustomerMobile(data.customerMobile); setCustomerAdditionalMobile(data.customerAdditionalMobile);
    setBillNumber(data.billNumber); setSelectedCustomerId(data.selectedCustomerId);
    const lookupId = data.lookupCustomerId ?? data.selectedCustomerId;
    setSearchSelectedCustomer(lookupId ? { value: lookupId, label: data.customerName } : null);
    setCustomerArea(data.customerArea); setCustomerGuarantor(data.customerGuarantor);
    setSalesEmployeeId(data.salesEmployeeId); setDriverDecision(data.driverDecision); setVehicleId(data.vehicleId);
    setDriverRate(data.driverRate ?? currentDriverRate);
    setRestoredDriver({ employee: data.salesEmployeeId, day: data.saleDate, decision: data.driverDecision, vehicle: data.vehicleId });
    setSaleDate(data.saleDate); setFirstInstallmentDate(data.firstInstallmentDate);
    setAdvancePayment(data.advancePayment); setMonthlyInstallmentAmount(data.monthlyInstallmentAmount); setNotes(data.notes);
    setRecordVerified(false); setVerificationToken(""); setProfileUpdateRequested(data.profileUpdateRequested);
    const [products, pendingProduct, identity] = await Promise.all([
      Promise.all(data.selectedItems.map(item =>
        resolveSaleProduct(item.productId, undefined, false, item.productBrandId ?? undefined).catch(() => null))),
      data.productInput?.product ? resolveSaleProduct(data.productInput.product.value,
        data.productInput.brand?.value, true).catch(() => null) : null,
      reviewDraftSaleIdentity(data.billNumber, lookupId).catch(() => null),
    ]);
    setProductInput(data.productInput ?? null);
    setRestoredInput({ key: crypto.randomUUID(), initial: data.productInput
      ? { input: data.productInput, selection: pendingProduct } : undefined });
    const conflicts = data.selectedItems.filter((item, index) => {
      const stock = products[index]?.stock;
      return !stock || stock.variantId !== item.productBrandId || (stock.quantity !== null && stock.quantity < item.quantity);
    });
    setSelectedItems(data.selectedItems.map((item, index) => ({
      ...item, stockQuantity: products[index]?.stock?.quantity ?? null, averageCost: products[index]?.stock?.averageCost,
    })));
    const currentPriceDiffers = data.selectedItems.some((item, index) => {
      const price = products[index]?.stock?.price;
      return price !== undefined && parseMoneyToCents(price) !== parseMoneyToCents(item.unitPrice);
    });
    const review = ["Verify the customer and bill again before registering this sale."];
    if (identity?.duplicateBill) review.push("The saved bill number is already registered.");
    if (identity?.customerMissing) review.push("The saved customer is unavailable. Review the customer selection.");
    if (data.salesEmployeeId && !employees.some(employee => employee.id === data.salesEmployeeId)) {
      review.push("The saved salesman is unavailable. Review the employee selection.");
    }
    if (conflicts.length) review.push(`Review availability or stock for ${conflicts.map(item => item.productName).join(", ")}.`);
    if (currentPriceDiffers) review.push("Current catalog prices differ. Your entered prices have been kept.");
    setDraftReview(review.join(" "));
  });
  useUnsavedChanges(draft.dirty && !isPending);
  const [checkFieldErrors, setCheckFieldErrors] = useState<
    Partial<Record<SaleRecordCheckField, string>>
  >({});

  useEffect(() => {
    if (
      formState.error &&
      !formState.error.startsWith("employee") &&
      lastNotifiedFormState.current !== formState
    ) {
      lastNotifiedFormState.current = formState;
      notify.error(formErrorTitles[formState.error] ?? formErrorTitles.failed, {
        description: formErrors[formState.error] ?? formErrors.failed,
      });
    }
  }, [formState]);

  useEffect(() => {
    const query = customerLookupQuery.trim();
    const version = ++customerLookupVersion.current;
    if (query.length < 2) return;
    const timer = setTimeout(() => {
      void searchSaleCustomers(query).then(
        (matches) => {
          if (customerLookupVersion.current !== version) return;
          setCustomerLookupMatches(matches);
          setCustomerLookupPendingQuery("");
        },
        () => {
          if (customerLookupVersion.current !== version) return;
          setCustomerLookupMatches([]);
          setCustomerLookupPendingQuery("");
        },
      );
    }, 250);
    return () => clearTimeout(timer);
  }, [customerLookupQuery]);

  const recordCheckValues = {
    billNumber,
    fullName: customerName,
    address: customerAddress,
    nic: customerNic,
    mobile: customerMobile,
    additionalMobile: customerAdditionalMobile,
  };
  const canCheckRecord =
    Object.keys(validateSaleRecordCheck(recordCheckValues)).length === 0;

  function clearCheckFieldError(field: SaleRecordCheckField) {
    setCheckFieldErrors((current) => {
      if (!current[field]) return current;
      const next = { ...current };
      delete next[field];
      return next;
    });
  }

  function invalidateVerification() {
    requestVersion.current += 1;
    setRecordVerified(false);
    setNoMatchNotice(false);
    setCheckResult(null);
    setSelectedCustomerId(null);
    setVerificationToken("");
    setProfileUpdateRequested(false);
  }

  async function handleCustomerSearchSelection(option: AppSearchOption | null) {
    if (!option) {
      setSearchSelectedCustomer(null);
      invalidateVerification();
      setCustomerName("");
      setCustomerAddress("");
      setCustomerNic("");
      setCustomerMobile("");
      setCustomerAdditionalMobile("");
      setCustomerLookupQuery("");
      setCustomerLookupPendingQuery("");
      setCustomerLookupMatches([]);
      return;
    }
    invalidateVerification();
    const version = requestVersion.current;
    setSearchSelectedCustomer(option);
    setCustomerLookupQuery("");
    setCustomerLookupPendingQuery("");
    setCustomerLookupMatches([]);
    try {
      const details = await getSaleCustomerForSelection(option.value);
      if (version !== requestVersion.current) return;
      if (!details) {
        setSearchSelectedCustomer(null);
        notify.error("Customer record unavailable", {
          description: "Search again and select a current customer record.",
        });
        return;
      }
      setCustomerName(details.fullName);
      setCustomerAddress(details.address);
      setCustomerNic(details.nic);
      setCustomerMobile(details.mobile);
      setCustomerAdditionalMobile(details.additionalMobile ?? "");
      setCheckFieldErrors({});
    } catch {
      if (version === requestVersion.current) {
        setSearchSelectedCustomer(null);
        notify.error("Customer lookup failed", { description: "Search again to load this customer." });
      }
    }
  }

  async function handleCheckRecord() {
    if (checkingRecord) return;
    setNoMatchNotice(false);
    const errors = validateSaleRecordCheck(recordCheckValues);
    setCheckFieldErrors(errors);
    const firstInvalidField = Object.keys(errors)[0] as
      | SaleRecordCheckField
      | undefined;
    if (firstInvalidField) {
      requestAnimationFrame(() =>
        document.getElementById(firstInvalidField)?.focus(),
      );
      return;
    }
    invalidateVerification();
    const version = requestVersion.current;
    setCheckingRecord(true);
    try {
      const result = await checkSaleCustomerRecords({
        billNumber,
        fullName: customerName,
        address: customerAddress,
        nic: customerNic,
        mobile: customerMobile,
        additionalMobile: customerAdditionalMobile,
        area: customerArea,
        guarantorDetails: customerGuarantor,
      });
      if (version !== requestVersion.current) return;
      if (!result.success) {
        notify.error("Customer record check failed", {
          description: result.error ?? "Unable to check customer records.",
        });
      } else if (result.matches.length === 0) {
        const confirmation = await handleRecordChoice({
          customerId: null,
          details: null,
          updateCustomerProfile: false,
        });
        if (version !== requestVersion.current) return;
        if (confirmation.success) {
          setNoMatchNotice(true);
        } else {
          notify.error("Customer confirmation failed", {
            description:
              confirmation.error ?? "Check the customer record again.",
          });
        }
      } else {
        setCheckResult(result);
      }
    } catch {
      if (version === requestVersion.current) {
        notify.error("Customer record check failed", {
          description: "Unable to check customer records. Please try again.",
        });
      }
    } finally {
      setCheckingRecord(false);
    }
  }

  async function handleRecordChoice(
    choice: RecordChoice,
  ): Promise<{ success: boolean; error?: string }> {
    if (confirmingRecord) {
      return { success: false, error: "Confirmation is already in progress." };
    }
    const version = requestVersion.current;
    setConfirmingRecord(true);
    try {
      const confirmation = await confirmSaleCustomerRecord({
        entered: {
          billNumber,
          fullName: customerName,
          address: customerAddress,
          nic: customerNic,
          mobile: customerMobile,
          additionalMobile: customerAdditionalMobile,
          area: customerArea,
          guarantorDetails: customerGuarantor,
        },
        selectedCustomerId: choice.customerId,
        details: choice.details,
        updateCustomerProfile: choice.updateCustomerProfile,
        adminPassword: choice.adminPassword,
      });
      if (version !== requestVersion.current) {
        return {
          success: false,
          error: "Customer details changed. Check again.",
        };
      }
      if (!confirmation.success || !confirmation.token) {
        return {
          success: false,
          error: confirmation.error ?? "Unable to confirm this record.",
        };
      }
      if (choice.details) {
        const details = choice.details;
        setCustomerName(details.fullName);
        setCustomerAddress(details.address);
        setCustomerNic(details.nic);
        setCustomerMobile(details.mobile);
        setCustomerAdditionalMobile(details.additionalMobile ?? "");
      }
      setSelectedCustomerId(choice.customerId);
      setProfileUpdateRequested(choice.updateCustomerProfile);
      setVerificationToken(confirmation.token);
      setRecordVerified(true);
      setCheckFieldErrors({});
      setCheckResult(null);
      return { success: true };
    } catch {
      if (version === requestVersion.current) {
        return {
          success: false,
          error: "Could not confirm the record. Please try again.",
        };
      }
      return {
        success: false,
        error: "Customer details changed. Check again.",
      };
    } finally {
      setConfirmingRecord(false);
    }
  }

  const totalProductAmount = selectedItems.reduce(
    (total, item) => total + moneyInput(item.unitPrice) * item.quantity,
    0,
  );

  const totalProductQuantity = selectedItems.reduce(
    (total, item) => total + item.quantity,
    0,
  );

  const calculations = useMemo(() => {
    const total = totalProductAmount;
    const advance = moneyInput(advancePayment);
    const balance = Math.max(0, total - advance);
    const monthly = moneyInput(monthlyInstallmentAmount);
    const installmentDatesValid =
      balance === 0 ||
      !saleDate ||
      !firstInstallmentDate ||
      firstInstallmentDate >= saleDate;

    const installmentCount =
      balance > 0 && monthly > 0 ? Math.ceil(balance / monthly) : 0;

    const finalInstallment =
      installmentCount > 0 ? balance - monthly * (installmentCount - 1) : 0;

    const regularInstallmentCount =
      installmentCount > 0 && finalInstallment !== monthly
        ? installmentCount - 1
        : installmentCount;

    return {
      total,
      advance,
      balance,
      installmentCount,
      finalInstallment,
      regularInstallmentCount,
      installmentDatesValid,
      valid:
        selectedItems.length > 0 &&
        selectedItems.every(
          (item) =>
            Number.isInteger(item.quantity) &&
            item.quantity >= 1 &&
            item.quantity <= Math.min(item.stockQuantity ?? 10_000, 10_000) &&
            moneyInput(item.unitPrice) > 0,
        ) &&
        advance <= total &&
        (balance === 0 || monthly > 0) &&
        installmentDatesValid &&
        installmentCount <= 1200,
    };
  }, [
    totalProductAmount,
    advancePayment,
    monthlyInstallmentAmount,
    saleDate,
    firstInstallmentDate,
    selectedItems,
  ]);

  function handleAddProduct(item: SaleDraftItem) {
    if (!recordVerified) return;
    setSelectedItems((current) =>
      current.some((row) => row.key === item.key)
        ? current.map((row) =>
            row.key === item.key
              ? {
                  ...row,
                  stockQuantity: item.stockQuantity,
                  quantity: row.quantity + item.quantity,
                }
              : row,
          )
        : [...current, item],
    );
  }

  function handleRemoveProduct(key: string) {
    if (!recordVerified) return;
    setSelectedItems((current) => current.filter((item) => item.key !== key));
  }

  function handleUpdateItem(
    key: string,
    changes: Partial<Pick<SaleDraftItem, "quantity" | "unitPrice">>,
  ) {
    if (!recordVerified) return;
    setSelectedItems((current) =>
      current.map((item) =>
        item.key === key ? { ...item, ...changes } : item,
      ),
    );
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current || !canSubmit) return;
    if (!salesEmployeeId) {
      setShowEmployeeError(true);
      document.getElementById("salesEmployeeId")?.focus();
      return;
    }
    const formData = new FormData(event.currentTarget);
    formData.set("salesEmployeeId", salesEmployeeId);
    if (driverDecision) formData.set("driverDecision", driverDecision);
    formData.set("vehicleId", vehicleId);
    formData.set("reviewedDriverRate", driverRate);
    formData.set("area", customerArea);
    formData.set("guarantorDetails", customerGuarantor);
    formData.set("selectedCustomerId", selectedCustomerId ?? "");
    formData.set("verificationToken", verificationToken);

    setSubmittedEmployee(salesEmployeeId);
    submitting.current = true;
    const ref = await draft.prepareSubmission();
    if (ref === false) { submitting.current = false; return; }
    if (ref) {
      formData.set("draftId", ref.id);
      formData.set("draftVersion", String(ref.version));
    }
    startTransition(() => {
      formAction(formData);
    });
  }

  const eligibleEmployees = employees.filter(
    (employee) =>
      employee.currentEligible || Boolean(saleDate && saleDate < today),
  );
  const canSubmit =
    !isPending &&
    recordVerified &&
    Boolean(verificationToken) &&
    canCheckRecord &&
    employees.length > 0 &&
    !checkingRecord &&
    !confirmingRecord &&
    Boolean(saleDate && (calculations.balance === 0 || firstInstallmentDate)) &&
    calculations.valid &&
    calculations.installmentCount <= 1200;
  const employeeError =
    showEmployeeError && !salesEmployeeId
      ? "Select a salesman to register this sale."
      : formState.error === "employee" && salesEmployeeId === submittedEmployee
        ? "This employee is no longer available. Select another salesman."
        : undefined;

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <DriverRateReview change={driverChange}
        onAccept={amount => { setDriverRate(amount); setAcknowledgedRateChange(driverChange); }}
        onCancel={() => setAcknowledgedRateChange(driverChange)} />
      <DraftStatus draft={draft} />
      {draftReview && <p className="text-sm text-muted-foreground" role="status">{draftReview}</p>}
      <fieldset disabled={isPending || draft.loading} className="contents">
        <input
          type="hidden"
          name="items"
          value={JSON.stringify(
            selectedItems.map((item) => ({
              productId: item.productId,
              productBrandId: item.productBrandId,
              quantity: item.quantity,
              unitPrice: item.unitPrice,
            })),
          )}
        />

        {checkResult && (
          <CustomerRecordCheckDialog
            result={checkResult}
            enteredDetails={{
              fullName: customerName,
              nic: customerNic,
              mobile: customerMobile,
              additionalMobile: customerAdditionalMobile || null,
              address: customerAddress,
              area: customerArea || null,
              guarantorDetails: customerGuarantor || null,
            }}
            onChoose={handleRecordChoice}
            onClose={() => setCheckResult(null)}
          />
        )}
        <input
          type="hidden"
          name="selectedCustomerId"
          value={selectedCustomerId ?? ""}
        />
        <input
          type="hidden"
          name="verificationToken"
          value={verificationToken}
        />
        <input
          type="hidden"
          name="updateCustomerProfile"
          value={profileUpdateRequested ? "1" : "0"}
        />
        <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_300px]">
          <div className="min-w-0 space-y-4">
            {/* Customer and bill information */}
            <Card className="border-border/70 shadow-sm">
              <CardContent className="space-y-4 px-4 py-3 sm:px-5 sm:py-3.5">
                <div>
                  <FormSectionTitle
                    icon={UserRound}
                    title="Customer & Bill Information"
                    description="Enter the customer's details and sale reference."
                  />
                </div>

                <div className="space-y-2 rounded-lg border border-primary/20 bg-primary/[0.025] p-3">
                  <FormField label="Find Existing Customer" htmlFor="find-existing-customer" description="Search by name, NIC, either mobile number, previous bill number, or address. Selecting a match fills identity details; verify the record before continuing.">
                    <SaleCustomerSearch
                      value={searchSelectedCustomer}
                      onChange={(option) => void handleCustomerSearchSelection(option)}
                      disabled={checkingRecord || confirmingRecord || isPending}
                    />
                  </FormField>
                  {searchSelectedCustomer && (
                    <div className="flex flex-wrap items-center justify-between gap-2 text-sm" role="status">
                      <span className="font-medium text-primary">Existing customer selected. Verify the record before adding sale details.</span>
                      <Button type="button" variant="ghost" size="sm" onClick={() => void handleCustomerSearchSelection(null)}>Change Customer</Button>
                    </div>
                  )}
                </div>

                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  <FormField
                    label="Bill Number"
                    htmlFor="billNumber"
                    required
                    error={checkFieldErrors.billNumber}
                  >
                    <AppInput
                      id="billNumber"
                      value={billNumber}
                      name="billNumber"
                      placeholder="e.g. 0001"
                      maxLength={4}
                      minLength={4}
                      inputMode="numeric"
                      pattern="[0-9]{4}"
                      aria-invalid={Boolean(checkFieldErrors.billNumber)}
                      className="font-semibold tracking-wide"
                      required
                      onChange={(event) => {
                        invalidateVerification();
                        clearCheckFieldError("billNumber");
                        setBillNumber(
                          sanitizeSaleBillNumberInput(event.target.value),
                        );
                      }}
                    />
                  </FormField>

                  <FormField
                    label="Customer Name"
                    htmlFor="fullName"
                    required
                    error={checkFieldErrors.fullName}
                  >
                    <AppInput
                      id="fullName"
                      value={customerName}
                      name="fullName"
                      placeholder="Full name as on NIC"
                      minLength={2}
                      maxLength={150}
                      autoComplete="name"
                      required
                      aria-invalid={Boolean(checkFieldErrors.fullName)}
                      onBlur={() => {
                        if (!selectedCustomerId) {
                          setCustomerName((current) =>
                            capitalizeNameWords(current),
                          );
                        }
                      }}
                      onChange={(event) => {
                        invalidateVerification();
                        clearCheckFieldError("fullName");
                        setCustomerName(event.target.value);
                        setCustomerLookupQuery(event.target.value);
                        setCustomerLookupPendingQuery(event.target.value.trim().length >= 2 ? event.target.value : "");
                      }}
                    />
                  </FormField>

                  <FormField
                    label="Address"
                    htmlFor="address"
                    required
                    error={checkFieldErrors.address}
                  >
                    <AppInput
                      id="address"
                      value={customerAddress}
                      name="address"
                      placeholder="Residential address"
                      minLength={3}
                      maxLength={500}
                      autoComplete="street-address"
                      required
                      aria-invalid={Boolean(checkFieldErrors.address)}
                      onChange={(event) => {
                        invalidateVerification();
                        clearCheckFieldError("address");
                        setCustomerAddress(event.target.value);
                      }}
                    />
                  </FormField>

                  <FormField
                    label="NIC Number"
                    htmlFor="nic"
                    required
                    error={checkFieldErrors.nic}
                  >
                    <AppInput
                      id="nic"
                      value={customerNic}
                      name="nic"
                      placeholder="9 or 12 digit NIC number"
                      minLength={9}
                      maxLength={12}
                      pattern="(?:[0-9]{9}|[0-9]{12})"
                      inputMode="numeric"
                      autoComplete="off"
                      required
                      aria-invalid={Boolean(checkFieldErrors.nic)}
                      onChange={(event) => {
                        invalidateVerification();
                        clearCheckFieldError("nic");
                        setCustomerNic(
                          event.target.value.replace(/\D/g, "").slice(0, 12),
                        );
                        setCustomerLookupQuery(event.target.value);
                        setCustomerLookupPendingQuery(event.target.value.trim().length >= 2 ? event.target.value : "");
                      }}
                    />
                  </FormField>

                  <FormField
                    label="Primary Mobile"
                    htmlFor="mobile"
                    required
                    error={checkFieldErrors.mobile}
                  >
                    <AppInput
                      id="mobile"
                      value={customerMobile}
                      name="mobile"
                      type="tel"
                      inputMode="numeric"
                      pattern="(?:070|071|072|074|075|076|077|078)[0-9]{7}"
                      placeholder="Main contact number"
                      minLength={10}
                      maxLength={10}
                      autoComplete="tel"
                      aria-invalid={Boolean(checkFieldErrors.mobile)}
                      onChange={(event) => {
                        invalidateVerification();
                        clearCheckFieldError("mobile");
                        setCustomerMobile(
                          event.target.value.replace(/\D/g, ""),
                        );
                        setCustomerLookupQuery(event.target.value);
                        setCustomerLookupPendingQuery(event.target.value.trim().length >= 2 ? event.target.value : "");
                      }}
                      required
                    />
                  </FormField>

                  <FormField
                    label="Additional Mobile"
                    htmlFor="additionalMobile"
                    error={checkFieldErrors.additionalMobile}
                  >
                    <AppInput
                      id="additionalMobile"
                      value={customerAdditionalMobile}
                      name="additionalMobile"
                      type="tel"
                      inputMode="numeric"
                      pattern="(?:(?:070|071|072|074|075|076|077|078)[0-9]{7}|[0-9]{11,15})"
                      placeholder="Alternative number"
                      minLength={10}
                      maxLength={15}
                      autoComplete="tel"
                      aria-invalid={Boolean(checkFieldErrors.additionalMobile)}
                      onChange={(event) => {
                        invalidateVerification();
                        clearCheckFieldError("additionalMobile");
                        setCustomerAdditionalMobile(
                          event.target.value.replace(/\D/g, "").slice(0, 15),
                        );
                        setCustomerLookupQuery(event.target.value);
                        setCustomerLookupPendingQuery(event.target.value.trim().length >= 2 ? event.target.value : "");
                      }}
                    />
                  </FormField>
                </div>
                {customerLookupQuery.trim().length >= 2 && !searchSelectedCustomer && (
                  <div className="rounded-lg border bg-background p-2" aria-live="polite">
                    {customerLookupPendingQuery === customerLookupQuery ? (
                      <p className="px-2 py-1.5 text-xs text-muted-foreground">Searching existing customers...</p>
                    ) : customerLookupMatches.length ? (
                      <ul className="space-y-1" aria-label="Existing customer suggestions">
                        {customerLookupMatches.slice(0, 5).map((option) => (
                          <li key={option.value}>
                            <button type="button" className="w-full rounded-md px-2 py-2 text-left hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" onClick={() => void handleCustomerSearchSelection(option)}>
                              <span className="block text-sm font-medium">{option.fullName}</span>
                              <span className="mt-0.5 block text-xs text-muted-foreground">NIC: {option.nic} · Mobile: {option.mobile}</span>
                              <span className="mt-1 block text-xs text-muted-foreground">Bills: {option.billNumbers.length ? option.billNumbers.join(", ") : "No previous bills"}{option.billCount > option.billNumbers.length ? ` (+${option.billCount - option.billNumbers.length} more)` : ""}</span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="px-2 py-1.5 text-xs text-muted-foreground">No matching customers found. You can continue with a new customer.</p>
                    )}
                  </div>
                )}
                <div className={`flex flex-col gap-3 rounded-lg border p-3 sm:flex-row sm:items-center sm:justify-between ${noMatchNotice ? "border-emerald-200 bg-emerald-50/80 dark:border-emerald-900 dark:bg-emerald-950/25" : "border-border/60 bg-muted/15"}`}>
                  <div className="flex min-w-0 items-start gap-2">
                    <CheckCircle2 className={`mt-0.5 size-4 shrink-0 ${noMatchNotice ? "text-emerald-700 dark:text-emerald-300" : "text-muted-foreground"}`} aria-hidden="true" />
                    <p role={noMatchNotice ? "status" : undefined} className={`text-sm leading-5 ${noMatchNotice ? "text-emerald-800 dark:text-emerald-200" : "text-muted-foreground"}`}>
                      {noMatchNotice ? "No matching customer records found. You may proceed with the new sale registration." : recordVerified ? "Customer record verified. You may recheck before registering the sale." : "Verify the customer record before adding sale details."}
                    </p>
                  </div>
                  <Button
                    type="button"
                    disabled={checkingRecord || isPending}
                    variant={noMatchNotice ? "default" : "outline"}
                    className={`shrink-0 gap-2 ${noMatchNotice ? "bg-emerald-600 font-semibold text-white hover:bg-emerald-700 dark:bg-emerald-600 dark:hover:bg-emerald-500" : ""}`}
                    onClick={handleCheckRecord}
                  >
                    <CheckCircle2 className="size-4" />
                    {checkingRecord
                      ? "Checking records..."
                      : recordVerified
                        ? "Recheck Record"
                        : "Check Record"}
                  </Button>
                </div>
              </CardContent>
            </Card>

            {/* Product selection */}
            <Card className="border-border/70 shadow-sm">
              <CardContent className="space-y-4 px-4 py-3 sm:px-5 sm:py-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <FormSectionTitle
                    icon={ShoppingBag}
                    title="Products"
                    description="Select products, quantities and selling prices."
                  />
                  <span className="rounded-full bg-primary/10 px-2.5 py-1 text-xs font-semibold text-primary">
                    {selectedItems.length} Selected
                  </span>
                </div>

                <SaleProductEntry
                  key={restoredInput?.key}
                  items={selectedItems}
                  verified={recordVerified}
                  pending={isPending || checkingRecord || confirmingRecord}
                  initial={restoredInput?.initial}
                  draftSaved={draft.clean}
                  onDraftChange={setProductInput}
                  onAdd={handleAddProduct}
                />

                {selectedItems.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-border/80 px-4 py-6 text-center">
                    <ShoppingBag className="mx-auto size-6 text-muted-foreground/70" />
                    <p className="mt-2 text-sm font-medium">
                      No products added
                    </p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      Choose a product above to add it to this sale.
                    </p>
                  </div>
                ) : (
                  <div className="overflow-hidden rounded-lg border border-border/80 bg-muted/20 shadow-sm">
                    <div className="hidden grid-cols-[minmax(0,1fr)_90px_130px_125px_36px] items-center gap-3 border-b border-border/70 bg-muted/70 px-3 py-3 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground sm:grid">
                      <span>Product</span>
                      <span>Qty</span>
                      <span>Unit Price</span>
                      <span className="text-right">Subtotal</span>
                      <span />
                    </div>
                    <div className="divide-y divide-border/70 bg-background/50">
                      {selectedItems.map((item) => (
                        <div
                          key={item.key}
                          className="grid grid-cols-2 gap-x-3 gap-y-2.5 p-3 sm:grid-cols-[minmax(0,1fr)_90px_130px_125px_36px] sm:items-center"
                        >
                          <div className="col-span-2 min-w-0 sm:col-span-1">
                            <p className="truncate text-sm font-medium">
                              {item.productName}
                            </p>
                            <p className="mt-0.5 truncate text-xs text-muted-foreground">
                              {item.brandName || "Standard product"}
                            </p>
                          </div>

                          <div>
                            <Label
                              htmlFor={`quantity-${item.key}`}
                              className="mb-1 block text-[11px] text-muted-foreground sm:hidden"
                            >
                              Quantity
                            </Label>
                              <NumericStepperInput
                              id={`quantity-${item.key}`}
                                compact
                                minValue="1"
                                maxValue={String(Math.min(
                                item.stockQuantity ?? 10_000,
                                10_000,
                                ))}
                                precision={0}
                                stepAmount={1}
                                decreaseLabel={`Decrease quantity for ${item.productName}`}
                                increaseLabel={`Increase quantity for ${item.productName}`}
                                value={String(item.quantity)}
                                className="px-1.5 text-center tabular-nums"
                              disabled={!recordVerified}
                                onValueChange={(nextValue) => {
                                  const nextQuantity = Number(nextValue);
                                if (
                                  Number.isInteger(nextQuantity) &&
                                  nextQuantity >= 1 &&
                                  nextQuantity <=
                                    Math.min(
                                      item.stockQuantity ?? 10_000,
                                      10_000,
                                    )
                                ) {
                                  handleUpdateItem(item.key, {
                                    quantity: nextQuantity,
                                  });
                                }
                              }}
                            />
                          </div>

                          <div>
                            <Label
                              htmlFor={`price-${item.key}`}
                              className="mb-1 block text-[11px] text-muted-foreground sm:hidden"
                            >
                              Unit Price (LKR)
                            </Label>
                              <NumericStepperInput
                              id={`price-${item.key}`}
                                compact
                                minValue="0.01"
                                maxValue="9999999999.99"
                                precision={2}
                                stepAmount={50}
                                decreaseLabel={`Decrease unit price for ${item.productName} by LKR 50`}
                                increaseLabel={`Increase unit price for ${item.productName} by LKR 50`}
                              aria-describedby={
                                item.averageCost &&
                                moneyInput(item.unitPrice) <
                                  Number(item.averageCost)
                                  ? item.key + "-cost-warning"
                                  : undefined
                              }
                              value={item.unitPrice}
                                className="px-1.5 text-center tabular-nums"
                              disabled={!recordVerified}
                                aria-invalid={moneyInput(item.unitPrice) <= 0}
                                onValueChange={(unitPrice) =>
                                  handleUpdateItem(item.key, { unitPrice })
                                }
                            />
                            {item.averageCost &&
                              moneyInput(item.unitPrice) <
                                Number(item.averageCost) && (
                                <p
                                  id={item.key + "-cost-warning"}
                                  className="text-xs text-amber-700 dark:text-amber-300"
                                >
                                  Below average cost
                                </p>
                              )}
                          </div>

                          <div className="flex items-center justify-between sm:justify-end">
                            <span className="text-[11px] text-muted-foreground sm:hidden">
                              Subtotal
                            </span>
                            <span className="text-sm font-semibold tabular-nums">
                              {formatLKR(
                                moneyInput(item.unitPrice) * item.quantity,
                              )}
                            </span>
                          </div>

                          <div className="flex justify-end">
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              className="size-8 text-destructive hover:bg-destructive/10 hover:text-destructive"
                              disabled={!recordVerified}
                              onClick={() => handleRemoveProduct(item.key)}
                              aria-label={`Remove ${item.productName}`}
                            >
                              <Trash2 className="size-4" />
                            </Button>
                          </div>
                        </div>
                      ))}
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/70 bg-muted/30 px-3 py-2.5 text-xs">
                      <span className="text-muted-foreground">
                        {totalProductQuantity} Total Units
                      </span>
                      <span className="font-semibold tabular-nums">
                        Products Total: {formatLKR(calculations.total)}
                      </span>
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>

            {/* Payment and schedule */}
            <Card className="border-border/70 shadow-sm">
              <CardContent className="space-y-4 px-4 py-3 sm:px-5 sm:py-3.5">
                <FormSectionTitle
                  icon={Wallet}
                  title="Payment Plan"
                  description="Set the down payment and installment schedule."
                />

                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  <FormField
                    label="Down Payment (LKR)"
                    htmlFor="advancePayment"
                    required
                  >
                    <NumericStepperInput
                      id="advancePayment"
                      name="advancePayment"
                      minValue="0"
                      maxValue={calculations.total.toFixed(2)}
                      precision={2}
                      stepAmount={100}
                      clampDecreaseAtMinimum
                      placeholder="Enter amount"
                      decreaseLabel="Decrease advance payment by LKR 100"
                      increaseLabel="Increase advance payment by LKR 100"
                      value={advancePayment}
                      onValueChange={setAdvancePayment}
                      disabled={!recordVerified}
                    />
                  </FormField>

                  <FormField
                    label="Monthly Installment (LKR)"
                    htmlFor="monthlyInstallmentAmount"
                    required={calculations.balance > 0}
                  >
                    <NumericStepperInput
                      id="monthlyInstallmentAmount"
                      name="monthlyInstallmentAmount"
                      minValue="0"
                      maxValue="9999999999.99"
                      precision={2}
                      stepAmount={500}
                      clampDecreaseAtMinimum
                      placeholder="Enter amount"
                      decreaseLabel="Decrease monthly installment by LKR 500"
                      increaseLabel="Increase monthly installment by LKR 500"
                      value={monthlyInstallmentAmount}
                      onValueChange={setMonthlyInstallmentAmount}
                      disabled={!recordVerified || calculations.balance === 0}
                      required={calculations.balance > 0}
                    />
                  </FormField>

                  <FormField
                    label="First Installment Date"
                    htmlFor="firstInstallmentDate"
                    required={calculations.balance > 0}
                  >
                    <AppDatePicker
                      id="firstInstallmentDate"
                      allowTyping
                      name="firstInstallmentDate"
                      value={firstInstallmentDate}
                      onChange={setFirstInstallmentDate}
                      placeholder="Select first installment date"
                      disabled={!recordVerified || calculations.balance === 0}
                    />
                  </FormField>
                </div>

                <div className="rounded-lg border border-border/70 bg-muted/25 px-3.5 py-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <CalendarDays className="size-4 text-muted-foreground" />
                      <span className="text-xs font-semibold">
                        Installment Schedule Preview
                      </span>
                    </div>
                    {calculations.balance === 0 ? (
                      <span className="text-xs font-medium text-emerald-600 dark:text-emerald-400">
                        Fully Paid Upfront
                      </span>
                    ) : calculations.installmentCount > 0 ? (
                      <span className="text-xs font-medium text-primary">
                        {calculations.installmentCount} Monthly Payments
                      </span>
                    ) : (
                      <span className="text-xs text-muted-foreground">
                        Awaiting Monthly Amount
                      </span>
                    )}
                  </div>

                  {calculations.balance > 0 &&
                    calculations.installmentCount > 0 && (
                      <div className="mt-3 grid gap-3 border-t border-border/60 pt-3 sm:grid-cols-3">
                        <div>
                          <p className="text-[11px] text-muted-foreground">
                            Total installments
                          </p>
                          <p className="mt-0.5 text-sm font-semibold tabular-nums">
                            {calculations.installmentCount}
                          </p>
                        </div>

                        {calculations.regularInstallmentCount > 0 && (
                          <div>
                            <p className="text-[11px] text-muted-foreground">
                              Regular Payment
                            </p>
                            <p className="mt-0.5 text-sm font-semibold tabular-nums">
                              {formatLKR(moneyInput(monthlyInstallmentAmount))}
                            </p>
                            <p className="text-[11px] text-muted-foreground">
                              × {calculations.regularInstallmentCount} payments
                            </p>
                          </div>
                        )}

                        {calculations.finalInstallment !==
                          moneyInput(monthlyInstallmentAmount) && (
                          <div>
                            <p className="text-[11px] text-muted-foreground">
                              Final Payment
                            </p>
                            <p className="mt-0.5 text-sm font-semibold tabular-nums">
                              {formatLKR(calculations.finalInstallment)}
                            </p>
                            <p className="text-[11px] text-muted-foreground">
                              × 1 payment
                            </p>
                          </div>
                        )}
                      </div>
                    )}

                  {calculations.balance > 0 &&
                    calculations.installmentCount === 0 && (
                      <p className="mt-2 text-xs text-muted-foreground">
                        Enter a positive monthly installment amount to preview
                        the schedule.
                      </p>
                    )}
                </div>
              </CardContent>
            </Card>

            {/* Dispatch and collection details */}
            <Card className="border-border/70 shadow-sm">
              <CardContent className="space-y-4 px-4 py-3 sm:px-5 sm:py-3.5">
                <FormSectionTitle
                  icon={ReceiptText}
                  title="Sale & Collection Details"
                  description="Sales date, responsible employee and collection information."
                />

                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  <FormField label="Sales Date" htmlFor="saleDate" required>
                    <AppDatePicker
                      id="saleDate"
                      allowTyping
                      name="saleDate"
                      value={saleDate}
                      displayMonth={firstInstallmentDate}
                      onChange={(day) => {
                        setSaleDate(day);
                        setRestoredDriver(undefined);
                        if (
                          (!day || day >= today) &&
                          employees.some(
                            (employee) =>
                              employee.id === salesEmployeeId &&
                              !employee.currentEligible,
                          )
                        )
                          setSalesEmployeeId("");
                      }}
                      placeholder="Select sales date"
                      disabled={!recordVerified}
                    />
                  </FormField>

                  <FormField
                    label="Salesman"
                    htmlFor="salesEmployeeId"
                    required
                    error={employeeError}
                  >
                    <AppSelect
                      id="salesEmployeeId"
                      name="salesEmployeeId"
                      value={salesEmployeeId}
                      onValueChange={(value) => { setSalesEmployeeId(value); setRestoredDriver(undefined); }}
                      placeholder="Select employee"
                      options={eligibleEmployees.map((employee) => ({
                        value: employee.id,
                        label: employee.fullName,
                      }))}
                      disabled={
                        !recordVerified || eligibleEmployees.length === 0
                      }
                    />
                    {eligibleEmployees.length === 0 && (
                      <p className="text-[11px] text-muted-foreground">
                        An active employee is required to register a sale.{" "}
                        {canManageEmployees && (
                          <Link
                            className="underline underline-offset-2"
                            href="/employees"
                          >
                            Register an employee
                          </Link>
                        )}
                      </p>
                    )}
                    {recordVerified && (
                      <DriverOption
                        employeeId={salesEmployeeId}
                        day={saleDate}
                        activity="SALES"
                        restoredDecision={matchingDriver?.decision}
                        preserveRestoredDecision={!!matchingDriver}
                        onDecision={setDriverDecision}
                      />
                    )}
                    {recordVerified && <VehicleDriverSelector employeeId={salesEmployeeId} day={saleDate} value={vehicleId}
                      restoredId={matchingDriver?.vehicle} onChange={setVehicleId} disabled={driverDecision === "decline" || isPending} />}
                    {recordVerified && (driverDecision === "assign" || driverDecision === "suggested" || vehicleId) &&
                      <p className="text-xs text-muted-foreground">New Driver earning preview: LKR {driverRate}.</p>}
                  </FormField>

                  <FormField
                    label="Collection Area"
                    htmlFor="area"
                    description={
                      profileUpdateRequested
                        ? "Verified profile values are locked. Check Record again to approve changes."
                        : undefined
                    }
                  >
                    <CollectionAreaSelect
                      id="area"
                      value={customerArea}
                      onChange={(value) => setCustomerArea(value.slice(0, 150))}
                      disabled={!recordVerified || profileUpdateRequested}
                    />
                  </FormField>

                  <div className="sm:col-span-2 lg:col-span-3">
                    <FormField
                      label="Location Directions / Notes"
                      htmlFor="notes"
                    >
                      <AppTextarea
                        id="notes"
                        name="notes"
                        value={notes}
                        onChange={event => setNotes(event.target.value)}
                        rows={2}
                        maxLength={2000}
                        placeholder="Optional directions or useful notes for the collection team"
                        disabled={!recordVerified}
                      />
                    </FormField>
                  </div>

                  <div className="sm:col-span-2 lg:col-span-3">
                    <FormField
                      label="Guarantor Contact Details"
                      htmlFor="guarantorDetails"
                    >
                      <AppTextarea
                        id="guarantorDetails"
                        value={customerGuarantor}
                        onChange={(event) =>
                          setCustomerGuarantor(event.target.value)
                        }
                        name="guarantorDetails"
                        rows={2}
                        maxLength={2000}
                        placeholder="Name, mobile number and address (optional)"
                        disabled={!recordVerified || profileUpdateRequested}
                      />
                    </FormField>
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>

          {/* Sale summary and submit */}
          <aside className="min-w-0 xl:sticky xl:top-4">
            <Card className="overflow-hidden border-border/70 shadow-sm">
              <div className="border-b border-border/70 bg-muted/25 px-4 py-3.5">
                <div className="flex items-center gap-2">
                  <div className="flex size-8 items-center justify-center rounded-lg bg-primary/10 text-primary">
                    <ReceiptText className="size-4" />
                  </div>
                  <div>
                    <h2 className="text-sm font-semibold">Sale Summary</h2>
                    <p className="text-[11px] text-muted-foreground">
                      Live payment breakdown
                    </p>
                  </div>
                </div>
              </div>

              <CardContent className="space-y-3.5 px-4 py-3.5">
                <div className="space-y-2.5">
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <p className="text-xs font-medium text-muted-foreground">
                        Products
                      </p>
                      <p className="text-[11px] text-muted-foreground">
                        {totalProductQuantity} units total
                      </p>
                    </div>

                    {selectedItems.map((item) => (
                      <div
                        key={item.key}
                        className="flex items-start justify-between gap-3 text-xs"
                      >
                        <p className="min-w-0 font-medium leading-5">
                          {item.productName}
                          {item.brandName ? ` - ${item.brandName}` : ""}
                        </p>

                        <p className="shrink-0 font-semibold tabular-nums">
                          × {item.quantity}
                        </p>
                      </div>
                    ))}
                  </div>
                  <div className="border-t border-border/60 pt-2.5">
                    <SummaryRow
                      label="Sale amount"
                      value={formatLKR(calculations.total)}
                    />
                  </div>
                  <SummaryRow
                    label="Down payment"
                    value={`− ${formatLKR(calculations.advance)}`}
                  />
                </div>

                <div className="rounded-lg bg-primary/5 p-3.5">
                  <p className="text-xs font-medium text-muted-foreground">
                    Outstanding balance
                  </p>

                  <p className="mt-1 text-xl font-bold tracking-tight tabular-nums">
                    {formatLKR(calculations.balance)}
                  </p>
                </div>

                {calculations.balance > 0 &&
                  calculations.installmentCount > 0 && (
                    <div className="grid grid-cols-2 gap-2">
                      {calculations.regularInstallmentCount > 0 && (
                        <div className="rounded-lg border border-border/60 bg-muted/30 px-3 py-2">
                          <p className="text-[10px] font-medium text-muted-foreground">
                            Regular Payment
                          </p>
                          <p className="mt-1 font-semibold text-[12px]">
                            {formatLKR(moneyInput(monthlyInstallmentAmount))}
                          </p>
                          <p className="text-[10px] font-medium text-muted-foreground">
                            × {calculations.regularInstallmentCount} payments
                          </p>
                        </div>
                      )}

                      {Math.abs(
                        calculations.finalInstallment -
                          moneyInput(monthlyInstallmentAmount),
                      ) > 0.009 && (
                        <div className="rounded-lg border border-border/60 bg-muted/30 px-3 py-2">
                          <p className="text-[10px] font-medium text-muted-foreground">
                            Final Payment
                          </p>
                          <p className="mt-1 font-semibold text-[12px]">
                            {formatLKR(calculations.finalInstallment)}
                          </p>
                          <p className="text-[10px] font-medium text-muted-foreground">
                            × 1{""} payment
                          </p>
                        </div>
                      )}
                    </div>
                  )}

                <div className="space-y-2 border-t border-border/60 pt-3">
                  {calculations.advance > calculations.total && (
                    <p
                      className="flex items-start gap-1.5 text-xs text-destructive"
                      role="alert"
                    >
                      <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
                      Advance cannot exceed the sale amount.
                    </p>
                  )}

                  {calculations.installmentCount > 1200 && (
                    <p
                      className="flex items-start gap-1.5 text-xs text-destructive"
                      role="alert"
                    >
                      <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
                      This plan exceeds the 1,200-installment limit.
                    </p>
                  )}

                  {!calculations.installmentDatesValid && (
                    <p
                      className="flex items-start gap-1.5 text-xs text-destructive"
                      role="alert"
                    >
                      <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
                      First installment date cannot be earlier than the sale
                      date.
                    </p>
                  )}

                  {calculations.valid ? (
                    <p className="flex items-center gap-1.5 text-xs text-emerald-600 dark:text-emerald-400">
                      <CheckCircle2 className="size-3.5" />
                      Sale details are ready to submit.
                    </p>
                  ) : (
                    <p className="text-xs leading-5 text-muted-foreground">
                      Add at least one product, check quantities and prices, and
                      complete the payment details to continue.
                    </p>
                  )}
                </div>

                <div className="space-y-2 pt-1">
                  <Button
                    type="submit"
                    disabled={!canSubmit}
                    className="w-full"
                  >
                    {isPending ? "Registering sale..." : "Register sale"}
                  </Button>

                  <Button
                    type="button"
                    variant="outline"
                    className="w-full"
                    onClick={() => window.history.back()}
                    disabled={isPending}
                  >
                    Cancel
                  </Button>
                </div>

                <p className="text-center text-[10px] leading-4 text-muted-foreground">
                  Product stock will be validated and updated when the sale is
                  registered.
                </p>
              </CardContent>
            </Card>
          </aside>
        </div>
      </fieldset>
    </form>
  );
}
