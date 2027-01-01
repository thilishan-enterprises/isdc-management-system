"use client";

import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  ArrowLeft,
  Archive,
  BadgeDollarSign,
  CircleCheck,
  Ellipsis,
  Pencil,
  RotateCcw,
  X,
  ArrowDownToLine,
  Boxes,
  Check,
  CircleAlert,
  CloudUpload,
  ExternalLink,
  FileSpreadsheet,
  Package,
  PackagePlus,
  Plus,
  Trash2,
  Layers3,
} from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { AppInput } from "@/components/common/app-input";
import { AppSearchSelect } from "@/components/common/app-search-select";
import {
  UnsavedChangesLink,
  useUnsavedChangesGuard,
} from "@/components/common/unsaved-changes-guard";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { Dialog } from "@base-ui/react/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";
import { AppSelect } from "@/components/common/app-select";
import { AppDatePicker } from "@/components/common/app-date-picker";
import { selectionActionClass } from "@/components/common/data-table-selection-toolbar";
import { HeaderBackLink } from "@/components/common/header-back-link";
import { FormField } from "@/components/common/form-field";
import { ConfirmationDialog } from "@/components/common/confirmation-dialog";
import { notify } from "@/lib/notify";
import { useUnsavedChanges } from "@/hooks/use-unsaved-changes";
import {
  PageStats,
  PageStatsToolbarToggle,
} from "@/components/common/page-stats";
import { DataTableToolbar } from "@/components/common/data-table-toolbar";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  saveInventory,
  readProductForEdit,
  readCatalogLifecycle,
  searchInventoryPage,
  searchProductOptions,
  searchProductsForBrandVariant,
  previewProductImport,
  confirmProductImport,
  refreshStockReview,
  reviewCatalogDeletion,
  deleteCatalogPermanently,
} from "./actions";
import type { CatalogDeletionKind } from "@/lib/catalog-deletion";
import type { StockItem, VariantInput } from "@/lib/product-inventory";
import type {
  InventoryImport,
  InventoryImportKind,
} from "@/lib/product-import";
import type { InventoryResult } from "@/lib/product-inventory";
import {
  checkInventoryPreviewSize,
  parseInventoryWorkbook,
} from "@/lib/inventory-workbook";

type Command = Parameters<typeof saveInventory>[0];
type CommandBody<T = Command> = T extends Command ? Omit<T, "key"> : never;
type Choice = { id: string; name: string };

function useInventorySave() {
  const key = useRef("");
  const sending = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  async function save(body: CommandBody) {
    if (sending.current) return null;
    sending.current = true;
    setPending(true);
    setError("");
    try {
      const result = await saveInventory({
        ...body,
        key: (key.current ||= crypto.randomUUID()),
      } as Command);
      if (!result.success) {
        setError(result.error);
        return null;
      }
      key.current = "";
      notify.success("Inventory saved");
      return result.result;
    } catch {
      setError("Could not confirm the response. Retry the same submission.");
      return null;
    } finally {
      sending.current = false;
      setPending(false);
    }
  }
  return { pending, error, save, clearError: () => setError("") };
}

export function InventoryStatistics({
  children,
  toolbar,
  trailing,
}: {
  children: ReactNode;
  toolbar: ReactNode;
  trailing: ReactNode;
}) {
  const [visible, setVisible] = useState(true);
  return (
    <>
      {visible && (
        <div className="[&>section>div]:grid-cols-2 xl:[&>section>div]:grid-cols-4">
          <PageStats showToggle={false} visible={visible}>
            {children}
          </PageStats>
        </div>
      )}
      <DataTableToolbar
        standalone
        searchPlaceholder="Product, brand, category or ID"
        actions={
          <>
            {toolbar}
            <div className="ml-auto flex shrink-0 items-center gap-1.5">
              {trailing}
              <PageStatsToolbarToggle
                size="icon-lg"
                visible={visible}
                onVisibleChange={setVisible}
              />
            </div>
          </>
        }
      />
    </>
  );
}

const brandOptions = async (query: string) =>
  (await searchProductOptions("brand", query)).map(({ id, name }) => ({
    value: id,
    label: name,
  }));
const categoryOptions = async (query: string) =>
  (await searchProductOptions("category", query)).map(({ id, name }) => ({
    value: id,
    label: name,
  }));

function OptionSearch({
  kind,
  id,
  value,
  onChange,
  onSelection,
  initial,
  unavailable,
  label,
  disabled,
}: {
  kind: "brand" | "category";
  id: string;
  value: string;
  onChange: (value: string) => void;
  onSelection?: (choice?: Choice) => void;
  initial?: Choice;
  unavailable?: string[];
  label?: string;
  disabled?: boolean;
}) {
  const [chosen, setChosen] = useState(initial);
  const selected =
    chosen?.id === value ? chosen : initial?.id === value ? initial : undefined;
  const search = useCallback(
    async (query: string) =>
      (await (kind === "brand" ? brandOptions : categoryOptions)(query)).map(
        (option) => ({
          ...option,
          disabled: unavailable?.includes(option.value),
        }),
      ),
    [kind, unavailable],
  );
  return (
    <AppSearchSelect
      id={id}
      label={label ?? (kind === "brand" ? "Brand" : "Category")}
      value={value ? { value, label: selected?.name ?? value } : null}
      required={kind === "brand"}
      disabled={disabled}
      clearable={kind === "category"}
      placeholder={kind === "brand" ? "Choose a brand" : "No category"}
      searchPlaceholder={
        kind === "brand" ? "Search brands" : "Search categories"
      }
      search={search}
      onChange={(option) => {
        const choice = option
          ? { id: option.value, name: option.label }
          : undefined;
        setChosen(choice);
        onSelection?.(choice);
        onChange(option?.value ?? "");
      }}
    />
  );
}
const blankVariant = (): VariantInput => ({
  brandId: "",
  price: "",
  buyingPrice: "",
  quantity: "",
  threshold: "0",
});
const hasVariantDraft = (variant: VariantInput) =>
  Boolean(
    variant.brandId ||
    variant.price ||
    variant.buyingPrice ||
    variant.salesCommission ||
    variant.quantity ||
    variant.threshold !== "0",
  );
function VariantFields({
  row,
  index,
  branded,
  onChange,
  unavailable,
  brand,
  onBrand,
  brandDisabled,
}: {
  row: VariantInput;
  brand?: Choice;
  onBrand?: (choice?: Choice) => void;
  brandDisabled?: boolean;
  index: number;
  branded: boolean;
  onChange: (value: VariantInput) => void;
  unavailable?: string[];
}) {
  return (
    <div className="grid items-start gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {branded && (
        <FormField label="Brand" htmlFor={`inventory-brand-${index}`} required>
          <OptionSearch
            kind="brand"
            id={`inventory-brand-${index}`}
            value={row.brandId}
            unavailable={unavailable}
            initial={brand}
            disabled={brandDisabled}
            onSelection={onBrand}
            onChange={(brandId) => onChange({ ...row, brandId })}
          />
        </FormField>
      )}
      {(
        [
          ["price", "Selling price (LKR)"],
          ["buyingPrice", "Buying price"],
          ["salesCommission", "Sales commission per unit (LKR)"],
          ["quantity", "Opening stock"],
          ["threshold", "Low-stock threshold"],
        ] as const
      ).map(([field, label]) => (
        <FormField
          key={field}
          label={label}
          htmlFor={`${field}-${index}`}
          required={field === "price"}
        >
          <AppInput
            id={`${field}-${index}`}
            inputMode={
              field === "price" ||
              field === "buyingPrice" ||
              field === "salesCommission"
                ? "decimal"
                : "numeric"
            }
            value={row[field] ?? ""}
            onChange={(event) =>
              onChange({ ...row, [field]: event.target.value })
            }
            required={field === "price"}
            placeholder={
              field === "quantity" || field === "buyingPrice"
                ? "Not recorded"
                : undefined
            }
          />
          {field === "salesCommission" && (
            <p className="text-xs text-muted-foreground">
              Leave blank if unknown. Enter 0 for no commission.
            </p>
          )}
        </FormField>
      ))}
    </div>
  );
}

function SectionHeading({
  title,
  backHref,
  backLabel,
}: {
  title: string;
  backHref: string;
  backLabel: string;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-sm font-semibold">{title}</h2>
      <SectionBack href={backHref} label={backLabel} />
    </div>
  );
}

function SectionBack({
  href,
  label,
  compact,
}: {
  href: string;
  label: string;
  compact?: boolean;
}) {
  return (
    <HeaderBackLink href={href} label={label} compact={compact}>
      {label}
    </HeaderBackLink>
  );
}
export type ProductEditorData = {
  initial: { id: string; name: string; version: string; category?: Choice };
  initialVariants: {
    id: string;
    version: string;
    brandId: string;
    brand: Choice;
    canReassign: boolean;
  }[];
};

