import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import Module from "node:module";
import { resolve } from "node:path";
import { Client } from "pg";

const BILL = "3481";
const PRODUCT = "Vintage Putu";
const PRICE = "19900.00";
const args = process.argv.slice(2);
const value = (name) => { const index = args.indexOf(name); return index < 0 ? null : args[index + 1]; };
const applying = args.includes("--apply");
const actorId = value("--actor-user-id");
const connectionString = process.env.HISTORICAL_RECONCILIATION_DATABASE_URL;
if (!connectionString) throw new Error("Set HISTORICAL_RECONCILIATION_DATABASE_URL explicitly; DATABASE_URL is never used as a fallback.");
if (!actorId) throw new Error("Pass --actor-user-id for an active ADMIN account.");
const url = new URL(connectionString);
if (!new Set(["postgres:", "postgresql:"]).has(url.protocol)) throw new Error("Expected a PostgreSQL URL.");
if (url.hostname.toLowerCase().endsWith(".neon.tech") && url.searchParams.get("sslmode") !== "verify-full") throw new Error("Neon targets require sslmode=verify-full.");
const database = decodeURIComponent(url.pathname.slice(1));
const target = { host: url.hostname.toLowerCase(), port: url.port || "5432", database };
if (value("--expected-host") !== target.host || value("--expected-database") !== target.database) {
  throw new Error("Pass the exact --expected-host and --expected-database after independently verifying the intended target.");
}
if (applying && value("--authorize-apply") !== "APPLY BILL 3481") throw new Error('Apply requires --authorize-apply "APPLY BILL 3481".');
if (applying && !value("--preview-file")) throw new Error("Apply requires --preview-file containing the reviewed preview JSON.");

