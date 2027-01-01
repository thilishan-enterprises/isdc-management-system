import { createHash, randomUUID } from "node:crypto";
import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { collectionDate, collectionDay } from "@/lib/collection-money";
import { lockInventoryProducts } from "@/lib/inventory-lock";
import { parseProductCommission } from "@/lib/employee-commission-money";
import { averageCost, averageValue, changeCost, costPoolSelect, declaredInventoryTotal, increaseCost, purchaseCost, unitCost } from "./inventory-cost";

type Tx = Prisma.TransactionClient;
export class InventoryError extends Error {}
export const rejectInventory = (reason: string): never => { throw new InventoryError(reason); };
const limit = 2_147_483_647;
export function inventoryName(value: string) {
  const result = value.trim().replace(/\s+/g, " ");
  if (!result || result.length > 150) rejectInventory("Enter a name of 1 to 150 characters.");
  return result;
}
export function inventoryQuantity(value: string, min = 0) {
  if (!/^\d{1,10}$/.test(value)) rejectInventory("Enter a valid whole quantity.");
  const quantity = Number(value);
  if (quantity < min || quantity > limit) rejectInventory("Quantity is outside the supported range.");
  return quantity;
}
export function inventoryPrice(value: string) {
  if (!/^\d{1,10}(?:\.\d{1,2})?$/.test(value)) rejectInventory("Enter a selling price with at most two decimal places.");
  const price = new Prisma.Decimal(value);
  if (!price.gt(0)) rejectInventory("Selling price must be positive.");
  return price;
}
export function inventoryDate(day: string) {
  const value = collectionDate(day);
  if (!value || day > collectionDay()) return rejectInventory("Choose a valid business date on or before today.");
  // The receipt column stores a calendar date rather than a Colombo midnight instant.
  return new Date(day + "T00:00:00.000Z");
}
export type InventoryResult = { productId?: string; products?: number; variants?: number; items?: number; units?: number; rows?: number;
  deferred?: number; stockInitialization?: { variantId: string | null; previousStock: null; stock: number; unitCost: string | null;
    inventoryValue: string | null; day: string; reason: string };
  initialization?: { variantId:string|null; stock:number; basis:string; declaredCost:string; previousKnownCost:string; resultingKnownCost:string; reason:string } };
type Command = { key: string; kind: string; reference?: string; filename?: string };
export async function runInventoryCommand(actorId: string, command: Command, work: (tx: Tx, id: string) => Promise<InventoryResult>,
  access: "ADMIN" | "COMMISSION" = "ADMIN") {
  if (!/^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(command.key)) rejectInventory("Invalid operation reference.");
  const digest = createHash("sha256").update(JSON.stringify(command)).digest("hex");
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await prisma.$transaction(async tx => {
        const [user] = await tx.$queryRaw<{ employeeId: string | null }[]>`
          SELECT "employeeId" FROM "User" WHERE id=${actorId} AND "isActive"
            AND (role='ADMIN' OR (${access}='COMMISSION' AND role='STAFF')) FOR SHARE
        `;
        if (!user) rejectInventory("Administrator access is required.");
        if (user.employeeId) {
          const employees = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "Employee" WHERE id=${user.employeeId} AND "isActive" FOR SHARE`;
          if (!employees.length) rejectInventory("Administrator access is required.");
        }
        await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtext(${actorId}), hashtext(${command.key}))`;
        const prior = await tx.inventoryCommand.findUnique({ where: { actorId_key: { actorId, key: command.key } } });
        if (prior) {
          if (prior.digest !== digest) rejectInventory("This operation reference has already been used.");
          return { id: prior.id, result: prior.result as InventoryResult, replayed: true };
        }
        const id = randomUUID();
        const result = await work(tx, id);
        await tx.inventoryCommand.create({ data: { id, actorId, key: command.key, digest, kind: command.kind,
          reference: command.reference?.trim().slice(0, 200) || null, filename: command.filename?.trim().slice(0, 255) || null, result } });
        await tx.auditLog.create({ data: { userId: actorId, entityType: "InventoryCommand", entityId: id,
          action: "INVENTORY_" + command.kind, afterData: result } });
        return { id, result, replayed: false };
      }, { isolationLevel: "Serializable", timeout: command.kind === "PRODUCT_IMPORT" || access === "COMMISSION" ? 60_000 : 30_000, maxWait: 5_000 });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && (error.code === "P2034" || error.code === "P2002")) {
        if (attempt < 2) continue;
        if (error.code === "P2002") rejectInventory("A matching catalog identity already exists.");
        rejectInventory("Inventory changed during this operation. Review the latest values and retry.");
      }
      throw error;
    }
  }
  return rejectInventory("Inventory changed. Review the latest values and retry.");
}

