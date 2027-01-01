import type { Prisma } from "@/generated/prisma/client";
import { lockInventoryProducts } from "@/lib/inventory-lock";
import { rejectInventory } from "@/lib/product-inventory";

export type CatalogDeletionKind = "PRODUCT" | "BRAND" | "CATEGORY";

export type CatalogDeletionReview = {
  id: string;
  kind: CatalogDeletionKind;
  name: string;
  restrictions: string[];
};

type DeletionSnapshot = CatalogDeletionReview & {
  beforeData: Prisma.InputJsonObject;
  productBrandIds: string[];
};

type Tx = Prisma.TransactionClient;
type DeletionReader = Pick<Tx, "brand" | "productBrand" | "productCategory" | "product" | "saleItem" | "inventoryMovement" | "productPriceChange">;

async function lockRecord(tx: Tx, kind: CatalogDeletionKind, id: string) {
  if (kind === "PRODUCT") {
    await lockInventoryProducts(tx, [id]);
    return tx.$queryRaw<{ id: string }[]>`SELECT id FROM "Product" WHERE id=${id} FOR UPDATE`;
  }
  if (kind === "BRAND") {
    return tx.$queryRaw<{ id: string }[]>`SELECT id FROM "Brand" WHERE id=${id} FOR UPDATE`;
  }
  return tx.$queryRaw<{ id: string }[]>`SELECT id FROM "ProductCategory" WHERE id=${id} FOR UPDATE`;
}

async function inspect(tx: DeletionReader, kind: CatalogDeletionKind, id: string): Promise<DeletionSnapshot | null> {
  if (kind === "BRAND") {
    const [record, variants] = await Promise.all([
      tx.brand.findUnique({ where: { id }, select: { id: true, name: true } }),
      tx.productBrand.count({ where: { brandId: id } }),
    ]);
    if (!record) return null;
    return {
      id,
      kind,
      name: record.name,
      restrictions: variants ? [`${variants.toLocaleString("en-LK")} product variant(s) reference this brand.`] : [],
      productBrandIds: [],
      beforeData: { id, name: record.name, linkedProductVariants: variants },
    };
  }

  if (kind === "CATEGORY") {
    const [record, products] = await Promise.all([
      tx.productCategory.findUnique({ where: { id }, select: { id: true, name: true } }),
      tx.product.count({ where: { categoryId: id } }),
    ]);
    if (!record) return null;
    return {
      id,
      kind,
      name: record.name,
      restrictions: products ? [`${products.toLocaleString("en-LK")} product(s) are assigned to this category.`] : [],
      productBrandIds: [],
      beforeData: { id, name: record.name, linkedProducts: products },
    };
  }

  const product = await tx.product.findUnique({
    where: { id },
    select: {
      id: true,
      name: true,
      categoryId: true,
      category: { select: { name: true } },
      price: true,
      stockQuantity: true,
      lowStockThreshold: true,
      stockInitialized: true,
      openingBaseline: true,
      buyingPrice: true,
      buyingReference: true,
      knownInventoryCost: true,
      inventoryCostKnown: true,
      salesCommission: true,
      isActive: true,
      productBrands: {
        orderBy: { id: "asc" },
        select: {
          id: true,
          brandId: true,
          brand: { select: { name: true } },
          price: true,
          stockQuantity: true,
          lowStockThreshold: true,
          stockInitialized: true,
          openingBaseline: true,
          buyingPrice: true,
          buyingReference: true,
          knownInventoryCost: true,
          inventoryCostKnown: true,
          salesCommission: true,
          isActive: true,
        },
      },
    },
  });
  if (!product) return null;

  const productBrandIds = product.productBrands.map((variant) => variant.id);
  const variantFilter = productBrandIds.length ? [{ productBrandId: { in: productBrandIds } }] : [];
  const references = { OR: [{ productId: id }, ...variantFilter] };
  const [sales, movements, priceChanges] = await Promise.all([
    tx.saleItem.count({ where: references }),
    tx.inventoryMovement.count({ where: references }),
    tx.productPriceChange.count({ where: references }),
  ]);
  const inventory = [product, ...product.productBrands];
  const nonzeroStock = inventory.some((item) => item.stockQuantity !== 0);
  const initializedBaseline = inventory.some((item) => item.openingBaseline !== null);
  const retainedCost = inventory.some((item) =>
    item.inventoryCostKnown || Number(item.knownInventoryCost) !== 0 ||
    item.buyingPrice !== null || item.buyingReference !== null,
  );
  const restrictions = [
    sales ? `${sales.toLocaleString("en-LK")} sale item(s) reference this product or its variants.` : null,
    movements ? `${movements.toLocaleString("en-LK")} stock movement(s) preserve inventory history for this product or its variants.` : null,
    priceChanges ? `${priceChanges.toLocaleString("en-LK")} price-history record(s) must be preserved.` : null,
    nonzeroStock ? "Stock remains on hand. Adjust or preserve the inventory instead of deleting it." : null,
    initializedBaseline ? "A stock initialization baseline exists and must be preserved." : null,
    retainedCost ? "Recorded inventory cost evidence must be preserved." : null,
  ].filter((value): value is string => Boolean(value));

  return {
    id,
    kind,
    name: product.name,
    restrictions,
    productBrandIds,
    beforeData: {
      id: product.id,
      name: product.name,
      categoryId: product.categoryId,
      categoryName: product.category?.name ?? null,
      isActive: product.isActive,
      price: product.price.toString(),
      stockQuantity: product.stockQuantity,
      stockInitialized: product.stockInitialized,
      openingBaseline: product.openingBaseline,
      buyingPrice: product.buyingPrice?.toString() ?? null,
      buyingReference: product.buyingReference?.toString() ?? null,
      knownInventoryCost: product.knownInventoryCost.toString(),
      inventoryCostKnown: product.inventoryCostKnown,
      lowStockThreshold: product.lowStockThreshold,
      salesCommission: product.salesCommission?.toString() ?? null,
      variants: product.productBrands.map((variant) => ({
        id: variant.id,
        brandId: variant.brandId,
        brandName: variant.brand.name,
        price: variant.price.toString(),
        stockQuantity: variant.stockQuantity,
        stockInitialized: variant.stockInitialized,
        openingBaseline: variant.openingBaseline,
        buyingPrice: variant.buyingPrice?.toString() ?? null,
        buyingReference: variant.buyingReference?.toString() ?? null,
        knownInventoryCost: variant.knownInventoryCost.toString(),
        inventoryCostKnown: variant.inventoryCostKnown,
        lowStockThreshold: variant.lowStockThreshold,
        salesCommission: variant.salesCommission?.toString() ?? null,
        isActive: variant.isActive,
      })),
    },
  };
}

