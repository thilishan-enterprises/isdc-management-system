import { createHmac, timingSafeEqual } from "node:crypto";
import { changeCost, averageCost, isBelowAverage, purchaseCost } from "@/lib/inventory-cost";
import { Prisma } from "@/generated/prisma/client";
import { parseProductCommission } from "@/lib/employee-commission-money";
import { inventoryBuyingPrice, inventoryName, inventoryQuantity, inventoryPrice, inventoryDate, InventoryError, rejectInventory, stockItems, stockProductSelect } from "@/lib/product-inventory";
import { productHeaders, receiptHeaders } from "@/lib/product-import-headers";

export { productHeaders, receiptHeaders } from "@/lib/product-import-headers";
export type InventoryImportKind = "PRODUCT_IMPORT" | "STOCK_IMPORT";
export type InventoryImportRow = { row: number; values: string[]; formula: boolean };
export type InventoryImport = { kind: InventoryImportKind; filename: string; day: string; rows: InventoryImportRow[] };
type ProductRow = { name: string; brand: string; category: string; buyingPrice: string; price: string; quantity: string; threshold: string; salesCommission: string; brandId?: string; categoryId?: string; createBrand?: boolean; createCategory?: boolean };
type ReceiptRow = { productId: string; variantId: string | null; stock: number; version: string; buyingPrice: string; newSellingPrice?: string; purchaseTotal: string; projectedAverage: string | null; belowCost: boolean; quantity: string; name: string; brand: string; notes: string };
type Row = { row: number; error: string } | ({ row: number } & (ProductRow | ReceiptRow));
type Tx = Prisma.TransactionClient;