export const stockProductSelect = {
  ...costPoolSelect, stockInitialized: true, buyingPrice: true, buyingReference: true,
  id: true, name: true, price: true, salesCommission: true, isActive: true, lowStockThreshold: true, updatedAt: true,
  productBrands: { select: { id: true, price: true, salesCommission: true, lowStockThreshold: true, isActive: true,
    ...costPoolSelect, stockInitialized: true, buyingPrice: true, buyingReference: true,
    openingBaseline: true, updatedAt: true, brand: { select: { id: true, name: true, isActive: true } } } },
  openingBaseline: true,
} satisfies Prisma.ProductSelect;
type StockProduct = Prisma.ProductGetPayload<{ select: typeof stockProductSelect }>;
export function stockItems(product: StockProduct) {
  return product.productBrands.length ? product.productBrands.map(variant => ({
    productId: product.id, id: variant.id, productName: product.name, brandName: variant.brand.name, brandId: variant.brand.id,
    price: variant.price.toFixed(2), salesCommission: variant.salesCommission?.toFixed(2) ?? null, stock: variant.stockQuantity, threshold: variant.lowStockThreshold, baseline: variant.openingBaseline,
    active: product.isActive && variant.isActive && variant.brand.isActive, ownActive: variant.isActive, version: variant.updatedAt.toISOString(),
    stockInitialized: variant.stockInitialized, ...costView(variant),
  })) : [{
    productId: product.id, id: null, productName: product.name, brandName: null, brandId: null,
    price: product.price.toFixed(2), salesCommission: product.salesCommission?.toFixed(2) ?? null, stock: product.stockQuantity, threshold: product.lowStockThreshold, baseline: product.openingBaseline,
    active: product.isActive, ownActive: product.isActive, version: product.updatedAt.toISOString(),
    stockInitialized: product.stockInitialized, ...costView(product),
  }];
}
function costView(item: Pick<StockProduct,"buyingPrice"|"buyingReference"|"knownInventoryCost"|"inventoryCostKnown"|"stockQuantity"|"stockInitialized">) {
  return { buyingPrice:item.buyingPrice?.toFixed(2) ?? null, buyingReference:item.buyingReference?.toFixed(2) ?? null,
    knownInventoryCost:item.knownInventoryCost.toFixed(2), inventoryCostKnown:item.stockInitialized && (item.stockQuantity === 0 || item.inventoryCostKnown),
    averageInventoryCost:averageCost(item) };
}
export function inventoryBuyingPrice(value: unknown) {
  try { return unitCost(value); } catch { return rejectInventory("Enter a positive buying price with at most two decimal places."); }
}
function itemPool(item: StockItem) {
  return { stockQuantity:item.stock, knownInventoryCost:item.knownInventoryCost, inventoryCostKnown:item.inventoryCostKnown };
}
export type StockItem = ReturnType<typeof stockItems>[number];
export function formatRecordedUnits(items: { stockInitialized: boolean; stock: number }[]) {
  const known = items.filter(item => item.stockInitialized);
  const units = known.reduce((sum, item) => sum + Math.max(0, item.stock), 0);
  return known.length === items.length ? units : known.length ? units.toLocaleString() + " recorded" : "Not recorded";
}
export type StockEntry = { productId: string; variantId: string | null; stock: number; quantity: string; notes?: string;
  version?: string; buyingPrice?: string; newSellingPrice?: string; correctionBasis?: "AVERAGE"|"DECLARED"|"UNKNOWN" };
