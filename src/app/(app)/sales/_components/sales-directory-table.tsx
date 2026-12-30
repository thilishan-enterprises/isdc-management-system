"use client";

import { useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Dialog } from "@base-ui/react/dialog";
import Link from "next/link";
import { Ban, Eye, Pencil, Trash2, X } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { AppInput } from "@/components/common/app-input";
import { AppSelect } from "@/components/common/app-select";
import { ConfirmationDialog } from "@/components/common/confirmation-dialog";
import { notify } from "@/lib/notify";
import { ACTIVE_CANCELLATION_STATUSES } from "@/lib/sale-cancellation";
import { deleteSalePermanently, reviewSaleDeletion } from "../deletion-actions";
import type { SaleDeletionPlan, SaleDeletionPaymentEvidence } from "@/lib/sale-deletion-management";
import {
  DataTable,
  type DataTableColumn,
  type DataTableRow,
} from "@/components/common/data-table";
import { WhatsAppPhone } from "@/components/common/whatsapp-phone";
import { type RecentSaleDetails } from "../actions";
import { DetailsContent, StatusBadge } from "./recent-sales-table";
import { SaleCollectionActions } from "./sale-collection-actions";
import { requestSaleDetails } from "./sale-details-request";
import { useOptionalSalesSelection } from "./sales-selection-provider";
import { useSalesDirectoryPreferences } from "./sales-directory-preferences";
import {
  SALES_DIRECTORY_COLUMN_ORDER,
  buildSalesDirectoryUrl,
  type SalesOptionalColumn,
  type SalesSearchMode,
  type SalesSort,
  type SalesStatusFilter,
} from "../_lib/sales-directory";

export type SalesDirectoryRow = {
  id: string;
  billNumber: string;
  customerName: string;
  nic: string;
  mobile: string;
  additionalMobile: string | null;
  address: string;
  area: string | null;
  saleDate: string;
  productLineCount: number;
  totalQuantity: number;
  productNames: string[];
  brands: string[];
  salesman: string | null;
  totalAmount: string;
  advancePayment: string;
  postedCollections: string;
  outstandingAmount: string;
  totalReceived: string;
  paymentProgress: number;
  status: string;
  installmentCount: number;
  firstDueDate: string | null;
  firstInstallmentAmount: string | null;
  nextUnpaidDueDate: string | null;
  finalDueDate: string | null;
  finalInstallmentAmount: string | null;
  paymentCount: number;
  latestPaymentDate: string | null;
  latestPaymentAmount: string | null;
  lastCollectedBy: string | null;
  registeredAt: string;
  updatedAt: string;
};

type DirectoryParams = {
  q: string;
  searchMode: SalesSearchMode;
  status: SalesStatusFilter;
  salesman: string;
  area: string;
  saleFrom: string;
  saleTo: string;
  sort: SalesSort;
  direction: "asc" | "desc";
  page: number;
  pageSize: number;
  optionalColumns: SalesOptionalColumn[];
  statisticsVisible: boolean;
};

function formatLKR(value: string | number) {
  return new Intl.NumberFormat("en-LK", {
    style: "currency",
    currency: "LKR",
    maximumFractionDigits: 2,
  }).format(Number(value));
}

function formatDate(value: string | null) {
  if (!value) return "—";
  return new Intl.DateTimeFormat("en-LK", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Colombo",
  }).format(new Date(value));
}

function statusClass(status: string) {
  if (status === "COLLECTIONS_SUSPENDED")
    return "border-amber-500/20 bg-amber-500/10 text-amber-800 dark:text-amber-300";
  if (status === "PAID") {
    return "border-emerald-500/20 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400";
  }
  if (status === "CANCELLED" || status === "WRITTEN_OFF") {
    return "border-destructive/20 bg-destructive/10 text-destructive";
  }
  return status === "ACTIVE"
    ? "border-emerald-500/20 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
    : "border-blue-500/20 bg-blue-500/10 text-blue-700 dark:text-blue-400";
}

function labelStatus(status: string) {
  return status
    .toLowerCase()
    .replaceAll("_", " ")
    .replace(/\b\w/g, (character) => character.toUpperCase());
}

