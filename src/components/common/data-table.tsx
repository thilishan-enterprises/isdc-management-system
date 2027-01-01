//
import type { ReactNode } from "react";
import Link from "next/link";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
} from "lucide-react";
import {
  DataTableToolbar,
  type DataTableFilter,
} from "@/components/common/data-table-toolbar";
import { DataTableRows } from "@/components/common/data-table-rows";
import { DataTablePageSize } from "@/components/common/data-table-page-size";
import type { DataTableSelectionAction } from "@/components/common/data-table-selection-toolbar";
import { directoryPageSizes } from "@/lib/directory-pagination";

export type DataTableColumn = {
  key: string;
  header: string;
  className?: string;
  align?: "left" | "center" | "right";
  sortable?: boolean;
  sticky?: "left";
};

export type DataTableRow = {
  id: string;
  href?: string;
  cells: Record<string, ReactNode>;
  details?: ReactNode;
  detailsColumn?: string;
  detailsLabel?: string;
};

export type DataTableExportRow = Record<string, string | number | null>;

type DataTableProps = {
  columns: DataTableColumn[];
  rows: DataTableRow[];
  title?: string;
  description?: string;
  actions?: ReactNode;

  exportAllHref?: string;

  // Server endpoint for exporting selected records
  // across multiple pages.
  exportSelectedHref?: string;

  searchable?: boolean;
  searchPlaceholder?: string;
  filters?: DataTableFilter[];

  page: number;
  pageSize: number;
  totalRows?: number;
  hasNextPage?: boolean;
  hidePagination?: boolean;
  pageHref: (page: number) => string;

  sort?: string;
  direction?: "asc" | "desc";
  sortHref?: (key: string, direction: "asc" | "desc") => string;

  pageSizeOptions?: number[];
  pageSizeHref?: (size: number) => string;

  selectable?: boolean;
  exportRows?: DataTableExportRow[];
  exportFilename?: string;
  selectionActions?: DataTableSelectionAction[];
  showExportSelected?: boolean;

  fillHeight?: boolean;
  nowrap?: boolean;

  emptyTitle?: string;
  emptyDescription?: string;

  customerManagementRole?: "ADMIN" | "STAFF";
  onRowActivate?: (rowId: string, origin: HTMLTableRowElement) => void;
  selectionScope?: "sales" | "catalogue";
  selectionContent?: ReactNode;
  selectionToolbarExternal?: boolean;
  striped?: boolean;
};