type Receipt = { entries: StockEntry[]; day: string; kind: "RECEIPT" | "STOCK_IMPORT" | "ADJUSTMENT"; direction?: "IN" | "OUT"; reason?: string; notes?: string; filename?: string; rowCount?: number };
export async function changeInventory(tx: Tx, commandId: string, actorId: string, request: Receipt): Promise<InventoryResult> {
  const { entries, day, kind } = request;
  if (!entries.length || entries.length > 2_000) rejectInventory("Add between 1 and 2,000 stock items.");
  if (new Set(entries.map(row => JSON.stringify([row.productId, row.variantId]))).size !== entries.length) rejectInventory("A stock item appears more than once.");
  const date = inventoryDate(day);
  const reason = request.reason?.trim() ?? "";
  const notes = request.notes?.trim() ?? "";
  if (notes.length > 1000 || reason.length > 150) rejectInventory("Reason or notes are too long.");
  if (kind === "ADJUSTMENT" && (entries.length !== 1 || notes.length < 5 || !reason || !["IN", "OUT"].includes(request.direction ?? "")))
    rejectInventory("Select a reason and enter a supporting explanation.");
  const direction = kind === "ADJUSTMENT" && request.direction === "OUT" ? "OUT" : "IN";
  await lockInventoryProducts(tx, entries.map(row => row.productId));
  const products = await tx.product.findMany({ where: { id: { in: entries.map(row => row.productId) } }, select: stockProductSelect });
  const catalog = new Map(products.map(product => [product.id, stockItems(product)]));
  const brandIds = new Set(products.flatMap(product => product.productBrands.map(variant => variant.brand.id)));
  if (kind !== "ADJUSTMENT" && brandIds.size) {
    await tx.$queryRaw`SELECT id FROM "Brand" WHERE id IN (${Prisma.join([...brandIds].sort())}) ORDER BY id FOR SHARE`;
  }
  let units = 0;
  for (const [index, row] of entries.entries()) {
    const item = catalog.get(row.productId)?.find(item => item.id === row.variantId);
    if (!item || (kind !== "ADJUSTMENT" && !item.active)) return rejectInventory("A stock item is unavailable.");
    if (!item.stockInitialized) rejectInventory(`Initialize physical stock for ${item.productName} before changing quantities.`);
    if (row.stock !== item.stock || row.version !== item.version) rejectInventory(`Stock changed since review for ${item.productName}. Refresh the inventory and review the quantity again.`);
    const amount = inventoryQuantity(row.quantity, 1);
    const resultingStock = item.stock + (direction === "OUT" ? -amount : amount);
    if (resultingStock < 0 || resultingStock > limit) rejectInventory("The resulting quantity is outside the supported stock range.");
    const receipt = kind !== "ADJUSTMENT";
    if (receipt && !item.inventoryCostKnown) rejectInventory(`Initialize inventory cost for ${item.productName} before receiving new stock.`);
    if (!receipt && row.newSellingPrice) rejectInventory("Change selling prices separately from stock adjustments.");
    const buyingPrice = receipt || (direction === "IN" && row.correctionBasis === "DECLARED") ? inventoryBuyingPrice(row.buyingPrice) : null;
    if (!receipt && direction === "IN" && !["AVERAGE","DECLARED","UNKNOWN"].includes(row.correctionBasis ?? ""))
      rejectInventory("Choose a cost basis for the stock correction.");
    if (!receipt && direction === "IN" && row.correctionBasis === "AVERAGE" && (!item.inventoryCostKnown || item.stock <= 0))
      rejectInventory("There is no known current average cost to use.");
    const incoming = buyingPrice ? purchaseCost(buyingPrice, amount) :
      row.correctionBasis === "AVERAGE" && direction === "IN" ? averageValue(item.knownInventoryCost, item.stock, amount) : null;
    const cost = changeCost(itemPool(item), direction === "OUT" ? -amount : amount, incoming,
      receipt ? "PURCHASE" : direction === "OUT" ? "AVERAGE" : incoming === null ? "UNKNOWN" : "CORRECTION");
    const price = row.newSellingPrice ? inventoryPrice(row.newSellingPrice) : null;
    const data = { ...cost.balance, ...(receipt && buyingPrice ? {buyingPrice} : {}), ...(price ? {price} : {}) };
    if (item.id) await tx.productBrand.update({ where: { id: item.id }, data });
    else await tx.product.update({ where: { id: item.productId }, data });
    if (receipt && buyingPrice && !buyingPrice.eq(item.buyingPrice ?? 0)) await tx.productPriceChange.create({data:{
      productId:item.productId, productBrandId:item.id, commandId, priceType:"BUYING", previousPrice:item.buyingPrice, newPrice:buyingPrice, reason:notes || null,
    }});
    if (price && !price.eq(item.price)) await tx.productPriceChange.create({data:{
      productId:item.productId, productBrandId:item.id, commandId, previousPrice:item.price, newPrice:price, reason:notes || null,
    }});
    await tx.inventoryMovement.create({ data: {
      productId: item.productId, productBrandId: item.id, productBrandIdSnapshot: item.id, productNameSnapshot: item.productName,
      brandNameSnapshot: item.brandName, quantity: amount, previousStock: item.stock, resultingStock, businessDate: date,
      type: kind === "ADJUSTMENT" ? "MANUAL_ADJUSTMENT" : "STOCK_IN", direction, actorUserId: actorId,
      reason: [reason || "Stock received", notes, row.notes?.trim().slice(0, 1000)].filter(Boolean).join(" — "),
      inventoryCommandId: commandId, originatingEventKey: `inventory:${commandId}:${index}`,
      ...cost.evidence, purchaseUnitCost: receipt ? buyingPrice : null,
    } });
    units += amount;
  }
  return { items: entries.length, units, ...(request.rowCount ? { rows: request.rowCount } : {}) };
}
export type VariantInput = { brandId: string; price: string; buyingPrice?: string; quantity: string; threshold: string; salesCommission?: string };
export type ProductInput = { name: string; categoryId: string; variants: VariantInput[] };
async function validateCategory(tx: Tx, id: string) {
  if (!id) return;
  const result = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "ProductCategory" WHERE id=${id} AND "isActive" FOR SHARE`;
  if (!result.length) rejectInventory("Select an active category.");
}
function openingTerms(value: VariantInput) {
  const price = inventoryPrice(value.price);
  const buyingReference = value.buyingPrice?.trim() ? inventoryBuyingPrice(value.buyingPrice.trim()) : null;
  let salesCommission: Prisma.Decimal | null;
  try { salesCommission = parseProductCommission(value.salesCommission ?? ""); }
  catch { return rejectInventory("Enter a nonnegative sales commission with up to two decimal places, or leave it blank."); }
  const stockInitialized = Boolean(value.quantity?.trim());
  const stockQuantity = stockInitialized ? inventoryQuantity(value.quantity.trim()) : 0;
  const lowStockThreshold = inventoryQuantity(value.threshold || "0");
  const cost = stockQuantity ? changeCost({stockQuantity:0,knownInventoryCost:"0",inventoryCostKnown:true}, stockQuantity,
    buyingReference ? purchaseCost(buyingReference,stockQuantity) : null, buyingReference ? "OPENING" : "UNKNOWN") : null;
  const pricing = { buyingReference, stockInitialized, inventoryCostKnown:stockInitialized && (!stockQuantity || Boolean(buyingReference)),
    knownInventoryCost:cost?.balance.knownInventoryCost ?? "0" };
  return { data: { price, stockQuantity, lowStockThreshold, salesCommission, ...pricing }, evidence: cost?.evidence };
}
function openingPrices(productId: string, variantId: string | null, commandId: string, data: ReturnType<typeof openingTerms>["data"]): Prisma.ProductPriceChangeCreateManyInput[] {
  return [
    ...(data.buyingReference ? [{productId,productBrandId:variantId,commandId,priceType:"BUYING_REFERENCE" as const,
      newPrice:data.buyingReference,reason:"Initial configured buying price"}] : []),
    {productId,productBrandId:variantId,commandId,newPrice:data.price,reason:"Initial selling price"},
  ];
}
function openingMovement(product: { id: string; name: string }, variant: { id: string; brand: { name: string } } | null,
  commandId: string, actor: string, index: string, terms: ReturnType<typeof openingTerms>, day: Date): Prisma.InventoryMovementCreateManyInput {
  const { stockQuantity } = terms.data;
  return {
    productId: product.id, productNameSnapshot: product.name, productBrandId: variant?.id, productBrandIdSnapshot: variant?.id,
    brandNameSnapshot: variant?.brand.name, type: "OPENING_STOCK", direction: "IN", quantity: stockQuantity,
    previousStock: 0, resultingStock: stockQuantity, businessDate: day,
    actorUserId: actor, reason: "Opening stock", inventoryCommandId: commandId, originatingEventKey: `inventory:${commandId}:${index}`,
    ...terms.evidence,
  };
}
export async function addInventoryVariant(tx: Tx, commandId: string, actor: string, product: { id: string; name: string },
  value: VariantInput, index: string) {
  const terms = openingTerms(value);
  const { data } = terms;
  let variant: { id: string; brand: { name: string } } | null = null;
  if (value.brandId) {
    const [brand] = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "Brand" WHERE id=${value.brandId} AND "isActive" FOR SHARE`;
    if (!brand) rejectInventory("Select an active brand.");
    variant = await tx.productBrand.create({ data: { productId: product.id, brandId: value.brandId, ...data },
      select: { id: true, brand: { select: { name: true } } } });
  } else {
    await tx.product.update({ where: { id: product.id }, data });
  }
  await tx.productPriceChange.createMany({ data: openingPrices(product.id, variant?.id ?? null, commandId, data) });
  if (data.stockQuantity) await tx.inventoryMovement.create({
    data: openingMovement(product, variant, commandId, actor, index, terms, inventoryDate(collectionDay())),
  });
  return data.stockQuantity;
}

