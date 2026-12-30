"use client";

import { useMemo, useRef, useState } from "react";
import { Dialog } from "@base-ui/react/dialog";
import {
  AlertTriangle,
  CheckCircle2,
  History,
  ShieldCheck,
  UserRound,
  UsersRound,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { notify } from "@/lib/notify";
import type {
  CustomerRecordCheckResult,
  CustomerRecordDetails,
  RecentSaleDetails,
} from "../actions";
import { requestSaleDetails } from "./sale-details-request";
import { DetailsContent } from "./recent-sales-table";

export type RecordChoice = {
  customerId: string | null;
  details: CustomerRecordDetails | null;
  updateCustomerProfile: boolean;
  adminPassword?: string;
};

type Props = {
  result: CustomerRecordCheckResult;
  enteredDetails: CustomerRecordDetails;
  onChoose: (
    choice: RecordChoice,
  ) => Promise<{ success: boolean; error?: string }>;
  onClose: () => void;
};

const comparisonFields: Array<{
  key: keyof CustomerRecordDetails;
  label: string;
}> = [
  { key: "fullName", label: "Customer name" },
  { key: "nic", label: "NIC" },
  { key: "mobile", label: "Primary mobile" },
  { key: "additionalMobile", label: "Additional mobile" },
  { key: "address", label: "Address" },
  { key: "area", label: "Collection area" },
  { key: "guarantorDetails", label: "Guarantor details" },
];

function displayValue(value: string | null | undefined) {
  return value?.trim() || "Not provided";
}

function matchReason(reason: string) {
  const historical = reason.startsWith("Historical");
  const similar =
    reason.endsWith("customer name") || reason.endsWith("address");
  const field = reason.endsWith("NIC")
    ? "NIC"
    : reason.endsWith("primary mobile")
      ? "Mobile"
      : reason.endsWith("additional mobile")
        ? "Additional mobile"
        : reason.endsWith("customer name")
          ? "Name"
          : reason.endsWith("address")
            ? "Address"
            : reason;
  return {
    historical,
    similar,
    field,
    label: `${field} · ${similar ? "similar" : "exact"}`,
  };
}

const saleStatusLabels: Record<string, string> = {
  ACTIVE: "Active",
  PAID: "Paid",
  CANCELLED: "Cancelled",
  WRITTEN_OFF: "Written Off",
};

function formatSaleDate(value: string) {
  return new Intl.DateTimeFormat("en-LK", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Colombo",
  }).format(new Date(value));
}

