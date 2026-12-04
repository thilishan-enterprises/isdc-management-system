import { Suspense } from "react";
import { notFound } from "next/navigation";
import Link from "next/link";
import { Boxes, CircleAlert, Layers3, Package, Tags } from "lucide-react";
import { Prisma } from "@/generated/prisma/client";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@/components/ui/popover";
import { UnsavedChangesLink } from "@/components/common/unsaved-changes-guard";
import { prisma } from "@/lib/prisma";
import { inventoryAccess, inventoryParam, inventoryMovementWhere, inventoryPage, inventoryHref, inventoryStatus, inventoryDirectoryReturn, pageLength, type InventoryParams } from "@/lib/inventory-views";
import { stockItems, stockProductSelect } from "@/lib/product-inventory";
import { estimateGrossProfit, increaseCost } from "@/lib/inventory-cost";
import { inventoryLink, inventoryMoney, InventoryBackLink, InventoryTable, InventoryToolbar, InventoryExport, InventoryState, inventoryFilter } from "../inventory-table";
import { AddInventoryBrand, InventoryItemActions, ProductLifecycle, CatalogEditor, CatalogRegistration } from "../product-forms";
import { InventoryAdvancedFilters } from "../inventory-controls";

type Props = { params: Promise<{ id: string }>; searchParams: Promise<InventoryParams> };
const date = (value: Date) => value.toISOString().slice(0, 10);
const timestamp = (value: Date) => value.toLocaleString("en-LK", { timeZone: "Asia/Colombo", dateStyle: "medium", timeStyle: "short" });
export default function InventoryDetails(props: Props) {
  return <Suspense fallback={<p role="status">Loading inventory records…</p>}><Content {...props} /></Suspense>;
}
async function Content(props: Props) {
  await inventoryAccess();
  const [{ id }, params] = await Promise.all([props.params, props.searchParams]);
  if (id === "brands" || id === "categories") return <Taxonomy brand={id === "brands"} params={params} />;
  if (id === "movements") return <MovementHistory params={params} />;
  const product = await prisma.product.findUnique({ where: { id }, select: {
    ...stockProductSelect, openingBaseline: true, category: { select: { name: true } },
  } });
  if (!product) notFound();
  const items = stockItems(product);
  const total = items.reduce((sum, item) => sum + item.stock, 0);
  const available = items.filter(item => item.active).reduce((sum, item) => sum + Math.max(0, item.stock), 0);
  const inventoryCost = items.reduce((sum, item) => increaseCost(sum, item.knownInventoryCost), "0");
  const incompleteValuation = items.some(item => !item.inventoryCostKnown);
  const evidence = await prisma.inventoryMovement.groupBy({ by: ["type"], where: { productId: id, type: { in: ["SALE_ISSUE", "RETURN_RESTOCK"] } },
    _sum: { quantity: true } });
  const tab = inventoryParam(params, "tab");
  const path = "/products/" + id;
  const returnTo = inventoryDirectoryReturn(params);
  const detailParams = returnTo === "/products" ? {} : { returnTo };
  const variants = items.length !== 1 || items[0].id !== null;
  const singleReceipt = !variants && items[0].active ? "/products/stock?product=" + encodeURIComponent(id) : null;
  return <>
    <section className="overflow-hidden rounded-xl border bg-card">
      <div className="flex flex-wrap items-center justify-between gap-3 p-4">
        <div className="flex min-w-0 items-center gap-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary"><Package className="size-5" aria-hidden="true" /></span>
          <div className="min-w-0"><h2 className="wrap-anywhere text-lg leading-6 font-semibold tracking-tight">{product.name}</h2>
            <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">{product.category?.name ?? "No category"} · {variants ? items.length + " variants" : "Unbranded"}
              <InventoryState tone={product.isActive ? "good" : "neutral"}>{product.isActive ? "Active" : "Inactive"}</InventoryState></div></div>
        </div>
        <div className="flex flex-wrap items-center gap-2">{singleReceipt && inventoryLink(singleReceipt, "Receive stock", true)}
          {inventoryLink(inventoryHref(path + "/edit", detailParams, {}), "Edit Product")}
          <ProductLifecycle key={product.updatedAt.toISOString()} product={{ id, name: product.name, isActive: product.isActive, version: product.updatedAt.toISOString(), physical: total + (variants ? product.stockQuantity : 0) }} /><InventoryBackLink href={returnTo} /></div>
      </div>
      <dl className="grid grid-cols-3 border-t bg-muted/20">
        {[{label:"Available units", value:available, Icon:Boxes},
          {label:"Unavailable units",value:total - available + (variants ? product.stockQuantity : 0), Icon:Package},
          {label:"Stock alerts",value:items.filter(item => item.active && item.stock <= item.threshold).length, Icon:CircleAlert}].map(({ label, value, Icon }) =>
          <div key={label} className="space-y-1 border-r p-3 last:border-r-0"><dt className="flex items-center gap-1.5 text-xs text-muted-foreground"><Icon className="hidden size-3.5 shrink-0 sm:block" aria-hidden="true" />{label}</dt>
            <dd className="text-lg leading-5 font-semibold tabular-nums">{value.toLocaleString()}</dd></div>)}
      </dl>
    </section>
    {evidence.length > 0 && <p className="text-xs text-muted-foreground">{evidence.map(row =>
      `${row._sum.quantity} units ${row.type === "SALE_ISSUE" ? "sold" : "restored"} in the ledger`).join(" · ")}</p>}
    {items.some(item => item.stock < 0) && <p role="status" className="text-sm text-destructive">A legacy balance is negative. Review the physical stock before correcting it.</p>}
    {variants && <p className="text-xs text-muted-foreground">{incompleteValuation ? "Known variant cost subtotal" : "Total variant inventory cost"} {inventoryMoney(inventoryCost)}
      {incompleteValuation && " · Some inventory costs are incomplete."}</p>}
    {variants && product.stockQuantity !== 0 && <p role="status" className="text-sm text-amber-700 dark:text-amber-300">Legacy parent balance of {product.stockQuantity} is preserved separately. It is excluded from sellable stock.</p>}
    {!variants && product.openingBaseline !== null && <p className="text-xs text-muted-foreground">Legacy starting balance at inventory cutover · {product.openingBaseline} units</p>}
    <nav aria-label="Product details" className="flex flex-wrap items-center gap-2 border-b pb-2">
      {[["","Inventory"],["movements","Stock Movements"],["prices","Price History"],["sales","Historical Sales"],["lifecycle","Lifecycle history"]].map(([value,label]) =>
        <UnsavedChangesLink key={label} href={inventoryHref(path, detailParams, { tab:value })} aria-current={tab === value ? "page" : undefined}
          className={`rounded-md px-2.5 py-1.5 text-xs font-medium ${tab === value ? "bg-primary/10 text-primary" : "text-muted-foreground hover:text-primary"}`}>{label}</UnsavedChangesLink>)}
    </nav>
    {tab === "movements" ? <MovementHistory params={params} product={id} /> : tab === "prices" ? <Prices params={params} productId={id} />
      : tab === "sales" ? <HistoricalSales productId={id} params={params} /> : tab === "lifecycle" ? <LifecycleHistory productId={id} params={params} /> : <>
      <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="text-sm font-semibold">{variants ? "Brand inventory" : "Stock on hand"}</h3><InventoryExport params={params} scope="products" product={id} /></div>
      <InventoryTable path={path} params={params} paginate={false} columns={[
        {key:"item",header:"Stock item"},{key:"price",header:"Selling price",align:"right"},{key:"stock",header:"On hand",align:"right"},{key:"buying",header:"Latest buying price",align:"right"},{key:"average",header:"Average cost",align:"right"},{key:"value",header:"Inventory cost",align:"right"},
        {key:"profit",header:"Est. profit per unit",align:"right"},{key:"threshold",header:"Threshold",align:"right"},{key:"status",header:"Availability"},{key:"actions",header:"Actions"},
      ]} rows={items.map(item => {
        const profit = estimateGrossProfit(item.price, {stockQuantity:item.stock,knownInventoryCost:item.knownInventoryCost,inventoryCostKnown:item.inventoryCostKnown});
        return {id:item.id ?? id, cells:{
          item:<>{item.brandName ?? product.name}{variants && item.baseline !== null &&
            <span className="block text-xs text-muted-foreground">Legacy starting balance · {item.baseline}</span>}</>,
          price:inventoryMoney(item.price), stock:item.stock, buying:item.buyingPrice ? inventoryMoney(item.buyingPrice) : "Not recorded", average:item.averageInventoryCost ? inventoryMoney(item.averageInventoryCost) : "Not recorded", value:item.inventoryCostKnown ? inventoryMoney(item.knownInventoryCost) : "Not fully known", threshold:item.threshold,
          profit:profit ? <>{inventoryMoney(profit.perUnit)}{profit.margin !== null && <span className="block text-xs text-muted-foreground">{profit.margin}% margin</span>}</> : "Not recorded",
          status:item.active ? <InventoryState tone={item.stock <= 0 ? "bad" : item.stock <= item.threshold ? "warning" : "good"}>{inventoryStatus(item.stock,item.threshold)}</InventoryState> : <InventoryState>Inactive / unavailable</InventoryState>,
          actions: <InventoryItemActions item={item} />,
        }};
      })} />
      {variants && product.isActive && <AddInventoryBrand productId={id} />}
    </>}
  </>;
}

