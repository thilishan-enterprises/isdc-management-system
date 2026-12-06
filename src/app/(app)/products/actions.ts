"use server";
import { randomUUID } from "node:crypto";
import { getActiveSession } from "@/lib/auth-guards";
import { prisma } from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import { Prisma } from "@/generated/prisma/client";
import { addInventoryVariant, changeInventory, editInventoryItem, editInventoryProduct, initializeInventoryCost, initializeStock, inventoryName, InventoryError,
  registerInventoryProduct, registerInventoryProducts, rejectInventory, runInventoryCommand, stockItems, stockProductSelect, type ProductInput, type StockEntry, type VariantInput } from "@/lib/product-inventory";
import { lockInventoryProducts } from "@/lib/inventory-lock";
import { reviewInventoryImport, signInventoryPreview, validateInventoryPreview, type InventoryImport } from "@/lib/product-import";

type StockCommand = { kind: "RECEIPT" | "ADJUSTMENT"; entries: StockEntry[]; day: string; direction?: "IN" | "OUT"; reason?: string; notes?: string; reference?: string };
type Command = { key: string } & (StockCommand |
  ({ kind: "COST_INITIALIZATION" } & Parameters<typeof initializeInventoryCost>[1]) |
  ({ kind: "STOCK_INITIALIZATION" } & Parameters<typeof initializeStock>[3]) |
  { kind: "REGISTER"; product: ProductInput } |
  { kind: "METADATA"; productId: string; version: string; name: string; categoryId: string } |
  { kind: "PRODUCT_EDIT"; productId: string; version: string; name: string; categoryId: string;
    variantChanges: { variantId: string; version: string; brandId: string }[]; reason?: string } |
  { kind: "VARIANT"; productId: string; value: VariantInput } |
  ({ kind: "ITEM"; } & Parameters<typeof editInventoryItem>[3]) |
  { kind: "PRODUCT_STATUS"; productId: string; active: boolean; reason: string; version: string } |
  { kind: "BRAND" | "CATEGORY"; id?: string; name: string; active: boolean; version?: string; reason?: string });

const deny = { success: false as const, error: "Administrator access is required." };
async function adminId() {
  const session = await getActiveSession();
  return session?.user.role === "ADMIN" ? session.user.id : null;
}
function safeFailure(error: unknown, operation = "inventory command") {
  if (error instanceof InventoryError) return { success: false as const, error: error.message };
  const code = error instanceof Prisma.PrismaClientKnownRequestError ? error.code : "UNEXPECTED";
  // Prisma's invocation preamble can include paths or arguments. Log only its recognized expiration reason.
  const expiration = code === "P2028" && error instanceof Prisma.PrismaClientKnownRequestError
    ? error.message.match(/(?:Transaction already closed: )?A (?:query|commit) cannot be executed on an expired transaction\. The timeout for this transaction was \d+ ms, however \d+ ms passed since the start of the transaction\.\s*Consider increasing the interactive transaction timeout or doing less work in the transaction\./i)?.[0]
    : undefined;
  console.error("Inventory operation could not be confirmed.", { operation, code, ...(expiration && { reason: expiration }) });
  if (operation === "workbook confirmation" && code === "P2028") {
    return { success: false as const, error: "The database did not confirm the import in time. Retry the same confirmation to check whether it committed." };
  }
  return { success: false as const, error: "Could not confirm the operation. Review your data or retry the same request." };
}
function refreshInventory(productId?: string) {
  revalidatePath("/products", "layout");
  if (productId) revalidatePath("/products/" + productId);
  revalidatePath("/sales/new");
  revalidatePath("/dashboard");
}

export async function searchInventory(query: string, includeInactive = false) {
  if (!await adminId() || typeof query !== "string" || query.trim().length < 2 || query.length > 150) return [];
  const term = query.trim();
  const products = await prisma.product.findMany({
    where: { OR: [{ id: term }, { name: { contains: term, mode: "insensitive" } },
      { productBrands: { some: { brand: { name: { contains: term, mode: "insensitive" } } } } }] },
    select: stockProductSelect, take: 24, orderBy: [{ name: "asc" }, { id: "asc" }],
  });
  return products.flatMap(product => [...stockItems(product)] as ReturnType<typeof stockItems>[number][]).filter(item => (includeInactive || item.active) &&
    [item.productId, item.productName, item.brandName].some(value => value?.toLowerCase().includes(term.toLowerCase()))).slice(0, 24);
}
export async function searchProductOptions(type: "brand" | "category", query: string, includeInactive = false) {
  if (!await adminId() || typeof query !== "string" || query.length > 150) return [];
  const args = { where: { ...(includeInactive ? {} : { isActive: true }), name: { contains: query.trim(), mode: "insensitive" as const } },
    select: { id: true, name: true }, take: 30, orderBy: { name: "asc" as const } };
  return type === "brand" ? prisma.brand.findMany(args) : type === "category" ? prisma.productCategory.findMany(args) : [];
}

