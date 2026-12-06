"use server";

import { revalidatePath } from "next/cache";
import { getActiveSession } from "@/lib/auth-guards";
import { parseProductCommission } from "@/lib/employee-commission-money";
import { lockInventoryProducts } from "@/lib/inventory-lock";
import { prisma } from "@/lib/prisma";

export async function updateProductCommission(form: FormData) {
  const session = await getActiveSession();
  if (!session || !["ADMIN", "STAFF"].includes(session.user.role)) {
    return { error: "You do not have permission to manage sales commission." };
  }

  const productId = form.get("productId");
  const variantId = form.get("variantId");
  const version = form.get("version");
  const value = form.get("commission");
  const reason = form.get("reason");
  if (typeof productId !== "string" || !productId || typeof variantId !== "string" ||
      typeof version !== "string" || typeof value !== "string" ||
      typeof reason !== "string" || reason.trim().length < 5 || reason.length > 1000 ||
      !Number.isFinite(Date.parse(version))) {
    return { error: "Review the product, commission and reason before saving." };
  }

  let commission: ReturnType<typeof parseProductCommission>;
  try {
    commission = parseProductCommission(value);
  } catch {
    return { error: "Enter a nonnegative commission with at most two decimal places." };
  }

  try {
    const outcome = await prisma.$transaction(async tx => {
      await lockInventoryProducts(tx, [productId]);
      const product = await tx.product.findUnique({
        where: { id: productId },
        select: { salesCommission: true, updatedAt: true,
          productBrands: { select: { id: true, salesCommission: true, updatedAt: true } } },
      });
      const identity = variantId ? product?.productBrands.find(variant => variant.id === variantId)
        : product?.productBrands.length === 0 ? product : undefined;
      if (!identity) return { error: "This product or variant is unavailable." };
      if (identity.updatedAt.getTime() !== Date.parse(version)) {
        return { error: "This product changed. Refresh it before updating commission." };
      }
      const before = identity.salesCommission?.toFixed(2) ?? null;
      const after = commission?.toFixed(2) ?? null;
      if (before === after) return { success: true };
      const data = { salesCommission: commission };
      if (variantId) await tx.productBrand.update({ where: { id: variantId }, data });
      else await tx.product.update({ where: { id: productId }, data });
      await tx.auditLog.create({ data: {
        userId: session.user.id, action: "PRODUCT_SALES_COMMISSION_UPDATED",
        entityType: "Product", entityId: productId, reason: reason.trim(),
        beforeData: { variantId: variantId || null, salesCommission: before },
        afterData: { variantId: variantId || null, salesCommission: after },
      } });
      return { success: true };
    });
    if (outcome.success) {
      revalidatePath("/employees/commissions");
      revalidatePath("/sales/product-commissions");
      revalidatePath("/products");
      revalidatePath("/products/" + productId);
    }
    return outcome;
  } catch {
    return { error: "The commission update could not be saved. Refresh the product and try again." };
  }
}
