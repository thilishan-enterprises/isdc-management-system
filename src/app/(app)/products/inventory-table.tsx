import type { ReactNode } from "react";
import { HeaderBackLink } from "@/components/common/header-back-link";
import { buttonVariants } from "@/components/ui/button";
import { UnsavedChangesLink } from "@/components/common/unsaved-changes-guard";
import { DataTable, type DataTableColumn, type DataTableRow } from "@/components/common/data-table";
import { DataTableToolbar, type DataTableFilter } from "@/components/common/data-table-toolbar";
import { inventoryHref, inventoryPage, pageLength, type InventoryParams } from "@/lib/inventory-views";
import { InventoryMenu } from "./inventory-controls";
import { CatalogSelectionActions, type CatalogScope } from "./catalog-selection";

export const inventoryLink = (href: string, label: string, primary = false) =>
  <UnsavedChangesLink href={href} className={buttonVariants({ size: "sm", variant: primary ? "default" : "outline" })}>{label}</UnsavedChangesLink>;
export function InventoryBackLink({ href = "/products", children = "Products directory" }: { href?: string; children?: ReactNode }) {
  return <HeaderBackLink href={href}>{children}</HeaderBackLink>;
}
export function inventoryMoney(price: string) {
  const negative = price.startsWith("-");
  const [whole, fraction = ""] = (negative ? price.slice(1) : price).split(".");
  const cents = BigInt(whole) * BigInt(100) + BigInt(fraction.slice(0, 2).padEnd(2, "0"))
    + BigInt((fraction[2] ?? "0") >= "5" ? 1 : 0);
  return "LKR " + (negative ? "-" : "") + (cents / BigInt(100)).toLocaleString("en-LK") + "." + (cents % BigInt(100)).toString().padStart(2, "0");
}
export function InventoryExport({ params, scope, product, label = "Export" }: { params: InventoryParams; scope: string; product?: string; label?: string }) {
  return <InventoryMenu label={label} links={["xlsx", "csv"].map(format => ({ href: inventoryHref("/products/export", params, {
    scope, format, page: "", product: product ?? "",
  }), label: format === "xlsx" ? "Download Excel" : "Download CSV" }))} />;
}
export function InventoryState({ children, tone = "neutral" }: { children: ReactNode; tone?: "neutral" | "good" | "warning" | "bad" }) {
  const colors = {
    neutral: "bg-muted text-muted-foreground",
    good: "bg-emerald-500/10 text-emerald-800 dark:text-emerald-300",
    warning: "bg-amber-500/10 text-amber-800 dark:text-amber-300",
    bad: "bg-destructive/10 text-destructive",
  };
  return <span className={`inline-flex max-w-full items-center gap-1.5 rounded-md px-2 py-0.5 font-medium ${colors[tone]}`}>
    <span className="size-1.5 shrink-0 rounded-full bg-current" aria-hidden="true" />{children}
  </span>;
}
export function InventoryTable({ path, params, columns, rows, paginate = true, scope, pageParam = "page", emptyTitle = "No matching records" }: {
  path: string; params: InventoryParams; columns: DataTableColumn[]; rows: DataTableRow[]; paginate?: boolean; scope?: CatalogScope;
  pageParam?: string; emptyTitle?: string;
}) {
  return <DataTable columns={columns} rows={paginate ? rows.slice(0, pageLength) : rows} page={inventoryPage({page:params[pageParam]})} pageSize={pageLength}
    hasNextPage={rows.length > pageLength} pageHref={page => inventoryHref(path, params, { [pageParam]: String(page) })}
    hidePagination={!paginate} emptyTitle={emptyTitle} nowrap selectable={Boolean(scope)}
    selectionScope={scope ? "catalogue" : undefined} selectionContent={scope ? <CatalogSelectionActions scope={scope} /> : undefined} />;
}
export function InventoryToolbar({ children, filters, placeholder = "Search products" }: {
  children?: ReactNode; filters?: DataTableFilter[]; placeholder?: string;
}) {
  return <DataTableToolbar standalone searchPlaceholder={placeholder} filters={filters} actions={children} />;
}
export const inventoryFilter = (name: string, label: string, options: [string, string][]): DataTableFilter => ({
  name, label, placeholder: label, options: options.map(([value, label]) => ({ value, label })),
});

