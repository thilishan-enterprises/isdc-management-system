"use client";

import { useSearchParams } from "next/navigation";
import { collectionDay } from "@/lib/collection-money";
import { productHeaders, receiptHeaders } from "@/lib/product-import-headers";
import { InventoryImportModal } from "../../product-forms";

export default function ImportProductsModal() {
  const params = useSearchParams();
  const receipt = params.get("kind") === "stock";
  return (
    <InventoryImportModal
      kind={receipt ? "STOCK_IMPORT" : "PRODUCT_IMPORT"}
      today={collectionDay()}
      headers={receipt ? receiptHeaders : productHeaders}
    />
  );
}
