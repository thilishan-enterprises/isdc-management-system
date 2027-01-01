import { DirectoryContent } from "@/components/layout/page-workspace";
import { Suspense } from "react";
import Link from "next/link";
import {
  Boxes,
  CircleAlert,
  Package,
  PackageX,
  Plus,
} from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  inventoryAccess,
  inventoryDirectoryPage,
  inventoryHref,
  inventoryParam,
  inventoryStats,
  matchingStock,
  type InventoryParams,
} from "@/lib/inventory-views";
import { stockItems } from "@/lib/product-inventory";
import { InventoryStatistics } from "./product-forms";
import {
  InventoryExport,
  inventoryMoney,
  InventoryState,
  InventoryTable,
} from "./inventory-table";
import { InventoryAdvancedFilters, InventoryMenu } from "./inventory-controls";

export default function ProductsPage({
  searchParams,
}: {
  searchParams: Promise<InventoryParams>;
}) {
  return (
    <Suspense
      fallback={
        <div role="status" aria-label="Loading products" aria-busy="true" className="space-y-3">
          <Skeleton className="h-12" />
          <Skeleton className="h-20" />
          <Skeleton className="h-64" />
        </div>
      }
    >
      <ProductsContent searchParams={searchParams} />
    </Suspense>
  );
}
async function ProductsContent({
  searchParams,
}: {
  searchParams: Promise<InventoryParams>;
}) {
  await inventoryAccess();
  const params = await searchParams;
  const [{ products, window }, stats] = await Promise.all([
    inventoryDirectoryPage(params),
    inventoryStats(params),
  ]);
  const filterValues = Object.fromEntries(
    Object.entries(params).flatMap(([name, value]) =>
      typeof value === "string" ? [[name, value]] : [],
    ),
  );
  const filterVariants = Boolean(
    inventoryParam(params, "brand") ||
    inventoryParam(params, "stock") ||
    inventoryParam(params, "buying"),
  );
  const returnTo = inventoryHref("/products", params, {});
  const encodedReturnTo = encodeURIComponent(returnTo);
  const rows = products.map((product) => {
    const items = stockItems(product);
    const matching = matchingStock(product, params);
    const active = items.filter((item) => item.active);
    const recorded = active.filter((item) => item.stockInitialized);
    const incomplete = recorded.length < active.length;
    const prices = (active.length ? active : items)
      .map((item) => item.price)
      .sort((a, b) => Number(a) - Number(b));
    const quantity = active.reduce((sum, item) => sum + item.stock, 0);
    const href = inventoryHref(
      "/products/" + product.id,
      {},
      { returnTo: returnTo === "/products" ? "" : returnTo },
    );
    return {
      id: product.id,
      href,
      cells: {
        product: (
          <div className="min-w-36">
            <Link
              href={href}
              className="font-semibold text-foreground underline-offset-2 hover:text-primary hover:underline"
            >
              {product.name}
            </Link>
            <p className="text-muted-foreground">
              {product.category?.name ?? "No category"}
            </p>
          </div>
        ),
        brand: product.productBrands.length ? (
          <Popover>
            <PopoverTrigger
              render={
                <Button
                  size="xs"
                  variant="ghost"
                  className="h-auto px-1 py-0.5 text-blue-800 underline underline-offset-2 hover:bg-blue-500/5 hover:text-blue-900 dark:text-blue-300 dark:hover:text-blue-200"
                  aria-label={`Inspect brands for ${product.name}`}
                >
                  {filterVariants ? `${matching.length} of ` : ""}
                  {items.length} {items.length === 1 ? "brand" : "brands"}
                </Button>
              }
            />
            <PopoverContent
              align="start"
              className="w-[28rem] max-w-[calc(100vw-2rem)]"
            >
              <PopoverTitle>{product.name}</PopoverTitle>
              <div className="max-h-80 space-y-2 overflow-y-auto overflow-x-hidden">
                {(filterVariants ? matching : items).map((item) => (
                  <section key={item.id ?? product.id} className="rounded-lg border bg-card p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="wrap-anywhere text-sm font-semibold">{item.brandName}</h3>
                      <InventoryState tone={item.active ? "good" : "neutral"}>{item.active ? "Active" : "Inactive"}</InventoryState>
                    </div>
                    <dl className="mt-2 grid min-w-0 gap-x-3 gap-y-2 text-xs sm:grid-cols-2">
                      <div className="min-w-0"><dt className="text-muted-foreground">Buying</dt><dd className="wrap-anywhere font-medium tabular-nums">{item.buyingPrice ? inventoryMoney(item.buyingPrice) : item.buyingReference ? inventoryMoney(item.buyingReference) + " (reference)" : "Not recorded"}</dd></div>
                      <div className="min-w-0"><dt className="text-muted-foreground">Selling</dt><dd className="wrap-anywhere font-medium tabular-nums">{inventoryMoney(item.price)}</dd></div>
                      <div className="min-w-0"><dt className="text-muted-foreground">Commission / unit</dt><dd className="wrap-anywhere font-medium tabular-nums">{item.salesCommission === null ? "Not configured" : inventoryMoney(item.salesCommission)}</dd></div>
                      <div className="min-w-0"><dt className="text-muted-foreground">Available stock</dt><dd className="wrap-anywhere font-medium tabular-nums">{!item.stockInitialized ? "Not recorded" : item.active ? item.stock.toLocaleString("en-LK") : "Unavailable while inactive"}</dd></div>
                      <div className="min-w-0"><dt className="text-muted-foreground">Low-stock threshold</dt><dd className="font-medium tabular-nums">{item.threshold.toLocaleString("en-LK")}</dd></div>
                    </dl>
                  </section>
                ))}
              </div>
            </PopoverContent>
          </Popover>
        ) : (
          <span className="text-muted-foreground">Unbranded</span>
        ),
        price: (
          <span className="tabular-nums">
            {prices[0] === prices.at(-1)
              ? inventoryMoney(prices[0])
              : inventoryMoney(prices[0]) +
                " – " +
                inventoryMoney(prices.at(-1)!)}
          </span>
        ),
        buying: product.productBrands.length
          ? "Per brand"
          : items[0].buyingPrice
            ? inventoryMoney(items[0].buyingPrice)
            : items[0].buyingReference
              ? inventoryMoney(items[0].buyingReference) + " (reference)"
              : "Not recorded",
        commission: product.productBrands.length ? "Per brand" : items[0].salesCommission === null
          ? "Not configured" : inventoryMoney(items[0].salesCommission),
        quantity: (
          <strong className="font-semibold tabular-nums">
            {incomplete
              ? recorded.length
                ? quantity.toLocaleString() + " recorded"
                : "Not recorded"
              : quantity.toLocaleString()}
          </strong>
        ),
        stock: !active.length ? (
          <InventoryState>Unavailable</InventoryState>
        ) : incomplete ? (
          recorded.length ? (
            "Partially recorded"
          ) : (
            "Not recorded"
          )
        ) : active.every((item) => !item.stock) ? (
          <InventoryState tone="bad">Out of stock</InventoryState>
        ) : active.some((item) => item.stock <= item.threshold) ? (
          <InventoryState tone="warning">
            {active.length === 1 ? "Low stock" : "Low or out of stock"}
          </InventoryState>
        ) : (
          <InventoryState tone="good">In stock</InventoryState>
        ),
        status: (
          <InventoryState tone={product.isActive ? "good" : "neutral"}>
            {product.isActive ? "Active" : "Inactive"}
          </InventoryState>
        ),
      },
    };
  });
  return (
    <DirectoryContent>
      <InventoryStatistics
        trailing={
          <InventoryMenu
            label="Import"
            links={[
              {
                href: `/products/import?returnTo=${encodedReturnTo}`,
                label: "Import products",
              },
              {
                href: `/products/import?kind=stock&returnTo=${encodedReturnTo}`,
                label: "Import stock receipts",
              },
            ]}
          />
        }
        toolbar={
          <>
            <InventoryAdvancedFilters
              action="/products"
              resetHref="/products"
              values={{ ...filterValues, direction: filterValues.direction || "oldest" }}
              fields={[
                { name: "brand", label: "Brand", type: "brand" },
                { name: "category", label: "Category", type: "category" },
                {
                  name: "status",
                  label: "Product Status",
                  options: [
                    { value: "", label: "Any status" },
                    { value: "active", label: "Active" },
                    { value: "inactive", label: "Inactive" },
                  ],
                },
                {
                  name: "stock",
                  label: "Stock Status",
                  options: [
                    { value: "", label: "Any stock status" },
                    { value: "unknown", label: "Stock not initialized" },
                    { value: "recorded", label: "Recorded stock" },
                    { value: "in", label: "In stock" },
                    { value: "low", label: "Low stock" },
                    { value: "out", label: "Out of stock" },
                  ],
                },
                {
                  name: "shape",
                  label: "Product Structure",
                  options: [
                    { value: "", label: "Any structure" },
                    { value: "branded", label: "With brands" },
                    { value: "unbranded", label: "Without brands" },
                  ],
                },
                {
                  name: "direction",
                  label: "Sort By",
                  options: [
                    { value: "oldest", label: "Oldest Added First" },
                    { value: "newest", label: "Newest Added First" },
                    { value: "asc", label: "A–Z" },
                    { value: "desc", label: "Z–A" },
                  ],
                },
              ]}
            />
            <Link
              href="/products/new"
              className={buttonVariants({ size: "lg" })}
            >
              <Plus aria-hidden="true" />
              Add Product
            </Link>
            <InventoryExport
              label="Export All"
              scope="products"
              params={params}
            />
            <InventoryMenu
              label="Stock In"
              links={[
                { href: "/products/stock", label: "Individual Stock In" },
                { href: "/products/stock?mode=batch", label: "Batch Stock In" },
                { href: "/products/stock?mode=adjust", label: "Adjust Stock" },
              ]}
            />
          </>
        }
      >
        {[
          {
            label: "Active products",
            value: stats.products,
            Icon: Package,
            color: "bg-primary/10 text-primary",
            filter: "",
          },
          {
            label:
              stats.uninitialized > 0
                ? "Recorded available units (partial)"
                : "Available stock units",
            value:
              stats.uninitialized > 0 && stats.recorded === BigInt(0)
                ? "Not recorded"
                : stats.available,
            Icon: Boxes,
            color: "bg-emerald-500/10 text-emerald-800 dark:text-emerald-300",
            filter: "",
          },
          {
            label: "Low stock items",
            value: stats.low,
            Icon: CircleAlert,
            color: "bg-amber-500/10 text-amber-800 dark:text-amber-300",
            filter: "low",
          },
          {
            label: "Out of stock items",
            value: stats.out,
            Icon: PackageX,
            color: "bg-destructive/10 text-destructive",
            filter: "out",
          },
        ].map(({ label, value, Icon, color, filter }) => {
          const body = (
            <>
              <span
                className={`grid size-9 shrink-0 place-items-center rounded-lg ${color}`}
              >
                <Icon className="size-4" aria-hidden="true" />
              </span>
              <span className="min-w-0">
                <strong className="block text-xl leading-6 font-semibold tracking-tight tabular-nums">
                  {value.toLocaleString()}
                </strong>
                <span className="block text-xs text-muted-foreground">
                  {label}
                </span>
              </span>
            </>
          );
          const style =
            "flex items-center gap-3 rounded-xl border bg-card px-3 py-2.5";
          return filter ? (
            <Link
              key={label}
              className={style + " hover:border-primary/40"}
              href={inventoryHref("/products", params, {
                stock: filter,
                page: "",
                status: "",
              })}
            >
              {body}
            </Link>
          ) : (
            <div key={label} className={style}>
              {body}
            </div>
          );
        })}
      </InventoryStatistics>
      <InventoryTable
        window={window}
        fillHeight
        path="/products"
        scope="products"
        params={params}
        rows={rows}
        columns={[
          { key: "product", header: "Product" },
          { key: "brand", header: "Brand inventory" },
          { key: "price", header: "Selling price", align: "right" },
          { key: "buying", header: "Latest buying price", align: "right" },
          { key: "commission", header: "Commission / unit", align: "right" },
          { key: "quantity", header: "Available", align: "right" },
          { key: "stock", header: "Stock status" },
          { key: "status", header: "Product status" },
        ]}
      />
    </DirectoryContent>
  );
}
