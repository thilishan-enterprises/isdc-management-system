import { Suspense } from "react";
import { prisma } from "@/lib/prisma";
import { inventoryAccess, inventoryParam, type InventoryParams } from "@/lib/inventory-views";
import { collectionDay } from "@/lib/collection-money";
import { stockProductSelect, stockItems } from "@/lib/product-inventory";
import { StockEditor } from "../product-forms";
import { inventoryLink } from "../inventory-table";
export default function StockPage({ searchParams }: { searchParams: Promise<InventoryParams> }) {
  return <Suspense fallback={<p role="status">Loading stock…</p>}><Content searchParams={searchParams} /></Suspense>;
}
async function Content({ searchParams }: { searchParams: Promise<InventoryParams> }) {
  await inventoryAccess();
  const params = await searchParams;
  const mode = inventoryParam(params, "mode"), id = inventoryParam(params, "product"), variant = inventoryParam(params, "variant");
  const product = id ? await prisma.product.findUnique({ where: { id }, select: stockProductSelect }) : null;
  const eligible = product ? stockItems(product).filter(item => mode === "adjust" || item.active) : [];
  const item = product ? (variant ? eligible.find(item => (item.id ?? "") === variant) : eligible.length === 1 ? eligible[0] : undefined) : undefined;
  const variantChoices = eligible.length > 1 && !variant ? eligible.map(row => ({ id: row.id ?? "", name: row.brandName ?? row.productName })) : [];
  return <><div className="flex flex-wrap gap-2">
    {inventoryLink("/products/stock", "Individual Stock In", !mode)}
    {inventoryLink("/products/stock?mode=batch", "Batch Stock In", mode === "batch")}
    {inventoryLink("/products/stock?mode=adjust", "Adjust Stock", mode === "adjust")}
  </div>{product && !item && variantChoices.length > 0 && <section className="space-y-3 rounded-xl border bg-card p-4"><h2 className="text-sm font-semibold">Choose a brand variant</h2><p className="text-xs text-muted-foreground">Select which inventory item will receive stock.</p><div className="flex flex-wrap gap-2">{variantChoices.map(choice => inventoryLink(`/products/stock?product=${encodeURIComponent(id)}&variant=${encodeURIComponent(choice.id)}`, choice.name))}</div></section>}<StockEditor key={[mode,id,variant].join(":")} today={collectionDay()} adjustment={mode === "adjust"} batch={mode === "batch"} initial={item} backHref={product ? "/products/" + product.id : "/products"} /></>;
}