async function Taxonomy({ brand, params }: { brand: boolean; params: InventoryParams }) {
  const path = brand ? "/products/brands" : "/products/categories", q = inventoryParam(params,"q"), status = inventoryParam(params,"status");
  const scope = brand ? "brands" : "categories";
  const record = inventoryParam(params,"record");
  if (record) return <TaxonomyDetails brand={brand} id={record} path={path} params={params} />;
  const args = { where: { name: { contains:q, mode:"insensitive" as const }, ...(status ? { isActive: status === "active" } : {}) },
    orderBy: [{ name:"asc" as const },{id:"asc" as const}], skip:(inventoryPage(params)-1)*pageLength,take:pageLength+1 };
  const entries = brand ? (await prisma.brand.findMany({ ...args, include: { productBrands: { select: { stockQuantity: true } } } })).map(row =>
    ({ ...row, products: row.productBrands.length, units: row.productBrands.reduce((n,v)=>n+v.stockQuantity,0) })) :
    (await prisma.productCategory.findMany({ ...args, include: { _count: { select: { products: true } } } })).map(row =>
      ({ ...row, products: row._count.products, units: null }));
  const kind = brand ? "BRAND" : "CATEGORY";
  return <>
    <InventoryToolbar placeholder={brand ? "Search brands" : "Search categories"} filters={[inventoryFilter("status","Status",[["active","Active"],["inactive","Inactive"]])]}>
      
      <CatalogRegistration kind={kind} />
      <InventoryExport params={params} scope={scope} label="Export All" />
      
    </InventoryToolbar>
    <InventoryTable path={path} params={params} scope={scope} columns={[{key:"name",header:brand?"Brand":"Category"},{key:"products",header:"Associated products"},
      ...(brand ? [{key:"stock",header:"Units on hand"}] : []),{key:"status",header:"Status"}]}
      rows={entries.map(row=>({ id:row.id,href:inventoryHref(path,params,{record:row.id}),cells:{ name:<Link className="font-medium text-primary hover:underline" href={inventoryHref(path,params,{record:row.id})}>{row.name}</Link>, products:<Link className="text-primary underline"
        href={inventoryHref("/products",{}, { [brand?"brand":"category"]:row.name })}>{row.products} products</Link>, stock:row.units ?? "—",
        status:<InventoryState tone={row.isActive ? "good" : "neutral"}>{row.isActive ? "Active" : "Inactive"}</InventoryState>}}))} />
  </>;
}

