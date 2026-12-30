import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { collectionDate, collectionDay, collectionDayMs } from "@/lib/collection-money";
import { directoryWindow } from "@/lib/directory-pagination";
import { type ReportFilters } from "@/lib/business-report-policy";
import { commissionBalances } from "@/lib/employee-commission-balances";
import { vehicleMaintenanceStatus } from "@/lib/vehicle-management";
export { reportAgingBand, reportCategories, validateReportFilters, ReportFilterError } from "@/lib/business-report-policy";
export type { ReportCategory, ReportFilters } from "@/lib/business-report-policy";

export type ReportRow = { id: string; cells: Record<string, string | number | null> };
export type EmployeeCommissionReportDto = {
  employeeId: string; employeeLabel: string; currentStatus: string; earnings: string; totalEarned: string; paid: string; unpaid: string;
  unresolvedSources: string; postedReceipts: string; voidedReceipts: string; confirmedCash: string; assumedSettlement: string;
  reversedAssumption: string; creditTransfer: string; detailRows: ReportRow[]; totalRows: number; notices: string[];
};
export type BusinessReport = {
  generatedAt: string;
  filters: ReportFilters;
  summary: { label: string; value: string; note: string; format: "currency" | "count" }[];
  rows: ReportRow[];
  totalRows: number;
  trends: { label: string; value: string }[];
  secondaryTitle: string;
  secondaryTrends: { label: string; value: string }[];
  tertiaryTitle: string;
  tertiaryTrends: { label: string; value: string }[];
  groups: { label: string; value: string }[];
  notices: string[];
  employeeCommission?: EmployeeCommissionReportDto;
};
export const MAX_BUSINESS_REPORT_EXPORT_ROWS = 10_000;
export class ReportExportLimitError extends Error {
  constructor(readonly rowCount: number, readonly limit: number) {
    super(`This report contains ${rowCount.toLocaleString()} rows. Narrow the filters to ${limit.toLocaleString()} rows or fewer before downloading CSV.`);
    this.name = "ReportExportLimitError";
  }
}

type NumericRow = Record<string, string | number | bigint | boolean | Prisma.Decimal | null>;
const zero = "0.00";
function money(value: unknown) {
  if (value == null) return zero;
  try { return new Prisma.Decimal(String(value)).toFixed(2); } catch { return zero; }
}
function summary(label: string, value: unknown, note: string) { return { label, value: money(value), note, format: "currency" as const }; }
function countSummary(label: string, value: unknown, note: string) { return { label, value: String(value ?? 0), note, format: "count" as const }; }

function windowParams(filters: ReportFilters, total: number) {
  return directoryWindow({ page: String(filters.page), size: String(filters.size) }, total);
}

function resultWindow(filters: ReportFilters, total: number, exportLimit?: number) {
  if (exportLimit !== undefined) {
    if (total > exportLimit) throw new ReportExportLimitError(total, exportLimit);
    return { take: exportLimit, skip: 0 };
  }
  return windowParams(filters, total);
}

async function salesGroups(tx: Prisma.TransactionClient, f: ReportFilters, from: Date, to: Date, pattern: string, saleStatus: Prisma.Sql, saleSearch: Prisma.Sql) {
  if (f.groupBy === "product") return tx.$queryRaw<NumericRow[]>`SELECT i."productName"||coalesce(' / '||b.name,'') label,sum(i."lineTotal") value
    FROM "SaleItem" i JOIN "Sale" s ON s.id=i."saleId" JOIN "Customer" c ON c.id=s."customerId" LEFT JOIN "ProductBrand" pb ON pb.id=i."productBrandId" LEFT JOIN "Brand" b ON b.id=pb."brandId"
    WHERE i.effective AND s."saleDate">=${from} AND s."saleDate"<${to} AND s.status IN ('ACTIVE','PAID','WRITTEN_OFF') ${saleStatus} ${saleSearch} GROUP BY 1 ORDER BY value DESC LIMIT 10`;
  if (f.groupBy === "area") return tx.$queryRaw<NumericRow[]>`SELECT CASE WHEN cs.area IS NOT NULL THEN 'Bill recorded: '||cs.area
    WHEN c.area IS NOT NULL THEN 'Current customer: '||c.area ELSE 'Not recorded' END label,sum(s."totalAmount") value FROM "Sale" s JOIN "Customer" c ON c.id=s."customerId"
    LEFT JOIN "SaleCustomerSnapshot" cs ON cs."saleId"=s.id WHERE s."saleDate">=${from} AND s."saleDate"<${to}
    AND s.status IN ('ACTIVE','PAID','WRITTEN_OFF') ${saleStatus} ${saleSearch} GROUP BY 1 ORDER BY value DESC LIMIT 10`;
  if (f.groupBy === "status") return tx.$queryRaw<NumericRow[]>`SELECT s.status::text label,sum(s."totalAmount") value FROM "Sale" s
    JOIN "Customer" c ON c.id=s."customerId" WHERE s."saleDate">=${from} AND s."saleDate"<${to} ${saleStatus} ${saleSearch} GROUP BY 1 ORDER BY value DESC`;
  return tx.$queryRaw<NumericRow[]>`SELECT coalesce(e."fullName",'Unassigned') label,sum(s."totalAmount") value FROM "Sale" s
    JOIN "Customer" c ON c.id=s."customerId" LEFT JOIN "Employee" e ON e.id=s."salesEmployeeId" WHERE s."saleDate">=${from} AND s."saleDate"<${to}
    AND s.status IN ('ACTIVE','PAID','WRITTEN_OFF') ${saleStatus} ${saleSearch} GROUP BY 1 ORDER BY value DESC LIMIT 10`;
}

async function collectionGroups(tx: Prisma.TransactionClient, f: ReportFilters, from: Date, to: Date, pattern: string) {
  if (f.groupBy === "method") return tx.$queryRaw<NumericRow[]>`SELECT coalesce(p.method::text,'Unrecorded method') label,sum(p.amount) value FROM "Payment" p
    JOIN "Sale" s ON s.id=p."saleId" JOIN "Customer" c ON c.id=s."customerId" JOIN "Employee" e ON e.id=p."collectedById"
    WHERE p.status='POSTED' AND p."paymentDate">=${from} AND p."paymentDate"<${to} ${f.query ? Prisma.sql`AND (s."billNumber" ILIKE ${pattern} OR c."fullName" ILIKE ${pattern} OR e."fullName" ILIKE ${pattern})` : Prisma.empty} GROUP BY 1 ORDER BY value DESC`;
  if (f.groupBy === "area") return tx.$queryRaw<NumericRow[]>`SELECT CASE WHEN cs.area IS NOT NULL THEN 'Bill recorded: '||cs.area
    WHEN c.area IS NOT NULL THEN 'Current customer: '||c.area ELSE 'Not recorded' END label,sum(p.amount) value
    FROM "Payment" p JOIN "Sale" s ON s.id=p."saleId" JOIN "Customer" c ON c.id=s."customerId" LEFT JOIN "SaleCustomerSnapshot" cs ON cs."saleId"=s.id
    JOIN "Employee" e ON e.id=p."collectedById"
    WHERE p.status='POSTED' AND p."paymentDate">=${from} AND p."paymentDate"<${to} ${f.query ? Prisma.sql`AND (s."billNumber" ILIKE ${pattern} OR c."fullName" ILIKE ${pattern} OR e."fullName" ILIKE ${pattern})` : Prisma.empty} GROUP BY 1 ORDER BY value DESC LIMIT 10`;
  if (f.groupBy === "status") return tx.$queryRaw<NumericRow[]>`SELECT p.status::text label,sum(p.amount) value FROM "Payment" p
    JOIN "Sale" s ON s.id=p."saleId" JOIN "Customer" c ON c.id=s."customerId" JOIN "Employee" e ON e.id=p."collectedById"
    WHERE p."paymentDate">=${from} AND p."paymentDate"<${to} ${f.query ? Prisma.sql`AND (s."billNumber" ILIKE ${pattern} OR c."fullName" ILIKE ${pattern} OR e."fullName" ILIKE ${pattern})` : Prisma.empty} GROUP BY 1 ORDER BY value DESC`;
  return tx.$queryRaw<NumericRow[]>`SELECT coalesce(e."fullName",'Unknown collector') label,sum(p.amount) value FROM "Payment" p
    JOIN "Employee" e ON e.id=p."collectedById" JOIN "Sale" s ON s.id=p."saleId" JOIN "Customer" c ON c.id=s."customerId"
    WHERE p.status='POSTED' AND p."paymentDate">=${from} AND p."paymentDate"<${to}
      ${f.query ? Prisma.sql`AND (s."billNumber" ILIKE ${pattern} OR c."fullName" ILIKE ${pattern} OR e."fullName" ILIKE ${pattern})` : Prisma.empty}
    GROUP BY 1 ORDER BY value DESC LIMIT 10`;
}

function receivableObligations(pattern: string, query: string, today: string) {
  return Prisma.sql`paid AS (SELECT "saleId",sum(amount) amount FROM "Payment" WHERE status='POSTED' GROUP BY "saleId"),
    payment_allocated AS (SELECT a."paymentId",sum(a.amount) amount FROM "PaymentAllocation" a JOIN "Payment" p ON p.id=a."paymentId" AND p.status='POSTED' GROUP BY a."paymentId"),
    allocated AS (SELECT a."installmentId",sum(a.amount) amount,bool_and(p."saleId"=i."saleId" AND pa.amount<=p.amount) valid
      FROM "PaymentAllocation" a JOIN "Payment" p ON p.id=a."paymentId" AND p.status='POSTED' JOIN payment_allocated pa ON pa."paymentId"=p.id
      JOIN "Installment" i ON i.id=a."installmentId" GROUP BY a."installmentId"),
    scope AS (SELECT s.id sale_id,s."billNumber" bill,c.id customer_id,c."fullName" customer,s."totalAmount"-s."advancePayment"-coalesce(p.amount,0) parent_due
      FROM "Sale" s JOIN "Customer" c ON c.id=s."customerId" LEFT JOIN paid p ON p."saleId"=s.id
      WHERE s.status='ACTIVE' ${query ? Prisma.sql`AND (s."billNumber" ILIKE ${pattern} OR c."fullName" ILIKE ${pattern})` : Prisma.empty}),
    obligations AS (SELECT scope.sale_id,scope.bill,scope.customer_id,scope.customer,scope.parent_due,i.id,i."installmentNumber",
      i."dueDate"::date due_day,i."scheduledAmount" scheduled,coalesce(a.amount,0) allocated,
      i."scheduledAmount"-coalesce(a.amount,0) unpaid,
      (coalesce(a.valid,true) AND i."scheduledAmount">=coalesce(a.amount,0) AND i."scheduledAmount">=0 AND scope.parent_due>=0) valid
      FROM scope JOIN "Installment" i ON i."saleId"=scope.sale_id AND i."scheduleCurrent" LEFT JOIN allocated a ON a."installmentId"=i.id),
    schedules AS (SELECT sale_id,max(parent_due) parent_due,sum(unpaid) schedule_due,bool_and(valid) valid FROM obligations GROUP BY sale_id),
    eligible AS (SELECT sale_id FROM schedules WHERE valid AND schedule_due=parent_due),
    report_obligations AS (SELECT o.*,
      CASE WHEN o.due_day>=${today}::date THEN 'Not yet overdue'
        WHEN ${today}::date-o.due_day<=30 THEN '1–30 days'
        WHEN ${today}::date-o.due_day<=60 THEN '31–60 days'
        WHEN ${today}::date-o.due_day<=90 THEN '61–90 days' ELSE 'Over 90 days' END AS "agingBand"
      FROM obligations o JOIN eligible e ON e.sale_id=o.sale_id WHERE o.unpaid>0)`;
}

