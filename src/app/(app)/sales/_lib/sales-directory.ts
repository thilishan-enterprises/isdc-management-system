import { directoryPageSize } from "@/lib/directory-pagination";
import { parseMoneyToCents } from "./calculations";
import { SALES_SEARCH_MODES, type SalesSearchMode } from "./sales-search";

export type { SalesSearchMode } from "./sales-search";
import type { Prisma } from "@/generated/prisma/client";

export const SALES_STATUSES = [
  "ALL",
  "ACTIVE",
  "COLLECTIONS_SUSPENDED",
  "PAID",
  "CANCELLED",
  "WRITTEN_OFF",
] as const;

export const SALES_SORTS = [
  "bill",
  "customer",
  "nic",
  "date",
  "salesman",
  "total",
  "advance",
  "status",
  "registered",
] as const;

export const SALES_OPTIONAL_COLUMNS = [
  "additionalMobile",
  "address",
  "area",
  "totalQuantity",
  "productNames",
  "brands",
  "totalReceived",
  "installmentCount",
  "firstDueDate",
  "firstInstallmentAmount",
  "nextUnpaidDueDate",
  "finalDueDate",
  "finalInstallmentAmount",
  "paymentCount",
  "latestPaymentDate",
  "latestPaymentAmount",
  "lastCollectedBy",
  "registeredAt",
  "updatedAt",
] as const;

export type SalesStatusFilter = (typeof SALES_STATUSES)[number];
export function salesStatusWhere(status: SalesStatusFilter) {
  if (status === "ALL") return {};
  if (status === "COLLECTIONS_SUSPENDED") return { status: "ACTIVE" as const, collectionSuspendedAt: { not: null } };
  if (status === "ACTIVE") return { status, collectionSuspendedAt: null };
  return { status };
}
export type SalesSort = (typeof SALES_SORTS)[number];
export type SalesOptionalColumn = (typeof SALES_OPTIONAL_COLUMNS)[number];

export function salesDirectoryOrderBy(sort: SalesSort, direction: "asc" | "desc"): Prisma.SaleOrderByWithRelationInput[] {
  const primary: Prisma.SaleOrderByWithRelationInput =
    sort === "bill" ? { billNumber: direction }
      : sort === "customer" ? { customer: { fullName: direction } }
        : sort === "nic" ? { customer: { nic: direction } }
          : sort === "salesman" ? { salesEmployee: { fullName: direction } }
            : sort === "total" ? { totalAmount: direction }
              : sort === "advance" ? { advancePayment: direction }
                : sort === "status" ? { status: direction }
                  : sort === "registered" ? { createdAt: direction }
                    : { saleDate: direction };
  return sort === "registered"
    ? [primary, { id: "desc" }]
    : [primary, { createdAt: "desc" }, { id: "desc" }];
}

export const SALES_DIRECTORY_COLUMN_ORDER = [
  "bill",
  "customer",
  "nic",
  "mobile",
  "additionalMobile",
  "address",
  "area",
  "date",
  "salesman",
  "productLines",
  "totalQuantity",
  "productNames",
  "brands",
  "total",
  "advance",
  "collected",
  "totalReceived",
  "outstanding",
  "progress",
  "installmentCount",
  "firstDueDate",
  "firstInstallmentAmount",
  "nextUnpaidDueDate",
  "finalDueDate",
  "finalInstallmentAmount",
  "paymentCount",
  "latestPaymentDate",
  "latestPaymentAmount",
  "lastCollectedBy",
  "status",
  "registeredAt",
  "updatedAt",
] as const;

export type SalesDirectoryColumn =
  (typeof SALES_DIRECTORY_COLUMN_ORDER)[number];

export const SALES_DEFAULT_COLUMNS = SALES_DIRECTORY_COLUMN_ORDER.filter(
  (key) => !SALES_OPTIONAL_COLUMNS.includes(key as SalesOptionalColumn),
);

export function equalSalesColumnSelection(
  left: SalesOptionalColumn[],
  right: SalesOptionalColumn[],
) {
  return (
    left.length === right.length && left.every((key, index) => key === right[index])
  );
}

export function applySalesColumnSelectionToQuery(
  currentQuery: string,
  applied: SalesOptionalColumn[],
  next: SalesOptionalColumn[],
) {
  if (equalSalesColumnSelection(applied, next)) {
    return { changed: false, query: currentQuery };
  }

  const query = new URLSearchParams(currentQuery);
  if (next.length) query.set("columns", next.join(","));
  else query.delete("columns");
  query.delete("page");
  return { changed: true, query: query.toString() };
}

