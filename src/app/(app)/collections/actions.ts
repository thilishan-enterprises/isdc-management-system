"use server";

import { revalidatePath } from "next/cache";
import { getActiveSession } from "@/lib/auth-guards";
import { collectionDate, collectionDay } from "@/lib/collection-money";
import { findCollectionSales, postCollections, readCollectionSale, type CollectionCommand } from "@/lib/collections";

export async function searchCollectionBills(query: string, employeeId: string, day: string, restricted = false) {
  if (!await getActiveSession() || typeof query !== "string" || typeof employeeId !== "string" ||
    query.length > 100 || employeeId.length > 100 || !collectionDate(day)) return [];
  const sales = await findCollectionSales(query.trim(), employeeId, day, restricted === true);
  return sales.map(({ id, bill, customer, mobile, products, outstanding, suspended, status }) =>
    ({ id, bill, customer, mobile, products, outstanding, suspended, status }));
}

export async function reviewCollectionBill(id: string, day: string) {
  if (!await getActiveSession() || typeof id !== "string" || !id || id.length > 100 ||
    !collectionDate(day) || day > collectionDay()) return null;
  return readCollectionSale(id, day);
}

export async function saveCollections(command: CollectionCommand) {
  const session = await getActiveSession();
  if (!session || !["ADMIN", "STAFF"].includes(session.user.role)) return { success: false as const, error: "Sign in to record a collection." };
  const result = await postCollections(session.user.id, command);
  if (result.success) {
    revalidatePath("/collections");
    revalidatePath("/sales");
    revalidatePath("/dashboard");
  }
  return result;
}
