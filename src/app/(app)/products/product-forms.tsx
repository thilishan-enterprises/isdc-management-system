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
  Archive,
  Ellipsis,
  Pencil,
  RotateCcw,
  X,
  ArrowDownToLine,
  ArrowRight,
  Boxes,
  Check,
  CircleAlert,
  CloudUpload,
  FileSpreadsheet,
  Package,
  Plus,
  Trash2,
  Layers3,
} from "lucide-react";
import { Button } from "@/components/ui/button";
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
import {
  DataTableToolbar,
  type DataTableFilter,
} from "@/components/common/data-table-toolbar";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  saveInventory,
  searchInventory,
  searchProductOptions,
  searchProductsForBrandVariant,
  previewProductImport,
  confirmProductImport,
  refreshStockReview,
} from "./actions";
import type { StockItem, VariantInput } from "@/lib/product-inventory";
import type {
  InventoryImport,
  InventoryImportKind,
} from "@/lib/product-import";
import { checkInventoryPreviewSize, parseInventoryWorkbook } from "@/lib/inventory-workbook";

type Command = Parameters<typeof saveInventory>[0];
type CommandBody<T = Command> = T extends Command ? Omit<T, "key"> : never;
type Choice = { id: string; name: string };

function useInventorySave() {
  const router = useRouter();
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
      router.refresh();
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
  filters,
}: {
  children: ReactNode;
  toolbar: ReactNode;
  trailing: ReactNode;
  filters: DataTableFilter[];
}) {
  const [visible, setVisible] = useState(true);
  return (
    <>
      <DataTableToolbar
        standalone
        searchPlaceholder="Product, brand, category or ID"
        filters={filters}
        actions={
          <>
            {toolbar}
            <div className="ml-auto flex shrink-0 items-center gap-1.5">
              {trailing}
              <PageStatsToolbarToggle
                visible={visible}
                onVisibleChange={setVisible}
              />
            </div>
          </>
        }
      />
      {visible && (
        <div className="[&>section>div]:grid-cols-2 xl:[&>section>div]:grid-cols-4">
          <PageStats showToggle={false} visible={visible}>
            {children}
          </PageStats>
        </div>
      )}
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
  Boolean(variant.brandId || variant.price || variant.buyingPrice || variant.salesCommission || variant.quantity || variant.threshold !== "0");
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
    <div className="grid items-end gap-3 sm:grid-cols-2 xl:grid-cols-3">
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
              field === "price" || field === "buyingPrice" || field === "salesCommission"
                ? "decimal"
                : "numeric"
            }
            value={row[field] ?? ""}
            onChange={(event) =>
              onChange({ ...row, [field]: event.target.value })
            }
            required={field === "price"}
            placeholder={field === "quantity" || field === "buyingPrice" ? "Not recorded" : undefined}
          />
          {field === "buyingPrice" && <p className="text-xs text-muted-foreground">Leave blank if the buying price is not available.</p>}
          {field === "salesCommission" && <p className="text-xs text-muted-foreground">Leave blank if unknown. Enter 0 for no commission.</p>}
          {field === "quantity" && <p className="text-xs text-muted-foreground">Leave blank if the actual stock quantity is not available.</p>}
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
export function ProductEditor({
  initial,
  initialBrand,
  initialVariants = [],
  backHref,
  backLabel,
}: {
  initial?: { id: string; name: string; version: string; category?: Choice };
  initialBrand?: Choice;
  initialVariants?: { id: string; version: string; brandId: string; brand: Choice; canReassign: boolean }[];
  backHref?: string;
  backLabel?: string;
}) {
  const formId = useId();
  const [name, setName] = useState(initial?.name ?? "");
  const [categoryId, setCategory] = useState(initial?.category?.id ?? "");
  const [categoryName, setCategoryName] = useState(
    initial?.category?.name ?? "",
  );
  const [brandAssignments, setBrandAssignments] = useState(initialVariants);
  const [brandReason, setBrandReason] = useState("");
  const hasBrandChanges = brandAssignments.some(row => row.brandId !== initialVariants.find(original => original.id === row.id)?.brandId);
  const [branded, setBranded] = useState(Boolean(initialBrand));
  const [unbranded, setUnbranded] = useState(blankVariant);
  const [variants, setVariants] = useState<
    { key: number; value: VariantInput; brand?: Choice }[]
  >([{ key: 0, value: initialBrand ? { ...blankVariant(), brandId: initialBrand.id } : blankVariant(), brand: initialBrand }]);
  const nextRow = useRef(1);
  const router = useRouter();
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
    setVariants([{ key: 0, value: initialBrand ? { ...blankVariant(), brandId: initialBrand.id } : blankVariant(), brand: initialBrand }]);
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
      className="mx-auto"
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
                variantChanges: brandAssignments.flatMap(row => row.brandId !== initialVariants.find(original => original.id === row.id)?.brandId
                  ? [{ variantId: row.id, version: row.version, brandId: row.brandId }] : []),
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
          router.push(
            backHref ?? "/products/" + result.productId,
          );
        }
      }}
    >
      <fieldset
        disabled={pending}
        className="grid min-w-0 items-start gap-3 lg:grid-cols-[minmax(0,1fr)_16rem]"
      >
        <div className="min-w-0 space-y-3">
          <section className="space-y-3 rounded-xl border bg-card p-4">
            <SectionHeading
              title="Product information"
              backHref={
                backHref ?? (initial ? "/products/" + initial.id : "/products")
              }
              backLabel={backLabel ?? (initial ? "Product details" : "Products directory")}
            />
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
            {initial && <section className="space-y-3 rounded-lg border bg-muted/15 p-3">
              <div><h3 className="text-sm font-semibold">{initialVariants.length > 1 ? "Associated Brands" : initialVariants.length === 1 ? "Brand" : "Product structure"}</h3>
                <p className="mt-0.5 text-xs text-muted-foreground">{initialVariants.length ? "Each brand identifies a separate inventory variant." : "This product currently has one unbranded inventory item."}</p></div>
              {!initialVariants.length ? <div className="rounded-md bg-background px-3 py-2 text-sm font-medium">Unbranded
                <p className="mt-1 text-xs font-normal text-muted-foreground">This product remains unbranded. Products with existing stock or history are not converted into variants.</p>
              </div> : <div className="max-h-72 space-y-3 overflow-y-auto pr-1">{brandAssignments.map((row, index) => <div key={row.id} className="grid gap-2 rounded-md border bg-background p-3 sm:grid-cols-[minmax(0,1fr)_minmax(13rem,1fr)] sm:items-end">
                <div className="min-w-0"><p className="text-xs font-medium text-muted-foreground">{initialVariants.length > 1 ? `Variant ${index + 1}` : "Assigned brand"}</p><p className="truncate text-sm font-semibold">{row.brand.name}</p></div>
                <FormField label={initialVariants.length > 1 ? `Brand for ${row.brand.name}` : "Brand"} htmlFor={`${formId}-brand-${row.id}`}>
                  <OptionSearch kind="brand" id={`${formId}-brand-${row.id}`} value={row.brandId} initial={row.brand}
                    disabled={!row.canReassign} unavailable={brandAssignments.filter(other => other.id !== row.id).map(other => other.brandId)}
                    onSelection={choice => { if (choice) setBrandAssignments(current => current.map(other => other.id === row.id ? { ...other, brand: choice } : other)); }}
                    onChange={brandId => setBrandAssignments(current => current.map(other => other.id === row.id ? { ...other, brandId } : other))} />
                </FormField>
                {!row.canReassign && <p className="text-xs text-muted-foreground sm:col-span-2">This variant has stock or operational history, so its brand identity is locked. Add another brand variant separately.</p>}
              </div>)}</div>}
              {initialVariants.length > 0 && <AddInventoryBrand productId={initial.id} productName={initial.name} />}
              {hasBrandChanges && <FormField label="Reason for brand reassignment" htmlFor={formId + "-brand-reason"} required>
                <AppInput id={formId + "-brand-reason"} value={brandReason} minLength={5} maxLength={1000} placeholder="Explain the brand correction" onChange={event => setBrandReason(event.target.value)} required />
              </FormField>}
            </section>}
            <Link
              href="/products/categories"
              target="_blank"
              className="inline-flex text-xs font-medium text-primary hover:underline"
            >
              Manage categories in a new tab
            </Link>
          </section>
          {!initial && (
            <>
              <section className="space-y-2 rounded-xl border bg-card p-4">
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
              <section className="space-y-3 rounded-xl border bg-card p-4">
                <h2 className="text-sm font-semibold">
                  Pricing &amp; inventory
                </h2>
                {selectedRows.map(({ key, value, brand }) => (
                  <div
                    key={key}
                    className={`grid min-w-0 items-end gap-2 rounded-lg border bg-muted/15 p-3 ${branded && variants.length > 1 ? "xl:grid-cols-[minmax(0,1fr)_auto]" : ""}`}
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
                      className="text-sm text-primary underline"
                    >
                      Manage brands in a new tab
                    </Link>
                  </div>
                )}
              </section>
            </>
          )}
        </div>
        <aside className="min-w-0 space-y-3 rounded-xl border bg-card p-4 lg:sticky lg:top-21">
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <Package className="size-4 text-primary" aria-hidden="true" />
            {initial ? "Edit summary" : "Registration summary"}
          </h2>
          <dl className="space-y-2 rounded-lg bg-muted/45 p-3 text-xs">
            <div>
              <dt className="text-muted-foreground">Product</dt>
              <dd className="wrap-anywhere font-medium">
                {name.trim() || "â€”"}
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
                  <dt className="text-muted-foreground">Recorded opening units</dt>
                  <dd className="font-semibold tabular-nums">
                    {selectedRows.every(row => !row.value.quantity) ? "Not recorded" : selectedRows
                      .reduce(
                        (sum, row) =>
                          sum +
                          (/^\d{1,10}$/.test(row.value.quantity)
                            ? Number(row.value.quantity)
                            : 0),
                        0,
                      )
                      .toLocaleString()}
                    {selectedRows.some(row => row.value.quantity) && selectedRows.some(row => !row.value.quantity) && " (partial)"}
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
            disabled={pending || (branded && variants.some((row) => !row.value.brandId)) || (hasBrandChanges && brandReason.trim().length < 5)}
          >
            {pending
              ? "Savingâ€¦"
              : initial
                ? "Save product details"
                : "Register product"}
          </Button>
        </aside>
      </fieldset>
    </form>
  );
}
export function CatalogRegistration({ kind }: { kind: "BRAND" | "CATEGORY" }) {
  const [open, setOpen] = useState(false);
  const label = kind === "BRAND" ? "Add Brand" : "Add Category";
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button type="button" size="sm">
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
}) {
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
      {!lifecycleOnly && (
        <AppInput
          aria-label={label + " name"}
          placeholder={label + " name"}
          value={name}
          onChange={(event) => setName(event.target.value)}
          required
          maxLength={150}
        />
      )}
      {initial && !lifecycleOnly && (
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
          size="sm"
          variant="outline"
          type="button"
          disabled={pending}
          className={
            contextual
              ? selectionActionClass +
                (initial?.active
                  ? " text-destructive hover:text-destructive"
                  : "")
              : undefined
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
        size="sm"
        className={
          contextual
            ? selectionActionClass +
              (product.isActive
                ? " text-destructive hover:text-destructive"
                : "")
            : undefined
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

export function InventoryItemActions({ item, today, brandCorrection, unavailableBrands }: {
  item: StockItem; today: string; brandCorrection: boolean; unavailableBrands: string[];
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
        <DropdownMenuContent align="end">
          <DropdownMenuItem onClick={() => setOperation("edit")}>
            <Pencil />
            {item.id ? "Edit variant" : "Edit stock item"}
          </DropdownMenuItem>
          {!item.stockInitialized && <DropdownMenuItem onClick={() => setInitializingStock(true)}>
            <Boxes />Initialize Stock
          </DropdownMenuItem>}
          {item.active && item.stockInitialized && (
            <DropdownMenuItem
              render={<UnsavedChangesLink href={"/products/stock?" + params} />}
            >
              <Package />
              Receive stock
            </DropdownMenuItem>
          )}
          {item.stockInitialized && <DropdownMenuItem
            render={
              <UnsavedChangesLink
                href={"/products/stock?mode=adjust&" + params}
              />
            }
          >
            <Boxes />
            Adjust stock
          </DropdownMenuItem>}
          {!item.inventoryCostKnown && item.stock > 0 && (
            <DropdownMenuItem onClick={() => setOperation("cost")}>
              <Check />
              {priceCents(item.knownInventoryCost)
                ? "Resolve inventory cost"
                : "Initialize inventory cost"}
            </DropdownMenuItem>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem
            variant={item.ownActive ? "destructive" : "default"}
            onClick={() => setOperation("status")}
          >
            {item.ownActive ? <Archive /> : <RotateCcw />}
            {item.ownActive ? "Deactivate" : "Reactivate"}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {initializingStock && <InitializeStockDialog item={item} today={today} onClose={() => {
        setInitializingStock(false);
        requestAnimationFrame(() => trigger.current?.focus());
      }} />}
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

function InitializeStockDialog({ item, today, onClose }: { item: StockItem; today: string; onClose: () => void }) {
  const [quantity, setQuantity] = useState("");
  const [unitCost, setUnitCost] = useState("");
  const [day, setDay] = useState(today);
  const [reason, setReason] = useState("");
  const [reference, setReference] = useState("");
  const { save, pending, error } = useInventorySave();
  const guard = useUnsavedChangesGuard();
  const dirty = Boolean(quantity || unitCost || reason || reference || day !== today);
  useUnsavedChanges(dirty && !pending, { onDiscard: onClose });
  return <ConfirmationDialog open title="Initialize Stock" compact tone="neutral"
    description="Enter the physical quantity currently on hand, including any returns already counted. Earlier sales will not be deducted again."
    confirmLabel="Initialize Stock" pending={pending}
    confirmDisabled={!/^\d{1,10}$/.test(quantity) || reason.trim().length < 5 || !day || (Number(quantity) === 0 && !!unitCost)}
    onCancel={() => { if (!pending) guard.requestNavigation(onClose); }}
    onConfirm={async () => {
      if (await save({ kind: "STOCK_INITIALIZATION", productId: item.productId, variantId: item.id, version: item.version,
        quantity, unitCost, day, reason, reference })) onClose();
    }}>
    <div className="grid gap-3 sm:grid-cols-2">
      <FormField label="Actual quantity" htmlFor="initial-stock-quantity" required>
        <AppInput id="initial-stock-quantity" inputMode="numeric" value={quantity} onChange={event => setQuantity(event.target.value)} />
      </FormField>
      <FormField label="Inventory cost per unit" htmlFor="initial-stock-cost">
        <AppInput id="initial-stock-cost" inputMode="decimal" placeholder="Not recorded" value={unitCost} onChange={event => setUnitCost(event.target.value)} />
      </FormField>
      <FormField label="Effective date" htmlFor="initial-stock-day" required>
        <AppDatePicker id="initial-stock-day" value={day} onChange={setDay} max={today} allowTyping />
      </FormField>
      <FormField label="Reference" htmlFor="initial-stock-reference">
        <AppInput id="initial-stock-reference" maxLength={200} value={reference} onChange={event => setReference(event.target.value)} />
      </FormField>
      <FormField label="Reason" htmlFor="initial-stock-reason" required>
        <AppInput id="initial-stock-reason" maxLength={1000} value={reason} onChange={event => setReason(event.target.value)} />
      </FormField>
    </div>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
  </ConfirmationDialog>;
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
  const changedBrand = operation === "edit" && brandId !== current.brandId && !!brandId;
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
                      {current.brandId && <div className="space-y-1 sm:col-span-2">
                        {brandCorrection ? <FormField label="Assigned Brand" htmlFor={formId + "-brand"}>
                          <OptionSearch kind="brand" label="Assigned Brand" id={formId + "-brand"} value={brandId}
                            initial={{ id: current.brandId, name: current.brandName }}
                            unavailable={unavailableBrands} onChange={setBrandId} onSelection={setChosenBrand} />
                        </FormField> : <>
                          <p className="text-xs">Assigned Brand <strong>{current.brandName}</strong></p>
                          <p className="text-xs text-muted-foreground">This variant has stock or operational history. Add a new variant and manage this one separately.</p>
                        </>}
                      </div>}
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
                  {changedBrand && <p className="text-xs">Assigned brand {current.brandName} â†’ {chosenBrand?.name}</p>}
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

function InventoryVariantRegistrationForm({ productId, productName, initialBrand, onCancel, onSaved }: {
  productId: string; productName: string; initialBrand?: Choice; onCancel: () => void; onSaved: () => void;
}) {
  const [row, setRow] = useState<VariantInput>(() => initialBrand ? { ...blankVariant(), brandId: initialBrand.id } : blankVariant());
  const { save, pending, error } = useInventorySave();
  const { requestNavigation } = useUnsavedChangesGuard();
  const dirty = Boolean(row.price || row.buyingPrice || row.quantity || row.salesCommission);
  useUnsavedChanges(dirty, { onDiscard: onCancel });
  return <form className="space-y-4" onSubmit={async event => {
    event.preventDefault();
    if (await save({ kind: "VARIANT", productId, value: row })) onSaved();
  }}>
    <div className="rounded-md bg-muted/50 px-3 py-2 text-sm"><span className="text-muted-foreground">Product · </span><strong>{productName}</strong><span className="mx-2 text-muted-foreground">|</span><span className="text-muted-foreground">Brand · </span><strong>{initialBrand?.name}</strong></div>
    <VariantFields row={row} index={-1} branded brand={initialBrand} brandDisabled={Boolean(initialBrand)} onChange={setRow} />
    <p className="text-xs text-muted-foreground">Leave opening stock or buying price blank when it is not known. A blank commission remains unknown.</p>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    <footer className="flex justify-end gap-2 border-t pt-3">
      <Button type="button" variant="outline" disabled={pending} onClick={() => requestNavigation(onCancel)}>Cancel</Button>
      <Button type="submit" disabled={pending || !row.brandId || !row.price}>{pending ? "Adding…" : "Add brand variant"}</Button>
    </footer>
  </form>;
}

export function AddInventoryBrand({ productId, initialBrand, productName = "this product", onSaved }: { productId: string; initialBrand?: Choice; productName?: string; onSaved?: () => void }) {
  const [open, setOpen] = useState(false);
  return <>
    <Button type="button" size="sm" variant="outline" onClick={() => setOpen(true)}><Plus aria-hidden="true" />Add Brand</Button>
    {open && <Dialog.Root open onOpenChange={value => { if (!value) setOpen(false); }}>
      <Dialog.Portal><Dialog.Backdrop className="fixed inset-0 z-50 bg-black/60 backdrop-blur-[2px]" />
        <Dialog.Viewport className="fixed inset-0 z-50 grid place-items-center overflow-y-auto p-3">
          <Dialog.Popup className="flex max-h-[calc(100dvh-1.5rem)] w-full max-w-3xl flex-col overflow-hidden rounded-xl border bg-background shadow-lg outline-none">
            <header className="flex items-start justify-between gap-3 border-b p-4"><div><Dialog.Title className="text-base font-semibold">Add brand variant</Dialog.Title><Dialog.Description className="mt-1 text-xs text-muted-foreground">Add a separate inventory identity to {productName}.</Dialog.Description></div><Button type="button" variant="ghost" size="icon" aria-label="Close dialog" onClick={() => setOpen(false)}><X aria-hidden="true" /></Button></header>
            <div className="min-h-0 overflow-y-auto p-4"><InventoryVariantRegistrationForm productId={productId} productName={productName} initialBrand={initialBrand} onCancel={() => setOpen(false)} onSaved={() => { setOpen(false); onSaved?.(); }} /></div>
          </Dialog.Popup>
        </Dialog.Viewport>
      </Dialog.Portal>
    </Dialog.Root>}
  </>;
}

export function AddProductForBrand({ brand, returnTo }: { brand: Choice; returnTo: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [choice, setChoice] = useState<"new" | "existing">("new");
  const [target, setTarget] = useState<Choice>();
  const [variantStep, setVariantStep] = useState(false);
  const search = useCallback(async (query: string) => query.trim().length < 2 ? [] :
    (await searchProductsForBrandVariant(brand.id, query)).map(product => ({ value: product.id, label: product.name })), [brand.id]);
  function close() { setOpen(false); setTarget(undefined); setVariantStep(false); setChoice("new"); }
  return <>
    <Button type="button" size="sm" onClick={() => setOpen(true)}><Plus aria-hidden="true" />Add Product</Button>
    {open && <Dialog.Root open onOpenChange={value => { if (!value) close(); }}>
      <Dialog.Portal><Dialog.Backdrop className="fixed inset-0 z-50 bg-black/60 backdrop-blur-[2px]" />
        <Dialog.Viewport className="fixed inset-0 z-50 grid place-items-center overflow-y-auto p-3">
          <Dialog.Popup className="flex max-h-[calc(100dvh-1.5rem)] w-full max-w-2xl flex-col overflow-hidden rounded-xl border bg-background shadow-lg outline-none">
            <header className="flex items-start justify-between gap-3 border-b p-4"><div><Dialog.Title className="text-base font-semibold">Add Product</Dialog.Title><Dialog.Description className="mt-1 text-sm text-muted-foreground">For brand <strong className="text-foreground">{brand.name}</strong></Dialog.Description></div><Button type="button" variant="ghost" size="icon" aria-label="Close dialog" onClick={close}><X aria-hidden="true" /></Button></header>
            {!variantStep ? <>
              <div className="min-h-0 space-y-4 overflow-y-auto p-4">
                <RadioGroup aria-label="Product registration type" value={choice} onValueChange={value => setChoice(value as "new" | "existing")} className="grid gap-3 sm:grid-cols-2">
                  {[{ value:"new", title:"New Product", description:"Register a new product under this brand." },{ value:"existing", title:"Existing Product", description:"Add this brand to an existing eligible product." }].map(option => <Radio.Root key={option.value} value={option.value} className="flex min-h-24 cursor-pointer items-start gap-3 rounded-lg border p-3 text-left outline-none data-checked:border-primary data-checked:bg-primary/5 focus-visible:ring-2 focus-visible:ring-ring"><span className="mt-0.5 grid size-4 shrink-0 place-items-center rounded-full border"><Radio.Indicator><span className="block size-2 rounded-full bg-primary" /></Radio.Indicator></span><span><span className="block text-sm font-semibold">{option.title}</span><span className="mt-1 block text-xs text-muted-foreground">{option.description}</span></span></Radio.Root>)}
                </RadioGroup>
                {choice === "existing" && <div className="space-y-2"><FormField label="Eligible product" htmlFor="brand-existing-product"><AppSearchSelect id="brand-existing-product" label="Eligible product" value={target ? { value:target.id,label:target.name } : null} placeholder="Search products" searchPlaceholder="Search products" search={search} onChange={option => setTarget(option ? { id:option.value,name:option.label } : undefined)} /></FormField><p className="text-xs text-muted-foreground">Active branded products without {brand.name} are listed. Unbranded products cannot be converted.</p></div>}
              </div>
              <footer className="flex justify-end gap-2 border-t p-4"><Button type="button" variant="outline" onClick={close}>Cancel</Button>{choice === "new" ? <Button type="button" onClick={() => { close(); router.push(`/products/new?brand=${encodeURIComponent(brand.id)}&returnTo=${encodeURIComponent(returnTo)}`); }}>Continue</Button> : <Button type="button" disabled={!target} onClick={() => setVariantStep(true)}>Continue</Button>}</footer>
            </> : <>
              <div className="min-h-0 overflow-y-auto p-4"><InventoryVariantRegistrationForm key={target?.id} productId={target!.id} productName={target!.name} initialBrand={brand} onCancel={() => setVariantStep(false)} onSaved={() => { close(); router.push(returnTo); }} /></div>
            </>}
          </Dialog.Popup>
        </Dialog.Viewport>
      </Dialog.Portal>
    </Dialog.Root>}
  </>;
}
function RegistrationValuation({ rows }: { rows: VariantInput[] }) {
  const amounts = rows.map((row) => {
    const buying = priceCents(row.buyingPrice ?? "");
    const selling = priceCents(row.price);
    const units = /^\d{1,10}$/.test(row.quantity) ? BigInt(row.quantity) : null;
    return { buying, selling, units };
  });
  if (!amounts.length || amounts.some(row => !row.selling)) return null;
  const completeCost = amounts.every(row => row.units === BigInt(0) || (row.units !== null && row.buying));
  const completeStock = amounts.every(row => row.units !== null);
  const cost = amounts.reduce((sum, row) => sum + (row.buying ?? BigInt(0)) * (row.units ?? BigInt(0)), BigInt(0));
  const price = amounts.reduce((sum, row) => sum + (row.selling ?? BigInt(0)) * (row.units ?? BigInt(0)), BigInt(0));
  return (
    <div className="space-y-1 text-xs tabular-nums">
      <p>Opening inventory cost: {completeCost ? "LKR " + amountFromCents(cost) : "Not fully recorded"}</p>
      <p>Potential sales value: {completeStock ? "LKR " + amountFromCents(price) : "Stock not fully recorded"}</p>
      {amounts.some(row => row.selling && row.buying && row.selling < row.buying) && (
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
  const [query, setQuery] = useState("");
  const [options, setOptions] = useState<StockItem[]>([]);
  const [day, setDay] = useState(today);
  const [reference, setReference] = useState("");
  const [notes, setNotes] = useState("");
  const [reason, setReason] = useState("");
  const [direction, setDirection] = useState<"IN" | "OUT">("IN");
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [review, setReview] = useState(false);
  const [entryError, setEntryError] = useState("");
  const [focusIndex, setFocusIndex] = useState(-1);
  const search = useRef<HTMLInputElement>(null);
  const quantityInput = useRef<HTMLInputElement>(null);
  const { save, pending, error } = useInventorySave();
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
        setQuery("");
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
  useEffect(() => {
    if (item) return;
    let live = true;
    const timer = setTimeout(
      () =>
        void searchInventory(query, adjustment)
          .then((items) => {
            if (live) setOptions(items);
          })
          .catch(() => {}),
      220,
    );
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [adjustment, item, query]);
  const selected = (entry: StockItem) => {
    setItem(entry);
    setBuyingPrice("");
    setNewSellingPrice("");
    setCorrectionBasis(undefined);
    setQuery("");
    setOptions([]);
    setFocusIndex(-1);
    requestAnimationFrame(() => quantityInput.current?.focus());
  };
  const resulting = (draft: Draft) =>
    draft.item.stock + (direction === "OUT" ? -1 : 1) * Number(draft.quantity);
  const validQuantity = (draft: Draft) =>
    draft.item.stockInitialized && /^\d{1,10}$/.test(draft.quantity) &&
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
      setEntryError("Initialize physical stock in Product Details before changing quantities.");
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
        search.current?.focus({ preventScroll: true }),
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
    <div className="space-y-3">
      {batch && (
        <div className="sticky top-18 z-20 flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-card px-3 py-2.5">
          <div className="flex items-center gap-2.5">
            <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
              <Boxes className="size-4" aria-hidden="true" />
            </span>
            <div>
              <h2 className="text-sm font-semibold">Batch Stock In</h2>
              <p className="text-xs text-muted-foreground tabular-nums">
                {count} {count === 1 ? "stock item" : "stock items"} Â· {units}{" "}
                {units === 1 ? "unit" : "units"}
              </p>
              {count > 0 && (
                <p className="text-xs tabular-nums">
                  Purchase total: LKR {amountFromCents(purchaseTotal)}
                </p>
              )}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <Button size="sm" disabled={!ready} onClick={() => setReview(true)}>
              Review batch
              <ArrowRight aria-hidden="true" />
            </Button>
            <SectionBack
              href={backHref}
              label={
                backHref === "/products"
                  ? "Products directory"
                  : "Product details"
              }
              compact
            />
          </div>
        </div>
      )}
      <div className="grid items-start gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.35fr)]">
        <form
          className={`space-y-3 rounded-xl border bg-card p-4 ${batch ? "lg:sticky lg:top-34" : ""}`}
          onSubmit={(event) => {
            event.preventDefault();
            addEntry();
          }}
        >
          <div className="border-b pb-2">
            {batch ? (
              <h2 className="text-sm font-semibold">Receipt details</h2>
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
            <label className="block text-sm">
              Reference{" "}
              <AppInput
                value={reference}
                onChange={(event) => setReference(event.target.value)}
                maxLength={200}
                disabled={drafts.length > 0}
              />
            </label>
          </div>
          <label className="block text-sm">
            Notes {adjustment && "(required)"}{" "}
            <AppInput
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
              maxLength={1000}
            />
          </label>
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
          {!item ? (
            <>
              <FormField label="Find stock item" htmlFor="inventory-search">
                <AppInput
                  id="inventory-search"
                  ref={search}
                  value={query}
                  onChange={(event) => {
                    setQuery(event.target.value);
                    setFocusIndex(-1);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "ArrowDown" && options.length) {
                      event.preventDefault();
                      setFocusIndex((index) =>
                        Math.min(index + 1, options.length - 1),
                      );
                    }
                    if (event.key === "ArrowUp" && options.length) {
                      event.preventDefault();
                      setFocusIndex((index) => Math.max(index - 1, 0));
                    }
                    if (event.key === "Enter") {
                      event.preventDefault();
                      if (options[focusIndex]) selected(options[focusIndex]);
                    }
                  }}
                />
              </FormField>
              {options.length > 0 && (
                <ul className="max-h-48 divide-y overflow-auto rounded-lg border">
                  {options.map((option, index) => (
                    <li key={option.id ?? option.productId}>
                      <Button
                        type="button"
                        variant={index === focusIndex ? "secondary" : "ghost"}
                        className="w-full justify-start"
                        onClick={() => selected(option)}
                      >
                        {option.productName}
                        {option.brandName && " Â· " + option.brandName} Â·{" "}
                        {option.stockInitialized ? `${option.stock} units` : "Stock not recorded"}
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted/25 p-2.5 text-sm">
              <div>
                <strong>
                  {item.productName} {item.brandName}
                </strong>
                <p className="text-xs text-muted-foreground">
                  {!item.stockInitialized && <>Initialize physical stock in Product Details before changing quantities.<br /></>}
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
            <label className="block text-sm">
              Cost basis
              <select
                className="block w-full rounded-md border bg-background p-2"
                required
                value={correctionBasis ?? ""}
                onChange={(event) =>
                  setCorrectionBasis(
                    event.target.value as Draft["correctionBasis"],
                  )
                }
              >
                <option value="">Choose a cost basis</option>
                <option value="AVERAGE" disabled={!item.averageInventoryCost}>
                  Current average
                </option>
                <option value="DECLARED">Declared purchase cost</option>
                <option value="UNKNOWN">Unknown cost</option>
              </select>
            </label>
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
          {entryError && (
            <p role="alert" className="text-sm text-destructive">
              {entryError}
            </p>
          )}
          <Button
            type="submit"
            disabled={
              !item ||
              (!adjustment && !item.inventoryCostKnown) ||
              pending ||
              (adjustment && (!reason || notes.trim().length < 5))
            }
          >
            {batch ? "Add to batch" : "Review stock change"}
          </Button>
        </form>
        {batch ? (
          <section className="min-w-0 rounded-xl border bg-card">
            <h2 className="border-b px-4 py-3 text-sm font-semibold">
              Batch preview
            </h2>
            {count ? (
              <div className="overflow-x-auto">
                <table className="w-full text-left">
                  <thead>
                    <tr>
                      <th>Item</th>
                      <th>Current</th>
                      <th>Quantity</th>
                      <th>Result</th>
                      <th>Buying / new selling price</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {drafts.map((draft, index) => (
                      <tr
                        className="border-t"
                        key={draft.item.id ?? draft.item.productId}
                      >
                        <td>
                          {draft.item.productName} {draft.item.brandName}
                        </td>
                        <td>{draft.item.stock}</td>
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
                        <td>{resulting(draft)}</td>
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
                            onClick={() =>
                              setDrafts((rows) =>
                                rows.filter(
                                  (_, position) => position !== index,
                                ),
                              )
                            }
                          >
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
                <Boxes
                  className="mx-auto size-5 text-muted-foreground"
                  aria-hidden="true"
                />
                <p className="text-sm font-medium">No stock items added</p>
                <p className="text-xs text-muted-foreground">
                  Search for an item and enter the quantity received.
                </p>
              </div>
            )}
          </section>
        ) : (
          <section className="min-w-0 space-y-3 rounded-xl border bg-card p-4 lg:sticky lg:top-21">
            <h2 className="text-sm font-semibold">Stock preview</h2>
            <dl className="grid grid-cols-3 gap-1.5">
              {[
                ["Current stock", item?.stock],
                [
                  adjustment
                    ? direction === "OUT"
                      ? "Subtract"
                      : "Increase"
                    : "Received",
                  previewQuantity,
                ],
                [
                  "Resulting stock",
                  previewQuantity !== null &&
                  typeof result === "number" &&
                  result >= 0 &&
                  result <= 2147483647
                    ? result
                    : null,
                ],
              ].map(([label, value], index) => (
                <div
                  key={label}
                  className={`rounded-lg p-2.5 ${index === 2 ? "bg-primary/10" : "bg-muted/55"}`}
                >
                  <dt className="text-xs text-muted-foreground">{label}</dt>
                  <dd className="mt-1 text-lg font-semibold tracking-tight tabular-nums">
                    {typeof value === "number" ? value.toLocaleString() : "â€”"}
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
            adjustment ? "Confirm stock adjustment" : "Confirm stock receipt"
          }
          description={`${drafts.length} stock items Â· ${day}. Changes post together.`}
          confirmLabel="Post stock"
          pending={pending}
          confirmDisabled={!drafts.every(valid)}
          onCancel={() => {
            setReview(false);
            if (!batch) setDrafts([]);
          }}
          onConfirm={post}
        >
          {!adjustment && drafts.length === 1 && (
            <ReceiptCostPreview
              item={drafts[0].item}
              quantity={drafts[0].quantity}
              buyingPrice={drafts[0].buyingPrice ?? ""}
              newSellingPrice={drafts[0].newSellingPrice ?? ""}
            />
          )}
          {drafts.length === 1 && (
            <p>
              Current {drafts[0].item.stock} Â· Result {resulting(drafts[0])}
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
}: {
  kind: InventoryImportKind;
  today: string;
  headers: string[];
}) {
  const [day, setDay] = useState(today);
  const [input, setInput] = useState<InventoryImport>();
  const [review, setReview] =
    useState<Awaited<ReturnType<typeof previewProductImport>>>();
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [result, setResult] = useState("");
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
    setResult("");
    setFileInfo(undefined);
    setErrorsOnly(false);
    key.current = "";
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
      if (parsed.headers.length !== headers.length &&
        !(kind === "PRODUCT_IMPORT" && parsed.headers.length === headers.length - 1))
        throw new Error(
          `Row 1 must contain exactly ${headers.length} columns from the Excel template. Keep the Inventory worksheet first.`,
        );
      const mismatch = parsed.headers.findIndex((value, index) =>
        value.toLowerCase() !== headers[index].toLowerCase(),
      );
      if (mismatch !== -1) {
        throw new Error(`Row 1, column ${mismatch + 1}: expected â€œ${headers[mismatch]}â€. Keep the template headings in their original order.`);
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
      setReview(await previewProductImport({ ...input, day }));
    } catch {
      setError("The preview request did not complete. Reload this page, upload the workbook again, and retry. If it still fails, ask an administrator to check the server log.");
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  async function post() {
    if (!input || !review?.success || busy.current) return;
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
        setResult(saved.id);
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
  const stage = result ? 3 : rows.length ? 2 : input ? 1 : 0;
  return (
    <div className="mx-auto space-y-3">
      <ol
        aria-label="Import progress"
        className="grid grid-cols-2 gap-2 rounded-xl border bg-card p-2 sm:grid-cols-4"
      >
        {["Upload", "Validate", "Review", result ? "Complete" : "Confirm"].map(
          (step, index) => (
            <li
              key={index}
              aria-current={index === stage ? "step" : undefined}
              className={`flex items-center gap-2 rounded-lg px-2 py-1.5 text-xs font-medium ${index === stage ? "bg-primary/10 text-primary" : "text-muted-foreground"}`}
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
      <section className="space-y-3 rounded-xl border bg-card p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <FileSpreadsheet
              className="size-4 text-primary"
              aria-hidden="true"
            />
            Excel workbook
          </h2>
          <Button
            render={
              <Link href={`/products/export?scope=template&kind=${kind}`} />
            }
            nativeButton={false}
            size="sm"
            variant="outline"
          >
            <ArrowDownToLine aria-hidden="true" />
            Download Excel template
          </Button>
        </div>
        <div
          className="flex flex-wrap items-center gap-3 rounded-lg border border-dashed bg-muted/20 p-3 sm:p-4"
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
                : ".xlsx only Â· Up to 5 MB and 2,000 data rows"}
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
            size="sm"
            variant="outline"
            disabled={pending}
            onClick={() => fileInput.current?.click()}
          >
            {fileInfo ? "Replace file" : "Choose file"}
          </Button>
          {fileInfo && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={pending}
              onClick={clearUpload}
            >
              Remove file
            </Button>
          )}
        </div>
        {(kind === "STOCK_IMPORT" || (input && !result)) && (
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
              <Button type="button" onClick={validate} disabled={pending}>
                Validate &amp; preview
              </Button>
            )}
          </div>
        )}
        {pending && (
          <p role="status" className="text-xs text-muted-foreground">
            Processing workbookâ€¦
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
      {rows.length > 0 && !result && (
        <section className="min-w-0 overflow-hidden rounded-xl border bg-card">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
            <div>
              <h2 className="text-sm font-semibold">Import preview</h2>
              <p className="text-xs text-muted-foreground">
                {rows.length} rows Â· {blocking} with errors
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
            <Button
              type="button"
              size="sm"
              disabled={pending || blocking > 0}
              onClick={() => setConfirm(true)}
            >
              Review and import
            </Button>
          </div>
          <div className="overflow-auto">
            <table className="w-full text-left">
              <thead>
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
                      <tr key={row.row} className="border-t">
                        <td>{row.row}</td>
                        <td>
                          {"error" in row
                            ? input?.rows[index]?.values
                                .slice(0, 2)
                                .filter(Boolean)
                                .join(" Â· ")
                            : [row.name, row.brand].filter(Boolean).join(" Â· ")}
                        </td>
                        <td>
                          {"error" in row ? (
                            <span className="text-destructive">
                              {row.error}
                            </span>
                          ) : "stock" in row ? (
                            `${row.stock} + ${row.quantity} = ${row.stock + Number(row.quantity)} ? Purchase total LKR ${row.purchaseTotal} ? Projected average LKR ${row.projectedAverage ?? "Unknown"}${row.belowCost ? " ? Selling price below cost" : ""}`
                          ) : (
                            [
                              row.buyingPrice ? `Buying LKR ${row.buyingPrice}` : "Buying price not recorded",
                              `Selling LKR ${row.price}`,
                              row.salesCommission ? `Commission LKR ${row.salesCommission}` : "Commission not configured",
                              row.buyingPrice && Number(row.price) < Number(row.buyingPrice) &&
                                "Selling price below cost",
                              row.quantity === "" ? "Stock not initialized" : row.quantity === "0" ? "Confirmed zero stock" : `${row.quantity} opening units`,
                              row.createBrand && "New brand",
                              row.createCategory && "New category",
                            ]
                              .filter(Boolean)
                              .join(" Â· ")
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
            href={"/products/import/history?id=" + result}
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
        </ConfirmationDialog>
      )}
    </div>
  );
}
