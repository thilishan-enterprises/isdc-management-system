import { connection } from "next/server";
import { requireAdmin } from "@/lib/auth-guards";
import { Suspense, type ReactNode } from "react";
import { PageWorkspace } from "@/components/layout/page-workspace";
import { InventoryNavigation } from "./inventory-navigation";
import { CatalogSelectionBoundary } from "./catalog-selection";

export default function ProductsLayout({ children }: { children: ReactNode }) {
  return <Suspense fallback={<div role="status" className="p-3">Loading inventory…</div>}><InventoryWorkspace>{children}</InventoryWorkspace></Suspense>;
}

async function InventoryWorkspace({ children }: { children: ReactNode }) {
  await connection();
  await requireAdmin();
  return <PageWorkspace scrollMode="shell" header={<InventoryNavigation />}><CatalogSelectionBoundary><div className="min-w-0 space-y-3 has-[[data-directory-workspace]]:flex has-[[data-directory-workspace]]:min-h-0 has-[[data-directory-workspace]]:flex-1 has-[[data-directory-workspace]]:flex-col">{children}</div></CatalogSelectionBoundary></PageWorkspace>;
}