async function TaxonomyDetails({ brand, id, path, params }: {brand:boolean; id:string; path:string; params:InventoryParams}) {
  const where = brand ? {productBrands:{some:{brandId:id}}} : {categoryId:id};
  const page = inventoryPage({page:params.productsPage});
  const [record, count, products, [totals]] = await Promise.all([
    brand ? prisma.brand.findUnique({where:{id}}) : prisma.productCategory.findUnique({where:{id}}),
    prisma.product.count({where}),
    prisma.product.findMany({where,select:stockProductSelect,orderBy:[{name:"asc"},{id:"asc"}],skip:(page-1)*pageLength,take:pageLength+1}),
    prisma.$queryRaw<{ items:bigint; available:bigint; inactive:bigint; low:bigint; knownCost:string; uncosted:bigint }[]>`
      WITH inventory AS (
        SELECT v."stockQuantity" AS stock, v."lowStockThreshold" AS threshold,
          v."knownInventoryCost" AS cost, v."inventoryCostKnown" AS cost_known,
          p."isActive" AND v."isActive" AND b."isActive" AS active
        FROM "ProductBrand" v JOIN "Product" p ON p.id=v."productId" JOIN "Brand" b ON b.id=v."brandId"
        WHERE ${brand ? Prisma.sql`v."brandId"=${id}` : Prisma.sql`p."categoryId"=${id}`}
        ${brand ? Prisma.empty : Prisma.sql`
          UNION ALL
          SELECT p."stockQuantity",p."lowStockThreshold",p."knownInventoryCost",p."inventoryCostKnown",p."isActive"
          FROM "Product" p WHERE p."categoryId"=${id}
            AND NOT EXISTS (SELECT 1 FROM "ProductBrand" v WHERE v."productId"=p.id)`}
      )
      SELECT count(*) AS items,
        COALESCE(sum(stock) FILTER (WHERE active AND stock>0),0) AS available,
        COALESCE(sum(stock) FILTER (WHERE NOT active AND stock>0),0) AS inactive,
        count(*) FILTER (WHERE active AND stock>0 AND stock<=threshold) AS low,
        COALESCE(sum(cost),0)::text AS "knownCost",
        count(*) FILTER (WHERE stock<>0 AND NOT cost_known) AS uncosted FROM inventory`,
  ]);
  if (!record) notFound();
  const edit = inventoryParam(params,"edit") === "1";
  const Icon = brand ? Tags : Layers3;
  const editor = {
      id,name:record.name,active:record.isActive,version:record.updatedAt.toISOString(),
      impact:brand ? "Existing stock and historical associations are preserved. Status affects new sales." : "Existing assignments and sale availability are preserved.",
  };
  const kind = brand ? "BRAND" : "CATEGORY";
  return <>
    <section className="overflow-hidden rounded-xl border bg-card">
      <header className="flex flex-wrap items-center justify-between gap-3 p-4">
        <div className="flex min-w-0 items-center gap-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary"><Icon className="size-5" aria-hidden="true" /></span>
          <div><p className="text-xs text-muted-foreground">{brand ? "Brand details" : "Category details"}</p>
            <h2 className="wrap-anywhere text-lg font-semibold tracking-tight">{record.name}</h2>
            <InventoryState tone={record.isActive ? "good" : "neutral"}>{record.isActive ? "Active" : "Inactive"}</InventoryState></div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
                    {!edit && <>{inventoryLink(inventoryHref(path,params,{edit:"1"}),"Edit",true)}
            <CatalogEditor key={editor.version} kind={kind} initial={editor} lifecycleOnly /></>}
          <InventoryBackLink href={inventoryHref(path,params,{record:"",edit:"",productsPage:""})}>{brand ? "Brands" : "Categories"}</InventoryBackLink>
        </div>
      </header>
      <dl className="grid grid-cols-2 gap-px border-y bg-border sm:grid-cols-4">
        {[
          ["Associated products",count], [brand ? "Low-stock items" : "Stock-bearing items",brand ? totals.low : totals.items],
          ["Available units",totals.available], ["Inactive units",totals.inactive],
        ].map(([label,value]) => <div key={String(label)} className="space-y-1 bg-muted p-3">
          <dt className="text-xs text-muted-foreground">{label}</dt><dd className="text-lg font-semibold tabular-nums">{value.toLocaleString()}</dd>
        </div>)}
      </dl>
      <dl className="flex flex-wrap gap-x-5 gap-y-1 px-4 py-2.5 text-xs">
        <div><dt className="inline text-muted-foreground">{totals.uncosted ? "Known inventory cost subtotal" : "Inventory cost"} </dt>
          <dd className="inline tabular-nums">{inventoryMoney(totals.knownCost)}{totals.uncosted ? ` · ${totals.uncosted} incomplete` : ""}</dd></div>
        <div><dt className="inline text-muted-foreground">Created </dt><dd className="inline">{timestamp(record.createdAt)}</dd></div>
        <div><dt className="inline text-muted-foreground">Updated </dt><dd className="inline">{timestamp(record.updatedAt)}</dd></div>
      </dl>
    </section>
    {edit && <section className="rounded-xl border bg-card p-4"><CatalogEditor key={editor.version} kind={kind} initial={editor} /></section>}
    <div className="space-y-2"><h3 className="text-sm font-semibold">Associated products</h3>
      <InventoryTable path={path} params={params} pageParam="productsPage" emptyTitle="No associated products"
        columns={[{key:"name",header:"Product"},{key:"structure",header:brand ? "Selling price" : "Brand structure"},
          ...(brand ? [{key:"buying",header:"Latest buying price"},{key:"average",header:"Average cost"}] : []),
          {key:"available",header:"Available",align:"right"},{key:"inactive",header:"Inactive",align:"right"}]}
        rows={products.map(product => {
          const items = stockItems(product).filter(item => !brand || item.brandId === id);
          const href = "/products/" + product.id;
          return {id:product.id, href, cells:{
            name:<UnsavedChangesLink href={href} className="font-medium text-primary hover:underline">{product.name}</UnsavedChangesLink>,
            structure:brand ? inventoryMoney(items[0].price) : product.productBrands.length ? `${items.length} branded ${items.length === 1 ? "variant" : "variants"}` : "Unbranded",
            buying:items[0]?.buyingPrice ? inventoryMoney(items[0].buyingPrice) : "Not recorded",
            average:items[0]?.averageInventoryCost ? inventoryMoney(items[0].averageInventoryCost) : "Not recorded",
            available:items.reduce((sum,item) => sum + (item.active ? Math.max(item.stock,0) : 0),0),
            inactive:items.reduce((sum,item) => sum + (!item.active ? Math.max(item.stock,0) : 0),0),
          }};
        })} />
    </div>
  </>;
}

