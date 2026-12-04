import { Suspense } from "react";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { inventoryAccess, inventoryDirectoryReturn, inventoryHref, type InventoryParams } from "@/lib/inventory-views";
import { ProductEditor } from "../../product-forms";
type Props = { params: Promise<{ id: string }>; searchParams: Promise<InventoryParams> };
export default function EditProduct(props: Props) {
  return <Suspense fallback={<p role="status">Loading product…</p>}><Content {...props} /></Suspense>;
}
async function Content({ params, searchParams }: Props) {
  await inventoryAccess();
  const { id } = await params;
  const product = await prisma.product.findUnique({ where: { id }, select: { id: true, name: true, updatedAt: true, category: { select: { id: true, name: true } } } });
  if (!product) notFound();
  const returnTo = inventoryDirectoryReturn(await searchParams);
  const backHref = inventoryHref("/products/" + id, {}, { returnTo: returnTo === "/products" ? "" : returnTo });
  return <ProductEditor key={product.updatedAt.toISOString()} backHref={backHref} initial={{ id, name: product.name, version: product.updatedAt.toISOString(), category: product.category ?? undefined }} />;
}
