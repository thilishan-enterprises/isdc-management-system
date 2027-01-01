import { DirectoryContent } from "@/components/layout/page-workspace";
import { directoryReadPage, directoryWindow } from "@/lib/directory-pagination";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import Link from "next/link";
import {
  ArrowLeft,
  BadgeDollarSign,
  Boxes,
  CircleAlert,
  History,
  Layers3,
  Package,
  PackageCheck,
  PackageX,
  ReceiptText,
  Tags,
} from "lucide-react";
import { Prisma } from "@/generated/prisma/client";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover";
import { UnsavedChangesLink } from "@/components/common/unsaved-changes-guard";
import {
  ModuleNavigation,
  type ModuleDestination,
} from "@/components/common/module-navigation";
import { prisma } from "@/lib/prisma";
import {
  inventoryParam,
  inventoryMovementWhere,
  inventoryHref,
  inventoryStatus,
  inventoryDirectoryReturn,
  type InventoryParams,
} from "@/lib/inventory-views";
import {
  formatRecordedUnits,
  stockItems,
  stockProductSelect,
  unusedInventoryVariantIds,
} from "@/lib/product-inventory";
import { estimateGrossProfit, increaseCost } from "@/lib/inventory-cost";
import { collectionDay } from "@/lib/collection-money";
import {
  inventoryMoney,
  InventoryTable,
  InventoryToolbar,
  InventoryExport,
  InventoryState,
  inventoryFilter,
} from "../inventory-table";
import {
  AddInventoryBrand,
  AddProductForBrand,
  InventoryItemActions,
  ProductLifecycle,
  CatalogDeleteDialog,
  ProductEditDialog,
  type ProductEditorData,
  CatalogEditDialog,
  CatalogEditor,
  CatalogRegistration,
} from "../product-forms";
import { InventoryAdvancedFilters } from "../inventory-controls";
import { InventoryLoadingState } from "../inventory-loading-state";
import { CommissionEditor } from "../../sales/product-commissions/commission-editor";

type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<InventoryParams>;
};
const date = (value: Date) => value.toISOString().slice(0, 10);
const timestamp = (value: Date) =>
  value.toLocaleString("en-LK", {
    timeZone: "Asia/Colombo",
    dateStyle: "medium",
    timeStyle: "short",
  });
