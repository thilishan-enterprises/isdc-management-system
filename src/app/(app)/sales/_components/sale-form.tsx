"use client";

import { DriverRateReview } from "@/components/common/driver-rate-review";
import { ConfirmationDialog } from "@/components/common/confirmation-dialog";
import type { DriverRateChange } from "@/lib/employee-driver";
import { VehicleDriverSelector } from "@/components/vehicles/vehicle-driver-selector";
import type { DriverDecision } from "@/lib/employee-driver";

import {
  startTransition,
  useCallback,
  useActionState,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import Link from "next/link";
import {
  checkSaleCustomerRecords,
  confirmSaleCustomerRecord,
  createSaleRegistration,
  resolveSaleRegistrationRequest,
  getSaleCustomerForSelection,
  reviewDraftSaleIdentity,
  searchSaleCustomers,
} from "../actions";
import type {
  CustomerRecordCheckResult,
  SaleCustomerSearchOption,
} from "../actions";
import {
  SaleProductEntry,
  type ProductSelection,
  type SaleDraftItem,
  type SaleProductInputDraft,
} from "./sale-product-entry";
import { resolveSaleProduct } from "../catalogue-actions";
import { DraftStatus } from "@/components/common/draft-status";
import { useUserDraft } from "@/hooks/use-user-draft";
import { useUnsavedChanges } from "@/hooks/use-unsaved-changes";
import { CustomerRecordCheckDialog } from "./customer-record-check-dialog";
import { CollectionAreaSelect } from "./collection-area-select";
import { SaleCustomerSearch } from "./sale-customer-search";
import {
  SaleCustomerBillDetailsDialog,
  type SaleCustomerBillRequest,
} from "./sale-customer-bill-details-dialog";
import type { RecordChoice } from "./customer-record-check-dialog";
import { parseMoneyToCents } from "../_lib/calculations";
import {
  decideRegistrationSubmission,
  holdExclusiveRegistrationContext,
  isCurrentRegistrationResponse,
  registrationOwnershipStatus,
  registrationRequestLockName,
  registrationRequestStorageKey as makeRegistrationRequestStorageKey,
  registrationStatusRequiresKeyRotation,
  shouldApplyRegistrationStatusResponse,
  shouldRestoreRegistrationDraft,
  saleRegistrationFingerprint,
  validateRegistrationDispatch,
  type RegistrationCoordinationStatus,
  type RegistrationOwnership,
} from "@/lib/sale-registration-context";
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
  actorId: string;
  registrationContextKey: string;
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
  "draft-conflict":
    "The saved draft changed or expired. Review the latest draft before posting.",
  "registration-key": "Refresh this form before registering the sale.",
  "registration-conflict":
    "This registration key was already used for different sale details. Confirm the prior result before starting another sale.",
  "registration-deleted":
    "This sale was registered and later deleted under the approved deletion workflow. It was not recreated.",
  "vehicle-association-disabled":
    "Vehicle association is unavailable. The sale was not registered; remove the vehicle or try later.",
  "vehicle-driver-required":
    "Driver duty could not be assigned for this vehicle selection. Review the driver selection and try again.",
  "vehicle-unavailable":
    "This vehicle is not eligible for the selected sale date.",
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
  "registration-key": "Registration identity unavailable",
  "registration-conflict": "Registration retry conflict",
  "registration-deleted": "Previously registered sale was deleted",
  "vehicle-association-disabled": "Vehicle association unavailable",
  "vehicle-driver-required": "Driver duty required",
  "vehicle-unavailable": "Vehicle unavailable",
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
  return value.replace(
    /(^|[\s'’\-‐‑‒–—])(\p{L})/gu,
    (_match, separator: string, letter: string) =>
      separator + letter.toLocaleUpperCase(),
  );
}

function subscribeRegistrationRequestKey(
  key: string,
  notifyChange: () => void,
) {
  const localChange = (event: Event) => {
    if ((event as CustomEvent<string>).detail === key) notifyChange();
  };
  const storageChange = (event: StorageEvent) => {
    if (event.key === key) notifyChange();
  };
  window.addEventListener("isdc-sale-registration-key", localChange);
  window.addEventListener("storage", storageChange);
  return () => {
    window.removeEventListener("isdc-sale-registration-key", localChange);
    window.removeEventListener("storage", storageChange);
  };
}

function writeRegistrationRequestKey(key: string, value: string) {
  if (!key) return;
  window.localStorage.setItem(key, value);
  window.dispatchEvent(
    new CustomEvent("isdc-sale-registration-key", { detail: key }),
  );
}

function subscribeSessionValue(key: string, notifyChange: () => void) {
  const listener = (event: Event) => {
    if ((event as CustomEvent<string>).detail === key) notifyChange();
  };
  window.addEventListener("isdc-sale-session-value", listener);
  return () => window.removeEventListener("isdc-sale-session-value", listener);
}

function readSessionValue(key: string) {
  return key ? (window.sessionStorage.getItem(key) ?? "") : "";
}

function writeSessionValue(key: string, value: string | null) {
  if (!key) return;
  if (value === null) window.sessionStorage.removeItem(key);
  else window.sessionStorage.setItem(key, value);
  window.dispatchEvent(
    new CustomEvent("isdc-sale-session-value", { detail: key }),
  );
}

function parseUncertainRequest(raw: string) {
  if (!raw) return undefined;
  try {
    const value = JSON.parse(raw) as Partial<{
      contextId: string;
      key: string;
      fingerprint: string;
      draftId: string | null;
      draftVersion: number | null;
    }>;
    return typeof value.contextId === "string" &&
      typeof value.key === "string" &&
      typeof value.fingerprint === "string" &&
      (value.draftId === null || typeof value.draftId === "string") &&
      (value.draftVersion === null || Number.isSafeInteger(value.draftVersion))
      ? (value as {
          contextId: string;
          key: string;
          fingerprint: string;
          draftId: string | null;
          draftVersion: number | null;
        })
      : undefined;
  } catch {
    return undefined;
  }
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
  actorId,
  registrationContextKey,
}: SaleFormProps) {
  const submitting = useRef(false);
  const actionContextRef = useRef<{ contextId: string; requestKey: string }>({
    contextId: "",
    requestKey: "",
  });
  const activeRegistrationContextRef = useRef<{
    contextId: string;
    requestKey: string;
  }>({ contextId: "", requestKey: "" });
  const ownershipRef = useRef<{
    contextId: string;
    status: RegistrationCoordinationStatus;
  }>({ contextId: "", status: "INITIALIZING" });
  const requestOwnershipRef = useRef<RegistrationOwnership>({
    contextId: "",
    requestKey: "",
    status: "INITIALIZING",
  });
  const [preparingSubmission, setPreparingSubmission] = useState(false);
  const [formState, formAction, isPending] = useActionState(
    async (
      previous: Awaited<ReturnType<typeof createSaleRegistration>>,
      data: FormData,
    ) => {
      try {
        const captured = actionContextRef.current;
        if (
          !isCurrentRegistrationResponse(
            captured,
            activeRegistrationContextRef.current,
          )
        )
          return previous;
        const result = await createSaleRegistration(previous, data);
        return isCurrentRegistrationResponse(
          captured,
          activeRegistrationContextRef.current,
        )
          ? result
          : previous;
      } finally {
        submitting.current = false;
        setPreparingSubmission(false);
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
  const customerIdentityRef = useRef<string | null>(null);
  const [searchSelectedCustomer, setSearchSelectedCustomer] =
    useState<AppSearchOption | null>(null);
  const [customerLookupMatches, setCustomerLookupMatches] = useState<
    SaleCustomerSearchOption[]
  >([]);
  const [customerLookupQuery, setCustomerLookupQuery] = useState("");
  const [customerLookupPendingQuery, setCustomerLookupPendingQuery] =
    useState("");
  const [customerLookupError, setCustomerLookupError] = useState(false);
  const [customerLookupResultsQuery, setCustomerLookupResultsQuery] =
    useState("");
  const customerLookupNormalizedQuery = customerLookupQuery
    .trim()
    .replace(/\s+/g, " ");
  const customerLookupVersion = useRef(0);
  const [verificationToken, setVerificationToken] = useState("");
  const [profileUpdateRequested, setProfileUpdateRequested] = useState(false);
  const [customerEditAllowed, setCustomerEditAllowed] = useState(false);
  const [billPreviewRequest, setBillPreviewRequest] =
    useState<SaleCustomerBillRequest | null>(null);
  const [cancelConfirmationOpen, setCancelConfirmationOpen] = useState(false);
  const billPreviewTriggerRef = useRef<HTMLButtonElement | null>(null);
  const [confirmingRecord, setConfirmingRecord] = useState(false);
  const [customerArea, setCustomerArea] = useState("");
  const [customerGuarantor, setCustomerGuarantor] = useState("");
  const [additionalDetailsPreference, setAdditionalDetailsPreference] =
    useState<boolean | null>(null);
  const [salesEmployeeId, setSalesEmployeeId] = useState("");
  const [driverDecision, setDriverDecision] = useState<DriverDecision>();
  const [vehicleId, setVehicleId] = useState("");
  const tabContextSessionKey = `sale-registration-tab:${actorId}:${registrationContextKey}`;
  const subscribeTabContext = useCallback(
    (notifyChange: () => void) =>
      subscribeSessionValue(tabContextSessionKey, notifyChange),
    [tabContextSessionKey],
  );
  const readTabContext = useCallback(
    () => readSessionValue(tabContextSessionKey),
    [tabContextSessionKey],
  );
  const tabContextId = useSyncExternalStore(
    subscribeTabContext,
    readTabContext,
    () => "",
  );
  const [ownership, setOwnership] = useState<{
    contextId: string;
    status: RegistrationCoordinationStatus;
  }>({ contextId: "", status: "INITIALIZING" });
  const [requestOwnership, setRequestOwnership] =
    useState<RegistrationOwnership>({
      contextId: "",
      requestKey: "",
      status: "INITIALIZING",
    });
  const [ownershipEpoch, setOwnershipEpoch] = useState(0);
  const requestStorageKey = tabContextId
    ? makeRegistrationRequestStorageKey(actorId, tabContextId)
    : "";
  const uncertainStorageKey = requestStorageKey
    ? `${requestStorageKey}:uncertain`
    : "";
  useEffect(() => {
    let context = window.sessionStorage.getItem(tabContextSessionKey);
    if (!context || !/^[0-9a-f-]{36}$/i.test(context)) {
      context = crypto.randomUUID();
      writeSessionValue(tabContextSessionKey, context);
    }
  }, [tabContextSessionKey]);
  useEffect(() => {
    if (!tabContextId) return;
    let active = true;
    let releaseLock = () => {};
    const contextId = tabContextId;
    const loseOwnership = () => {
      if (!active) return;
      active = false;
      releaseLock();
      ownershipRef.current = { contextId, status: "LOST" };
      setOwnership({ contextId, status: "LOST" });
    };
    const acquireOwnership = () => {
      if (!navigator.locks) {
        void Promise.resolve().then(() => {
          if (active) {
            ownershipRef.current = { contextId, status: "UNAVAILABLE" };
            setOwnership({ contextId, status: "UNAVAILABLE" });
          }
        });
        return;
      }
      void holdExclusiveRegistrationContext(
        navigator.locks,
        `isdc-sale-registration:${actorId}:${contextId}`,
        async () => {
          if (!active) return;
          ownershipRef.current = { contextId, status: "READY" };
          setOwnership({ contextId, status: "READY" });
          await new Promise<void>((resolve) => {
            releaseLock = resolve;
          });
        },
      ).then((result) => {
        if (!active) return;
        const status: RegistrationCoordinationStatus =
          result === "DUPLICATE" ? "DUPLICATE" : "UNAVAILABLE";
        ownershipRef.current = { contextId, status };
        setOwnership({ contextId, status });
      });
    };
    const onPageHide = () => loseOwnership();
    const onPageShow = () => setOwnershipEpoch((value) => value + 1);
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("pageshow", onPageShow);
    acquireOwnership();
    return () => {
      active = false;
      releaseLock();
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("pageshow", onPageShow);
    };
  }, [actorId, ownershipEpoch, tabContextId]);
  if (ownershipRef.current.contextId !== tabContextId)
    ownershipRef.current = { contextId: tabContextId, status: "INITIALIZING" };
  const subscribeRequestKey = useCallback(
    (notifyChange: () => void) =>
      subscribeRegistrationRequestKey(requestStorageKey, notifyChange),
    [requestStorageKey],
  );
  const readRequestKey = useCallback(
    () =>
      requestStorageKey
        ? (window.localStorage.getItem(requestStorageKey) ?? "")
        : "",
    [requestStorageKey],
  );
  const registrationRequestKey = useSyncExternalStore(
    subscribeRequestKey,
    readRequestKey,
    () => "",
  );
  activeRegistrationContextRef.current = {
    contextId: tabContextId,
    requestKey: registrationRequestKey,
  };
  const currentRegistrationContext = {
    contextId: tabContextId,
    requestKey: registrationRequestKey,
  };
  useEffect(() => {
    const contextId = tabContextId;
    const requestKey = registrationRequestKey;
    let active = true;
    let releaseLock = () => {};
    const setCurrentOwnership = (status: RegistrationCoordinationStatus) => {
      if (!active) return;
      const next = { contextId, requestKey, status };
      requestOwnershipRef.current = next;
      setRequestOwnership(next);
    };
    if (!contextId || !requestKey) {
      setCurrentOwnership("INITIALIZING");
      return () => {
        active = false;
      };
    }
    if (ownership.contextId !== contextId || ownership.status !== "READY") {
      const status =
        ownership.contextId === contextId && ownership.status !== "INITIALIZING"
          ? ownership.status
          : "INITIALIZING";
      setCurrentOwnership(status);
      return () => {
        active = false;
      };
    }
    if (!navigator.locks) {
      setCurrentOwnership("UNAVAILABLE");
      return () => {
        active = false;
      };
    }
    void holdExclusiveRegistrationContext(
      navigator.locks,
      registrationRequestLockName(actorId, requestKey),
      async () => {
        if (!active) return;
        setCurrentOwnership("READY");
        await new Promise<void>((resolve) => {
          releaseLock = resolve;
        });
      },
    ).then((result) => {
      if (!active) return;
      setCurrentOwnership(result === "DUPLICATE" ? "DUPLICATE" : "UNAVAILABLE");
    });
    return () => {
      active = false;
      releaseLock();
    };
  }, [
    actorId,
    ownership.contextId,
    ownership.status,
    registrationRequestKey,
    tabContextId,
  ]);
  const coordinationStatus = registrationOwnershipStatus(
    ownership,
    requestOwnership,
    currentRegistrationContext,
  );
  const activeRegistrationRequestKey = useRef(registrationRequestKey);
  activeRegistrationRequestKey.current = registrationRequestKey;
  const subscribeUncertain = useCallback(
    (notifyChange: () => void) =>
      subscribeSessionValue(uncertainStorageKey, notifyChange),
    [uncertainStorageKey],
  );
  const readUncertain = useCallback(
    () => readSessionValue(uncertainStorageKey),
    [uncertainStorageKey],
  );
  const uncertainRaw = useSyncExternalStore(
    subscribeUncertain,
    readUncertain,
    () => "",
  );
  const uncertainRequest = useMemo(
    () => parseUncertainRequest(uncertainRaw),
    [uncertainRaw],
  );
  const skipDraftRestoreOnReload = useCallback(
    () => (uncertainStorageKey ? false : undefined),
    [uncertainStorageKey],
  );
  const retryRegistrationOwnership = () => {
    const contextId = tabContextId;
    ownershipRef.current = { contextId, status: "INITIALIZING" };
    setOwnership({ contextId, status: "INITIALIZING" });
    requestOwnershipRef.current = {
      contextId,
      requestKey: registrationRequestKey,
      status: "INITIALIZING",
    };
    setRequestOwnership({
      contextId,
      requestKey: registrationRequestKey,
      status: "INITIALIZING",
    });
    setOwnershipEpoch((value) => value + 1);
  };
  const startIndependentSaleContext = () => {
    if (!requestStorageKey || readSessionValue(uncertainStorageKey)) return;
    const contextId = crypto.randomUUID();
    writeRegistrationRequestKey(
      makeRegistrationRequestStorageKey(actorId, contextId),
      crypto.randomUUID(),
    );
    writeSessionValue(tabContextSessionKey, contextId);
  };
  const [registrationStatus, setRegistrationStatus] = useState<
    "COMPLETED" | "DELETED" | null
  >(null);
  const registrationStatusRef = useRef<typeof registrationStatus>(null);
  registrationStatusRef.current = registrationStatus;
  useEffect(() => {
    if (!requestStorageKey || registrationRequestKey) return;
    const existing = window.localStorage.getItem(requestStorageKey);
    const next =
      existing &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
        existing,
      )
        ? existing
        : crypto.randomUUID();
    writeRegistrationRequestKey(requestStorageKey, next);
  }, [registrationRequestKey, requestStorageKey]);
  useEffect(() => {
    if (!registrationRequestKey) return;
    let active = true;
    void resolveSaleRegistrationRequest(registrationRequestKey)
      .then((result) => {
        if (
          active &&
          shouldApplyRegistrationStatusResponse(
            registrationRequestKey,
            activeRegistrationRequestKey.current,
          ) &&
          isCurrentRegistrationResponse(
            { contextId: tabContextId, requestKey: registrationRequestKey },
            activeRegistrationContextRef.current,
          )
        ) {
          if (registrationStatusRequiresKeyRotation(result)) {
            // A confirmed terminal receipt resolves this request and its uncertain
            // marker. Start a fresh context for the next genuinely new sale.
            writeSessionValue(`${requestStorageKey}:uncertain`, null);
            const nextContext = crypto.randomUUID();
            writeRegistrationRequestKey(
              makeRegistrationRequestStorageKey(actorId, nextContext),
              crypto.randomUUID(),
            );
            writeSessionValue(tabContextSessionKey, nextContext);
          }
          setRegistrationStatus(null);
        }
      })
      .catch(() => {
        if (active) setRegistrationStatus(null);
      });
    return () => {
      active = false;
    };
  }, [
    actorId,
    registrationRequestKey,
    requestStorageKey,
    tabContextId,
    tabContextSessionKey,
  ]);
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
  const additionalDetailsOpen =
    additionalDetailsPreference ?? Boolean(customerGuarantor || notes);
  const [driverRate, setDriverRate] = useState(currentDriverRate);
  const [acknowledgedRateChange, setAcknowledgedRateChange] =
    useState<DriverRateChange>();
  const driverChange =
    formState.driverRateChange !== acknowledgedRateChange
      ? formState.driverRateChange
      : undefined;
  const [productInput, setProductInput] =
    useState<SaleProductInputDraft | null>(null);
  const [restoredInput, setRestoredInput] = useState<{
    key: string;
    initial?: {
      input: SaleProductInputDraft;
      selection: ProductSelection | null;
    };
  }>();
  const [restoredDriver, setRestoredDriver] = useState<{
    employee: string;
    day: string;
    decision?: DriverDecision;
    vehicle: string;
  }>();
  const matchingDriver =
    restoredDriver?.employee === salesEmployeeId &&
    restoredDriver.day === saleDate
      ? restoredDriver
      : undefined;
  const [draftReview, setDraftReview] = useState("");
  const draftPayload = {
    requestKey: registrationRequestKey,
    customerName,
    customerAddress,
    customerNic,
    customerMobile,
    customerAdditionalMobile,
    billNumber,
    selectedCustomerId,
    lookupCustomerId: searchSelectedCustomer?.value ?? null,
    customerArea,
    customerGuarantor,
    salesEmployeeId,
    driverDecision,
    vehicleId,
    saleDate,
    firstInstallmentDate,
    selectedItems: selectedItems.map(
      ({
        key,
        productId,
        productBrandId,
        productName,
        brandName,
        quantity,
        unitPrice,
      }) => ({
        key,
        productId,
        productBrandId,
        productName,
        brandName,
        quantity,
        unitPrice,
      }),
    ),
    advancePayment,
    monthlyInstallmentAmount,
    notes,
    profileUpdateRequested,
    productInput,
    driverRate:
      driverDecision === "assign" || driverDecision === "suggested" || vehicleId
        ? driverRate
        : undefined,
  };
  const currentContextFingerprint = JSON.stringify(draftPayload);
  const activeSubmissionFingerprintRef = useRef(currentContextFingerprint);
  activeSubmissionFingerprintRef.current = currentContextFingerprint;
  const [fingerprintCheck, setFingerprintCheck] = useState("");
  useEffect(() => {
    if (!uncertainRequest) return;
    let current = true;
    void saleRegistrationFingerprint(
      JSON.parse(currentContextFingerprint) as unknown,
    ).then((fingerprint) => {
      if (current)
        setFingerprintCheck(
          `${uncertainRequest.key}:${fingerprint}:${currentContextFingerprint}`,
        );
    });
    return () => {
      current = false;
    };
    // Fingerprint only the current serializable form payload.
  }, [currentContextFingerprint, uncertainRequest]);
  const fingerprintMatches =
    !uncertainRequest ||
    (uncertainRequest.key === registrationRequestKey &&
      fingerprintCheck ===
        `${uncertainRequest.key}:${uncertainRequest.fingerprint}:${currentContextFingerprint}`);
  useEffect(() => {
    if (
      formState.driverRateChange ||
      (formState.error &&
        !["registration-conflict", "registration-deleted"].includes(
          formState.error,
        ))
    ) {
      writeSessionValue(uncertainStorageKey, null);
    }
  }, [formState.driverRateChange, formState.error, uncertainStorageKey]);
  const markerForDecision =
    uncertainRequest ??
    (uncertainRaw
      ? {
          contextId: "",
          key: "",
          fingerprint: "",
          draftId: null,
          draftVersion: null,
        }
      : undefined);
  const requestContextDecision = decideRegistrationSubmission({
    coordination: coordinationStatus,
    contextId: tabContextId,
    requestKey: registrationRequestKey,
    marker: markerForDecision,
    fingerprint: fingerprintMatches
      ? (markerForDecision?.fingerprint ?? "")
      : "changed",
  });
  const activeTabContext = useRef(tabContextId);
  activeTabContext.current = tabContextId;
  const draft = useUserDraft(
    "SALE",
    draftPayload,
    Object.entries(draftPayload).some(
      ([key, value]) =>
        key !== "requestKey" &&
        (Array.isArray(value) ? value.length > 0 : Boolean(value)),
    ),
    async (data) => {
      const restoreContext = activeTabContext.current;
      if (!restoreContext || restoreContext !== tabContextId) return;
      const pendingRaw = readSessionValue(uncertainStorageKey);
      const pendingMarker = parseUncertainRequest(pendingRaw);
      if (
        (pendingRaw && !pendingMarker) ||
        !shouldRestoreRegistrationDraft(
          pendingMarker,
          restoreContext,
          data.requestKey ?? "",
        )
      ) {
        setDraftReview(
          "This draft uses a different registration identity while another submission is unresolved. Resolve that submission before restoring this draft.",
        );
        throw new Error("SALE_REGISTRATION_CONTEXT_UNRESOLVED");
      }
      if (data.requestKey) {
        writeRegistrationRequestKey(requestStorageKey, data.requestKey);
      }
      setCustomerName(data.customerName);
      setCustomerAddress(data.customerAddress);
      setCustomerNic(data.customerNic);
      setCustomerMobile(data.customerMobile);
      setCustomerAdditionalMobile(data.customerAdditionalMobile);
      setBillNumber(data.billNumber);
      setSelectedCustomerId(data.selectedCustomerId);
      const lookupId = data.lookupCustomerId ?? data.selectedCustomerId;
      setSearchSelectedCustomer(
        lookupId ? { value: lookupId, label: data.customerName } : null,
      );
      setCustomerLookupQuery("");
      setCustomerArea(data.customerArea);
      setCustomerGuarantor(data.customerGuarantor);
      setSalesEmployeeId(data.salesEmployeeId);
      setDriverDecision(data.driverDecision);
      setVehicleId(data.vehicleId);
      setDriverRate(data.driverRate ?? currentDriverRate);
      setRestoredDriver({
        employee: data.salesEmployeeId,
        day: data.saleDate,
        decision: data.driverDecision,
        vehicle: data.vehicleId,
      });
      setSaleDate(data.saleDate);
      setFirstInstallmentDate(data.firstInstallmentDate);
      setAdvancePayment(data.advancePayment);
      setMonthlyInstallmentAmount(data.monthlyInstallmentAmount);
      setNotes(data.notes);
      customerIdentityRef.current = lookupId;
      setRecordVerified(false);
      setVerificationToken("");
      setProfileUpdateRequested(data.profileUpdateRequested);
      setCustomerEditAllowed(false);
      const [products, pendingProduct, identity] = await Promise.all([
        Promise.all(
          data.selectedItems.map((item) =>
            resolveSaleProduct(
              item.productId,
              undefined,
              false,
              item.productBrandId ?? undefined,
            ).catch(() => null),
          ),
        ),
        data.productInput?.product
          ? resolveSaleProduct(
              data.productInput.product.value,
              data.productInput.brand?.value,
              true,
            ).catch(() => null)
          : null,
        reviewDraftSaleIdentity(data.billNumber, lookupId).catch(() => null),
      ]);
      if (activeTabContext.current !== restoreContext) return;
      setProductInput(data.productInput ?? null);
      setRestoredInput({
        key: crypto.randomUUID(),
        initial: data.productInput
          ? { input: data.productInput, selection: pendingProduct }
          : undefined,
      });
      const conflicts = data.selectedItems.filter((item, index) => {
        const stock = products[index]?.stock;
        return (
          !stock ||
          stock.variantId !== item.productBrandId ||
          (stock.quantity !== null && stock.quantity < item.quantity)
        );
      });
      setSelectedItems(
        data.selectedItems.map((item, index) => ({
          ...item,
          categoryName: products[index]?.category?.label ?? null,
          stockQuantity: products[index]?.stock?.quantity ?? null,
          averageCost: products[index]?.stock?.averageCost,
        })),
      );
      const currentPriceDiffers = data.selectedItems.some((item, index) => {
        const price = products[index]?.stock?.price;
        return (
          price !== undefined &&
          parseMoneyToCents(price) !== parseMoneyToCents(item.unitPrice)
        );
      });
      const review = [
        "Verify the customer and bill again before registering this sale.",
      ];
      if (identity?.duplicateBill)
        review.push("The saved bill number is already registered.");
      if (identity?.customerMissing)
        review.push(
          "The saved customer is unavailable. Review the customer selection.",
        );
      if (
        data.salesEmployeeId &&
        !employees.some((employee) => employee.id === data.salesEmployeeId)
      ) {
        review.push(
          "The saved salesman is unavailable. Review the employee selection.",
        );
      }
      if (conflicts.length)
        review.push(
          `Review availability or stock for ${conflicts.map((item) => item.productName).join(", ")}.`,
        );
      if (currentPriceDiffers)
        review.push(
          "Current catalog prices differ. Your entered prices have been kept.",
        );
      setDraftReview(review.join(" "));
    },
    { skipRestoreOnReload: skipDraftRestoreOnReload },
  );
  const discardSaleForm = useMemo(
    () => async () => {
      requestVersion.current += 1;
      customerLookupVersion.current += 1;
      setCustomerName("");
      setCustomerAddress("");
      setCustomerNic("");
      setCustomerMobile("");
      setCustomerAdditionalMobile("");
      setBillNumber("");
      setRecordVerified(false);
      setNoMatchNotice(false);
      customerIdentityRef.current = null;
      setCheckingRecord(false);
      setCheckResult(null);
      setSelectedCustomerId(null);
      setSearchSelectedCustomer(null);
      setCustomerLookupQuery("");
      setCustomerLookupMatches([]);
      setCustomerLookupPendingQuery("");
      setCustomerLookupResultsQuery("");
      setCustomerLookupError(false);
      setVerificationToken("");
      setProfileUpdateRequested(false);
      setCustomerEditAllowed(false);
      setBillPreviewRequest(null);
      setConfirmingRecord(false);
      setCustomerArea("");
      setCustomerGuarantor("");
      setAdditionalDetailsPreference(null);
      setSalesEmployeeId("");
      setDriverDecision(undefined);
      setVehicleId("");
      setSaleDate("");
      setFirstInstallmentDate("");
      setSelectedItems([]);
      setAdvancePayment("");
      setMonthlyInstallmentAmount("");
      setNotes("");
      setProductInput(null);
      setRestoredInput(undefined);
      setRestoredDriver(undefined);
      setDraftReview("");
      setCheckFieldErrors({});
      setDriverRate(currentDriverRate);
      setAcknowledgedRateChange(undefined);
      await draft.discard();
    },
    [currentDriverRate, draft],
  );
  useUnsavedChanges(draft.dirty && !isPending, { onDiscard: discardSaleForm });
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
    const query = customerLookupNormalizedQuery;
    const version = ++customerLookupVersion.current;
    if (query.length < 2) return;
    const timer = setTimeout(() => {
      void searchSaleCustomers(query).then(
        (matches) => {
          if (customerLookupVersion.current !== version) return;
          setCustomerLookupMatches(matches);
          setCustomerLookupResultsQuery(query);
          setCustomerLookupPendingQuery("");
        },
        () => {
          if (customerLookupVersion.current !== version) return;
          setCustomerLookupMatches([]);
          setCustomerLookupResultsQuery(query);
          setCustomerLookupPendingQuery("");
          setCustomerLookupError(true);
        },
      );
    }, 120);
    return () => clearTimeout(timer);
  }, [customerLookupNormalizedQuery]);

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

  function invalidateCustomerEdit(query: string) {
    invalidateVerification();
    customerLookupVersion.current += 1;
    setSearchSelectedCustomer(null);
    setCustomerLookupQuery(query);
    const normalizedQuery = query.trim().replace(/\s+/g, " ");
    setCustomerLookupPendingQuery(
      normalizedQuery.length >= 2 ? normalizedQuery : "",
    );
    setCustomerLookupMatches([]);
    setCustomerLookupResultsQuery("");
    setCustomerLookupError(false);
  }

  async function handleCustomerSearchSelection(option: AppSearchOption | null) {
    if (!option) {
      customerIdentityRef.current = null;
      setBillNumber("");
      clearCheckFieldError("billNumber");
      setSearchSelectedCustomer(null);
      setCustomerLookupQuery("");
      customerLookupVersion.current += 1;
      setCustomerLookupError(false);
      setCustomerLookupResultsQuery("");
      invalidateVerification();
      setCustomerName("");
      setCustomerAddress("");
      setCustomerNic("");
      setCustomerMobile("");
      setCustomerAdditionalMobile("");
      setCustomerLookupPendingQuery("");
      setCustomerLookupMatches([]);
      return;
    }
    const sameCustomer = customerIdentityRef.current === option.value;
    if (!sameCustomer) {
      setBillNumber("");
      clearCheckFieldError("billNumber");
    }
    invalidateVerification();
    customerLookupVersion.current += 1;
    const version = requestVersion.current;
    setSearchSelectedCustomer(option);
    setCustomerLookupQuery("");
    setCustomerLookupPendingQuery("");
    setCustomerLookupMatches([]);
    setCustomerLookupResultsQuery("");
    setCustomerLookupError(false);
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
      customerIdentityRef.current = option.value;
      setCheckFieldErrors({});
    } catch {
      if (version === requestVersion.current) {
        setSearchSelectedCustomer(null);
        notify.error("Customer lookup failed", {
          description: "Search again to load this customer.",
        });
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
      if (
        customerIdentityRef.current &&
        customerIdentityRef.current !== choice.customerId
      ) {
        setBillNumber("");
        clearCheckFieldError("billNumber");
      }
      setSelectedCustomerId(choice.customerId);
      setProfileUpdateRequested(choice.updateCustomerProfile);
      customerIdentityRef.current = choice.customerId;
      setCustomerEditAllowed(choice.updateCustomerProfile);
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

  function openCustomerBillPreview(
    event: React.MouseEvent<HTMLButtonElement>,
    match: SaleCustomerSearchOption,
    bill: SaleCustomerSearchOption["bills"][number],
  ) {
    billPreviewTriggerRef.current = event.currentTarget;
    setBillPreviewRequest({
      customerId: match.value,
      customerName: match.fullName,
      saleId: bill.id,
      billNumber: bill.billNumber,
    });
  }

  function closeCustomerBillPreview() {
    setBillPreviewRequest(null);
    requestAnimationFrame(() => billPreviewTriggerRef.current?.focus());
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
    setSelectedItems((current) => current.filter((item) => item.key !== key));
  }

  function handleUpdateItem(
    key: string,
    changes: Partial<Pick<SaleDraftItem, "quantity" | "unitPrice">>,
  ) {
    setSelectedItems((current) =>
      current.map((item) =>
        item.key === key ? { ...item, ...changes } : item,
      ),
    );
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current || !canSubmit || requestContextDecision !== "ALLOW")
      return;
    if (!salesEmployeeId) {
      setShowEmployeeError(true);
      document.getElementById("salesEmployeeId")?.focus();
      return;
    }
    const formData = new FormData(event.currentTarget);
    if (!registrationRequestKey) return;
    formData.set("registrationRequestKey", registrationRequestKey);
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
    setPreparingSubmission(true);
    const captured = {
      contextId: tabContextId,
      requestKey: registrationRequestKey,
      fingerprintText: currentContextFingerprint,
    };
    actionContextRef.current = {
      contextId: captured.contextId,
      requestKey: captured.requestKey,
    };
    try {
      const ref = await draft.prepareSubmission();
      if (ref === false) {
        submitting.current = false;
        setPreparingSubmission(false);
        return;
      }
      const current = activeRegistrationContextRef.current;
      const currentRaw = readSessionValue(uncertainStorageKey);
      const currentMarker = parseUncertainRequest(currentRaw);
      const currentAllowed = validateRegistrationDispatch({
        captured,
        current,
        contextOwnership: ownershipRef.current,
        requestOwnership: requestOwnershipRef.current,
        marker: currentMarker,
        fingerprint:
          currentMarker && fingerprintMatches
            ? currentMarker.fingerprint
            : currentContextFingerprint,
        draftContext: {
          draftId: ref?.id ?? null,
          draftVersion: ref?.version ?? null,
        },
      });
      if (
        (currentRaw && !currentMarker) ||
        registrationStatusRef.current ||
        captured.fingerprintText !== activeSubmissionFingerprintRef.current ||
        !currentAllowed
      ) {
        submitting.current = false;
        setPreparingSubmission(false);
        return;
      }
      if (ref) {
        formData.set("draftId", ref.id);
        formData.set("draftVersion", String(ref.version));
      }
      const fingerprint = await saleRegistrationFingerprint(
        JSON.parse(captured.fingerprintText) as unknown,
      );
      const beforeDispatch = activeRegistrationContextRef.current;
      const markerRawBeforeDispatch = readSessionValue(uncertainStorageKey);
      const markerBeforeDispatch = parseUncertainRequest(
        markerRawBeforeDispatch,
      );
      const dispatchAllowed = validateRegistrationDispatch({
        captured,
        current: beforeDispatch,
        contextOwnership: ownershipRef.current,
        requestOwnership: requestOwnershipRef.current,
        marker: markerBeforeDispatch,
        fingerprint,
        draftContext: {
          draftId: ref?.id ?? null,
          draftVersion: ref?.version ?? null,
        },
      });
      if (
        (markerRawBeforeDispatch && !markerBeforeDispatch) ||
        registrationStatusRef.current ||
        captured.fingerprintText !== activeSubmissionFingerprintRef.current ||
        !dispatchAllowed
      ) {
        submitting.current = false;
        setPreparingSubmission(false);
        return;
      }
      const submittedContext = {
        contextId: captured.contextId,
        key: captured.requestKey,
        fingerprint,
        draftId: ref?.id ?? null,
        draftVersion: ref?.version ?? null,
      };
      if (
        registrationOwnershipStatus(
          ownershipRef.current,
          requestOwnershipRef.current,
          captured,
        ) !== "READY" ||
        registrationStatusRef.current ||
        !isCurrentRegistrationResponse(
          captured,
          activeRegistrationContextRef.current,
        ) ||
        captured.fingerprintText !== activeSubmissionFingerprintRef.current
      ) {
        submitting.current = false;
        setPreparingSubmission(false);
        return;
      }
      writeSessionValue(uncertainStorageKey, JSON.stringify(submittedContext));
      startTransition(() => formAction(formData));
    } catch {
      submitting.current = false;
      setPreparingSubmission(false);
      notify.error("Sale submission could not be prepared", {
        description:
          "Your request identity is preserved. Review the current draft and retry.",
      });
    }
  }

  const eligibleEmployees = employees.filter(
    (employee) =>
      employee.currentEligible || Boolean(saleDate && saleDate < today),
  );
  const canSubmit =
    !isPending &&
    !preparingSubmission &&
    !draft.loading &&
    !registrationStatus &&
    requestContextDecision === "ALLOW" &&
    Boolean(registrationRequestKey) &&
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
  const canStartNewRegistration = Boolean(
    registrationStatus &&
    coordinationStatus === "READY" &&
    (!uncertainRaw ||
      (uncertainRequest?.contextId === tabContextId &&
        uncertainRequest.key === registrationRequestKey)),
  );
  const discardAndLeave = async () => {
    setCancelConfirmationOpen(false);
    await discardSaleForm();
    window.history.back();
  };

  return (
    <form onSubmit={handleSubmit} autoComplete="off" className="space-y-4">
      <ConfirmationDialog
        open={cancelConfirmationOpen}
        title="Discard this sale?"
        description="Your unsaved changes will be lost."
        cancelLabel="Continue Editing"
        confirmLabel="Discard Sale"
        onCancel={() => setCancelConfirmationOpen(false)}
        onConfirm={() => void discardAndLeave()}
      />
      <DriverRateReview
        change={driverChange}
        onAccept={(amount) => {
          setDriverRate(amount);
          setAcknowledgedRateChange(driverChange);
        }}
        onCancel={() => setAcknowledgedRateChange(driverChange)}
      />
      <DraftStatus draft={draft} />
      {registrationStatus && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-emerald-300 bg-emerald-50 p-3 text-sm text-emerald-950"
        >
          <span>
            {registrationStatus === "DELETED"
              ? "A previous submission with this request identity completed and its sale was later deleted. It will not be recreated."
              : "A previous submission with this request identity has already completed. It will not create another sale."}
          </span>
          {canStartNewRegistration && (
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                const nextContext = crypto.randomUUID();
                const next = crypto.randomUUID();
                writeSessionValue(tabContextSessionKey, nextContext);
                writeRegistrationRequestKey(
                  `sale-registration-request:${actorId}:${nextContext}`,
                  next,
                );
                writeSessionValue(uncertainStorageKey, null);
                setRegistrationStatus(null);
              }}
            >
              Start a new sale
            </Button>
          )}
        </div>
      )}
      {coordinationStatus === "INITIALIZING" && !uncertainRaw && (
        <p role="status" className="text-xs text-muted-foreground">
          Preparing registration ownership…
        </p>
      )}
      {coordinationStatus === "DUPLICATE" && !uncertainRaw && (
        <section
          role="alert"
          className="flex flex-col gap-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-amber-950 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="min-w-0">
            <h2 className="text-sm font-semibold">Sale form already open</h2>
            <p className="mt-0.5 text-sm">
              This registration is active in another tab. Continue there or
              start a separate sale.
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={retryRegistrationOwnership}
            >
              Try again
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={startIndependentSaleContext}
            >
              Start new sale
            </Button>
          </div>
        </section>
      )}
      {(coordinationStatus === "UNAVAILABLE" ||
        coordinationStatus === "LOST") &&
        !uncertainRaw && (
          <div
            role="status"
            className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950"
          >
            <span>
              {coordinationStatus === "UNAVAILABLE"
                ? "This browser cannot confirm registration ownership. Sale submission is unavailable."
                : "Registration ownership was lost. Check ownership again before continuing."}
            </span>
            {coordinationStatus === "LOST" && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={retryRegistrationOwnership}
              >
                Try again
              </Button>
            )}
          </div>
        )}
      {(uncertainRaw || uncertainRequest) && (
        <p
          role="status"
          className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950"
        >
          {!uncertainRequest
            ? "Registration identity state could not be read safely. Submission is blocked."
            : uncertainRequest.contextId !== tabContextId ||
                uncertainRequest.key !== registrationRequestKey
              ? "Another registration request is unresolved in this context. Resolve it before restoring a different draft or submitting another sale."
              : !fingerprintMatches
                ? "The prior submission outcome is unresolved and these sale details changed. Restore the original draft or resolve the prior request before registering different details."
                : "A prior submission may still be processing. Retry with these same details to safely resolve the result."}
        </p>
      )}
      {draftReview && (
        <p className="text-sm text-muted-foreground" role="status">
          {draftReview}
        </p>
      )}
      <fieldset
        disabled={isPending || preparingSubmission || draft.loading}
        className="m-0 flex min-w-0 flex-col gap-4 border-0 p-0"
      >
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
        {billPreviewRequest && (
          <SaleCustomerBillDetailsDialog
            key={`${billPreviewRequest.customerId}:${billPreviewRequest.saleId}`}
            request={billPreviewRequest}
            onClose={closeCustomerBillPreview}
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
          <div className="flex min-w-0 flex-col gap-4">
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
                  <FormField
                    label="Find Existing Customer"
                    htmlFor="find-existing-customer"
                    description="Search by name, NIC, either mobile number, previous bill number, or address. Selecting a match fills identity details; verify the record before continuing."
                  >
                    <SaleCustomerSearch
                      value={searchSelectedCustomer}
                      onChange={(option) =>
                        void handleCustomerSearchSelection(option)
                      }
                      disabled={checkingRecord || confirmingRecord || isPending}
                    />
                  </FormField>
                  {!recordVerified && searchSelectedCustomer && (
                    <div
                      className="flex flex-wrap items-center justify-between gap-2 text-sm"
                      role="status"
                    >
                      <span className="font-medium text-primary">
                        Existing customer selected. Verify the record before
                        adding sale details.
                      </span>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => void handleCustomerSearchSelection(null)}
                      >
                        Change Customer
                      </Button>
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
                      onChange={(event) => {
                        const normalizedName = capitalizeNameWords(
                          event.target.value,
                        );
                        invalidateCustomerEdit(normalizedName);
                        clearCheckFieldError("fullName");
                        setCustomerName(normalizedName);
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
                        invalidateCustomerEdit(event.target.value);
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
                        invalidateCustomerEdit(
                          event.target.value.replace(/\D/g, "").slice(0, 12),
                        );
                        clearCheckFieldError("nic");
                        setCustomerNic(
                          event.target.value.replace(/\D/g, "").slice(0, 12),
                        );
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
                        invalidateCustomerEdit(
                          event.target.value.replace(/\D/g, ""),
                        );
                        clearCheckFieldError("mobile");
                        setCustomerMobile(
                          event.target.value.replace(/\D/g, ""),
                        );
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
                        invalidateCustomerEdit(
                          event.target.value.replace(/\D/g, "").slice(0, 15),
                        );
                        clearCheckFieldError("additionalMobile");
                        setCustomerAdditionalMobile(
                          event.target.value.replace(/\D/g, "").slice(0, 15),
                        );
                      }}
                    />
                  </FormField>
                </div>
                {!recordVerified &&
                  customerLookupNormalizedQuery.length >= 2 &&
                  !searchSelectedCustomer && (
                    <div
                      className="rounded-lg border bg-background p-2"
                      aria-live="polite"
                    >
                      {customerLookupPendingQuery ===
                      customerLookupNormalizedQuery ? (
                        <p
                          className="px-2 py-1.5 text-xs text-muted-foreground"
                          role="status"
                        >
                          Searching existing customers…
                        </p>
                      ) : customerLookupError &&
                        customerLookupResultsQuery ===
                          customerLookupNormalizedQuery ? (
                        <p
                          className="px-2 py-1.5 text-xs text-destructive"
                          role="alert"
                        >
                          Customer search failed. Check the customer record or
                          try again.
                        </p>
                      ) : customerLookupResultsQuery ===
                          customerLookupNormalizedQuery &&
                        customerLookupMatches.length ? (
                        <div className="rounded-md border border-emerald-300 bg-emerald-50/70 p-2.5 dark:border-emerald-800 dark:bg-emerald-950/25">
                          <p className="mb-2 text-xs font-semibold text-emerald-900 dark:text-emerald-200">
                            Possible existing customers
                          </p>
                          <ul
                            className="space-y-2"
                            aria-label="Existing customer suggestions"
                          >
                            {customerLookupMatches.slice(0, 5).map((option) => (
                              <li
                                key={option.value}
                                className="min-w-0 rounded-md border border-emerald-200 bg-white/80 p-2 dark:border-emerald-900 dark:bg-background/70"
                              >
                                <button
                                  type="button"
                                  className="block w-full min-w-0 rounded text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600"
                                  aria-label={`Select customer ${option.fullName}`}
                                  onClick={() =>
                                    void handleCustomerSearchSelection(option)
                                  }
                                >
                                  <span className="block break-words text-sm font-semibold text-emerald-950 dark:text-emerald-100">
                                    {option.fullName}
                                  </span>
                                  <span className="mt-0.5 block break-words text-xs text-emerald-900/80 dark:text-emerald-200/80">
                                    NIC: {option.nic} · Mobile: {option.mobile}
                                  </span>
                                </button>
                                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                                  <span className="text-[11px] font-medium text-emerald-900/80 dark:text-emerald-200/80">
                                    Bills
                                  </span>
                                  {option.bills.length ? (
                                    option.bills.map((bill) => (
                                      <Button
                                        key={bill.id}
                                        type="button"
                                        size="sm"
                                        variant="outline"
                                        className="min-h-7 border-emerald-300 px-2 text-xs text-emerald-900 hover:bg-emerald-100 dark:border-emerald-800 dark:text-emerald-200 dark:hover:bg-emerald-950"
                                        aria-label={`View bill ${bill.billNumber} for ${option.fullName}`}
                                        onClick={(event) =>
                                          openCustomerBillPreview(
                                            event,
                                            option,
                                            bill,
                                          )
                                        }
                                      >
                                        {bill.billNumber}
                                      </Button>
                                    ))
                                  ) : (
                                    <span className="text-xs text-emerald-900/75 dark:text-emerald-200/75">
                                      No previous bills
                                    </span>
                                  )}
                                  {option.billCount > option.bills.length && (
                                    <span className="text-[11px] text-muted-foreground">
                                      +{option.billCount - option.bills.length}{" "}
                                      older
                                    </span>
                                  )}
                                </div>
                              </li>
                            ))}
                          </ul>
                        </div>
                      ) : customerLookupResultsQuery ===
                        customerLookupNormalizedQuery ? (
                        <p
                          className="px-2 py-1.5 text-xs text-muted-foreground"
                          role="status"
                        >
                          No matching customer found. You can continue with a
                          new customer.
                        </p>
                      ) : null}
                    </div>
                  )}
                <div
                  className={`flex flex-col gap-3 rounded-lg border p-3 sm:flex-row sm:items-center sm:justify-between ${noMatchNotice || recordVerified ? "border-emerald-200 bg-emerald-50/80 dark:border-emerald-900 dark:bg-emerald-950/25" : "border-border/60 bg-muted/15"}`}
                >
                  <div className="flex min-w-0 items-start gap-2">
                    <CheckCircle2
                      className={`mt-0.5 size-4 shrink-0 ${noMatchNotice || recordVerified ? "text-emerald-700 dark:text-emerald-300" : "text-muted-foreground"}`}
                      aria-hidden="true"
                    />
                    <p
                      role={
                        noMatchNotice || recordVerified ? "status" : undefined
                      }
                      className={`text-sm leading-5 ${noMatchNotice || recordVerified ? "text-emerald-800 dark:text-emerald-200" : "text-muted-foreground"}`}
                    >
                      {checkingRecord
                        ? "Checking customer records…"
                        : recordVerified
                          ? "Customer record verified. You may recheck before registering the sale."
                          : noMatchNotice
                            ? "No matching customer records found. You can continue with a new sale."
                            : "Check the customer record before adding sale details."}
                    </p>
                  </div>
                  <Button
                    type="button"
                    disabled={checkingRecord || isPending}
                    variant={
                      noMatchNotice || recordVerified ? "default" : "outline"
                    }
                    className={`shrink-0 gap-2 ${noMatchNotice || recordVerified ? "bg-emerald-600 font-semibold text-white hover:bg-emerald-700 dark:bg-emerald-600 dark:hover:bg-emerald-500" : ""}`}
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

            <fieldset
              disabled={!recordVerified}
              className="m-0 flex min-w-0 flex-col gap-4 border-0 p-0"
              aria-label="Sale details"
            >
              {/* Product selection */}
              <Card className="border-border/70 shadow-sm">
                <CardContent className="space-y-4 px-4 py-3 sm:px-5 sm:py-3.5">
                  <FormSectionTitle
                    icon={ShoppingBag}
                    title="Products"
                    description="Choose products, set quantities and selling prices."
                  />
                  <SaleProductEntry
                    key={restoredInput?.key}
                    items={selectedItems}
                    pending={isPending || checkingRecord || confirmingRecord}
                    verified={recordVerified}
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
                    <section
                      aria-label="Selected products"
                      className="overflow-hidden rounded-lg border border-border/70"
                    >
                      <div className="hidden grid-cols-[minmax(0,1.6fr)_minmax(96px,0.7fr)_minmax(150px,0.85fr)_minmax(120px,0.8fr)_40px] items-center gap-3 border-b border-border/70 bg-muted/40 px-3 py-2.5 text-xs font-semibold text-muted-foreground lg:grid">
                        <span>Product</span>
                        <span>Quantity</span>
                        <span>Unit price (LKR)</span>
                        <span className="text-right">Subtotal (LKR)</span>
                        <span className="sr-only">Actions</span>
                      </div>
                      <div className="space-y-3 bg-muted/15 p-3 lg:space-y-0 lg:divide-y lg:divide-border/60 lg:bg-background lg:p-0">
                        {selectedItems.map((item) => {
                          const stockConflict =
                            item.stockQuantity !== null &&
                            item.quantity > item.stockQuantity;
                          const allRecordedStockAllocated =
                            item.stockQuantity !== null &&
                            item.stockQuantity > 0 &&
                            item.quantity === item.stockQuantity;
                          return (
                            <article
                              key={item.key}
                              className="grid min-w-0 grid-cols-2 gap-x-3 gap-y-3 rounded-lg border border-border/70 bg-background p-3 sm:grid-cols-[minmax(0,1fr)_minmax(130px,0.8fr)] lg:grid-cols-[minmax(0,1.6fr)_minmax(96px,0.7fr)_minmax(150px,0.85fr)_minmax(120px,0.8fr)_40px] lg:items-center lg:gap-3 lg:rounded-none lg:border-0 lg:px-3 lg:py-3"
                            >
                              <div className="col-span-2 min-w-0 sm:col-span-2 lg:col-span-1">
                                <p className="wrap-anywhere text-sm font-semibold leading-5">
                                  {item.productName}
                                </p>
                                <p className="mt-1 wrap-anywhere text-xs leading-5 text-muted-foreground">
                                  {item.brandName || "Standard product"}
                                </p>
                                {stockConflict && (
                                  <p className="mt-1 text-sm font-medium text-destructive">
                                    Stock conflict: {item.quantity} selected,
                                    but only {item.stockQuantity} available.
                                  </p>
                                )}
                                {allRecordedStockAllocated && (
                                  <p className="mt-1 text-sm text-amber-700 dark:text-amber-300">
                                    All recorded stock is allocated to this
                                    sale.
                                  </p>
                                )}
                              </div>

                              <div className="min-w-0">
                                <Label
                                  htmlFor={`quantity-${item.key}`}
                                  className="mb-1 block text-xs text-muted-foreground lg:sr-only"
                                >
                                  Quantity
                                </Label>
                                <NumericStepperInput
                                  id={`quantity-${item.key}`}
                                  minValue="1"
                                  maxValue={String(
                                    Math.min(
                                      item.stockQuantity ?? 10_000,
                                      10_000,
                                    ),
                                  )}
                                  precision={0}
                                  stepAmount={1}
                                  decreaseLabel={`Decrease quantity for ${item.productName}`}
                                  increaseLabel={`Increase quantity for ${item.productName}`}
                                  value={String(item.quantity)}
                                  className="px-1.5 text-center tabular-nums"
                                  disabled={isPending}
                                  aria-invalid={stockConflict}
                                  aria-describedby={
                                    stockConflict
                                      ? `${item.key}-stock-warning`
                                      : undefined
                                  }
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
                                {stockConflict && (
                                  <p
                                    id={`${item.key}-stock-warning`}
                                    className="mt-1 text-sm text-destructive"
                                    role="alert"
                                  >
                                    {item.stockQuantity === 0
                                      ? "No units are currently available. Remove this line."
                                      : `Reduce to ${item.stockQuantity} or fewer.`}
                                  </p>
                                )}
                              </div>

                              <div className="min-w-0">
                                <Label
                                  htmlFor={`price-${item.key}`}
                                  className="mb-1 block text-xs text-muted-foreground lg:sr-only"
                                >
                                  Unit price (LKR)
                                </Label>
                                <NumericStepperInput
                                  id={`price-${item.key}`}
                                  minValue="0.01"
                                  maxValue="9999999999.99"
                                  precision={2}
                                  stepAmount={50}
                                  decreaseLabel={`Decrease unit price for ${item.productName} by LKR 50`}
                                  increaseLabel={`Increase unit price for ${item.productName} by LKR 50`}
                                  aria-describedby={
                                    [
                                      moneyInput(item.unitPrice) <= 0
                                        ? `${item.key}-price-warning`
                                        : "",
                                      item.averageCost &&
                                      moneyInput(item.unitPrice) <
                                        Number(item.averageCost)
                                        ? `${item.key}-cost-warning`
                                        : "",
                                    ]
                                      .filter(Boolean)
                                      .join(" ") || undefined
                                  }
                                  value={item.unitPrice}
                                  className="px-1.5 text-center tabular-nums"
                                  disabled={isPending}
                                  aria-invalid={moneyInput(item.unitPrice) <= 0}
                                  onValueChange={(unitPrice) =>
                                    handleUpdateItem(item.key, { unitPrice })
                                  }
                                />
                                {moneyInput(item.unitPrice) <= 0 && (
                                  <p
                                    id={`${item.key}-price-warning`}
                                    className="mt-1 text-sm text-destructive"
                                    role="alert"
                                  >
                                    Enter a unit price greater than zero.
                                  </p>
                                )}
                                {item.averageCost &&
                                  moneyInput(item.unitPrice) <
                                    Number(item.averageCost) && (
                                    <p
                                      id={`${item.key}-cost-warning`}
                                      className="mt-1 text-sm text-amber-700 dark:text-amber-300"
                                    >
                                      Below average cost
                                    </p>
                                  )}
                              </div>

                              <div className="flex min-w-0 items-center justify-between border-t border-border/60 pt-2 sm:col-span-2 lg:col-span-1 lg:justify-end lg:border-0 lg:pt-0">
                                <span className="text-xs font-medium text-muted-foreground lg:hidden">
                                  Subtotal
                                </span>
                                <span className="text-base font-semibold tabular-nums lg:text-sm">
                                  {formatLKR(
                                    moneyInput(item.unitPrice) * item.quantity,
                                  )}
                                </span>
                              </div>

                              <div className="flex justify-end sm:col-span-2 lg:col-span-1">
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon"
                                  className="size-10 text-destructive hover:bg-destructive/10 hover:text-destructive"
                                  disabled={isPending}
                                  onClick={() => handleRemoveProduct(item.key)}
                                  aria-label={`Remove ${item.productName}`}
                                >
                                  <Trash2 className="size-4" />
                                </Button>
                              </div>
                            </article>
                          );
                        })}
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 bg-muted/30 px-3 py-2.5 text-sm">
                        <span className="text-muted-foreground">
                          {totalProductQuantity} Total Units
                        </span>
                        <span className="font-semibold tabular-nums">
                          Products Total: {formatLKR(calculations.total)}
                        </span>
                      </div>
                    </section>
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

                  <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                    <FormField
                      label="Advance Payment (LKR)"
                      htmlFor="advancePayment"
                      required
                      error={
                        calculations.advance > calculations.total
                          ? "Advance payment cannot exceed the sale value."
                          : undefined
                      }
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
                        disabled={isPending}
                        aria-invalid={calculations.advance > calculations.total}
                      />
                    </FormField>

                    <FormField
                      label="Monthly Installment (LKR)"
                      htmlFor="monthlyInstallmentAmount"
                      required={calculations.balance > 0}
                      error={
                        calculations.balance > 0 &&
                        calculations.installmentCount === 0
                          ? "Enter a positive amount for the remaining balance."
                          : calculations.installmentCount > 1200
                            ? "This plan exceeds 1,200 installments. Increase the monthly amount."
                            : undefined
                      }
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
                        disabled={isPending || calculations.balance === 0}
                        required={calculations.balance > 0}
                        aria-invalid={
                          calculations.balance > 0 &&
                          (calculations.installmentCount === 0 ||
                            calculations.installmentCount > 1200)
                        }
                      />
                    </FormField>

                    <FormField
                      label="First Installment Date"
                      htmlFor="firstInstallmentDate"
                      required={calculations.balance > 0}
                      error={
                        calculations.balance > 0 && !firstInstallmentDate
                          ? "Choose the first installment date."
                          : !calculations.installmentDatesValid
                            ? "First installment date cannot be earlier than the sale date."
                            : undefined
                      }
                    >
                      <AppDatePicker
                        id="firstInstallmentDate"
                        allowTyping
                        name="firstInstallmentDate"
                        value={firstInstallmentDate}
                        onChange={setFirstInstallmentDate}
                        placeholder="Select first installment date"
                        disabled={isPending || calculations.balance === 0}
                        aria-invalid={
                          calculations.balance > 0 &&
                          (!firstInstallmentDate ||
                            !calculations.installmentDatesValid)
                        }
                      />
                    </FormField>
                  </div>

                  <div className="rounded-lg border border-border/60 bg-muted/20 px-3.5 py-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <CalendarDays className="size-4 text-muted-foreground" />
                        <span className="text-xs font-semibold">
                          Installment Schedule Preview
                        </span>
                      </div>
                      {calculations.total === 0 ? (
                        <span className="text-xs text-muted-foreground">
                          Add products to preview
                        </span>
                      ) : calculations.balance === 0 ? (
                        <span className="text-xs font-medium text-emerald-600 dark:text-emerald-400">
                          Paid in full at registration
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
                        <div className="mt-3 grid gap-3 border-t border-border/60 pt-3 sm:grid-cols-2 xl:grid-cols-4">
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
                                Regular installment
                              </p>
                              <p className="mt-0.5 text-sm font-semibold tabular-nums">
                                {formatLKR(
                                  moneyInput(monthlyInstallmentAmount),
                                )}
                              </p>
                              <p className="text-[11px] text-muted-foreground">
                                × {calculations.regularInstallmentCount}{" "}
                                payments
                              </p>
                            </div>
                          )}

                          {calculations.finalInstallment !==
                            moneyInput(monthlyInstallmentAmount) && (
                            <div>
                              <p className="text-[11px] text-muted-foreground">
                                Final installment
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
                    {calculations.total > 0 && calculations.balance === 0 && (
                      <p className="mt-3 border-t border-border/60 pt-3 text-sm text-muted-foreground">
                        No installment amount or date is needed for a sale paid
                        in full at registration.
                      </p>
                    )}
                  </div>
                </CardContent>
              </Card>
            </fieldset>

            {/* Sale and collection details */}
            <Card className="border-border/70 shadow-sm">
              <CardContent className="grid gap-4 px-4 py-3 sm:px-5 sm:py-3.5">
                <FormSectionTitle
                  icon={ReceiptText}
                  title="Sale & Collection Details"
                  description="Sale date, salesperson and collection information."
                />

                <fieldset
                  disabled={!recordVerified}
                  className="m-0 flex min-w-0 flex-col gap-4 border-0 p-0"
                  aria-label="Sale and collection details"
                >
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    <FormField label="Sale date" htmlFor="saleDate" required>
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
                        placeholder="Select sale date"
                        disabled={isPending}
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
                        onValueChange={(value) => {
                          setSalesEmployeeId(value);
                          setRestoredDriver(undefined);
                        }}
                        placeholder="Select employee"
                        className="data-[size=default]:h-9"
                        options={eligibleEmployees.map((employee) => ({
                          value: employee.id,
                          label: employee.fullName,
                        }))}
                        disabled={isPending || eligibleEmployees.length === 0}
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
                    </FormField>

                    <FormField label="Collection Area" htmlFor="area">
                      <CollectionAreaSelect
                        id="area"
                        value={customerArea}
                        onChange={(value) => {
                          const nextArea = value.slice(0, 150);
                          setCustomerArea(nextArea);
                        }}
                        disabled={isPending}
                      />
                    </FormField>
                  </div>

                  {salesEmployeeId && (
                    <div className="grid items-start gap-3 lg:grid-cols-2">
                      <p className="text-xs text-muted-foreground sm:col-span-2">
                        Vehicle selection does not assign driver duty or
                        commission.
                      </p>
                      <div className="min-w-0">
                        <p
                          data-testid="driver-duty-heading"
                          className="mb-1 block text-xs font-medium"
                        >
                          Driver Duty
                        </p>
                        <label
                          htmlFor="driver-duty"
                          className="flex h-9 w-full items-center gap-2 rounded-md border border-input px-3 text-sm"
                        >
                          <input
                            id="driver-duty"
                            type="checkbox"
                            className="size-4 shrink-0 accent-primary cursor-pointer"
                            checked={
                              driverDecision === "assign" ||
                              driverDecision === "suggested"
                            }
                            disabled={!saleDate || isPending}
                            onChange={(event) =>
                              setDriverDecision(
                                event.target.checked ? "assign" : undefined,
                              )
                            }
                          />
                          <span className="min-w-0 flex-1 whitespace-normal leading-5">
                            Assign Driver duty for this date
                          </span>
                        </label>
                        {(driverDecision === "assign" ||
                          driverDecision === "suggested") && (
                          <p className="mt-1 text-xs font-medium tabular-nums">
                            Driver duty earning: LKR {driverRate}
                          </p>
                        )}
                      </div>
                      <div className="min-w-0">
                        <VehicleDriverSelector
                          employeeId={salesEmployeeId}
                          day={saleDate}
                          value={vehicleId}
                          restoredId={matchingDriver?.vehicle}
                          onChange={setVehicleId}
                          disabled={isPending}
                        />
                      </div>
                    </div>
                  )}
                </fieldset>

                <fieldset
                  disabled={!recordVerified && !customerEditAllowed}
                  className="m-0 min-w-0 border-0 p-0"
                  aria-label="Verified customer details"
                >
                  <details
                    open={additionalDetailsOpen}
                    onToggle={(event) =>
                      setAdditionalDetailsPreference(event.currentTarget.open)
                    }
                    className="rounded-lg border border-border/70 px-3 py-2.5"
                  >
                    <summary className="cursor-pointer text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                      Additional details{" "}
                      <span className="ml-1 text-xs font-normal text-muted-foreground">
                        (guarantor and collection notes)
                      </span>
                    </summary>
                    <div className="mt-3 grid gap-3 sm:grid-cols-2">
                      <FormField
                        label="Guarantor details"
                        htmlFor="guarantorDetails"
                      >
                        <AppTextarea
                          id="guarantorDetails"
                          value={customerGuarantor}
                          onChange={(event) => {
                            setCustomerGuarantor(event.target.value);
                          }}
                          name="guarantorDetails"
                          rows={2}
                          maxLength={2000}
                          placeholder="Name, mobile number and address (optional)"
                          disabled={!recordVerified && !customerEditAllowed}
                        />
                      </FormField>
                      <FormField
                        label="Collection directions and notes"
                        htmlFor="notes"
                      >
                        <AppTextarea
                          id="notes"
                          name="notes"
                          value={notes}
                          onChange={(event) => setNotes(event.target.value)}
                          rows={2}
                          maxLength={2000}
                          placeholder="Optional directions or useful notes for the collection team"
                          disabled={isPending}
                        />
                      </FormField>
                    </div>
                  </details>
                </fieldset>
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

              <CardContent className="space-y-3 px-3 py-3 sm:px-4 sm:py-3.5">
                <div className="space-y-2.5">
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <p className="text-xs font-medium text-muted-foreground">
                        Products ({selectedItems.length} lines)
                      </p>
                      <p className="text-[11px] text-muted-foreground">
                        {totalProductQuantity} units total
                      </p>
                    </div>

                    {selectedItems.length === 0 && (
                      <p className="text-sm text-muted-foreground">
                        No products selected yet.
                      </p>
                    )}
                    {selectedItems.map((item) => (
                      <div
                        key={item.key}
                        className="hidden items-start justify-between gap-3 text-xs sm:flex"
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
                      label="Total sale value"
                      value={formatLKR(calculations.total)}
                    />
                  </div>
                  <SummaryRow
                    label="Advance payment"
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

                {calculations.total > 0 && calculations.balance === 0 && (
                  <p className="rounded-lg bg-emerald-500/10 px-3 py-2 text-sm font-medium text-emerald-700 dark:text-emerald-300">
                    Paid in full at registration
                  </p>
                )}

                {calculations.balance > 0 &&
                  calculations.installmentCount > 0 && (
                    <div className="grid grid-cols-2 gap-2">
                      {calculations.regularInstallmentCount > 0 && (
                        <div className="rounded-lg border border-border/60 bg-muted/30 px-3 py-2">
                          <p className="text-[10px] font-medium text-muted-foreground">
                            Monthly installment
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
                            Final installment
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
                    onClick={() => setCancelConfirmationOpen(true)}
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
