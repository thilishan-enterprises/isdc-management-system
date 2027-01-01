import { Suspense } from "react";
import { ArrowLeftRight, Layers3, PackagePlus } from "lucide-react";
import { prisma } from "@/lib/prisma";
import { inventoryAccess, inventoryParam, type InventoryParams } from "@/lib/inventory-views";
import { collectionDay } from "@/lib/collection-money";
import { stockProductSelect, stockItems } from "@/lib/product-inventory";
import { AppHeaderDetails } from "@/components/layout/app-header-details";
import { UnsavedChangesLink } from "@/components/common/unsaved-changes-guard";
import type { ModuleDestination } from "@/components/common/module-navigation";
import { StockEditor } from "../product-forms";
import { inventoryLink } from "../inventory-table";
import { InventoryLoadingState } from "../inventory-loading-state";
const stockViews: readonly ModuleDestination[] = [
  ["/products/stock", "Individual Stock In", PackagePlus],
  ["/products/stock?mode=batch", "Batch Stock In", Layers3],
  ["/products/stock?mode=adjust", "Adjust Stock", ArrowLeftRight],
];
export default function StockPage({ searchParams }: { searchParams: Promise<InventoryParams> }) {
  return <Suspense fallback={<InventoryLoadingState label="stock" form />}><Content searchParams={searchParams} /></Suspense>;
}
async function Content({ searchParams }: { searchParams: Promise<InventoryParams> }) {
  await inventoryAccess();
  const params = await searchParams;
  const mode = inventoryParam(params, "mode"), id = inventoryParam(params, "product"), variant = inventoryParam(params, "variant");
  const product = id ? await prisma.product.findUnique({ where: { id }, select: stockProductSelect }) : null;
  const eligible = product ? stockItems(product).filter(item => mode === "adjust" || item.active) : [];
  const item = product ? (variant ? eligible.find(item => (item.id ?? "") === variant) : eligible.length === 1 ? eligible[0] : undefined) : undefined;
  const variantChoices = eligible.length > 1 && !variant ? eligible.map(row => ({ id: row.id ?? "", name: row.brandName ?? row.productName })) : [];
  const activeView = mode === "batch" ? stockViews[1][0] : mode === "adjust" ? stockViews[2][0] : stockViews[0][0];
  const title = mode === "batch" ? "Batch Stock In" : mode === "adjust" ? "Adjust Stock" : "Individual Stock In";
  return <div className="space-y-4">
    <AppHeaderDetails title={title} subtitle="Record stock receipts and reviewed quantity adjustments." />
    <nav aria-label="Stock management" className="flex flex-wrap gap-2 border-b border-border pb-2">
      {stockViews.map(([href, label, Icon]) => (
        <UnsavedChangesLink key={href} href={href} aria-current={href === activeView ? "page" : undefined}
          className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors duration-150 motion-reduce:transition-none ${href === activeView ? "bg-primary/10 text-primary" : "text-muted-foreground hover:text-primary"}`}>
          <Icon className="size-3.5" aria-hidden="true" />{label}
        </UnsavedChangesLink>
      ))}
    </nav>
    {product && !item && variantChoices.length > 0 && <section className="space-y-3 rounded-xl border bg-card p-4"><div><h2 className="text-sm font-semibold">Choose a brand variant</h2><p className="mt-1 text-xs text-muted-foreground">Select which inventory item will receive stock.</p></div><div className="flex flex-wrap gap-2">{variantChoices.map(choice => inventoryLink(`/products/stock?product=${encodeURIComponent(id)}&variant=${encodeURIComponent(choice.id)}`, choice.name))}</div></section>}
    <StockEditor key={[mode,id,variant].join(":")} today={collectionDay()} adjustment={mode === "adjust"} batch={mode === "batch"} initial={item} backHref={product ? "/products/" + product.id : "/products"} />
  </div>;
}
