import process from "node:process";
import { pathToFileURL } from "node:url";
import { Client } from "pg";
import { validateCiDatabaseConfiguration } from "./ci-database-safety.mjs";
import "dotenv/config";

export async function buildSaleIssueBackfillPlan(db) {
  const result = await db.query(`
    SELECT
      si.id AS "saleItemId",
      si."saleId",
      si."productId",
      si."productBrandId",
      si."productName",
      si.quantity,
      p.id AS "verifiedProductId",
      pb.id AS "verifiedProductBrandId",
      b.name AS "brandName",
      (SELECT count(*)::integer FROM "ProductBrand" all_pb WHERE all_pb."productId" = si."productId") AS "brandOptionCount",
      im.id AS "existingMovementId"
    FROM "SaleItem" si
    LEFT JOIN "Product" p ON p.id = si."productId"
    LEFT JOIN "ProductBrand" pb
      ON pb.id = si."productBrandId"
      AND pb."productId" = si."productId"
    LEFT JOIN "Brand" b ON b.id = pb."brandId"
    LEFT JOIN "InventoryMovement" im
      ON im."saleItemId" = si.id
      AND im.type = 'SALE_ISSUE'
    ORDER BY si."saleId", si.id
  `);

  const candidates = [];
  const unresolved = [];
  let existing = 0;
  for (const row of result.rows) {
    if (row.existingMovementId) {
      existing += 1;
      continue;
    }
    if (!row.verifiedProductId) {
      unresolved.push({ saleItemId: row.saleItemId, reason: "MISSING_PRODUCT" });
      continue;
    }
    if (row.productBrandId && !row.verifiedProductBrandId) {
      unresolved.push({ saleItemId: row.saleItemId, reason: "UNVERIFIED_PRODUCT_BRAND" });
      continue;
    }
    if (!row.productBrandId && row.brandOptionCount > 0) {
      unresolved.push({ saleItemId: row.saleItemId, reason: "AMBIGUOUS_NULL_PRODUCT_BRAND" });
      continue;
    }
    candidates.push({
      saleItemId: row.saleItemId,
      saleId: row.saleId,
      productId: row.productId,
      productBrandId: row.productBrandId,
      productNameSnapshot: row.productName,
      productBrandIdSnapshot: row.productBrandId,
      brandNameSnapshot: row.brandName,
      quantity: row.quantity,
      originatingEventKey: `sale-issue:${row.saleId}:${row.saleItemId}`,
    });
  }
  return { total: result.rowCount, existing, candidates, unresolved };
}

export async function applySaleIssueBackfill(db, plan, actorUserId) {
  const actor = await db.query(
    `SELECT id FROM "User" WHERE id=$1 AND role='ADMIN' AND "isActive"=true`,
    [actorUserId],
  );
  if (actor.rowCount !== 1) throw new Error("An active ADMIN backfill actor is required.");

  let inserted = 0;
  for (const candidate of plan.candidates) {
    const result = await db.query(
      `INSERT INTO "InventoryMovement" (
        id,"productId","productBrandId","productNameSnapshot","productBrandIdSnapshot","brandNameSnapshot",
        type,direction,quantity,"saleId","saleItemId","actorUserId",reason,"originatingEventKey"
      ) VALUES (
        'backfill_' || md5($1),$2,$3,$4,$5,$6,
        'SALE_ISSUE','OUT',$7,$8,$9,$10,'Historical SaleItem inventory issue backfill',$1
      ) ON CONFLICT ("originatingEventKey") DO NOTHING`,
      [
        candidate.originatingEventKey,
        candidate.productId,
        candidate.productBrandId,
        candidate.productNameSnapshot,
        candidate.productBrandIdSnapshot,
        candidate.brandNameSnapshot,
        candidate.quantity,
        candidate.saleId,
        candidate.saleItemId,
        actorUserId,
      ],
    );
    inserted += result.rowCount;
  }
  return inserted;
}

function verifiedTestUrl() {
  const value = process.env.TEST_DATABASE_URL;
  if (!value) throw new Error("TEST_DATABASE_URL is required; DATABASE_URL is never used as a fallback.");
  if (value === process.env.DATABASE_URL) throw new Error("TEST_DATABASE_URL must not equal DATABASE_URL.");
  const url = new URL(value);
  const databaseName = decodeURIComponent(url.pathname.slice(1));
  if (process.env.CI === "true") {
    const configuration = validateCiDatabaseConfiguration(process.env);
    if (configuration.databaseName !== databaseName) throw new Error("CI database identity mismatch.");
  } else {
    if (!["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) {
      throw new Error("Backfill execution requires an explicit loopback test database.");
    }
    const namedInstance = /^sales-cancellation-phase2-test(?:-[a-z0-9-]+)?$/.test(
      process.env.TEST_DATABASE_INSTANCE_NAME ?? "",
    );
    if (!/(phase4a|inventory|cancellation).*(test|ci|tmp)|(?:test|ci|tmp).*(phase4a|inventory|cancellation)/i.test(databaseName) && !(namedInstance && databaseName === "template1")) {
      throw new Error("Backfill execution requires a verified disposable test database or instance.");
    }
  }
  return value;
}

async function main() {
  const apply = process.argv.includes("--apply");
  const db = new Client({ connectionString: verifiedTestUrl() });
  await db.connect();
  try {
    const plan = await buildSaleIssueBackfillPlan(db);
    let inserted = 0;
    if (apply) {
      const actorUserId = process.env.INVENTORY_BACKFILL_ACTOR_USER_ID;
      if (!actorUserId) throw new Error("INVENTORY_BACKFILL_ACTOR_USER_ID is required in apply mode.");
      await db.query("BEGIN");
      try {
        inserted = await applySaleIssueBackfill(db, plan, actorUserId);
        await db.query("COMMIT");
      } catch (error) {
        await db.query("ROLLBACK");
        throw error;
      }
    }
    console.log(JSON.stringify({
      mode: apply ? "apply" : "dry-run",
      totalSaleItems: plan.total,
      existingMovements: plan.existing,
      eligible: plan.candidates.length,
      unresolvedCount: plan.unresolved.length,
      unresolved: plan.unresolved,
      inserted,
    }));
  } finally {
    await db.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