export function CustomerRecordCheckDialog({
  result,
  enteredDetails,
  onChoose,
  onClose,
}: Props) {
  const [customerId, setCustomerId] = useState<string | null>(null);
  const [customerMode, setCustomerMode] = useState<"existing" | "new">(
    result.matches.length === 0 ? "new" : "existing",
  );
  const [detailsMode, setDetailsMode] = useState<"entered" | "existing">(
    "entered",
  );
  const [updateProfile, setUpdateProfile] = useState(false);
  const [adminPassword, setAdminPassword] = useState("");
  const [pending, setPending] = useState(false);
  const [confirmationError, setConfirmationError] = useState("");
  const [billDetails, setBillDetails] = useState<{
    customerId: string;
    saleId: string;
    billNumber: string;
    sale: RecentSaleDetails;
  } | null>(null);
  const [billDetailsLoading, setBillDetailsLoading] = useState<string | null>(
    null,
  );
  const [billDetailsError, setBillDetailsError] = useState("");
  const [billDetailsFailedSaleId, setBillDetailsFailedSaleId] = useState("");
  const [billDetailsErrorCustomerId, setBillDetailsErrorCustomerId] =
    useState("");
  const billRequestVersion = useRef(0);

  const selected = result.matches.find(
    (match) => match.customerId === customerId,
  );

  async function openBillDetails(
    customerId: string,
    saleId: string,
    billNumber: string,
  ) {
    const request = ++billRequestVersion.current;
    setBillDetailsLoading(saleId);
    setBillDetails(null);
    setBillDetailsError("");
    setBillDetailsFailedSaleId("");
    setBillDetailsErrorCustomerId("");
    setConfirmationError("");
    try {
      const response = await requestSaleDetails(saleId, customerId);
      if (request !== billRequestVersion.current) return;
      if (!response.success) {
        setBillDetailsError(response.error);
        setBillDetailsFailedSaleId(saleId);
        setBillDetailsErrorCustomerId(customerId);
        notify.error("Bill details unavailable", {
          description: response.error,
        });
        return;
      }
      if (
        response.sale.id !== saleId ||
        response.sale.billNumber !== billNumber
      ) {
        setBillDetailsError(
          "The selected bill changed. Return to the customer records and open it again.",
        );
        setBillDetailsFailedSaleId(saleId);
        setBillDetailsErrorCustomerId(customerId);
        return;
      }
      setBillDetails({ customerId, saleId, billNumber, sale: response.sale });
    } catch {
      if (request !== billRequestVersion.current) return;
      setBillDetailsError("Unable to load this bill. Try again.");
      setBillDetailsFailedSaleId(saleId);
      setBillDetailsErrorCustomerId(customerId);
      notify.error("Bill details unavailable", {
        description: "Unable to load this bill.",
      });
    } finally {
      if (request === billRequestVersion.current) setBillDetailsLoading(null);
    }
  }
  const profileChanges = useMemo(() => {
    if (!selected) return [];
    return comparisonFields.filter(({ key }) => {
      const entered = enteredDetails[key]?.trim() ?? "";
      const current = selected.currentDetails[key]?.trim() ?? "";
      if (
        ["additionalMobile", "area", "guarantorDetails"].includes(key) &&
        !entered
      ) {
        return false;
      }
      return entered !== current;
    });
  }, [enteredDetails, selected]);

  const blocked =
    result.billNumberTaken ||
    result.hasMoreMatches ||
    result.hasIdentifierConflict;
  const canConfirm =
    !blocked &&
    !pending &&
    (customerMode === "new" ? result.newCustomerAllowed : Boolean(selected)) &&
    !(updateProfile && result.actorRole === "STAFF" && !adminPassword);

  async function confirm() {
    if (!canConfirm) return;
    setPending(true);
    try {
      const response = await onChoose({
        customerId: customerMode === "existing" ? customerId : null,
        details:
          customerMode === "existing" && detailsMode === "existing"
            ? (selected?.currentDetails ?? null)
            : null,
        updateCustomerProfile:
          customerMode === "existing" &&
          detailsMode === "entered" &&
          updateProfile &&
          profileChanges.length > 0,
        adminPassword:
          updateProfile && result.actorRole === "STAFF"
            ? adminPassword
            : undefined,
      });
      if (!response.success) {
        setConfirmationError(
          response.error ?? "Unable to confirm the customer record.",
        );
        const authorizationFailed =
          response.error === "Administrator authorization failed.";
        notify.error(
          authorizationFailed
            ? "Administrator authorization failed"
            : "Customer confirmation failed",
          {
            description:
              response.error ?? "Unable to confirm the customer record.",
          },
        );
      } else {
        setConfirmationError("");
      }
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog.Root open onOpenChange={(open) => !open && !pending && onClose()}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-50 bg-black/60 backdrop-blur-[2px] data-closed:animate-out data-closed:fade-out-0 data-open:animate-in data-open:fade-in-0" />
        <Dialog.Viewport className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto p-3 sm:p-5">
          <Dialog.Popup className="flex max-h-[calc(100dvh-1.5rem)] min-h-0 w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-border bg-background shadow-2xl outline-none data-closed:animate-out data-closed:fade-out-0 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 sm:max-h-[calc(100dvh-2.5rem)]">
            <div className="flex shrink-0 items-start justify-between gap-3 border-b border-border/70 px-4 py-3 sm:px-5">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <Dialog.Title className="text-base font-semibold">
                    {billDetails
                      ? `Bill ${billDetails.billNumber}`
                      : "Review customer match"}
                  </Dialog.Title>
                  {!billDetails && (
                    <span className="rounded-full border border-border/70 bg-muted/40 px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                      {result.matches.length} matching customer
                      {result.matches.length === 1 ? "" : "s"}
                    </span>
                  )}
                </div>
                <Dialog.Description className="mt-1 text-xs leading-5 text-muted-foreground">
                  {billDetails
                    ? "Read-only sale details. Return to the customer matches when finished."
                    : "Choose the matching customer, then confirm which details to use for this sale."}
                </Dialog.Description>
              </div>
              <Dialog.Close
                render={
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    disabled={pending}
                    aria-label="Close customer record check"
                  />
                }
              >
                <X className="size-4" />
              </Dialog.Close>
            </div>

            <div className="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain p-4 sm:p-5">
              {billDetails ? (
                <section
                  className="min-w-0 space-y-4"
                  aria-label={`Details for bill ${billDetails.billNumber}`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-border/70 bg-muted/20 p-3 sm:p-4">
                    <div className="min-w-0">
                      <h2 className="text-sm font-semibold">
                        Bill {billDetails.billNumber}
                      </h2>
                      <p className="mt-1 break-words text-xs text-muted-foreground">
                        {billDetails.sale.customer.fullName} ·{" "}
                        {formatSaleDate(billDetails.sale.saleDate)}
                      </p>
                      <p className="mt-1 text-xs text-muted-foreground">
                        Salesperson:{" "}
                        {billDetails.sale.salesEmployee?.fullName ??
                          "Not recorded"}
                      </p>
                    </div>
                    <span className="shrink-0 rounded-full border border-border/70 bg-background px-2 py-1 text-xs font-medium">
                      {billDetails.sale.suspended
                        ? "Collections suspended"
                        : (saleStatusLabels[billDetails.sale.status] ??
                          billDetails.sale.status)}
                    </span>
                  </div>
                  <DetailsContent
                    key={billDetails.saleId}
                    sale={billDetails.sale}
                  />
                </section>
              ) : (
                <fieldset disabled={pending} className="contents [&>*+*]:mt-5">
                  {(result.billNumberTaken ||
                    result.hasMoreMatches ||
                    result.hasIdentifierConflict) && (
                    <div
                      role="alert"
                      className="flex gap-2.5 rounded-lg border border-destructive/25 bg-destructive/5 p-3 text-sm text-destructive"
                    >
                      <AlertTriangle className="mt-0.5 size-4 shrink-0" />
                      <div>
                        <p className="font-medium">Confirmation is paused</p>
                        <p className="mt-1 text-xs leading-5">
                          {result.billNumberTaken
                            ? "This bill number is already registered. Return to the form and enter another bill number."
                            : result.hasIdentifierConflict
                              ? "The entered NIC or mobile numbers point to different customers. Return to the form and correct the conflicting details."
                              : "Additional matches may exist. Refine the entered customer details before continuing."}
                        </p>
                      </div>
                    </div>
                  )}

                  <section className="space-y-3">
                    <div className="flex items-center gap-2">
                      <UsersRound className="size-4 text-muted-foreground" />
                      <h3 className="text-sm font-semibold">
                        Matching Customer Records
                      </h3>
                    </div>
                    {result.matches.length === 0 ? (
                      <div className="rounded-lg border border-dashed border-border/80 px-4 py-5 text-center">
                        <UserRound className="mx-auto size-5 text-muted-foreground" />
                        <p className="mt-2 text-sm font-medium">
                          No matching customers found
                        </p>
                        <p className="mt-1 text-xs text-muted-foreground">
                          The entered details can be registered as a new
                          customer.
                        </p>
                      </div>
                    ) : (
                      <div className="grid gap-2 md:grid-cols-2">
                        {result.matches.map((match) => {
                          const checked = customerId === match.customerId;
                          const latestSale = match.sales[0];
                          return (
                            <article
                              key={match.customerId}
                              className={`min-w-0 rounded-lg border p-4 transition-colors focus-within:outline-none focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-2 ${checked ? "border-primary bg-primary/5 ring-1 ring-primary/20" : "border-border/80 hover:bg-muted/25"}`}
                            >
                              <label className="flex cursor-pointer items-start gap-2.5">
                                <input
                                  type="radio"
                                  name="matched-customer"
                                  aria-label={`Select ${match.currentDetails.fullName}`}
                                  checked={checked}
                                  onChange={() => {
                                    setCustomerId(match.customerId);
                                    setCustomerMode("existing");
                                    setDetailsMode("entered");
                                    setUpdateProfile(false);
                                    setAdminPassword("");
                                    setConfirmationError("");
                                    billRequestVersion.current += 1;
                                    setBillDetailsLoading(null);
                                    setBillDetailsError("");
                                    setBillDetailsFailedSaleId("");
                                    setBillDetailsErrorCustomerId("");
                                    setBillDetails(null);
                                  }}
                                  className="mt-1 accent-primary"
                                />
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-start justify-between gap-2">
                                    <div>
                                      <p className="break-words text-sm font-semibold">
                                        {match.currentDetails.fullName}
                                      </p>
                                      <p className="mt-1 text-xs leading-5 text-muted-foreground">
                                        {match.totalSales === 0
                                          ? "No previous sales"
                                          : `${match.totalSales} previous sale${match.totalSales === 1 ? "" : "s"}`}
                                        {latestSale && (
                                          <>
                                            {" · "}Latest sale:{" "}
                                            {saleStatusLabels[
                                              latestSale.status
                                            ] ?? latestSale.status}
                                          </>
                                        )}
                                      </p>
                                    </div>
                                    {checked && (
                                      <CheckCircle2 className="size-4 shrink-0 text-primary" />
                                    )}
                                  </div>
                                  <div className="mt-3 grid min-w-0 gap-2 text-xs sm:grid-cols-2">
                                    <p>
                                      <span className="text-muted-foreground">
                                        NIC:
                                      </span>{" "}
                                      {match.currentDetails.nic}
                                    </p>
                                    <p>
                                      <span className="text-muted-foreground">
                                        Mobile:
                                      </span>{" "}
                                      {match.currentDetails.mobile}
                                    </p>
                                  </div>
                                  {(() => {
                                    const reasons =
                                      match.matchedBy.map(matchReason);
                                    const current = reasons.filter(
                                      (reason) => !reason.historical,
                                    );
                                    const historical = reasons.filter(
                                      (reason) => reason.historical,
                                    );
                                    const chipClass = (similar: boolean) =>
                                      similar
                                        ? "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200"
                                        : "border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200";
                                    return reasons.length ? (
                                      <div
                                        className="mt-3 space-y-2"
                                        aria-label="Customer match reasons"
                                      >
                                        {current.length > 0 && (
                                          <div className="flex flex-wrap items-center gap-1.5">
                                            <span className="mr-1 text-[11px] font-medium text-muted-foreground">
                                              Current profile
                                            </span>
                                            {current.map((reason, index) => (
                                              <span
                                                key={`current-${index}`}
                                                className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${chipClass(reason.similar)}`}
                                              >
                                                {reason.label}
                                              </span>
                                            ))}
                                          </div>
                                        )}
                                        {historical.length > 0 && (
                                          <div className="flex flex-wrap items-center gap-1.5">
                                            <span className="mr-1 text-[11px] font-medium text-muted-foreground">
                                              Historical records
                                            </span>
                                            {historical.map((reason, index) => (
                                              <span
                                                key={`historical-${index}`}
                                                className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${chipClass(reason.similar)}`}
                                              >
                                                {reason.label}
                                              </span>
                                            ))}
                                          </div>
                                        )}
                                      </div>
                                    ) : null;
                                  })()}
                                </div>
                              </label>
                              {match.sales.length > 0 && (
                                <div className="mt-3 border-t border-border/60 pt-3">
                                  <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                                    <History className="size-3" /> Latest bills
                                  </p>
                                  <div className="mt-2 flex flex-wrap gap-1.5">
                                    {match.sales.slice(0, 4).map((sale) => (
                                      <Button
                                        key={sale.id}
                                        type="button"
                                        size="sm"
                                        variant="outline"
                                        className="min-h-8 text-xs"
                                        disabled={
                                          billDetailsLoading === sale.id
                                        }
                                        aria-label={`View bill ${sale.billNumber} for ${match.currentDetails.fullName}`}
                                        onClick={() =>
                                          void openBillDetails(
                                            match.customerId,
                                            sale.id,
                                            sale.billNumber,
                                          )
                                        }
                                      >
                                        {billDetailsLoading === sale.id
                                          ? "Loading…"
                                          : sale.billNumber}
                                      </Button>
                                    ))}
                                    {match.totalSales > 3 && (
                                      <span className="self-center text-[11px] text-muted-foreground">
                                        +{match.totalSales - 3} more
                                      </span>
                                    )}
                                  </div>
                                  {billDetailsError &&
                                    billDetailsErrorCustomerId ===
                                      match.customerId && (
                                      <div
                                        role="alert"
                                        className="flex flex-wrap items-center justify-between gap-2 text-xs text-destructive"
                                      >
                                        <span>{billDetailsError}</span>
                                        <Button
                                          type="button"
                                          size="sm"
                                          variant="outline"
                                          disabled={
                                            billDetailsLoading ===
                                            billDetailsFailedSaleId
                                          }
                                          onClick={() => {
                                            const sale = match.sales.find(
                                              (item) =>
                                                item.id ===
                                                billDetailsFailedSaleId,
                                            );
                                            if (sale)
                                              void openBillDetails(
                                                match.customerId,
                                                sale.id,
                                                sale.billNumber,
                                              );
                                          }}
                                        >
                                          Retry
                                        </Button>
                                      </div>
                                    )}
                                </div>
                              )}
                            </article>
                          );
                        })}
                      </div>
                    )}
                  </section>

                  {result.matches.length > 0 && result.newCustomerAllowed && (
                    <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-border/80 bg-muted/15 p-3">
                      <input
                        type="radio"
                        name="matched-customer"
                        checked={customerMode === "new"}
                        onChange={() => {
                          setCustomerMode("new");
                          setCustomerId(null);
                          setUpdateProfile(false);
                          setAdminPassword("");
                          setConfirmationError("");
                          billRequestVersion.current += 1;
                          setBillDetailsLoading(null);
                          setBillDetailsError("");
                          setBillDetailsFailedSaleId("");
                          setBillDetailsErrorCustomerId("");
                          setBillDetails(null);
                        }}
                        className="mt-1 accent-primary"
                      />
                      <span>
                        <span className="block text-sm font-medium">
                          This is a genuinely new customer
                        </span>
                        <span className="mt-0.5 block text-xs leading-5 text-muted-foreground">
                          Use this only when the suggestions above are different
                          people. Exact NIC or mobile matches cannot use this
                          option.
                        </span>
                      </span>
                    </label>
                  )}

                  {customerMode === "existing" && selected && (
                    <div className="space-y-5">
                      <section className="overflow-hidden rounded-xl border border-border/70">
                        <div className="border-b border-border/60 bg-muted/25 px-4 py-2.5">
                          <h3 className="text-sm font-semibold">
                            Compare Customer Details
                          </h3>
                          <p className="mt-0.5 text-[11px] text-muted-foreground">
                            Existing profile values are shown beside the details
                            entered for this sale.
                          </p>
                        </div>
                        <div className="divide-y divide-border/60">
                          <div className="hidden grid-cols-[minmax(110px,150px)_minmax(0,1fr)_minmax(0,1fr)] gap-3 px-4 py-2 text-xs font-medium text-muted-foreground sm:grid">
                            <span>Field</span>
                            <span>Saved profile</span>
                            <span>Entered for sale</span>
                          </div>
                          {comparisonFields.map(({ key, label }) => {
                            const changed =
                              displayValue(selected.currentDetails[key]) !==
                              displayValue(enteredDetails[key]);
                            return (
                              <div
                                key={key}
                                className={`grid min-w-0 gap-x-3 gap-y-1 px-4 py-2.5 text-xs sm:grid-cols-[minmax(110px,150px)_minmax(0,1fr)_minmax(0,1fr)] sm:gap-3 ${changed ? "bg-amber-500/5" : ""}`}
                              >
                                <span className="flex items-center gap-1.5 font-medium">
                                  {label}
                                  {changed && (
                                    <span className="text-amber-700 dark:text-amber-300">
                                      Changed
                                    </span>
                                  )}
                                </span>
                                <span className="wrap-anywhere text-muted-foreground">
                                  <span className="font-medium text-foreground/80 sm:hidden">
                                    Saved:{" "}
                                  </span>
                                  {displayValue(selected.currentDetails[key])}
                                </span>
                                <span className="wrap-anywhere">
                                  <span className="font-medium sm:hidden">
                                    Entered:{" "}
                                  </span>
                                  {displayValue(enteredDetails[key])}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      </section>

                      <section>
                        <h3 className="text-sm font-semibold">
                          Details to use for this sale
                        </h3>
                        <div className="mt-2 grid gap-2 sm:grid-cols-2">
                          <label
                            className={`cursor-pointer rounded-lg border p-3 focus-within:ring-2 focus-within:ring-ring ${detailsMode === "entered" ? "border-primary bg-primary/5" : "border-border/80"}`}
                          >
                            <div className="flex gap-2">
                              <input
                                type="radio"
                                name="details-mode"
                                checked={detailsMode === "entered"}
                                onChange={() => {
                                  setDetailsMode("entered");
                                  setConfirmationError("");
                                }}
                                className="mt-1 accent-primary"
                              />
                              <span>
                                <span className="block text-sm font-medium">
                                  Use entered details
                                </span>
                                <span className="mt-0.5 block text-xs leading-5 text-muted-foreground">
                                  Keep the information currently entered for
                                  this sale.
                                </span>
                              </span>
                            </div>
                          </label>
                          <label
                            className={`cursor-pointer rounded-lg border p-3 focus-within:ring-2 focus-within:ring-ring ${detailsMode === "existing" ? "border-primary bg-primary/5" : "border-border/80"}`}
                          >
                            <div className="flex gap-2">
                              <input
                                type="radio"
                                name="details-mode"
                                checked={detailsMode === "existing"}
                                onChange={() => {
                                  setDetailsMode("existing");
                                  setUpdateProfile(false);
                                  setAdminPassword("");
                                  setConfirmationError("");
                                }}
                                className="mt-1 accent-primary"
                              />
                              <span>
                                <span className="block text-sm font-medium">
                                  Use saved profile details
                                </span>
                                <span className="mt-0.5 block text-xs leading-5 text-muted-foreground">
                                  Copy {selected.currentDetails.fullName}&apos;s
                                  current saved information for this sale.
                                </span>
                              </span>
                            </div>
                          </label>
                        </div>
                      </section>

                      {detailsMode === "entered" &&
                        profileChanges.length > 0 && (
                          <section className="rounded-xl border border-border/70 p-4">
                            <h3 className="text-sm font-semibold">
                              Update {selected.currentDetails.fullName}&apos;s
                              customer profile?
                            </h3>
                            <p className="mt-1 text-xs text-muted-foreground">
                              Choose whether to keep the entered details for
                              this sale only or update{" "}
                              {selected.currentDetails.fullName}&apos;s saved
                              profile for future use.
                            </p>
                            <div className="mt-3 grid gap-2 sm:grid-cols-2">
                              <label
                                className={`cursor-pointer rounded-lg border p-3 text-sm focus-within:ring-2 focus-within:ring-ring ${!updateProfile ? "border-primary bg-primary/5" : "border-border/80"}`}
                              >
                                <input
                                  type="radio"
                                  checked={!updateProfile}
                                  onChange={() => {
                                    setUpdateProfile(false);
                                    setAdminPassword("");
                                    setConfirmationError("");
                                  }}
                                  className="mr-2 accent-primary"
                                />
                                Keep profile unchanged
                              </label>
                              <label
                                className={`cursor-pointer rounded-lg border p-3 text-sm focus-within:ring-2 focus-within:ring-ring ${updateProfile ? "border-primary bg-primary/5" : "border-border/80"}`}
                              >
                                <input
                                  type="radio"
                                  checked={updateProfile}
                                  onChange={() => {
                                    setUpdateProfile(true);
                                    setConfirmationError("");
                                  }}
                                  className="mr-2 accent-primary"
                                />
                                Update customer profile
                              </label>
                            </div>
                            {updateProfile && (
                              <div className="mt-3 rounded-lg bg-muted/30 p-3">
                                <p className="mb-2 text-xs text-muted-foreground">
                                  Earlier bills keep the customer details
                                  recorded when each sale was made.
                                </p>
                                <p className="text-xs font-medium">
                                  Fields that will change
                                </p>
                                <ul className="mt-1.5 list-inside list-disc text-xs text-muted-foreground">
                                  {profileChanges.map(({ key, label }) => (
                                    <li key={key}>{label}</li>
                                  ))}
                                </ul>
                                {result.actorRole === "STAFF" && (
                                  <div className="mt-3 border-t border-border/60 pt-3">
                                    <label
                                      htmlFor="sale-admin-password"
                                      className="flex items-center gap-1.5 text-xs font-medium"
                                    >
                                      <ShieldCheck className="size-3.5" />
                                      Administrator authorization required
                                    </label>
                                    <p className="mt-1 text-xs text-muted-foreground">
                                      Enter an administrator password to approve
                                      changes to this saved profile.
                                    </p>
                                    <Input
                                      id="sale-admin-password"
                                      type="password"
                                      autoComplete="current-password"
                                      value={adminPassword}
                                      onChange={(event) => {
                                        setAdminPassword(event.target.value);
                                        setConfirmationError("");
                                      }}
                                      placeholder="Administrator password"
                                      maxLength={1024}
                                      className="mt-1.5 h-9"
                                      aria-invalid={
                                        confirmationError ===
                                          "Administrator authorization failed." ||
                                        undefined
                                      }
                                      aria-describedby={
                                        confirmationError
                                          ? "customer-confirmation-error"
                                          : undefined
                                      }
                                    />
                                  </div>
                                )}
                              </div>
                            )}
                          </section>
                        )}
                    </div>
                  )}
                </fieldset>
              )}
            </div>

            <div className="shrink-0 space-y-2 border-t border-border/70 bg-background px-4 py-3 sm:px-5">
              {billDetails ? (
                <div className="flex flex-col justify-end gap-2 sm:flex-row">
                  <Button
                    type="button"
                    variant="outline"
                    className="min-h-9 w-full border-blue-600 text-blue-700 hover:bg-blue-50 hover:text-blue-800 sm:w-52 dark:border-blue-400 dark:text-blue-300 dark:hover:bg-blue-950/40"
                    onClick={() => {
                      billRequestVersion.current += 1;
                      setBillDetailsLoading(null);
                      setBillDetailsError("");
                      setBillDetailsFailedSaleId("");
                      setBillDetailsErrorCustomerId("");
                      setBillDetails(null);
                    }}
                  >
                    Back to Customer Records
                  </Button>
                  <Button
                    type="button"
                    variant="default"
                    onClick={onClose}
                    disabled={pending}
                    className="min-h-9 w-full bg-blue-700 text-white hover:bg-blue-800 sm:w-52"
                  >
                    Back to Form
                  </Button>
                </div>
              ) : (
                <>
                  {confirmationError && (
                    <p
                      id="customer-confirmation-error"
                      role="alert"
                      className="text-xs text-destructive"
                    >
                      {confirmationError}
                    </p>
                  )}
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
                    <div
                      className="min-w-0 space-y-1 text-xs text-muted-foreground"
                      aria-live="polite"
                    >
                      {pending && (
                        <p role="status">Confirming the customer record…</p>
                      )}
                      {!blocked && customerMode === "existing" && !selected && (
                        <p>Select the matching customer record to continue.</p>
                      )}
                      {updateProfile &&
                        result.actorRole === "STAFF" &&
                        !adminPassword && (
                          <p>
                            Administrator authorization is required to update
                            the saved profile.
                          </p>
                        )}
                    </div>
                    <div className="grid w-full shrink-0 gap-2 sm:w-[25rem] sm:grid-cols-2">
                      <Button
                        type="button"
                        variant="outline"
                        onClick={onClose}
                        disabled={pending}
                        className="min-h-9 w-full min-w-0"
                      >
                        Back to Form
                      </Button>
                      <Button
                        type="button"
                        onClick={() => void confirm()}
                        disabled={!canConfirm}
                        className="min-h-9 w-full min-w-0"
                      >
                        {pending
                          ? "Confirming…"
                          : customerMode === "new"
                            ? "Use new customer and continue"
                            : "Use customer and continue"}
                      </Button>
                    </div>
                  </div>
                </>
              )}
            </div>
          </Dialog.Popup>
        </Dialog.Viewport>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
