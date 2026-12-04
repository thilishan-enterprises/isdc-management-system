import { Suspense } from "react";
import {
  inventoryAccess,
  inventoryParam,
  type InventoryParams,
} from "@/lib/inventory-views";
import { collectionDay } from "@/lib/collection-money";
import { productHeaders, receiptHeaders } from "@/lib/product-import";
import { InventoryBackLink, inventoryLink } from "../inventory-table";
import { InventoryImportForm } from "../product-forms";

export default function ImportInventory({
  searchParams,
}: {
  searchParams: Promise<InventoryParams>;
}) {
  return (
    <Suspense fallback={<p role="status">Loading import…</p>}>
      <Content searchParams={searchParams} />
    </Suspense>
  );
}

async function Content({
  searchParams,
}: {
  searchParams: Promise<InventoryParams>;
}) {
  await inventoryAccess();

  const receipt = inventoryParam(await searchParams, "kind") === "stock";

  return (
    <>
      <div className="flex flex-wrap justify-end gap-2">
        {inventoryLink("/products/import", "Import Products", !receipt)}
        {inventoryLink(
          "/products/import?kind=stock",
          "Import Stock Receipts",
          receipt,
        )}
        <InventoryBackLink />
      </div>

      <InventoryImportForm
        key={String(receipt)}
        kind={receipt ? "STOCK_IMPORT" : "PRODUCT_IMPORT"}
        today={collectionDay()}
        headers={receipt ? receiptHeaders : productHeaders}
      />
    </>
  );
}
