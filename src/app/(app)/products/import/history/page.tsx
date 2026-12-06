import { DirectoryContent } from "@/components/layout/page-workspace";
import { directoryWindow } from "@/lib/directory-pagination";
import { Suspense } from "react";
import { prisma } from "@/lib/prisma";
import { inventoryAccess, inventoryParam, type InventoryParams } from "@/lib/inventory-views";
import { InventoryBackLink, InventoryExport, InventoryState, InventoryTable, InventoryToolbar, inventoryFilter, inventoryLink } from "../../inventory-table";
import type { InventoryResult } from "@/lib/product-inventory";
export default function ImportHistory({ searchParams }: { searchParams: Promise<InventoryParams> }) {
  return <Suspense fallback={<p role="status">Loading import history…</p>}><Content searchParams={searchParams} /></Suspense>;
}
async function Content({ searchParams }: { searchParams: Promise<InventoryParams> }) {
  await inventoryAccess();
  const params = await searchParams;
  const q = inventoryParam(params,"q"), id = inventoryParam(params,"id"), kind = inventoryParam(params,"kind");
  const where = {kind:{in:kind==="PRODUCT_IMPORT"||kind==="STOCK_IMPORT"?[kind]:["PRODUCT_IMPORT","STOCK_IMPORT"]},
    ...(id?{id}:{}),...(q?{filename:{contains:q,mode:"insensitive" as const}}:{})};
  const window = directoryWindow(params, await prisma.inventoryCommand.count({ where }));
  const rows = await prisma.inventoryCommand.findMany({ where, orderBy:[{createdAt:"desc"},{id:"desc"}],
    skip:window.skip,take:window.take,include:{actor:{select:{username:true}}}});
  return <DirectoryContent><InventoryToolbar placeholder="Find by workbook filename" filters={[inventoryFilter("kind","Import type",[["PRODUCT_IMPORT","Products"],["STOCK_IMPORT","Stock receipts"]])]}>
    {id && inventoryLink("/products/import/history","All imports")}<InventoryExport params={params} scope="imports" /><InventoryBackLink href="/products/import">Import products</InventoryBackLink></InventoryToolbar>
    <InventoryTable path="/products/import/history" params={params} window={window} fillHeight columns={[{key:"file",header:"Workbook"},{key:"type",header:"Type"},
      {key:"actor",header:"Imported by"},{key:"date",header:"Recorded"},{key:"rows",header:"Rows"},{key:"summary",header:"Result"},{key:"detail",header:"Details"}]}
      rows={rows.map(row=>{const result=row.result as InventoryResult;return {id:row.id,cells:{
        file:<span className="font-medium">{row.filename??"—"}</span>,type:row.kind==="STOCK_IMPORT"?"Stock receipt":"Product import",actor:row.actor.username,
        date:row.createdAt.toLocaleString("en-LK",{timeZone:"Asia/Colombo",dateStyle:"medium",timeStyle:"short"}), rows:result.rows??"—",
        summary:<div><InventoryState tone="good">Committed</InventoryState><p className="mt-0.5 tabular-nums text-muted-foreground">{row.kind==="STOCK_IMPORT"?
          `${result.items} items · ${result.units} units`:`${result.products} products · ${result.variants} variants · ${result.units} recorded units${result.deferred ? ` · ${result.deferred} uninitialized items` : ""}`}</p></div>,
        detail:<details className="max-w-72 whitespace-normal"><summary className="cursor-pointer text-primary">Import details</summary>
          <p className="wrap-anywhere">Reference {row.id}</p>{row.kind==="STOCK_IMPORT"&&inventoryLink("/products/movements?q="+row.id,"Stock movements")}
        </details>,
      }};})}/>
  </DirectoryContent>;
}