export async function reviewCatalogDeletionInTransaction(tx: DeletionReader, kind: CatalogDeletionKind, id: string) {
  return inspect(tx, kind, id);
}

export async function deleteCatalogRecordInTransaction(
  tx: Tx,
  kind: CatalogDeletionKind,
  id: string,
  actorId: string,
  commandId: string,
) {
  const locked = await lockRecord(tx, kind, id);
  if (!locked.length) return rejectInventory(`This ${kind.toLowerCase()} no longer exists. Refresh and try again.`);

  if (kind === "PRODUCT") {
    // ProductBrand's SaleItem relation permits SET NULL at the schema level.
    // Lock each variant before the reference check so no new historical row can
    // attach between that check and removal of an otherwise unused variant.
    await tx.$queryRaw`SELECT id FROM "ProductBrand" WHERE "productId"=${id} ORDER BY id FOR UPDATE`;
  }

  const review = await inspect(tx, kind, id);
  if (!review) return rejectInventory(`This ${kind.toLowerCase()} no longer exists. Refresh and try again.`);
  if (review.restrictions.length) return rejectInventory(review.restrictions.join(" ") + " Deactivate it if it should no longer be available.");

  if (kind === "PRODUCT") {
    if (review.productBrandIds.length) {
      await tx.productBrand.deleteMany({ where: { id: { in: review.productBrandIds }, productId: id } });
    }
    await tx.product.delete({ where: { id } });
  } else if (kind === "BRAND") {
    await tx.brand.delete({ where: { id } });
  } else {
    await tx.productCategory.delete({ where: { id } });
  }

  await tx.auditLog.create({
    data: {
      userId: actorId,
      action: kind + "_PERMANENTLY_DELETED",
      entityType: kind === "CATEGORY" ? "ProductCategory" : kind === "BRAND" ? "Brand" : "Product",
      entityId: id,
      reason: "Administrator-confirmed permanent catalogue deletion",
      beforeData: review.beforeData,
      afterData: { deleted: true, commandId, dependentHistoryPreserved: true },
    },
  });

  return kind === "PRODUCT" ? { productId: id } : {};
}
