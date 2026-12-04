import { connection } from "next/server";
import { requireAdmin } from "@/lib/auth-guards";
import { prisma } from "@/lib/prisma";
import { stockItems, stockProductSelect } from "@/lib/product-inventory";
import { Prisma } from "@/generated/prisma/client";

export type InventoryParams = Record<string, string | string[] | undefined>;
export const inventoryParam = (params: InventoryParams, name: string) =>
  typeof params[name] === "string" ? params[name].trim().slice(0, 150) : "";
export async function inventoryAccess() {
  await connection();
  return requireAdmin();
}
export const pageLength = 20;
export function inventoryDirectoryReturn(params: InventoryParams) {
  const href = params.returnTo;
  if (typeof href !== "string" || href.length > 2000 || !/^\/products(?:\?[^#]*)?$/.test(href)) return "/products";
  return href;
}
export const inventoryPage = (params: InventoryParams) => Math.min(10_000, Math.max(1, Number(inventoryParam(params, "page")) || 1)) | 0;
export function inventoryHref(path: string, params: InventoryParams, overrides: Record<string, string>) {
  const query = new URLSearchParams();
  for (const [name, value] of Object.entries(params)) if (typeof value === "string" && value) query.set(name, value);
  for (const [name, value] of Object.entries(overrides)) if (value) query.set(name, value); else query.delete(name);
  const tail = query.toString();
  return tail ? path + "?" + tail : path;
}
export function inventoryStatus(stock: number, threshold: number) {
  return stock <= 0 ? "Out of stock" : stock <= threshold ? "Low stock" : "In stock";
}
export async function inventoryDirectory(params: InventoryParams, max = pageLength + 1, offset = (inventoryPage(params) - 1) * pageLength) {
  const q = inventoryParam(params, "q"), brand = inventoryParam(params, "brand"), category = inventoryParam(params, "category");
  const stock = inventoryParam(params, "stock"), shape = inventoryParam(params, "shape"), status = inventoryParam(params, "status");
  const name = { contains: q, mode: "insensitive" } as const;
  const active = stock ? { isActive: true } : {};
  const baseQuantity = stock === "out" ? { equals: 0 } : stock === "low" ? { gt: 0, lte: prisma.product.fields.lowStockThreshold }
    : stock === "in" ? { gt: prisma.product.fields.lowStockThreshold } : {};
  const variantQuantity = stock === "out" ? { equals: 0 } : stock === "low" ? { gt: 0, lte: prisma.productBrand.fields.lowStockThreshold }
    : stock === "in" ? { gt: prisma.productBrand.fields.lowStockThreshold } : {};
  const variant: Prisma.ProductBrandWhereInput = { ...active, stockQuantity: variantQuantity,
    brand: { ...active, ...(brand ? { name: { contains: brand, mode: "insensitive" } } : {}) } };
  const where: Prisma.ProductWhereInput = { AND: [
    ...(q ? [{ OR: [{ id: q }, { name }, { category: { name } }, { productBrands: { some: { brand: { name } } } }] }] : []),
    ...(category ? [{ category: { name: { contains: category, mode: "insensitive" as const } } }] : []),
    ...(status === "active" || status === "inactive" ? [{ isActive: status === "active" }] : []),
    ...(shape === "branded" ? [{ productBrands: { some: {} } }] : shape === "unbranded" ? [{ productBrands: { none: {} } }] : []),
    ...(brand || stock ? [{
      ...active, OR: [
        ...(!brand ? [{ productBrands: { none: {} }, stockQuantity: baseQuantity }] : []),
        { productBrands: { some: variant } },
      ],
    }] : []),
  ] };
  return prisma.product.findMany({ where, select: { ...stockProductSelect, category: { select: { name: true } }, openingBaseline: true },
    orderBy: [{ name: inventoryParam(params, "direction") === "desc" ? "desc" : "asc" }, { id: "asc" }], skip: offset, take: max });
}
export async function inventoryStats() {
  const [metrics] = await prisma.$queryRaw<{ products: bigint; available: bigint; low: bigint; out: bigint; inactive: bigint }[]>`
    WITH balances AS (
      SELECT p."stockQuantity" quantity,p."lowStockThreshold" threshold,p."isActive" active
      FROM "Product" p WHERE NOT EXISTS(SELECT 1 FROM "ProductBrand" v WHERE v."productId"=p.id)
      UNION ALL
      SELECT v."stockQuantity",v."lowStockThreshold",p."isActive" AND v."isActive" AND b."isActive"
      FROM "ProductBrand" v JOIN "Product" p ON p.id=v."productId" JOIN "Brand" b ON b.id=v."brandId"
    )
    SELECT (SELECT count(*) FROM "Product" WHERE "isActive") products,
      coalesce(sum(quantity) FILTER (WHERE active AND quantity > 0),0) available,
      count(*) FILTER (WHERE active AND quantity > 0 AND quantity <= threshold) low,
      count(*) FILTER (WHERE active AND quantity = 0) out,
      coalesce(sum(quantity) FILTER (WHERE NOT active AND quantity > 0),0)
        + (SELECT coalesce(sum(p."stockQuantity"),0) FROM "Product" p WHERE p."stockQuantity">0
            AND EXISTS(SELECT 1 FROM "ProductBrand" v WHERE v."productId"=p.id)) inactive
    FROM balances`;
  return metrics;
}
export function matchingStock(product: Parameters<typeof stockItems>[0], params: InventoryParams) {
  const brand = inventoryParam(params, "brand").toLowerCase();
  const stock = inventoryParam(params, "stock");
  return stockItems(product).filter(item => (!brand || item.brandName?.toLowerCase().includes(brand)) &&
    (!stock || item.active && inventoryStatus(item.stock, item.threshold) === ({ in: "In stock", low: "Low stock", out: "Out of stock" } as Record<string, string>)[stock]));
}
export function inventoryMovementWhere(params: InventoryParams, productId?: string): Prisma.InventoryMovementWhereInput {
  const q = inventoryParam(params, "q"), type = inventoryParam(params, "type"), brand = inventoryParam(params, "brand");
  const actor = inventoryParam(params, "actor");
  const from = inventoryParam(params, "from"), to = inventoryParam(params, "to");
  const date = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) ? new Date(value) : undefined;
  const end = date(to); if (end) end.setUTCDate(end.getUTCDate() + 1);
  const match = { contains: q, mode: "insensitive" } as const;
  return { ...(productId ? { productId } : {}),
    ...(["OPENING_STOCK", "STOCK_IN", "SALE_ISSUE", "RETURN_RESTOCK", "MANUAL_ADJUSTMENT", "DELETION_RESTOCK", "REVERSAL"].includes(type) ? { type: type as Prisma.EnumInventoryMovementTypeFilter["equals"] } : {}),
    ...(brand ? { brandNameSnapshot: { contains: brand, mode: "insensitive" } } : {}),
    ...(actor ? { actor: { username: { contains: actor, mode: "insensitive" } } } : {}),
    ...(from || to ? { createdAt: { gte: date(from), lt: end } } : {}),
    ...(q ? { OR: [{ productNameSnapshot: match }, { brandNameSnapshot: match }, { inventoryCommandId: match },
      { originatingEventKey: match }, { inventoryCommand: { reference: match } }, { sale: { billNumber: match } }] } : {}),
  };
}

