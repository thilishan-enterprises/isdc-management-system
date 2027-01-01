import { cache } from "react";
import { connection } from "next/server";
import { requireAdmin } from "@/lib/auth-guards";
import { prisma } from "@/lib/prisma";
import { stockItems, stockProductSelect } from "@/lib/product-inventory";
import { Prisma } from "@/generated/prisma/client";
import { directoryReadPage } from "./directory-pagination";

export type InventoryParams = Record<string, string | string[] | undefined>;
export const inventoryParam = (params: InventoryParams, name: string) =>
  typeof params[name] === "string" ? params[name].trim().slice(0, 150) : "";
export const inventoryAccess = cache(async () => {
  await connection();
  return requireAdmin();
});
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
export function inventoryStatus(stock: number, threshold: number, initialized = true) {
  return !initialized ? "Not recorded" : stock <= 0 ? "Out of stock" : stock <= threshold ? "Low stock" : "In stock";
}
function directoryWhere(params: InventoryParams): Prisma.ProductWhereInput {
  const q = inventoryParam(params, "q"), brand = inventoryParam(params, "brand"), category = inventoryParam(params, "category");
  const brandExact = inventoryParam(params, "brandExact") === "1", categoryExact = inventoryParam(params, "categoryExact") === "1";
  const stock = inventoryParam(params, "stock"), shape = inventoryParam(params, "shape"), status = inventoryParam(params, "status");
  const name = { contains: q, mode: "insensitive" } as const;
  const active = stock ? { isActive: true } : {};
  const initialized = ["out", "in", "low", "recorded"].includes(stock) ? { stockInitialized: true } :
    stock === "unknown" ? { stockInitialized: false } : {};
  const buying = inventoryParam(params, "buying") === "unknown" ? { buyingPrice: null, buyingReference: null } : {};
  const baseQuantity = stock === "out" ? { equals: 0 } : stock === "low" ? { gt: 0, lte: prisma.product.fields.lowStockThreshold }
    : stock === "in" ? { gt: prisma.product.fields.lowStockThreshold } : {};
  const variantQuantity = stock === "out" ? { equals: 0 } : stock === "low" ? { gt: 0, lte: prisma.productBrand.fields.lowStockThreshold }
    : stock === "in" ? { gt: prisma.productBrand.fields.lowStockThreshold } : {};
  const variant: Prisma.ProductBrandWhereInput = { ...active, ...initialized, ...buying, stockQuantity: variantQuantity,
    brand: { ...active, ...(brand ? { name: brandExact ? { equals: brand, mode: "insensitive" } : { contains: brand, mode: "insensitive" } } : {}) } };
  return { AND: [
    ...(q ? [{ OR: [{ id: q }, { name }, { category: { name } }, { productBrands: { some: { brand: { name } } } }] }] : []),
    ...(category ? [{ category: { name: categoryExact ? { equals: category, mode: "insensitive" as const } : { contains: category, mode: "insensitive" as const } } }] : []),
    ...(status === "active" || status === "inactive" ? [{ isActive: status === "active" }] : []),
    ...(shape === "branded" ? [{ productBrands: { some: {} } }] : shape === "unbranded" ? [{ productBrands: { none: {} } }] : []),
    ...(brand || stock || Object.keys(buying).length ? [{
      ...active, OR: [
        ...(!brand ? [{ productBrands: { none: {} }, ...initialized, ...buying, stockQuantity: baseQuantity }] : []),
        { productBrands: { some: variant } },
      ],
    }] : []),
  ] };
}
export async function inventoryDirectory(params: InventoryParams, max = pageLength + 1, offset = 0) {
  const sort = inventoryParam(params, "direction");
  const orderBy: Prisma.ProductOrderByWithRelationInput[] = sort === "asc" || sort === "desc"
    ? [{ name: sort }, { id: "asc" }]
    : sort === "newest"
      ? [{ registrationOrder: { sort: "desc", nulls: "last" } }, { createdAt: "desc" }, { name: "asc" }, { id: "asc" }]
      : [{ registrationOrder: { sort: "asc", nulls: "first" } }, { createdAt: "asc" }, { name: "asc" }, { id: "asc" }];
  return prisma.product.findMany({ where: directoryWhere(params), select: { ...stockProductSelect, category: { select: { name: true } }, openingBaseline: true },
    orderBy, skip: offset, take: max });
}
export async function inventoryDirectoryPage(params: InventoryParams) {
  const where = directoryWhere(params);
  const { window, rows: products } = await directoryReadPage(
    params,
    prisma.product.count({ where }),
    (skip, take) => inventoryDirectory(params, take, skip),
  );
  return { window, products };
}
export async function inventoryStats(params: InventoryParams = {}) {
  const brand = inventoryParam(params, "brand");
  const category = inventoryParam(params, "category");
  const brandExact = inventoryParam(params, "brandExact") === "1", categoryExact = inventoryParam(params, "categoryExact") === "1";
  const [metrics] = await prisma.$queryRaw<{ products: bigint; available: bigint; low: bigint; out: bigint; inactive: bigint; uninitialized: bigint; recorded: bigint }[]>`
    WITH scoped_products AS (
      SELECT p.id,p."isActive",p."stockQuantity"
      FROM "Product" p
      WHERE (${category}='' OR EXISTS (SELECT 1 FROM "ProductCategory" c
        WHERE c.id=p."categoryId" AND c.name ${categoryExact ? Prisma.sql`=` : Prisma.sql`ILIKE`} ${categoryExact ? category : `%${category}%`}))
        AND (${brand}='' OR EXISTS (SELECT 1 FROM "ProductBrand" v JOIN "Brand" b ON b.id=v."brandId"
          WHERE v."productId"=p.id AND b.name ${brandExact ? Prisma.sql`=` : Prisma.sql`ILIKE`} ${brandExact ? brand : `%${brand}%`}))
    ), balances AS (
      SELECT p.id AS product_id,p."stockQuantity" quantity,p."lowStockThreshold" threshold,
        p."isActive" active,p."stockInitialized" initialized
      FROM "Product" p JOIN scoped_products s ON s.id=p.id
      WHERE ${brand}='' AND NOT EXISTS(SELECT 1 FROM "ProductBrand" v WHERE v."productId"=p.id)
      UNION ALL
      SELECT p.id AS product_id,v."stockQuantity",v."lowStockThreshold",
        p."isActive" AND v."isActive" AND b."isActive",v."stockInitialized"
      FROM "ProductBrand" v JOIN "Product" p ON p.id=v."productId"
        JOIN "Brand" b ON b.id=v."brandId" JOIN scoped_products s ON s.id=p.id
      WHERE (${brand}='' OR b.name ${brandExact ? Prisma.sql`=` : Prisma.sql`ILIKE`} ${brandExact ? brand : `%${brand}%`})
    )
    SELECT (SELECT count(*) FROM scoped_products WHERE "isActive") products,
      coalesce(sum(quantity) FILTER (WHERE active AND quantity > 0),0) available,
      count(*) FILTER (WHERE active AND quantity > 0 AND quantity <= threshold) low,
      count(*) FILTER (WHERE active AND initialized AND quantity = 0) out,
      count(*) FILTER (WHERE active AND NOT initialized) uninitialized,
      count(*) FILTER (WHERE active AND initialized) recorded,
      coalesce(sum(quantity) FILTER (WHERE NOT active AND quantity > 0),0)
        + (SELECT coalesce(sum(p."stockQuantity"),0) FROM scoped_products p WHERE ${brand}='' AND p."stockQuantity">0
            AND EXISTS(SELECT 1 FROM "ProductBrand" v WHERE v."productId"=p.id)) inactive
    FROM balances`;
  return metrics;
}
export function matchingStock(product: Parameters<typeof stockItems>[0], params: InventoryParams) {
  const brand = inventoryParam(params, "brand").toLowerCase();
  const brandExact = inventoryParam(params, "brandExact") === "1";
  const stock = inventoryParam(params, "stock");
  const buying = inventoryParam(params, "buying");
  return stockItems(product).filter(item => (!brand || (brandExact ? item.brandName?.toLowerCase() === brand : item.brandName?.toLowerCase().includes(brand))) &&
    (buying !== "unknown" || (!item.buyingPrice && !item.buyingReference)) &&
    (!stock || item.active && (stock === "recorded" ? item.stockInitialized :
      inventoryStatus(item.stock, item.threshold, item.stockInitialized) === ({ in: "In stock", low: "Low stock", out: "Out of stock", unknown: "Not recorded" } as Record<string, string>)[stock])));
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

