"use server";

import type { Prisma } from "@/generated/prisma/client";
import { getActiveSession } from "@/lib/auth-guards";
import { averageCost } from "@/lib/inventory-cost";
import { prisma } from "@/lib/prisma";

const availability = { OR: [{ stockInitialized: false }, { stockQuantity: { gt: 0 } }] };
const eligibleVariant = { isActive: true, ...availability, brand: { isActive: true } };
const eligibleBase = { productBrands: { none: {} }, ...availability };
const productSearchPageSize = 30;

export type SaleProductSearchPage = {
  options: { value: string; label: string }[];
  nextCursor: string | null;
};

function eligibleProduct(category?: string, brand?: string): Prisma.ProductWhereInput {
  return {
    isActive: true,
    ...(category && { categoryId: category }),
    ...(brand
      ? { productBrands: { some: { ...eligibleVariant, brandId: brand } } }
      : { OR: [eligibleBase, { productBrands: { some: eligibleVariant } }] }),
  };
}

function validId(id: unknown): id is string {
  return typeof id === "string" && /^[\w-]{1,150}$/.test(id);
}

export async function searchSaleCatalogue(
  kind: "category" | "product" | "brand", query: string,
  category?: string, brand?: string, product?: string,
) {
  if (!await getActiveSession() || typeof query !== "string" || query.length > 150 ||
    [category, brand, product].some(id => id !== undefined && !validId(id))) return [];

  const term = query.trim();
  const name = { contains: term, mode: "insensitive" as const };
  const args = { select: { id: true, name: true }, orderBy: [{ name: "asc" as const }, { id: "asc" as const }], take: 30 };
  let rows: { id: string; name: string }[];
  switch (kind) {
    case "category":
      rows = await prisma.productCategory.findMany({
        ...args, where: { name, products: { some: eligibleProduct(undefined, brand) } },
      });
      break;
    case "product":
      rows = await prisma.product.findMany({
        ...args, where: { AND: [eligibleProduct(category, brand), { OR: [{ name }, { id: term }] }] },
      });
      break;
    case "brand":
      rows = await prisma.brand.findMany({
        ...args, where: { name, isActive: true, productBrands: { some: {
          ...eligibleVariant, product: { isActive: true, id: product, categoryId: category },
        } } },
      });
      break;
    default:
      return [];
  }
  return rows.map(row => ({ value: row.id, label: row.name }));
}

export async function searchSaleProductPage(
  query: string,
  category?: string,
  brand?: string,
  cursor?: string,
): Promise<SaleProductSearchPage> {
  if (!await getActiveSession() || typeof query !== "string" || query.length > 150 ||
    [category, brand, cursor].some(id => id !== undefined && !validId(id))) {
    return { options: [], nextCursor: null };
  }

  const term = query.trim().replace(/\s+/g, " ");
  const name = { contains: term, mode: "insensitive" as const };
  const rows = await prisma.product.findMany({
    where: {
      AND: [
        eligibleProduct(category, brand),
        { OR: [{ name }, { id: term }] },
      ],
    },
    select: { id: true, name: true },
    orderBy: [{ name: "asc" }, { id: "asc" }],
    take: productSearchPageSize + 1,
    ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
  });
  const hasMore = rows.length > productSearchPageSize;
  const page = rows.slice(0, productSearchPageSize);
  return {
    options: page.map(row => ({ value: row.id, label: row.name })),
    nextCursor: hasMore ? page.at(-1)?.id ?? null : null,
  };
}

export async function resolveSaleProduct(id: string, brand?: string, autoBrand = false, variantId?: string) {
  const session = await getActiveSession();
  if (!session || !validId(id) || (brand !== undefined && !validId(brand)) ||
    (variantId !== undefined && !validId(variantId))) return null;
  const showCost = session.user.role === "ADMIN";
  const stockFields = { price: true, stockQuantity: true, stockInitialized: true, knownInventoryCost: showCost, inventoryCostKnown: showCost } as const;
  const product = await prisma.product.findFirst({
    where: { id, AND: [eligibleProduct()] },
    select: {
      id: true, name: true, category: { select: { id: true, name: true } },
      ...stockFields,
      productBrands: {
        where: { ...eligibleVariant, brandId: brand, id: variantId }, take: 2, orderBy: { id: "asc" },
        select: { id: true, brand: { select: { id: true, name: true } }, ...stockFields },
      },
      _count: { select: { productBrands: true } },
    },
  });
  if (!product) return null;

  const branded = product._count.productBrands > 0;
  const variant = branded && (brand || variantId || autoBrand) && product.productBrands.length === 1
    ? product.productBrands[0] : null;
  const stock = branded ? variant : product;
  return {
    product: { value: product.id, label: product.name },
    category: product.category ? { value: product.category.id, label: product.category.name } : null,
    branded,
    stock: stock ? {
      variantId: variant?.id ?? null,
      brand: variant ? { value: variant.brand.id, label: variant.brand.name } : null,
      price: stock.price.toFixed(2),
      quantity: stock.stockInitialized ? stock.stockQuantity : null,
      ...(showCost && { averageCost: averageCost(stock) }),
    } : null,
  };
}