export function setSalesOptionalColumnVisibility(
  current: SalesOptionalColumn[],
  column: SalesOptionalColumn,
  visible: boolean,
) {
  const selected = new Set(current);
  if (visible) selected.add(column);
  else selected.delete(column);
  return SALES_OPTIONAL_COLUMNS.filter((key) => selected.has(key));
}

export type RawSalesDirectoryParams = {
  q?: string;
  searchMode?: string;
  status?: string;
  salesman?: string;
  area?: string;
  saleFrom?: string;
  saleTo?: string;
  sort?: string;
  direction?: string;
  size?: string;
  page?: string;
  columns?: string;
  stats?: string;
};

function validCalendarDate(value: unknown) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return "";
  }
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
    ? value
    : "";
}

export function parseSalesDirectoryParams(raw: RawSalesDirectoryParams) {
  const requestedPage = Number(raw.page ?? "1");
  const optionalSet = new Set<string>(SALES_OPTIONAL_COLUMNS);
  const saleFrom = validCalendarDate(raw.saleFrom?.trim());
  const requestedSaleTo = validCalendarDate(raw.saleTo?.trim());
  const saleTo = saleFrom && requestedSaleTo && requestedSaleTo >= saleFrom ? requestedSaleTo : "";

  return {
    q: typeof raw.q === "string" ? raw.q.trim().slice(0, 150) : "",
    searchMode: SALES_SEARCH_MODES.includes(raw.searchMode as SalesSearchMode)
      ? (raw.searchMode as SalesSearchMode)
      : "customer",
    status: SALES_STATUSES.includes(raw.status as SalesStatusFilter)
      ? (raw.status as SalesStatusFilter)
      : "ALL",
    salesman:
      typeof raw.salesman === "string"
        ? raw.salesman.trim().slice(0, 100)
        : "",
    area:
      typeof raw.area === "string" ? raw.area.trim().slice(0, 150) : "",
    saleFrom,
    saleTo,
    sort: SALES_SORTS.includes(raw.sort as SalesSort)
      ? (raw.sort as SalesSort)
      : "registered",
    direction: raw.direction === "asc" ? ("asc" as const) : ("desc" as const),
    page:
      Number.isSafeInteger(requestedPage) && requestedPage > 0
        ? requestedPage
        : 1,
    pageSize: directoryPageSize(raw.size),
    optionalColumns: Array.from(
      new Set(
        String(raw.columns ?? "")
          .split(",")
          .filter((key): key is SalesOptionalColumn => optionalSet.has(key)),
      ),
    ),
    statisticsVisible: raw.stats !== "hidden",
  };
}

export function buildSalesDirectoryUrl(
  params: ReturnType<typeof parseSalesDirectoryParams>,
  overrides: Partial<{
    page: number;
    pageSize: number;
    sort: SalesSort;
    direction: "asc" | "desc";
  }> = {},
) {
  const query = new URLSearchParams();
  const page = overrides.page ?? params.page;
  const pageSize = overrides.pageSize ?? params.pageSize;
  const sort = overrides.sort ?? params.sort;
  const direction = overrides.direction ?? params.direction;

  if (params.q) query.set("q", params.q);
  if (params.searchMode === "bill") query.set("searchMode", params.searchMode);
  if (params.status !== "ALL") query.set("status", params.status);
  if (params.salesman) query.set("salesman", params.salesman);
  if (params.area) query.set("area", params.area);
  if (params.saleFrom) query.set("saleFrom", params.saleFrom);
  if (params.saleTo) query.set("saleTo", params.saleTo);
  if (page > 1) query.set("page", String(page));
  query.set("size", String(pageSize));
  query.set("sort", sort);
  query.set("direction", direction);
  if (params.optionalColumns.length) {
    query.set("columns", params.optionalColumns.join(","));
  }
  if (!params.statisticsVisible) query.set("stats", "hidden");

  return `/sales?${query.toString()}`;
}

export function calculateSalesFinancialSummary(input: {
  saleTotal: string;
  advance: string;
  postedCollections: string;
}) {
  const saleTotalCents = parseMoneyToCents(input.saleTotal) ?? 0;
  const advanceCents = parseMoneyToCents(input.advance) ?? 0;
  const postedCollectionsCents =
    parseMoneyToCents(input.postedCollections) ?? 0;
  const totalReceivedCents = advanceCents + postedCollectionsCents;
  const outstandingCents = Math.max(0, saleTotalCents - totalReceivedCents);
  const progress =
    saleTotalCents === 0
      ? 100
      : Math.min(100, (totalReceivedCents / saleTotalCents) * 100);

  return { totalReceivedCents, outstandingCents, progress };
}
