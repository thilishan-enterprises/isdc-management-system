import assert from "node:assert/strict";
import { Client } from "pg";
import { createRequire } from "node:module";
import process from "node:process";
import { validateDisposableDatabaseTarget } from "./database-target-safety.mjs";
import "tsx/cjs";

process.env.TZ = "UTC";
const databaseUrl = process.env.DATABASE_URL;
const expectedDatabase = process.env.ISDC_EXPECTED_TEST_DATABASE;
if (!databaseUrl || !expectedDatabase || process.env.TEST_DATABASE_URL) {
  throw new Error("Final Sales acceptance requires its dedicated DATABASE_URL and has no fallback.");
}
const url = new URL(databaseUrl);
if (url.hostname !== "127.0.0.1" || url.username !== "shell_e2e" || url.pathname !== `/${expectedDatabase}` ||
    !/^salesfinal_[a-f0-9]{12}$/.test(expectedDatabase)) {
  throw new Error("Final Sales acceptance target is not the exact generated disposable database.");
}
validateDisposableDatabaseTarget(databaseUrl, { expectedDatabase, expectedPort: Number(url.port) });

const require = createRequire(import.meta.url);
const { prisma } = require("../src/lib/prisma.ts");
const { readSaleDeletionPlan, performSaleDeletionInTransaction } = require("../src/lib/sale-deletion-management.ts");
const { applySalePaymentCorrectionInTransaction } = require("../src/lib/sale-payment-correction.ts");
const client = new Client({ connectionString: databaseUrl, connectionTimeoutMillis: 5_000, query_timeout: 15_000 });
let passed = 0;
async function check(label, run) {
  await run();
  passed += 1;
  process.stdout.write(`PASS ${label}\n`);
}

