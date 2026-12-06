import ExcelJS from "exceljs";
import { getActiveSession } from "@/lib/auth-guards";
import { prisma } from "@/lib/prisma";
import { inventoryDirectory, inventoryMovementWhere, inventoryParam, inventoryStatus, matchingStock, type InventoryParams } from "@/lib/inventory-views";
import { stockProductSelect, type InventoryResult } from "@/lib/product-inventory";
import { productHeaders, receiptHeaders } from "@/lib/product-import";

const cap = 5_000;
type Cell = string | number | null;
const plain = (text: Cell) => String(text ?? "");
const csvCell = (cell: Cell) => {
  let value = plain(cell);
  if (typeof cell === "string" && /^(?:[\t\r\n]|[\s\u0000-\u001f]*[=+\-@])/.test(value)) value = "'" + value;
  return '"' + value.replaceAll('"', '""') + '"';
};
async function download(headers: string[], rows: Cell[][], filename: string, excel: boolean, template = false) {
  if (rows.length > cap) return Response.json({error:"Narrow your filters to at most 5,000 rows."},{status:400});
  if (!excel) return new Response("\ufeff" + [headers,...rows].map(row=>row.map(csvCell).join(",")).join("\r\n"),{
    headers:{"content-type":"text/csv; charset=utf-8","content-disposition":`attachment; filename="${filename}.csv"`,"cache-control":"no-store"},
  });
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Inventory");
  sheet.addRow(headers).font = { bold: true };
  for (const row of rows) sheet.addRow(row);
  sheet.columns.forEach(column => { column.width = 24; });
  sheet.views=[{state:"frozen",ySplit:1}];
  if (template) {
    const instructions=workbook.addWorksheet("Instructions");
    instructions.addRow(["Use the Inventory sheet. Replace the synthetic example rows with your own records."]);
    instructions.addRow(["Keep the headings, use plain values, and review every row before confirming."]);
    if (filename === "product-registration-template") {
      instructions.addRow(["Required fields: Product Name and a positive Selling Price on each row."]);
      instructions.addRow(["Buying Price: enter a positive amount, or leave blank if unavailable. Do not enter zero."]);
      instructions.addRow(["Opening Stock: leave blank if uncounted, enter 0 only when confirmed empty."]);
      instructions.addRow(["Brand and Category are optional. Leave Low Stock Threshold blank for the default of zero."]);
    }
    instructions.getColumn(1).width=105;
  }
  const output = await workbook.xlsx.writeBuffer();
  return new Response(new Uint8Array(output),{headers:{
    "content-type":"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "content-disposition":`attachment; filename="${filename}.xlsx"`,"cache-control":"no-store",
  }});
}
async function authorizeExport() {
  const session = await getActiveSession();
  if (!session) return Response.json({error:"Sign in to export inventory."},{status:401});
  if (session.user.role!=="ADMIN") return Response.json({error:"Administrator access is required."},{status:403});
}

export async function GET(request:Request) {
  const denied = await authorizeExport();
  if (denied) return denied;
  return exportInventory(Object.fromEntries(new URL(request.url).searchParams));
}

export async function POST(request: Request) {
  const denied = await authorizeExport();
  if (denied) return denied;
  const payload = await request.json().catch(() => null);
  if (!payload || !["products","brands","categories"].includes(payload.scope) || !["xlsx","csv"].includes(payload.format) ||
    !Array.isArray(payload.ids) || !payload.ids.length || payload.ids.length > cap ||
    payload.ids.some((id: unknown) => typeof id !== "string" || !/^[\w-]{1,150}$/.test(id)) ||
    new Set(payload.ids).size !== payload.ids.length) {
    return Response.json({error:"Select a valid set of up to 5,000 records."},{status:400});
  }
  return exportInventory({scope:payload.scope,format:payload.format}, payload.ids);
}