export function ProductEditor({
  initial,
  initialBrand,
  initialVariants = [],
  backHref,
  backLabel,
  modal = false,
  registrationWorkspace = false,
  onCancel,
  onSaved,
}: {
  initial?: { id: string; name: string; version: string; category?: Choice };
  initialBrand?: Choice;
  initialVariants?: {
    id: string;
    version: string;
    brandId: string;
    brand: Choice;
    canReassign: boolean;
  }[];
  backHref?: string;
  backLabel?: string;
  modal?: boolean;
  registrationWorkspace?: boolean;
  onCancel?: () => void;
  onSaved?: (productId: string) => void;
}) {
  const formId = useId();
  const [name, setName] = useState(initial?.name ?? "");
  const [categoryId, setCategory] = useState(initial?.category?.id ?? "");
  const [categoryName, setCategoryName] = useState(
    initial?.category?.name ?? "",
  );
  const [brandAssignments, setBrandAssignments] = useState(initialVariants);
  const [brandReason, setBrandReason] = useState("");
  const hasBrandChanges = brandAssignments.some(
    (row) =>
      row.brandId !==
      initialVariants.find((original) => original.id === row.id)?.brandId,
  );
  const [branded, setBranded] = useState(Boolean(initialBrand));
  const [unbranded, setUnbranded] = useState(blankVariant);
  const [variants, setVariants] = useState<
    { key: number; value: VariantInput; brand?: Choice }[]
  >([
    {
      key: 0,
      value: initialBrand
        ? { ...blankVariant(), brandId: initialBrand.id }
        : blankVariant(),
      brand: initialBrand,
    },
  ]);
  const nextRow = useRef(1);
  const router = useRouter();
  const { requestNavigation } = useUnsavedChangesGuard();
  const [saved, setSaved] = useState(false);
  const { save, pending, error } = useInventorySave();
  const selectedRows: typeof variants = branded
    ? variants
    : [{ key: -2, value: unbranded }];
  function resetDraft() {
    setName(initial?.name ?? "");
    setCategory(initial?.category?.id ?? "");
    setCategoryName(initial?.category?.name ?? "");
    setBrandAssignments(initialVariants);
    setBrandReason("");
    setBranded(Boolean(initialBrand));
    setUnbranded(blankVariant());
    setVariants([
      {
        key: 0,
        value: initialBrand
          ? { ...blankVariant(), brandId: initialBrand.id }
          : blankVariant(),
        brand: initialBrand,
      },
    ]);
    nextRow.current = 1;
  }
  useUnsavedChanges(
    (!initial || !saved) &&
      (name !== (initial?.name ?? "") ||
        categoryId !== (initial?.category?.id ?? "") ||
        hasBrandChanges ||
        branded ||
        hasVariantDraft(unbranded) ||
        variants.some((row) => hasVariantDraft(row.value))),
    { onDiscard: resetDraft },
  );
  return (
    <form
      className={`mx-auto ${registrationWorkspace ? "lg:flex lg:h-full lg:min-h-0 lg:w-full lg:flex-col" : ""}`}
      onSubmit={async (event) => {
        event.preventDefault();
        const result = await save(
          initial
            ? {
                kind: "PRODUCT_EDIT",
                productId: initial.id,
                version: initial.version,
                name,
                categoryId,
                variantChanges: brandAssignments.flatMap((row) =>
                  row.brandId !==
                  initialVariants.find((original) => original.id === row.id)
                    ?.brandId
                    ? [
                        {
                          variantId: row.id,
                          version: row.version,
                          brandId: row.brandId,
                        },
                      ]
                    : [],
                ),
                reason: brandReason,
              }
            : {
                kind: "REGISTER",
                product: {
                  name,
                  categoryId,
                  variants: selectedRows.map(({ value }) => value),
                },
              },
        );
        if (result?.productId) {
          setSaved(true);
          if (!initial) resetDraft();
          if (onSaved) onSaved(result.productId);
          else router.push(backHref ?? "/products/" + result.productId);
        }
      }}
    >
      <fieldset
        disabled={pending}
        className={
          modal
            ? "min-w-0"
            : registrationWorkspace
              ? "grid min-w-0 gap-3 lg:h-full lg:min-h-0 lg:flex-1 lg:grid-cols-[minmax(0,1fr)_16rem] lg:grid-rows-1 lg:items-stretch lg:overflow-hidden"
              : "grid min-w-0 items-start gap-3 lg:grid-cols-[minmax(0,1fr)_16rem]"
        }
      >
        <div data-product-form-scroll={registrationWorkspace ? "" : undefined} className={`min-w-0 space-y-3 ${registrationWorkspace ? "lg:min-h-0 lg:overflow-y-auto lg:overscroll-contain lg:pr-1" : ""}`}>
          <section className="space-y-3 rounded-xl border bg-card p-3 sm:p-4">
            {modal ? (
              <h2 className="text-sm font-semibold">Product information</h2>
            ) : (
              <SectionHeading
                title="Product information"
                backHref={
                  backHref ??
                  (initial ? "/products/" + initial.id : "/products")
                }
                backLabel={
                  backLabel ??
                  (initial ? "Product details" : "Products directory")
                }
              />
            )}
            <div className="grid items-start gap-3 sm:grid-cols-2">
              <FormField
                label="Product name"
                htmlFor={formId + "-name"}
                required
              >
                <AppInput
                  id={formId + "-name"}
                  value={name}
                  maxLength={150}
                  onChange={(event) => setName(event.target.value)}
                  required
                />
              </FormField>
              <FormField
                label="Category (optional)"
                htmlFor={formId + "-category"}
              >
                <OptionSearch
                  kind="category"
                  id={formId + "-category"}
                  initial={initial?.category}
                  value={categoryId}
                  onChange={setCategory}
                  onSelection={(choice) => setCategoryName(choice?.name ?? "")}
                />
              </FormField>
            </div>
            {initial && (
              <section className="space-y-3 rounded-lg border bg-muted/15 p-3">
                <div>
                  <h3 className="text-sm font-semibold">
                    {initialVariants.length > 1
                      ? "Associated Brands"
                      : initialVariants.length === 1
                        ? "Brand"
                        : "Product structure"}
                  </h3>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {initialVariants.length
                      ? "Each brand identifies a separate inventory variant."
                      : "This product currently has one unbranded inventory item."}
                  </p>
                </div>
                {!initialVariants.length ? (
                  <div className="rounded-md bg-background px-3 py-2 text-sm font-medium">
                    Unbranded
                    <p className="mt-1 text-xs font-normal text-muted-foreground">
                      This product remains unbranded. Products with existing
                      stock or history are not converted into variants.
                    </p>
                  </div>
                ) : (
                  <div className="max-h-72 space-y-3 overflow-y-auto pr-1">
                    {brandAssignments.map((row, index) => (
                      <div
                        key={row.id}
                        className="grid gap-2 rounded-md border bg-background p-3 sm:grid-cols-[minmax(0,1fr)_minmax(13rem,1fr)]"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-medium text-muted-foreground">
                            {initialVariants.length > 1
                              ? `Variant ${index + 1}`
                              : "Assigned brand"}
                          </p>
                          <p className="truncate text-sm font-semibold">
                            {row.brand.name}
                          </p>
                        </div>
                        <FormField
                          label={
                            initialVariants.length > 1
                              ? `Brand for ${row.brand.name}`
                              : "Brand"
                          }
                          htmlFor={`${formId}-brand-${row.id}`}
                        >
                          <OptionSearch
                            kind="brand"
                            id={`${formId}-brand-${row.id}`}
                            value={row.brandId}
                            initial={row.brand}
                            disabled={!row.canReassign}
                            unavailable={brandAssignments
                              .filter((other) => other.id !== row.id)
                              .map((other) => other.brandId)}
                            onSelection={(choice) => {
                              if (choice)
                                setBrandAssignments((current) =>
                                  current.map((other) =>
                                    other.id === row.id
                                      ? { ...other, brand: choice }
                                      : other,
                                  ),
                                );
                            }}
                            onChange={(brandId) =>
                              setBrandAssignments((current) =>
                                current.map((other) =>
                                  other.id === row.id
                                    ? { ...other, brandId }
                                    : other,
                                ),
                              )
                            }
                          />
                        </FormField>
                        {!row.canReassign && (
                          <p className="text-xs text-muted-foreground sm:col-span-2">
                            This variant has stock or operational history, so
                            its brand identity is locked. Add another brand
                            variant separately.
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                )}
                {initialVariants.length > 0 && !modal && (
                  <AddInventoryBrand
                    productId={initial.id}
                    productName={initial.name}
                  />
                )}
                {hasBrandChanges && (
                  <FormField
                    label="Reason for brand reassignment"
                    htmlFor={formId + "-brand-reason"}
                    required
                  >
                    <AppInput
                      id={formId + "-brand-reason"}
                      value={brandReason}
                      minLength={5}
                      maxLength={1000}
                      placeholder="Explain the brand correction"
                      onChange={(event) => setBrandReason(event.target.value)}
                      required
                    />
                  </FormField>
                )}
              </section>
            )}
            {!modal && (
              <Link
                href="/products/categories"
                target="_blank"
                className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 underline underline-offset-4 hover:text-blue-800 dark:text-blue-300 dark:hover:text-blue-200"
              >
                Manage categories in a new tab
                <ExternalLink className="size-3" aria-hidden="true" />
              </Link>
            )}
          </section>
          {!initial && (
            <>
              <section className="space-y-2 rounded-xl border bg-card p-3 sm:p-4">
                <h2 className="text-sm font-semibold">Product structure</h2>
                <RadioGroup
                  aria-label="Product structure"
                  value={branded ? "branded" : "unbranded"}
                  onValueChange={(value) => setBranded(value === "branded")}
                  className="grid gap-2 sm:grid-cols-2"
                >
                  {[
                    {
                      value: "unbranded",
                      title: "Without Brands",
                      detail:
                        "One selling price and stock balance, such as a plastic chair.",
                      Icon: Package,
                    },
                    {
                      value: "branded",
                      title: "With Brands",
                      detail:
                        "A selling price and stock balance for each brand, such as Samsung, LG or Singer.",
                      Icon: Layers3,
                    },
                  ].map(({ value, title, detail, Icon }) => (
                    <Radio.Root
                      key={value}
                      value={value}
                      className="flex cursor-pointer items-start gap-2 rounded-lg border p-3 text-left outline-none data-checked:border-primary data-checked:bg-primary/5 focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <Icon
                        className="mt-0.5 size-4 shrink-0 text-primary"
                        aria-hidden="true"
                      />
                      <span className="flex-1">
                        <span className="block text-sm font-medium">
                          {title}
                        </span>
                        <span className="block text-xs text-muted-foreground">
                          {detail}
                        </span>
                      </span>
                      <span
                        className="mt-0.5 grid size-4 shrink-0 place-items-center rounded-full border"
                        aria-hidden="true"
                      >
                        <Radio.Indicator>
                          <span className="block size-2 rounded-full bg-primary" />
                        </Radio.Indicator>
                      </span>
                    </Radio.Root>
                  ))}
                </RadioGroup>
              </section>
              <section className="space-y-3 rounded-xl border bg-card p-3 sm:p-4">
                <h2 className="flex items-center gap-2 text-sm font-semibold">
                  <BadgeDollarSign
                    className="size-4 text-primary"
                    aria-hidden="true"
                  />
                  Pricing &amp; inventory
                </h2>
                {selectedRows.map(({ key, value, brand }) => (
                  <div
                    key={key}
                    className={`grid min-w-0 items-start gap-2 rounded-lg border bg-muted/15 p-3 ${branded && variants.length > 1 ? "xl:grid-cols-[minmax(0,1fr)_auto]" : ""}`}
                  >
                    <VariantFields
                      row={value}
                      index={key}
                      branded={branded}
                      brand={brand}
                      onBrand={(choice) =>
                        setVariants((rows) =>
                          rows.map((row) =>
                            row.key === key ? { ...row, brand: choice } : row,
                          ),
                        )
                      }
                      unavailable={variants
                        .filter((row) => row.key !== key)
                        .map((row) => row.value.brandId)}
                      onChange={(next) =>
                        branded
                          ? setVariants((rows) =>
                              rows.map((row) =>
                                row.key === key ? { ...row, value: next } : row,
                              ),
                            )
                          : setUnbranded(next)
                      }
                    />
                    {branded && variants.length > 1 && (
                      <Tooltip>
                        <TooltipTrigger
                          render={
                            <Button
                              className="justify-self-start text-destructive hover:bg-destructive/10"
                              type="button"
                              size="icon-sm"
                              variant="ghost"
                              aria-label="Remove Brand"
                              onClick={() =>
                                setVariants((rows) =>
                                  rows.filter((row) => row.key !== key),
                                )
                              }
                            >
                              <Trash2 aria-hidden="true" />
                            </Button>
                          }
                        />
                        <TooltipContent>Remove Brand</TooltipContent>
                      </Tooltip>
                    )}
                  </div>
                ))}
                {branded && (
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => {
                        const key = nextRow.current++;
                        setVariants((rows) => [
                          ...rows,
                          { key, value: blankVariant() },
                        ]);
                      }}
                    >
                      <Plus aria-hidden="true" />
                      Add another brand
                    </Button>
                    <Link
                      href="/products/brands"
                      target="_blank"
                      className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 underline underline-offset-4 hover:text-blue-800 dark:text-blue-300 dark:hover:text-blue-200"
                    >
                      Manage brands in a new tab
                      <ExternalLink className="size-3" aria-hidden="true" />
                    </Link>
                  </div>
                )}
              </section>
            </>
          )}
        </div>
        {!modal && (
          <aside data-product-summary-scroll={registrationWorkspace ? "" : undefined} className={`min-w-0 space-y-3 rounded-xl border bg-card p-3 sm:p-4 ${registrationWorkspace ? "lg:sticky lg:top-0 lg:max-h-full lg:min-h-0 lg:self-start lg:overflow-y-auto lg:overscroll-contain" : "lg:sticky lg:top-21"}`}>
            <h2 className="flex items-center gap-2 text-sm font-semibold">
              <Package className="size-4 text-primary" aria-hidden="true" />
              {initial ? "Edit summary" : "Registration summary"}
            </h2>
            <dl className="space-y-2 rounded-lg bg-muted/45 p-3 text-xs">
              <div>
                <dt className="text-muted-foreground">Product</dt>
                <dd className="wrap-anywhere font-medium">
                  {name.trim() || "-"}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Category</dt>
                <dd className="wrap-anywhere font-medium">
                  {categoryName || "None"}
                </dd>
              </div>
              {!initial && (
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <dt className="text-muted-foreground">Variants</dt>
                    <dd className="font-semibold tabular-nums">
                      {branded ? variants.length : 0}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">
                      Recorded opening units
                    </dt>
                    <dd className="font-semibold tabular-nums">
                      {selectedRows.every((row) => !row.value.quantity)
                        ? "Not recorded"
                        : selectedRows
                            .reduce(
                              (sum, row) =>
                                sum +
                                (/^\d{1,10}$/.test(row.value.quantity)
                                  ? Number(row.value.quantity)
                                  : 0),
                              0,
                            )
                            .toLocaleString()}
                      {selectedRows.some((row) => row.value.quantity) &&
                        selectedRows.some((row) => !row.value.quantity) &&
                        " (partial)"}
                    </dd>
                  </div>
                </div>
              )}
            </dl>
            {!initial && (
              <RegistrationValuation
                rows={selectedRows.map((row) => row.value)}
              />
            )}
            {initial && (
              <p className="text-xs text-muted-foreground">
                Stock changes and price updates are recorded separately from
                product details.
              </p>
            )}
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
            <Button
              className="w-full"
              type="submit"
              disabled={
                pending ||
                (branded && variants.some((row) => !row.value.brandId)) ||
                (hasBrandChanges && brandReason.trim().length < 5)
              }
            >
              {!pending && !initial && (
                <PackagePlus className="size-4" aria-hidden="true" />
              )}
              {pending
                ? "Savingâ€¦"
                : initial
                  ? "Save product details"
                  : "Register product"}
            </Button>
          </aside>
        )}
      </fieldset>
      {modal && (
        <>
          {error && (
            <p role="alert" className="mt-3 text-sm text-destructive">
              {error}
            </p>
          )}
          <footer className="mt-3 flex flex-wrap justify-end gap-2 border-t pt-3">
            <Button
              type="button"
              size="lg"
              variant="outline"
              disabled={pending}
              onClick={() => onCancel && requestNavigation(onCancel)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              size="lg"
              disabled={
                pending || (hasBrandChanges && brandReason.trim().length < 5)
              }
            >
              {pending ? "Savingâ€¦" : "Save Changes"}
            </Button>
          </footer>
        </>
      )}
    </form>
  );
}

export function ProductEditDialog({
  productId,
  productName,
  triggerLabel = "Edit Product",
  contextual = false,
  initial,
}: {
  productId: string;
  productName?: string;
  triggerLabel?: string;
  contextual?: boolean;
  initial?: ProductEditorData;
}) {
  const { requestNavigation } = useUnsavedChangesGuard();
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [loaded, setLoaded] = useState<ProductEditorData>();
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState("");
  const loadingRef = useRef(false);
  const data = initial ?? loaded;

  async function openEditor() {
    setOpen(true);
    setLoadError("");
    if (initial || loaded || loadingRef.current) return;
    loadingRef.current = true;
    setLoading(true);
    try {
      const result = await readProductForEdit(productId);
      if (result) setLoaded(result);
      else
        setLoadError(
          "This product is unavailable. Refresh the directory and try again.",
        );
    } catch {
      setLoadError(
        "Could not load this product. Your directory remains unchanged.",
      );
    } finally {
      loadingRef.current = false;
      setLoading(false);
    }
  }

  function closeEditor() {
    setOpen(false);
    setLoaded(undefined);
    setLoadError("");
  }

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(nextOpen) => {
        if (nextOpen) void openEditor();
        else requestNavigation(closeEditor);
      }}
    >
      <Dialog.Trigger
        render={
          <Button
            ref={trigger}
            type="button"
            variant="outline"
            size={contextual ? "sm" : "default"}
            className="border-emerald-700/25 bg-emerald-500/5 text-emerald-800 hover:bg-emerald-500/10 dark:border-emerald-300/25 dark:text-emerald-200"
            aria-label={
              contextual
                ? triggerLabel
                : `${triggerLabel}: ${productName ?? "product"}`
            }
          >
            <Pencil aria-hidden="true" />
            {triggerLabel}
          </Button>
        }
      />
      {open && (
        <Dialog.Portal>
          <Dialog.Backdrop className="fixed inset-0 z-50 bg-black/60 backdrop-blur-[2px] data-closed:animate-out data-closed:fade-out-0 data-open:animate-in data-open:fade-in-0 motion-reduce:animate-none" />
          <Dialog.Viewport className="fixed inset-0 z-50 grid place-items-center overflow-y-auto p-3">
            <Dialog.Popup
              finalFocus={trigger}
              className="flex max-h-[calc(100dvh-1.5rem)] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-border bg-background shadow-2xl outline-none data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 motion-reduce:animate-none"
            >
              <header className="flex shrink-0 items-start justify-between gap-3 border-b p-4">
                <div className="min-w-0">
                  <Dialog.Title className="text-base font-semibold">
                    Edit Product
                  </Dialog.Title>
                  <Dialog.Description className="mt-1 truncate text-xs text-muted-foreground">
                    {data?.initial.name ?? productName}
                  </Dialog.Description>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label="Close dialog"
                  disabled={loading}
                  onClick={() => requestNavigation(closeEditor)}
                >
                  <X aria-hidden="true" />
                </Button>
              </header>
              <div className="min-h-0 overflow-y-auto overscroll-contain p-3 sm:p-4">
                {loading && (
                  <div
                    role="status"
                    aria-label="Loading product details"
                    aria-busy="true"
                    className="space-y-2 py-4"
                  >
                    <Skeleton className="h-6 w-52 max-w-full" />
                    <Skeleton className="h-10 w-full" />
                    <Skeleton className="h-10 w-full" />
                  </div>
                )}
                {loadError && (
                  <p role="alert" className="py-3 text-sm text-destructive">
                    {loadError}
                  </p>
                )}
                {data && (
                  <ProductEditor
                    key={data.initial.version}
                    initial={data.initial}
                    initialVariants={data.initialVariants}
                    modal
                    onCancel={closeEditor}
                    onSaved={() => {
                      closeEditor();
                    }}
                  />
                )}
              </div>
            </Dialog.Popup>
          </Dialog.Viewport>
        </Dialog.Portal>
      )}
    </Dialog.Root>
  );
}

export function CatalogRegistration({ kind }: { kind: "BRAND" | "CATEGORY" }) {
  const [open, setOpen] = useState(false);
  const label = kind === "BRAND" ? "Add Brand" : "Add Category";
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button type="button" size="lg">
            <Plus aria-hidden="true" />
            {label}
          </Button>
        }
      />
      <PopoverContent align="end" className="w-72 max-w-[calc(100vw-2rem)]">
        <PopoverTitle>{label}</PopoverTitle>
        <CatalogEditor kind={kind} onSaved={() => setOpen(false)} />
      </PopoverContent>
    </Popover>
  );
}

export function CatalogEditor({
  kind,
  initial,
  onSaved,
  lifecycleOnly = false,
  contextual = false,
  modal = false,
  onCancel,
}: {
  kind: "BRAND" | "CATEGORY";
  initial?: {
    id: string;
    name: string;
    active: boolean;
    version: string;
    impact: string;
  };
  onSaved?: () => void;
  lifecycleOnly?: boolean;
  contextual?: boolean;
  modal?: boolean;
  onCancel?: () => void;
}) {
  const formId = useId();
  const [name, setName] = useState(initial?.name ?? "");
  const [active, setActive] = useState(initial?.active ?? true);
  const [reason, setReason] = useState("");
  const [review, setReview] = useState(false);
  const { save, pending, error } = useInventorySave();
  const label = kind === "BRAND" ? "Brand" : "Category";
  useUnsavedChanges(
    !lifecycleOnly &&
      (name !== (initial?.name ?? "") || active !== (initial?.active ?? true)),
    {
      onDiscard: () => {
        setName(initial?.name ?? "");
        setActive(initial?.active ?? true);
        setReason("");
        setReview(false);
      },
    },
  );
  async function submit() {
    const result = await save({
      kind,
      id: initial?.id,
      version: initial?.version,
      name,
      active,
      reason,
    });
    if (result) {
      setReview(false);
      if (!initial) setName("");
      onSaved?.();
    }
  }
  return (
    <form
      className="space-y-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (initial?.active !== active && initial) setReview(true);
        else void submit();
      }}
    >
      {!lifecycleOnly &&
        (modal ? (
          <FormField
            label={label + " name"}
            htmlFor={formId + "-name"}
            required
          >
            <AppInput
              id={formId + "-name"}
              value={name}
              onChange={(event) => setName(event.target.value)}
              required
              maxLength={150}
              disabled={pending}
            />
          </FormField>
        ) : (
          <AppInput
            aria-label={label + " name"}
            placeholder={label + " name"}
            value={name}
            onChange={(event) => setName(event.target.value)}
            required
            maxLength={150}
          />
        ))}
      {initial && !lifecycleOnly && !modal && (
        <label className="flex items-center gap-2 text-sm">
          <Checkbox checked={active} onCheckedChange={setActive} />
          Active
        </label>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {lifecycleOnly ? (
        <Button
          size={contextual ? "sm" : "default"}
          variant="outline"
          type="button"
          disabled={pending}
          className={
            (contextual ? selectionActionClass : "") +
            (initial?.active
              ? " border-amber-700/25 bg-amber-500/5 text-amber-900 hover:bg-amber-500/10 hover:text-amber-900 dark:border-amber-300/25 dark:text-amber-200"
              : " text-emerald-800 hover:text-emerald-900 dark:text-emerald-300 dark:hover:text-emerald-200")
          }
          onClick={() => {
            setActive(!initial?.active);
            setReason("");
            setReview(true);
          }}
        >
          {initial?.active ? (
            <Archive aria-hidden="true" />
          ) : (
            <RotateCcw aria-hidden="true" />
          )}
          {initial?.active ? "Deactivate" : "Reactivate"}
        </Button>
      ) : modal ? (
        <footer className="flex justify-end gap-2 border-t pt-3">
          <Button
            type="button"
            size="lg"
            variant="outline"
            disabled={pending}
            onClick={() => onCancel?.()}
          >
            Cancel
          </Button>
          <Button type="submit" size="lg" disabled={pending}>
            {pending ? "Savingâ€¦" : "Save Changes"}
          </Button>
        </footer>
      ) : (
        <Button disabled={pending} size="sm" type="submit">
          {initial ? "Save changes" : "Register " + label.toLowerCase()}
        </Button>
      )}
      {review && (
        <ConfirmationDialog
          open
          compact
          tone={active ? "neutral" : "destructive"}
          title={
            (active ? "Reactivate " : "Deactivate ") +
            (initial?.name ?? label.toLowerCase())
          }
          description={initial?.impact ?? ""}
          confirmLabel="Confirm status change"
          pending={pending}
          confirmDisabled={!reason.trim()}
          onCancel={() => setReview(false)}
          onConfirm={submit}
        >
          <AppInput
            aria-label="Reason"
            placeholder="Reason"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          />
        </ConfirmationDialog>
      )}
    </form>
  );
}

export type CatalogEditorData = {
  id: string;
  name: string;
  active: boolean;
  version: string;
  impact: string;
};

export function CatalogEditDialog({
  id,
  kind,
  initial,
  initialOpen = false,
  contextual = false,
  onClose,
  dismissHref,
}: {
  id: string;
  kind: "BRAND" | "CATEGORY";
  initial?: CatalogEditorData;
  initialOpen?: boolean;
  contextual?: boolean;
  onClose?: () => void;
  dismissHref?: string;
}) {
  const router = useRouter();
  const { requestNavigation } = useUnsavedChangesGuard();
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(initialOpen);
  const [loaded, setLoaded] = useState<CatalogEditorData>();
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState("");
  const loadingRef = useRef(false);
  const loadRequest = useRef(0);
  const data = initial ?? loaded;
  const label = kind === "BRAND" ? "Brand" : "Category";

  useEffect(
    () => () => {
      loadRequest.current += 1;
    },
    [],
  );

  async function openEditor() {
    setOpen(true);
    setLoadError("");
    if (initial || loaded || loadingRef.current) return;
    loadingRef.current = true;
    const request = ++loadRequest.current;
    setLoading(true);
    try {
      const result = await readCatalogLifecycle(
        kind === "BRAND" ? "brands" : "categories",
        id,
      );
      if (request === loadRequest.current) {
        if (result) setLoaded(result);
        else
          setLoadError(
            `This ${label.toLowerCase()} is unavailable. Refresh the directory and try again.`,
          );
      }
    } catch {
      if (request === loadRequest.current)
        setLoadError(
          `Could not load this ${label.toLowerCase()}. Your current page remains unchanged.`,
        );
    } finally {
      if (request === loadRequest.current) {
        loadingRef.current = false;
        setLoading(false);
      }
    }
  }

  function closeEditor() {
    loadRequest.current += 1;
    loadingRef.current = false;
    setOpen(false);
    setLoaded(undefined);
    setLoading(false);
    setLoadError("");
    onClose?.();
    if (dismissHref) router.replace(dismissHref, { scroll: false });
  }

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(nextOpen) => {
        if (nextOpen) void openEditor();
        else requestNavigation(closeEditor);
      }}
    >
      {!initialOpen && (
        <Dialog.Trigger
          render={
            <Button
              ref={trigger}
              type="button"
              variant="outline"
              size={contextual ? "sm" : "default"}
              className={`${contextual ? selectionActionClass + " " : ""}border-emerald-700/25 bg-emerald-500/5 text-emerald-800 hover:bg-emerald-500/10 dark:border-emerald-300/25 dark:text-emerald-200`}
              aria-label={
                contextual
                  ? "Edit"
                  : `Edit ${label.toLowerCase()}: ${data?.name ?? "record"}`
              }
            >
              <Pencil aria-hidden="true" />
              {contextual ? "Edit" : `Edit ${label}`}
            </Button>
          }
        />
      )}
      {open && (
        <Dialog.Portal>
          <Dialog.Backdrop className="fixed inset-0 z-50 bg-black/60 backdrop-blur-[2px] data-closed:animate-out data-closed:fade-out-0 data-open:animate-in data-open:fade-in-0 motion-reduce:animate-none" />
          <Dialog.Viewport className="fixed inset-0 z-50 grid place-items-center overflow-y-auto p-3">
            <Dialog.Popup
              finalFocus={trigger}
              className="flex max-h-[calc(100dvh-1.5rem)] w-full max-w-lg flex-col overflow-hidden rounded-xl border border-border bg-background shadow-2xl outline-none data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 motion-reduce:animate-none"
            >
              <header className="flex shrink-0 items-start justify-between gap-3 border-b p-4">
                <div className="min-w-0">
                  <Dialog.Title className="text-base font-semibold">
                    Edit {label}
                  </Dialog.Title>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label="Close dialog"
                  disabled={loading}
                  onClick={() => requestNavigation(closeEditor)}
                >
                  <X aria-hidden="true" />
                </Button>
              </header>
              <div className="p-4">
                {loading && (
                  <div
                    role="status"
                    aria-label={`Loading ${label.toLowerCase()} details`}
                    aria-busy="true"
                    className="space-y-2 py-4"
                  >
                    <Skeleton className="h-6 w-52 max-w-full" />
                    <Skeleton className="h-10 w-full" />
                  </div>
                )}
                {loadError && (
                  <p role="alert" className="py-3 text-sm text-destructive">
                    {loadError}
                  </p>
                )}
                {data && (
                  <CatalogEditor
                    key={data.version}
                    kind={kind}
                    initial={data}
                    modal
                    onCancel={() => requestNavigation(closeEditor)}
                    onSaved={() => {
                      closeEditor();
                    }}
                  />
                )}
              </div>
            </Dialog.Popup>
          </Dialog.Viewport>
        </Dialog.Portal>
      )}
    </Dialog.Root>
  );
}

