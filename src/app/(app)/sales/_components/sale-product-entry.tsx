"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { CirclePlus, Package } from "lucide-react";
import { NumericStepperInput } from "@/components/common/numeric-stepper-input";
import {
  AppSearchSelect,
  type AppSearchOption,
} from "@/components/common/app-search-select";
import { FormField } from "@/components/common/form-field";
import { Button } from "@/components/ui/button";
import { useUnsavedChanges } from "@/hooks/use-unsaved-changes";
import { resolveSaleProduct, searchSaleCatalogue } from "../catalogue-actions";
import {
  calculateLineTotalCents,
  formatCents,
  parseMoneyToCents,
} from "../_lib/calculations";

export type SaleDraftItem = {
  key: string;
  productId: string;
  productBrandId: string | null;
  productName: string;
  brandName: string | null;
  quantity: number;
  unitPrice: string;
  stockQuantity: number | null;
  averageCost?: string | null;
};

export type ProductSelection = NonNullable<
  Awaited<ReturnType<typeof resolveSaleProduct>>
>;
export type SaleProductInputDraft = {
  category: AppSearchOption | null;
  brand: AppSearchOption | null;
  product: AppSearchOption | null;
  price: string;
  quantity: string;
};
const currency = new Intl.NumberFormat("en-LK", {
  style: "currency",
  currency: "LKR",
});
const money = (cents: number) => currency.format(cents / 100);