const movementNames: Record<string,string> = {OPENING_STOCK:"Opening Stock",STOCK_IN:"Stock In",SALE_ISSUE:"Sale Deduction",RETURN_RESTOCK:"Return Restoration",
  MANUAL_ADJUSTMENT:"Adjustment",REVERSAL:"Reversal",DELETION_RESTOCK:"Deletion Restock"};
async function MovementHistory({params,product}: {params:InventoryParams;product?:string}) {
  const path = product ? "/products/" + product : "/products/movements";
  const records = await prisma.inventoryMovement.findMany({ where:inventoryMovementWhere(params,product), orderBy:[{postingOrder:{sort:"desc",nulls:"last"}},{createdAt:"desc"},{id:"desc"}],
    skip:(inventoryPage(params)-1)*pageLength,take:pageLength+1, include:{actor:{select:{username:true}},inventoryCommand:{select:{reference:true}},sale:{select:{billNumber:true}}} });
  return <>
    <InventoryToolbar placeholder="Product, brand, bill or reference" filters={[inventoryFilter("type","Movement type",Object.entries(movementNames))]}>
      <InventoryAdvancedFilters action={path} resetHref={product ? path + "?tab=movements" : path}
        values={Object.fromEntries(Object.entries(params).flatMap(([name,value]) => typeof value === "string" ? [[name,value]] : []))}
        fields={[{name:"actor",label:"Recorded by"}, {name:"brand",label:"Brand"}, {name:"from",label:"From",type:"date"}, {name:"to",label:"To",type:"date"}]} />
      <InventoryExport params={params} product={product} scope="movements"/>
      {!product && <InventoryBackLink />}
    </InventoryToolbar>
    <InventoryTable path={path} params={params} columns={[{key:"item",header:"Product / brand"},{key:"type",header:"Movement"},
      {key:"quantity",header:"Units",align:"right"},{key:"balance",header:"Balance"},{key:"date",header:"Business date"},
      {key:"recorded",header:"Recorded"},{key:"actor",header:"Recorded by"},{key:"detail",header:"Details"}]}
      rows={records.map(row=>({id:row.id,cells:{item:[row.productNameSnapshot,row.brandNameSnapshot].filter(Boolean).join(" · "),
        type:row.type==="MANUAL_ADJUSTMENT"?(row.direction==="IN"?"Adjustment Increase":"Adjustment Decrease"):movementNames[row.type],
        quantity:<span className={`font-semibold tabular-nums ${row.direction === "IN" ? "text-emerald-800 dark:text-emerald-300" : "text-foreground"}`}>{row.direction==="IN"?"+":"−"}{row.quantity}</span>,
        balance:row.previousStock===null?"—":<span className="tabular-nums">{row.previousStock} to <strong>{row.resultingStock}</strong></span>,
        date:row.businessDate?date(row.businessDate):"—",recorded:timestamp(row.createdAt),actor:row.actor.username,
        detail:<Popover><PopoverTrigger render={<Button type="button" size="xs" variant="outline">View movement</Button>} />
          <PopoverContent align="end" className="w-72 max-w-[calc(100vw-2rem)]">
            <PopoverTitle>{row.productNameSnapshot}{row.brandNameSnapshot ? " · " + row.brandNameSnapshot : ""}</PopoverTitle>
            <dl className="space-y-2 text-xs">
              <div><dt className="text-muted-foreground">Movement cost</dt><dd>{row.movementCost ? inventoryMoney(row.movementCost.toFixed(2)) : "Not recorded"}</dd></div>
              {row.resultingKnownCost && <div><dt className="text-muted-foreground">Resulting {row.resultingCostKnown ? "inventory cost" : "known subtotal"}</dt><dd>{inventoryMoney(row.resultingKnownCost.toFixed(2))}</dd></div>}
              <div><dt className="text-muted-foreground">Reason or notes</dt><dd className="wrap-anywhere">{row.reason ?? "—"}</dd></div>
              <div><dt className="text-muted-foreground">Reference</dt><dd className="wrap-anywhere">{row.inventoryCommand?.reference || (row.sale?.billNumber ? "Bill " + row.sale.billNumber : row.inventoryCommandId || row.originatingEventKey)}</dd></div>
            </dl>
          </PopoverContent>
        </Popover>}}))} />
  </>;
}