export async function searchProductsForBrandVariant(brandId: string, query: string) {
  if (!await adminId() || typeof brandId !== "string" || !/^[\w-]{1,150}$/.test(brandId) ||
    typeof query !== "string" || query.trim().length < 2 || query.length > 150) return [];
  const brand = await prisma.brand.findFirst({ where: { id: brandId, isActive: true }, select: { id: true } });
  if (!brand) return [];
  return prisma.product.findMany({
    where: {
      isActive: true,
      name: { contains: query.trim(), mode: "insensitive" },
      AND: [
        { productBrands: { some: { isActive: true, brand: { isActive: true } } } },
        { productBrands: { none: { brandId } } },
      ],
    },
    select: { id: true, name: true },
    take: 24,
    orderBy: [{ name: "asc" }, { id: "asc" }],
  });
}

export async function readCatalogLifecycle(scope: string, id: string) {
  if (!await adminId() || typeof id !== "string" || !/^[\w-]{1,150}$/.test(id)) return null;
  if (scope === "products") {
    const product = await prisma.product.findUnique({ where:{id}, include:{ productBrands:{select:{stockQuantity:true}} } });
    if (!product) return null;
    return { id, name:product.name, active:product.isActive, version:product.updatedAt.toISOString(),
      physical:product.stockQuantity + product.productBrands.reduce((sum, row) => sum + row.stockQuantity, 0), impact:"" };
  }
  const args = { where:{id}, select:{name:true,isActive:true,updatedAt:true} };
  const row = scope === "brands" ? await prisma.brand.findUnique(args) : scope === "categories" ? await prisma.productCategory.findUnique(args) : null;
  return row && { id, name:row.name, active:row.isActive, version:row.updatedAt.toISOString(), physical:0,
    impact:scope === "brands" ? "Brand status affects availability for new sales. Stock and historical associations are preserved." : "Existing category assignments and sale availability are preserved." };
}

export async function refreshStockReview(ids: string[]) {
  if (!await adminId() || !Array.isArray(ids) || ids.length > 2000 ||
    ids.some(id => typeof id !== "string" || !id || id.length > 150)) return null;
  const products = await prisma.product.findMany({ where: { id: { in: ids } }, select: stockProductSelect });
  return products.flatMap(product => [...stockItems(product)] as ReturnType<typeof stockItems>[number][]);
}

export async function saveInventory(command: Command) {
  const actor = await adminId();
  if (!actor) return deny;
  try {
    const saved = await runInventoryCommand(actor, command, async (tx, id) => {
      switch (command.kind) {
        case "COST_INITIALIZATION": return initializeInventoryCost(tx, command);
        case "STOCK_INITIALIZATION": return initializeStock(tx, id, actor, command);
        case "REGISTER": return registerInventoryProduct(tx, id, actor, command.product);
        case "RECEIPT":
        case "ADJUSTMENT": return changeInventory(tx, id, actor, command);
        case "METADATA": return editInventoryProduct(tx, actor, command.productId, command.version, command.name, command.categoryId);
        case "PRODUCT_EDIT": {
          if (!Array.isArray(command.variantChanges) || command.variantChanges.length > 100 ||
            command.variantChanges.some(change => !change || typeof change.variantId !== "string" || typeof change.version !== "string" || typeof change.brandId !== "string"))
            rejectInventory("Refresh the product and review its brand assignments.");
          const result = await editInventoryProduct(tx, actor, command.productId, command.version, command.name, command.categoryId);
          for (const change of command.variantChanges) {
            const product = await tx.product.findUniqueOrThrow({ where: { id: command.productId }, select: stockProductSelect });
            const item = stockItems(product).find(row => row.id === change.variantId);
            if (!item) return rejectInventory("A product variant changed. Refresh and retry.");
            await editInventoryItem(tx, id, actor, { productId: command.productId, variantId: item.id,
              version: change.version, price: item.price, threshold: String(item.threshold), active: item.ownActive,
              brandId: change.brandId, reason: command.reason });
          }
          return result;
        }
        case "ITEM": return editInventoryItem(tx, id, actor, command);
        case "VARIANT": {
          await lockInventoryProducts(tx, [command.productId]);
          const product = await tx.product.findUniqueOrThrow({ where: { id: command.productId }, select: stockProductSelect });
          if (!product.productBrands.length || !command.value.brandId || !product.isActive)
            rejectInventory("Only active branded products can receive a new variant. Unbranded stock cannot be converted.");
          const units = await addInventoryVariant(tx, id, actor, product, command.value, "variant");
          return { productId: product.id, units, variants: 1 };
        }
        case "PRODUCT_STATUS": {
          if (command.reason.trim().length < 3 || command.reason.length > 1000 || typeof command.active !== "boolean")
            rejectInventory("Enter a reason for the product status change.");
          await lockInventoryProducts(tx, [command.productId]);
          const current = await tx.product.findUniqueOrThrow({ where: { id: command.productId } });
          if (current.updatedAt.toISOString() !== command.version) rejectInventory("Product changed. Refresh before updating its status.");
          await tx.product.update({ where: { id: current.id }, data: { isActive: command.active } });
          await tx.auditLog.create({ data: { userId: actor, action: "PRODUCT_LIFECYCLE", entityType: "Product",
            entityId: current.id, reason: command.reason, beforeData: { active: current.isActive }, afterData: { active: command.active } } });
          return { productId: current.id };
        }
        case "BRAND":
        case "CATEGORY": {
          const data = { name: inventoryName(command.name), isActive: command.active };
          if (typeof data.isActive !== "boolean") rejectInventory("Choose a valid status.");
          const brand = command.kind === "BRAND";
          const current = command.id ? (brand ? await tx.brand.findUniqueOrThrow({ where: { id: command.id } })
            : await tx.productCategory.findUniqueOrThrow({ where: { id: command.id } })) : null;
          if (current && current.updatedAt.toISOString() !== command.version) rejectInventory("This record changed. Refresh and retry.");
          if (current && current.isActive !== data.isActive && !command.reason?.trim()) rejectInventory("Enter a reason for the status change.");
          if ((command.reason?.length ?? 0) > 1000) rejectInventory("The reason is too long.");
          const where = current ? { id: current.id } : null;
          const saved = brand ? (where ? await tx.brand.update({ where, data }) : await tx.brand.create({ data }))
            : (where ? await tx.productCategory.update({ where, data }) : await tx.productCategory.create({ data }));
          await tx.auditLog.create({ data: { userId: actor, action: "CATALOG_" + command.kind, entityType: command.kind, entityId: saved.id,
            reason: command.reason || null, beforeData: current ? { name: current.name, active: current.isActive } : Prisma.DbNull,
            afterData: { name: saved.name, active: saved.isActive } } });
          return {};
        }
        default: return rejectInventory("Unsupported inventory operation.");
      }
    });
    refreshInventory(saved.result.productId);
    return { success: true as const, ...saved };
  } catch (error) { return safeFailure(error); }
}