export function SalesDirectoryTable({
  sales,
  role,
  params,
  page,
  totalRows,
}: {
  sales: SalesDirectoryRow[];
  role: string;
  params: DirectoryParams;
  page: number;
  totalRows: number;
}) {
  const [selectedSale, setSelectedSale] = useState<SalesDirectoryRow | null>(
    null,
  );
  const [details, setDetails] = useState<RecentSaleDetails | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [deletion, setDeletion] = useState<{ plan: SaleDeletionPlan; writeEnabled: boolean } | null>(null);
  const [deletionOpen, setDeletionOpen] = useState(false);
  const [deletionPending, setDeletionPending] = useState(false);
  const [deletionRequestKey, setDeletionRequestKey] = useState("");
  const [deletionReason, setDeletionReason] = useState("");
  const [deletionPaymentEvidence, setDeletionPaymentEvidence] = useState<Record<string, { kind: SaleDeletionPaymentEvidence["kind"] | ""; reference: string }>>({});
  const [deletionAdvanceEvidence, setDeletionAdvanceEvidence] = useState<{ kind: SaleDeletionPaymentEvidence["kind"] | ""; reference: string }>({ kind: "", reference: "" });
  const [deletionPassword, setDeletionPassword] = useState("");
  const [deletionError, setDeletionError] = useState("");
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const requestVersion = useRef(0);
  const originRef = useRef<HTMLTableRowElement | null>(null);
  const { optionalColumns } = useSalesDirectoryPreferences();
  const selection = useOptionalSalesSelection();
  const optional = new Set(optionalColumns);
  const effectiveParams = { ...params, optionalColumns };

  async function openDeletionReview(saleId: string) {
    setDeletionError("");
    const result = await reviewSaleDeletion(saleId);
    if (!result.success) {
      setDeletionError(result.error);
      setDeletionOpen(true);
      return;
    }
    setDeletion({ plan: result.plan, writeEnabled: result.writeEnabled });
    setDeletionRequestKey(crypto.randomUUID());
    setDeletionReason("");
    setDeletionPaymentEvidence(Object.fromEntries(result.plan.postedPayments.map(payment => [payment.id, { kind: "", reference: "" }])));
    setDeletionAdvanceEvidence({ kind: "", reference: "" });
    setDeletionPassword("");
    setDeletionOpen(true);
  }

  async function confirmDeletion() {
    if (!deletion || deletionPending) return;
    setDeletionPending(true);
    setDeletionError("");
    try {
      const result = await deleteSalePermanently({
        saleId: deletion.plan.saleId,
        requestKey: deletionRequestKey,
        expectedUpdatedAt: deletion.plan.expectedUpdatedAt,
        reviewDigest: deletion.plan.reviewDigest,
        reason: deletionReason,
        paymentEvidence: deletion.plan.postedPayments.map(payment => ({ paymentId: payment.id,
          kind: deletionPaymentEvidence[payment.id]?.kind as SaleDeletionPaymentEvidence["kind"], reference: deletionPaymentEvidence[payment.id]?.reference ?? "" })),
        ...(deletion.plan.advanceNeedsEvidence ? {
          advanceEvidence: {
            ...deletionAdvanceEvidence,
            kind: deletionAdvanceEvidence.kind as SaleDeletionPaymentEvidence["kind"],
          },
        } : {}),
        inventoryCorrectionReference: "",
        ...(role === "STAFF" ? { adminPassword: deletionPassword } : {}),
      });
      if (!result.success) {
        setDeletionError(result.error);
        return;
      }
      setDeletionOpen(false);
      selection?.deselect(deletion.plan.saleId);
      setDeletion(null);
      notify.success("Sale deleted permanently", { description: `Bill ${result.billNumber} and its historical evidence were retained as approved.` });
      router.refresh();
    } catch {
      setDeletionError("Deletion could not be confirmed. Review the sale before retrying.");
    } finally {
      setDeletionPending(false);
    }
  }

  const columns: DataTableColumn[] = [
    {
      key: "bill",
      header: "Bill Number",
      sortable: true,
      sticky: "left",
      className: "min-w-[125px] whitespace-nowrap",
    },
    {
      key: "customer",
      header: "Customer Name",
      sortable: true,
      className: "min-w-[180px]",
    },
    { key: "nic", header: "NIC", sortable: true, className: "min-w-[130px]" },
    { key: "mobile", header: "Primary Mobile", className: "min-w-[135px]" },
    {
      key: "date",
      header: "Sale Date",
      sortable: true,
      className: "min-w-[125px]",
    },
    {
      key: "productLines",
      header: "Products",
      align: "center",
      className: "min-w-[25px]",
    },
    {
      key: "salesman",
      header: "Salesman",
      sortable: true,
      className: "min-w-[125px]",
    },
    {
      key: "total",
      header: "Sale Total",
      sortable: true,
      align: "right",
      className: "min-w-[140px]",
    },
    {
      key: "advance",
      header: "Advance Payment",
      sortable: true,
      align: "right",
      className: "min-w-[150px]",
    },
    {
      key: "collected",
      header: "Posted Collections",
      align: "right",
      className: "min-w-[155px]",
    },
    {
      key: "outstanding",
      header: "Outstanding Balance",
      align: "right",
      className: "min-w-[165px]",
    },
    {
      key: "progress",
      header: "Payment Progress",
      align: "right",
      className: "min-w-[145px]",
    },
    {
      key: "status",
      header: "Sale Status",
      sortable: true,
      className: "min-w-[115px]",
    },
  ];

  const optionalDefinitions: Array<[SalesOptionalColumn, DataTableColumn]> = [
    [
      "additionalMobile",
      {
        key: "additionalMobile",
        header: "Additional Mobile",
        className: "min-w-[145px]",
      },
    ],
    [
      "address",
      { key: "address", header: "Address", className: "min-w-[240px]" },
    ],
    [
      "area",
      { key: "area", header: "Collection Area", className: "min-w-[150px]" },
    ],
    [
      "totalQuantity",
      {
        key: "totalQuantity",
        header: "Total Quantity",
        align: "right",
        className: "min-w-[125px]",
      },
    ],
    [
      "productNames",
      {
        key: "productNames",
        header: "Product Names",
        className: "min-w-[220px]",
      },
    ],
    ["brands", { key: "brands", header: "Brands", className: "min-w-[180px]" }],
    [
      "installmentCount",
      {
        key: "installmentCount",
        header: "Installment Count",
        align: "right",
        className: "min-w-[140px]",
      },
    ],
    [
      "firstDueDate",
      {
        key: "firstDueDate",
        header: "First Due Date",
        className: "min-w-[135px]",
      },
    ],
    [
      "firstInstallmentAmount",
      {
        key: "firstInstallmentAmount",
        header: "First Installment Amount",
        align: "right",
        className: "min-w-[185px]",
      },
    ],
    [
      "nextUnpaidDueDate",
      {
        key: "nextUnpaidDueDate",
        header: "Next Unpaid Due Date",
        className: "min-w-[165px]",
      },
    ],
    [
      "finalDueDate",
      {
        key: "finalDueDate",
        header: "Final Due Date",
        className: "min-w-[135px]",
      },
    ],
    [
      "finalInstallmentAmount",
      {
        key: "finalInstallmentAmount",
        header: "Final Installment Amount",
        align: "right",
        className: "min-w-[185px]",
      },
    ],
    [
      "totalReceived",
      {
        key: "totalReceived",
        header: "Total Received",
        align: "right",
        className: "min-w-[145px]",
      },
    ],
    [
      "paymentCount",
      {
        key: "paymentCount",
        header: "Payment Count",
        align: "right",
        className: "min-w-[125px]",
      },
    ],
    [
      "latestPaymentDate",
      {
        key: "latestPaymentDate",
        header: "Latest Payment Date",
        className: "min-w-[155px]",
      },
    ],
    [
      "latestPaymentAmount",
      {
        key: "latestPaymentAmount",
        header: "Latest Payment Amount",
        align: "right",
        className: "min-w-[175px]",
      },
    ],
    [
      "lastCollectedBy",
      {
        key: "lastCollectedBy",
        header: "Last Collected By",
        className: "min-w-[160px]",
      },
    ],
    [
      "registeredAt",
      {
        key: "registeredAt",
        header: "Registered At",
        sortable: true,
        className: "min-w-[130px]",
      },
    ],
    [
      "updatedAt",
      { key: "updatedAt", header: "Last Updated", className: "min-w-[130px]" },
    ],
  ];
  for (const [key, definition] of optionalDefinitions) {
    if (optional.has(key)) columns.push(definition);
  }
  const columnPositions = new Map<string, number>(
    SALES_DIRECTORY_COLUMN_ORDER.map((key, index) => [key, index]),
  );
  columns.sort(
    (left, right) =>
      (columnPositions.get(left.key) ?? Number.MAX_SAFE_INTEGER) -
      (columnPositions.get(right.key) ?? Number.MAX_SAFE_INTEGER),
  );

  const rows: DataTableRow[] = sales.map((sale) => ({
    id: sale.id,
    cells: {
      bill: <span className="font-semibold">{sale.billNumber}</span>,
      customer: (
        <span
          className="block max-w-[180px] truncate font-medium"
          title={sale.customerName}
        >
          {sale.customerName}
        </span>
      ),
      nic: <span className="font-mono text-muted-foreground">{sale.nic}</span>,
      mobile: <WhatsAppPhone phone={sale.mobile} />,
      date: (
        <span className="whitespace-nowrap">{formatDate(sale.saleDate)}</span>
      ),
      productLines: (
        <span className="tabular-nums">{sale.productLineCount}</span>
      ),
      salesman: (
        <span
          className="block max-w-[150px] truncate"
          title={sale.salesman ?? undefined}
        >
          {sale.salesman ?? "—"}
        </span>
      ),
      total: (
        <span className="whitespace-nowrap font-semibold tabular-nums">
          {formatLKR(sale.totalAmount)}
        </span>
      ),
      advance: (
        <span className="whitespace-nowrap tabular-nums">
          {formatLKR(sale.advancePayment)}
        </span>
      ),
      collected: (
        <span className="whitespace-nowrap font-medium tabular-nums text-emerald-700 dark:text-emerald-400">
          {formatLKR(sale.postedCollections)}
        </span>
      ),
      outstanding: (
        <span
          className={`whitespace-nowrap font-semibold tabular-nums ${Number(sale.outstandingAmount) > 0 ? "text-amber-700 dark:text-amber-400" : "text-emerald-700 dark:text-emerald-400"}`}
        >
          {formatLKR(sale.outstandingAmount)}
        </span>
      ),
      progress: (
        <span className="whitespace-nowrap font-medium tabular-nums">
          {sale.paymentProgress.toFixed(1)}%
        </span>
      ),
      status: (
        <span
          className={`inline-flex whitespace-nowrap rounded-full border px-2 py-0.5 text-[10px] font-semibold ${statusClass(sale.status)}`}
        >
          {labelStatus(sale.status)}
        </span>
      ),
      additionalMobile: (
        <WhatsAppPhone phone={sale.additionalMobile} emptyLabel="—" />
      ),
      address: (
        <span className="block max-w-[240px] truncate" title={sale.address}>
          {sale.address}
        </span>
      ),
      area: sale.area ?? "—",
      totalQuantity: <span className="tabular-nums">{sale.totalQuantity}</span>,
      productNames: (
        <span
          className="block max-w-[220px] truncate"
          title={sale.productNames.join(", ") || undefined}
        >
          {sale.productNames.length ? sale.productNames.join(", ") : "—"}
        </span>
      ),
      brands: (
        <span
          className="block max-w-[180px] truncate"
          title={sale.brands.join(", ") || undefined}
        >
          {sale.brands.length ? sale.brands.join(", ") : "—"}
        </span>
      ),
      installmentCount: (
        <span className="tabular-nums">{sale.installmentCount}</span>
      ),
      firstDueDate: formatDate(sale.firstDueDate),
      firstInstallmentAmount: sale.firstInstallmentAmount
        ? formatLKR(sale.firstInstallmentAmount)
        : "—",
      nextUnpaidDueDate: formatDate(sale.nextUnpaidDueDate),
      finalDueDate: formatDate(sale.finalDueDate),
      finalInstallmentAmount: sale.finalInstallmentAmount
        ? formatLKR(sale.finalInstallmentAmount)
        : "—",
      totalReceived: (
        <span className="whitespace-nowrap tabular-nums">
          {formatLKR(sale.totalReceived)}
        </span>
      ),
      paymentCount: <span className="tabular-nums">{sale.paymentCount}</span>,
      latestPaymentDate: formatDate(sale.latestPaymentDate),
      latestPaymentAmount: sale.latestPaymentAmount
        ? formatLKR(sale.latestPaymentAmount)
        : "—",
      lastCollectedBy: sale.lastCollectedBy ?? "—",
      registeredAt: formatDate(sale.registeredAt),
      updatedAt: formatDate(sale.updatedAt),
    },
  }));

  async function openSale(id: string, origin?: HTMLTableRowElement) {
    const sale = sales.find((entry) => entry.id === id);
    if (!sale) return;
    const version = ++requestVersion.current;
    originRef.current = origin ?? null;
    setSelectedSale(sale);
    setDetails(null);
    setError("");
    setLoading(true);
    try {
      const result = await requestSaleDetails(id);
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
    void requestSaleDetails(saleId)
      .then((result) => {
        if (
          version === requestVersion.current &&
          selectedSale?.id === saleId &&
          result.success
        ) {
          setDetails(result.sale);
        }
      })
      .catch(() => undefined);
  }

  function closeDialog() {
    requestVersion.current += 1;
    setSelectedSale(null);
    requestAnimationFrame(() => originRef.current?.focus());
  }

  return (
    <>
      <DataTable
        fillHeight
        nowrap
        striped
        selectable
        selectionScope="sales"
        exportSelectedHref="/sales/exports/selected"
        exportFilename="sales-selected.csv"
        selectionActions={[
          {
            key: "view",
            label: "View",
            tone: "blue" as const,
            icon: <Eye className="size-3.5" />,
            singleOnly: true,
            onClick: (ids) => void openSale(ids[0]),
          },
          {
            key: "edit",
            label: "Edit",
            tone: "green" as const,
            icon: <Pencil className="size-3.5" />,
            singleOnly: true,
            onClick: (ids) => {
              const query = searchParams.toString();
              const returnTo = query ? `${pathname}?${query}` : pathname;
              router.push(
                `/sales/${encodeURIComponent(ids[0])}/edit?returnTo=${encodeURIComponent(returnTo)}`,
              );
            },
          },
          {
            key: "cancel",
            label: "Cancel Sale",
            tone: "amber" as const,
            icon: <Ban className="size-3.5" />,
            singleOnly: true,
            onClick: (ids) => {
              const query = searchParams.toString();
              const returnTo = query ? `${pathname}?${query}` : pathname;
              router.push(
                `/sales/${encodeURIComponent(ids[0])}/cancel?returnTo=${encodeURIComponent(returnTo)}`,
              );
            },
          },
          ...((role === "ADMIN" || role === "STAFF") ? [{
            key: "delete",
            label: "Delete",
            tone: "red" as const,
            icon: <Trash2 className="size-3.5" />,
            singleOnly: true,
            onClick: (ids: string[]) => void openDeletionReview(ids[0]),
          }] : []),
        ]}
        columns={columns}
        rows={rows}
        page={page}
        pageSize={params.pageSize}
        totalRows={totalRows}
        pageHref={(nextPage) =>
          buildSalesDirectoryUrl(
            { ...effectiveParams, page },
            { page: nextPage },
          )
        }
        sort={params.sort}
        direction={params.direction}
        sortHref={(key, direction) =>
          buildSalesDirectoryUrl(
            { ...effectiveParams, page },
            { page: 1, sort: key as SalesSort, direction },
          )
        }
        pageSizeOptions={[10, 25, 50, 100]}
        pageSizeHref={(pageSize) =>
          buildSalesDirectoryUrl(
            { ...effectiveParams, page },
            { page: 1, pageSize },
          )
        }
        emptyTitle="No sales found"
        emptyDescription="No sales match the current search and filters."
        onRowActivate={(id, origin) => void openSale(id, origin)}
      />

      <Dialog.Root
        open={Boolean(selectedSale)}
        onOpenChange={(open) => !open && closeDialog()}
      >
        <Dialog.Portal>
          <Dialog.Backdrop className="fixed inset-0 z-50 bg-black/60 backdrop-blur-[2px] data-closed:animate-out data-closed:fade-out-0 data-open:animate-in data-open:fade-in-0" />
          <Dialog.Viewport className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto p-3 sm:p-5">
            <Dialog.Popup className="flex max-h-[92vh] w-full max-w-6xl flex-col overflow-hidden rounded-xl border border-border bg-background shadow-2xl outline-none data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border/70 px-4 py-3.5 sm:px-5">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Dialog.Title className="text-base font-semibold">
                      Bill {selectedSale?.billNumber}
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
                    {selectedSale?.customerName}
                    {selectedSale
                      ? ` · ${formatDate(selectedSale.saleDate)}`
                      : ""}
                  </Dialog.Description>
                </div>
                <div className="flex max-w-full flex-wrap items-center justify-end gap-2">
                  {details && (
                    <>
                      {details.status === "ACTIVE" &&
                        !details.suspended &&
                        (!details.cancellation ||
                          !ACTIVE_CANCELLATION_STATUSES.some(
                            (status) => status === details.cancellation?.status,
                          )) && (
                          <Link
                            href={`/collections?mode=record&record=${details.id}`}
                            className={`${buttonVariants({ size: "sm" })} min-h-9`}
                          >
                            Record Collection
                          </Link>
                        )}
                      <Link
                        href={`/collections?view=payments&bill=${details.id}`}
                        className={`${buttonVariants({ variant: "outline", size: "sm" })} min-h-9`}
                      >
                        Payment History
                      </Link>
                      <SaleCollectionActions
                        key={details.id}
                        saleId={details.id}
                        onChanged={() => refreshDetails(details.id)}
                      />
                    </>
                  )}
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
              <div className="overflow-y-auto p-4 sm:p-5">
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
                    {error}
                  </div>
                )}
                {!loading && details && (
                  <>
                    <DetailsContent
                      key={details.id}
                      sale={details}
                      allowAssociationMutations
                    />
                  </>
                )}
              </div>
            </Dialog.Popup>
          </Dialog.Viewport>
        </Dialog.Portal>
      </Dialog.Root>
      <ConfirmationDialog
        open={deletionOpen}
        title="Permanently delete sale?"
        description="This permanently removes the live sale record. It is not a cancellation. Historical payment, inventory, commission, settlement, vehicle and registration evidence is retained."
        confirmLabel="Delete permanently"
        cancelLabel="Keep sale"
        pending={deletionPending}
        confirmDisabled={!deletion || !deletion.writeEnabled || deletion.plan.blockers.length > 0 ||
          (role === "STAFF" && !deletionPassword.trim()) ||
          Boolean(deletion?.plan.postedPayments.some(payment => !deletionPaymentEvidence[payment.id]?.kind ||
            (deletionPaymentEvidence[payment.id]?.kind === "VERIFIED_REFUND" && !deletionPaymentEvidence[payment.id]?.reference.trim()))) ||
          Boolean(deletion?.plan.advanceNeedsEvidence && (!deletionAdvanceEvidence.kind ||
            (deletionAdvanceEvidence.kind === "VERIFIED_REFUND" && !deletionAdvanceEvidence.reference.trim())))}
        pendingLabel="Deleting sale..."
        compact
        onConfirm={() => void confirmDeletion()}
        onCancel={() => { if (!deletionPending) { setDeletionOpen(false); setDeletion(null); } }}
      >
        {deletionError && <p className="rounded-md border border-destructive/30 bg-destructive/5 p-2 text-xs text-destructive" role="alert">{deletionError}</p>}
        {!deletion && !deletionError && <p className="text-sm text-muted-foreground">No deletion review is available.</p>}
        {deletion && <div className="space-y-3 text-sm">
          {!deletion.writeEnabled && <p className="rounded-md border border-amber-500/30 bg-amber-500/5 p-2 text-xs text-muted-foreground">Permanent deletion is disabled until the forward migration and runtime acceptance gates pass.</p>}
          <dl className="grid grid-cols-2 gap-x-3 gap-y-1 rounded-md border bg-muted/20 p-2 text-xs">
            <dt className="text-muted-foreground">Bill</dt><dd className="font-medium">{deletion.plan.billNumber}</dd>
            <dt className="text-muted-foreground">Status</dt><dd>{labelStatus(deletion.plan.status)}</dd>
            <dt className="text-muted-foreground">Total</dt><dd>{formatLKR(deletion.plan.totalAmount)}</dd>
            <dt className="text-muted-foreground">Posted payments</dt><dd>{deletion.plan.postedPayments.length}</dd>
            <dt className="text-muted-foreground">Inventory movements</dt><dd>{deletion.plan.inventoryMovementCount}</dd>
            <dt className="text-muted-foreground">Vehicle history events</dt><dd>{deletion.plan.vehicleEventCount}</dd>
            <dt className="text-muted-foreground">Commission sources retained</dt><dd>{deletion.plan.commissionSourceCount}</dd>
          </dl>
          {deletion.plan.blockers.length > 0 && <ul className="list-disc space-y-1 pl-5 text-xs text-destructive">{deletion.plan.blockers.map(blocker => <li key={blocker}>{blocker}</li>)}</ul>}
          {(deletion.plan.postedPayments.length > 0 || deletion.plan.advanceNeedsEvidence) &&
            <p className="text-xs text-muted-foreground">{deletion.plan.unallocatedVerifiedRefundCount > 0
              ? "Recorded refunds are not allocated to this specific payment or down payment, so they cannot be used here."
              : "A refund can be used here only when recorded evidence links it to this specific payment or down payment."}</p>}
          {deletion.plan.postedPayments.map(payment => <div key={payment.id} className="grid gap-2 rounded-md border p-2 sm:grid-cols-2">
            <p className="text-xs sm:col-span-2">Posted payment {formatLKR(payment.amount)} on {formatDate(payment.date)} must be reconciled through the recorded financial workflow.</p>
            <label className="flex flex-col gap-1.5 text-xs"><span>Disposition</span><AppSelect value={deletionPaymentEvidence[payment.id]?.kind ?? ""} placeholder="Choose disposition" options={[{ value: "RECONCILED", label: "Reconciled" }]} onValueChange={value => setDeletionPaymentEvidence(current => ({ ...current, [payment.id]: { kind: value as SaleDeletionPaymentEvidence["kind"], reference: "" } }))} /></label>
          </div>)}
          {deletion.plan.advanceNeedsEvidence && <div className="grid gap-2 rounded-md border p-2 sm:grid-cols-2">
            <p className="text-xs sm:col-span-2">Down payment {formatLKR(deletion.plan.advancePayment)} must be reconciled through the recorded financial workflow.</p>
            <label className="flex flex-col gap-1.5 text-xs"><span>Disposition</span><AppSelect value={deletionAdvanceEvidence.kind} placeholder="Choose disposition" options={[{ value: "RECONCILED", label: "Reconciled" }]} onValueChange={value => setDeletionAdvanceEvidence(current => ({ ...current, kind: value as SaleDeletionPaymentEvidence["kind"], reference: "" }))} /></label>
          </div>}
          <p className="text-xs text-muted-foreground">No stock return or refund is created by deletion. Existing inventory and financial evidence remains preserved.</p>
          <label className="flex flex-col gap-1.5 text-xs"><span>Deletion reason (optional)</span><AppInput maxLength={2000} value={deletionReason} onChange={event => setDeletionReason(event.target.value)} /></label>
          {role === "STAFF" && <label className="flex flex-col gap-1.5 text-xs"><span>Administrator password</span><AppInput type="password" autoComplete="current-password" value={deletionPassword} onChange={event => setDeletionPassword(event.target.value)} /></label>}
        </div>}
      </ConfirmationDialog>
    </>
  );
}