export default function InventoryDetails(props: Props) {
  return (
    <Suspense fallback={<InventoryLoadingState label="inventory records" />}>
      <Content {...props} />
    </Suspense>
  );
}
async function Content(props: Props) {
  const [{ id }, params] = await Promise.all([
    props.params,
    props.searchParams,
  ]);
  if (id === "brands" || id === "categories")
    return <Taxonomy brand={id === "brands"} params={params} />;
  if (id === "movements") return <MovementHistory params={params} />;
  const tab = inventoryParam(params, "tab");
  const [product, evidence] = await Promise.all([
    prisma.product.findUnique({
      where: { id },
      select: {
        ...stockProductSelect,
        openingBaseline: true,
        category: { select: { id: true, name: true } },
      },
    }),
    prisma.inventoryMovement.groupBy({
      by: ["type"],
      where: { productId: id, type: { in: ["SALE_ISSUE", "RETURN_RESTOCK"] } },
      _sum: { quantity: true },
    }),
  ]);
  if (!product) notFound();
  const correctable = product.productBrands.length
    ? await unusedInventoryVariantIds(prisma, id)
    : new Set<string>();
  const items = stockItems(product);
  const total = items.reduce((sum, item) => sum + item.stock, 0);
  const available = items
    .filter((item) => item.active)
    .reduce((sum, item) => sum + Math.max(0, item.stock), 0);
  const inventoryCost = items.reduce(
    (sum, item) => increaseCost(sum, item.knownInventoryCost),
    "0",
  );
  const incompleteValuation = items.some((item) => !item.inventoryCostKnown);
  const incompleteStock = items.some((item) => !item.stockInitialized);
  const stockSummary = (count: number) =>
    incompleteStock
      ? items.some((item) => item.stockInitialized)
        ? count.toLocaleString() + " recorded"
        : "Not recorded"
      : count;
  const path = "/products/" + id;
  const returnTo = inventoryDirectoryReturn(params);
  const detailParams = returnTo === "/products" ? {} : { returnTo };
  const variants = items.length !== 1 || items[0].id !== null;
  const eligibleItems = items.filter((item) => item.active);
  const stockHref =
    eligibleItems.length === 1
      ? "/products/stock?product=" +
        encodeURIComponent(id) +
        "&variant=" +
        encodeURIComponent(eligibleItems[0].id ?? "")
      : "/products/stock?product=" + encodeURIComponent(id);
  const editData: ProductEditorData = {
    initial: {
      id,
      name: product.name,
      version: product.updatedAt.toISOString(),
      category: product.category ?? undefined,
    },
    initialVariants: product.productBrands.map((variant) => ({
      id: variant.id,
      version: variant.updatedAt.toISOString(),
      brandId: variant.brand.id,
      brand: { id: variant.brand.id, name: variant.brand.name },
      canReassign: correctable.has(variant.id),
    })),
  };
  const detailTabs = [
    ["", "Inventory", Package],
    ["movements", "Stock Movements", Boxes],
    ["prices", "Price History", BadgeDollarSign],
    ["sales", "Historical Sales", ReceiptText],
    ["lifecycle", "Lifecycle History", History],
  ] as const;
  const detailDestinations: ModuleDestination[] = detailTabs.map(
    ([value, label, Icon]) => [
      inventoryHref(path, detailParams, { tab: value }),
      label,
      Icon,
    ],
  );
  const activeDetailTab = inventoryHref(path, detailParams, { tab });
  return (
    <DirectoryContent>
      <section className="overflow-hidden rounded-xl border bg-card">
        <div className="flex flex-wrap items-center justify-between gap-3 p-4">
          <div className="flex min-w-0 items-center gap-3">
            <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
              <Package className="size-5" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <h2 className="wrap-anywhere text-lg leading-6 font-semibold tracking-tight">
                {product.name}
              </h2>
              <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                {product.category?.name ?? "No category"} ·{" "}
                {variants ? items.length + " variants" : "Unbranded"}
                <InventoryState tone={product.isActive ? "good" : "neutral"}>
                  {product.isActive ? "Active" : "Inactive"}
                </InventoryState>
              </div>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <ProductEditDialog
              productId={id}
              productName={product.name}
              initial={editData}
            />
            <CatalogDeleteDialog
              kind="PRODUCT"
              id={id}
              initialName={product.name}
              returnHref={returnTo}
            />
            <ProductLifecycle
              key={`product-lifecycle-${id}-${product.updatedAt.toISOString()}`}
              product={{
                id,
                name: product.name,
                isActive: product.isActive,
                version: product.updatedAt.toISOString(),
                physical: total + (variants ? product.stockQuantity : 0),
              }}
            />
            {product.isActive && eligibleItems.length > 0 && (
              <UnsavedChangesLink
                href={stockHref}
                className={buttonVariants({ size: "default" })}
              >
                <Boxes aria-hidden="true" />
                Add Stock
              </UnsavedChangesLink>
            )}
            <UnsavedChangesLink
              href={returnTo}
              className={buttonVariants({ size: "default", variant: "outline" })}
            >
              <ArrowLeft aria-hidden="true" />
              Back to Products
            </UnsavedChangesLink>
          </div>
        </div>
        <dl className="grid gap-2 border-t bg-muted/10 p-3 sm:grid-cols-3">
          {[
            {
              label: "Available units",
              value: stockSummary(available),
              Icon: Boxes,
              tone: "bg-emerald-500/10 text-emerald-800 dark:text-emerald-300",
            },
            {
              label: "Unavailable units",
              value: stockSummary(
                total - available + (variants ? product.stockQuantity : 0),
              ),
              Icon: Package,
              tone: "bg-muted text-muted-foreground",
            },
            {
              label: "Stock alerts",
              value: items.filter(
                (item) =>
                  item.active &&
                  item.stockInitialized &&
                  item.stock <= item.threshold,
              ).length,
              Icon: CircleAlert,
              tone: "bg-amber-500/10 text-amber-800 dark:text-amber-300",
            },
          ].map(({ label, value, Icon, tone }) => (
            <div
              key={label}
              className="flex min-w-0 items-center gap-2 rounded-lg border bg-card p-3"
            >
              <span
                className={`grid size-8 shrink-0 place-items-center rounded-lg ${tone}`}
              >
                <Icon className="size-4" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <dt className="text-xs text-muted-foreground">{label}</dt>
                <dd className="text-lg leading-5 font-semibold tabular-nums">
                  {value.toLocaleString()}
                </dd>
              </div>
            </div>
          ))}
        </dl>
      </section>
      {evidence.length > 0 && (
        <p className="text-xs text-muted-foreground">
          {evidence
            .map(
              (row) =>
                `${row._sum.quantity} units ${row.type === "SALE_ISSUE" ? "sold" : "restored"} in the ledger`,
            )
            .join(" · ")}
        </p>
      )}
      {items.some((item) => item.stock < 0) && (
        <p role="status" className="text-sm text-destructive">
          A legacy balance is negative. Review the physical stock before
          correcting it.
        </p>
      )}
      {variants && (
        <p className="text-xs text-muted-foreground">
          {incompleteValuation
            ? "Known variant cost subtotal"
            : "Total variant inventory cost"}{" "}
          {items.every(
            (item) =>
              !item.inventoryCostKnown && Number(item.knownInventoryCost) === 0,
          )
            ? "Not recorded"
            : inventoryMoney(inventoryCost)}
          {incompleteValuation && " · Some inventory costs are incomplete."}
        </p>
      )}
      {variants && product.stockQuantity !== 0 && (
        <p role="status" className="text-sm text-amber-700 dark:text-amber-300">
          Legacy parent balance of {product.stockQuantity} is preserved
          separately. It is excluded from sellable stock.
        </p>
      )}
      {!variants && product.openingBaseline !== null && (
        <p className="text-xs text-muted-foreground">
          Legacy starting balance at inventory cutover ·{" "}
          {product.openingBaseline} units
        </p>
      )}
      <ModuleNavigation
        label="Product details"
        destinations={detailDestinations}
        active={activeDetailTab}
      />
      {tab === "movements" ? (
        <MovementHistory params={params} product={id} />
      ) : tab === "prices" ? (
        <Prices params={params} productId={id} />
      ) : tab === "sales" ? (
        <HistoricalSales productId={id} params={params} />
      ) : tab === "lifecycle" ? (
        <LifecycleHistory productId={id} params={params} />
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">
              {variants ? "Brand inventory" : "Stock on hand"}
            </h3>
            <div className="flex flex-wrap items-center gap-2">
              {variants && product.isActive && (
                <AddInventoryBrand productId={id} productName={product.name} />
              )}
              <InventoryExport params={params} scope="products" product={id} />
            </div>
          </div>
          <InventoryTable
            path={path}
            params={params}
            paginate={false}
            fillHeight
            columns={[
              { key: "item", header: "Stock item" },
              { key: "price", header: "Selling price", align: "right" },
              { key: "stock", header: "On hand", align: "right" },
              { key: "buying", header: "Latest buying price", align: "right" },
              { key: "average", header: "Average cost", align: "right" },
              { key: "value", header: "Inventory cost", align: "right" },
              { key: "profit", header: "Est. profit per unit", align: "right" },
              { key: "commission", header: "Commission / unit" },
              { key: "threshold", header: "Threshold", align: "right" },
              { key: "status", header: "Availability" },
              { key: "actions", header: "Actions" },
            ]}
            rows={items.map((item) => {
              const profit = estimateGrossProfit(item.price, {
                stockQuantity: item.stock,
                knownInventoryCost: item.knownInventoryCost,
                inventoryCostKnown: item.inventoryCostKnown,
              });
              return {
                id: item.id ?? id,
                cells: {
                  item: (
                    <>
                      {item.brandName ?? product.name}
                      {variants && item.baseline !== null && (
                        <span className="block text-xs text-muted-foreground">
                          Legacy starting balance · {item.baseline}
                        </span>
                      )}
                    </>
                  ),
                  price: inventoryMoney(item.price),
                  stock: item.stockInitialized ? item.stock : "Not recorded",
                  buying: item.buyingPrice ? (
                    inventoryMoney(item.buyingPrice)
                  ) : item.buyingReference ? (
                    <>
                      {inventoryMoney(item.buyingReference)}{" "}
                      <span className="text-muted-foreground">(reference)</span>
                    </>
                  ) : (
                    "Not recorded"
                  ),
                  average: item.averageInventoryCost
                    ? inventoryMoney(item.averageInventoryCost)
                    : "Not recorded",
                  value: item.inventoryCostKnown
                    ? inventoryMoney(item.knownInventoryCost)
                    : "Not fully known",
                  threshold: item.threshold,
                  profit: profit ? (
                    <>
                      {inventoryMoney(profit.perUnit)}
                      {profit.margin !== null && (
                        <span className="block text-xs text-muted-foreground">
                          {profit.margin}% margin
                        </span>
                      )}
                    </>
                  ) : (
                    "Not recorded"
                  ),
                  commission: (
                    <CommissionEditor
                      productId={id}
                      variantId={item.id ?? ""}
                      label={item.brandName ?? "Unbranded"}
                      value={item.salesCommission ?? ""}
                      version={item.version}
                    />
                  ),
                  status: item.active ? (
                    <InventoryState
                      tone={
                        !item.stockInitialized
                          ? "neutral"
                          : item.stock <= 0
                            ? "bad"
                            : item.stock <= item.threshold
                              ? "warning"
                              : "good"
                      }
                    >
                      {inventoryStatus(
                        item.stock,
                        item.threshold,
                        item.stockInitialized,
                      )}
                    </InventoryState>
                  ) : (
                    <InventoryState>Inactive</InventoryState>
                  ),
                  actions: (
                    <InventoryItemActions
                      item={item}
                      today={collectionDay()}
                      brandCorrection={!!item.id && correctable.has(item.id)}
                      unavailableBrands={items.flatMap((other) =>
                        other.id !== item.id && other.brandId
                          ? [other.brandId]
                          : [],
                      )}
                    />
                  ),
                },
              };
            })}
          />
        </>
      )}
    </DirectoryContent>
  );
}

