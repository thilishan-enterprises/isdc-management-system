"use server";

import { revalidatePath } from "next/cache";
import { Prisma } from "@/generated/prisma/client";
import { getActiveSession } from "@/lib/auth-guards";
import { checkCommissionPreview, reviewCommissionWorkbook, signCommissionPreview, type CommissionInput } from "@/lib/employee-commission-workbook";
import { InventoryError, rejectInventory, runInventoryCommand } from "@/lib/product-inventory";
import { prisma } from "@/lib/prisma";

const validFile = (filename: string) => typeof filename === "string" && filename.length <= 255 && /\.xlsx$/i.test(filename);
const errorResult = (error: unknown) => ({ error: error instanceof InventoryError ? error.message : "Could not confirm the commission workbook." });

export async function previewCommissionWorkbook(rows: CommissionInput[], filename: string) {
  try {
    const actor = await getActiveSession();
    if (!actor || !["ADMIN", "STAFF"].includes(actor.user.role)) return { error: "Commission access is required." };
    if (!validFile(filename)) return { error: "Choose an Excel workbook." };
    const result = await reviewCommissionWorkbook(prisma, rows);
    return { ...result, token: result.errors.length ? "" : signCommissionPreview(actor.user.id, filename, result.previews) };
  } catch (error) {
    return errorResult(error);
  }
}

export async function confirmCommissionWorkbook(rows: CommissionInput[], filename: string, token: string, key: string) {
  try {
    const actor = await getActiveSession();
    if (!actor || !["ADMIN", "STAFF"].includes(actor.user.role)) return { error: "Commission access is required." };
    if (!validFile(filename)) return { error: "Choose an Excel workbook." };
    const command = { kind: "SALES_COMMISSION_IMPORT", filename, token, key, rows };
    const saved = await runInventoryCommand(actor.user.id, command, async tx => {
      const reviewed = await reviewCommissionWorkbook(tx, rows);
      if (reviewed.errors.length) rejectInventory("Resolve validation errors before confirming.");
      checkCommissionPreview(token, actor.user.id, filename, reviewed.previews);
      const productIds = [...new Set(reviewed.previews.map(row => row.productId))].sort();
      await tx.$queryRaw`SELECT count(*)::int FROM (
        SELECT pg_advisory_xact_lock(hashtext('inventory-product'), hashtext(id))
        FROM (SELECT unnest(ARRAY[${Prisma.join(productIds)}]::text[]) AS id ORDER BY id) products
      ) locks`;
      const changed = reviewed.previews.filter(row => row.current !== row.proposed);
      for (const variant of [false, true]) {
        const items = changed.filter(row => Boolean(row.variantId) === variant);
        if (!items.length) continue;
        const identity = variant ? Prisma.sql`"ProductBrand"` : Prisma.sql`"Product"`;
        const values = items.map(row => Prisma.sql`(${variant ? row.variantId : row.productId}::text,${row.proposed}::numeric)`);
        const count = await tx.$executeRaw`UPDATE ${identity} p SET "salesCommission"=v.rate,"updatedAt"=CURRENT_TIMESTAMP
          FROM (VALUES ${Prisma.join(values)}) v(id,rate) WHERE p.id=v.id`;
        if (count !== items.length) rejectInventory("The catalogue changed during confirmation.");
      }
      if (changed.length) await tx.auditLog.createMany({ data: changed.map(row => ({
        userId: actor.user.id, action: "PRODUCT_SALES_COMMISSION_UPDATED", entityType: "Product", entityId: row.productId,
        reason: "Commission workbook row " + row.row,
        beforeData: { variantId: row.variantId || null, salesCommission: row.current },
        afterData: { variantId: row.variantId || null, salesCommission: row.proposed },
      })) });
      return { rows: reviewed.previews.length, items: changed.length };
    }, "COMMISSION");
    revalidatePath("/products", "layout");
    revalidatePath("/sales/product-commissions");
    return { success: true as const, changed: saved.result.items ?? 0 };
  } catch (error) {
    return errorResult(error);
  }
}