const stableHash = (input) => createHash("sha256").update(JSON.stringify(input)).digest("hex");
const client = new Client({ connectionString, application_name: applying ? "bill-3481-reconciliation-apply" : "bill-3481-reconciliation-preview", connectionTimeoutMillis: 10_000, query_timeout: 30_000 });
let preview;
let prisma;
try {
  await client.connect();
  await client.query("BEGIN READ ONLY");
  const server = (await client.query("SELECT current_database() AS database,current_setting('transaction_read_only') AS read_only,current_setting('server_version_num') AS version")).rows[0];
  if (server.read_only !== "on" || server.database !== target.database) throw new Error("PostgreSQL did not confirm the reviewed read-only target.");
  const actor = (await client.query('SELECT id,role::text,"isActive" FROM "User" WHERE id=$1', [actorId])).rows[0];
  if (!actor || actor.role !== "ADMIN" || !actor.isActive) throw new Error("The supplied actor is not an active ADMIN.");
  const sales = (await client.query(`SELECT s.id,s."billNumber",s.status::text,s."saleDate"::date::text,(s."updatedAt" AT TIME ZONE 'UTC') AS "updatedAt",s."salesEmployeeId",s."totalAmount"::text,s."advancePayment"::text
    FROM "Sale" s WHERE btrim(s."billNumber")=$1`, [BILL])).rows;
  if (sales.length !== 1) throw new Error(`Expected exactly one current bill ${BILL}; found ${sales.length}.`);
  const sale = sales[0];
  const items = (await client.query(`SELECT id,"productId","productBrandId","productName",quantity,"unitPrice"::text,"lineTotal"::text,"stockDeducted"
    FROM "SaleItem" WHERE "saleId"=$1 AND effective ORDER BY id`, [sale.id])).rows;
  const matches = items.filter((item) => item.productName.trim() === PRODUCT);
  if (matches.length !== 1) throw new Error(`Expected exactly one effective ${PRODUCT} line; found ${matches.length}.`);
  const installments = (await client.query(`SELECT "installmentNumber","dueDate"::date::text,"scheduledAmount"::text FROM "Installment" WHERE "saleId"=$1 AND "scheduleCurrent" ORDER BY "dueDate","installmentNumber"`, [sale.id])).rows;
  const immutable = {
    payments: (await client.query(`SELECT p.id,p.amount::text,p.status::text,p."paymentDate",COALESCE(jsonb_agg(jsonb_build_object('id',a.id,'installmentId',a."installmentId",'amount',a.amount::text) ORDER BY a.id) FILTER (WHERE a.id IS NOT NULL),'[]') allocations FROM "Payment" p LEFT JOIN "PaymentAllocation" a ON a."paymentId"=p.id WHERE p."saleId"=$1 GROUP BY p.id ORDER BY p.id`, [sale.id])).rows,
    inventory: (await client.query(`SELECT p.id,p."stockQuantity",p."knownInventoryCost"::text,p."inventoryCostKnown" FROM "Product" p WHERE p.id=ANY($1::text[]) ORDER BY p.id`, [[...new Set(items.map((item) => item.productId))]])).rows,
    inventoryMovements: (await client.query(`SELECT id,type::text,direction::text,quantity,"movementCost"::text,"saleItemId" FROM "InventoryMovement" WHERE "saleId"=$1 ORDER BY id`, [sale.id])).rows,
  };
  const monthlyAmount = installments.reduce((max, row) => Number(row.scheduledAmount) > Number(max) ? row.scheduledAmount : max, "0.00");
  const draft = {
    saleId: sale.id, requestKey: randomUUID(), reason: "One-time owner-approved reconciliation of the stale stored totals after the Vintage Putu unit price was corrected directly in the database console.",
    expectedUpdatedAt: new Date(sale.updatedAt).toISOString(), salesEmployeeId: sale.salesEmployeeId ?? "", inventoryRecordingErrorConfirmed: false,
    lines: items.map((item) => ({ saleItemId: item.id, productId: item.productId, productBrandId: item.productBrandId, quantity: item.quantity, unitPrice: item.id === matches[0].id ? PRICE : Number(item.unitPrice).toFixed(2) })),
    monthlyAmount: Number(monthlyAmount) > 0 ? Number(monthlyAmount).toFixed(2) : "1.00",
    firstDueDate: installments[0]?.dueDate ?? new Date(sale.saleDate).toISOString().slice(0, 10),
  };
  const scope = { billNumber: BILL, productName: PRODUCT, correctUnitPrice: PRICE, saleItemId: matches[0].id };
  const bill4252 = (await client.query(`SELECT count(*)::int AS count,count(DISTINCT id)::int AS distinct_ids FROM "Sale" WHERE btrim("billNumber")='4252'`)).rows[0];
  await client.query("ROLLBACK");

  process.env.DATABASE_URL = connectionString;
  process.env.NODE_ENV = "production";
  const resolveModule = Module._resolveFilename;
  Module._resolveFilename = function(request, parent, isMain, options) {
    if (request === "server-only") return resolve("node_modules/next/dist/compiled/server-only/empty.js");
    return resolveModule.call(this, request, parent, isMain, options);
  };
  const service = await import("../src/lib/sale-correction-management.ts");
  ({ prisma } = await import("../src/lib/prisma.ts"));
  if (!applying) {
    const result = await service.reviewHistoricalSaleReconciliation(actorId, draft, scope);
    if (!result.success) throw new Error(result.error);
    preview = { format: "bill-3481-reconciliation-preview-v1", generatedAt: new Date().toISOString(), target, targetDigest: stableHash(target), actorId, scope, draft,
      stateDigest: result.value.stateDigest, payloadDigest: result.value.payloadDigest, review: result.value, immutableDigest: stableHash(immutable), bill4252: { ...bill4252, action: "none" } };
    process.stdout.write(`${JSON.stringify(preview, null, 2)}\n`);
  } else {
    preview = JSON.parse(await readFile(value("--preview-file"), "utf8"));
    if (preview.format !== "bill-3481-reconciliation-preview-v1" || preview.targetDigest !== stableHash(target) || preview.actorId !== actorId ||
        preview.scope?.billNumber !== BILL || preview.scope?.productName !== PRODUCT || preview.scope?.correctUnitPrice !== PRICE) throw new Error("Preview artifact does not match the authorized target and fixed reconciliation scope.");
    const result = await service.applyHistoricalSaleReconciliation(actorId, preview.draft, preview.stateDigest, preview.payloadDigest, preview.scope);
    if (!result.success) throw new Error(result.error);
    const after = await client.query(`SELECT s."totalAmount"::text,(SELECT COALESCE(sum(i."lineTotal"),0)::text FROM "SaleItem" i WHERE i."saleId"=s.id AND i.effective) AS line_sum,
      (SELECT count(*)::int FROM "SaleItem" i WHERE i."saleId"=s.id AND i.effective AND i."productName"=$2 AND i."unitPrice"=19900 AND i."lineTotal"=i.quantity*19900) AS target_ok,
      (SELECT count(*)::int FROM "EmployeeCommissionAdjustment" a WHERE a."correctionId"=$3) AS commission_adjustments,
      (SELECT count(*)::int FROM "InventoryMovement" m WHERE m."correctionId"=$3) AS inventory_movements
      FROM "Sale" s WHERE s.id=$1`, [preview.draft.saleId, PRODUCT, result.value.correctionId]);
    const immutableAfter = {
      payments: (await client.query(`SELECT p.id,p.amount::text,p.status::text,p."paymentDate",COALESCE(jsonb_agg(jsonb_build_object('id',a.id,'installmentId',a."installmentId",'amount',a.amount::text) ORDER BY a.id) FILTER (WHERE a.id IS NOT NULL),'[]') allocations FROM "Payment" p LEFT JOIN "PaymentAllocation" a ON a."paymentId"=p.id WHERE p."saleId"=$1 GROUP BY p.id ORDER BY p.id`, [preview.draft.saleId])).rows,
      inventory: (await client.query(`SELECT p.id,p."stockQuantity",p."knownInventoryCost"::text,p."inventoryCostKnown" FROM "Product" p WHERE p.id=ANY($1::text[]) ORDER BY p.id`, [[...new Set(preview.draft.lines.map((item) => item.productId))]])).rows,
      inventoryMovements: (await client.query(`SELECT id,type::text,direction::text,quantity,"movementCost"::text,"saleItemId" FROM "InventoryMovement" WHERE "saleId"=$1 ORDER BY id`, [preview.draft.saleId])).rows,
    };
    const check = after.rows[0];
    if (check.totalAmount !== check.line_sum || check.target_ok !== 1 || check.commission_adjustments !== 0 || check.inventory_movements !== 0 || stableHash(immutableAfter) !== preview.immutableDigest) {
      throw new Error("Post-reconciliation integrity verification failed; investigate the atomic correction evidence.");
    }
    process.stdout.write(`${JSON.stringify({ status: "applied-and-verified", correctionId: result.value.correctionId, sequence: result.value.sequence, saleId: preview.draft.saleId, billNumber: BILL, totalAmount: check.totalAmount }, null, 2)}\n`);
  }
} finally {
  await prisma?.$disconnect();
  await client.query("ROLLBACK").catch(() => {});
  await client.end().catch(() => {});
}
