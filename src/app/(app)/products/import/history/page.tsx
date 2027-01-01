import { Suspense } from "react";
import Link from "next/link";
import { Boxes, FileSpreadsheet, PackageCheck } from "lucide-react";
import { DirectoryContent } from "@/components/layout/page-workspace";
import { UnsavedChangesLink } from "@/components/common/unsaved-changes-guard";
import { buttonVariants } from "@/components/ui/button";
import { directoryReadPage } from "@/lib/directory-pagination";
import { prisma } from "@/lib/prisma";
import { inventoryAccess, inventoryHref, inventoryParam, type InventoryParams } from "@/lib/inventory-views";
import type { InventoryResult } from "@/lib/product-inventory";
import { InventoryExport, InventoryState, InventoryTable, InventoryToolbar, inventoryFilter } from "../../inventory-table";
import { InventoryLoadingState } from "../../inventory-loading-state";
import { InventoryMenu } from "../../inventory-controls";

export default function ImportHistory({ searchParams }: { searchParams: Promise<InventoryParams> }) {
  return <Suspense fallback={<InventoryLoadingState label="import history" />}><Content searchParams={searchParams} /></Suspense>;
}

async function Content({ searchParams }: { searchParams: Promise<InventoryParams> }) {
  await inventoryAccess();
  const params = await searchParams;
  const q = inventoryParam(params, "q");
  const id = inventoryParam(params, "id");
  const kind = inventoryParam(params, "kind");
  const returnTo = encodeURIComponent(inventoryHref("/products/import/history", params, {}));
  const where = {
    kind: { in: kind === "PRODUCT_IMPORT" || kind === "STOCK_IMPORT" ? [kind] : ["PRODUCT_IMPORT", "STOCK_IMPORT"] },
    ...(id ? { id } : {}),
    ...(q ? { filename: { contains: q, mode: "insensitive" as const } } : {}),
  };
  const { window, rows } = await directoryReadPage(
    params,
    prisma.inventoryCommand.count({ where }),
    (skip, take) => prisma.inventoryCommand.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip,
      take,
      select: {
        id: true,
        kind: true,
        filename: true,
        result: true,
        createdAt: true,
        actor: { select: { username: true } },
      },
    }),
  );

  return <DirectoryContent>
    <InventoryToolbar
      placeholder="Find by workbook filename"
      filters={[inventoryFilter("kind", "Import type", [["PRODUCT_IMPORT", "Products"], ["STOCK_IMPORT", "Stock receipts"]])]}
    >
      {id && <UnsavedChangesLink href="/products/import/history" className={buttonVariants({ size: "lg", variant: "outline" })}>All imports</UnsavedChangesLink>}
      <InventoryExport params={params} scope="imports" />
      <InventoryMenu
        label="Import"
        links={[
          { href: `/products/import?returnTo=${returnTo}`, label: "Import products" },
          { href: `/products/import?kind=stock&returnTo=${returnTo}`, label: "Import stock receipts" },
        ]}
      />
    </InventoryToolbar>
    <InventoryTable
      path="/products/import/history"
      params={params}
      window={window}
      fillHeight
      columns={[
        { key: "file", header: "Workbook", className: "max-w-64 whitespace-normal break-all" },
        { key: "type", header: "Type" },
        { key: "actor", header: "Imported by" },
        { key: "date", header: "Recorded" },
        { key: "rows", header: "Rows", align: "right" },
        { key: "summary", header: "Result" },
        { key: "detail", header: "Details", align: "center" },
      ]}
      rows={rows.map((row) => {
        const result = row.result as InventoryResult;
        const stockImport = row.kind === "STOCK_IMPORT";
        const resultParts = stockImport
          ? [result.items === undefined ? undefined : `${result.items.toLocaleString("en-LK")} items`, result.units === undefined ? undefined : `${result.units.toLocaleString("en-LK")} units`]
          : [result.products === undefined ? undefined : `${result.products.toLocaleString("en-LK")} products`, result.variants === undefined ? undefined : `${result.variants.toLocaleString("en-LK")} variants`, result.units === undefined ? undefined : `${result.units.toLocaleString("en-LK")} recorded units`, result.deferred === undefined ? undefined : `${result.deferred.toLocaleString("en-LK")} uninitialized items`].filter((part): part is string => Boolean(part));
        const metrics = stockImport
          ? [{ label: "Items", value: result.items }, { label: "Received units", value: result.units }]
          : [{ label: "Products", value: result.products }, { label: "Variants", value: result.variants }, { label: "Recorded units", value: result.units }, ...(result.deferred === undefined ? [] : [{ label: "Uninitialized items", value: result.deferred }])];
        return {
          id: row.id,
          detailsColumn: "detail",
          detailsLabel: row.filename ?? row.id,
          cells: {
            file: <span className="font-medium">{row.filename ?? "—"}</span>,
            type: <span className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs font-medium ${stockImport ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200" : "border-blue-500/25 bg-blue-500/10 text-blue-800 dark:text-blue-200"}`}>
              {stockImport ? <PackageCheck className="size-3.5" aria-hidden="true" /> : <FileSpreadsheet className="size-3.5" aria-hidden="true" />}
              {stockImport ? "Stock receipt" : "Product import"}
            </span>,
            actor: row.actor.username,
            date: row.createdAt.toLocaleString("en-LK", { timeZone: "Asia/Colombo", dateStyle: "medium", timeStyle: "short" }),
            rows: result.rows ?? "—",
            summary: <div className="min-w-48"><InventoryState tone="good">Committed</InventoryState><p className="mt-1 text-xs tabular-nums text-muted-foreground">{resultParts.join(" · ")}</p></div>,
          },
          details: <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-semibold">
                {stockImport ? <Boxes className="size-4 text-emerald-700 dark:text-emerald-300" aria-hidden="true" /> : <FileSpreadsheet className="size-4 text-blue-700 dark:text-blue-300" aria-hidden="true" />}
                {stockImport ? "Stock receipt import" : "Product import"}
              </div>
              <InventoryState tone="good">Committed</InventoryState>
            </div>
            <dl className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
              {metrics.map((metric) => metric.value === undefined ? null : <div key={metric.label} className="rounded-lg border bg-card px-3 py-2">
                <dt className="text-xs text-muted-foreground">{metric.label}</dt>
                <dd className="mt-0.5 text-sm font-semibold tabular-nums">{metric.value.toLocaleString("en-LK")}</dd>
              </div>)}
            </dl>
            <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3 text-xs">
              <p className="wrap-anywhere text-muted-foreground">Import reference: <span className="font-mono text-foreground">{row.id}</span></p>
              {stockImport && <Link className={buttonVariants({ size: "sm", variant: "outline" })} href={"/products/movements?q=" + encodeURIComponent(row.id)}>View related stock movements</Link>}
            </div>
          </div>,
        };
      })}
    />
  </DirectoryContent>;
}
