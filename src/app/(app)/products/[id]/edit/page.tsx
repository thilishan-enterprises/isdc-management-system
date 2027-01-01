import { Suspense } from "react";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { inventoryAccess, inventoryDirectoryReturn, inventoryHref, type InventoryParams } from "@/lib/inventory-views";
import { ProductEditor } from "../../product-forms";
import { stockItems, stockProductSelect, unusedInventoryVariantIds } from "@/lib/product-inventory";
import { InventoryLoadingState } from "../../inventory-loading-state";
type Props = { params: Promise<{ id: string }>; searchParams: Promise<InventoryParams> };
export default function EditProduct(props: Props) {
  return <Suspense fallback={<InventoryLoadingState label="product editor" form />}><Content {...props} /></Suspense>;
}
async function Content({ params, searchParams }: Props) {
  await inventoryAccess();
  const { id } = await params;
  const product = await prisma.product.findUnique({ where: { id }, select: { ...stockProductSelect, category: { select: { id: true, name: true } } } });
  if (!product) notFound();
  const eligible = product.productBrands.length ? await unusedInventoryVariantIds(prisma, id) : new Set<string>();
  const variants = stockItems(product).flatMap(item => item.id && item.brandId ? [{ id: item.id, version: item.version,
    brandId: item.brandId, brand: { id: item.brandId, name: item.brandName ?? "Brand" }, canReassign: eligible.has(item.id) }] : []);
  const returnTo = inventoryDirectoryReturn(await searchParams);
  const backHref = inventoryHref("/products/" + id, {}, { returnTo: returnTo === "/products" ? "" : returnTo });
  return <ProductEditor key={product.updatedAt.toISOString()} backHref={backHref} initial={{ id, name: product.name, version: product.updatedAt.toISOString(), category: product.category ?? undefined }} initialVariants={variants} />;
}
