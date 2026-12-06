import { createHmac, timingSafeEqual } from "node:crypto";
import { Prisma } from "@/generated/prisma/client";
import { parseProductCommission } from "./employee-commission-money";
import { rejectInventory } from "./product-inventory";

export type CommissionInput = { row: number; values: string[]; formula: boolean };
export type CommissionPreview = {
  row: number; productId: string; variantId: string; product: string; brand: string;
  current: string | null; proposed: string | null;
};

export async function reviewCommissionWorkbook(tx: Prisma.TransactionClient, rows: CommissionInput[]) {
  if (!Array.isArray(rows) || !rows.length || rows.length > 2000) rejectInventory("Review an Excel workbook of 1 to 2,000 rows.");
  const errors: { row: number; message: string }[] = [];
  const parsed = rows.flatMap(input => {
    const row = input?.row;
    if (!Number.isInteger(row) || row < 2 || row > 2001 || !Array.isArray(input.values) ||
      input.values.length !== 3 || input.values.some(value => typeof value !== "string" || value.length > 150) || input.formula) {
      errors.push({ row: typeof row === "number" ? row : 0, message: "Use three plain values from the commission template. Formulas are unsupported." });
      return [];
    }
    const [product, brand, amount] = input.values.map(value => value.trim());
    if (!product) {
      errors.push({ row, message: "Product Name is required." });
      return [];
    }
    try {
      return [{ row, product, brand, proposed: parseProductCommission(amount)?.toFixed(2) ?? null }];
    } catch {
      errors.push({ row, message: "Sales Commission must be blank or a nonnegative amount with at most two decimal places." });
      return [];
    }
  });
  const products = await tx.product.findMany({
    where: { name: { in: [...new Set(parsed.map(row => row.product))] } },
    select: { id: true, name: true, salesCommission: true, productBrands: { select: {
      id: true, salesCommission: true, brand: { select: { name: true } },
    } } },
  });
  const seen = new Set<string>();
  const previews: CommissionPreview[] = [];
  for (const input of parsed) {
    const matches = products.filter(product => product.name === input.product);
    const product = matches[0];
    const brands = product?.productBrands.filter(variant => variant.brand.name === input.brand) ?? [];
    const variant = brands[0];
    if (matches.length !== 1 || (input.brand ? brands.length !== 1 : product.productBrands.length !== 0)) {
      errors.push({ row: input.row, message: "Product Name and Brand must exactly match one existing stock item." });
      continue;
    }
    const identity = variant?.id ?? product.id;
    if (seen.has(identity)) {
      errors.push({ row: input.row, message: "This product and brand already appears in this workbook." });
      continue;
    }
    seen.add(identity);
    previews.push({ ...input, productId: product.id, variantId: variant?.id ?? "",
      current: (variant ? variant.salesCommission : product.salesCommission)?.toFixed(2) ?? null });
  }
  if (new Set(parsed.map(row => row.row)).size !== parsed.length) errors.push({ row: 0, message: "The workbook contains duplicate Excel row positions." });
  return { previews, errors: errors.sort((a, b) => a.row - b.row) };
}

export function signCommissionPreview(actor: string, filename: string, rows: CommissionPreview[], issued = Date.now()) {
  const secret = process.env.AUTH_SECRET ?? process.env.NEXTAUTH_SECRET;
  if (!secret || secret.length < 32) return rejectInventory("Commission import signing is unavailable.");
  const digest = createHmac("sha256", secret).update(JSON.stringify(["commission-workbook-v1", actor, filename, rows, issued])).digest("hex");
  return `${issued}.${digest}`;
}

export function checkCommissionPreview(token: string, actor: string, filename: string, rows: CommissionPreview[]) {
  if (typeof token !== "string" || !/^\d{13}\.[a-f0-9]{64}$/.test(token)) rejectInventory("Review a fresh preview.");
  const issued = Number(token.split(".")[0]);
  const age = Date.now() - issued;
  if (age < 0 || age >= 15 * 60_000 ||
      !timingSafeEqual(Buffer.from(token), Buffer.from(signCommissionPreview(actor, filename, rows, issued)))) {
    rejectInventory("This preview expired or the catalogue changed. Validate the workbook again.");
  }
}