export async function previewProductImport(input: InventoryImport) {
  try {
    const actor = await adminId();
    if (!actor) return deny;
    const rows = await reviewInventoryImport(prisma, input);
    return { success: true as const, rows, token: signInventoryPreview(actor, input, rows) };
  } catch (error) { return safeFailure(error, "workbook preview"); }
}

export async function confirmProductImport(input: InventoryImport, token: string, key: string) {
  try {
    const actor = await adminId();
    if (!actor) return deny;
    const saved = await runInventoryCommand(actor, { ...input, key, token } as InventoryImport & { key: string; token: string }, async (tx, id) => {
      const rows = await reviewInventoryImport(tx, input);
      validateInventoryPreview(token, actor, input, rows);
      if (rows.some(row => "error" in row)) rejectInventory("Resolve the validation errors before importing.");
      if (input.kind === "STOCK_IMPORT") {
        const entries = rows.flatMap(row => "stock" in row ? [
          { productId: row.productId, variantId: row.variantId, stock: row.stock, version: row.version, buyingPrice: row.buyingPrice, newSellingPrice: row.newSellingPrice, quantity: row.quantity, notes: row.notes },
        ] : []);
        return changeInventory(tx, id, actor, { kind: "STOCK_IMPORT", day: input.day, entries, rowCount: rows.length });
      }
      const categories = new Map<string, string>();
      const brands = new Map<string, string>();
      const newCategories: Prisma.ProductCategoryCreateManyInput[] = [];
      const newBrands: Prisma.BrandCreateManyInput[] = [];
      const products = new Map<string, ProductInput>();
      for (const row of rows) {
        if (!("category" in row)) return rejectInventory("The workbook contains an invalid product.");
        let categoryId = row.categoryId ?? categories.get(row.category.toLowerCase());
        if (!categoryId && row.createCategory) {
          categoryId = randomUUID();
          newCategories.push({ id: categoryId, name: row.category });
          categories.set(row.category.toLowerCase(), categoryId);
        }
        let brandId = row.brandId ?? brands.get(row.brand.toLowerCase());
        if (!brandId && row.createBrand) {
          brandId = randomUUID();
          newBrands.push({ id: brandId, name: row.brand });
          brands.set(row.brand.toLowerCase(), brandId);
        }
        const group = products.get(row.name.toLowerCase()) ?? { name: row.name, categoryId: categoryId ?? "", variants: [] };
        group.variants.push({ brandId: brandId ?? "", price: row.price, buyingPrice: row.buyingPrice,
          quantity: row.quantity, threshold: row.threshold, salesCommission: row.salesCommission });
        products.set(row.name.toLowerCase(), group);
      }
      if (newCategories.length) await tx.productCategory.createMany({ data: newCategories });
      if (newBrands.length) await tx.brand.createMany({ data: newBrands });
      return registerInventoryProducts(tx, id, actor, [...products.values()]);
    });
    refreshInventory();
    return { success: true as const, ...saved };
  } catch (error) { return safeFailure(error, "workbook confirmation"); }
}

