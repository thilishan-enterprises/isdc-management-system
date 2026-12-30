"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { CirclePlus, Pencil } from "lucide-react";
import { NumericStepperInput } from "@/components/common/numeric-stepper-input";
import {
  AppSearchSelect,
  type AppSearchOption,
} from "@/components/common/app-search-select";
import { FormField } from "@/components/common/form-field";
import { Button } from "@/components/ui/button";
import { useUnsavedChanges } from "@/hooks/use-unsaved-changes";
import { resolveSaleProduct, searchSaleCatalogue, searchSaleProductPage } from "../catalogue-actions";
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
  categoryName?: string | null;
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
  pending,
  verified,
  initial,
  draftSaved,
  onDraftChange,
  onAdd,
}: {
  items: SaleDraftItem[];
  pending: boolean;
  verified: boolean;
  initial?: {
    input: SaleProductInputDraft;
    selection: ProductSelection | null;
  };
  draftSaved: boolean;
  onDraftChange: (input: SaleProductInputDraft | null) => void;
  onAdd: (item: SaleDraftItem) => void;
}) {
  const [category, setCategory] = useState(initial?.input.category ?? null);
  const [brand, setBrand] = useState(initial?.input.brand ?? null);
  const [selection, setSelection] = useState<ProductSelection | null>(
    initial?.selection ??
      (initial?.input.product
        ? {
            product: initial.input.product,
            category: initial.input.category,
            branded: !!initial.input.brand,
            stock: null,
          }
        : null),
  );
  const [price, setPrice] = useState(initial?.input.price ?? "");
  const [quantity, setQuantity] = useState(initial?.input.quantity ?? "1");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(
    initial?.input.product && !initial.selection?.stock
      ? "Review product and brand availability before adding this line."
      : "",
  );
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
    (query: string, cursor?: string) =>
      searchSaleProductPage(query, categoryId, brandId, cursor),
    [categoryId, brandId],
  );
  const searchBrands = useCallback(
    (query: string) =>
      searchSaleCatalogue("brand", query, categoryId, undefined, productId),
    [categoryId, productId],
  );
  const categorySearch = useCallback(
    async (query: string) => {
      return searchCategories(query);
    },
    [searchCategories],
  );
  const productSearch = useCallback(
    async (query: string, cursor?: string) => {
      return searchProducts(query, cursor);
    },
    [searchProducts],
  );
  const brandSearch = useCallback(
    async (query: string) => {
      return searchBrands(query);
    },
    [searchBrands],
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
    onDraftChange(
      category || brand || product || price || quantity !== "1"
        ? {
            category: category && {
              value: category.value,
              label: category.label,
            },
            brand: brand && { value: brand.value, label: brand.label },
            product: product && { value: product.value, label: product.label },
            price,
            quantity,
          }
        : null,
    );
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
  const focusExistingPrice = () => {
    if (!existing) return;
    const input = document.getElementById(`price-${existing.key}`);
    input?.scrollIntoView({ behavior: "smooth", block: "center" });
    input?.focus();
  };

  function add() {
    if (!canAdd || !selection || !stock || unitCents === null) return;
    onAdd({
      key: selection.product.value + ":" + (stock.variantId ?? ""),
      productId: selection.product.value,
      productBrandId: stock.variantId,
      productName: selection.product.label,
      categoryName: selection.category?.label ?? null,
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
      className="min-w-0 space-y-3 rounded-lg border border-border/60 bg-muted/10 p-3 sm:p-4"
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
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-[minmax(0,0.8fr)_minmax(0,1.3fr)_minmax(0,0.9fr)]">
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
            search={categorySearch}
            emptyMessage="No matching categories found."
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
            searchPage={productSearch}
            emptyMessage="No sellable products match this search and the selected filters."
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
            search={brandSearch}
            emptyMessage="No available brands found for this product."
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
        <p
          role="status"
          aria-live="polite"
          className="flex items-center gap-2 text-xs text-muted-foreground"
        >
          <span
            className="size-3 animate-spin rounded-full border-2 border-current border-r-transparent"
            aria-hidden="true"
          />
          Checking product availability…
        </p>
      )}
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
      {stock && (
        <div className="grid gap-3 bg-background py-2 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
          <div className="flex min-w-0 items-center">
            <div className="min-w-0">
              <p className="wrap-anywhere text-sm font-semibold">
                {selection?.product.label}
              </p>
              <p className="mt-0.5 wrap-anywhere text-xs text-muted-foreground">
                {[selection?.category?.label, stock.brand?.label]
                  .filter(Boolean)
                  .join(" · ") || "Standard product"}
              </p>
            </div>
          </div>
          <dl className="grid grid-cols-2 gap-x-5 gap-y-2 text-xs sm:min-w-52">
            <div>
              <dt className="text-muted-foreground">Current price</dt>
              <dd className="mt-0.5 font-semibold tabular-nums">
                {money(Number(stock.price) * 100)}
              </dd>
            </div>
            {existing && (
              <div className="col-span-2 border-t border-border/60 pt-2">
                <dt className="sr-only">Already in this sale</dt>
                <dd className="text-muted-foreground">
                  {existing.quantity} already in this sale
                  {remaining !== null ? ` · ${remaining} remaining` : ""}
                </dd>
              </div>
            )}
          </dl>
        </div>
      )}
      <div className="grid items-end gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,0.8fr)_minmax(0,0.8fr)] lg:grid-cols-[minmax(0,1fr)_minmax(0,0.8fr)_minmax(0,0.8fr)_auto]">
        <FormField label="Unit price (LKR)" htmlFor="draftUnitPrice" required>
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
            aria-describedby={
              [
                stock && (!unitCents || unitCents <= 0)
                  ? "draft-price-warning"
                  : "",
                stock?.averageCost &&
                unitCents !== null &&
                unitCents > 0 &&
                unitCents / 100 < Number(stock.averageCost)
                  ? "draft-cost-warning"
                  : "",
              ]
                .filter(Boolean)
                .join(" ") || undefined
            }
            aria-invalid={Boolean(stock && (!unitCents || unitCents <= 0))}
            disabled={entryLocked || !stock}
          />
          {stock && (!unitCents || unitCents <= 0) && (
            <p
              id="draft-price-warning"
              className="mt-1 text-sm text-destructive"
              role="alert"
            >
              Enter a price greater than zero.
            </p>
          )}
          {stock?.averageCost &&
            unitCents !== null &&
            unitCents > 0 &&
            unitCents / 100 < Number(stock.averageCost) && (
              <p
                id="draft-cost-warning"
                className="mt-1 text-sm text-amber-700 dark:text-amber-300"
              >
                Selling price is below the recorded average inventory cost.
              </p>
            )}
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
            aria-describedby={
              stock && !validQuantity ? "draft-quantity-warning" : undefined
            }
          />
          {stock && !validQuantity && (
            <p
              id="draft-quantity-warning"
              className="mt-1 text-sm text-destructive"
              role="alert"
            >
              {remaining === null
                ? "Enter a whole quantity within the 10,000-unit limit."
                : `Enter a whole quantity up to ${remaining} available unit${remaining === 1 ? "" : "s"}, within the 10,000-unit limit.`}
            </p>
          )}
        </FormField>
        {selection && (
          <div
            className="flex min-h-9 flex-col justify-center rounded-lg border border-primary/20 bg-primary/5 px-3 py-0.5"
            aria-live="polite"
          >
            <p className="text-[10px] font-medium leading-3 text-muted-foreground">
              Total
            </p>
            <p className="text-sm font-semibold leading-4 tabular-nums">
              {lineTotal === null ? "—" : money(lineTotal)}
            </p>
          </div>
        )}
        <div className="flex flex-wrap items-center justify-end gap-2 sm:col-span-3 lg:col-span-1">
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
          <Button type="button" disabled={!canAdd} onClick={add}>
            <CirclePlus className="size-4" />
            Add product
          </Button>
        </div>
      </div>
      {incompatiblePrice && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-500/30 bg-amber-500/5 px-3 py-2">
          <p className="text-xs text-amber-900 dark:text-amber-200">
            This product and brand are already in the sale at a different price.
          </p>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={focusExistingPrice}
          >
            <Pencil className="size-3.5" />
            Edit existing line
          </Button>
        </div>
      )}
      {stock?.quantity === null && stock && (
        <p className="text-sm text-muted-foreground">
          No stock count is recorded. The existing 10,000-unit quantity limit
          still applies.
        </p>
      )}
    </section>
  );
}