async function Taxonomy({
  brand,
  params,
}: {
  brand: boolean;
  params: InventoryParams;
}) {
  const path = brand ? "/products/brands" : "/products/categories",
    q = inventoryParam(params, "q"),
    status = inventoryParam(params, "status");
  const scope = brand ? "brands" : "categories";
  const record = inventoryParam(params, "record");
  if (record)
    return (
      <TaxonomyDetails brand={brand} id={record} path={path} params={params} />
    );
  const where = {
    name: { contains: q, mode: "insensitive" as const },
    ...(status ? { isActive: status === "active" } : {}),
  };
  let window: ReturnType<typeof directoryWindow>;
  let entries: { id: string; name: string; isActive: boolean; products: number; units: string | null }[];
  if (brand) {
    const page = await directoryReadPage(
      params,
      prisma.brand.count({ where }),
      async (skip, take) => (await prisma.brand.findMany({
        where,
        orderBy: [{ name: "asc" }, { id: "asc" }],
        skip,
        take,
        include: { productBrands: { select: { stockQuantity: true, stockInitialized: true } } },
      })).map((row) => ({
        ...row,
        products: row.productBrands.length,
        units: String(formatRecordedUnits(
          row.productBrands.map((v) => ({
            stock: v.stockQuantity,
            stockInitialized: v.stockInitialized,
          })),
        )),
      })),
    );
    window = page.window;
    entries = page.rows;
  } else {
    const page = await directoryReadPage(
      params,
      prisma.productCategory.count({ where }),
      async (skip, take) => (await prisma.productCategory.findMany({
        where,
        orderBy: [{ name: "asc" }, { id: "asc" }],
        skip,
        take,
        include: { _count: { select: { products: true } } },
      })).map((row) => ({ ...row, products: row._count.products, units: null })),
    );
    window = page.window;
    entries = page.rows;
  }
  const kind = brand ? "BRAND" : "CATEGORY";
  return (
    <DirectoryContent>
      <InventoryToolbar
        placeholder={brand ? "Search brands" : "Search categories"}
        filters={[
          inventoryFilter("status", "Status", [
            ["active", "Active"],
            ["inactive", "Inactive"],
          ]),
        ]}
      >
        <CatalogRegistration kind={kind} />
        <InventoryExport params={params} scope={scope} label="Export All" />
      </InventoryToolbar>
      <InventoryTable
        path={path}
        params={params}
        scope={scope}
        window={window}
        fillHeight
        columns={[
          { key: "name", header: brand ? "Brand" : "Category" },
          { key: "products", header: "Associated products" },
          ...(brand ? [{ key: "stock", header: "Units on hand" }] : []),
          { key: "status", header: "Status" },
        ]}
        rows={entries.map((row) => ({
          id: row.id,
          href: inventoryHref(path, params, { record: row.id }),
          cells: {
            name: (
              <Link
                className="font-medium text-primary hover:underline"
                href={inventoryHref(path, params, { record: row.id })}
              >
                {row.name}
              </Link>
            ),
            products: (
              <Link
                className="text-primary underline"
                href={inventoryHref(
                  "/products",
                  {},
                  {
                    [brand ? "brand" : "category"]: row.name,
                    [brand ? "brandExact" : "categoryExact"]: "1",
                  },
                )}
              >
                {row.products} products
              </Link>
            ),
            stock: row.units ?? "—",
            status: (
              <InventoryState tone={row.isActive ? "good" : "neutral"}>
                {row.isActive ? "Active" : "Inactive"}
              </InventoryState>
            ),
          },
        }))}
      />
    </DirectoryContent>
  );
}

