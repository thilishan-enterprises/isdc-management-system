"use client";

import { useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Dialog } from "@base-ui/react/dialog";
import Link from "next/link";
import { Ban, Eye, Pencil, X } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { ACTIVE_CANCELLATION_STATUSES } from "@/lib/sale-cancellation";
import {
  DataTable,
  type DataTableColumn,
  type DataTableRow,
} from "@/components/common/data-table";
import { WhatsAppPhone } from "@/components/common/whatsapp-phone";
import { getRecentSaleDetails, type RecentSaleDetails } from "../actions";
import { DetailsContent, StatusBadge } from "./recent-sales-table";
import { SaleCollectionActions } from "./sale-collection-actions";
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
  if (status === "COLLECTIONS_SUSPENDED") return "border-amber-500/20 bg-amber-500/10 text-amber-800 dark:text-amber-300";
  if (status === "PAID") {
    return "border-emerald-500/20 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400";
  }
  if (status === "CANCELLED" || status === "WRITTEN_OFF") {
    return "border-destructive/20 bg-destructive/10 text-destructive";
  }
  return "border-blue-500/20 bg-blue-500/10 text-blue-700 dark:text-blue-400";
}

function labelStatus(status: string) {
  return status
    .toLowerCase()
    .replaceAll("_", " ")
    .replace(/\b\w/g, (character) => character.toUpperCase());
}

export function SalesDirectoryTable({
  sales,
  params,
  page,
  totalRows,
}: {
  sales: SalesDirectoryRow[];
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
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const requestVersion = useRef(0);
  const originRef = useRef<HTMLTableRowElement | null>(null);
  const { optionalColumns } = useSalesDirectoryPreferences();
  const optional = new Set(optionalColumns);
  const effectiveParams = { ...params, optionalColumns };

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
      header: "Product Line Count",
      align: "center",
      className: "min-w-[125px]",
    },
    {
      key: "salesman",
      header: "Salesman",
      sortable: true,
      className: "min-w-[150px]",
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
      nic: (
        <span className="font-mono text-muted-foreground">
          {sale.nic}
        </span>
      ),
      mobile: <WhatsAppPhone phone={sale.mobile} />,
      date: (
        <span className="whitespace-nowrap">
          {formatDate(sale.saleDate)}
        </span>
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
      const result = await getRecentSaleDetails(id);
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
        selectable
        selectionScope="sales"
        exportSelectedHref="/sales/exports/selected"
        exportFilename="sales-selected.csv"
        selectionActions={[
          {
            key: "view",
            label: "View",
            icon: <Eye className="size-3.5" />,
            singleOnly: true,
            onClick: (ids) => void openSale(ids[0]),
          },
          {
            key: "edit",
            label: "Edit",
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
              <div className="flex items-start justify-between gap-3 border-b border-border/70 px-4 py-3.5 sm:px-5">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <Dialog.Title className="text-base font-semibold">
                      Bill {selectedSale?.billNumber}
                    </Dialog.Title>
                    {details && <StatusBadge status={details.suspended ? "COLLECTIONS_SUSPENDED" : details.status} />}
                  </div>
                  <Dialog.Description className="mt-1 text-xs text-muted-foreground">
                    {selectedSale?.customerName}
                    {selectedSale
                      ? ` · ${formatDate(selectedSale.saleDate)}`
                      : ""}
                  </Dialog.Description>
                </div>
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
                {!loading && details && <>
                  <div className="mb-3 flex flex-wrap gap-2">
                    {details.status === "ACTIVE" && !details.suspended && (!details.cancellation || !ACTIVE_CANCELLATION_STATUSES.some(status => status === details.cancellation?.status)) &&
                      <Link href={`/collections?mode=record&record=${details.id}`} className={buttonVariants({ size: "sm" })}>Record Collection</Link>}
                    <Link href={`/collections?view=payments&bill=${details.id}`} className={buttonVariants({ variant: "outline", size: "sm" })}>Payment History</Link>
                  </div>
                  <div className="mb-3">
                    <SaleCollectionActions key={details.id} saleId={details.id}
                      onChanged={() => { void getRecentSaleDetails(details.id).then(next => { if (next.success) setDetails(next.sale); }); }} />
                  </div>
                  <DetailsContent sale={details} />
                </>}
              </div>
            </Dialog.Popup>
          </Dialog.Viewport>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  );
}
