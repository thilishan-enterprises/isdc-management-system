import { Suspense } from "react";
import { inventoryAccess } from "@/lib/inventory-views";
import { ProductEditor } from "../product-forms";
import { prisma } from "@/lib/prisma";
import type { InventoryParams } from "@/lib/inventory-views";
export default function NewProduct({ searchParams }: { searchParams: Promise<InventoryParams> }) { return <Suspense fallback={<p role="status">Loading product…</p>}><Content searchParams={searchParams} /></Suspense>; }
async function Content({ searchParams }: { searchParams: Promise<InventoryParams> }) {
  await inventoryAccess();
  const params = await searchParams;
  const brandId = typeof params.brand === "string" ? params.brand : "";
  const brand = brandId ? await prisma.brand.findFirst({ where: { id: brandId, isActive: true }, select: { id: true, name: true } }) : null;
  const returnTo = typeof params.returnTo === "string" && params.returnTo.startsWith("/products/brands?") ? params.returnTo : undefined;
  return <ProductEditor initialBrand={brand ?? undefined} backHref={returnTo} />;
}
