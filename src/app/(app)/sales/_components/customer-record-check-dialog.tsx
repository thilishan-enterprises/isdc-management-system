"use client";

import { useMemo, useState } from "react";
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
import { getRecentSaleDetails } from "../actions";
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

function reasonLabel(reason: string) {
  const source = reason.startsWith("Historical")
    ? "historical"
    : reason.startsWith("Current")
      ? "current"
      : "";

  if (reason.endsWith("NIC")) return `Matches ${source} NIC`;
  if (reason.endsWith("primary mobile")) {
    return `Matches ${source} primary mobile`;
  }
  if (reason.endsWith("additional mobile")) {
    return `Matches ${source} additional mobile`;
  }
  if (reason.endsWith("customer name")) return `Similar ${source} name`;
  if (reason.endsWith("address")) return `Similar ${source} address`;
  return reason;
}

function isStrongReason(reason: string) {
  return /(?:NIC|primary mobile|additional mobile)$/.test(reason);
}

const saleStatusLabels: Record<string, string> = {
  ACTIVE: "Active",
  PAID: "Paid",
  CANCELLED: "Cancelled",
  WRITTEN_OFF: "Written Off",
};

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
  const [billDetails, setBillDetails] = useState<{
    customerId: string;
    billNumber: string;
    sale: RecentSaleDetails;
  } | null>(null);
  const [billDetailsLoading, setBillDetailsLoading] = useState<string | null>(null);

  const selected = result.matches.find(
    (match) => match.customerId === customerId,
  );

  async function openBillDetails(customerId: string, saleId: string, billNumber: string) {
    setBillDetailsLoading(saleId);
    setBillDetails(null);
    try {
      const response = await getRecentSaleDetails(saleId, customerId);
      if (!response.success) {
        notify.error("Bill details unavailable", { description: response.error });
        return;
      }
      setBillDetails({ customerId, billNumber, sale: response.sale });
    } catch {
      notify.error("Bill details unavailable", { description: "Unable to load this bill." });
    } finally {
      setBillDetailsLoading(null);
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
    (customerMode === "new"
      ? result.newCustomerAllowed
      : Boolean(selected)) &&
    !(updateProfile && result.actorRole === "STAFF" && !adminPassword);

  async function confirm() {
    if (!canConfirm) return;
    setPending(true);
    try {
      const response = await onChoose({
        customerId: customerMode === "existing" ? customerId : null,
        details:
          customerMode === "existing" && detailsMode === "existing"
            ? selected?.currentDetails ?? null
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
      setAdminPassword("");
      if (!response.success) {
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
          <Dialog.Popup className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-xl border border-border bg-background shadow-2xl outline-none data-closed:animate-out data-closed:fade-out-0 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95">
            <div className="flex items-start justify-between gap-3 border-b border-border/70 px-4 py-3.5 sm:px-5">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <Dialog.Title className="text-base font-semibold">
                    Check Customer Records
                  </Dialog.Title>
                  <span className="rounded-full border border-border/70 bg-muted/40 px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                    {result.matches.length} matching customer
                    {result.matches.length === 1 ? "" : "s"}
                  </span>
                </div>
                <Dialog.Description className="mt-1 text-xs leading-5 text-muted-foreground">
                  Select the correct customer and choose which details should be
                  used for this sale.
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

            <div className="space-y-4 overflow-y-auto p-4 sm:p-5">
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

              <section>
                <div className="mb-2 flex items-center gap-2">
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
                      The entered details can be registered as a new customer.
                    </p>
                  </div>
                ) : (
                  <div className="grid gap-2 lg:grid-cols-2">
                    {result.matches.map((match) => {
                      const checked = customerId === match.customerId;
                      const latestSale = match.sales[0];
                      return (
                        <article
                          key={match.customerId}
                          className={`rounded-lg border p-3 transition-colors ${checked ? "border-primary bg-primary/5 ring-1 ring-primary/20" : "border-border/80 hover:bg-muted/25"}`}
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
                                setBillDetails(null);
                              }}
                              className="mt-1 accent-primary"
                            />
                            <div className="min-w-0 flex-1">
                              <div className="flex items-start justify-between gap-2">
                                <div>
                                  <p className="text-sm font-semibold">
                                    {match.currentDetails.fullName}
                                  </p>
                                  <p className="mt-0.5 text-[11px] text-muted-foreground">
                                    {match.totalSales === 0
                                      ? "No previous sales"
                                      : `${match.totalSales} previous sale${match.totalSales === 1 ? "" : "s"}`}
                                    {latestSale && (
                                      <>
                                        {" · "}Latest sale:{" "}
                                        {saleStatusLabels[latestSale.status] ??
                                          latestSale.status}
                                      </>
                                    )}
                                  </p>
                                </div>
                                {checked && (
                                  <CheckCircle2 className="size-4 shrink-0 text-primary" />
                                )}
                              </div>
                              <div className="mt-2 grid gap-1 text-xs sm:grid-cols-2">
                                <p><span className="text-muted-foreground">NIC:</span> {match.currentDetails.nic}</p>
                                <p><span className="text-muted-foreground">Mobile:</span> {match.currentDetails.mobile}</p>
                              </div>
                              <div className="mt-2 flex flex-wrap gap-1.5">
                                {match.matchedBy.map((reason) => (
                                  <span
                                    key={reason}
                                    className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${isStrongReason(reason) ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400" : "border-amber-500/25 bg-amber-500/10 text-amber-700 dark:text-amber-400"}`}
                                  >
                                    {reasonLabel(reason)}
                                  </span>
                                ))}
                              </div>
                            </div>
                          </label>
                          {match.sales.length > 0 && (
                            <div className="mt-2 border-t border-border/60 pt-2">
                              <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                                <History className="size-3" /> Latest bills
                              </p>
                              <div className="mt-1 flex flex-wrap gap-1.5">
                                {match.sales.slice(0, 3).map((sale) => (
                                  <Button key={sale.id} type="button" size="sm" variant="outline" className="h-7 text-xs"
                                    disabled={billDetailsLoading === sale.id}
                                    onClick={() => void openBillDetails(match.customerId, sale.id, sale.billNumber)}>
                                    {billDetailsLoading === sale.id ? "Loading…" : sale.billNumber}
                                  </Button>
                                ))}
                                {match.totalSales > 3 && <span className="self-center text-[11px] text-muted-foreground">+{match.totalSales - 3} more</span>}
                              </div>
                            </div>
                          )}
                          {billDetails?.customerId === match.customerId && (
                            <section className="mt-3 max-h-[60vh] space-y-3 overflow-y-auto border-t border-border/60 pt-3" aria-label={`Details for bill ${billDetails.billNumber}`}>
                              <div className="flex items-center justify-between gap-2">
                                <h4 className="text-sm font-semibold">Bill {billDetails.billNumber}</h4>
                                <Button type="button" size="sm" variant="outline" onClick={() => setBillDetails(null)}>Close bill details</Button>
                              </div>
                              <DetailsContent sale={billDetails.sale} />
                            </section>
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
                    }}
                    className="mt-1 accent-primary"
                  />
                  <span>
                    <span className="block text-sm font-medium">
                      This is a genuinely new customer
                    </span>
                    <span className="mt-0.5 block text-xs leading-5 text-muted-foreground">
                      Use this only when the suggestions above are different
                      people. Exact NIC or mobile matches cannot use this option.
                    </span>
                  </span>
                </label>
              )}

              {customerMode === "existing" && selected && (
                <>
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
                      <div className="hidden grid-cols-[150px_1fr_1fr] gap-3 px-4 py-2 text-[11px] font-medium uppercase tracking-wide text-muted-foreground sm:grid">
                        <span>Field</span><span>Existing profile</span><span>Entered details</span>
                      </div>
                      {comparisonFields.map(({ key, label }) => {
                        const changed =
                          displayValue(selected.currentDetails[key]) !==
                          displayValue(enteredDetails[key]);
                        return (
                          <div
                            key={key}
                            className={`grid gap-1 px-4 py-2.5 text-xs sm:grid-cols-[150px_1fr_1fr] sm:gap-3 ${changed ? "bg-amber-500/5" : ""}`}
                          >
                            <span className="font-medium">{label}</span>
                            <span className="break-words text-muted-foreground"><span className="sm:hidden">Existing: </span>{displayValue(selected.currentDetails[key])}</span>
                            <span className="break-words"><span className="sm:hidden">Entered: </span>{displayValue(enteredDetails[key])}</span>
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
                      <label className={`cursor-pointer rounded-lg border p-3 ${detailsMode === "entered" ? "border-primary bg-primary/5" : "border-border/80"}`}>
                        <div className="flex gap-2"><input type="radio" name="details-mode" checked={detailsMode === "entered"} onChange={() => setDetailsMode("entered")} className="mt-1 accent-primary" /><span><span className="block text-sm font-medium">Use Entered Details</span><span className="mt-0.5 block text-xs leading-5 text-muted-foreground">Keep the information currently entered in the sale form.</span></span></div>
                      </label>
                      <label className={`cursor-pointer rounded-lg border p-3 ${detailsMode === "existing" ? "border-primary bg-primary/5" : "border-border/80"}`}>
                        <div className="flex gap-2"><input type="radio" name="details-mode" checked={detailsMode === "existing"} onChange={() => { setDetailsMode("existing"); setUpdateProfile(false); setAdminPassword(""); }} className="mt-1 accent-primary" /><span><span className="block text-sm font-medium">Use Existing Details</span><span className="mt-0.5 block text-xs leading-5 text-muted-foreground">Copy the selected customer’s current saved information.</span></span></div>
                      </label>
                    </div>
                  </section>

                  {detailsMode === "entered" && profileChanges.length > 0 && (
                    <section className="rounded-xl border border-border/70 p-4">
                      <h3 className="text-sm font-semibold">
                        Customer profile update
                      </h3>
                      <p className="mt-1 text-xs text-muted-foreground">
                        The sale can use entered details without changing the
                        customer’s saved profile.
                      </p>
                      <div className="mt-3 grid gap-2 sm:grid-cols-2">
                        <label className={`cursor-pointer rounded-lg border p-3 text-sm ${!updateProfile ? "border-primary bg-primary/5" : "border-border/80"}`}><input type="radio" checked={!updateProfile} onChange={() => { setUpdateProfile(false); setAdminPassword(""); }} className="mr-2 accent-primary" />Keep Customer Profile Unchanged</label>
                        <label className={`cursor-pointer rounded-lg border p-3 text-sm ${updateProfile ? "border-primary bg-primary/5" : "border-border/80"}`}><input type="radio" checked={updateProfile} onChange={() => setUpdateProfile(true)} className="mr-2 accent-primary" />Update Customer Profile</label>
                      </div>
                      {updateProfile && (
                        <div className="mt-3 rounded-lg bg-muted/30 p-3">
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
                              <label htmlFor="sale-admin-password" className="flex items-center gap-1.5 text-xs font-medium"><ShieldCheck className="size-3.5" />Administrator Authorization</label>
                              <Input id="sale-admin-password" type="password" autoComplete="current-password" value={adminPassword} onChange={(event) => setAdminPassword(event.target.value)} placeholder="Enter an administrator password" maxLength={1024} className="mt-1.5 h-9" />
                            </div>
                          )}
                        </div>
                      )}
                    </section>
                  )}
                </>
              )}

            </div>

            <div className="flex flex-wrap justify-end gap-2 border-t border-border/70 px-4 py-3 sm:px-5">
              <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
                Back to Form
              </Button>
              <Button type="button" onClick={() => void confirm()} disabled={!canConfirm}>
                {pending ? "Confirming…" : "Confirm & Continue"}
              </Button>
            </div>
          </Dialog.Popup>
        </Dialog.Viewport>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
