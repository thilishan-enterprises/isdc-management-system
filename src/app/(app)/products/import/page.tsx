import { Suspense } from "react";
import { ArrowLeft, FileUp } from "lucide-react";
import { AppHeaderDetails } from "@/components/layout/app-header-details";
import { UnsavedChangesLink } from "@/components/common/unsaved-changes-guard";
import { buttonVariants } from "@/components/ui/button";
import {
  inventoryAccess,
  inventoryParam,
  type InventoryParams,
} from "@/lib/inventory-views";
import { collectionDay } from "@/lib/collection-money";
import { productHeaders, receiptHeaders } from "@/lib/product-import";
import { InventoryImportForm } from "../product-forms";
import { InventoryLoadingState } from "../inventory-loading-state";

export default function ImportInventory({
  searchParams,
}: {
  searchParams: Promise<InventoryParams>;
}) {
  return (
    <Suspense fallback={<InventoryLoadingState label="product import" form />}>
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
      <AppHeaderDetails
        title={receipt ? "Import Stock Receipts" : "Import Products"}
        subtitle={receipt ? "Validate and record stock receipts from an Excel workbook." : "Validate and register products and inventory from an Excel workbook."}
      />
      <div className="flex flex-wrap justify-end gap-2">
        <UnsavedChangesLink href="/products/import" aria-current={!receipt ? "page" : undefined} className={buttonVariants({ size: "lg", variant: !receipt ? "default" : "outline" })}>
          <FileUp aria-hidden="true" />Import Products
        </UnsavedChangesLink>
        <UnsavedChangesLink href="/products/import?kind=stock" aria-current={receipt ? "page" : undefined} className={buttonVariants({ size: "lg", variant: receipt ? "default" : "outline" })}>
          <FileUp aria-hidden="true" />Import Stock Receipts
        </UnsavedChangesLink>
        <UnsavedChangesLink href="/products" className={buttonVariants({ size: "lg", variant: "outline" })}>
          <ArrowLeft aria-hidden="true" />Products
        </UnsavedChangesLink>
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
