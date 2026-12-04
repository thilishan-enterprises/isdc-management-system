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
  const item = product ? stockItems(product).find(item => (item.id ?? "") === variant && (mode === "adjust" || item.active)) : undefined;
  return <><div className="flex flex-wrap gap-2">
    {inventoryLink("/products/stock", "Individual Stock In", !mode)}
    {inventoryLink("/products/stock?mode=batch", "Batch Stock In", mode === "batch")}
    {inventoryLink("/products/stock?mode=adjust", "Adjust Stock", mode === "adjust")}
  </div><StockEditor key={[mode,id,variant].join(":")} today={collectionDay()} adjustment={mode === "adjust"} batch={mode === "batch"} initial={item} backHref={product ? "/products/" + product.id : "/products"} /></>;
}
