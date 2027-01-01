import { Suspense, type ReactNode } from "react";
import { PageWorkspace } from "@/components/layout/page-workspace";
import { InventoryNavigation } from "./inventory-navigation";
import { CatalogSelectionBoundary } from "./catalog-selection";
import { InventoryLoadingState } from "./inventory-loading-state";
import { inventoryAccess } from "@/lib/inventory-views";

export default function ProductsLayout({ children, modal }: { children: ReactNode; modal?: ReactNode }) {
  return <Suspense fallback={<InventoryLoadingState label="inventory" />}><InventoryWorkspace modal={modal ?? null}>{children}</InventoryWorkspace></Suspense>;
}

async function InventoryWorkspace({ children, modal }: { children: ReactNode; modal: ReactNode }) {
  await inventoryAccess();
  return <PageWorkspace scrollMode="shell" header={<InventoryNavigation />}><CatalogSelectionBoundary><div className="min-w-0 space-y-3 has-[[data-directory-workspace]]:flex has-[[data-directory-workspace]]:min-h-0 has-[[data-directory-workspace]]:flex-1 has-[[data-directory-workspace]]:flex-col has-[[data-product-registration-workspace]]:flex has-[[data-product-registration-workspace]]:min-h-0 has-[[data-product-registration-workspace]]:flex-1 has-[[data-product-registration-workspace]]:flex-col">{children}</div></CatalogSelectionBoundary>{modal}</PageWorkspace>;
}