export async function businessReport(filters: ReportFilters, options: { exportLimit?: number } = {}): Promise<BusinessReport> {
  if (options.exportLimit !== undefined && (!Number.isInteger(options.exportLimit) || options.exportLimit < 1 || options.exportLimit > MAX_BUSINESS_REPORT_EXPORT_ROWS)) {
    throw new RangeError("Business report export limit is outside the approved range.");
  }
  const from = collectionDate(filters.from)!;
  const toExclusive = new Date(collectionDate(filters.to)!.valueOf() + collectionDayMs);
  const today = collectionDay();
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SET TRANSACTION READ ONLY`;
    const [transactionMode] = await tx.$queryRaw<{ mode: string }[]>`SELECT current_setting('transaction_read_only') AS mode`;
    if (transactionMode?.mode !== "on") throw new Error("Report database transaction is not read-only.");
    const result = await queryReport(tx, filters, from, toExclusive, today, options.exportLimit);
    const [cutoff] = await tx.$queryRaw<{ generatedAt: Date }[]>`SELECT transaction_timestamp() AS "generatedAt"`;
    return { generatedAt: cutoff.generatedAt.toISOString(), filters, ...result };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 20_000 });
}

async function queryReport(tx: Prisma.TransactionClient, f: ReportFilters, from: Date, to: Date, today: string, exportLimit?: number) {
  const pattern = `%${f.query.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
  if (f.category === "inventory") {
    const count=Number((await tx.$queryRaw<{count:bigint}[]>`SELECT ${f.groupBy === "stock" ? Prisma.sql`(SELECT count(*) FROM (SELECT p.id,p.id product_id,p.name product,coalesce(c.name,'') label FROM "Product" p LEFT JOIN "ProductCategory" c ON c.id=p."categoryId" WHERE NOT EXISTS(SELECT 1 FROM "ProductBrand" v WHERE v."productId"=p.id) UNION ALL SELECT v.id,p.id,p.name,b.name FROM "ProductBrand" v JOIN "Product" p ON p.id=v."productId" JOIN "Brand" b ON b.id=v."brandId") q WHERE (${f.productId?Prisma.sql`q.id=${f.productId} OR q.product_id=${f.productId}`:Prisma.sql`true`}) AND (${f.query?Prisma.sql`q.product ILIKE ${pattern} OR q.label ILIKE ${pattern}`:Prisma.sql`true`}))` : Prisma.sql`(SELECT count(*) FROM "InventoryMovement" m WHERE ${f.dateBasis === "business" ? Prisma.sql`m."businessDate">=${f.from}::date AND m."businessDate"<=${f.to}::date` : Prisma.sql`m."createdAt">=${from} AND m."createdAt"<${to}`} AND (${f.productId ? Prisma.sql`m."productId"=${f.productId} OR m."productBrandId"=${f.productId}` : Prisma.sql`true`}) AND (${f.type?Prisma.sql`m.type::text=${f.type}`:Prisma.sql`true`}) AND (${f.query ? Prisma.sql`m."productNameSnapshot" ILIKE ${pattern} OR coalesce(m."brandNameSnapshot",'') ILIKE ${pattern}` : Prisma.sql`true`}))`} AS count`)[0]?.count??0);
    const window=resultWindow(f,count,exportLimit);
    const rows = f.groupBy === "stock" ? await tx.$queryRaw<NumericRow[]>`WITH pools AS (
      SELECT p.id,p.id product_id,p.name product,coalesce(c.name,'Uncategorized') category,NULL::text variant,p."isActive" active,p."stockQuantity" quantity,p."stockInitialized" initialized,p."lowStockThreshold" threshold,p."knownInventoryCost" cost,p."inventoryCostKnown" cost_known
      FROM "Product" p LEFT JOIN "ProductCategory" c ON c.id=p."categoryId" WHERE NOT EXISTS(SELECT 1 FROM "ProductBrand" v WHERE v."productId"=p.id)
      UNION ALL SELECT v.id,p.id,p.name,coalesce(c.name,'Uncategorized'),b.name,p."isActive" AND v."isActive" AND b."isActive",v."stockQuantity",v."stockInitialized",v."lowStockThreshold",v."knownInventoryCost",v."inventoryCostKnown"
      FROM "ProductBrand" v JOIN "Product" p ON p.id=v."productId" JOIN "Brand" b ON b.id=v."brandId" LEFT JOIN "ProductCategory" c ON c.id=p."categoryId"
    ) SELECT id,product,category,coalesce(variant,'Product pool') variant,CASE WHEN active THEN 'Active' ELSE 'Inactive' END status,quantity,CASE WHEN initialized THEN 'Initialized' ELSE 'Uninitialized' END initialized,
      CASE WHEN NOT initialized OR (quantity<>0 AND NOT cost_known) THEN NULL ELSE cost END known_cost,
      CASE WHEN NOT initialized OR (quantity<>0 AND NOT cost_known) THEN 'UNKNOWN' ELSE 'KNOWN' END cost_status,
      CASE WHEN initialized AND quantity<=0 THEN 'Out of stock' WHEN NOT initialized THEN 'Not recorded' WHEN quantity<=threshold THEN 'Low stock' ELSE 'In stock' END stock_status
      FROM pools WHERE (${f.productId ? Prisma.sql`id=${f.productId} OR product_id=${f.productId}` : Prisma.sql`true`}) AND (${f.query ? Prisma.sql`product ILIKE ${pattern} OR coalesce(variant,'') ILIKE ${pattern}` : Prisma.sql`true`})
      ORDER BY product,variant,id LIMIT ${window.take} OFFSET ${window.skip}` : await tx.$queryRaw<NumericRow[]>`SELECT m.id,m."productNameSnapshot" product,coalesce(m."brandNameSnapshot",'Product pool') variant,m.type::text type,m.direction::text direction,m.quantity,
      CASE WHEN m.direction='IN' THEN m.quantity ELSE -m.quantity END signed_quantity,m."movementCost" stored_cost,CASE WHEN m."movementCost" IS NULL THEN 'UNKNOWN' ELSE 'KNOWN' END cost_status,
      m."businessDate" business_date,m."createdAt" recorded_at,m."postingOrder" posting_order,m."saleId" sale_id,m."saleItemId" sale_item_id,m."correctionId" correction_id,m."sourceMovementId" source_movement_id,m."returnDispositionId" return_disposition_id,m.reason
      FROM "InventoryMovement" m WHERE ${f.dateBasis === "business" ? Prisma.sql`m."businessDate">=${f.from}::date AND m."businessDate"<=${f.to}::date` : Prisma.sql`m."createdAt">=${from} AND m."createdAt"<${to}`}
      AND (${f.productId ? Prisma.sql`m."productId"=${f.productId} OR m."productBrandId"=${f.productId}` : Prisma.sql`true`}) AND (${f.type?Prisma.sql`m.type::text=${f.type}`:Prisma.sql`true`})
      AND (${f.query ? Prisma.sql`m."productNameSnapshot" ILIKE ${pattern} OR coalesce(m."brandNameSnapshot",'') ILIKE ${pattern} OR m.reason ILIKE ${pattern}` : Prisma.sql`true`})
      ORDER BY m."createdAt" DESC,m.id LIMIT ${window.take} OFFSET ${window.skip}`;
    const totals = f.groupBy === "stock" ? await tx.$queryRaw<NumericRow[]>`WITH pools AS (
      SELECT p.id,p.id product_id,p.name product,NULL::text variant,p."stockQuantity" q,p."stockInitialized" initialized,p."lowStockThreshold" threshold,p."knownInventoryCost" cost,p."inventoryCostKnown" cost_known FROM "Product" p WHERE NOT EXISTS(SELECT 1 FROM "ProductBrand" v WHERE v."productId"=p.id)
      UNION ALL SELECT v.id,p.id,p.name,b.name,v."stockQuantity",v."stockInitialized",v."lowStockThreshold",v."knownInventoryCost",v."inventoryCostKnown" FROM "ProductBrand" v JOIN "Product" p ON p.id=v."productId" JOIN "Brand" b ON b.id=v."brandId"
    ) SELECT count(*) pools,count(*) FILTER(WHERE initialized) initialized,count(*) FILTER(WHERE NOT initialized) uninitialized,
      count(*) FILTER(WHERE initialized AND (q=0 OR cost_known)) known_cost_pools,count(*) FILTER(WHERE NOT initialized OR (q<>0 AND NOT cost_known)) unknown_cost_pools,
      coalesce(sum(cost) FILTER(WHERE initialized AND (q=0 OR cost_known)),0) known_cost FROM pools
      WHERE (${f.productId?Prisma.sql`id=${f.productId} OR product_id=${f.productId}`:Prisma.sql`true`}) AND (${f.query?Prisma.sql`product ILIKE ${pattern} OR coalesce(variant,'') ILIKE ${pattern}`:Prisma.sql`true`})` : await tx.$queryRaw<NumericRow[]>`SELECT count(*) movements,coalesce(sum(CASE WHEN direction='IN' THEN quantity ELSE -quantity END),0) signed_quantity,
      coalesce(sum("movementCost") FILTER(WHERE "movementCost" IS NOT NULL),0) stored_cost,count(*) FILTER(WHERE "movementCost" IS NULL) unknown_cost FROM "InventoryMovement" m WHERE ${f.dateBasis === "business" ? Prisma.sql`m."businessDate">=${f.from}::date AND m."businessDate"<=${f.to}::date` : Prisma.sql`m."createdAt">=${from} AND m."createdAt"<${to}`}
      AND (${f.productId?Prisma.sql`m."productId"=${f.productId} OR m."productBrandId"=${f.productId}`:Prisma.sql`true`}) AND (${f.type?Prisma.sql`m.type::text=${f.type}`:Prisma.sql`true`}) AND (${f.query?Prisma.sql`m."productNameSnapshot" ILIKE ${pattern} OR coalesce(m."brandNameSnapshot",'') ILIKE ${pattern} OR m.reason ILIKE ${pattern}`:Prisma.sql`true`})`;
    const t=totals[0]??{};
    const currency=(label:string,value:unknown,note:string)=>summary(label,value,note);
    const summaries=f.groupBy==="stock"?[countSummary("Current stock pools",t.pools,"Current snapshot; not historical stock"),countSummary("Uninitialized pools",t.uninitialized,"Not treated as zero"),countSummary("Known cost pools",t.known_cost_pools,"Initialized and fully known"),countSummary("Unknown cost pools",t.unknown_cost_pools,"Unknown remains separate"),currency("Known inventory cost",t.known_cost,"Known subtotal only")]:[countSummary("Movement events",t.movements,"Standalone movement facts"),summary("Signed stock effect",t.signed_quantity,"IN positive; OUT negative"),summary("Stored movement cost",t.stored_cost,"Positive stored magnitudes; no reversal netting"),countSummary("Unknown movement cost",t.unknown_cost,"Null cost is unknown, not zero")];
      return {generatedAt:new Date().toISOString(),filters:f,summary:summaries,rows:rows.map(normalizeRow),totalRows:count,trends:[],secondaryTitle:"",secondaryTrends:[],tertiaryTitle:"",tertiaryTrends:[],groups:[],notices:f.groupBy==="stock"?["Current stock pools are a snapshot as of report generation; Product stock is used only when no variants exist.","Unknown and uninitialized quantities/costs are not converted to zero."]: ["Quantity is stored as a positive magnitude; direction determines signed stock effect.","Stored movement cost remains a positive magnitude. REVERSAL rows are standalone evidence and are not netted or inferred to cancel another movement.","Business date and recording timestamp are shown separately. Rows without business dates appear under Recorded date basis.","A linked return disposition is displayed only when the movement stores that reference; no missing restoration or cancellation is inferred."]};
  }
  if (f.category === "vehicle-expense") {
    if (f.groupBy === "sale-association") {
      const dateFilter = f.dateBasis === "business"
        ? Prisma.sql`event."saleDateAtEvent">=${f.from}::date AND event."saleDateAtEvent"<=${f.to}::date`
        : Prisma.sql`event."createdAt">=${from} AND event."createdAt"<${to}`;
      const where = Prisma.sql`${dateFilter}
        AND (${f.vehicleId ? Prisma.sql`(event."previousVehicleId"=${f.vehicleId} OR event."newVehicleId"=${f.vehicleId})` : Prisma.sql`true`})
        AND (${f.query ? Prisma.sql`(sale."billNumber" ILIKE ${pattern} OR coalesce(event."previousVehicleLabel",'') ILIKE ${pattern} OR coalesce(event."newVehicleLabel",'') ILIKE ${pattern} OR event."eventType"::text ILIKE ${pattern} OR coalesce(event.reason,'') ILIKE ${pattern} OR actor.username ILIKE ${pattern})` : Prisma.sql`true`})`;
      const [totals] = await tx.$queryRaw<{ events: bigint; sales: bigint; linkedEvents: bigint }[]>`SELECT count(*) events,count(DISTINCT sale.id) sales,
        count(*) FILTER(WHERE event."driverSourceType" IS NOT NULL AND event."driverSourceId" IS NOT NULL AND event."vehicleDriverDayId" IS NOT NULL) "linkedEvents"
        FROM "SaleVehicleEvent" event JOIN "SaleVehicle" association ON association.id=event."saleVehicleId"
        JOIN "Sale" sale ON sale.id=association."saleId" JOIN "User" actor ON actor.id=event."actorId" WHERE ${where}`;
      const count = Number(totals?.events ?? 0);
      const window = resultWindow(f, count, exportLimit);
      const rows = await tx.$queryRaw<NumericRow[]>`SELECT event.id event_id,event.sequence,event."eventType"::text event,
        sale.id sale_id,sale."billNumber" bill,coalesce(event."newVehicleLabel",event."previousVehicleLabel",'No vehicle') vehicle,
        event."saleDateAtEvent"::date sale_date,event."createdAt" recorded_at,
        CASE WHEN event."eventType"='SALE_CANCELLED' THEN 'Cancelled' WHEN event."newActive" THEN 'Active' ELSE 'Removed' END association_status,
        event."newDriverLinkageState"::text driver_linkage,
        CASE WHEN event."driverSourceType" IS NOT NULL AND event."driverSourceId" IS NOT NULL AND event."vehicleDriverDayId" IS NOT NULL THEN 'Linked driver-day assignment' ELSE 'No driver-day assignment from this event' END driver_assignment,
        actor.username actor,event.reason
        FROM "SaleVehicleEvent" event JOIN "SaleVehicle" association ON association.id=event."saleVehicleId"
        JOIN "Sale" sale ON sale.id=association."saleId" JOIN "User" actor ON actor.id=event."actorId"
        WHERE ${where} ORDER BY event."createdAt" DESC,event.sequence DESC,event.id DESC LIMIT ${window.take} OFFSET ${window.skip}`;
      return {
        generatedAt: new Date().toISOString(), filters: f, rows: rows.map(normalizeRow), totalRows: count,
        summary: [countSummary("Sale association events", totals?.events, "One immutable association event per history record"), countSummary("Sales represented", totals?.sales, "Distinct sales with matching events"), countSummary("Events with linked driver-day assignment", totals?.linkedEvents, "Event provenance only; not additional sale uses")],
        trends: [], secondaryTitle: "", secondaryTrends: [], tertiaryTitle: "", tertiaryTrends: [], groups: [],
        notices: ["This report contains SaleVehicle association events only; each event is counted once.", "A linked driver-day assignment is shown as separate provenance and is not counted as another sale association, trip or vehicle use.", "Employee driver duty and earnings remain separate records. Legacy SALES sources are not reinterpreted or backfilled."],
      };
    }
    if (f.groupBy === "snapshot") {
      const where=Prisma.sql`(${f.vehicleId?Prisma.sql`v.id=${f.vehicleId}`:Prisma.sql`true`}) AND (${f.query?Prisma.sql`v.name ILIKE ${pattern} OR v."registrationNumber" ILIKE ${pattern}`:Prisma.sql`true`})`;
      const counts=await tx.$queryRaw<NumericRow[]>`SELECT CASE WHEN v."nextMaintenanceDate" IS NULL THEN 'NOT_SCHEDULED' WHEN v."nextMaintenanceDate"<${today}::date THEN 'OVERDUE' WHEN v."nextMaintenanceDate"=${today}::date THEN 'DUE_TODAY' WHEN v."nextMaintenanceDate"<=${today}::date+7 THEN 'DUE_SOON' ELSE 'UP_TO_DATE' END state,count(*) count
        FROM "Vehicle" v WHERE ${where} GROUP BY 1 ORDER BY 1`;
      const total=counts.reduce((n,row)=>n+Number(row.count??0),0);
      const window=resultWindow(f,total,exportLimit);
      const rows=await tx.$queryRaw<NumericRow[]>`SELECT v.id,v.name vehicle,v."registrationNumber" registration,CASE WHEN v."isActive" THEN 'Active' ELSE 'Inactive' END status,
        v."lastMaintenanceDate" last_maintenance_date,(SELECT max(m."maintenanceDate") FROM "VehicleMaintenance" m WHERE m."vehicleId"=v.id) latest_recorded_maintenance,
        v."nextMaintenanceDate" next_maintenance_date
        FROM "Vehicle" v WHERE ${where} ORDER BY v.name,v.id LIMIT ${window.take} OFFSET ${window.skip}`;
      for(const row of rows) row.maintenance_status=vehicleMaintenanceStatus(row.next_maintenance_date instanceof Date?collectionDay(row.next_maintenance_date):row.next_maintenance_date==null?null:String(row.next_maintenance_date),today);
      const countByState=(state:string)=>counts.find(row=>row.state===state)?.count??0;
      return {generatedAt:new Date().toISOString(),filters:f,summary:[countSummary("Vehicles in snapshot",total,`Current state as of ${today}`),countSummary("Overdue maintenance",countByState("OVERDUE"),"Uses current next-maintenance date"),countSummary("Due today",countByState("DUE_TODAY"),"Point-in-time schedule snapshot"),countSummary("Due within 7 days",countByState("DUE_SOON"),"Point-in-time schedule snapshot"),countSummary("Not scheduled",countByState("NOT_SCHEDULED"),"No next-maintenance date recorded")],rows:rows.map(normalizeRow),totalRows:total,trends:[],secondaryTitle:"",secondaryTrends:[],tertiaryTitle:"",tertiaryTrends:[],groups:counts.map(row=>({label:String(row.state),value:String(row.count)})),notices:[`Maintenance schedule state is a current snapshot as of ${today}; it is not a period-end history or completed expense.`,"Last recorded maintenance date and current next-maintenance schedule are separate evidence."]};
    }
    if (f.groupBy === "activity") {
      const dateFilter=f.dateBasis==="business"?Prisma.sql`d.day>=${f.from}::date AND d.day<=${f.to}::date`:Prisma.sql`d."createdAt">=${from} AND d."createdAt"<${to}`;
      const where=Prisma.sql`${dateFilter} AND (${f.vehicleId?Prisma.sql`d."vehicleId"=${f.vehicleId}`:Prisma.sql`true`}) AND (${f.query?Prisma.sql`v.name ILIKE ${pattern} OR e."fullName" ILIKE ${pattern}`:Prisma.sql`true`})`;
      const c=(await tx.$queryRaw<{count:bigint}[]>`SELECT count(*) FROM "VehicleDriverDay" d JOIN "Vehicle" v ON v.id=d."vehicleId" JOIN "Employee" e ON e.id=d."employeeId" WHERE ${where}`)[0]?.count??0;
      const rows=await tx.$queryRaw<NumericRow[]>`SELECT d.id,d.day business_day,d."createdAt" recorded_at,v.id vehicle_id,v.name vehicle,e.id employee_id,e."fullName" employee,CASE WHEN d."isActive" THEN 'Active' ELSE 'Removed' END status,d."removedAt" removed_at,(SELECT count(*) FROM "VehicleDriverSource" s WHERE s."vehicleDayId"=d.id) source_count
        FROM "VehicleDriverDay" d JOIN "Vehicle" v ON v.id=d."vehicleId" JOIN "Employee" e ON e.id=d."employeeId" WHERE ${where} ORDER BY d.day DESC,v.name,e."fullName",d.id LIMIT ${exportLimit??f.size} OFFSET ${exportLimit?0:(f.page-1)*f.size}`;
      return {generatedAt:new Date().toISOString(),filters:f,summary:[countSummary("Vehicle-day associations",c,"Association facts; not trips or mileage"),countSummary("Active associations",(await tx.$queryRaw<{count:bigint}[]>`SELECT count(*) FROM "VehicleDriverDay" d WHERE d."isActive" AND ${f.vehicleId?Prisma.sql`d."vehicleId"=${f.vehicleId}`:Prisma.sql`true`}`)[0]?.count,"Current active state")],rows:rows.map(normalizeRow),totalRows:Number(c),trends:[],secondaryTitle:"",secondaryTrends:[],tertiaryTitle:"",tertiaryTrends:[],groups:[],notices:["Vehicle-day associations do not establish trips, mileage, hours or utilization.","Driver earnings remain employee/day facts and are not attributed to vehicles."]};
    }
    const dateFilter=f.dateBasis==="business"?Prisma.sql`x.business_date>=${f.from}::date AND x.business_date<=${f.to}::date`:Prisma.sql`x.recorded_at>=${from} AND x.recorded_at<${to}`;
    const expenseSet=Prisma.sql`WITH expenses AS (
      SELECT 'DIRECT'::text source_type,e.id source_id,e."vehicleId" vehicle_id,e."expenseDate" business_date,e."createdAt" recorded_at,e.type::text type,e.amount::numeric amount,'RECORDED'::text payment_status,e.description description FROM "VehicleExpense" e
      UNION ALL SELECT 'MAINTENANCE',m.id,m."vehicleId",m."maintenanceDate",m."createdAt",'MAINTENANCE',m.cost::numeric,'RECORDED',m.description FROM "VehicleMaintenance" m
      UNION ALL SELECT 'COLLECTION_PAYMENT',p.id,p."collectionExpenseVehicleId",(p."paymentDate" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Colombo')::date,p."createdAt",coalesce(p."collectionExpenseType"::text,'UNSPECIFIED'),p."collectionExpense"::numeric,p.status::text,coalesce(p."expenseDescription",'') FROM "Payment" p WHERE p."collectionExpense" IS NOT NULL
      UNION ALL SELECT 'COLLECTION_BATCH',cc."batchId",b."sharedExpenseVehicleId",(b."collectionDate" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Colombo')::date,cc."postedAt",coalesce(b."sharedExpenseType"::text,'UNSPECIFIED'),cc."sharedExpense"::numeric,'RECORDED',coalesce(cc."sharedDescription",'') FROM "EmployeeCollectionCommission" cc JOIN "CollectionBatch" b ON b.id=cc."batchId"
    ), scoped AS (SELECT x.*,v.name vehicle FROM expenses x LEFT JOIN "Vehicle" v ON v.id=x.vehicle_id WHERE ${dateFilter} AND (${f.vehicleId?Prisma.sql`x.vehicle_id=${f.vehicleId}`:Prisma.sql`true`}) AND (${f.type?Prisma.sql`x.type=${f.type}`:Prisma.sql`true`}) AND (${f.status?Prisma.sql`x.payment_status=${f.status}`:Prisma.sql`true`}) AND (${f.query?Prisma.sql`coalesce(v.name,'Unattributed') ILIKE ${pattern} OR x.description ILIKE ${pattern} OR x.source_id ILIKE ${pattern}`:Prisma.sql`true`}))`;
    const counts=await tx.$queryRaw<NumericRow[]>`${expenseSet} SELECT count(*) count,count(amount) FILTER(WHERE amount IS NOT NULL) known_count,count(*) FILTER(WHERE amount IS NULL) unknown_count,count(*) FILTER(WHERE amount=0 AND source_type='MAINTENANCE') zero_maintenance,coalesce(sum(amount),0) known_total FROM scoped`;
    const count=Number(counts[0]?.count??0),window=resultWindow(f,count,exportLimit);
    const rows=await tx.$queryRaw<NumericRow[]>`${expenseSet} SELECT source_type,source_id id,vehicle_id,coalesce(vehicle,'Unattributed') vehicle,business_date,recorded_at,type,amount,CASE WHEN amount IS NULL THEN 'UNKNOWN' ELSE 'KNOWN' END cost_status,payment_status status,description FROM scoped ORDER BY business_date DESC,recorded_at DESC,source_type,source_id LIMIT ${window.take} OFFSET ${window.skip}`;
    return {generatedAt:new Date().toISOString(),filters:f,summary:[countSummary("Expense source events",counts[0]?.count,"Each source id counted once; unknown maintenance remains an event"),summary("Known recorded cost",counts[0]?.known_total,"Null costs excluded; explicit zero retained"),countSummary("Known amount events",counts[0]?.known_count,"Includes explicit zero maintenance"),countSummary("Unknown maintenance costs",counts[0]?.unknown_count,"Null is UNKNOWN, never zero"),countSummary("Explicit zero maintenance",counts[0]?.zero_maintenance,"Known zero-cost events")],rows:rows.map(normalizeRow),totalRows:count,trends:[],secondaryTitle:"",secondaryTrends:[],tertiaryTitle:"",tertiaryTrends:[],groups:[],notices:["Direct vehicle costs, maintenance events, individual collection expenses and one shared expense per batch are source-keyed.","VOIDED payment-linked expense evidence is retained with status visible; unattributed expenses remain in the all-vehicle register.","Business date and recording timestamp are separate. Maintenance null cost is UNKNOWN, not 0.00."]};
  }
  if (f.category === "employee-commission") {
    const employeeWhere = f.employeeId ? Prisma.sql`AND e.id=${f.employeeId}` : Prisma.empty;
    const eventScope = Prisma.sql`WITH events AS (
      SELECT 'COLLECTION'::text event_type,p.id event_id,p."collectedById" employee_id,(p."paymentDate" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Colombo')::date business_date,p."paymentDate" payment_date,p."createdAt" posted_at,p.status::text event_status,p.amount,NULL::text reference,s."billNumber" context
      FROM "Payment" p JOIN "Sale" s ON s.id=p."saleId" WHERE ${f.groupBy !== "activity" && f.dateBasis === "payment" ? Prisma.sql`p."paymentDate">=${from} AND p."paymentDate"<${to}` : f.groupBy !== "activity" && f.dateBasis === "posted" ? Prisma.sql`p."createdAt">=${from} AND p."createdAt"<${to}` : Prisma.sql`false`}
      UNION ALL SELECT 'SALES_SOURCE',s.id,s."employeeId",s."businessDate",NULL,s."postedAt",'SOURCE',s.amount,s.id,concat_ws(' / ',s."productName",s."brandName",sale."billNumber") FROM "EmployeeCommissionSource" s JOIN "SaleItem" i ON i.id=s."saleItemId" JOIN "Sale" sale ON sale.id=i."saleId"
        WHERE ${f.groupBy !== "activity" && f.dateBasis === "earning" ? Prisma.sql`s."businessDate">=${f.from}::date AND s."businessDate"<=${f.to}::date` : f.groupBy !== "activity" && f.dateBasis === "posted" ? Prisma.sql`s."postedAt">=${from} AND s."postedAt"<${to}` : Prisma.sql`false`}
      UNION ALL SELECT 'SALES_ADJUSTMENT',a.id,a."employeeId",a."businessDate",NULL,a."postedAt",a."sourceType"||':'||a.revision,a.difference,a."sourceId",a.reason FROM "EmployeeCommissionAdjustment" a
        WHERE ${f.groupBy !== "activity" && f.dateBasis === "earning" ? Prisma.sql`a."businessDate">=${f.from}::date AND a."businessDate"<=${f.to}::date` : f.groupBy !== "activity" && f.dateBasis === "posted" ? Prisma.sql`a."postedAt">=${from} AND a."postedAt"<${to}` : Prisma.sql`false`}
      UNION ALL SELECT 'COLLECTION_COMMISSION',c."batchId",c."employeeId",c."businessDate",NULL,c."postedAt",'EARNED',c.amount,c."batchId",c."batchId" FROM "EmployeeCollectionCommission" c
        WHERE ${f.groupBy !== "activity" && f.dateBasis === "earning" ? Prisma.sql`c."businessDate">=${f.from}::date AND c."businessDate"<=${f.to}::date` : f.groupBy !== "activity" && f.dateBasis === "posted" ? Prisma.sql`c."postedAt">=${from} AND c."postedAt"<${to}` : Prisma.sql`false`}
      UNION ALL SELECT 'DRIVER_DAY',d."employeeId"||':'||d.day,d."employeeId",d.day,NULL,d."postedAt",CASE WHEN d.assigned THEN 'ASSIGNED' ELSE 'UNASSIGNED' END,d.amount,d.source,d.source FROM "EmployeeDriverDay" d
        WHERE ${f.groupBy !== "activity" && f.dateBasis === "earning" ? Prisma.sql`d.day>=${f.from}::date AND d.day<=${f.to}::date` : f.groupBy !== "activity" && f.dateBasis === "posted" ? Prisma.sql`d."postedAt">=${from} AND d."postedAt"<${to}` : Prisma.sql`false`}
      UNION ALL SELECT 'COMMISSION_PAYMENT',p.id,p."employeeId",NULL,p."actualDay",p."postedAt",p.kind,p.amount,p.reason,p.reason FROM "EmployeeCommissionPayment" p
        WHERE ${f.groupBy !== "activity" && f.dateBasis === "payment" ? Prisma.sql`(p."actualDay">=${f.from}::date AND p."actualDay"<=${f.to}::date OR p."actualDay" IS NULL)` : f.groupBy !== "activity" && f.dateBasis === "posted" ? Prisma.sql`p."postedAt">=${from} AND p."postedAt"<${to}` : Prisma.sql`false`}
      UNION ALL SELECT 'ALLOCATION',a."paymentId"||':'||a."businessDate",p."employeeId",a."businessDate",NULL,p."postedAt",p.kind,a.amount,p.id,p.reason FROM "EmployeeCommissionPaymentAllocation" a JOIN "EmployeeCommissionPayment" p ON p.id=a."paymentId"
        WHERE ${f.groupBy !== "activity" && f.dateBasis === "earning" ? Prisma.sql`a."businessDate">=${f.from}::date AND a."businessDate"<=${f.to}::date` : f.groupBy !== "activity" && f.dateBasis === "posted" ? Prisma.sql`p."postedAt">=${from} AND p."postedAt"<${to}` : Prisma.sql`false`}
      UNION ALL SELECT 'EMPLOYMENT_PERIOD',ep.id,ep."employeeId",ep."startsOn",NULL,NULL,CASE WHEN EXISTS(SELECT 1 FROM "EmployeeEmploymentPeriod" other WHERE other."employeeId"=ep."employeeId" AND other.id<>ep.id AND other."startsOn"<=coalesce(ep."endsOn",'infinity'::date) AND coalesce(other."endsOn",'infinity'::date)>=ep."startsOn") THEN 'OVERLAPPING_INTERVAL' ELSE 'INTERVAL' END,NULL,ep.id,'Ends: '||coalesce(to_char(ep."endsOn",'YYYY-MM-DD'),'open') FROM "EmployeeEmploymentPeriod" ep
        WHERE ${f.groupBy === "activity" && f.dateBasis === "earning" ? Prisma.sql`ep."startsOn">=${f.from}::date AND ep."startsOn"<=${f.to}::date` : Prisma.sql`false`}
      UNION ALL SELECT 'ATTENDANCE',a.id,a."employeeId",a.day,NULL,a."updatedAt",a.status::text,NULL,a.id,coalesce(a.notes,'')||CASE WHEN a."resetAt" IS NULL THEN '' ELSE ' resetAt='||a."resetAt"::text END FROM "EmployeeAttendance" a
        WHERE ${f.groupBy === "activity" && f.dateBasis === "earning" ? Prisma.sql`a.day>=${f.from}::date AND a.day<=${f.to}::date` : f.groupBy === "activity" && f.dateBasis === "posted" ? Prisma.sql`a."updatedAt">=${from} AND a."updatedAt"<${to}` : Prisma.sql`false`}
      UNION ALL SELECT 'TASK_ASSIGNMENT',a.id,a."employeeId",a.day,NULL,a."updatedAt",CASE WHEN a."cancelledAt" IS NULL THEN 'ACTIVE' ELSE 'CANCELLED' END,NULL,a.id,t.name||' (recorded rate LKR '||a.rate::text||')' FROM "EmployeeAssignment" a JOIN "EmployeeTaskType" t ON t.id=a."taskTypeId"
        WHERE ${f.groupBy === "activity" && f.dateBasis === "earning" ? Prisma.sql`a.day>=${f.from}::date AND a.day<=${f.to}::date` : f.groupBy === "activity" && f.dateBasis === "posted" ? Prisma.sql`a."updatedAt">=${from} AND a."updatedAt"<${to}` : Prisma.sql`false`}
      ), scoped AS (SELECT ev.*,e."fullName",e."isActive" FROM events ev JOIN "Employee" e ON e.id=ev.employee_id WHERE 1=1 ${employeeWhere}
        ${f.query ? Prisma.sql`AND (e."fullName" ILIKE ${pattern} OR ev.employee_id ILIKE ${pattern})` : Prisma.empty})`;
    const rows = await tx.$queryRaw<NumericRow[]>`${eventScope}
      SELECT event_type,event_id id,employee_id,"fullName" employee,CASE WHEN "isActive" THEN 'Active' ELSE 'Former/inactive' END employee_status,business_date,payment_date,posted_at,event_status,amount,reference,context
      FROM scoped ORDER BY posted_at DESC NULLS LAST,event_type,event_id LIMIT ${exportLimit ?? f.size} OFFSET ${exportLimit ? 0 : (f.page-1)*f.size}`;
    const countRows = await tx.$queryRaw<{ count: bigint }[]>`${eventScope} SELECT count(*) FROM scoped`;
    const balances = await tx.$queryRaw<NumericRow[]>`SELECT id,"fullName", "isActive" FROM "Employee" WHERE ${f.employeeId ? Prisma.sql`id=${f.employeeId}` : Prisma.sql`true`} ${f.query ? Prisma.sql`AND ("fullName" ILIKE ${pattern} OR id ILIKE ${pattern})` : Prisma.empty} ORDER BY "fullName",id`;
    const byEmployee = await Promise.all(balances.map(async (employee) => {
      const sums = await commissionBalances(String(employee.id), tx);
      const agg = (field: "earned" | "paid" | "unpaid" | "unresolved") => sums.reduce((sum, row) => sum.plus(row[field]), new Prisma.Decimal(0));
      return { employee, earned: agg("earned"), paid: agg("paid"), unpaid: agg("unpaid"), unresolved: sums.reduce((count,row)=>count+row.unresolved,0) };
    }));
    const salesEarnedRows = await tx.$queryRaw<NumericRow[]>`WITH changes AS (
      SELECT s."employeeId" employee_id,s.amount FROM "EmployeeCommissionSource" s WHERE s."businessDate">=${f.from}::date AND s."businessDate"<=${f.to}::date
      UNION ALL SELECT a."employeeId",a.difference FROM "EmployeeCommissionAdjustment" a WHERE a."sourceType"='SALES' AND a."businessDate">=${f.from}::date AND a."businessDate"<=${f.to}::date
    ) SELECT e.id employee_id,e."fullName",e."isActive",coalesce(sum(c.amount),0) amount FROM "Employee" e LEFT JOIN changes c ON c.employee_id=e.id
      WHERE (${f.employeeId ? Prisma.sql`e.id=${f.employeeId}` : Prisma.sql`true`}) AND (${f.query ? Prisma.sql`e."fullName" ILIKE ${pattern} OR e.id ILIKE ${pattern}` : Prisma.sql`true`}) GROUP BY e.id`;
    const employees = byEmployee.map(({ employee, earned, paid, unpaid, unresolved }) => {
      const sales = salesEarnedRows.find(row => row.employee_id === employee.id)?.amount ?? 0;
      return { employeeId: String(employee.id), employeeLabel: `${employee.fullName} (current name)`, currentStatus: employee.isActive ? "Active" : "Former/inactive", earned: new Prisma.Decimal(String(sales)), totalEarned: earned, paid, unpaid, unresolved };
    });
    const selected = f.employeeId ? employees.find(x => x.employeeId === f.employeeId) : undefined;
    const cash = await tx.$queryRaw<NumericRow[]>`SELECT kind,coalesce(sum(amount),0) amount,
      coalesce(sum(amount) FILTER(WHERE "actualDay">=${f.from}::date AND "actualDay"<=${f.to}::date),0) actual_amount,
      count(*) FILTER(WHERE kind='MANUAL' AND "actualDay" IS NULL) unknown_actual_day FROM "EmployeeCommissionPayment" WHERE ${f.employeeId ? Prisma.sql`"employeeId"=${f.employeeId}` : Prisma.sql`true`} AND (("postedAt">=${from} AND "postedAt"<${to}) OR ("actualDay">=${f.from}::date AND "actualDay"<=${f.to}::date)) GROUP BY kind`;
    const salesCash = cash.find(x => x.kind === "MANUAL")?.actual_amount;
    const amtKind = (kind: string) => money(cash.find(x => x.kind === kind)?.amount);
    const collectionsPerformance = await tx.$queryRaw<NumericRow[]>`SELECT count(*) FILTER(WHERE status='POSTED') posted_count,coalesce(sum(amount) FILTER(WHERE status='POSTED'),0) posted,
      count(*) FILTER(WHERE status='VOIDED') void_count,coalesce(sum(amount) FILTER(WHERE status='VOIDED'),0) voided FROM "Payment"
      WHERE ${f.employeeId ? Prisma.sql`"collectedById"=${f.employeeId}` : Prisma.sql`true`} AND "paymentDate">=${from} AND "paymentDate"<${to}`;
    const chainRows = await tx.$queryRaw<NumericRow[]>`WITH chain AS (SELECT a."sourceType",a."sourceId",a.revision,a."priorAmount",a.amount,
      lag(a.amount) OVER(PARTITION BY a."sourceType",a."sourceId" ORDER BY a.revision) preceding,
      row_number() OVER(PARTITION BY a."sourceType",a."sourceId" ORDER BY a.revision) ordinal,
      count(*) OVER(PARTITION BY a."sourceType",a."sourceId") revision_count,
      s.amount source_amount
      FROM "EmployeeCommissionAdjustment" a LEFT JOIN "EmployeeCommissionSource" s ON a."sourceType"='SALES' AND s.id=a."sourceId"
      WHERE ${f.employeeId ? Prisma.sql`a."employeeId"=${f.employeeId}` : Prisma.sql`true`})
      SELECT *, (revision<1 OR revision<>ordinal OR "priorAmount" IS NULL OR (ordinal=1 AND "priorAmount" IS DISTINCT FROM source_amount) OR
        (ordinal>1 AND "priorAmount" IS DISTINCT FROM preceding)) issue FROM chain ORDER BY "sourceType","sourceId",revision`;
    const chainIssues = chainRows.filter(r => r.issue === true);
    const policySnapshots = await tx.$queryRaw<{ state:string; days:bigint }[]>`SELECT state,count(*) days FROM "EmployeeCommissionDayPolicy" WHERE ${f.employeeId ? Prisma.sql`"employeeId"=${f.employeeId}` : Prisma.sql`true`} GROUP BY state ORDER BY state`;
    const selectedSums = selected ?? (f.employeeId ? { employeeId: "", employeeLabel: "No matching employee", currentStatus: "Unknown", earned: new Prisma.Decimal(0), totalEarned: new Prisma.Decimal(0), paid: new Prisma.Decimal(0), unpaid: new Prisma.Decimal(0), unresolved: 0 } : employees.reduce((acc,row)=>({employeeId:"",employeeLabel:"All employees",currentStatus:"Current and former",earned:acc.earned.plus(row.earned),totalEarned:acc.totalEarned.plus(row.totalEarned),paid:acc.paid.plus(row.paid),unpaid:acc.unpaid.plus(row.unpaid),unresolved:acc.unresolved+row.unresolved}),{employeeId:"",employeeLabel:"All employees",currentStatus:"Current and former",earned:new Prisma.Decimal(0),totalEarned:new Prisma.Decimal(0),paid:new Prisma.Decimal(0),unpaid:new Prisma.Decimal(0),unresolved:0}));
    const report: EmployeeCommissionReportDto = { employeeId:selectedSums.employeeId,employeeLabel:selectedSums.employeeLabel,currentStatus:selectedSums.currentStatus,
      earnings:money(selectedSums.earned),totalEarned:money(selectedSums.totalEarned),paid:money(selectedSums.paid),unpaid:money(selectedSums.unpaid),unresolvedSources:String(selectedSums.unresolved),
      postedReceipts:money(collectionsPerformance[0]?.posted),voidedReceipts:money(collectionsPerformance[0]?.voided),confirmedCash:money(salesCash),
      assumedSettlement:amtKind("AUTOMATIC"),reversedAssumption:amtKind("REVERSE_ASSUMPTION"),creditTransfer:amtKind("CREDIT"),
      detailRows:rows.map(normalizeRow),totalRows:Number(countRows[0]?.count ?? 0),notices:[
        "Sales commission earnings use original SALES source amounts plus signed SALES adjustment differences. Current total commission balance separately follows commissionBalances(); revision amounts are snapshots, not additive earnings.",
        "Historical salesperson contract value is unavailable; source rows provide commission attribution evidence only.",
        "Employee labels and status are current. Former employees remain included by stable employee id.",
        "Employment periods, attendance and assignment rows are stored facts; attendance and assignment status are mutable current records. Employment intervals can overlap. Assignment rates are supporting values, not employee earnings or payroll.",
        "MANUAL is confirmed cash; AUTOMATIC is assumed settlement; REVERSE_ASSUMPTION and CREDIT are separate ledger events. These are not interchangeable cash measures.",
        `Current EmployeeCommissionDayPolicy snapshot as of report generation: ${policySnapshots.map(x=>`${x.state} on ${x.days} employee-days`).join(", ") || "no current policy rows"}; historical policy state unavailable.`,
        `${cash.find(x=>x.kind==="MANUAL")?.unknown_actual_day ?? 0} MANUAL payment(s) have no actual payment date; their posting timestamps remain separately visible.`,
        ...(chainIssues.length ? [`${chainIssues.length} commission revision chain discontinuities detected; canonical balance is retained with this diagnostic.`] : []),
        "Sales commission earned uses the selected earning-date period. Total earned, allocated coverage, unsettled and unresolved balances follow current commissionBalances() semantics across all commission kinds.",
      ]};
    const groups = employees.map(e => ({ label:e.employeeLabel,value:e.earned }));
    return { generatedAt:new Date().toISOString(),filters:f,summary:[summary("Sales commission earned", selectedSums.earned,"Original SALES source amounts plus signed SALES adjustment differences for earning dates"),summary("Current total commission earned",selectedSums.totalEarned,"All earning types, per commissionBalances()"),summary("Allocated coverage",selectedSums.paid,"All allocation kinds per commissionBalances()"),summary("Current unsettled",selectedSums.unpaid,"Current balance, not historical closing payroll"),summary("Confirmed manual cash",salesCash,"MANUAL amount grouped by actual payment date"),summary("Posted collections",collectionsPerformance[0]?.posted,"POSTED receipts by payment date"),summary("Voided collection entries",collectionsPerformance[0]?.voided,"Separate from received cash")],rows:rows.map(normalizeRow),totalRows:Number(countRows[0]?.count ?? 0),trends:[],secondaryTitle:"Commission by employee",secondaryTrends:[],tertiaryTitle:"Collection performance",tertiaryTrends:[],groups:groups.map(x=>({label:x.label,value:money(x.value)})),notices:report.notices,employeeCommission:report };
  }
  const needsSales = f.category === "sales" || f.category === "overview";
  const needsCollections = f.category === "collections" || f.category === "overview";
  const needsBalance = f.category === "receivables" || f.category === "overview";
  const saleStatus = f.status ? Prisma.sql`AND s.status = ${f.status}::"SaleStatus"` : Prisma.empty;
  const saleSearch = f.query ? Prisma.sql`AND (s."billNumber" ILIKE ${pattern} OR c."fullName" ILIKE ${pattern})` : Prisma.empty;
  const receivableSearch = f.query ? Prisma.sql`AND (s."billNumber" ILIKE ${pattern} OR c."fullName" ILIKE ${pattern})` : Prisma.empty;
  const salesTotals = needsSales ? await tx.$queryRaw<NumericRow[]>`WITH cohort AS (SELECT s.* FROM "Sale" s JOIN "Customer" c ON c.id=s."customerId"
    WHERE s."saleDate">=${from} AND s."saleDate"<${to} ${saleStatus} ${saleSearch}),
    quantity AS (SELECT i."saleId",sum(i.quantity) amount,sum(i."lineTotal") line_value FROM "SaleItem" i
      JOIN cohort ON cohort.id=i."saleId" WHERE i.effective GROUP BY i."saleId")
    SELECT count(*) FILTER (WHERE cohort.status IN ('ACTIVE','PAID','WRITTEN_OFF')) AS count,
    coalesce(sum(cohort."totalAmount") FILTER (WHERE cohort.status IN ('ACTIVE','PAID','WRITTEN_OFF')),0) AS contract,
    coalesce(sum(cohort."advancePayment") FILTER (WHERE cohort.status IN ('ACTIVE','PAID','WRITTEN_OFF')),0) AS advances,
    coalesce(sum(quantity.amount) FILTER (WHERE cohort.status IN ('ACTIVE','PAID','WRITTEN_OFF')),0) AS quantity,
    coalesce(sum(cohort."totalAmount"-coalesce(quantity.line_value,0)) FILTER (WHERE cohort.status IN ('ACTIVE','PAID','WRITTEN_OFF')),0) AS line_delta,
    count(*) FILTER (WHERE cohort.status IN ('ACTIVE','PAID','WRITTEN_OFF') AND cohort."totalAmount"<>coalesce(quantity.line_value,0)) AS line_mismatch_count
    FROM cohort LEFT JOIN quantity ON quantity."saleId"=cohort.id` : [];
  const saleTotal = Number(salesTotals[0]?.count ?? 0);
  const saleListingCountRows = needsSales ? await tx.$queryRaw<{ count: bigint }[]>`SELECT count(*) FROM "Sale" s JOIN "Customer" c ON c.id=s."customerId"
    WHERE s."saleDate">=${from} AND s."saleDate"<${to} ${saleStatus} ${saleSearch}` : [];
  const saleListingCount = Number(saleListingCountRows[0]?.count ?? 0);
  const pageWindow = resultWindow(f, saleListingCount, exportLimit);

  const sales = needsSales ? await tx.$queryRaw<NumericRow[]>`
    WITH page AS (SELECT s.id,s."billNumber",c."fullName" customer,s."saleDate",s.status,s."totalAmount",s."advancePayment"
      FROM "Sale" s JOIN "Customer" c ON c.id=s."customerId"
      WHERE s."saleDate">=${from} AND s."saleDate"<${to} ${saleStatus} ${saleSearch}
      ORDER BY s."saleDate" DESC,s.id LIMIT ${pageWindow.take} OFFSET ${pageWindow.skip}),
    receipts AS (SELECT p."saleId",sum(p.amount) amount FROM "Payment" p JOIN page ON page.id=p."saleId"
      WHERE p.status='POSTED' GROUP BY p."saleId"),
    effective AS (SELECT i."saleId",sum(i.quantity) quantity FROM "SaleItem" i JOIN page ON page.id=i."saleId"
      WHERE i.effective GROUP BY i."saleId")
    SELECT page.id,page."billNumber" bill,page.customer,page."saleDate" date,page.status,
      page."totalAmount" total,page."advancePayment" advance,coalesce(e.quantity,0) quantity,
      CASE WHEN page.status='ACTIVE' THEN page."totalAmount"-page."advancePayment"-coalesce(p.amount,0) ELSE 0 END outstanding
    FROM page LEFT JOIN receipts p ON p."saleId"=page.id LEFT JOIN effective e ON e."saleId"=page.id
    ORDER BY page."saleDate" DESC,page.id` : [];

  const saleTrend = needsSales ? await tx.$queryRaw<NumericRow[]>`SELECT to_char(date_trunc('month',(s."saleDate" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Colombo'),'YYYY-MM') label,
    sum(s."totalAmount") value FROM "Sale" s JOIN "Customer" c ON c.id=s."customerId" WHERE s."saleDate">=${from} AND s."saleDate"<${to}
    AND s.status IN ('ACTIVE','PAID','WRITTEN_OFF') ${saleStatus} ${saleSearch} GROUP BY 1 ORDER BY 1` : [];

  const collections = needsCollections ? await tx.$queryRaw<NumericRow[]>`SELECT count(*) FILTER (WHERE p.status='POSTED') posted_count,
    coalesce(sum(p.amount) FILTER (WHERE p.status='POSTED'),0) posted,
    count(*) FILTER (WHERE p.status='VOIDED') void_count,
    coalesce(sum(p.amount) FILTER (WHERE p.status='VOIDED'),0) voided,
    coalesce(sum(p."collectionExpense"),0) entry_expense
    FROM "Payment" p JOIN "Sale" s ON s.id=p."saleId" JOIN "Customer" c ON c.id=s."customerId" JOIN "Employee" e ON e.id=p."collectedById"
    WHERE p."paymentDate">=${from} AND p."paymentDate"<${to} ${f.query ? Prisma.sql`AND (s."billNumber" ILIKE ${pattern} OR c."fullName" ILIKE ${pattern} OR e."fullName" ILIKE ${pattern})` : Prisma.empty}` : [];
  const batchExpense = needsCollections ? await tx.$queryRaw<NumericRow[]>`SELECT
    (SELECT coalesce(sum(p."collectionExpense"),0) FROM "Payment" p JOIN "Sale" s ON s.id=p."saleId" JOIN "Customer" c ON c.id=s."customerId" JOIN "Employee" e ON e.id=p."collectedById"
      WHERE p."paymentDate">=${from} AND p."paymentDate"<${to} ${f.query ? Prisma.sql`AND (s."billNumber" ILIKE ${pattern} OR c."fullName" ILIKE ${pattern} OR e."fullName" ILIKE ${pattern})` : Prisma.empty}) entry,
    ${f.query ? Prisma.sql`0::numeric` : Prisma.sql`(SELECT coalesce(sum(cc."sharedExpense"),0) FROM "EmployeeCollectionCommission" cc
      WHERE cc."businessDate">=${f.from}::date AND cc."businessDate"<=${f.to}::date)`} shared` : [];
  const advances = needsSales ? await tx.$queryRaw<NumericRow[]>`SELECT coalesce(sum(s."advancePayment"),0) amount, count(*) FILTER (WHERE s."advancePayment">0) count
    FROM "Sale" s JOIN "Customer" c ON c.id=s."customerId" WHERE s."createdAt">=${from} AND s."createdAt"<${to} AND s.status IN ('ACTIVE','PAID','WRITTEN_OFF')
      ${saleStatus} ${saleSearch}` : [];
  const refunds = f.category === "overview" ? await tx.$queryRaw<NumericRow[]>`SELECT coalesce(sum(r.amount),0) amount FROM "SaleRefund" r
    WHERE r."paidAt">=${from} AND r."paidAt"<${to} AND r.status IN ('PAID','PARTIALLY_REVERSED','REVERSED')` : [];
  const correctionMovements = f.category === "overview" ? await tx.$queryRaw<NumericRow[]>`SELECT to_char(date_trunc('month',(c."createdAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Colombo'),'YYYY-MM') label,
    count(*) FILTER (WHERE c."afterData"->>'totalAmount' ~ '^\\d+(\\.\\d{1,2})?$' AND c."beforeData"->>'totalAmount' ~ '^\\d+(\\.\\d{1,2})?$') event_count,
    sum(CASE WHEN c."afterData"->>'totalAmount' ~ '^\\d+(\\.\\d{1,2})?$' AND c."beforeData"->>'totalAmount' ~ '^\\d+(\\.\\d{1,2})?$'
      THEN (c."afterData"->>'totalAmount')::numeric-(c."beforeData"->>'totalAmount')::numeric ELSE NULL END) value
    FROM "SaleCorrection" c WHERE c."createdAt">=${from} AND c."createdAt"<${to}
    GROUP BY 1 ORDER BY 1` : [];
  const lifecycle = f.category === "overview" ? await tx.$queryRaw<NumericRow[]>`SELECT
    (SELECT count(*) FROM "SaleCancellation" c WHERE c."createdAt">=${from} AND c."createdAt"<${to}) cancellation_count,
    (SELECT count(*) FROM "SaleReturn" r WHERE r."createdAt">=${from} AND r."createdAt"<${to}) return_count,
    (SELECT count(*) FROM "CollectionRestrictionEvent" w WHERE w.action='WRITE_OFF' AND w."createdAt">=${from} AND w."createdAt"<${to}) writeoff_count` : [];
  const paymentRowsCountResult = f.category === "collections" && f.query ? await tx.$queryRaw<{ count: bigint }[]>`SELECT count(*) FROM "Payment" p JOIN "Sale" s ON s.id=p."saleId"
    JOIN "Customer" c ON c.id=s."customerId" JOIN "Employee" e ON e.id=p."collectedById"
    WHERE p."paymentDate">=${from} AND p."paymentDate"<${to} AND (s."billNumber" ILIKE ${pattern} OR c."fullName" ILIKE ${pattern} OR e."fullName" ILIKE ${pattern})` : null;
  const paymentRowsCount = Number(paymentRowsCountResult?.[0]?.count ?? (Number(collections[0]?.posted_count ?? 0) + Number(collections[0]?.void_count ?? 0)));
  const paymentWindow = resultWindow(f, paymentRowsCount, exportLimit);
  const paymentRows = f.category === "collections" ? await tx.$queryRaw<NumericRow[]>`SELECT p.id, s."billNumber" bill, e."fullName" collector,
    p."paymentDate" date,p.status,p.method,p.amount,p."collectionExpense" expense,p."collectionBatchId" batch
    FROM "Payment" p JOIN "Sale" s ON s.id=p."saleId" JOIN "Employee" e ON e.id=p."collectedById" JOIN "Customer" c ON c.id=s."customerId"
    WHERE p."paymentDate">=${from} AND p."paymentDate"<${to} ${f.query ? Prisma.sql`AND (s."billNumber" ILIKE ${pattern} OR c."fullName" ILIKE ${pattern} OR e."fullName" ILIKE ${pattern})` : Prisma.empty}
    ORDER BY p."paymentDate" DESC,p.id LIMIT ${paymentWindow.take} OFFSET ${paymentWindow.skip}` : [];
  const collectionTrend = needsCollections ? await tx.$queryRaw<NumericRow[]>`SELECT to_char(date_trunc('month',(p."paymentDate" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Colombo'),'YYYY-MM') label,
    sum(p.amount) FILTER (WHERE p.status='POSTED') value FROM "Payment" p JOIN "Sale" s ON s.id=p."saleId" JOIN "Customer" c ON c.id=s."customerId"
    JOIN "Employee" e ON e.id=p."collectedById" WHERE p."paymentDate">=${from} AND p."paymentDate"<${to}
      ${f.query ? Prisma.sql`AND (s."billNumber" ILIKE ${pattern} OR c."fullName" ILIKE ${pattern} OR e."fullName" ILIKE ${pattern})` : Prisma.empty}
    GROUP BY 1 ORDER BY 1` : [];

  const [balance, aging] = needsBalance ? await Promise.all([
    tx.$queryRaw<NumericRow[]>`WITH paid AS (SELECT "saleId",sum(amount) amount FROM "Payment" WHERE status='POSTED' GROUP BY "saleId")
      SELECT coalesce(sum(s."totalAmount"-s."advancePayment"-coalesce(p.amount,0)),0) amount FROM "Sale" s JOIN "Customer" c ON c.id=s."customerId" LEFT JOIN paid p ON p."saleId"=s.id
      WHERE s.status='ACTIVE' ${receivableSearch}`,
    tx.$queryRaw<NumericRow[]>`WITH paid AS (SELECT "saleId",sum(amount) amount FROM "Payment" WHERE status='POSTED' GROUP BY "saleId"),
      payment_allocated AS (SELECT "paymentId",sum(amount) amount FROM "PaymentAllocation" GROUP BY "paymentId"),
      allocated AS (SELECT a."installmentId",sum(a.amount) amount,bool_and(p."saleId"=i."saleId" AND pa.amount<=p.amount) valid
        FROM "PaymentAllocation" a JOIN "Payment" p ON p.id=a."paymentId" AND p.status='POSTED' JOIN payment_allocated pa ON pa."paymentId"=p.id
        JOIN "Installment" i ON i.id=a."installmentId" GROUP BY a."installmentId"),
      scope AS (SELECT s.id sale_id,s."totalAmount"-s."advancePayment"-coalesce(p.amount,0) parent_due FROM "Sale" s
        JOIN "Customer" c ON c.id=s."customerId" LEFT JOIN paid p ON p."saleId"=s.id WHERE s.status='ACTIVE' ${receivableSearch}),
      obligations AS (SELECT s.id sale_id, s."totalAmount"-s."advancePayment"-coalesce(p.amount,0) parent_due,
        i.id installment_id, i."dueDate"::date due_day, i."scheduledAmount"-coalesce(a.amount,0) unpaid,
        (coalesce(a.valid,true) AND i."scheduledAmount">=coalesce(a.amount,0) AND i."scheduledAmount">=0
          AND s."totalAmount"-s."advancePayment"-coalesce(p.amount,0)>=0) valid
        FROM "Sale" s JOIN "Customer" c ON c.id=s."customerId" JOIN "Installment" i ON i."saleId"=s.id AND i."scheduleCurrent"
        LEFT JOIN paid p ON p."saleId"=s.id LEFT JOIN allocated a ON a."installmentId"=i.id WHERE s.status='ACTIVE' ${receivableSearch}),
      scoped AS (SELECT scope.sale_id,scope.parent_due,count(o.installment_id) obligation_count,coalesce(sum(o.unpaid),0) schedule_due,
        coalesce(bool_and(o.valid),true) valid,
        coalesce(sum(o.unpaid) FILTER (WHERE o.due_day>=${today}::date),0) future,
        coalesce(sum(o.unpaid) FILTER (WHERE o.due_day<${today}::date AND o.due_day>=${today}::date-30),0) d30,
        coalesce(sum(o.unpaid) FILTER (WHERE o.due_day<${today}::date-30 AND o.due_day>=${today}::date-60),0) d60,
        coalesce(sum(o.unpaid) FILTER (WHERE o.due_day<${today}::date-60 AND o.due_day>=${today}::date-90),0) d90,
        coalesce(sum(o.unpaid) FILTER (WHERE o.due_day<${today}::date-90),0) d91
        FROM scope LEFT JOIN obligations o ON o.sale_id=scope.sale_id GROUP BY scope.sale_id,scope.parent_due)
      SELECT coalesce(sum(parent_due),0) parent_outstanding,
        coalesce(sum(schedule_due) FILTER (WHERE obligation_count>0 AND valid AND schedule_due=parent_due),0) reconciled_schedule,
        coalesce(sum(future) FILTER (WHERE obligation_count>0 AND valid AND schedule_due=parent_due),0) future,
        coalesce(sum(d30) FILTER (WHERE obligation_count>0 AND valid AND schedule_due=parent_due),0) d30,
        coalesce(sum(d60) FILTER (WHERE obligation_count>0 AND valid AND schedule_due=parent_due),0) d60,
        coalesce(sum(d90) FILTER (WHERE obligation_count>0 AND valid AND schedule_due=parent_due),0) d90,
        coalesce(sum(d91) FILTER (WHERE obligation_count>0 AND valid AND schedule_due=parent_due),0) d91,
        count(*) FILTER (WHERE obligation_count=0 OR NOT valid OR schedule_due<>parent_due) exceptions FROM scoped`,
  ]) : [[], []] as [NumericRow[], NumericRow[]];

  let rows: NumericRow[] = [];
  let totalRows = saleTotal;
  let trends = saleTrend;
  let secondaryTitle = "";
  let secondaryTrends: NumericRow[] = [];
  let tertiaryTitle = "";
  let tertiaryTrends: NumericRow[] = [];
  let groups: NumericRow[] = [];
  let cards = [summary("Current effective sales value", salesTotals[0]?.contract, "Sale-date cohort; ACTIVE, PAID and WRITTEN_OFF; cancelled excluded"),
    countSummary("In-scope contract sales", salesTotals[0]?.count, "Bills included in the current effective contract sales metric"),
    summary("Advance receipts", advances[0]?.amount, "Recorded advance on sales created in period; legacy receipt date may be unavailable"),
    ...(f.category === "overview" ? [summary("Installment collections", collections[0]?.posted, "POSTED Payment amount by payment date; advances excluded")] : []),
    countSummary("Effective units", salesTotals[0]?.quantity, "Current effective SaleItem quantities; replacement revisions are excluded")];
  let notices = ["Period activity is separate from live balances. Date filters do not reconstruct historical closing balances.",
    "Sale date and payment date use Asia/Colombo day boundaries. Legacy advances use sale record creation date because no independent receipt timestamp is stored.",
    "Charts group the ten largest categories. Paginated supporting records and summary values use the full filtered scope."];
  if (f.category === "sales") {
    rows = sales; trends = saleTrend;
    groups = await salesGroups(tx, f, from, to, pattern, saleStatus, saleSearch);
    totalRows = saleListingCount;
    cards.push(summary("Parent minus effective line value", salesTotals[0]?.line_delta, `${salesTotals[0]?.line_mismatch_count ?? 0} in-scope bills differ; diagnostic only, no amount is adjusted`));
    notices.push("Contract sales value uses one current parent Sale total per bill for ACTIVE, PAID and WRITTEN_OFF; CANCELLED is excluded from the primary value.",
      "Effective SaleItems are used only for product mix and quantity, so replacement revisions are not added twice. Product names use stored SaleItem labels; brand and salesperson names use current catalogue/employee labels.",
      "Customer name is current. Area uses the bill-recorded snapshot where available; current customer area is explicitly prefixed when used as a fallback.");
  } else if (f.category === "collections") {
    rows = paymentRows; totalRows = paymentRowsCount;
    trends = collectionTrend;
    groups = await collectionGroups(tx, f, from, to, pattern);
    cards = [summary("Gross posted receipts", collections[0]?.posted, "Valid POSTED payments by payment date; excludes advances"),
      countSummary("Posted receipts", collections[0]?.posted_count, "Each Payment counted once"),
      summary("Recorded collection expenses", new Prisma.Decimal(String(batchExpense[0]?.entry ?? 0)).plus(String(batchExpense[0]?.shared ?? 0)), "Individual payment expenses plus batch shared expense, each at source grain"),
      summary("Voided payment value", collections[0]?.voided, "VOIDED receipts are displayed as activity, excluded from valid receipts")];
    notices = ["Shared batch expenses are counted once from the authoritative commission batch snapshot; not allocated to collectors or bills.",
      "Payment voiding does not imply its recorded expense was reversed. Expense total is gross recorded source amounts.",
      "Executed refunds are shown separately and are not netted against historical receipt totals.",
      ...(f.query ? ["A bill/name search omits unallocatable shared batch expense from the filtered expense total; no shared amount is assigned to a searched bill or collector."] : []),
      "Collector names are current Employee labels. Area uses the bill-recorded snapshot where present; otherwise current customer area is explicitly identified."];
  } else if (f.category === "receivables") {
    const eligibleObligations = receivableObligations(pattern, f.query, today);
    const receivableCount = await tx.$queryRaw<{ count: bigint }[]>`WITH ${eligibleObligations} SELECT count(*) FROM report_obligations`;
    totalRows = Number(receivableCount[0].count);
    const w = resultWindow(f, totalRows, exportLimit);
    rows = await tx.$queryRaw<NumericRow[]>`WITH ${eligibleObligations}
      SELECT id,bill,customer,"installmentNumber",due_day AS due_date,scheduled,allocated,unpaid,"agingBand"
      FROM report_obligations ORDER BY due_day,bill,"installmentNumber",id LIMIT ${w.take} OFFSET ${w.skip}`;
    trends = [];
    const a = aging[0];
    cards = [summary("Current active outstanding", balance[0]?.amount, "Live point-in-time parent balance; ACTIVE bills only"),
      summary("Aging: not yet overdue", a?.future, "Unpaid current schedule obligations due today or later"),
      summary("Overdue: 1–30 days", a?.d30, "Unpaid valid current schedule obligations, per installment"),
      summary("Over 30 days overdue", new Prisma.Decimal(String(a?.d60 ?? 0)).plus(String(a?.d90 ?? 0)).plus(String(a?.d91 ?? 0)), "Combined older aging bands; see distribution below")];
    groups = [{ label: "Not yet overdue (incl. due today)", value: money(a?.future) }, { label: "1–30 days overdue", value: money(a?.d30) },
      { label: "31–60 days overdue", value: money(a?.d60) }, { label: "61–90 days overdue", value: money(a?.d90) },
      { label: "Over 90 days overdue", value: money(a?.d91) }];
    if (f.groupBy === "customer") groups = await tx.$queryRaw<NumericRow[]>`WITH paid AS (SELECT "saleId",sum(amount) amount FROM "Payment" WHERE status='POSTED' GROUP BY "saleId")
      SELECT c."fullName" label,sum(s."totalAmount"-s."advancePayment"-coalesce(p.amount,0)) value FROM "Sale" s JOIN "Customer" c ON c.id=s."customerId"
      LEFT JOIN paid p ON p."saleId"=s.id WHERE s.status='ACTIVE' ${receivableSearch} GROUP BY c.id,c."fullName" ORDER BY value DESC LIMIT 10`;
    else if (f.groupBy === "area") groups = await tx.$queryRaw<NumericRow[]>`WITH paid AS (SELECT "saleId",sum(amount) amount FROM "Payment" WHERE status='POSTED' GROUP BY "saleId")
      SELECT CASE WHEN cs.area IS NOT NULL THEN 'Bill recorded: '||cs.area WHEN c.area IS NOT NULL THEN 'Current customer: '||c.area ELSE 'Not recorded' END label,
      sum(s."totalAmount"-s."advancePayment"-coalesce(p.amount,0)) value FROM "Sale" s JOIN "Customer" c ON c.id=s."customerId"
      LEFT JOIN "SaleCustomerSnapshot" cs ON cs."saleId"=s.id LEFT JOIN paid p ON p."saleId"=s.id WHERE s.status='ACTIVE' ${receivableSearch} GROUP BY 1 ORDER BY value DESC LIMIT 10`;
    notices = [`Aging is assigned per unpaid current installment obligation using ${today} as the Colombo business date. Due today is not overdue.`,
      `Current parent outstanding is ${money(a?.parent_outstanding)}; reconciled current-schedule obligations are ${money(a?.reconciled_schedule)}. ${a?.exceptions ?? 0} bills have invalid or unreconciled schedule evidence and are excluded from aging.`,
      "This is a live current balance report, not a historical balance at the selected period end.",
      "Customer names are current labels. The detail table includes only unpaid obligations from fully reconciled current schedules; unsupported or missing schedules remain in parent outstanding and exception notices.",
      ...(f.groupBy === "customer" ? ["Customer chart shows the ten largest current balances; the unpaid obligation table is paginated below."] :
        f.groupBy === "area" ? ["Area is the bill-recorded snapshot where present, otherwise current customer area, explicitly labeled."] : [])];
  } else if (f.category === "overview") {
    cards = [...cards, summary("Executed refund outflows", refunds[0]?.amount, "Refund records with paidAt and executed status, by execution date"),
      summary("Current outstanding", balance[0]?.amount, "Live point-in-time ACTIVE bill balance"),
      summary("Current overdue", new Prisma.Decimal(String(aging[0]?.d30 ?? 0)).plus(String(aging[0]?.d60 ?? 0)).plus(String(aging[0]?.d90 ?? 0)).plus(String(aging[0]?.d91 ?? 0)), "Valid current obligations past due; per-installment aging"),
      summary("Recorded collection expenses", new Prisma.Decimal(String(batchExpense[0]?.entry ?? 0)).plus(String(batchExpense[0]?.shared ?? 0)), "Recorded payment-entry plus once-per-batch shared expenses"),
      countSummary("Cancellation requests", lifecycle[0]?.cancellation_count, "Requests recorded in the selected period; not a cash reversal"),
      countSummary("Return records", lifecycle[0]?.return_count, "Return lifecycle records created; not equivalent to executed refunds"),
      countSummary("Write-off actions", lifecycle[0]?.writeoff_count, "Recorded WRITE_OFF events; not cash received")];
    rows = sales;
    totalRows = saleListingCount;
    const a = aging[0];
    groups = [{ label: "Not yet overdue (incl. due today)", value: money(a?.future) }, { label: "1–30 days overdue", value: money(a?.d30) },
      { label: "31–60 days overdue", value: money(a?.d60) }, { label: "61–90 days overdue", value: money(a?.d90) },
      { label: "Over 90 days overdue", value: money(a?.d91) }];
    secondaryTitle = "Dated correction movement (net contract change)";
    secondaryTrends = correctionMovements;
    tertiaryTitle = "POSTED installment collections";
    tertiaryTrends = collectionTrend;
    notices.push("The refund figure is executed gross outflow and does not net any separate recovery or reversal movement.",
      "Correction movement uses immutable SaleCorrection before/after totals by recorded correction date, separately from sale-date effective value.",
      "Cancelled sales are excluded from effective sales value; write-off and returns remain distinguishable through status and recorded lifecycle counts.",
      `${aging[0]?.exceptions ?? 0} active bills have missing, invalid or unreconciled current schedules and are excluded from installment aging; their balances remain in current outstanding.`,
      "Collector, salesperson and customer-area labels are current unless the displayed label explicitly says bill-recorded. Product names use stored SaleItem labels; brand labels use current catalogue names.");
  }

  return {
    summary: cards,
    rows: rows.map((r) => normalizeRow(r)), totalRows,
    trends: trends.map((r) => ({ label: String(r.label), value: money(r.value) })),
    secondaryTitle,
    secondaryTrends: secondaryTrends.map((r) => ({ label: String(r.label), value: money(r.value) })),
    tertiaryTitle,
    tertiaryTrends: tertiaryTrends.map((r) => ({ label: String(r.label), value: money(r.value) })),
    groups: groups.map((r) => ({ label: String(r.label), value: money(r.value) })),
    notices,
  };
}

function normalizeRow(row: NumericRow): ReportRow {
  const cells: Record<string, string | number | null> = {};
  for (const [key, value] of Object.entries(row)) {
    cells[key] = value == null ? null : value instanceof Date ? (key.endsWith("_at") ? value.toISOString() : collectionDay(value)) :
      typeof value === "object" && "toFixed" in value && typeof value.toFixed === "function" ? value.toFixed(2) :
      typeof value === "bigint" ? value.toString() : String(value);
  }
  return { id: String(row.id ?? row.bill ?? `${row.label ?? "report-row"}-${row.date ?? row.due_date ?? ""}`), cells };
}