export async function registerInventoryProducts(tx: Tx, commandId: string, actor: string, inputs: ProductInput[]): Promise<InventoryResult> {
  const categories = [...new Set(inputs.flatMap(input => input.categoryId ? [input.categoryId] : []))].sort();
  if (categories.length) {
    const matching = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM "ProductCategory" WHERE id IN (${Prisma.join(categories)}) AND "isActive" ORDER BY id FOR SHARE
    `;
    if (matching.length !== categories.length) rejectInventory("A reviewed category is no longer active.");
  }
  const brandIds = [...new Set(inputs.flatMap(input => input.variants.flatMap(item => item.brandId ? [item.brandId] : [])))].sort();
  const brands = brandIds.length ? await tx.$queryRaw<{ id: string; name: string }[]>`
    SELECT id, name FROM "Brand" WHERE id IN (${Prisma.join(brandIds)}) AND "isActive" ORDER BY id FOR SHARE
  ` : [];
  const brandById = new Map(brands.map(brand => [brand.id, brand]));
  const products: Prisma.ProductCreateManyInput[] = [];
  const variants: Prisma.ProductBrandCreateManyInput[] = [];
  const prices: Prisma.ProductPriceChangeCreateManyInput[] = [];
  const movements: Prisma.InventoryMovementCreateManyInput[] = [];
  const day = inventoryDate(collectionDay());
  const registrationOrders = await tx.$queryRaw<{ registrationOrder: bigint }[]>`
    SELECT nextval('product_registration_order_seq') AS "registrationOrder"
    FROM generate_series(1, ${inputs.length}::int) AS series(position) ORDER BY position
  `;
  let units = 0, deferred = 0, rows = 0;
  for (const [index, input] of inputs.entries()) {
    const product = { id: randomUUID(), name: input.name, categoryId: input.categoryId || null,
      registrationOrder: registrationOrders[index].registrationOrder };
    for (const [variantIndex, item] of input.variants.entries()) {
      const terms = openingTerms(item);
      const { data } = terms;
      const brand = item.brandId ? brandById.get(item.brandId) ?? rejectInventory("A reviewed brand is no longer active.") : null;
      const variant = brand ? { id: randomUUID(), brand } : null;
      if (variantIndex === 0) products.push({ ...product, ...(variant ? { price: data.price } : data) });
      if (variant) variants.push({ id: variant.id, productId: product.id, brandId: variant.brand.id, ...data });
      prices.push(...openingPrices(product.id, variant?.id ?? null, commandId, data));
      if (data.stockQuantity) movements.push(openingMovement(product, variant, commandId, actor, `p${index}v${variantIndex}`, terms, day));
      units += data.stockQuantity;
      deferred += Number(!data.stockInitialized);
      rows++;
    }
  }
  await tx.product.createMany({ data: products });
  if (variants.length) await tx.productBrand.createMany({ data: variants });
  await tx.productPriceChange.createMany({ data: prices });
  if (movements.length) await tx.inventoryMovement.createMany({ data: movements });
  return { products: products.length, variants: variants.length, units, deferred, rows };
}
export async function registerInventoryProduct(tx: Tx, commandId: string, actor: string, input: ProductInput, index = 0) {
  const name = inventoryName(input.name);
  if (!input.variants.length || input.variants.length > 100 || (input.variants.length > 1 && input.variants.some(row => !row.brandId)) ||
    new Set(input.variants.map(row => row.brandId)).size !== input.variants.length) rejectInventory("Enter distinct brands or a single unbranded item.");
  await validateCategory(tx, input.categoryId);
  const first = input.variants[0];
  const terms = input.variants.map(openingTerms);
  const brandIds = [...new Set(input.variants.flatMap(row => row.brandId ? [row.brandId] : []))].sort();
  const brands = brandIds.length ? await tx.$queryRaw<{ id: string; name: string }[]>`
    SELECT id, name FROM "Brand" WHERE id IN (${Prisma.join(brandIds)}) AND "isActive" ORDER BY id FOR SHARE
  ` : [];
  const brandById = new Map(brands.map(brand => [brand.id, brand]));
  if (brandById.size !== brandIds.length) rejectInventory("Select an active brand.");
  const product = await tx.product.create({ data: { name, categoryId: input.categoryId || null, price: inventoryPrice(first.price),
    stockInitialized: Boolean(first.brandId || first.quantity?.trim()) } });
  const variants: Prisma.ProductBrandCreateManyInput[] = [];
  const prices: Prisma.ProductPriceChangeCreateManyInput[] = [];
  const movements: Prisma.InventoryMovementCreateManyInput[] = [];
  const day = inventoryDate(collectionDay());
  let units = 0;
  for (const [variantIndex, value] of input.variants.entries()) {
    const variantTerms = terms[variantIndex];
    const brand = value.brandId ? brandById.get(value.brandId) ?? rejectInventory("Select an active brand.") : null;
    const variant = brand ? { id: randomUUID(), brand } : null;
    if (variant) variants.push({ id: variant.id, productId: product.id, brandId: variant.brand.id, ...variantTerms.data });
    else await tx.product.update({ where: { id: product.id }, data: variantTerms.data });
    prices.push(...openingPrices(product.id, variant?.id ?? null, commandId, variantTerms.data));
    if (variantTerms.data.stockQuantity) {
      movements.push(openingMovement(product, variant, commandId, actor, `p${index}v${variantIndex}`, variantTerms, day));
    }
    units += variantTerms.data.stockQuantity;
  }
  if (variants.length) await tx.productBrand.createMany({ data: variants });
  if (prices.length) await tx.productPriceChange.createMany({ data: prices });
  if (movements.length) await tx.inventoryMovement.createMany({ data: movements });
  return { productId: product.id, units, variants: input.variants.filter(row => row.brandId).length,
    deferred: input.variants.filter(row => !row.quantity?.trim()).length };
}

export async function initializeStock(tx: Tx, commandId: string, actor: string, input: {
  productId: string; variantId: string | null; version: string; quantity: string; unitCost?: string;
  day: string; reason: string; reference?: string;
}): Promise<InventoryResult> {
  const reason = input.reason?.trim() ?? "";
  if (reason.length < 5 || reason.length > 1000) rejectInventory("Enter an explanation of 5 to 1,000 characters.");
  const date = inventoryDate(input.day);
  const stock = inventoryQuantity(input.quantity);
  const unit = input.unitCost ? inventoryBuyingPrice(input.unitCost) : null;
  if (!stock && unit) rejectInventory("Leave unit cost blank when initializing zero stock.");
  await lockInventoryProducts(tx, [input.productId]);
  const product = await tx.product.findUniqueOrThrow({ where: { id: input.productId }, select: stockProductSelect });
  const item = stockItems(product).find(item => item.id === input.variantId);
  if (!item || item.version !== input.version || item.stockInitialized) return rejectInventory("Stock was initialized or changed. Refresh before trying again.");
  const inventoryValue = unit ? purchaseCost(unit, stock) : stock === 0 ? "0.00" : null;
  const data = { stockInitialized: true, stockQuantity: stock, inventoryCostKnown: inventoryValue !== null,
    knownInventoryCost: inventoryValue ?? "0" };
  if (item.id) await tx.productBrand.update({ where: { id: item.id }, data });
  else await tx.product.update({ where: { id: item.productId }, data });
  if (stock) await tx.inventoryMovement.create({ data: {
    productId: item.productId, productBrandId: item.id, productBrandIdSnapshot: item.id, productNameSnapshot: item.productName,
    brandNameSnapshot: item.brandName, type: "OPENING_STOCK", direction: "IN", quantity: stock,
    previousStock: 0, resultingStock: stock, businessDate: date, actorUserId: actor, reason,
    inventoryCommandId: commandId, originatingEventKey: `initialize-stock:${commandId}`,
    costBasis: unit ? "OPENING" : "UNKNOWN", movementCost: inventoryValue, previousKnownCost: "0",
    resultingKnownCost: data.knownInventoryCost, previousCostKnown: true, resultingCostKnown: data.inventoryCostKnown,
  } });
  const stockInitialization = { variantId: item.id, previousStock: null, stock,
    unitCost: unit?.toFixed(2) ?? null, inventoryValue, day: input.day, reason };
  await tx.auditLog.create({ data: { userId: actor, entityType: "Product", entityId: item.productId,
    action: "PRODUCT_STOCK_INITIALIZED", reason, beforeData: { stockInitialized: false, stock: null },
    afterData: { ...stockInitialization, brand: item.brandName, reference: input.reference?.trim().slice(0, 200) || null, commandId } } });
  return { productId: item.productId, stockInitialization };
}
export async function editInventoryProduct(tx: Tx, actor: string, id: string, version: string, name: string, categoryId: string) {
  await lockInventoryProducts(tx, [id]);
  const product = await tx.product.findUniqueOrThrow({ where: { id } });
  if (product.updatedAt.toISOString() !== version) rejectInventory("Product changed. Refresh before editing.");
  if (product.categoryId !== (categoryId || null)) await validateCategory(tx, categoryId);
  const data = { name: inventoryName(name), categoryId: categoryId || null };
  await tx.product.update({ where: { id }, data });
  await tx.auditLog.create({ data: { userId: actor, entityType: "Product", entityId: id, action: "PRODUCT_METADATA_UPDATED",
    beforeData: { name: product.name, categoryId: product.categoryId }, afterData: data } });
  return { productId: id };
}

export async function unusedInventoryVariantIds(tx: Tx, productId: string) {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT v.id FROM "ProductBrand" v
    WHERE v."productId"=${productId} AND v."stockQuantity"=0 AND v."knownInventoryCost"=0
      AND COALESCE(v."openingBaseline",0)=0
      AND NOT EXISTS (SELECT 1 FROM "SaleItem" s WHERE s."productBrandId"=v.id)
      AND NOT EXISTS (SELECT 1 FROM "InventoryMovement" m WHERE m."productBrandId"=v.id OR m."productBrandIdSnapshot"=v.id)
      AND NOT EXISTS (SELECT 1 FROM "SaleReturnPlanItem" r WHERE r."originalProductBrandId"=v.id)
      AND NOT EXISTS (SELECT 1 FROM "SaleReturnReceiptItem" r WHERE r."originalProductBrandId"=v.id)
      AND NOT EXISTS (SELECT 1 FROM "SaleReturnDisposition" r WHERE r."originalProductBrandId"=v.id)
      AND NOT EXISTS (
        SELECT 1 FROM "ProductPriceChange" p LEFT JOIN "InventoryCommand" c ON c.id=p."commandId"
        WHERE p."productBrandId"=v.id AND (
          p."previousPrice" IS NOT NULL OR c.kind IS NULL OR c.kind NOT IN ('REGISTER','VARIANT','PRODUCT_IMPORT')
        )
      )
      AND NOT EXISTS (
        SELECT 1 FROM "AuditLog" a WHERE a."entityId"=v."productId" AND a.action='PRODUCT_STOCK_INITIALIZED'
          AND a."afterData"->>'variantId'=v.id
      )
  `;
  return new Set(rows.map(row => row.id));
}
export async function editInventoryItem(tx: Tx, commandId: string, actor: string, input: {
  productId: string; variantId: string | null; version: string; price: string; threshold: string; active: boolean; reason?: string; buyingReference?: string; brandId?: string;
}) {
  await lockInventoryProducts(tx, [input.productId]);
  const product = await tx.product.findUniqueOrThrow({ where: { id: input.productId }, select: stockProductSelect });
  const item = stockItems(product).find(item => item.id === input.variantId);
  if (!item || item.version !== input.version) return rejectInventory("Inventory item changed. Refresh before editing.");
  if (typeof input.active !== "boolean") rejectInventory("Choose a valid status.");
  const price = inventoryPrice(input.price);
  const threshold = inventoryQuantity(input.threshold);
  const reason = input.reason?.trim();
  if (reason && reason.length > 1000) rejectInventory("The reason is too long.");
  if (input.active !== item.ownActive && !reason) rejectInventory("Enter a reason for the status change.");
  const brandChanged = input.brandId !== undefined && input.brandId !== item.brandId;
  let replacementBrand: { id: string; name: string } | undefined;
  if (brandChanged) {
    if (!item.id || !(await unusedInventoryVariantIds(tx, input.productId)).has(item.id)) {
      rejectInventory("This variant has stock or operational history. Add a new variant and manage the existing one separately.");
    }
    if (!reason || reason.length < 5) rejectInventory("Enter a reason for correcting the assigned brand.");
    if (product.productBrands.some(variant => variant.brand.id === input.brandId)) rejectInventory("This product already has a variant for that brand.");
    [replacementBrand] = await tx.$queryRaw<{ id: string; name: string }[]>`
      SELECT id, name FROM "Brand" WHERE id=${input.brandId} AND "isActive" FOR SHARE
    `;
    if (!replacementBrand) rejectInventory("Select an active brand.");
  }
  if (!price.eq(item.price)) await tx.productPriceChange.create({ data: { productId: input.productId, productBrandId: input.variantId,
    commandId, previousPrice: item.price, newPrice: price, reason: reason || null } });
  const buyingReference = input.buyingReference ? inventoryBuyingPrice(input.buyingReference) : null;
  if (buyingReference && !buyingReference.eq(item.buyingReference ?? 0)) await tx.productPriceChange.create({data:{
    productId:item.productId,productBrandId:item.id,commandId,priceType:"BUYING_REFERENCE",previousPrice:item.buyingReference,
    newPrice:buyingReference,reason:reason || null,
  }});
  const data = { price, lowStockThreshold: threshold, isActive: input.active, ...(buyingReference ? {buyingReference} : {}) };
  if (item.id) await tx.productBrand.update({ where: { id: item.id }, data: { ...data, ...(replacementBrand && { brandId: replacementBrand.id }) } });
  else await tx.product.update({ where: { id: product.id }, data });
  await tx.auditLog.create({ data: { userId: actor, entityType: "Product", entityId: item.productId,
    action: replacementBrand ? "PRODUCT_BRAND_CORRECTED" : input.active !== item.ownActive ? "PRODUCT_LIFECYCLE" : "PRODUCT_ITEM_UPDATED", reason,
    beforeData: { variantId: item.id, price: item.price, lowStockThreshold: item.threshold, active: item.ownActive,
      ...(replacementBrand && { brandId: item.brandId, brandName: item.brandName }) },
    afterData: { variantId: item.id, price: price.toFixed(2), lowStockThreshold: threshold, active: input.active,
      ...(replacementBrand && { brandId: replacementBrand.id, brandName: replacementBrand.name }) } } });
  return { productId: product.id };
}

export type InitializeInventoryCost = { productId:string; variantId:string|null; version:string; stock:number;
  declaredCost:string; reason:string; attested:boolean; reference?:string };
export async function initializeInventoryCost(tx:Tx, input:InitializeInventoryCost): Promise<InventoryResult> {
  const reason = typeof input.reason === "string" ? input.reason.trim() : "";
  if (input.attested !== true || reason.length < 5 || reason.length > 1000) rejectInventory("Attest to the current inventory and enter a supporting explanation.");
  await lockInventoryProducts(tx,[input.productId]);
  const product = await tx.product.findUniqueOrThrow({where:{id:input.productId},select:stockProductSelect});
  const item = stockItems(product).find(item => item.id === input.variantId);
  if (!item || item.version !== input.version || item.stock !== input.stock) return rejectInventory("Stock changed since review. Refresh the inventory and review the quantity again.");
  if (item.inventoryCostKnown || item.stock <= 0) rejectInventory("Only positive inventory with an unknown cost can be initialized.");
  const mixed = !new Prisma.Decimal(item.knownInventoryCost).isZero();
  let declaredCost: string;
  try {
    declaredCost = (mixed ? declaredInventoryTotal(input.declaredCost) : unitCost(input.declaredCost)).toFixed(2);
  } catch (error) {
    return rejectInventory(error instanceof RangeError ? error.message : "Enter a valid reviewed cost.");
  }
  const resultingKnownCost = increaseCost(item.knownInventoryCost, mixed ? declaredCost : purchaseCost(declaredCost,item.stock));
  if (resultingKnownCost.split(".")[0].length > 22) rejectInventory("The resulting inventory cost exceeds the supported range.");
  const data = {knownInventoryCost:resultingKnownCost,inventoryCostKnown:true};
  if (item.id) await tx.productBrand.update({where:{id:item.id},data});
  else await tx.product.update({where:{id:item.productId},data});
  return {productId:item.productId,initialization:{variantId:item.id,stock:item.stock,basis:mixed?"MISSING_COST_TOTAL":"UNIT_COST",
    declaredCost,previousKnownCost:item.knownInventoryCost,resultingKnownCost,reason}};
}