async function TaxonomyDetails({
  brand,
  id,
  path,
  params,
}: {
  brand: boolean;
  id: string;
  path: string;
  params: InventoryParams;
}) {
  const where = brand
    ? { productBrands: { some: { brandId: id } } }
    : { categoryId: id };
  const [record, productPage, [totals]] = await Promise.all([
    brand
      ? prisma.brand.findUnique({ where: { id } })
      : prisma.productCategory.findUnique({ where: { id } }),
    directoryReadPage(
      { page: params.productsPage, size: params.size },
      prisma.product.count({ where }),
      (skip, take) => prisma.product.findMany({
        where,
        select: stockProductSelect,
        orderBy: [{ name: "asc" }, { id: "asc" }],
        skip,
        take,
      }),
    ),
    prisma.$queryRaw<
      {
        items: bigint;
        available: bigint;
        inactive: bigint;
        low: bigint;
        knownCost: string;
        uncosted: bigint;
        uninitialized: bigint;
      }[]
    >`
      WITH inventory AS (
        SELECT v."stockQuantity" AS stock, v."lowStockThreshold" AS threshold,
          v."knownInventoryCost" AS cost, v."inventoryCostKnown" AS cost_known,
          p."isActive" AND v."isActive" AND b."isActive" AS active, v."stockInitialized" AS initialized
        FROM "ProductBrand" v JOIN "Product" p ON p.id=v."productId" JOIN "Brand" b ON b.id=v."brandId"
        WHERE ${brand ? Prisma.sql`v."brandId"=${id}` : Prisma.sql`p."categoryId"=${id}`}
        ${
          brand
            ? Prisma.empty
            : Prisma.sql`
          UNION ALL
          SELECT p."stockQuantity",p."lowStockThreshold",p."knownInventoryCost",p."inventoryCostKnown",p."isActive",p."stockInitialized"
          FROM "Product" p WHERE p."categoryId"=${id}
            AND NOT EXISTS (SELECT 1 FROM "ProductBrand" v WHERE v."productId"=p.id)`
        }
      )
      SELECT count(*) AS items,
        COALESCE(sum(stock) FILTER (WHERE active AND stock>0),0) AS available,
        COALESCE(sum(stock) FILTER (WHERE NOT active AND stock>0),0) AS inactive,
        count(*) FILTER (WHERE active AND stock>0 AND stock<=threshold) AS low,
        COALESCE(sum(cost),0)::text AS "knownCost",
        count(*) FILTER (WHERE NOT initialized OR (stock<>0 AND NOT cost_known)) AS uncosted,
        count(*) FILTER (WHERE NOT initialized) AS uninitialized FROM inventory`,
  ]);
  const { window, rows: products } = productPage;
  if (!record) notFound();
  const edit = inventoryParam(params, "edit") === "1";
  const Icon = brand ? Tags : Layers3;
  const editor = {
    id,
    name: record.name,
    active: record.isActive,
    version: record.updatedAt.toISOString(),
    impact: brand
      ? "Existing stock and historical associations are preserved. Status affects new sales."
      : "Existing assignments and sale availability are preserved.",
  };
  const kind = brand ? "BRAND" : "CATEGORY";
  const units = (value: bigint) =>
    totals.uninitialized === BigInt(0)
      ? value.toLocaleString()
      : totals.items === totals.uninitialized
        ? "Not recorded"
        : value.toLocaleString() + " recorded";
  const statistics = [
    {
      label: "Associated products",
      value: window.totalRows,
      Icon: Boxes,
      tone: "bg-blue-500/10 text-blue-800 dark:text-blue-200",
    },
    {
      label: brand ? "Low-stock items" : "Inventory items",
      value: brand ? totals.low : totals.items,
      Icon: CircleAlert,
      tone: "bg-amber-500/10 text-amber-800 dark:text-amber-200",
    },
    {
      label: "Available units",
      value: units(totals.available),
      Icon: PackageCheck,
      tone: "bg-emerald-500/10 text-emerald-800 dark:text-emerald-200",
    },
    {
      label: "Inactive units",
      value: units(totals.inactive),
      Icon: PackageX,
      tone: "bg-muted text-muted-foreground",
    },
  ];
  return (
    <DirectoryContent>
      <section className="overflow-hidden rounded-xl border bg-card">
        <header className="flex flex-wrap items-center justify-between gap-3 p-4">
          <div className="flex min-w-0 items-center gap-3">
            <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
              <Icon className="size-5" aria-hidden="true" />
            </span>
            <div>
              <p className="text-xs text-muted-foreground">
                {brand ? "Brand details" : "Category details"}
              </p>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <h2 className="wrap-anywhere text-lg font-semibold tracking-tight">
                  {record.name}
                </h2>
                <InventoryState tone={record.isActive ? "good" : "neutral"}>
                  {record.isActive ? "Active" : "Inactive"}
                </InventoryState>
              </div>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {brand && (
              <AddProductForBrand
                brand={{ id, name: record.name }}
                returnTo={inventoryHref(path, params, { record: id })}
              />
            )}
            <CatalogEditDialog
              key={`catalog-edit-${kind}-${id}`}
              id={id}
              kind={kind}
              initial={editor}
              initialOpen={edit}
              dismissHref={
                edit ? inventoryHref(path, params, { edit: "" }) : undefined
              }
            />
            <CatalogDeleteDialog
              kind={kind}
              id={id}
              initialName={record.name}
              returnHref={inventoryHref(path, params, {
                record: "",
                edit: "",
                productsPage: "",
              })}
            />
            <CatalogEditor
              key={`catalog-lifecycle-${kind}-${id}-${editor.version}`}
              kind={kind}
              initial={editor}
              lifecycleOnly
            />
            <UnsavedChangesLink
              href={inventoryHref(path, params, {
                record: "",
                edit: "",
                productsPage: "",
              })}
              className={buttonVariants({ size: "default", variant: "outline" })}
            >
              <ArrowLeft aria-hidden="true" />
              {brand ? "Brands" : "Categories"}
            </UnsavedChangesLink>
          </div>
        </header>
        <dl className="grid gap-2 border-y bg-muted/10 p-3 sm:grid-cols-2 xl:grid-cols-4">
          {statistics.map(({ label, value, Icon: StatIcon, tone }) => (
            <div
              key={label}
              className="flex min-w-0 items-center gap-2 rounded-lg border bg-card p-3"
            >
              <span
                className={`grid size-8 shrink-0 place-items-center rounded-lg ${tone}`}
              >
                <StatIcon className="size-4" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <dt className="text-xs text-muted-foreground">{label}</dt>
                <dd className="text-lg leading-5 font-semibold tabular-nums">
                  {typeof value === "bigint"
                    ? value.toLocaleString()
                    : typeof value === "number"
                      ? value.toLocaleString()
                      : value}
                </dd>
              </div>
            </div>
          ))}
        </dl>
        <dl className="flex flex-wrap gap-x-5 gap-y-1 px-4 py-2.5 text-xs">
          <div>
            <dt className="inline text-muted-foreground">
              {totals.uncosted
                ? "Known inventory cost subtotal"
                : "Inventory cost"}{" "}
            </dt>
            <dd className="inline tabular-nums">
              {totals.uncosted === totals.items &&
              totals.items > 0 &&
              Number(totals.knownCost) === 0
                ? "Not recorded"
                : inventoryMoney(totals.knownCost)}
              {totals.uncosted ? ` · ${totals.uncosted} incomplete` : ""}
            </dd>
          </div>
          <div>
            <dt className="inline text-muted-foreground">Created </dt>
            <dd className="inline">{timestamp(record.createdAt)}</dd>
          </div>
          <div>
            <dt className="inline text-muted-foreground">Updated </dt>
            <dd className="inline">{timestamp(record.updatedAt)}</dd>
          </div>
        </dl>
      </section>
      <div
        data-directory-table
        className="flex min-h-0 min-w-0 flex-1 flex-col gap-2"
      >
        <h3 className="text-sm font-semibold">Associated products</h3>
        <InventoryTable
          path={path}
          params={params}
          pageParam="productsPage"
          window={window}
          fillHeight
          emptyTitle="No associated products"
          columns={[
            { key: "name", header: "Product" },
            {
              key: "structure",
              header: brand ? "Selling price" : "Brand structure",
            },
            ...(brand
              ? [
                  { key: "buying", header: "Latest buying price" },
                  { key: "average", header: "Average cost" },
                ]
              : []),
            { key: "available", header: "Available", align: "right" },
            { key: "inactive", header: "Inactive", align: "right" },
          ]}
          rows={products.map((product) => {
            const items = stockItems(product).filter(
              (item) => !brand || item.brandId === id,
            );
            const href = "/products/" + product.id;
            return {
              id: product.id,
              href,
              cells: {
                name: (
                  <UnsavedChangesLink
                    href={href}
                    className="font-medium text-primary hover:underline"
                  >
                    {product.name}
                  </UnsavedChangesLink>
                ),
                structure: brand
                  ? inventoryMoney(items[0].price)
                  : product.productBrands.length
                    ? `${items.length} branded ${items.length === 1 ? "variant" : "variants"}`
                    : "Unbranded",
                buying: items[0]?.buyingPrice
                  ? inventoryMoney(items[0].buyingPrice)
                  : "Not recorded",
                average: items[0]?.averageInventoryCost
                  ? inventoryMoney(items[0].averageInventoryCost)
                  : "Not recorded",
                available: formatRecordedUnits(
                  items.filter((item) => item.active),
                ),
                inactive: formatRecordedUnits(
                  items.filter((item) => !item.active),
                ),
              },
            };
          })}
        />
      </div>
    </DirectoryContent>
  );
}