async function lookup(tx: Tx, entities: "Brand" | "Product" | "ProductCategory", names: string[]) {
  if (!names.length) return new Map<string, { id: string; name: string; isActive: boolean }[]>();
  const result = await tx.$queryRaw<{ id: string; name: string; isActive: boolean; normalized: string }[]>`
    SELECT id, name, "isActive", settlement_guard.catalog_name(name) AS normalized FROM ${Prisma.raw('"' + entities + '"')}
    WHERE settlement_guard.catalog_name(name) IN (${Prisma.join(names)}) ORDER BY id`;
  const grouped = new Map<string, typeof result>();
  for (const row of result) grouped.set(row.normalized, [...(grouped.get(row.normalized) ?? []), row]);
  return grouped;
}
const key = (value: string) => value.toLowerCase();
function column<T>(name: string, validate: () => T): T {
  try { return validate(); }
  catch (error) {
    if (error instanceof InventoryError) rejectInventory(name + ": " + error.message);
    throw error;
  }
}
export async function reviewInventoryImport(tx: Tx, input: InventoryImport) {
  if (!["PRODUCT_IMPORT", "STOCK_IMPORT"].includes(input.kind) || !Array.isArray(input.rows) || !input.rows.length || input.rows.length > 2_000 ||
    typeof input.filename !== "string" || !input.filename.toLowerCase().endsWith(".xlsx") || input.filename.length > 255) rejectInventory("Choose an Excel workbook of at most 2,000 rows.");
  if (input.rows.some(row => !row || !Number.isInteger(row.row) || row.row < 2 || row.row > 2_001) ||
    new Set(input.rows.map(row => row.row)).size !== input.rows.length) {
    rejectInventory("The workbook contains invalid or duplicate row positions. Download a fresh template and paste the values into the Inventory sheet.");
  }
  if (input.kind === "STOCK_IMPORT") inventoryDate(input.day);
  const headings = input.kind === "PRODUCT_IMPORT" ? productHeaders : receiptHeaders;
  type ParsedRow = { row: number; name: string; brand: string; quantity: string; buyingPrice: string; salesCommission?: string; newSellingPrice?: string; category?: string; price?: string; threshold?: string; notes?: string };
  const parsed = input.rows.map((row): ParsedRow | { row: number; error: string } => {
    try {
      if (row.formula) rejectInventory("Formulas are unsupported. Paste the result as a plain value.");
      if (!Array.isArray(row.values) || (row.values.length !== headings.length &&
        !(input.kind === "PRODUCT_IMPORT" && row.values.length === headings.length - 1))) rejectInventory("The number of columns does not match the template.");
      const invalidColumn = row.values.findIndex(value => typeof value !== "string" || value.length > 1000);
      if (invalidColumn !== -1) rejectInventory(headings[invalidColumn] + ": use a plain value of at most 1,000 characters.");
      const [product, brand, third, fourth, fifth, sixth, seventh, commission = ""] = row.values.map(value => value.trim());
      if (!product) rejectInventory("Product Name: enter a product name.");
      if (input.kind === "PRODUCT_IMPORT" && !fifth) rejectInventory("Selling Price: enter a positive selling price.");
      const name = column("Product Name", () => inventoryName(product));
      const brandName = brand ? column("Brand", () => inventoryName(brand)) : "";
      if (input.kind === "PRODUCT_IMPORT" && /^0+(?:\.0+)?$/.test(fourth)) {
        rejectInventory("Buying Price: enter a positive price or leave blank if the actual price is unknown.");
      }
      let salesCommission = "";
      if (input.kind === "PRODUCT_IMPORT") {
        try { salesCommission = parseProductCommission(commission)?.toFixed(2) ?? ""; }
        catch { rejectInventory("Sales Commission per Unit: enter a nonnegative amount with up to two decimal places, or leave blank."); }
      }
      return input.kind === "PRODUCT_IMPORT" ? { row: row.row, name, brand: brandName, category: third ? column("Category", () => inventoryName(third)) : "",
        buyingPrice: fourth ? column("Buying Price", () => inventoryBuyingPrice(fourth).toFixed(2)) : "",
        price: column("Selling Price", () => inventoryPrice(fifth).toFixed(2)),
        quantity: sixth ? column("Opening Stock", () => String(inventoryQuantity(sixth))) : "",
        threshold: column("Low Stock Threshold", () => String(inventoryQuantity(seventh || "0"))), salesCommission } :
        { row: row.row, name, brand: brandName, quantity: column("Received Quantity", () => String(inventoryQuantity(third, 1))),
          buyingPrice: column("Buying Price per Unit", () => inventoryBuyingPrice(fourth).toFixed(2)),
          newSellingPrice: fifth ? column("New Selling Price", () => inventoryPrice(fifth).toFixed(2)) : undefined, notes: sixth };
    } catch (error) {
      return { row: row.row, error: error instanceof InventoryError ? error.message : "Invalid spreadsheet row." };
    }
  });
  const valid = parsed.filter((row): row is ParsedRow => !("error" in row));
  const distinct = (values: string[]) => [...new Set(values.filter(Boolean).map(key))].sort();
  const productLookup = lookup(tx, "Product", distinct(valid.map(row => row.name)));
  let products: Awaited<typeof productLookup>;
  let brands: Awaited<typeof productLookup>;
  let categories: Awaited<typeof productLookup>;
  if (input.kind === "PRODUCT_IMPORT") {
    [products, brands, categories] = await Promise.all([
      productLookup,
      lookup(tx, "Brand", distinct(valid.map(row => row.brand))),
      lookup(tx, "ProductCategory", distinct(valid.map(row => row.category ?? ""))),
    ]);
  } else {
    products = await productLookup;
    brands = new Map();
    categories = new Map();
  }
  const receipts = input.kind === "STOCK_IMPORT" ? await tx.product.findMany({
    where: { id: { in: [...products.values()].flat().map(row => row.id) } }, select: stockProductSelect,
  }) : [];
  const grouped = new Map<string, typeof valid>();
  for (const row of valid) grouped.set(key(row.name), [...(grouped.get(key(row.name)) ?? []), row]);
  const rows: Row[] = parsed.map(row => {
    if ("error" in row) return { row: row.row, error: row.error ?? "Invalid row." };
    const failure = (error: string) => ({ row: row.row, error });
    const group = grouped.get(key(row.name))!;
    const existing = products.get(key(row.name)) ?? [];
    const duplicateRows = group.filter(other => key(other.brand) === key(row.brand) && other.row !== row.row);
    if (duplicateRows.length) return failure("Product Name / Brand: duplicate combination on row " + duplicateRows[0].row + ".");
    if (input.kind === "PRODUCT_IMPORT") {
      if (existing.length) return failure("Product already exists. Add variants from Product Details.");
      if (group.length > 100 || (group.length > 1 && group.some(other => !other.brand))) return failure("Brand: use one unbranded row or up to 100 distinct branded rows for the product.");
      if (new Set(group.map(other => key(other.category ?? ""))).size > 1) return failure("Category: use the same category on every row for this product.");
      const brand = brands.get(key(row.brand)) ?? [];
      const category = categories.get(key(row.category ?? "")) ?? [];
      if (brand.length > 1 || category.length > 1 || brand[0]?.isActive === false || category[0]?.isActive === false)
        return failure("The brand or category is ambiguous or inactive.");
      return { row: row.row, name: row.name, brand: row.brand, category: row.category!, price: row.price!, buyingPrice: row.buyingPrice, quantity: row.quantity,
        threshold: row.threshold!, salesCommission: row.salesCommission ?? "", brandId: brand[0]?.id, categoryId: category[0]?.id, createBrand: Boolean(row.brand && !brand.length),
        createCategory: Boolean(row.category && !category.length) };
    }
    if (existing.length !== 1) return failure("Product is missing or ambiguous.");
    const product = receipts.find(candidate => candidate.id === existing[0].id);
    const matches = product ? stockItems(product).filter(item => key(item.brandName ?? "") === key(row.brand)) : [];
    if (matches.length !== 1 || !matches[0].active) return failure("Stock item is missing, ambiguous or inactive.");
    const item = matches[0];
    if (!item.stockInitialized) return failure("Initialize physical stock before receiving stock.");
    if (!item.inventoryCostKnown) return failure("Initialize inventory cost before receiving stock.");
    if (item.stock + Number(row.quantity) > 2147483647) return failure("Resulting stock exceeds the supported range.");
    const purchaseTotal = purchaseCost(row.buyingPrice, Number(row.quantity));
    const cost = changeCost({stockQuantity:item.stock,knownInventoryCost:item.knownInventoryCost,inventoryCostKnown:item.inventoryCostKnown}, Number(row.quantity),purchaseTotal,"PURCHASE");
    const belowCost = isBelowAverage(row.newSellingPrice ?? item.price, cost.balance);
    return { purchaseTotal, projectedAverage:averageCost(cost.balance), belowCost, row: row.row, name: row.name, brand: row.brand, productId: item.productId, variantId: item.id, stock: item.stock, version: item.version, buyingPrice: row.buyingPrice, newSellingPrice: row.newSellingPrice, quantity: row.quantity, notes: row.notes ?? "" };
  });
  return rows;
}

function signature(text: string) {
  const secret = process.env.AUTH_SECRET ?? process.env.NEXTAUTH_SECRET;
  if (!secret || secret.length < 32) return rejectInventory("Import signing is unavailable.");
  return createHmac("sha256", secret).update(text).digest("hex");
}
export function signInventoryPreview(actor: string, input: InventoryImport, rows: Row[], issued = Date.now()) {
  return `${issued}.${signature(JSON.stringify(["inventory-preview-v1", actor, input, rows, issued]))}`;
}
export function validateInventoryPreview(token: string, actor: string, input: InventoryImport, rows: Row[]) {
  if (!/^\d{13}\.[a-f0-9]{64}$/.test(token)) rejectInventory("Review a fresh import preview.");
  const [timestamp] = token.split(".");
  const issued = Number(timestamp);
  const age = Date.now() - issued;
  if (age < 0 || age >= 15 * 60_000 || !timingSafeEqual(Buffer.from(token), Buffer.from(signInventoryPreview(actor, input, rows, issued))))
    rejectInventory("The preview expired or inventory changed. Validate the workbook again.");
}