export function DataTable({
  columns,
  rows,
  title,
  description,
  actions,
  searchable = false,
  searchPlaceholder = "Search records...",
  filters = [],
  page,
  pageSize,
  totalRows,
  hasNextPage,
  hidePagination = false,
  pageHref,
  sort = "",
  direction = "asc",
  sortHref,
  pageSizeOptions = directoryPageSizes,
  pageSizeHref,
  selectable = false,
  exportRows,
  exportAllHref,
  exportSelectedHref,
  exportFilename = "records.csv",
  selectionActions = [],
  showExportSelected = true,
  fillHeight = false,
  nowrap = false,
  emptyTitle = "No records found",
  emptyDescription = "Try changing your search or filters.",
  customerManagementRole,
  onRowActivate,
  selectionScope,
  selectionContent,
  selectionToolbarExternal,
  striped = false,
}: DataTableProps) {
  const totalPages = totalRows === undefined ? null : Math.max(1, Math.ceil(totalRows / pageSize));

  const currentPage = totalPages === null ? Math.max(1, page) : Math.min(Math.max(1, page), totalPages);

  const start = (totalRows ?? rows.length) === 0 ? 0 : (currentPage - 1) * pageSize + 1;

  const end = totalRows === undefined ? (rows.length ? start + rows.length - 1 : 0) : Math.min(currentPage * pageSize, totalRows);

  const displayColumns = columns.map((column) => {
    if (!column.sortable || !sortHref) {
      return column;
    }

    const active = sort === column.key;

    const nextDirection = active && direction === "asc" ? "desc" : "asc";

    return {
      ...column,
      header: (
        <Link
          href={sortHref(column.key, nextDirection)}
          scroll={false}
          className="inline-flex cursor-pointer items-center gap-1.5 hover:text-foreground"
        >
          {column.header}

          {active ? (
            direction === "asc" ? (
              <ArrowUp className="size-3.5" />
            ) : (
              <ArrowDown className="size-3.5" />
            )
          ) : (
            <ArrowUpDown className="size-3.5 opacity-50" />
          )}
        </Link>
      ),
    };
  });

  return (
    <div
      data-directory-table={fillHeight ? "" : undefined}
      className={[
        "min-w-0 overflow-hidden border border-border/70 bg-card shadow-sm",
        fillHeight
          ? "flex min-h-0 flex-1 flex-col rounded-xl"
          : "rounded-xl",
      ].join(" ")}
    >
      {(title || description || actions) && (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-border/70 px-4 py-4 sm:px-5">
          <div className="space-y-1">
            {title && (
              <h2 className="text-base font-semibold tracking-tight">
                {title}
              </h2>
            )}

            {description && (
              <p className="text-xs text-muted-foreground">{description}</p>
            )}
          </div>

          {actions}
        </div>
      )}

      {searchable && (
        <div className="shrink-0">
          <DataTableToolbar
            searchPlaceholder={searchPlaceholder}
            filters={filters}
          />
        </div>
      )}

      <DataTableRows
        columns={displayColumns}
        rows={rows}
        selectable={selectable}
        exportRows={exportRows}
        exportAllHref={exportAllHref}
        exportSelectedHref={exportSelectedHref}
        exportFilename={exportFilename}
        selectionActions={selectionActions}
        showExportSelected={showExportSelected}
        fillHeight={fillHeight}
        nowrap={nowrap}
        customerManagementRole={customerManagementRole}
        onRowActivate={onRowActivate}
        selectionScope={selectionScope}
        selectionContent={selectionContent}
        selectionToolbarExternal={selectionToolbarExternal}
        striped={striped}
        emptyTitle={emptyTitle}
        emptyDescription={emptyDescription}
      />

      {!hidePagination && <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-border/70 bg-muted/10 px-4 py-3 sm:px-5">
        <div className="flex flex-wrap items-center gap-4">
          <p className="text-xs text-muted-foreground">
            Showing{" "}
            <span className="font-medium text-foreground">
              {start}–{end}
            </span>{" "}
            {totalRows !== undefined && <>of{" "}
            <span className="font-medium text-foreground">
              {totalRows.toLocaleString("en-LK")}
            </span>{" "}
            </>}records
          </p>

          {pageSizeHref && (
            <DataTablePageSize
              value={pageSize}
              options={pageSizeOptions.map((size) => ({
                value: String(size),
                label: String(size),
                href: pageSizeHref(size),
              }))}
            />
          )}
        </div>

        <div className="flex items-center gap-2">
          <span className="mr-2 text-xs text-muted-foreground">
            Page {currentPage}{totalPages !== null && ` of ${totalPages}`}
          </span>
          {totalPages !== null && totalPages > 1 && <PageEdge href={currentPage > 1 ? pageHref(1) : undefined} label="First page">
            <ChevronsLeft className="size-4" />
          </PageEdge>}

          {currentPage > 1 ? (
            <Link
              href={pageHref(currentPage - 1)}
              scroll={false}
              aria-label="Previous page"
              className="inline-flex size-8 items-center justify-center rounded-lg border border-input bg-background hover:bg-muted"
            >
              <ChevronLeft className="size-4" />
            </Link>
          ) : (
            <span className="inline-flex size-8 cursor-not-allowed items-center justify-center rounded-lg border border-border/60 text-muted-foreground/40">
              <ChevronLeft className="size-4" />
            </span>
          )}

          {(totalPages === null ? hasNextPage : currentPage < totalPages) ? (
            <Link
              href={pageHref(currentPage + 1)}
              scroll={false}
              aria-label="Next page"
              className="inline-flex size-8 items-center justify-center rounded-lg border border-input bg-background hover:bg-muted"
            >
              <ChevronRight className="size-4" />
            </Link>
          ) : (
            <span className="inline-flex size-8 cursor-not-allowed items-center justify-center rounded-lg border border-border/60 text-muted-foreground/40">
              <ChevronRight className="size-4" />
            </span>
          )}
          {totalPages !== null && totalPages > 1 && <PageEdge href={currentPage < totalPages ? pageHref(totalPages) : undefined} label="Last page">
            <ChevronsRight className="size-4" />
          </PageEdge>}
        </div>
      </div>}
    </div>
  );
}

function PageEdge({ href, label, children }: { href?: string; label: string; children: ReactNode }) {
  return href ? <Link href={href} scroll={false} aria-label={label}
    className="inline-flex size-8 items-center justify-center rounded-lg border border-input bg-background hover:bg-muted">{children}</Link> :
    <span aria-label={label} aria-disabled="true" className="inline-flex size-8 items-center justify-center rounded-lg border border-border/60 text-muted-foreground/40">{children}</span>;
}