const movementNames: Record<string, string> = {
  OPENING_STOCK: "Opening Stock",
  STOCK_IN: "Stock In",
  SALE_ISSUE: "Sale Deduction",
  RETURN_RESTOCK: "Return Restoration",
  MANUAL_ADJUSTMENT: "Adjustment",
  REVERSAL: "Reversal",
  DELETION_RESTOCK: "Deletion Restock",
};
async function MovementHistory({
  params,
  product,
}: {
  params: InventoryParams;
  product?: string;
}) {
  const path = product ? "/products/" + product : "/products/movements";
  const where = inventoryMovementWhere(params, product);
  const { window, rows: records } = await directoryReadPage(
    params,
    prisma.inventoryMovement.count({ where }),
    (skip, take) => prisma.inventoryMovement.findMany({
      where,
      orderBy: [
        { postingOrder: { sort: "desc", nulls: "last" } },
        { createdAt: "desc" },
        { id: "desc" },
      ],
      skip,
      take,
      include: {
        actor: { select: { username: true } },
        inventoryCommand: { select: { reference: true, kind: true } },
        sale: { select: { billNumber: true } },
      },
    }),
  );
  const content = (
    <>
      <InventoryToolbar placeholder="Product, brand, bill or reference">
        <InventoryAdvancedFilters
          action={path}
          resetHref={product ? path + "?tab=movements" : path}
          values={Object.fromEntries(
            Object.entries(params).flatMap(([name, value]) =>
              typeof value === "string" ? [[name, value]] : [],
            ),
          )}
          fields={[
            {
              name: "type",
              label: "Movement type",
              options: [
                { value: "", label: "Any movement" },
                ...Object.entries(movementNames).map(([value, label]) => ({
                  value,
                  label,
                })),
              ],
            },
            { name: "actor", label: "Recorded by" },
            { name: "brand", label: "Brand" },
            { name: "from", label: "From", type: "date" },
            { name: "to", label: "To", type: "date" },
          ]}
        />
        <InventoryExport params={params} product={product} scope="movements" />
      </InventoryToolbar>
      <InventoryTable
        path={path}
        params={params}
        window={window}
        fillHeight
        columns={[
          { key: "item", header: "Product / brand" },
          { key: "type", header: "Movement" },
          { key: "quantity", header: "Units", align: "right" },
          { key: "balance", header: "Balance" },
          { key: "date", header: "Business date" },
          { key: "recorded", header: "Recorded" },
          { key: "actor", header: "Recorded by" },
          { key: "detail", header: "Details" },
        ]}
        rows={records.map((row) => ({
          id: row.id,
          cells: {
            item: [row.productNameSnapshot, row.brandNameSnapshot]
              .filter(Boolean)
              .join(" · "),
            type: (() => {
              const label =
                row.inventoryCommand?.kind === "STOCK_INITIALIZATION"
                  ? "Stock initialized"
                  : row.type === "MANUAL_ADJUSTMENT"
                    ? row.direction === "IN"
                      ? "Adjustment Increase"
                      : "Adjustment Decrease"
                    : movementNames[row.type];
              const tone =
                row.type === "MANUAL_ADJUSTMENT"
                  ? "border-violet-500/25 bg-violet-500/10 text-violet-800 dark:text-violet-200"
                  : row.type === "REVERSAL"
                    ? "border-amber-500/25 bg-amber-500/10 text-amber-800 dark:text-amber-200"
                    : row.type === "OPENING_STOCK" ||
                        row.inventoryCommand?.kind === "STOCK_INITIALIZATION"
                      ? "border-blue-500/25 bg-blue-500/10 text-blue-800 dark:text-blue-200"
                      : row.direction === "IN"
                        ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200"
                        : "border-destructive/25 bg-destructive/10 text-destructive";
              return (
                <span
                  className={`inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-medium ${tone}`}
                >
                  {label}
                </span>
              );
            })(),
            quantity: (
              <span
                className={`font-semibold tabular-nums ${row.type === "MANUAL_ADJUSTMENT" ? "text-violet-800 dark:text-violet-200" : row.direction === "IN" ? "text-emerald-800 dark:text-emerald-300" : "text-destructive"}`}
              >
                {row.direction === "IN" ? "+" : "−"}
                {row.quantity}
              </span>
            ),
            balance:
              row.previousStock === null ? (
                "—"
              ) : (
                <span className="tabular-nums">
                  {row.inventoryCommand?.kind === "STOCK_INITIALIZATION"
                    ? "Not recorded"
                    : row.previousStock}{" "}
                  to <strong>{row.resultingStock}</strong>
                </span>
              ),
            date: row.businessDate ? date(row.businessDate) : "—",
            recorded: timestamp(row.createdAt),
            actor: row.actor.username,
            detail: (
              <Popover>
                <PopoverTrigger
                  render={
                    <Button
                      type="button"
                      size="xs"
                      variant="ghost"
                      className="h-auto px-1 py-0.5 text-blue-800 underline underline-offset-2 hover:bg-blue-500/5 hover:text-blue-900 dark:text-blue-300 dark:hover:text-blue-200"
                    >
                      View Movement
                    </Button>
                  }
                />
                <PopoverContent
                  align="end"
                  className="w-72 max-w-[calc(100vw-2rem)]"
                >
                  <PopoverTitle>
                    {row.productNameSnapshot}
                    {row.brandNameSnapshot ? " · " + row.brandNameSnapshot : ""}
                  </PopoverTitle>
                  <dl className="space-y-2 text-xs">
                    <div>
                      <dt className="text-muted-foreground">Movement cost</dt>
                      <dd>
                        {row.movementCost
                          ? inventoryMoney(row.movementCost.toFixed(2))
                          : "Not recorded"}
                      </dd>
                    </div>
                    {row.resultingKnownCost && (
                      <div>
                        <dt className="text-muted-foreground">
                          Resulting{" "}
                          {row.resultingCostKnown
                            ? "inventory cost"
                            : "known subtotal"}
                        </dt>
                        <dd>
                          {!row.resultingCostKnown &&
                          row.resultingKnownCost.isZero()
                            ? "Not recorded"
                            : inventoryMoney(row.resultingKnownCost.toFixed(2))}
                        </dd>
                      </div>
                    )}
                    <div>
                      <dt className="text-muted-foreground">Reason or notes</dt>
                      <dd className="wrap-anywhere">{row.reason ?? "—"}</dd>
                    </div>
                    <div>
                      <dt className="text-muted-foreground">Reference</dt>
                      <dd className="wrap-anywhere">
                        {row.inventoryCommand?.reference ||
                          (row.sale?.billNumber
                            ? "Bill " + row.sale.billNumber
                            : row.inventoryCommandId ||
                              row.originatingEventKey)}
                      </dd>
                    </div>
                  </dl>
                </PopoverContent>
              </Popover>
            ),
          },
        }))}
      />
    </>
  );
  return product ? content : <DirectoryContent>{content}</DirectoryContent>;
}