async function exportInventory(params:InventoryParams, ids?: string[]) {
  try {
    const scope=inventoryParam(params,"scope"), product=inventoryParam(params,"product"), excel=inventoryParam(params,"format")==="xlsx";
    if (scope==="template") {
      const stocks=inventoryParam(params,"kind")==="STOCK_IMPORT";
      return download(stocks?receiptHeaders:productHeaders,stocks?[["Example Chair","",10,"3500.00","","Example reference"]]:
        [["Example Washer","Example Brand","Appliances","","125000.00",null,null,""],["Example Washer","Second Brand","Appliances","110000.00","135000.00",0,3,"2500.00"],["Example Chair","","Furniture","3500.00","4500.00",30,10,"0.00"]],
        stocks?"stock-receipt-template":"product-registration-template",true,true);
    }
    if (scope==="products") {
      const products=product || ids ? await prisma.product.findMany({where:{id:ids ? {in:ids} : product}, select:{...stockProductSelect,category:{select:{name:true}},openingBaseline:true},orderBy:[{name:"asc"},{id:"asc"}]}):
        await inventoryDirectory(params,cap+1,0);
      if (ids && products.length !== ids.length) return Response.json({error:"Some selected products are unavailable. Review your selection."},{status:404});
      if(products.length>cap) return Response.json({error:"Narrow the product filter before exporting."},{status:400});
      const rows:Cell[][]=[];
      for(const product of products) {
        const items=matchingStock(product,params);
        for(const item of items) rows.push([product.id,product.name,item.brandName,product.category?.name??null,item.price,item.stockInitialized?item.stock:null,item.threshold,
          item.stockInitialized ? item.active ? inventoryStatus(item.stock,item.threshold) : "Unavailable" : "Not recorded",item.active?"Active":"Inactive",item.buyingPrice,item.buyingReference,item.averageInventoryCost,item.inventoryCostKnown?item.knownInventoryCost:null]);
        if(product.productBrands.length&&product.stockQuantity!==0&&!inventoryParam(params,"brand")&&!inventoryParam(params,"stock"))
          rows.push([product.id,product.name,"Legacy parent",product.category?.name??null,null,product.stockQuantity,null,"Unavailable","Legacy"]);
      }
      return download(["Product ID","Product","Brand","Category","Selling price (LKR)","On hand","Low threshold","Stock status","Availability","Latest buying price","Buying reference","Average cost","Inventory cost"],rows,"products-stock",excel);
    }
    if (scope === "brands" || scope === "categories") {
      const status = inventoryParam(params,"status");
      const args = { where: ids ? { id:{in:ids} } : { name:{contains:inventoryParam(params,"q"),mode:"insensitive" as const},
        ...(status ? {isActive:status === "active"} : {}) }, orderBy:[{name:"asc" as const},{id:"asc" as const}], take:cap+1 };
      if (scope === "brands") {
        const brands = await prisma.brand.findMany({...args,select:{id:true,name:true,isActive:true,productBrands:{select:{stockQuantity:true,stockInitialized:true}}}});
        if (ids && brands.length !== ids.length) return Response.json({error:"Some selected brands are unavailable."},{status:404});
        return download(["Brand ID","Brand","Status","Associated products","Recorded units on hand","Uninitialized items"], brands.map(row => [
          row.id,row.name,row.isActive ? "Active" : "Inactive",row.productBrands.length,
          row.productBrands.length && row.productBrands.every(variant => !variant.stockInitialized) ? null : row.productBrands.reduce((sum, variant) => sum + variant.stockQuantity, 0),
          row.productBrands.filter(variant => !variant.stockInitialized).length,
        ]),"brands",excel);
      }
      const categories = await prisma.productCategory.findMany({...args,select:{id:true,name:true,isActive:true,_count:{select:{products:true}}}});
      if (ids && categories.length !== ids.length) return Response.json({error:"Some selected categories are unavailable."},{status:404});
      return download(["Category ID","Category","Status","Associated products"], categories.map(row => [
        row.id,row.name,row.isActive ? "Active" : "Inactive",row._count.products,
      ]),"categories",excel);
    }
    if(scope==="movements") {
      const rows=await prisma.inventoryMovement.findMany({where:inventoryMovementWhere(params,product||undefined),take:cap+1,
        orderBy:[{postingOrder:{sort:"desc",nulls:"last"}},{createdAt:"desc"},{id:"desc"}],include:{actor:{select:{username:true}},inventoryCommand:{select:{reference:true,kind:true}},sale:{select:{billNumber:true}}}});
      return download(["Product","Brand","Type","Direction","Quantity","Previous stock","Resulting stock","Business date","Recorded at (UTC)","Recorded by","Reference","Notes","Cost basis","Movement cost","Prior known subtotal","Resulting known subtotal","Fully costed","Purchase unit cost"],
        rows.map(row=>{
          const initializesStock = row.inventoryCommand?.kind === "STOCK_INITIALIZATION";
          return [row.productNameSnapshot,row.brandNameSnapshot,initializesStock?"STOCK_INITIALIZATION":row.type,row.direction,row.quantity,initializesStock?null:row.previousStock,row.resultingStock,
            row.businessDate?.toISOString().slice(0,10)??null,row.createdAt.toISOString(),row.actor.username,row.inventoryCommand?.reference??row.inventoryCommandId??row.sale?.billNumber??null,row.reason,row.costBasis,row.movementCost?.toFixed(2)??null,
            initializesStock?null:row.previousKnownCost?.toFixed(2)??null,
            !row.resultingCostKnown&&row.resultingKnownCost?.isZero()?null:row.resultingKnownCost?.toFixed(2)??null,
            row.resultingCostKnown===null?null:row.resultingCostKnown?"Yes":"No",row.purchaseUnitCost?.toFixed(2)??null];
        }),
        "stock-movements",excel);
    }
    if(scope==="prices"&&product){
      const q=inventoryParam(params,"q"), variant=inventoryParam(params,"variant");
      const rows=await prisma.productPriceChange.findMany({where:{productId:product,...(variant?{productBrandId:variant==="base"?null:variant}:{}),...(q?{productBrand:{brand:{name:{contains:q,mode:"insensitive"}}}}:{})},
        take:cap+1,orderBy:[{createdAt:"desc"},{id:"desc"}],include:{productBrand:{include:{brand:true}},command:{include:{actor:{select:{username:true}}}},product:{select:{name:true}}}});
      return download(["Product","Brand","Price type","Previous price (LKR)","New price (LKR)","Recorded at (UTC)","Changed by","Reason"],
        rows.map(row=>[row.product.name,row.productBrand?.brand.name??null,row.priceType,(row.previousPrice?.toFixed(2) ?? null),row.newPrice.toFixed(2),row.createdAt.toISOString(),row.command.actor.username,row.reason]),"price-history",excel);
    }
    if(scope==="imports") {
      const kind=inventoryParam(params,"kind"), q=inventoryParam(params,"q"), id=inventoryParam(params,"id");
      const rows=await prisma.inventoryCommand.findMany({where:{kind:{in:kind==="PRODUCT_IMPORT"||kind==="STOCK_IMPORT"?[kind]:["PRODUCT_IMPORT","STOCK_IMPORT"]},
        ...(id?{id}:{}),...(q?{filename:{contains:q,mode:"insensitive"}}:{})},take:cap+1,orderBy:[{createdAt:"desc"},{id:"desc"}],include:{actor:{select:{username:true}}}});
      return download(["Reference","Workbook","Import type","Recorded by","Recorded at (UTC)","Rows","Products","Variants","Stock items","Recorded units","Uninitialized items","Outcome"],
        rows.map(row=>{const result=row.result as InventoryResult;return [row.id,row.filename,row.kind,row.actor.username,row.createdAt.toISOString(),
          result.rows??null,result.products??null,result.variants??null,result.items??null,result.units??null,result.deferred??null,"Committed"];}),"inventory-import-history",excel);
    }
    return Response.json({error:"Unknown export scope."},{status:400});
  } catch {
    return Response.json({error:"Unable to generate the inventory export."},{status:500});
  }
}
