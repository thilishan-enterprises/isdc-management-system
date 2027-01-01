"use client";

import type { ReactNode } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { RecordSelectionProvider, useRecordSelection } from "@/components/common/record-selection-provider";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { notify } from "@/lib/notify";
import { useEffect, useState } from "react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { UnsavedChangesLink } from "@/components/common/unsaved-changes-guard";
import { ChevronDown, Download, Eye } from "lucide-react";
import { readCatalogLifecycle } from "./actions";
import { selectionActionClass } from "@/components/common/data-table-selection-toolbar";
import { CatalogDeleteDialog, CatalogEditDialog, ProductEditDialog, ProductLifecycle, CatalogEditor } from "./product-forms";

export type CatalogScope = "products" | "brands" | "categories";

export function CatalogSelectionBoundary({ children }: { children: ReactNode }) {
  const path = usePathname();
  const scope = path.startsWith("/products/brands") ? "brands" : path.startsWith("/products/categories") ? "categories" : "products";
  return <RecordSelectionProvider key={scope}>{children}</RecordSelectionProvider>;
}

export function CatalogSelectionActions({ scope }: { scope: CatalogScope }) {
  const { selectedIds, clearSelection } = useRecordSelection();
  const [exporting, setExporting] = useState(false);
  const query = useSearchParams();
  if (!selectedIds.length) return null;
  const id = selectedIds.length === 1 ? selectedIds[0] : null;
  const path = id ? "/products/" + encodeURIComponent(id) : "";
  const taxonomy = new URLSearchParams(query.toString());
  if (id) taxonomy.set("record", id);
  taxonomy.delete("edit");
  taxonomy.delete("productsPage");
  const back = new URLSearchParams({ returnTo: query.size ? "/products?" + query.toString() : "/products" });
  const href = scope === "products" ? path + "?" + back : "/products/" + scope + "?" + taxonomy;
  async function download(format: string) {
    setExporting(true);
    try {
      const response = await fetch("/products/export", { method:"POST", headers:{"Content-Type":"application/json"},
        body:JSON.stringify({ scope, format, ids:selectedIds }) });
      if (!response.ok) {
        const details = await response.json().catch(() => null);
        throw new Error(details?.error || "Unable to export the selected records.");
      }
      const url = URL.createObjectURL(await response.blob());
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `selected-${scope}.${format}`;
      document.body.append(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) { notify.error(error instanceof Error ? error.message : "Unable to export the selected records."); }
    finally { setExporting(false); }
  }
  return <>
    {id && <>
      <UnsavedChangesLink href={href} className={selectionActionClass + " border-blue-700/25 bg-blue-500/5 text-blue-800 hover:bg-blue-500/10 dark:border-blue-300/25 dark:text-blue-200"}><Eye aria-hidden="true" />View</UnsavedChangesLink>
      {scope === "products" ? <ProductEditDialog key={`product-edit-${id}`} productId={id} triggerLabel="Edit" contextual /> :
        <CatalogEditDialog key={`catalog-edit-${scope}-${id}`} id={id} kind={scope === "brands" ? "BRAND" : "CATEGORY"} contextual />}
      <CatalogDeleteDialog
        key={`catalog-delete-${scope}-${id}`}
        kind={scope === "products" ? "PRODUCT" : scope === "brands" ? "BRAND" : "CATEGORY"}
        id={id}
        contextual
        onDeleted={clearSelection}
      />
      <CatalogLifecycle key={`catalog-lifecycle-${scope}-${id}`} scope={scope} id={id} />
    </>}
    <DropdownMenu>
      <DropdownMenuTrigger render={<button type="button" className={selectionActionClass} disabled={exporting}><Download aria-hidden="true" />Export Selected<ChevronDown aria-hidden="true" /></button>} />
      <DropdownMenuContent align="end" className="min-w-40">
        <DropdownMenuItem onClick={() => void download("xlsx")}>Download Excel</DropdownMenuItem>
        <DropdownMenuItem onClick={() => void download("csv")}>Download CSV</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  </>;
}

function CatalogLifecycle({ scope, id }: { scope: CatalogScope; id: string }) {
  const [record, setRecord] = useState<Awaited<ReturnType<typeof readCatalogLifecycle>>>();
  const [version, setVersion] = useState(0);
  const reload = () => setVersion(value => value + 1);
  useEffect(() => {
    let current = true;
    void readCatalogLifecycle(scope, id).then(next => { if (current) setRecord(next); })
      .catch(() => { if (current) setRecord(null); });
    return () => { current = false; };
  }, [scope, id, version]);
  if (record === null) return <Button type="button" size="sm" variant="outline" disabled>Status unavailable</Button>;
  if (!record) return <span role="status" aria-label="Loading record status" aria-busy="true" className="inline-flex h-8 items-center"><Skeleton className="h-8 w-28" /></span>;
  return scope === "products" ? <ProductLifecycle key={record.version} product={{ ...record, isActive:record.active }} contextual onSaved={reload} /> :
    <CatalogEditor key={record.version} kind={scope === "brands" ? "BRAND" : "CATEGORY"} initial={record} lifecycleOnly contextual onSaved={reload} />;
}