async function Prices({
  params,
  productId,
}: {
  params: InventoryParams;
  productId: string;
}) {
  const brand = inventoryParam(params, "q");
  const variant = inventoryParam(params, "variant");
  const where: Prisma.ProductPriceChangeWhereInput = {
    productId,
    ...(variant ? { productBrandId: variant === "base" ? null : variant } : {}),
    ...(brand
      ? {
          productBrand: {
            brand: { name: { contains: brand, mode: "insensitive" } },
          },
        }
      : {}),
  };
  const { window, rows: records } = await directoryReadPage(
    params,
    prisma.productPriceChange.count({ where }),
    (skip, take) => prisma.productPriceChange.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip,
      take,
      include: {
        productBrand: { include: { brand: true } },
        command: { include: { actor: { select: { username: true } } } },
      },
    }),
  );
  return (
    <>
      <InventoryToolbar placeholder="Find a brand">
        <InventoryExport params={params} scope="prices" product={productId} />
      </InventoryToolbar>
      <InventoryTable
        path={"/products/" + productId}
        params={params}
        window={window}
        fillHeight
        columns={[
          { key: "brand", header: "Brand" },
          { key: "priceType", header: "Price type" },
          { key: "from", header: "Previous price" },
          { key: "to", header: "New price" },
          { key: "actor", header: "Changed by" },
          { key: "date", header: "Recorded" },
          { key: "reason", header: "Reason" },
        ]}
        rows={records.map((row) => ({
          id: row.id,
          cells: {
            brand: row.productBrand?.brand.name ?? "Unbranded",
            priceType: (() => {
              const reference = row.priceType === "BUYING_REFERENCE";
              const buying = row.priceType === "BUYING";
              return (
                <span
                  className={`inline-flex rounded-md border px-2 py-0.5 text-xs font-medium ${
                    reference
                      ? "border-amber-500/25 bg-amber-500/10 text-amber-900 dark:text-amber-200"
                      : buying
                        ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200"
                        : "border-blue-500/25 bg-blue-500/10 text-blue-800 dark:text-blue-200"
                  }`}
                >
                  {buying
                    ? "Actual buying"
                    : reference
                      ? "Buying reference"
                      : "Selling"}
                </span>
              );
            })(),
            from: row.previousPrice
              ? inventoryMoney(row.previousPrice.toFixed(2))
              : "Not recorded",
            to: inventoryMoney(row.newPrice.toFixed(2)),
            actor: row.command.actor.username,
            date: timestamp(row.createdAt),
            reason: row.reason ?? "—",
          },
        }))}
      />
    </>
  );
}
async function HistoricalSales({
  productId,
  params,
}: {
  productId: string;
  params: InventoryParams;
}) {
  const where = { productId, effective: true, saleId: { not: null } };
  const { window, rows: records } = await directoryReadPage(
    params,
    prisma.saleItem.count({ where }),
    (skip, take) => prisma.saleItem.findMany({
      where,
      orderBy: [{ sale: { saleDate: "desc" } }, { id: "desc" }],
      skip,
      take,
      include: {
        sale: { select: { billNumber: true, saleDate: true, status: true } },
      },
    }),
  );
  return (
    <InventoryTable
      path={"/products/" + productId}
      params={params}
      window={window}
      fillHeight
      columns={[
        { key: "bill", header: "Bill" },
        { key: "product", header: "Product at sale" },
        { key: "quantity", header: "Quantity" },
        { key: "price", header: "Unit price" },
        { key: "date", header: "Sale date" },
        { key: "status", header: "Sale status" },
      ]}
      rows={records
        .filter((row) => row.sale !== null)
        .map((row) => ({
          id: row.id,
          cells: {
            bill: (
              <Link
                className="text-primary underline"
                href={"/sales?q=" + encodeURIComponent(row.sale!.billNumber)}
              >
                {row.sale!.billNumber}
              </Link>
            ),
            product: row.productName,
            quantity: row.quantity,
            price: inventoryMoney(row.unitPrice.toFixed(2)),
            date: date(row.sale!.saleDate),
            status: (() => {
              const status = row.sale!.status;
              const tone =
                status === "ACTIVE"
                  ? "border-blue-500/25 bg-blue-500/10 text-blue-800 dark:text-blue-200"
                  : status === "PAID"
                    ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200"
                    : status === "WRITTEN_OFF"
                      ? "border-amber-500/25 bg-amber-500/10 text-amber-900 dark:text-amber-200"
                      : "border-destructive/25 bg-destructive/10 text-destructive";
              return (
                <span
                  className={`inline-flex rounded-md border px-2 py-0.5 text-xs font-medium ${tone}`}
                >
                  {status.replaceAll("_", " ")}
                </span>
              );
            })(),
          },
        }))}
    />
  );
}
async function LifecycleHistory({
  productId,
  params,
}: {
  productId: string;
  params: InventoryParams;
}) {
  const where = {
    entityType: "Product",
    entityId: productId,
    action: {
      in: [
        "PRODUCT_LIFECYCLE",
        "PRODUCT_STOCK_INITIALIZED",
        "PRODUCT_BRAND_CORRECTED",
      ],
    },
  };
  const { window, rows: records } = await directoryReadPage(
    params,
    prisma.auditLog.count({ where }),
    (skip, take) => prisma.auditLog.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip,
      take,
      select: {
        id: true,
        action: true,
        reason: true,
        afterData: true,
        createdAt: true,
        user: { select: { username: true } },
      },
    }),
  );
  return (
    <InventoryTable
      path={"/products/" + productId}
      params={params}
      window={window}
      fillHeight
      columns={[
        { key: "event", header: "Event" },
        { key: "reason", header: "Reason" },
        { key: "recorded", header: "Recorded" },
        { key: "actor", header: "Actor" },
      ]}
      rows={records.map((row) => {
        const data = row.afterData as {
          active?: boolean;
          brandName?: string;
          stock?: number;
          day?: string;
          brand?: string;
          inventoryValue?: string;
          reference?: string;
        } | null;
        const initialized = row.action === "PRODUCT_STOCK_INITIALIZED";
        return {
          id: row.id,
          cells: {
            event: (() => {
              const label = initialized
                ? "Stock initialized"
                : row.action === "PRODUCT_BRAND_CORRECTED"
                  ? "Assigned brand corrected"
                  : data?.active
                    ? "Reactivated"
                    : "Deactivated";
              const tone = initialized
                ? "border-blue-500/25 bg-blue-500/10 text-blue-800 dark:text-blue-200"
                : row.action === "PRODUCT_BRAND_CORRECTED"
                  ? "border-violet-500/25 bg-violet-500/10 text-violet-800 dark:text-violet-200"
                  : data?.active
                    ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200"
                    : "border-amber-500/25 bg-amber-500/10 text-amber-900 dark:text-amber-200";
              return (
                <span
                  className={`inline-flex rounded-md border px-2 py-0.5 text-xs font-medium ${tone}`}
                >
                  {label}
                </span>
              );
            })(),
            reason: initialized ? (
              <>
                {row.reason}
                <span className="block text-muted-foreground">
                  {data?.brand && data.brand + " · "}
                  {data?.stock} units · {data?.day} ·{" "}
                  {data?.inventoryValue
                    ? inventoryMoney(data.inventoryValue)
                    : "Cost not recorded"}
                  {data?.reference && " · " + data.reference}
                </span>
              </>
            ) : (
              (row.reason ?? "—")
            ),
            recorded: timestamp(row.createdAt),
            actor: row.user?.username ?? "—",
          },
        };
      })}
    />
  );
}