type CatalogDeletionReviewData = Extract<
  Awaited<ReturnType<typeof reviewCatalogDeletion>>,
  { success: true }
>["review"];

export function CatalogDeleteDialog({
  kind,
  id,
  initialName,
  contextual = false,
  returnHref,
  onDeleted,
}: {
  kind: CatalogDeletionKind;
  id: string;
  initialName?: string;
  contextual?: boolean;
  returnHref?: string;
  onDeleted?: () => void;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [review, setReview] = useState<CatalogDeletionReviewData>();
  const [loading, setLoading] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const requestKey = useRef("");
  const label =
    kind === "PRODUCT" ? "Product" : kind === "BRAND" ? "Brand" : "Category";

  async function openReview() {
    if (loading || pending) return;
    requestKey.current = crypto.randomUUID();
    setOpen(true);
    setReview(undefined);
    setError("");
    setLoading(true);
    try {
      const result = await reviewCatalogDeletion(kind, id);
      if (result.success) setReview(result.review);
      else setError(result.error);
    } catch {
      setError("Could not check this record. Refresh and try again.");
    } finally {
      setLoading(false);
    }
  }

  function closeReview() {
    if (pending) return;
    setOpen(false);
    setReview(undefined);
    setError("");
    requestKey.current = "";
  }

  async function confirmDelete() {
    if (!review || review.restrictions.length || pending || !requestKey.current)
      return;
    setPending(true);
    setError("");
    try {
      const result = await deleteCatalogPermanently(
        kind,
        id,
        requestKey.current,
      );
      if (!result.success) {
        setError(result.error);
        return;
      }
      setOpen(false);
      requestKey.current = "";
      onDeleted?.();
      if (returnHref) router.push(returnHref);
    } catch {
      setError(
        "Deletion could not be confirmed. Retry this request or refresh to check the record.",
      );
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <Button
        type="button"
        size={contextual ? "sm" : "default"}
        variant="outline"
        className={`${contextual ? selectionActionClass + " " : ""}border-destructive/35 bg-destructive/5 text-destructive hover:bg-destructive/10 hover:text-destructive`}
        aria-label={
          contextual
            ? "Delete"
            : `Delete ${label.toLowerCase()}${initialName ? `: ${initialName}` : ""}`
        }
        onClick={() => void openReview()}
      >
        <Trash2 aria-hidden="true" />
        Delete
      </Button>
      {open && (
        <ConfirmationDialog
          open
          compact
          tone="destructive"
          title={`Delete ${label.toLowerCase()} permanently?`}
          description="This action permanently removes the catalogue record and cannot be undone. Historical sales, stock movements, price history, and audit records are preserved and block deletion when linked."
          confirmLabel="Delete Permanently"
          pending={pending}
          confirmDisabled={
            loading || pending || !review || review.restrictions.length > 0
          }
          onCancel={closeReview}
          onConfirm={confirmDelete}
        >
          <div className="space-y-2 rounded-lg border bg-card p-3 text-sm">
            <p className="text-xs text-muted-foreground">{label}</p>
            <p className="wrap-anywhere font-semibold">
              {review?.name ??
                initialName ??
                (loading
                  ? `Checking ${label.toLowerCase()}â€¦`
                  : "Record unavailable")}
            </p>
            <p className="text-xs text-muted-foreground">
              Deactivate preserves the record and is the available option when
              deletion is restricted.
            </p>
            {review?.restrictions.length ? (
              <ul
                role="alert"
                className="space-y-1 rounded-md border border-amber-500/25 bg-amber-500/10 p-2 text-xs text-amber-900 dark:text-amber-200"
              >
                {review.restrictions.map((restriction) => (
                  <li key={restriction}>{restriction}</li>
                ))}
                <li className="font-medium">
                  Deletion is blocked. Deactivate this record instead.
                </li>
              </ul>
            ) : (
              review && (
                <p className="text-xs text-emerald-800 dark:text-emerald-300">
                  No protected linked records were found in the current review.
                  Eligibility will be checked again atomically when confirmed.
                </p>
              )
            )}
            {loading && (
              <p role="status" className="text-xs text-muted-foreground">
                Checking linked recordsâ€¦
              </p>
            )}
            {error && (
              <p role="alert" className="text-xs text-destructive">
                {error}
              </p>
            )}
          </div>
        </ConfirmationDialog>
      )}
    </>
  );
}

export function ProductLifecycle({
  product,
  onSaved,
  contextual = false,
}: {
  product: {
    id: string;
    name: string;
    isActive: boolean;
    version: string;
    physical: number;
  };
  onSaved?: () => void;
  contextual?: boolean;
}) {
  const [review, setReview] = useState(false);
  const [reason, setReason] = useState("");
  const { save, pending, error } = useInventorySave();
  return (
    <>
      <Button
        variant="outline"
        size={contextual ? "sm" : "default"}
        className={
          (contextual ? selectionActionClass : "") +
          (product.isActive
            ? " border-amber-700/25 bg-amber-500/5 text-amber-900 hover:bg-amber-500/10 hover:text-amber-900 dark:border-amber-300/25 dark:text-amber-200"
            : " text-emerald-800 hover:text-emerald-900 dark:text-emerald-300 dark:hover:text-emerald-200")
        }
        onClick={() => setReview(true)}
      >
        {product.isActive ? (
          <Archive aria-hidden="true" />
        ) : (
          <RotateCcw aria-hidden="true" />
        )}
        {product.isActive ? "Deactivate" : "Reactivate"}
      </Button>
      {review && (
        <ConfirmationDialog
          open
          compact
          tone={product.isActive ? "destructive" : "neutral"}
          title={
            (product.isActive ? "Deactivate " : "Reactivate ") + product.name
          }
          description={`${product.physical} units on hand. ${product.isActive ? "This product will be unavailable for new sales." : "Eligible stock can be sold again."} Stock, variant status and history are preserved.`}
          confirmLabel="Confirm status change"
          pending={pending}
          confirmDisabled={reason.trim().length < 3}
          onCancel={() => setReview(false)}
          onConfirm={async () => {
            if (
              await save({
                kind: "PRODUCT_STATUS",
                productId: product.id,
                active: !product.isActive,
                version: product.version,
                reason,
              })
            ) {
              setReview(false);
              onSaved?.();
            }
          }}
        >
          <AppInput
            aria-label="Reason"
            placeholder="Reason"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          />
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
        </ConfirmationDialog>
      )}
    </>
  );
}

type ItemOperation = "edit" | "cost" | "status";

export function InventoryItemActions({
  item,
  today,
  brandCorrection,
  unavailableBrands,
}: {
  item: StockItem;
  today: string;
  brandCorrection: boolean;
  unavailableBrands: string[];
}) {
  const [operation, setOperation] = useState<ItemOperation>();
  const [initializingStock, setInitializingStock] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const params = new URLSearchParams({
    product: item.productId,
    variant: item.id ?? "",
  });
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              ref={trigger}
              type="button"
              size="xs"
              variant="ghost"
              aria-label={"Manage " + (item.brandName ?? item.productName)}
            >
              <Ellipsis aria-hidden="true" />
            </Button>
          }
        />
        <DropdownMenuContent align="end" className="w-64">
          <DropdownMenuItem
            className="whitespace-nowrap"
            onClick={() => setOperation("edit")}
          >
            <Pencil />
            {item.id ? "Edit variant" : "Edit stock item"}
          </DropdownMenuItem>
          {!item.stockInitialized && (
            <DropdownMenuItem
              className="whitespace-nowrap"
              onClick={() => setInitializingStock(true)}
            >
              <Boxes />
              Initialize Stock
            </DropdownMenuItem>
          )}
          {item.active && item.stockInitialized && (
            <DropdownMenuItem
              className="whitespace-nowrap"
              render={<UnsavedChangesLink href={"/products/stock?" + params} />}
            >
              <Package />
              Receive stock
            </DropdownMenuItem>
          )}
          {item.stockInitialized && (
            <DropdownMenuItem
              className="whitespace-nowrap"
              render={
                <UnsavedChangesLink
                  href={"/products/stock?mode=adjust&" + params}
                />
              }
            >
              <Boxes />
              Adjust stock
            </DropdownMenuItem>
          )}
          {!item.inventoryCostKnown && item.stock > 0 && (
            <DropdownMenuItem
              className="whitespace-nowrap"
              onClick={() => setOperation("cost")}
            >
              <Check />
              {priceCents(item.knownInventoryCost)
                ? "Resolve inventory cost"
                : "Initialize inventory cost"}
            </DropdownMenuItem>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem
            variant={item.ownActive ? "destructive" : "default"}
            className="whitespace-nowrap"
            onClick={() => setOperation("status")}
          >
            {item.ownActive ? <Archive /> : <RotateCcw />}
            {item.ownActive ? "Deactivate" : "Reactivate"}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {initializingStock && (
        <InitializeStockDialog
          item={item}
          today={today}
          onClose={() => {
            setInitializingStock(false);
            requestAnimationFrame(() => trigger.current?.focus());
          }}
        />
      )}
      {operation && (
        <InventoryItemDialog
          item={item}
          brandCorrection={brandCorrection}
          unavailableBrands={unavailableBrands}
          operation={operation}
          trigger={trigger}
          onClose={() => setOperation(undefined)}
        />
      )}
    </>
  );
}

function InitializeStockDialog({
  item,
  today,
  onClose,
}: {
  item: StockItem;
  today: string;
  onClose: () => void;
}) {
  const [quantity, setQuantity] = useState("");
  const [unitCost, setUnitCost] = useState("");
  const [day, setDay] = useState(today);
  const [reason, setReason] = useState("");
  const [reference, setReference] = useState("");
  const { save, pending, error } = useInventorySave();
  const guard = useUnsavedChangesGuard();
  const dirty = Boolean(
    quantity || unitCost || reason || reference || day !== today,
  );
  useUnsavedChanges(dirty && !pending, { onDiscard: onClose });
  return (
    <ConfirmationDialog
      open
      title="Initialize Stock"
      compact
      tone="neutral"
      description="Enter the physical quantity currently on hand, including any returns already counted. Earlier sales will not be deducted again."
      confirmLabel="Initialize Stock"
      pending={pending}
      confirmDisabled={
        !/^\d{1,10}$/.test(quantity) ||
        reason.trim().length < 5 ||
        !day ||
        (Number(quantity) === 0 && !!unitCost)
      }
      onCancel={() => {
        if (!pending) guard.requestNavigation(onClose);
      }}
      onConfirm={async () => {
        if (
          await save({
            kind: "STOCK_INITIALIZATION",
            productId: item.productId,
            variantId: item.id,
            version: item.version,
            quantity,
            unitCost,
            day,
            reason,
            reference,
          })
        )
          onClose();
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <FormField
          label="Actual quantity"
          htmlFor="initial-stock-quantity"
          required
        >
          <AppInput
            id="initial-stock-quantity"
            inputMode="numeric"
            value={quantity}
            onChange={(event) => setQuantity(event.target.value)}
          />
        </FormField>
        <FormField label="Inventory cost per unit" htmlFor="initial-stock-cost">
          <AppInput
            id="initial-stock-cost"
            inputMode="decimal"
            placeholder="Not recorded"
            value={unitCost}
            onChange={(event) => setUnitCost(event.target.value)}
          />
        </FormField>
        <FormField label="Effective date" htmlFor="initial-stock-day" required>
          <AppDatePicker
            id="initial-stock-day"
            value={day}
            onChange={setDay}
            max={today}
            allowTyping
          />
        </FormField>
        <FormField label="Reference" htmlFor="initial-stock-reference">
          <AppInput
            id="initial-stock-reference"
            maxLength={200}
            value={reference}
            onChange={(event) => setReference(event.target.value)}
          />
        </FormField>
        <FormField label="Reason" htmlFor="initial-stock-reason" required>
          <AppInput
            id="initial-stock-reason"
            maxLength={1000}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          />
        </FormField>
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </ConfirmationDialog>
  );
}

function InventoryItemDialog({
  item,
  operation,
  trigger,
  onClose,
  brandCorrection,
  unavailableBrands,
}: {
  item: StockItem;
  operation: ItemOperation;
  trigger: React.RefObject<HTMLButtonElement | null>;
  onClose: () => void;
  brandCorrection: boolean;
  unavailableBrands: string[];
}) {
  const [current, setCurrent] = useState(item);
  const [price, setPrice] = useState(item.price);
  const [brandId, setBrandId] = useState(item.brandId ?? "");
  const [chosenBrand, setChosenBrand] = useState<Choice>();
  const [buyingReference, setBuyingReference] = useState(
    item.buyingReference ?? "",
  );
  const [threshold, setThreshold] = useState(String(item.threshold));
  const [declaredCost, setDeclaredCost] = useState("");
  const [reference, setReference] = useState("");
  const [reason, setReason] = useState("");
  const [attested, setAttested] = useState(false);
  const [review, setReview] = useState(operation === "status");
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState("");
  const { save, pending, error, clearError } = useInventorySave();
  const { requestNavigation } = useUnsavedChangesGuard();
  const cost = operation === "cost";
  const status = operation === "status";
  const changedBrand =
    operation === "edit" && brandId !== current.brandId && !!brandId;
  const nextActive = !item.ownActive;
  const known = priceCents(current.knownInventoryCost) ?? BigInt(0);
  const mixed = known > BigInt(0);
  const declared = priceCents(declaredCost);
  const resulting =
    declared === null
      ? null
      : mixed
        ? known + declared
        : declared * BigInt(current.stock);
  const eligible = !current.inventoryCostKnown && current.stock > 0;
  const stale = /changed.*review|changed.*refresh/i.test(error);
  const title = cost
    ? mixed
      ? "Resolve inventory cost"
      : "Initialize inventory cost"
    : status
      ? nextActive
        ? "Reactivate stock item"
        : "Deactivate stock item"
      : current.id
        ? "Edit brand variant"
        : "Edit stock item";
  const dirty =
    price !== item.price ||
    (brandId || null) !== item.brandId ||
    buyingReference !== (item.buyingReference ?? "") ||
    threshold !== String(item.threshold) ||
    Boolean(reason || declaredCost || reference || attested);
  useUnsavedChanges(dirty, { onDiscard: onClose });
  const first = useRef<HTMLInputElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const formId = useId();
  useEffect(() => {
    if (review) heading.current?.focus();
    else first.current?.focus();
  }, [review]);

  function close() {
    if (pending || refreshing) return;
    if (review && !status) setReview(false);
    else requestNavigation(onClose);
  }
  async function refresh() {
    setRefreshing(true);
    setRefreshError("");
    try {
      const items = await refreshStockReview([item.productId]);
      const next = items?.find(
        (row) => row.productId === item.productId && row.id === item.id,
      );
      if (!next) throw new Error();
      setCurrent(next);
      setAttested(false);
      setReview(status);
      clearError();
    } catch {
      setRefreshError(
        "Could not refresh the inventory. Your draft is still available.",
      );
    } finally {
      setRefreshing(false);
    }
  }
  async function submit() {
    const target = {
      productId: current.productId,
      variantId: current.id,
      version: current.version,
    };
    const result = await save(
      cost
        ? {
            ...target,
            kind: "COST_INITIALIZATION",
            stock: current.stock,
            declaredCost,
            reference,
            reason,
            attested,
          }
        : {
            ...target,
            kind: "ITEM",
            price: status ? current.price : price,
            buyingReference: status
              ? (current.buyingReference ?? undefined)
              : buyingReference,
            threshold: status ? String(current.threshold) : threshold,
            active: status ? nextActive : current.ownActive,
            ...(changedBrand && { brandId }),
            reason,
          },
    );
    if (result) onClose();
  }
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-50 bg-black/60 backdrop-blur-[2px]" />
        <Dialog.Viewport className="fixed inset-0 z-50 grid place-items-center p-3">
          <Dialog.Popup
            finalFocus={trigger}
            initialFocus={status ? heading : first}
            className="flex max-h-[calc(100dvh-1.5rem)] w-full max-w-md flex-col overflow-hidden rounded-xl border border-border bg-background shadow-lg outline-none"
          >
            <header className="flex shrink-0 items-start justify-between gap-2 border-b p-3 sm:p-4">
              <div className="min-w-0">
                <Dialog.Title
                  ref={heading}
                  tabIndex={-1}
                  className="text-base font-semibold outline-none"
                >
                  {review && !status
                    ? "Review " + title.toLowerCase().replace(/^edit /, "")
                    : title}
                </Dialog.Title>
                <Dialog.Description className="break-words text-xs text-muted-foreground">
                  {current.productName}
                  {current.brandName && " Â· " + current.brandName} Â·{" "}
                  {current.stock} units on hand
                </Dialog.Description>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label="Close dialog"
                disabled={pending || refreshing}
                onClick={close}
              >
                <X />
              </Button>
            </header>
            <div className="min-h-0 space-y-3 overflow-y-auto overscroll-contain p-3 sm:p-4">
              {cost && (
                <div className="rounded-lg bg-muted p-2 text-xs tabular-nums">
                  <p>
                    {eligible
                      ? "Inventory cost is incomplete."
                      : "Cost initialization is unavailable for the current stock."}
                  </p>
                  {mixed && (
                    <p>Existing known cost: LKR {amountFromCents(known)}</p>
                  )}
                  {resulting !== null && (
                    <p>
                      Resulting inventory cost: LKR {amountFromCents(resulting)}
                    </p>
                  )}
                  {review && (
                    <p>
                      Stock quantity and selling price stay the same. No stock
                      is received.
                    </p>
                  )}
                </div>
              )}
              {!review && (
                <form
                  id={formId}
                  className="grid gap-3 sm:grid-cols-2"
                  onSubmit={(event) => {
                    event.preventDefault();
                    setReview(true);
                  }}
                >
                  {cost ? (
                    <>
                      <label className="text-xs">
                        {mixed
                          ? "Total missing cost (LKR)"
                          : "Reviewed unit cost (LKR)"}
                        <AppInput
                          ref={first}
                          inputMode="decimal"
                          value={declaredCost}
                          onChange={(event) =>
                            setDeclaredCost(event.target.value)
                          }
                          required
                        />
                      </label>
                      <label className="text-xs">
                        Evidence reference (optional)
                        <AppInput
                          maxLength={200}
                          value={reference}
                          onChange={(event) => setReference(event.target.value)}
                        />
                      </label>
                      <label className="text-xs sm:col-span-2">
                        Reason
                        <AppInput
                          value={reason}
                          minLength={5}
                          maxLength={1000}
                          onChange={(event) => setReason(event.target.value)}
                          required
                        />
                      </label>
                      <label className="flex items-start gap-2 text-xs sm:col-span-2">
                        <Checkbox
                          checked={attested}
                          onCheckedChange={setAttested}
                        />
                        I reviewed the stock quantity and supporting cost
                        evidence.
                      </label>
                    </>
                  ) : (
                    <>
                      {current.brandId && (
                        <div className="space-y-1 sm:col-span-2">
                          {brandCorrection ? (
                            <FormField
                              label="Assigned Brand"
                              htmlFor={formId + "-brand"}
                            >
                              <OptionSearch
                                kind="brand"
                                label="Assigned Brand"
                                id={formId + "-brand"}
                                value={brandId}
                                initial={{
                                  id: current.brandId,
                                  name: current.brandName,
                                }}
                                unavailable={unavailableBrands}
                                onChange={setBrandId}
                                onSelection={setChosenBrand}
                              />
                            </FormField>
                          ) : (
                            <>
                              <p className="text-xs">
                                Assigned Brand{" "}
                                <strong>{current.brandName}</strong>
                              </p>
                              <p className="text-xs text-muted-foreground">
                                This variant has stock or operational history.
                                Add a new variant and manage this one
                                separately.
                              </p>
                            </>
                          )}
                        </div>
                      )}
                      <p className="text-xs text-muted-foreground sm:col-span-2">
                        Latest buying price{" "}
                        {current.buyingPrice
                          ? "LKR " + current.buyingPrice
                          : "not recorded"}
                      </p>
                      <label className="text-xs">
                        Proposed selling price
                        <AppInput
                          ref={first}
                          inputMode="decimal"
                          value={price}
                          onChange={(event) => setPrice(event.target.value)}
                          required
                        />
                      </label>
                      <label className="text-xs">
                        Buying price reference
                        <AppInput
                          inputMode="decimal"
                          value={buyingReference}
                          onChange={(event) =>
                            setBuyingReference(event.target.value)
                          }
                        />
                      </label>
                      <label className="text-xs">
                        Low-stock threshold
                        <AppInput
                          inputMode="numeric"
                          value={threshold}
                          onChange={(event) => setThreshold(event.target.value)}
                          required
                        />
                      </label>
                    </>
                  )}
                </form>
              )}
              {!cost &&
                !status &&
                current.averageInventoryCost &&
                Number(price) > 0 &&
                Number(price) < Number(current.averageInventoryCost) && (
                  <p className="text-xs text-amber-700 dark:text-amber-300">
                    Below average cost
                  </p>
                )}
              {review && !cost && (
                <>
                  {changedBrand && (
                    <p className="text-xs">
                      Assigned brand {current.brandName} â†’ {chosenBrand?.name}
                    </p>
                  )}
                  <p className="text-xs text-muted-foreground">
                    {status
                      ? "Stock and historical records are preserved. Status affects availability for new sales."
                      : "Selling price LKR " +
                        current.price +
                        " â†’ LKR " +
                        price +
                        ". Existing inventory valuation is unchanged."}
                  </p>
                  <label className="block text-xs">
                    {status || changedBrand ? "Reason" : "Reason (optional)"}
                    <AppInput
                      maxLength={1000}
                      value={reason}
                      onChange={(event) => setReason(event.target.value)}
                    />
                  </label>
                </>
              )}
              {(refreshError || error) && (
                <p role="alert" className="text-sm text-destructive">
                  {refreshError || error}
                </p>
              )}
              {stale && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={refreshing || pending}
                  onClick={() => void refresh()}
                >
                  Refresh reviewed inventory
                </Button>
              )}
            </div>
            <footer className="flex shrink-0 flex-wrap justify-end gap-2 border-t bg-muted/30 p-3 sm:p-4">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={pending || refreshing}
                onClick={close}
              >
                {review && !status ? "Back to form" : "Cancel"}
              </Button>
              {review ? (
                <Button
                  type="button"
                  size="sm"
                  variant={status && !nextActive ? "destructive" : "default"}
                  disabled={
                    pending ||
                    refreshing ||
                    stale ||
                    (status &&
                      (!reason.trim() || current.ownActive === nextActive)) ||
                    (changedBrand && reason.trim().length < 5) ||
                    (cost && !eligible)
                  }
                  onClick={() => void submit()}
                >
                  {pending
                    ? "Savingâ€¦"
                    : cost
                      ? "Record reviewed cost"
                      : status
                        ? nextActive
                          ? "Reactivate"
                          : "Deactivate"
                        : "Save changes"}
                </Button>
              ) : (
                <Button
                  type="submit"
                  size="sm"
                  form={formId}
                  disabled={
                    pending ||
                    refreshing ||
                    (cost &&
                      (!eligible ||
                        !attested ||
                        !declared ||
                        reason.trim().length < 5))
                  }
                >
                  {cost ? "Review initialization" : "Review changes"}
                </Button>
              )}
            </footer>
          </Dialog.Popup>
        </Dialog.Viewport>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function InventoryVariantRegistrationForm({
  productId,
  productName,
  initialBrand,
  onCancel,
  onSaved,
}: {
  productId: string;
  productName: string;
  initialBrand?: Choice;
  onCancel: () => void;
  onSaved: () => void;
}) {
  const [row, setRow] = useState<VariantInput>(() =>
    initialBrand
      ? { ...blankVariant(), brandId: initialBrand.id }
      : blankVariant(),
  );
  const { save, pending, error } = useInventorySave();
  const { requestNavigation } = useUnsavedChangesGuard();
  const dirty = Boolean(
    row.price || row.buyingPrice || row.quantity || row.salesCommission,
  );
  useUnsavedChanges(dirty, { onDiscard: onCancel });
  return (
    <form
      className="space-y-4"
      onSubmit={async (event) => {
        event.preventDefault();
        if (await save({ kind: "VARIANT", productId, value: row })) onSaved();
      }}
    >
      <div className="rounded-md bg-muted/50 px-3 py-2 text-sm">
        <span className="text-muted-foreground">Product Â· </span>
        <strong>{productName}</strong>
        <span className="mx-2 text-muted-foreground">|</span>
        <span className="text-muted-foreground">Brand Â· </span>
        <strong>{initialBrand?.name}</strong>
      </div>
      <VariantFields
        row={row}
        index={-1}
        branded
        brand={initialBrand}
        brandDisabled={Boolean(initialBrand)}
        onChange={setRow}
      />
      <p className="text-xs text-muted-foreground">
        Leave opening stock or buying price blank when it is not known. A blank
        commission remains unknown.
      </p>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <footer className="flex justify-end gap-2 border-t pt-3">
        <Button
          type="button"
          variant="outline"
          disabled={pending}
          onClick={() => requestNavigation(onCancel)}
        >
          Cancel
        </Button>
        <Button type="submit" disabled={pending || !row.brandId || !row.price}>
          {pending ? "Addingâ€¦" : "Add brand variant"}
        </Button>
      </footer>
    </form>
  );
}

export function AddInventoryBrand({
  productId,
  initialBrand,
  productName = "this product",
  onSaved,
}: {
  productId: string;
  initialBrand?: Choice;
  productName?: string;
  onSaved?: () => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        type="button"
        size="lg"
        variant="outline"
        onClick={() => setOpen(true)}
      >
        <Plus aria-hidden="true" />
        Add Brand
      </Button>
      {open && (
        <Dialog.Root
          open
          onOpenChange={(value) => {
            if (!value) setOpen(false);
          }}
        >
          <Dialog.Portal>
            <Dialog.Backdrop className="fixed inset-0 z-50 bg-black/60 backdrop-blur-[2px]" />
            <Dialog.Viewport className="fixed inset-0 z-50 grid place-items-center overflow-y-auto p-3">
              <Dialog.Popup className="flex max-h-[calc(100dvh-1.5rem)] w-full max-w-3xl flex-col overflow-hidden rounded-xl border bg-background shadow-lg outline-none">
                <header className="flex items-start justify-between gap-3 border-b p-4">
                  <div>
                    <Dialog.Title className="text-base font-semibold">
                      Add brand variant
                    </Dialog.Title>
                    <Dialog.Description className="mt-1 text-xs text-muted-foreground">
                      Add a separate inventory identity to {productName}.
                    </Dialog.Description>
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label="Close dialog"
                    onClick={() => setOpen(false)}
                  >
                    <X aria-hidden="true" />
                  </Button>
                </header>
                <div className="min-h-0 overflow-y-auto p-4">
                  <InventoryVariantRegistrationForm
                    productId={productId}
                    productName={productName}
                    initialBrand={initialBrand}
                    onCancel={() => setOpen(false)}
                    onSaved={() => {
                      setOpen(false);
                      onSaved?.();
                    }}
                  />
                </div>
              </Dialog.Popup>
            </Dialog.Viewport>
          </Dialog.Portal>
        </Dialog.Root>
      )}
    </>
  );
}

export function AddProductForBrand({
  brand,
  returnTo,
}: {
  brand: Choice;
  returnTo: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [choice, setChoice] = useState<"new" | "existing">("new");
  const [target, setTarget] = useState<Choice>();
  const [variantStep, setVariantStep] = useState(false);
  const searchPage = useCallback(
    (query: string, cursor?: string) =>
      searchProductsForBrandVariant(brand.id, query, cursor),
    [brand.id],
  );
  function close() {
    setOpen(false);
    setTarget(undefined);
    setVariantStep(false);
    setChoice("new");
  }
  return (
    <>
      <Button type="button" size="default" onClick={() => setOpen(true)}>
        <Plus aria-hidden="true" />
        Add Product
      </Button>
      {open && (
        <Dialog.Root
          open
          onOpenChange={(value) => {
            if (!value) close();
          }}
        >
          <Dialog.Portal>
            <Dialog.Backdrop className="fixed inset-0 z-50 bg-black/60 backdrop-blur-[2px]" />
            <Dialog.Viewport className="fixed inset-0 z-50 grid place-items-center overflow-y-auto p-3">
              <Dialog.Popup className="flex max-h-[calc(100dvh-1.5rem)] w-full max-w-2xl flex-col overflow-hidden rounded-xl border bg-background shadow-lg outline-none">
                <header className="flex items-start justify-between gap-3 border-b p-4">
                  <div>
                    <Dialog.Title className="text-base font-semibold">
                      Add Product
                    </Dialog.Title>
                    <Dialog.Description className="mt-1 text-sm text-muted-foreground">
                      For brand{" "}
                      <strong className="text-foreground">{brand.name}</strong>
                    </Dialog.Description>
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label="Close dialog"
                    onClick={close}
                  >
                    <X aria-hidden="true" />
                  </Button>
                </header>
                {!variantStep ? (
                  <>
                    <div className="min-h-0 space-y-4 overflow-y-auto p-4">
                      <RadioGroup
                        aria-label="Product registration type"
                        value={choice}
                        onValueChange={(value) =>
                          setChoice(value as "new" | "existing")
                        }
                        className="grid gap-3 sm:grid-cols-2"
                      >
                        {[
                          {
                            value: "new",
                            title: "New Product",
                            description:
                              "Register a new product under this brand.",
                          },
                          {
                            value: "existing",
                            title: "Existing Product",
                            description:
                              "Add this brand to an existing eligible product.",
                          },
                        ].map((option) => (
                          <Radio.Root
                            key={option.value}
                            value={option.value}
                            className="flex min-h-24 cursor-pointer items-start gap-3 rounded-lg border p-3 text-left outline-none data-checked:border-primary data-checked:bg-primary/5 focus-visible:ring-2 focus-visible:ring-ring"
                          >
                            <span className="mt-0.5 grid size-4 shrink-0 place-items-center rounded-full border">
                              <Radio.Indicator>
                                <span className="block size-2 rounded-full bg-primary" />
                              </Radio.Indicator>
                            </span>
                            <span>
                              <span className="block text-sm font-semibold">
                                {option.title}
                              </span>
                              <span className="mt-1 block text-xs text-muted-foreground">
                                {option.description}
                              </span>
                            </span>
                          </Radio.Root>
                        ))}
                      </RadioGroup>
                      {choice === "existing" && (
                        <div className="space-y-2">
                          <FormField
                            label="Eligible product"
                            htmlFor="brand-existing-product"
                          >
                            <AppSearchSelect
                              id="brand-existing-product"
                              label="Eligible product"
                              value={
                                target
                                  ? { value: target.id, label: target.name }
                                  : null
                              }
                              placeholder="Search products"
                              searchPlaceholder="Search products"
                              searchPage={searchPage}
                              onChange={(option) =>
                                setTarget(
                                  option
                                    ? { id: option.value, name: option.label }
                                    : undefined,
                                )
                              }
                            />
                          </FormField>
                          <p className="text-xs text-muted-foreground">
                            Active branded products without {brand.name} are
                            listed. Unbranded products cannot be converted.
                          </p>
                        </div>
                      )}
                    </div>
                    <footer className="flex justify-end gap-2 border-t p-4">
                      <Button type="button" variant="outline" onClick={close}>
                        Cancel
                      </Button>
                      {choice === "new" ? (
                        <Button
                          type="button"
                          onClick={() => {
                            close();
                            router.push(
                              `/products/new?brand=${encodeURIComponent(brand.id)}&returnTo=${encodeURIComponent(returnTo)}`,
                            );
                          }}
                        >
                          Continue
                        </Button>
                      ) : (
                        <Button
                          type="button"
                          disabled={!target}
                          onClick={() => setVariantStep(true)}
                        >
                          Continue
                        </Button>
                      )}
                    </footer>
                  </>
                ) : (
                  <>
                    <div className="min-h-0 overflow-y-auto p-4">
                      <InventoryVariantRegistrationForm
                        key={target?.id}
                        productId={target!.id}
                        productName={target!.name}
                        initialBrand={brand}
                        onCancel={() => setVariantStep(false)}
                        onSaved={() => {
                          close();
                          router.push(returnTo);
                        }}
                      />
                    </div>
                  </>
                )}
              </Dialog.Popup>
            </Dialog.Viewport>
          </Dialog.Portal>
        </Dialog.Root>
      )}
    </>
  );
}
function RegistrationValuation({ rows }: { rows: VariantInput[] }) {
  const amounts = rows.map((row) => {
    const buying = priceCents(row.buyingPrice ?? "");
    const selling = priceCents(row.price);
    const units = /^\d{1,10}$/.test(row.quantity) ? BigInt(row.quantity) : null;
    return { buying, selling, units };
  });
  if (!amounts.length || amounts.some((row) => !row.selling)) return null;
  const completeCost = amounts.every(
    (row) => row.units === BigInt(0) || (row.units !== null && row.buying),
  );
  const completeStock = amounts.every((row) => row.units !== null);
  const cost = amounts.reduce(
    (sum, row) => sum + (row.buying ?? BigInt(0)) * (row.units ?? BigInt(0)),
    BigInt(0),
  );
  const price = amounts.reduce(
    (sum, row) => sum + (row.selling ?? BigInt(0)) * (row.units ?? BigInt(0)),
    BigInt(0),
  );
  return (
    <div className="space-y-1 text-xs tabular-nums">
      <p>
        Opening inventory cost:{" "}
        {completeCost ? "LKR " + amountFromCents(cost) : "Not fully recorded"}
      </p>
      <p>
        Potential sales value:{" "}
        {completeStock
          ? "LKR " + amountFromCents(price)
          : "Stock not fully recorded"}
      </p>
      {amounts.some(
        (row) => row.selling && row.buying && row.selling < row.buying,
      ) && (
        <p className="text-amber-700 dark:text-amber-300">
          Selling price is below buying price.
        </p>
      )}
    </div>
  );
}
function priceCents(value: string): bigint | null {
  if (!/^\d{1,22}(?:\.\d{1,2})?$/.test(value)) return null;
  const [whole, fraction = ""] = value.split(".");
  return BigInt(whole) * BigInt(100) + BigInt(fraction.padEnd(2, "0"));
}
function amountFromCents(total: bigint) {
  return (
    (total / BigInt(100)).toLocaleString("en-LK") +
    "." +
    (total % BigInt(100)).toString().padStart(2, "0")
  );
}
function receiptPreview(
  item: StockItem,
  quantity: string,
  buyingPrice: string,
  newSellingPrice: string,
) {
  const buying = priceCents(buyingPrice);
  const current = priceCents(item.knownInventoryCost);
  if (
    !/^\d{1,10}$/.test(quantity) ||
    !buying ||
    current === null ||
    !item.inventoryCostKnown
  )
    return null;
  const units = BigInt(quantity);
  const stock = BigInt(item.stock) + units;
  if (units <= BigInt(0) || stock <= BigInt(0) || stock > BigInt(2147483647))
    return null;
  const receipt = buying * units;
  const value = current + receipt;
  const average = (value * BigInt(2) + stock) / (BigInt(2) * stock);
  const selling = priceCents(newSellingPrice || item.price);
  return {
    receipt,
    value,
    average,
    belowCost: selling !== null && selling * stock < value,
  };
}
function ReceiptCostPreview({
  item,
  quantity,
  buyingPrice,
  newSellingPrice,
}: {
  item: StockItem;
  quantity: string;
  buyingPrice: string;
  newSellingPrice: string;
}) {
  const preview = receiptPreview(item, quantity, buyingPrice, newSellingPrice);
  if (!item.inventoryCostKnown)
    return (
      <p className="text-xs text-amber-700 dark:text-amber-300">
        Initialize inventory cost before receiving stock.
      </p>
    );
  if (!preview) return null;
  return (
    <div className="space-y-1 text-xs tabular-nums">
      <p>
        Buying price:{" "}
        {item.buyingPrice ? `LKR ${item.buyingPrice}` : "Not recorded"} â†’ LKR{" "}
        {buyingPrice}
      </p>
      <p>
        Selling price: LKR {item.price}
        {newSellingPrice ? ` â†’ LKR ${newSellingPrice}` : " (keep current)"}
      </p>
      {item.averageInventoryCost && (
        <p>Current average cost: LKR {item.averageInventoryCost}</p>
      )}
      <p>Purchase total: LKR {amountFromCents(preview.receipt)}</p>
      <p>Projected inventory cost: LKR {amountFromCents(preview.value)}</p>
      <p>Projected average cost: LKR {amountFromCents(preview.average)}</p>
      {preview.belowCost && (
        <p className="text-amber-700 dark:text-amber-300">
          Selling price is below projected average cost.
        </p>
      )}
    </div>
  );
}
function BatchReceiptCost({ draft }: { draft: Draft }) {
  const preview = receiptPreview(
    draft.item,
    draft.quantity,
    draft.buyingPrice ?? "",
    draft.newSellingPrice ?? "",
  );
  if (!preview) return null;
  return (
    <p
      className={`text-xs tabular-nums ${preview.belowCost ? "text-amber-700 dark:text-amber-300" : "text-muted-foreground"}`}
    >
      LKR {amountFromCents(preview.receipt)} cost Â· LKR{" "}
      {amountFromCents(preview.average)} projected average
      {preview.belowCost && " Â· Below cost"}
    </p>
  );
}
type Draft = {
  item: StockItem;
  quantity: string;
  buyingPrice?: string;
  newSellingPrice?: string;
  correctionBasis?: "AVERAGE" | "DECLARED" | "UNKNOWN";
};
export function StockEditor({
  today,
  adjustment,
  initial,
  batch,
  backHref = "/products",
}: {
  backHref?: string;
  today: string;
  adjustment: boolean;
  initial?: StockItem;
  batch: boolean;
}) {
  const [item, setItem] = useState(initial);
  const [quantity, setQuantity] = useState("");
  const [buyingPrice, setBuyingPrice] = useState("");
  const [newSellingPrice, setNewSellingPrice] = useState("");
  const [correctionBasis, setCorrectionBasis] =
    useState<Draft["correctionBasis"]>();
  const stockOptions = useRef(new Map<string, StockItem>());
  const [day, setDay] = useState(today);
  const [reference, setReference] = useState("");
  const [notes, setNotes] = useState("");
  const [reason, setReason] = useState("");
  const [direction, setDirection] = useState<"IN" | "OUT">("IN");
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [review, setReview] = useState(false);
  const [entryError, setEntryError] = useState("");
  const search = useRef<HTMLDivElement>(null);
  const quantityInput = useRef<HTMLInputElement>(null);
  const { save, pending, error } = useInventorySave();
  const searchPage = useCallback(
    async (term: string, cursor?: string) => {
      const page = await searchInventoryPage(term, adjustment, cursor);
      const options = page.items.map((stockItem) => {
        const value = `${stockItem.productId}:${stockItem.id ?? "unbranded"}`;
        stockOptions.current.set(value, stockItem);
        return {
          value,
          label: stockItem.productName,
          description: `${stockItem.brandName ?? "Unbranded"} Â· ${stockItem.stockInitialized ? `${stockItem.stock.toLocaleString()} units` : "Stock not recorded"}${stockItem.active ? "" : " Â· Inactive"}`,
        };
      });
      return { options, nextCursor: page.nextCursor };
    },
    [adjustment],
  );
  useUnsavedChanges(
    Boolean(
      drafts.length ||
      quantity ||
      buyingPrice ||
      newSellingPrice ||
      correctionBasis ||
      reference ||
      notes ||
      reason ||
      day !== today,
    ),
    {
      onDiscard: () => {
        setDrafts([]);
        setItem(initial);
        setQuantity("");
        setBuyingPrice("");
        setNewSellingPrice("");
        setCorrectionBasis(undefined);
        setDay(today);
        setReference("");
        setNotes("");
        setReason("");
        setDirection("IN");
        setReview(false);
        setEntryError("");
      },
    },
  );
  const selected = (entry: StockItem) => {
    setItem(entry);
    setBuyingPrice("");
    setNewSellingPrice("");
    setCorrectionBasis(undefined);
    requestAnimationFrame(() => quantityInput.current?.focus());
  };
  const resulting = (draft: Draft) =>
    draft.item.stock + (direction === "OUT" ? -1 : 1) * Number(draft.quantity);
  const validQuantity = (draft: Draft) =>
    draft.item.stockInitialized &&
    /^\d{1,10}$/.test(draft.quantity) &&
    Number(draft.quantity) > 0 &&
    resulting(draft) >= 0 &&
    resulting(draft) <= 2147483647;
  const validPrice = (value?: string) =>
    Boolean(
      value && /^\d{1,10}(?:\.\d{1,2})?$/.test(value) && priceCents(value),
    );
  const validCost = (draft: Draft) =>
    adjustment
      ? direction === "OUT" ||
        (draft.correctionBasis === "DECLARED" &&
          validPrice(draft.buyingPrice)) ||
        (draft.correctionBasis === "AVERAGE" &&
          Boolean(draft.item.averageInventoryCost)) ||
        draft.correctionBasis === "UNKNOWN"
      : draft.item.inventoryCostKnown &&
        validPrice(draft.buyingPrice) &&
        (!draft.newSellingPrice || validPrice(draft.newSellingPrice));
  const valid = (draft: Draft) => validQuantity(draft) && validCost(draft);
  function addEntry() {
    if (item && !item.stockInitialized) {
      setEntryError(
        "Initialize physical stock in Product Details before changing quantities.",
      );
      return;
    }
    if (!item || !validQuantity({ item, quantity })) {
      setEntryError(
        "Enter a positive quantity that keeps the resulting stock in range.",
      );
      return;
    }
    const draft = {
      item,
      quantity,
      buyingPrice,
      newSellingPrice,
      correctionBasis,
    };
    if (!validCost(draft)) {
      setEntryError(
        "Enter valid prices or select a cost basis for the adjustment.",
      );
      return;
    }
    if (
      drafts.some(
        (draft) =>
          draft.item.productId === item.productId && draft.item.id === item.id,
      )
    ) {
      setEntryError(
        "This stock item is already in the batch. Edit its quantity in the table.",
      );
      return;
    }
    setDrafts((rows) => (batch ? [...rows, draft] : [draft]));
    setEntryError("");
    if (!batch) setReview(true);
    else {
      setItem(undefined);
      setQuantity("");
      setBuyingPrice("");
      setNewSellingPrice("");
      setCorrectionBasis(undefined);
      requestAnimationFrame(() =>
        search.current?.querySelector("button")?.focus({ preventScroll: true }),
      );
    }
  }
  async function post() {
    const entries = drafts.map(
      ({ item, quantity, buyingPrice, newSellingPrice, correctionBasis }) => ({
        productId: item.productId,
        variantId: item.id,
        stock: item.stock,
        version: item.version,
        buyingPrice,
        newSellingPrice,
        correctionBasis,
        quantity,
      }),
    );
    if (
      await save({
        kind: adjustment ? "ADJUSTMENT" : "RECEIPT",
        entries,
        day,
        direction,
        reason,
        notes,
        reference,
      })
    ) {
      setDrafts([]);
      setReview(false);
      setNotes("");
      setReason("");
      setReference("");
      setQuantity("");
      setBuyingPrice("");
      setNewSellingPrice("");
      setCorrectionBasis(undefined);
      setItem(undefined);
    }
  }
  async function refreshReview() {
    const items = await refreshStockReview(
      drafts.map((row) => row.item.productId),
    ).catch(() => null);
    const refreshed =
      items &&
      drafts.map((row) => ({
        ...row,
        item: items.find(
          (candidate) =>
            candidate.productId === row.item.productId &&
            candidate.id === row.item.id,
        ),
      }));
    if (
      !refreshed ||
      refreshed.some((row) => !row.item || (!adjustment && !row.item.active))
    ) {
      setEntryError(
        batch
          ? "One or more stock items are unavailable. Remove them before posting."
          : "Unable to review this stock item. Choose the item again before posting.",
      );
      if (!batch) {
        setDrafts([]);
        setItem(undefined);
      }
      setReview(false);
      return;
    }
    const next = refreshed.flatMap((row) =>
      row.item ? [{ ...row, item: row.item }] : [],
    );
    setDrafts(batch ? next : []);
    if (!batch && next[0]) {
      setItem(next[0].item);
      setQuantity(next[0].quantity);
    }
    setEntryError(
      "Balances refreshed. Confirm the updated quantities before posting.",
    );
    setReview(false);
  }
  const count = drafts.length;
  const purchaseTotal = drafts.reduce(
    (sum, draft) =>
      sum +
      (receiptPreview(
        draft.item,
        draft.quantity,
        draft.buyingPrice ?? "",
        draft.newSellingPrice ?? "",
      )?.receipt ?? BigInt(0)),
    BigInt(0),
  );
  const units = drafts.reduce(
    (sum, row) => sum + (Number(row.quantity) || 0),
    0,
  );
  const ready = count > 0 && drafts.every(valid) && !pending;
  const result = item && resulting({ item, quantity });
  const previewQuantity =
    quantity && /^\d{1,10}$/.test(quantity) ? Number(quantity) : null;
  return (
    <div className="space-y-4">
      {batch && (
        <dl className="grid gap-2 sm:grid-cols-3">
          {[
            {
              label: "Stock items",
              value: count.toLocaleString(),
              Icon: Boxes,
              tone: "bg-blue-500/10 text-blue-800 dark:text-blue-200",
            },
            {
              label: "Incoming units",
              value: units.toLocaleString(),
              Icon: Package,
              tone: "bg-emerald-500/10 text-emerald-800 dark:text-emerald-200",
            },
            {
              label: "Purchase cost",
              value: "LKR " + amountFromCents(purchaseTotal),
              Icon: BadgeDollarSign,
              tone: "bg-amber-500/10 text-amber-800 dark:text-amber-200",
            },
          ].map(({ label, value, Icon, tone }) => (
            <div
              key={label}
              className="flex min-h-18 min-w-0 items-center gap-2 rounded-xl border bg-card p-3"
            >
              <span
                className={`grid size-8 shrink-0 place-items-center rounded-lg ${tone}`}
              >
                <Icon className="size-4" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <dt className="text-xs text-muted-foreground">{label}</dt>
                <dd className="wrap-anywhere text-base font-semibold tabular-nums">
                  {value}
                </dd>
              </div>
            </div>
          ))}
        </dl>
      )}
      <div
        className={`grid items-start gap-4 ${batch ? "lg:grid-cols-[minmax(0,1fr)_minmax(0,1.35fr)]" : "lg:grid-cols-[minmax(0,1fr)_minmax(0,0.9fr)]"}`}
      >
        <form
          className={`space-y-4 rounded-xl border bg-card p-4 ${batch ? "lg:sticky lg:top-34" : ""}`}
          onSubmit={(event) => {
            event.preventDefault();
            addEntry();
          }}
        >
          <div className="border-b pb-2">
            {batch ? (
              <h2 className="text-sm font-semibold">Add stock item</h2>
            ) : (
              <SectionHeading
                title={adjustment ? "Adjustment details" : "Receipt details"}
                backHref={backHref}
                backLabel={
                  backHref === "/products"
                    ? "Products directory"
                    : "Product details"
                }
              />
            )}
          </div>
          <div ref={search}>
            {!item ? (
              <FormField label="Find stock item" htmlFor="inventory-search">
                <AppSearchSelect
                  id="inventory-search"
                  label="Find stock item"
                  value={null}
                  onChange={(option) => {
                    const selectedItem = option
                      ? stockOptions.current.get(option.value)
                      : undefined;
                    if (selectedItem) selected(selectedItem);
                  }}
                  searchPage={searchPage}
                  searchPlaceholder="Search products and brands"
                  placeholder="Browse or search eligible stock items"
                  emptyMessage="No eligible stock items found"
                />
              </FormField>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-muted/25 p-3 text-sm">
                <div className="flex min-w-0 items-start gap-2.5">
                  <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
                    <Package className="size-4" aria-hidden="true" />
                  </span>
                  <div className="min-w-0">
                    <p className="text-[11px] font-medium text-muted-foreground">
                      Selected inventory item
                    </p>
                    <strong className="block wrap-anywhere">
                      {item.productName}
                      {item.brandName ? ` Â· ${item.brandName}` : ""}
                    </strong>
                    <p className="text-xs text-muted-foreground">
                      {!item.stockInitialized && (
                        <>
                          Initialize physical stock in Product Details before
                          changing quantities.
                          <br />
                        </>
                      )}
                      LKR {item.price} Â· Low-stock threshold {item.threshold}
                      {!item.active && " Â· Inactive inventory"}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {item.buyingPrice
                        ? `Latest buying price: LKR ${item.buyingPrice}`
                        : item.buyingReference
                          ? `Buying reference: LKR ${item.buyingReference}`
                          : "Buying price not recorded"}
                    </p>
                  </div>
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  type="button"
                  onClick={() => setItem(undefined)}
                >
                  Change item
                </Button>
              </div>
            )}
          </div>
          {adjustment && (
            <div className="grid gap-2 sm:grid-cols-2">
              <FormField
                label="Direction"
                htmlFor="inventory-direction"
                required
              >
                <AppSelect
                  id="inventory-direction"
                  alignItemWithTrigger={false}
                  value={direction}
                  onValueChange={(next) => {
                    setDirection(next === "OUT" ? "OUT" : "IN");
                    setReason("");
                  }}
                  options={[
                    { value: "IN", label: "Increase stock" },
                    { value: "OUT", label: "Decrease stock" },
                  ]}
                />
              </FormField>
              <FormField label="Reason" htmlFor="inventory-reason" required>
                <AppSelect
                  id="inventory-reason"
                  alignItemWithTrigger={false}
                  value={reason}
                  onValueChange={setReason}
                  options={[
                    ...(direction === "OUT"
                      ? ["Damaged stock", "Missing stock"]
                      : []),
                    "Physical count correction",
                    "Incorrect previous entry",
                    "Other",
                  ].map((value) => ({ value, label: value }))}
                />
              </FormField>
            </div>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <FormField label="Business date" htmlFor="inventory-date" required>
              <AppDatePicker
                id="inventory-date"
                value={day}
                onChange={setDay}
                max={today}
                allowTyping
                disabled={drafts.length > 0}
              />
            </FormField>
            <FormField label="Reference" htmlFor="inventory-reference">
              <AppInput
                id="inventory-reference"
                value={reference}
                onChange={(event) => setReference(event.target.value)}
                maxLength={200}
                disabled={drafts.length > 0}
              />
            </FormField>
          </div>
          <FormField label="Quantity" htmlFor="stock-quantity" required>
            <AppInput
              ref={quantityInput}
              id="stock-quantity"
              inputMode="numeric"
              value={quantity}
              disabled={!item?.stockInitialized}
              onChange={(event) => setQuantity(event.target.value)}
            />
          </FormField>
          {item && adjustment && direction === "IN" && (
            <FormField
              label="Cost basis"
              htmlFor="inventory-cost-basis"
              required
            >
              <AppSelect
                id="inventory-cost-basis"
                placeholder="Choose a cost basis"
                value={correctionBasis ?? ""}
                onValueChange={(value) =>
                  setCorrectionBasis(value as Draft["correctionBasis"])
                }
                options={[
                  {
                    value: "AVERAGE",
                    label: "Current average",
                    disabled: !item.averageInventoryCost,
                  },
                  { value: "DECLARED", label: "Declared purchase cost" },
                  { value: "UNKNOWN", label: "Unknown cost" },
                ]}
                required
              />
            </FormField>
          )}
          {item &&
            (!adjustment ||
              (direction === "IN" && correctionBasis === "DECLARED")) && (
              <FormField
                label="Buying price per unit"
                htmlFor="stock-buying-price"
                required
              >
                <AppInput
                  id="stock-buying-price"
                  inputMode="decimal"
                  required
                  value={buyingPrice}
                  onChange={(event) => setBuyingPrice(event.target.value)}
                />
              </FormField>
            )}
          {item && !adjustment && (
            <FormField
              label="New selling price (optional)"
              htmlFor="stock-selling-price"
            >
              <AppInput
                id="stock-selling-price"
                inputMode="decimal"
                placeholder="Keep existing price"
                value={newSellingPrice}
                onChange={(event) => setNewSellingPrice(event.target.value)}
              />
            </FormField>
          )}
          <FormField
            label={adjustment ? "Notes (required)" : "Notes"}
            htmlFor="inventory-notes"
            required={adjustment}
          >
            <AppInput
              id="inventory-notes"
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
              maxLength={1000}
            />
          </FormField>
          {entryError && (
            <p role="alert" className="text-sm text-destructive">
              {entryError}
            </p>
          )}
          <Button
            type="submit"
            size="lg"
            className={
              !batch && !adjustment
                ? "bg-emerald-700 text-white hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-700"
                : undefined
            }
            disabled={
              !item ||
              (!adjustment && !item.inventoryCostKnown) ||
              pending ||
              (adjustment && (!reason || notes.trim().length < 5))
            }
          >
            {batch
              ? "Add to batch"
              : adjustment
                ? "Review adjustment"
                : "Review Stock In"}
          </Button>
        </form>
        {batch ? (
          <section className="flex min-w-0 flex-col overflow-hidden rounded-xl border bg-card lg:sticky lg:top-34 lg:max-h-[calc(100dvh-10rem)]">
            <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b p-3 sm:p-4">
              <div className="flex min-w-0 items-center gap-2.5">
                <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
                  <Boxes className="size-4" aria-hidden="true" />
                </span>
                <div>
                  <h2 className="text-sm font-semibold">
                    Unsaved stock entries
                  </h2>
                  <p className="text-xs text-muted-foreground">
                    {count} {count === 1 ? "item" : "items"} Â· {units}{" "}
                    {units === 1 ? "unit" : "units"}
                  </p>
                </div>
              </div>
              <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                <UnsavedChangesLink
                  href={backHref}
                  aria-label={
                    backHref === "/products"
                      ? "Products directory"
                      : "Product details"
                  }
                  className={buttonVariants({
                    size: "default",
                    variant: "outline",
                  })}
                >
                  <ArrowLeft aria-hidden="true" />
                  Back
                </UnsavedChangesLink>
                <Button
                  size="default"
                  className="bg-emerald-700 text-white hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-700"
                  disabled={!ready}
                  onClick={() => setReview(true)}
                >
                  <CircleCheck aria-hidden="true" />
                  Review Batch
                </Button>
              </div>
            </header>
            {count ? (
              <div className="min-h-0 flex-1 overflow-auto overscroll-contain">
                <table className="w-full text-left">
                  <thead className="sticky top-0 z-10 bg-muted text-[11px]">
                    <tr>
                      <th>Item</th>
                      <th>Current quantity</th>
                      <th>Incoming</th>
                      <th>Resulting quantity</th>
                      <th>Cost and selling price</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {drafts.map((draft, index) => (
                      <tr
                        className="border-t"
                        key={draft.item.id ?? draft.item.productId}
                      >
                        <td className="min-w-40 font-medium">
                          {draft.item.productName}
                          {draft.item.brandName ? (
                            <span className="block text-xs font-normal text-muted-foreground">
                              {draft.item.brandName}
                            </span>
                          ) : null}
                        </td>
                        <td className="tabular-nums">
                          {draft.item.stock.toLocaleString()}
                        </td>
                        <td>
                          <AppInput
                            aria-label={
                              "Quantity for " +
                              draft.item.productName +
                              (draft.item.brandName
                                ? " " + draft.item.brandName
                                : "")
                            }
                            className="w-20"
                            value={draft.quantity}
                            onChange={(event) =>
                              setDrafts((rows) =>
                                rows.map((row, position) =>
                                  position === index
                                    ? { ...row, quantity: event.target.value }
                                    : row,
                                ),
                              )
                            }
                          />
                        </td>
                        <td className="font-semibold tabular-nums">
                          {resulting(draft).toLocaleString()}
                        </td>
                        <td>
                          <div className="grid min-w-48 grid-cols-2 gap-1 py-1">
                            <AppInput
                              aria-label={`Buying price for ${draft.item.productName} ${draft.item.brandName ?? ""}`.trim()}
                              className="h-7"
                              inputMode="decimal"
                              value={draft.buyingPrice ?? ""}
                              onChange={(event) => {
                                const buyingPrice = event.target.value;
                                setDrafts((rows) =>
                                  rows.map((row) =>
                                    row === draft
                                      ? { ...row, buyingPrice }
                                      : row,
                                  ),
                                );
                              }}
                            />
                            <AppInput
                              aria-label={`New selling price for ${draft.item.productName} ${draft.item.brandName ?? ""}`.trim()}
                              className="h-7"
                              placeholder="Keep price"
                              inputMode="decimal"
                              value={draft.newSellingPrice ?? ""}
                              onChange={(event) => {
                                const newSellingPrice = event.target.value;
                                setDrafts((rows) =>
                                  rows.map((row) =>
                                    row === draft
                                      ? { ...row, newSellingPrice }
                                      : row,
                                  ),
                                );
                              }}
                            />
                            <div className="col-span-2">
                              <BatchReceiptCost draft={draft} />
                            </div>
                          </div>
                        </td>
                        <td>
                          <Button
                            size="sm"
                            variant="ghost"
                            aria-label={`Remove ${draft.item.productName}${draft.item.brandName ? ` ${draft.item.brandName}` : ""} from batch`}
                            className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                            onClick={() =>
                              setDrafts((rows) =>
                                rows.filter(
                                  (_, position) => position !== index,
                                ),
                              )
                            }
                          >
                            <Trash2 aria-hidden="true" />
                            Remove
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="grid min-h-36 place-content-center gap-1 p-4 text-center">
                <PackagePlus
                  className="mx-auto size-6 text-muted-foreground"
                  aria-hidden="true"
                />
                <p className="text-sm font-medium">No stock items added</p>
                <p className="text-xs text-muted-foreground">
                  Search for an inventory item and add its received quantity.
                </p>
              </div>
            )}
          </section>
        ) : (
          <section className="min-w-0 space-y-3 rounded-xl border bg-card p-4 lg:sticky lg:top-21">
            <h2 className="text-sm font-semibold">
              {adjustment ? "Adjustment preview" : "Stock In preview"}
            </h2>
            <dl className="grid gap-2 sm:grid-cols-3">
              {[
                [
                  "Current quantity",
                  item
                    ? item.stockInitialized
                      ? item.stock
                      : "Not recorded"
                    : "-",
                ],
                [
                  adjustment
                    ? direction === "OUT"
                      ? "Decrease"
                      : "Increase"
                    : "Incoming",
                  previewQuantity === null
                    ? "-"
                    : `${direction === "OUT" ? "âˆ’" : "+"}${previewQuantity.toLocaleString()}`,
                ],
                [
                  "Resulting quantity",
                  previewQuantity !== null &&
                  item?.stockInitialized &&
                  typeof result === "number" &&
                  result >= 0 &&
                  result <= 2147483647
                    ? result.toLocaleString()
                    : "-",
                ],
              ].map(([label, value], index) => (
                <div
                  key={label}
                  className={`min-w-0 rounded-lg border p-3 ${index === 2 ? "border-primary/20 bg-primary/10" : index === 1 ? (adjustment && direction === "OUT" ? "border-destructive/20 bg-destructive/5" : "border-emerald-500/20 bg-emerald-500/5") : "bg-muted/45"}`}
                >
                  <dt className="text-xs text-muted-foreground">{label}</dt>
                  <dd className="mt-1 wrap-anywhere text-base font-semibold tracking-tight tabular-nums">
                    {value}
                  </dd>
                </div>
              ))}
            </dl>
            {item && !adjustment && (
              <ReceiptCostPreview
                item={item}
                quantity={quantity}
                buyingPrice={buyingPrice}
                newSellingPrice={newSellingPrice}
              />
            )}
            {item && adjustment && direction === "IN" && correctionBasis && (
              <p className="rounded-lg border bg-muted/30 p-3 text-xs text-muted-foreground">
                Cost basis:{" "}
                <strong className="text-foreground">
                  {correctionBasis === "AVERAGE"
                    ? "Current average"
                    : correctionBasis === "DECLARED"
                      ? `Declared purchase cost Â· LKR ${buyingPrice || "-"} per unit`
                      : "Unknown cost"}
                </strong>
              </p>
            )}
            {item &&
              previewQuantity !== null &&
              typeof result === "number" &&
              result <= item.threshold && (
                <p
                  className={`flex items-start gap-2 text-xs ${result < 0 ? "text-destructive" : "text-amber-800 dark:text-amber-300"}`}
                >
                  <CircleAlert className="size-4 shrink-0" aria-hidden="true" />
                  {result < 0
                    ? "The decrease exceeds the units on hand."
                    : result === 0
                      ? "This change leaves no units on hand."
                      : "The resulting stock is at or below its low-stock threshold."}
                </p>
              )}
            {!item && (
              <p className="text-xs text-muted-foreground">
                Select an item to preview the resulting stock.
              </p>
            )}
          </section>
        )}
      </div>
      {review && drafts.length > 0 && (
        <ConfirmationDialog
          open
          compact
          tone={adjustment && direction === "OUT" ? "destructive" : "neutral"}
          title={
            adjustment
              ? "Confirm stock adjustment"
              : batch
                ? "Confirm batch stock receipt"
                : "Confirm Stock In"
          }
          description={`${drafts.length} ${drafts.length === 1 ? "inventory item" : "inventory items"} Â· Business date ${day}. ${batch ? "All entries post together." : "Review the quantity and cost effect before posting."}`}
          confirmLabel="Post stock"
          pending={pending}
          confirmDisabled={!drafts.every(valid)}
          onCancel={() => {
            setReview(false);
            if (!batch) setDrafts([]);
          }}
          onConfirm={post}
        >
          <div className="space-y-2">
            {drafts.map((draft) => (
              <section
                key={draft.item.id ?? draft.item.productId}
                className="space-y-2 rounded-lg border bg-card p-3"
              >
                <h3 className="text-sm font-semibold">
                  {draft.item.productName}
                  {draft.item.brandName ? ` Â· ${draft.item.brandName}` : ""}
                </h3>
                <dl className="grid grid-cols-3 gap-2 text-xs tabular-nums">
                  <div>
                    <dt className="text-muted-foreground">Current</dt>
                    <dd className="mt-0.5 font-semibold">
                      {draft.item.stockInitialized
                        ? draft.item.stock.toLocaleString()
                        : "Not recorded"}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">
                      {adjustment
                        ? direction === "OUT"
                          ? "Decrease"
                          : "Increase"
                        : "Incoming"}
                    </dt>
                    <dd
                      className={`mt-0.5 font-semibold ${adjustment && direction === "OUT" ? "text-destructive" : "text-emerald-800 dark:text-emerald-300"}`}
                    >
                      {adjustment && direction === "OUT" ? "âˆ’" : "+"}
                      {/^\d{1,10}$/.test(draft.quantity)
                        ? Number(draft.quantity).toLocaleString()
                        : draft.quantity || "-"}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Resulting</dt>
                    <dd className="mt-0.5 font-semibold">
                      {Number.isFinite(resulting(draft))
                        ? resulting(draft).toLocaleString()
                        : "-"}
                    </dd>
                  </div>
                </dl>
                {!adjustment && (
                  <ReceiptCostPreview
                    item={draft.item}
                    quantity={draft.quantity}
                    buyingPrice={draft.buyingPrice ?? ""}
                    newSellingPrice={draft.newSellingPrice ?? ""}
                  />
                )}
                {adjustment && direction === "IN" && (
                  <p className="text-xs text-muted-foreground">
                    Cost basis:{" "}
                    <strong className="text-foreground">
                      {draft.correctionBasis === "AVERAGE"
                        ? "Current average"
                        : draft.correctionBasis === "DECLARED"
                          ? `Declared cost Â· LKR ${draft.buyingPrice ?? "-"} per unit`
                          : "Unknown cost"}
                    </strong>
                  </p>
                )}
              </section>
            ))}
          </div>
          {!drafts.every(valid) && (
            <p role="alert" className="text-xs text-destructive">
              Correct the invalid quantity or cost details before posting.
            </p>
          )}
          {entryError && (
            <p role="alert" className="text-sm text-destructive">
              {entryError}
            </p>
          )}
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          {error.includes("Stock changed since review") && (
            <Button
              variant="outline"
              type="button"
              onClick={() => void refreshReview()}
            >
              Refresh reviewed balances
            </Button>
          )}
        </ConfirmationDialog>
      )}
    </div>
  );
}

export function InventoryImportForm({
  kind,
  today,
  headers,
  modal = false,
  onCancel,
  onPreviewReady,
}: {
  kind: InventoryImportKind;
  today: string;
  headers: string[];
  modal?: boolean;
  onCancel?: () => void;
  onPreviewReady?: (ready: boolean) => void;
}) {
  const [day, setDay] = useState(today);
  const [input, setInput] = useState<InventoryImport>();
  const [review, setReview] =
    useState<Awaited<ReturnType<typeof previewProductImport>>>();
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [result, setResult] = useState<{ id: string; result: InventoryResult }>();
  const [fileInfo, setFileInfo] = useState<{ name: string; size: number }>();
  const [errorsOnly, setErrorsOnly] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const key = useRef("");
  const busy = useRef(false);
  useUnsavedChanges(Boolean(input && !result), { onDiscard: clearUpload });
  function clearUpload() {
    setInput(undefined);
    setReview(undefined);
    setError("");
    setResult(undefined);
    setFileInfo(undefined);
    setErrorsOnly(false);
    key.current = "";
    onPreviewReady?.(false);
    if (fileInput.current) fileInput.current.value = "";
  }
  async function load(file: File) {
    if (busy.current) return;
    busy.current = true;
    clearUpload();
    setPending(true);
    setFileInfo({ name: file.name, size: file.size });
    try {
      const parsed = await parseInventoryWorkbook(file);
      if (
        parsed.headers.length !== headers.length &&
        !(
          kind === "PRODUCT_IMPORT" &&
          parsed.headers.length === headers.length - 1
        )
      )
        throw new Error(
          `Row 1 must contain exactly ${headers.length} columns from the Excel template. Keep the Inventory worksheet first.`,
        );
      const mismatch = parsed.headers.findIndex(
        (value, index) => value.toLowerCase() !== headers[index].toLowerCase(),
      );
      if (mismatch !== -1) {
        throw new Error(
          `Row 1, column ${mismatch + 1}: expected "${headers[mismatch]}". Keep the template headings in their original order.`,
        );
      }
      const candidate = {
        kind,
        filename: file.name,
        day,
        rows: parsed.rows.map((row) => ({
          row: row.rowNumber,
          values: row.values,
          formula: row.formulaColumns.length > 0,
        })),
      };
      checkInventoryPreviewSize(candidate);
      setInput(candidate);
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Cannot read the workbook.",
      );
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  async function validate() {
    if (!input || busy.current) return;
    busy.current = true;
    setPending(true);
    setError("");
    try {
      const nextReview = await previewProductImport({ ...input, day });
      setReview(nextReview);
      onPreviewReady?.(nextReview.success);
    } catch {
      setError(
        "The preview request did not complete. Reload this page, upload the workbook again, and retry. If it still fails, ask an administrator to check the server log.",
      );
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  async function post() {
    if (result || !input || !review?.success || busy.current) return;
    busy.current = true;
    setPending(true);
    setError("");
    try {
      const saved = await confirmProductImport(
        { ...input, day },
        review.token,
        (key.current ||= crypto.randomUUID()),
      );
      if (saved.success) {
        setResult({ id: saved.id, result: saved.result });
        setConfirm(false);
        notify.success("Inventory import completed");
      } else setError(saved.error);
    } catch {
      setError("Unable to confirm the result. Retry the same submission.");
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  const rows = review?.success ? review.rows : [];
  const blocking = rows.filter((row) => "error" in row).length;
  const stage = result ? 3 : confirm || rows.length ? 2 : input ? 1 : 0;
  const validRows = rows.length - blocking;
  const warningRows = rows.filter((row) => {
    if ("error" in row) return false;
    if ("belowCost" in row) return row.belowCost;
    return (
      "buyingPrice" in row &&
      "price" in row &&
      Boolean(row.buyingPrice) &&
      Number(row.price) < Number(row.buyingPrice)
    );
  }).length;
  if (modal && result) {
    const resultMetrics = kind === "STOCK_IMPORT"
      ? [
          { label: "Items", value: result.result.items },
          { label: "Received units", value: result.result.units },
          { label: "Rows imported", value: result.result.rows },
        ]
      : [
          { label: "Products", value: result.result.products },
          { label: "Variants", value: result.result.variants },
          { label: "Recorded units", value: result.result.units },
          { label: "Uninitialized items", value: result.result.deferred },
          { label: "Rows imported", value: result.result.rows },
        ];
    return (
      <div className="space-y-3">
        <ol aria-label="Import progress" className="grid grid-cols-2 gap-1.5 rounded-xl border bg-card p-1.5 sm:grid-cols-4">
          {["Upload", "Validate", "Review", "Complete"].map((step, index) => (
            <li key={step} aria-current={index === 3 ? "step" : undefined} className={`flex min-h-8 items-center gap-2 rounded-md px-2 py-1 text-xs font-medium ${index === 3 ? "bg-primary/10 text-primary" : "text-muted-foreground"}`}>
              <span className="grid size-5 shrink-0 place-items-center rounded-full border" aria-hidden="true">{index < 3 ? <Check className="size-3" /> : index + 1}</span>
              {step}
            </li>
          ))}
        </ol>
        <section className="space-y-3 rounded-xl border bg-card p-4 sm:p-5">
          <div className="flex items-start gap-3">
            <span className="grid size-10 shrink-0 place-items-center rounded-full bg-emerald-500/10 text-emerald-700 dark:text-emerald-300">
              <CircleCheck className="size-5" aria-hidden="true" />
            </span>
            <div>
              <h2 className="text-base font-semibold">Import completed</h2>
              <p className="mt-0.5 text-sm text-muted-foreground">The {kind === "STOCK_IMPORT" ? "stock receipt" : "product"} import was committed successfully.</p>
            </div>
          </div>
          <dl className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {resultMetrics.filter((metric): metric is { label: string; value: number } => metric.value !== undefined).map((metric) => (
              <div key={metric.label} className="rounded-lg border bg-background px-3 py-2">
                <dt className="text-xs text-muted-foreground">{metric.label}</dt>
                <dd className="mt-0.5 text-base font-semibold tabular-nums">{metric.value.toLocaleString("en-LK")}</dd>
              </div>
            ))}
          </dl>
          <p className="wrap-anywhere border-t pt-3 text-xs text-muted-foreground">Import reference: <span className="font-mono text-foreground">{result.id}</span></p>
          <div className="flex flex-wrap justify-end gap-2 border-t pt-3">
            <Button type="button" size="lg" variant="outline" onClick={clearUpload}>Import Another</Button>
            <Button type="button" size="lg" onClick={onCancel}>Done</Button>
          </div>
        </section>
      </div>
    );
  }
  return (
    <div className="mx-auto space-y-3">
      <ol
        aria-label="Import progress"
        className="grid grid-cols-2 gap-1.5 rounded-xl border bg-card p-1.5 sm:grid-cols-4"
      >
        {["Upload", "Validate", "Review", "Confirm"].map(
          (step, index) => (
            <li
              key={index}
              aria-current={index === stage ? "step" : undefined}
              className={`flex min-h-8 items-center gap-2 rounded-md px-2 py-1 text-xs font-medium ${index === stage ? "bg-primary/10 text-primary" : "text-muted-foreground"}`}
            >
              <span
                className="grid size-5 shrink-0 place-items-center rounded-full border"
                aria-hidden="true"
              >
                {index < stage ? <Check className="size-3" /> : index + 1}
              </span>
              {step}
            </li>
          ),
        )}
      </ol>
      <section className="space-y-3 rounded-xl border bg-card p-3 sm:p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-semibold">
              <FileSpreadsheet
                className="size-4 text-primary"
                aria-hidden="true"
              />
              Select workbook
            </h2>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {kind === "STOCK_IMPORT" ? "Stock receipt" : "Product"} workbook
              template. Keep the Inventory sheet first and preserve column
              order; formulas are unsupported.
            </p>
          </div>
          <Button
            render={
              <Link href={`/products/export?scope=template&kind=${kind}`} />
            }
            nativeButton={false}
            size="lg"
            variant="outline"
          >
            <ArrowDownToLine aria-hidden="true" />
            Download Excel template
          </Button>
        </div>
        <div
          className="flex flex-wrap items-center gap-3 rounded-lg border border-dashed bg-muted/20 p-3"
          onDragOver={(event) => {
            event.preventDefault();
            event.dataTransfer.dropEffect = pending ? "none" : "copy";
          }}
          onDrop={(event) => {
            event.preventDefault();
            if (!pending && event.dataTransfer.files[0])
              void load(event.dataTransfer.files[0]);
          }}
        >
          <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
            <CloudUpload className="size-5" aria-hidden="true" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="wrap-anywhere text-sm font-medium">
              {fileInfo?.name ?? "Drop an Excel workbook here"}
            </p>
            <p className="text-xs text-muted-foreground">
              {fileInfo
                ? `${Math.max(1, Math.round(fileInfo.size / 1024)).toLocaleString()} KB`
                : ".xlsx only · Up to 5 MB and 2,000 data rows"}
            </p>
          </div>
          <input
            ref={fileInput}
            aria-label="Excel workbook"
            type="file"
            className="hidden"
            accept=".xlsx"
            disabled={pending}
            onChange={(event) => {
              if (event.target.files?.[0]) void load(event.target.files[0]);
            }}
          />
          <Button
            type="button"
            size="lg"
            variant="outline"
            disabled={pending}
            onClick={() => fileInput.current?.click()}
          >
            {fileInfo ? "Replace file" : "Choose file"}
          </Button>
          {fileInfo && (
            <Button
              type="button"
              size="lg"
              variant="ghost"
              disabled={pending}
              onClick={clearUpload}
            >
              Remove file
            </Button>
          )}
        </div>
      </section>
      {(kind === "STOCK_IMPORT" || (input && !result)) && (
        <section className="space-y-3 rounded-xl border bg-card p-3 sm:p-4">
          <div>
            <h2 className="text-sm font-semibold">Validate workbook</h2>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Validate against current inventory rules before review.
            </p>
          </div>
          <div className="flex flex-wrap items-end gap-3">
            {kind === "STOCK_IMPORT" && (
              <FormField
                label="Receipt date"
                htmlFor="import-receipt-date"
                required
              >
                <AppDatePicker
                  id="import-receipt-date"
                  value={day}
                  max={today}
                  onChange={(value) => {
                    setDay(value);
                    setReview(undefined);
                  }}
                />
              </FormField>
            )}
            {input && !result && (
              !modal && (
                <Button
                  type="button"
                  size="lg"
                  onClick={validate}
                  disabled={pending}
                >
                  Validate &amp; preview
                </Button>
              )
            )}
          </div>
            {pending && (
            <p role="status" className="text-xs text-muted-foreground">
              Processing workbook…
            </p>
          )}
          {review && !review.success && (
            <p role="alert" className="text-sm text-destructive">
              {review.error}
            </p>
          )}
          {!confirm && error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
        </section>
      )}
      {rows.length > 0 && !result && (
        <section className="min-w-0 overflow-hidden rounded-xl border bg-card">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
            <div>
              <h2 className="text-sm font-semibold">Review results</h2>
              <p className="text-xs text-muted-foreground">
                Validated rows and any issues that need attention.
              </p>
              {rows.some((row) => !("error" in row)) &&
                (kind === "PRODUCT_IMPORT" ? (
                  <RegistrationValuation
                    rows={rows.flatMap((row) =>
                      "category" in row
                        ? [
                            {
                              brandId: row.brandId ?? "",
                              buyingPrice: row.buyingPrice,
                              price: row.price,
                              quantity: row.quantity,
                              threshold: row.threshold,
                            },
                          ]
                        : [],
                    )}
                  />
                ) : (
                  <p className="text-xs tabular-nums">
                    Purchase total: LKR{" "}
                    {amountFromCents(
                      rows.reduce(
                        (sum, row) =>
                          "purchaseTotal" in row
                            ? sum + (priceCents(row.purchaseTotal) ?? BigInt(0))
                            : sum,
                        BigInt(0),
                      ),
                    )}
                  </p>
                ))}
            </div>
            {blocking > 0 && (
              <label className="flex items-center gap-2 text-xs">
                <Checkbox
                  checked={errorsOnly}
                  onCheckedChange={setErrorsOnly}
                />
                Show errors only
              </label>
            )}
            {!modal && (
              <Button
                type="button"
                size="lg"
                disabled={pending || blocking > 0}
                onClick={() => setConfirm(true)}
              >
                Review and import
              </Button>
            )}
          </div>
          <dl className="grid gap-2 border-b px-4 py-3 sm:grid-cols-2 lg:grid-cols-4">
            {[
              {
                label: "Rows checked",
                value: rows.length,
                tone: "bg-blue-500/10 text-blue-800 dark:text-blue-200",
                Icon: FileSpreadsheet,
              },
              {
                label: "Ready to import",
                value: validRows,
                tone: "bg-emerald-500/10 text-emerald-800 dark:text-emerald-200",
                Icon: Check,
              },
              {
                label: "Rows with errors",
                value: blocking,
                tone: blocking
                  ? "bg-destructive/10 text-destructive"
                  : "bg-muted text-muted-foreground",
                Icon: CircleAlert,
              },
              {
                label: "Cost warnings",
                value: warningRows,
                tone: warningRows
                  ? "bg-amber-500/10 text-amber-800 dark:text-amber-200"
                  : "bg-muted text-muted-foreground",
                Icon: BadgeDollarSign,
              },
            ].map(({ label, value, tone, Icon }) => (
              <div
                key={label}
                className="flex min-h-16 items-center gap-2 rounded-lg border bg-card px-3 py-2"
              >
                <span
                  className={`grid size-8 shrink-0 place-items-center rounded-lg ${tone}`}
                >
                  <Icon className="size-4" aria-hidden="true" />
                </span>
                <div>
                  <dt className="text-xs text-muted-foreground">{label}</dt>
                  <dd className="text-base font-semibold tabular-nums">
                    {value.toLocaleString("en-LK")}
                  </dd>
                </div>
              </div>
            ))}
          </dl>
          <div className="max-h-[min(55vh,36rem)] overflow-auto">
            <table className="w-full text-left">
              <thead className="sticky top-0 z-10 bg-muted">
                <tr>
                  <th>Row</th>
                  <th>Product / brand</th>
                  <th>Review</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(
                  (row, index) =>
                    (!errorsOnly || "error" in row) && (
                      <tr
                        key={row.row}
                        className={`border-t ${"error" in row ? "bg-destructive/5" : ""}`}
                      >
                        <td>{row.row}</td>
                        <td>
                          {"error" in row
                            ? input?.rows[index]?.values
                                .slice(0, 2)
                                .filter(Boolean)
                                .join(" · ")
                            : [row.name, row.brand].filter(Boolean).join(" · ")}
                        </td>
                        <td>
                          {"error" in row ? (
                            <span className="flex items-start gap-1.5 text-destructive">
                              <CircleAlert
                                className="mt-0.5 size-3.5 shrink-0"
                                aria-hidden="true"
                              />
                              {row.error}
                            </span>
                          ) : "stock" in row ? (
                            `${row.stock} + ${row.quantity} = ${row.stock + Number(row.quantity)} · Purchase total LKR ${row.purchaseTotal} · Projected average LKR ${row.projectedAverage ?? "Unknown"}${row.belowCost ? " · Selling price below cost" : ""}`
                          ) : (
                            [
                              row.buyingPrice
                                ? `Buying LKR ${row.buyingPrice}`
                                : "Buying price not recorded",
                              `Selling LKR ${row.price}`,
                              row.salesCommission
                                ? `Commission LKR ${row.salesCommission}`
                                : "Commission not configured",
                              row.buyingPrice &&
                                Number(row.price) < Number(row.buyingPrice) &&
                                "Selling price below cost",
                              row.quantity === ""
                                ? "Stock not initialized"
                                : row.quantity === "0"
                                  ? "Confirmed zero stock"
                                  : `${row.quantity} opening units`,
                              row.createBrand && "New brand",
                              row.createCategory && "New category",
                            ]
                              .filter(Boolean)
                              .join(" · ")
                          )}
                        </td>
                      </tr>
                    ),
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}
      {result && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-card p-3">
          <p className="flex items-center gap-2 text-sm font-medium">
            <Check className="size-4 text-primary" aria-hidden="true" />
            Import committed
          </p>
          <Link
            className="text-sm font-medium text-primary hover:underline"
            href={"/products/import/history?id=" + result.id}
          >
            View committed import
          </Link>
        </div>
      )}
      {confirm && (
        <ConfirmationDialog
          open
          compact
          tone="neutral"
          title="Confirm inventory import"
          description="Validated rows will be checked again and committed together."
          confirmLabel="Confirm import"
          pending={pending}
          onCancel={() => setConfirm(false)}
          onConfirm={post}
        >
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <div className="space-y-2 text-sm">
            <div className="rounded-lg border bg-muted/20 p-3">
              <dl className="grid gap-2 sm:grid-cols-2">
                <div>
                  <dt className="text-xs text-muted-foreground">Import type</dt>
                  <dd className="font-medium">
                    {kind === "STOCK_IMPORT" ? "Stock receipts" : "Products"}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">Workbook</dt>
                  <dd className="wrap-anywhere font-medium">
                    {fileInfo?.name ?? input?.filename}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">
                    Validated rows
                  </dt>
                  <dd className="font-semibold tabular-nums">
                    {rows.length.toLocaleString("en-LK")}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">
                    Import effects
                  </dt>
                  <dd className="font-medium">
                    {kind === "STOCK_IMPORT"
                      ? `${rows.length.toLocaleString("en-LK")} stock receipt rows`
                      : `${new Set(rows.flatMap((row) => ("name" in row ? [row.name.toLowerCase()] : []))).size.toLocaleString("en-LK")} products across ${rows.length.toLocaleString("en-LK")} rows`}
                  </dd>
                </div>
              </dl>
              {kind === "STOCK_IMPORT" && (
                <p className="mt-2 text-xs text-muted-foreground">
                  Receipt date:{" "}
                  <span className="font-medium text-foreground">{day}</span>
                </p>
              )}
              {kind === "STOCK_IMPORT" && (
                <p className="mt-1 text-xs text-muted-foreground">
                  Purchase total:{" "}
                  <span className="font-semibold tabular-nums text-foreground">
                    LKR{" "}
                    {amountFromCents(
                      rows.reduce(
                        (sum, row) =>
                          "purchaseTotal" in row
                            ? sum + (priceCents(row.purchaseTotal) ?? BigInt(0))
                            : sum,
                        BigInt(0),
                      ),
                    )}
                  </span>
                </p>
              )}
            </div>
            {warningRows > 0 && (
              <p className="flex items-start gap-2 rounded-lg border border-amber-500/25 bg-amber-500/10 p-2.5 text-xs text-amber-900 dark:text-amber-200">
                <CircleAlert className="size-4 shrink-0" aria-hidden="true" />
                {warningRows.toLocaleString("en-LK")} validated row(s) have a
                selling price below recorded purchase cost. Review the row
                details before confirming.
              </p>
            )}
          </div>
        </ConfirmationDialog>
      )}
      {modal && (
        <footer className="sticky bottom-0 z-10 -mx-3 mt-3 flex shrink-0 flex-wrap items-center justify-end gap-2 border-t bg-background/95 px-3 py-3 backdrop-blur sm:-mx-4 sm:px-4">
          <Button
            type="button"
            size="lg"
            variant="outline"
            disabled={pending}
            onClick={onCancel}
          >
            Cancel
          </Button>
          {!confirm && input && rows.length === 0 && !result && (
            <Button type="button" size="lg" disabled={pending} onClick={validate}>
              {pending ? "Validating…" : "Validate & preview"}
            </Button>
          )}
          {!confirm && rows.length > 0 && !result && (
            <Button
              type="button"
              size="lg"
              disabled={pending || blocking > 0}
              onClick={() => setConfirm(true)}
            >
              Review and import
            </Button>
          )}
        </footer>
      )}
    </div>
  );
}

export function InventoryImportModal({
  kind,
  today,
  headers,
}: {
  kind: InventoryImportKind;
  today: string;
  headers: string[];
}) {
  const router = useRouter();
  const { requestNavigation } = useUnsavedChangesGuard();
  const [wide, setWide] = useState(false);
  const title = kind === "STOCK_IMPORT" ? "Import Stock Receipts" : "Import Products";
  function close() {
    requestNavigation(() => router.back());
  }
  return (
    <Dialog.Root open onOpenChange={(open) => { if (!open) close(); }}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-50 bg-black/55 backdrop-blur-[3px] data-closed:animate-out data-closed:fade-out-0 data-open:animate-in data-open:fade-in-0 motion-reduce:animate-none" />
        <Dialog.Viewport className="fixed inset-0 z-50 grid place-items-center overflow-y-auto p-3 sm:p-6">
          <Dialog.Popup className={`flex max-h-[calc(100dvh-1.5rem)] w-full flex-col overflow-hidden rounded-xl border border-border bg-background shadow-2xl outline-none data-closed:animate-out data-closed:zoom-out-95 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 motion-reduce:animate-none ${wide ? "max-w-5xl" : "max-w-2xl"}`}>
            <header className="flex shrink-0 items-center justify-between gap-3 border-b px-4 py-3 sm:px-5">
              <div className="flex min-w-0 items-center gap-2.5">
                <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
                  <FileSpreadsheet className="size-5" aria-hidden="true" />
                </span>
                <div className="min-w-0">
                  <Dialog.Title className="text-base font-semibold">{title}</Dialog.Title>
                  <Dialog.Description className="text-xs text-muted-foreground">
                    Upload, validate, and review the workbook before importing.
                  </Dialog.Description>
                </div>
              </div>
              <Button type="button" size="icon" variant="ghost" aria-label="Close import dialog" onClick={close}>
                <X aria-hidden="true" />
              </Button>
            </header>
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-3 sm:px-4">
              <InventoryImportForm
                kind={kind}
                today={today}
                headers={headers}
                modal
                onCancel={close}
                onPreviewReady={setWide}
              />
            </div>
          </Dialog.Popup>
        </Dialog.Viewport>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