async function Prices({ params, productId }: {params:InventoryParams;productId:string}) {
  const brand = inventoryParam(params,"q");
  const variant = inventoryParam(params,"variant");
  const records = await prisma.productPriceChange.findMany({ where:{productId,...(variant ? {productBrandId:variant === "base" ? null : variant} : {}),...(brand?{productBrand:{brand:{name:{contains:brand,mode:"insensitive"}}}}:{})},
    orderBy:[{createdAt:"desc"},{id:"desc"}],skip:(inventoryPage(params)-1)*pageLength,take:pageLength+1,
    include:{productBrand:{include:{brand:true}},command:{include:{actor:{select:{username:true}}}}} });
  return <><InventoryToolbar placeholder="Find a brand"><InventoryExport params={params} scope="prices" product={productId}/></InventoryToolbar>
    <InventoryTable path={"/products/"+productId} params={params} columns={[{key:"brand",header:"Brand"},{key:"priceType",header:"Price type"},{key:"from",header:"Previous price"},
      {key:"to",header:"New price"},{key:"actor",header:"Changed by"},{key:"date",header:"Recorded"},{key:"reason",header:"Reason"}]}
      rows={records.map(row=>({id:row.id,cells:{brand:row.productBrand?.brand.name??"Unbranded",priceType:row.priceType === "BUYING" ? "Actual buying" : row.priceType === "BUYING_REFERENCE" ? "Buying reference" : "Selling",from:row.previousPrice ? inventoryMoney(row.previousPrice.toFixed(2)) : "Not recorded",
        to:inventoryMoney(row.newPrice.toFixed(2)),actor:row.command.actor.username,date:timestamp(row.createdAt),reason:row.reason??"—"}}))}/>
  </>;
}
async function HistoricalSales({ productId,params }:{productId:string;params:InventoryParams}) {
  const records = await prisma.saleItem.findMany({where:{productId}, orderBy:[{sale:{saleDate:"desc"}},{id:"desc"}],
    skip:(inventoryPage(params)-1)*pageLength,take:pageLength+1,include:{sale:{select:{billNumber:true,saleDate:true,status:true}}}});
  return <InventoryTable path={"/products/"+productId} params={params} columns={[{key:"bill",header:"Bill"},{key:"product",header:"Product at sale"},
    {key:"quantity",header:"Quantity"},{key:"price",header:"Unit price"},{key:"date",header:"Sale date"},{key:"status",header:"Sale status"}]}
    rows={records.map(row=>({id:row.id,cells:{bill:<Link className="text-primary underline" href={"/sales?q="+encodeURIComponent(row.sale.billNumber)}>{row.sale.billNumber}</Link>,
      product:row.productName,quantity:row.quantity,price:inventoryMoney(row.unitPrice.toFixed(2)),date:date(row.sale.saleDate),status:row.sale.status}}))}/>;
}
async function LifecycleHistory({ productId,params }:{productId:string;params:InventoryParams}) {
  const records = await prisma.auditLog.findMany({where:{entityType:"Product",entityId:productId,action:"PRODUCT_LIFECYCLE"},
    orderBy:[{createdAt:"desc"},{id:"desc"}],skip:(inventoryPage(params)-1)*pageLength,take:pageLength+1,
    select:{id:true,reason:true,afterData:true,createdAt:true,user:{select:{username:true}}}});
  return <InventoryTable path={"/products/"+productId} params={params} columns={[{key:"event",header:"Event"},{key:"reason",header:"Reason"},
    {key:"recorded",header:"Recorded"},{key:"actor",header:"Actor"}]} rows={records.map(row=>({id:row.id,cells:{
      event:(row.afterData as {active?:boolean}|null)?.active?"Reactivated":"Deactivated",reason:row.reason??"—",recorded:timestamp(row.createdAt),actor:row.user?.username??"—",
    }}))}/>;
}