try {
  await client.connect();
  const identity = (await client.query("SELECT current_database() AS db,current_user AS actor,current_setting('server_version_num')::int AS version")).rows[0];
  assert.equal(identity.db, expectedDatabase);
  assert.equal(identity.actor, "shell_e2e");
  assert.ok(identity.version >= 160000 && identity.version < 170000);
  process.stdout.write(`VERIFIED loopback disposable PostgreSQL 16 database ${identity.db}.\n`);

  await check("unified product correction persisted current Sale, SaleItem, installment and correction evidence", async () => {
    const row = (await client.query(`SELECT s."totalAmount"::text total,
      (SELECT i."unitPrice"::text FROM "SaleItem" i WHERE i."saleId"=s.id AND i.effective ORDER BY i.id LIMIT 1) price,
      (SELECT sum(i."scheduledAmount")::text FROM "Installment" i WHERE i."saleId"=s.id AND i."scheduleCurrent") schedule,
      (SELECT count(*)::int FROM "SaleCorrection" c WHERE c."saleId"=s.id) corrections,
      (SELECT count(*)::int FROM "AuditLog" a JOIN "SaleCorrection" c ON c.id=a."entityId" WHERE c."saleId"=s.id AND a.action='SALE_FINANCIAL_CORRECTED') audits
      FROM "Sale" s WHERE s.id='review-sale-1'`)).rows[0];
    assert.deepEqual(row, { total: "510.00", price: "510.00", schedule: "460.00", corrections: 3, audits: 1 });
  });

  await check("stale and injected-failure edit fixtures remained unchanged", async () => {
    const rows = (await client.query(`SELECT s.id,s."totalAmount"::text total,s.notes,
      (SELECT count(*)::int FROM "SaleCorrection" c WHERE c."saleId"=s.id) corrections
      FROM "Sale" s WHERE s.id IN ('review-sale-2','review-sale-3') ORDER BY s.id`)).rows;
    assert.deepEqual(rows, [
      { id: "review-sale-2", total: "500.00", notes: null, corrections: 0 },
      { id: "review-sale-3", total: "500.00", notes: "Synthetic concurrent metadata version advance", corrections: 1 },
    ]);
  });

  await check("production payment service adds, replaces and reverses a posted receipt with allocation evidence", async () => {
    const admin = await prisma.user.findFirst({ where: { username: { startsWith: "admin-" }, role: "ADMIN" }, select: { id: true } });
    assert.ok(admin?.id, "Synthetic administrator is missing.");
    const sale = await prisma.sale.findUniqueOrThrow({ where: { id: "review-sale-1" }, select: { id: true, updatedAt: true, saleDate: true } });
    const saleDate = sale.saleDate.toISOString().slice(0, 10);
    const firstDueDate = new Date(sale.saleDate);
    firstDueDate.setUTCDate(firstDueDate.getUTCDate() + 30);
    const authorization = { actorId: admin.id, approvedByUserId: admin.id, evidenceVerified: true };
    const add = await prisma.$transaction(tx => applySalePaymentCorrectionInTransaction(tx, authorization, {
      saleId: sale.id, requestKey: "cf57cab5-654a-44b8-a923-4f1ac1d5a852", expectedUpdatedAt: sale.updatedAt.toISOString(),
      reason: "Synthetic posted receipt acceptance", kind: "ADD_PAYMENT",
      payment: { amount: "10.00", date: saleDate, collectorEmployeeId: "audit-salesperson", method: "CASH", notes: "Synthetic receipt" },
      evidence: { kind: "RECEIPT", reference: "SYNTHETIC-RECEIPT-EDIT-01" },
    }));
    assert.equal(add.success, true, JSON.stringify(add));
    const posted = await prisma.payment.findUniqueOrThrow({ where: { id: add.paymentId }, select: { id: true, updatedAt: true, status: true,
      amount: true, allocations: { select: { amount: true } } } });
    assert.equal(posted.status, "POSTED");
    assert.equal(posted.amount.toFixed(2), "10.00");
    assert.equal(posted.allocations.reduce((sum, row) => sum + Number(row.amount), 0), 10);

    const currentSale = await prisma.sale.findUniqueOrThrow({ where: { id: sale.id }, select: { updatedAt: true } });
    const replace = await prisma.$transaction(tx => applySalePaymentCorrectionInTransaction(tx, authorization, {
      saleId: sale.id, requestKey: "6d5f8101-f58e-44a5-ae88-2d92b6cb3da7", expectedUpdatedAt: currentSale.updatedAt.toISOString(),
      reason: "Synthetic receipt amount recording correction", kind: "REPLACE_PAYMENT", paymentId: posted.id,
      expectedPaymentUpdatedAt: posted.updatedAt.toISOString(), monthlyAmount: "100.00", firstDueDate: firstDueDate.toISOString().slice(0, 10),
      payment: { amount: "8.00", date: saleDate, collectorEmployeeId: "audit-salesperson", method: "CASH", notes: "Synthetic corrected receipt" },
      evidence: { kind: "RECORDING_ERROR", reference: "SYNTHETIC-ENTRY-ERROR-EDIT-01" },
    }));
    assert.equal(replace.success, true, JSON.stringify(replace));
    const replacement = await prisma.payment.findUniqueOrThrow({ where: { id: replace.replacementPaymentId }, select: { id: true, updatedAt: true, status: true, amount: true } });
    assert.equal(replacement.status, "POSTED");
    assert.equal(replacement.amount.toFixed(2), "8.00");
    assert.equal((await prisma.payment.findUniqueOrThrow({ where: { id: posted.id }, select: { status: true } })).status, "VOIDED");

    const afterReplace = await prisma.sale.findUniqueOrThrow({ where: { id: sale.id }, select: { updatedAt: true } });
    const reverse = await prisma.$transaction(tx => applySalePaymentCorrectionInTransaction(tx, authorization, {
      saleId: sale.id, requestKey: "27d9b7c8-4b4c-4424-9ec1-482f040c4826", expectedUpdatedAt: afterReplace.updatedAt.toISOString(),
      reason: "Synthetic duplicate receipt removal", kind: "REVERSE_PAYMENT", paymentId: replacement.id,
      expectedPaymentUpdatedAt: replacement.updatedAt.toISOString(), monthlyAmount: "100.00", firstDueDate: firstDueDate.toISOString().slice(0, 10),
      evidence: { kind: "RECORDING_ERROR", reference: "SYNTHETIC-DUPLICATE-ENTRY-EDIT-01" },
    }));
    assert.equal(reverse.success, true, JSON.stringify(reverse));
    const finalRows = await prisma.payment.findMany({ where: { saleId: sale.id }, orderBy: { createdAt: "asc" }, select: { status: true, amount: true } });
    assert.deepEqual(finalRows.map(row => [row.status, row.amount.toFixed(2)]), [["VOIDED", "10.00"], ["VOIDED", "8.00"]]);
    const currentSchedule = await prisma.installment.findMany({ where: { saleId: sale.id, scheduleCurrent: true }, select: { scheduledAmount: true } });
    assert.ok(currentSchedule.length > 0);
    assert.equal(currentSchedule.reduce((sum, row) => sum + Number(row.scheduledAmount), 0), 460);
    assert.equal(await prisma.saleCorrection.count({ where: { saleId: sale.id } }), 6);
  });

  const paidBlocked = (await client.query(`SELECT
      (SELECT count(*)::int FROM "Sale" WHERE id='sales-final-delete-sale') live_sale,
      (SELECT count(*)::int FROM "SaleDeletionTombstone" WHERE "originalSaleId"='sales-final-delete-sale') tombstones,
      (SELECT count(*)::int FROM "AuditLog" WHERE action='SALE_PERMANENTLY_DELETED' AND "entityId"='sales-final-delete-sale') deletion_audits,
      (SELECT count(*)::int FROM "Payment" WHERE id='sales-final-delete-payment' AND "saleId"='sales-final-delete-sale' AND "saleIdentityId"='sales-final-delete-sale' AND status='POSTED' AND amount=100) live_posted_payment,
      (SELECT count(*)::int FROM "Sale" WHERE id='sales-final-delete-sale' AND "advancePayment"=0) retained_advance,
      (SELECT count(*)::int FROM "PaymentAllocation" WHERE id='sales-final-delete-allocation' AND "paymentId"='sales-final-delete-payment' AND "installmentId"='sales-final-delete-installment' AND amount=100) retained_allocation,
      (SELECT count(*)::int FROM "EmployeeCollectionCommission" WHERE "batchId"='sales-final-delete-batch' AND amount=10) retained_collection_commission,
      (SELECT count(*)::int FROM "SaleRegistrationSubmission" WHERE id='sales-final-delete-receipt' AND "saleId"='sales-final-delete-sale' AND "originalSaleId"='sales-final-delete-sale') retained_receipt,
      (SELECT count(*)::int FROM "SaleCustomerSnapshot" WHERE id='sales-final-delete-snapshot' AND "saleId"='sales-final-delete-sale' AND "saleIdentityId"='sales-final-delete-sale') retained_snapshot
    `)).rows[0];
  await check("posted-payment-only and advance-only sales remain blocked without authoritative reconciliation", async () => {
    assert.deepEqual(paidBlocked, {
      live_sale: 1,
      tombstones: 0,
      deletion_audits: 0,
      live_posted_payment: 1,
      retained_advance: 1,
      retained_allocation: 1,
      retained_collection_commission: 1,
      retained_receipt: 1,
      retained_snapshot: 1,
    });
    await assert.rejects(
      () => client.query(`DELETE FROM "Sale" WHERE id='sales-final-delete-sale'`),
      /posted payment lacks authoritative reconciliation evidence/,
      "Direct SQL must not delete a posted-payment sale based on caller-supplied tombstone assertions.",
    );
    await assert.rejects(
      () => client.query(`DELETE FROM "Sale" WHERE id='sales-final-advance-blocked'`),
      /advance lacks authoritative reconciliation evidence/,
      "Direct SQL must not delete a sale with an unreconciled advance.",
    );
    assert.equal((await client.query(`SELECT count(*)::int n FROM "Sale" WHERE id IN ('sales-final-delete-sale','sales-final-advance-blocked')`)).rows[0].n, 2);
  });

  const deleted = (await client.query(`SELECT t.*,i."saleId" live_sale_id,i."deletedAt",r.id receipt_id,r."saleId" receipt_live_sale_id,
      r."originalSaleId" receipt_identity_id,
      (SELECT count(*)::int FROM "SaleItem" item WHERE item."saleIdentityId"=t."originalSaleId") retained_items,
      (SELECT count(*)::int FROM "Payment" p WHERE p."saleIdentityId"=t."originalSaleId") retained_payments,
      (SELECT count(*)::int FROM "Payment" p WHERE p."saleIdentityId"=t."originalSaleId" AND p."saleId" IS NULL AND p.status='POSTED') detached_posted_payments,
      (SELECT count(*)::int FROM "PaymentAllocation" a JOIN "Payment" p ON p.id=a."paymentId" WHERE p."saleIdentityId"=t."originalSaleId") retained_allocations,
      (SELECT count(*)::int FROM "EmployeeCollectionCommission" c JOIN "CollectionBatch" b ON b.id=c."batchId" JOIN "Payment" p ON p."collectionBatchId"=b.id WHERE p."saleIdentityId"=t."originalSaleId") retained_collection_commissions,
      (SELECT count(*)::int FROM "AuditLog" a WHERE a.action='SALE_PERMANENTLY_DELETED' AND a."entityId"=t."originalSaleId") deletion_audits
      FROM "SaleDeletionTombstone" t JOIN "SaleIdentity" i ON i.id=t."originalSaleId"
      LEFT JOIN "SaleRegistrationSubmission" r ON r."originalSaleId"=i.id
      WHERE t."originalSaleId"='sales-final-delete-eligible'`)).rows[0];
  await check("eligible unpaid sale deletion retained stable identity, registration receipt, SaleItem and one audit", async () => {
    assert.ok(deleted, "Synthetic deletion tombstone missing; the browser deletion case did not run.");
    assert.equal(deleted.live_sale_id, null);
    assert.ok(deleted.deletedAt);
    assert.equal(deleted.receipt_id, "sales-final-delete-eligible-receipt");
    assert.equal(deleted.receipt_live_sale_id, null);
    assert.equal(deleted.receipt_identity_id, "sales-final-delete-eligible");
    assert.equal(deleted.retained_items, 1);
    // The separate eligible fixture has no advance, posted payment, or payment-linked evidence.
    assert.equal(deleted.retained_payments, 0);
    assert.equal(deleted.detached_posted_payments, 0);
    assert.equal(deleted.retained_allocations, 0);
    assert.equal(deleted.retained_collection_commissions, 0);
    assert.equal(deleted.deletionReason, null, "The unpaid deletion was submitted without an optional reason.");
    assert.equal(deleted.deletion_audits, 1);
    assert.match(deleted.requestKey, /^[0-9a-f-]{36}$/i);
  });

  await check("deleted request replays exactly without writes and rejects conflicting replay", async () => {
    const evidence = deleted.financialEligibilityEvidence;
    const input = {
      saleId: deleted.originalSaleId,
      requestKey: deleted.requestKey,
      expectedUpdatedAt: deleted.expectedUpdatedAt.toISOString(),
      reviewDigest: deleted.reconciliationDigest,
      reason: deleted.deletionReason,
      paymentEvidence: evidence.payments,
      ...(evidence.advance ? { advanceEvidence: evidence.advance } : {}),
      inventoryCorrectionReference: deleted.inventoryCorrectionReference,
    };
    const beforeAudits = deleted.deletion_audits;
    const replay = await prisma.$transaction(tx => performSaleDeletionInTransaction(tx,
      { id: deleted.deletedByUserId, approvedById: deleted.approvedByUserId }, input));
    assert.deepEqual(replay, { success: true, replayed: true, billNumber: deleted.billNumber });
    const conflict = await prisma.$transaction(tx => performSaleDeletionInTransaction(tx,
      { id: deleted.deletedByUserId, approvedById: deleted.approvedByUserId }, { ...input, reason: `${input.reason} changed` }));
    assert.equal(conflict.success, false);
    assert.match(conflict.error, /already used/);
    const afterAudits = (await client.query(`SELECT count(*)::int n FROM "AuditLog" WHERE action='SALE_PERMANENTLY_DELETED' AND "entityId"=$1`, [deleted.originalSaleId])).rows[0].n;
    assert.equal(afterAudits, beforeAudits);
  });

  await check("unselected deletion preview fixture remains available", async () => {
    assert.equal((await client.query(`SELECT count(*)::int n FROM "Sale" WHERE id='sales-final-delete-preview'`)).rows[0].n, 1);
  });

  await check("injected deletion audit failure rolls back tombstone and physical Sale delete", async () => {
    const admin = await prisma.user.findFirst({ where: { username: { startsWith: "admin-" }, role: "ADMIN" }, select: { id: true } });
    assert.ok(admin?.id);
    const plan = await prisma.$transaction(tx => readSaleDeletionPlan(tx, "sales-final-delete-rollback"));
    assert.ok(plan);
    const input = {
      saleId: plan.saleId, requestKey: "f189fc51-72f0-4b72-a914-481ed39f4a12", expectedUpdatedAt: plan.expectedUpdatedAt,
      reviewDigest: plan.reviewDigest, reason: "Synthetic forced deletion rollback",
      paymentEvidence: [], inventoryCorrectionReference: "SYNTHETIC-ROLLBACK-INVENTORY-9004",
    };
    await assert.rejects(() => prisma.$transaction(tx => performSaleDeletionInTransaction(tx,
      { id: admin.id, approvedById: admin.id }, input)), /Synthetic forced deletion audit failure/);
    assert.equal((await client.query(`SELECT count(*)::int n FROM "Sale" WHERE id='sales-final-delete-rollback'`)).rows[0].n, 1);
    assert.equal((await client.query(`SELECT count(*)::int n FROM "SaleDeletionTombstone" WHERE "originalSaleId"='sales-final-delete-rollback'`)).rows[0].n, 0);
    assert.equal((await client.query(`SELECT count(*)::int n FROM "AuditLog" WHERE action='SALE_PERMANENTLY_DELETED' AND "entityId"='sales-final-delete-rollback'`)).rows[0].n, 0);
  });

  await check("concurrent edit/delete leaves exactly one serialized result", async () => {
    const result = (await client.query(`SELECT
      (SELECT count(*)::int FROM "Sale" WHERE id='sales-final-race-sale') live_sale,
      (SELECT count(*)::int FROM "SaleDeletionTombstone" WHERE "originalSaleId"='sales-final-race-sale') tombstone,
      (SELECT notes FROM "Sale" WHERE id='sales-final-race-sale') notes`)).rows[0];
    assert.equal(result.live_sale + result.tombstone, 1);
    if (result.live_sale === 1) assert.equal(result.notes, "Concurrent synthetic edit attempt");
    else assert.equal(result.tombstone, 1);
  });
  process.stdout.write(`Final Sales integration assertions passed: ${passed}.\n`);
} finally {
  await client.end();
  await prisma.$disconnect();
}