export function SaleProductEntry({
  items,
  verified,
  pending,
  initial,
  draftSaved,
  onDraftChange,
  onAdd,
}: {
  items: SaleDraftItem[];
  verified: boolean;
  pending: boolean;
  initial?: { input: SaleProductInputDraft; selection: ProductSelection | null };
  draftSaved: boolean;
  onDraftChange: (input: SaleProductInputDraft | null) => void;
  onAdd: (item: SaleDraftItem) => void;
}) {
  const [category, setCategory] = useState(initial?.input.category ?? null);
  const [brand, setBrand] = useState(initial?.input.brand ?? null);
  const [selection, setSelection] = useState<ProductSelection | null>(initial?.selection ??
    (initial?.input.product ? { product: initial.input.product, category: initial.input.category,
      branded: !!initial.input.brand, stock: null } : null));
  const [price, setPrice] = useState(initial?.input.price ?? "");
  const [quantity, setQuantity] = useState(initial?.input.quantity ?? "1");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(initial?.input.product && !initial.selection?.stock
    ? "Review product and brand availability before adding this line." : "");
  const version = useRef(0);

  const entryLocked = !verified || pending;
  const selectorsDisabled = entryLocked || loading;
  const stock = loading ? null : selection?.stock;
  const categoryId = category?.value;
  const brandId = brand?.value;
  const productId = selection?.product.value;
  const searchCategories = useCallback(
    (query: string) =>
      searchSaleCatalogue("category", query, undefined, brandId),
    [brandId],
  );
  const searchProducts = useCallback(
    (query: string) =>
      searchSaleCatalogue("product", query, categoryId, brandId),
    [categoryId, brandId],
  );
  const searchBrands = useCallback(
    (query: string) =>
      searchSaleCatalogue("brand", query, categoryId, undefined, productId),
    [categoryId, productId],
  );

  const clear = useCallback(() => {
    version.current++;
    setCategory(null);
    setBrand(null);
    setSelection(null);
    setPrice("");
    setQuantity("1");
    setLoading(false);
    setError("");
  }, []);
  const hasDraft = Boolean(category || brand || selection || loading);
  useUnsavedChanges(hasDraft && !draftSaved, { onDiscard: clear });
  useEffect(() => {
    const product = selection?.product ?? null;
    onDraftChange(category || brand || product || price || quantity !== "1" ? {
      category: category && { value: category.value, label: category.label },
      brand: brand && { value: brand.value, label: brand.label },
      product: product && { value: product.value, label: product.label }, price, quantity,
    } : null);
  }, [brand, category, onDraftChange, price, quantity, selection]);

  function changeCategory(next: AppSearchOption | null) {
    setCategory(next);
    setError("");
    if (next && next.value !== selection?.category?.value) {
      setSelection(null);
      setPrice("");
      setQuantity("1");
    }
  }

  async function loadProduct(
    option: AppSearchOption,
    nextBrand: AppSearchOption | null,
    autoBrand: boolean,
  ) {
    const request = ++version.current;
    setLoading(true);
    setError("");
    try {
      const next = await resolveSaleProduct(
        option.value,
        nextBrand?.value,
        autoBrand,
      );
      if (request !== version.current) return;
      if (!next || (categoryId && categoryId !== next.category?.value)) {
        setSelection(null);
        setPrice("");
        setQuantity("1");
        setError(
          "This product is no longer available with the current selections.",
        );
        return;
      }
      if (nextBrand && !next.stock?.brand) {
        setBrand(null);
        setError("That brand is no longer available for this product.");
      }
      const sameItem =
        next.stock &&
        selection?.stock &&
        next.product.value === productId &&
        next.stock.variantId === selection.stock.variantId;
      setSelection(next);
      if (!sameItem) {
        const draftLine =
          next.stock &&
          items.find(
            (item) =>
              item.productId === next.product.value &&
              item.productBrandId === next.stock?.variantId,
          );
        setPrice((draftLine ? draftLine.unitPrice : next.stock?.price) ?? "");
        setQuantity("1");
      }
    } catch {
      if (request !== version.current) return;
      setSelection(null);
      setPrice("");
      setQuantity("1");
      setError(
        "Could not check product availability. Select the product again.",
      );
    } finally {
      if (request === version.current) setLoading(false);
    }
  }

  function changeProduct(next: AppSearchOption | null) {
    if (next) void loadProduct(next, brand, true);
    else {
      setSelection(null);
      setPrice("");
      setQuantity("1");
      setError("");
    }
  }

  function changeBrand(next: AppSearchOption | null) {
    setBrand(next);
    setError("");
    if (selection) void loadProduct(selection.product, next, false);
  }

  const existing =
    stock &&
    items.find(
      (item) =>
        item.productId === productId && item.productBrandId === stock.variantId,
    );
  const remaining =
    stock?.quantity == null
      ? null
      : Math.max(0, stock.quantity - (existing?.quantity ?? 0));
  const units = Number(quantity);
  const unitCents = parseMoneyToCents(price);
  const validQuantity =
    Number.isInteger(units) &&
    units >= 1 &&
    units + (existing?.quantity ?? 0) <= 10_000 &&
    (remaining === null || units <= remaining);
  const lineTotal =
    validQuantity && unitCents
      ? calculateLineTotalCents(unitCents, units)
      : null;
  const incompatiblePrice = Boolean(
    existing &&
    unitCents &&
    unitCents !== parseMoneyToCents(existing.unitPrice),
  );
  const canAdd = Boolean(
    stock && !entryLocked && lineTotal !== null && !incompatiblePrice,
  );
  const focusProduct = () =>
    requestAnimationFrame(() =>
      document.getElementById("draftProductId")?.focus(),
    );

  function add() {
    if (!canAdd || !selection || !stock || unitCents === null) return;
    onAdd({
      key: selection.product.value + ":" + (stock.variantId ?? ""),
      productId: selection.product.value,
      productBrandId: stock.variantId,
      productName: selection.product.label,
      brandName: stock.brand?.label ?? null,
      quantity: units,
      unitPrice: formatCents(unitCents),
      stockQuantity: stock.quantity,
      ...(stock.averageCost !== undefined && {
        averageCost: stock.averageCost,
      }),
    });
    clear();
    focusProduct();
  }

  return (
    <section
      aria-label="Product entry"
      className="min-w-0 space-y-3 rounded-xl border border-border/70 bg-muted/15 p-3"
      onKeyDown={(event) => {
        if (event.key === "Enter" && event.target instanceof HTMLInputElement) {
          event.preventDefault();
          if (
            event.target.id === "draftQuantity" ||
            event.target.id === "draftUnitPrice"
          )
            add();
        }
      }}
    >
      <div className="grid gap-3 sm:grid-cols-3">
        <FormField
          label={
            selection && !category ? "Category (from product)" : "Category"
          }
          htmlFor="draftCategoryId"
        >
          <AppSearchSelect
            id="draftCategoryId"
            label="Category"
            value={category}
            search={searchCategories}
            placeholder={
              selection
                ? (selection.category?.label ?? "Uncategorized")
                : "Select category"
            }
            searchPlaceholder="Search categories"
            onChange={changeCategory}
            clearable
            disabled={selectorsDisabled}
          />
        </FormField>
        <FormField label="Product" htmlFor="draftProductId" required>
          <AppSearchSelect
            id="draftProductId"
            label="Product"
            value={selection?.product ?? null}
            search={searchProducts}
            placeholder="Select product"
            searchPlaceholder="Search products"
            onChange={changeProduct}
            clearable
            disabled={selectorsDisabled}
          />
        </FormField>
        <FormField
          label="Brand"
          htmlFor="draftProductBrandId"
          required={selection?.branded}
        >
          <AppSearchSelect
            id="draftProductBrandId"
            label="Brand"
            value={brand ?? stock?.brand ?? null}
            search={searchBrands}
            placeholder={
              selection && !selection.branded
                ? "Not applicable"
                : "Select brand"
            }
            searchPlaceholder="Search brands"
            onChange={changeBrand}
            clearable
            disabled={
              selectorsDisabled || Boolean(selection && !selection.branded)
            }
          />
        </FormField>
      </div>
      {loading && (
        <p role="status" className="text-xs text-muted-foreground">
          Checking stock…
        </p>
      )}
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
      {stock && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-card p-2.5 text-xs">
          <div className="flex min-w-0 items-center gap-2">
            <Package className="size-4 shrink-0 text-primary" aria-hidden />
            <div className="min-w-0">
              <p className="wrap-anywhere font-semibold">
                {selection?.product.label}
              </p>
              <p className="wrap-anywhere text-muted-foreground">
                {selection?.category?.label ?? "Uncategorized"} ·{" "}
                {stock.brand?.label ?? "Unbranded"}
              </p>
            </div>
          </div>
          <div className="tabular-nums">
            <p>
              Current selling price{" "}
              <strong>{money(Number(stock.price) * 100)}</strong>
            </p>
            <p className="text-muted-foreground">
              {stock.quantity === null
                ? "Stock not recorded"
                : `${stock.quantity} in stock`}
              {existing ? ` · ${existing.quantity} in draft` : ""}
              {existing && remaining !== null
                ? ` · ${remaining} remaining`
                : ""}
            </p>
          </div>
        </div>
      )}
      <div className="grid items-end gap-3 sm:grid-cols-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,0.8fr)_minmax(0,1fr)_auto]">
        <FormField label="Unit Price (LKR)" htmlFor="draftUnitPrice" required>
          <NumericStepperInput
            id="draftUnitPrice"
            inputMode="decimal"
            minValue="0.01"
            maxValue="9999999999.99"
            precision={2}
            stepAmount={50}
            decreaseLabel="Decrease unit price by LKR 50"
            increaseLabel="Increase unit price by LKR 50"
            value={stock ? price : ""}
            onValueChange={setPrice}
            aria-invalid={Boolean(stock && (!unitCents || unitCents <= 0))}
            disabled={entryLocked || !stock}
          />
        </FormField>
        <FormField label="Quantity" htmlFor="draftQuantity" required>
          <NumericStepperInput
            id="draftQuantity"
            inputMode="numeric"
            minValue="1"
            maxValue={String(
              stock?.quantity === null || stock?.quantity === undefined
                ? Math.max(0, 10_000 - (existing?.quantity ?? 0))
                : remaining,
            )}
            precision={0}
            stepAmount={1}
            decreaseLabel="Decrease product quantity"
            increaseLabel="Increase product quantity"
            value={quantity}
            onValueChange={setQuantity}
            disabled={entryLocked || !stock}
            aria-invalid={Boolean(stock && !validQuantity)}
          />
        </FormField>
        <div className="pb-1 text-xs">
          <p className="text-muted-foreground">Total</p>
          <p className="font-semibold tabular-nums">
            {lineTotal === null ? "—" : money(lineTotal)}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 sm:col-span-3 lg:col-span-1">
          {hasDraft && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={entryLocked}
              onClick={() => {
                clear();
                focusProduct();
              }}
            >
              Clear selection
            </Button>
          )}
          <Button type="button" size="sm" disabled={!canAdd} onClick={add}>
            <CirclePlus className="size-4" />
            Add product
          </Button>
        </div>
      </div>
      {stock && !validQuantity && (
        <p className="text-xs text-destructive">
          {remaining === null
            ? "Enter a whole quantity within the 10,000-unit limit."
            : "Enter a whole quantity within the available stock and the 10,000-unit limit."}
        </p>
      )}
      {incompatiblePrice && (
        <p className="text-xs text-destructive">
          Use the price on the existing line or edit that line before adding
          more units.
        </p>
      )}
      {stock?.averageCost &&
        unitCents !== null &&
        unitCents > 0 &&
        unitCents / 100 < Number(stock.averageCost) && (
          <p className="text-xs text-amber-700 dark:text-amber-300">
            Selling price is below the recorded average inventory cost.
          </p>
        )}
      {!verified && stock && (
        <p className="text-xs text-muted-foreground">
          Verify the customer record to add this product.
        </p>
      )}
    </section>
  );
}
