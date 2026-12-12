# Historical Sale Financial Reconciliation — Progress

## CLOSED — Production reconciliation verified on 2026-12-12

The owner confirmed that bill 3481 remains ACTIVE. Its sale total changed from LKR 56,600 to LKR 46,700 and outstanding changed from LKR 15,100 to LKR 5,200. The separate LKR 10,000 advance and LKR 31,500 posted collections were preserved, for LKR 41,500 gross received.

The current schedule has one LKR 5,200 installment due 10 May 2026. All seven original installment records, posted payments, and allocations were preserved. Inventory, costing, and commission fingerprints matched. Bill 4252 remained unchanged. SaleCorrection and SaleScheduleRevision evidence was verified.

All 14 full read-only Production audit checks completed with zero findings. All five final read-only UI checks passed. The private operator result and supporting evidence remain in restricted storage outside Git. No further reconciliation run is needed.

## Earlier Production preview checkpoint

Production schema recovery is closed and normal client operations have resumed. The isolated parent-total-only regression passed, including the schedule replacement, retained original installments and payment allocation, and ordinary Sale Edit rejection of the inconsistent baseline. The updated CLI can preview the reported pattern.

Only read-only Production preview preparation is authorized. Use the incident reader and a current active ADMIN actor, keep the preview JSON in restricted local storage, and recheck current receipts, allocations, and lifecycle state. Treat prior figures as comparison evidence, not current facts. Confirm receipt provenance against actual receipt evidence where needed. Review the proposed schedule dates and amounts before any approval. Apply requires a separate owner authorization and fresh concurrency checks. Bill 4252 remains untouched.

## Approved scope

This task implements a narrowly scoped, one-time utility for the known historical inconsistency on bill `3481`, product `Vintage Putu`, whose correct unit price is LKR 19,900. A direct database edit changed the unit price without recalculating the stored line and sale totals. The utility must reconcile the affected financial values without changing posted payments, advance payments, inventory quantities, or costing history.

Production execution is **not authorized** in this implementation task. Development does not contain bill 3481. Implementation and automated verification must use isolated disposable PostgreSQL fixtures. The finished utility may support a later controlled Production run only through explicit target verification, reviewed read-only preview, recovery point, and separate owner authorization.

Bill number 4250 was previously changed directly to 4252. The utility must not reverse that change or fabricate audit history. If 4252 is current, unique, and relationally intact, it needs no financial mutation.

## Required safeguards

- Read-only preview by default; apply requires explicit authorization.
- Exact decimal arithmetic and reuse of existing Financial Sale Correction business logic.
- Atomic transaction, lifecycle/concurrency locking, stale-preview rejection, and idempotent replay.
- Correct line total, sale total, outstanding balance, active schedule, status, and genuinely affected commission entitlement.
- Preserve posted payments, allocations, advance payment, inventory quantities, inventory movements, and costing evidence.
- Transparent immutable audit evidence and post-apply financial-integrity verification.
- Do not weaken ordinary Sale Edit safeguards or add a permanent UI/sidebar module or unnecessary migration.
- Do not load environment files or silently fall back to the normal `DATABASE_URL`.

## Verification matrix

Disposable PostgreSQL coverage must include stale line/sale totals; multiple products and quantities; advance plus installment receipts; corrected total below receipts; schedule revisions; commission history; inventory preservation; rollback; replay; concurrent/stale previews; summaries/reports/exports; and a subsequent ordinary Financial Sale Correction.

## Recovery audit — 2026-12-10

- The worktree contains substantial user-owned uncommitted application work. It must not be reset, stashed, discarded, committed, pushed, or deployed.
- The accepted Sale Correction implementation, financial-integrity audit, database-target isolation tooling, migrations through 45, and scroll-lifecycle investigation are present.
- Neon Development is documented at endpoint `ep-cold-pine-a1ua843m` with all 45 migrations applied and `verify-full` SSL. It must not be used by automated reconciliation tests.
- Production has not been accessed and is not authorized for this task.
- No dedicated historical reconciliation script or test harness was found at recovery time.
- The mobile sidebar Sheet scroll-lock fix and enhanced diagnostics are present. The intermittent long-session scrolling issue remains deferred.

## Implementation — 2026-12-10

- Added `scripts/reconcile-bill-3481.mjs`, a fixed-scope CLI. It never loads dotenv and only accepts `HISTORICAL_RECONCILIATION_DATABASE_URL`. Preview is the default. It checks the exact host/database supplied on the command line, requires `sslmode=verify-full` for Neon, verifies an active ADMIN actor, confirms exactly one bill 3481 and one effective Vintage Putu line, and reports bill 4252 as a no-op contextual check.
- Added separate `reviewHistoricalSaleReconciliation` and `applyHistoricalSaleReconciliation` service entry points. The ordinary `reviewSaleCorrection`/`applySaleCorrection` behavior is unchanged and continues to reject an inconsistent starting baseline.
- The historical entry point permits only the approved pattern: bill 3481; the identified effective Vintage Putu line; LKR 19,900.00; unchanged product, brand, quantity, other lines, and salesperson; exactly one stale target line; every other line arithmetically correct; and the stored sale total equal to the stale stored line sum. Any broader inconsistency is blocked.
- Apply reuses the accepted Serializable Financial Sale Correction transaction, lifecycle/inventory/commission locks, request-key replay protection, immutable `SaleCorrection`/`SaleScheduleRevision`/`AuditLog` evidence, exact-cent financial planner, schedule revision mechanism, and stale state/payload digests.
- Price-only reconciliation creates no inventory or commission mutation. The CLI snapshots payment/allocation, product stock/cost, and inventory-movement evidence and verifies those digests after apply. It also verifies the corrected line arithmetic, effective-line sale total, zero correction inventory movements, and zero commission adjustments.
- Added `scripts/test-bill-3481-reconciliation.mjs`, a random loopback-only PostgreSQL 16 fixture covering multiple products/quantities, advance and installment receipts, the stale line/sale total, schedule revision, commission/inventory/payment preservation, bill 4252 no-op, and idempotent replay. It uses all current migrations and never inherits the application database URL.
- Added package commands `reconcile:bill-3481` and `test:bill-3481-reconciliation`.

## Exact preview and apply commands

These commands are documentation for a future explicitly approved target. They were **not** run against Production. First create and validate an owner-approved recovery point, independently verify the hostname/database and migration state, and use a separately supplied credential. Keep the preview JSON in an access-controlled location because it contains financial and record evidence.

```powershell
$secureUrl = Read-Host 'Approved reconciliation PostgreSQL URL (Neon requires sslmode=verify-full)' -AsSecureString
$urlPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureUrl)
try {
  $env:HISTORICAL_RECONCILIATION_DATABASE_URL = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($urlPointer)
  $preview = npm.cmd --silent run reconcile:bill-3481 -- --actor-user-id '<ACTIVE_ADMIN_USER_ID>' --expected-host '<VERIFIED_HOST>' --expected-database '<VERIFIED_DATABASE>'
  if ($LASTEXITCODE -ne 0) { throw 'Reconciliation preview failed.' }
  [IO.File]::WriteAllText((Join-Path (Get-Location) 'bill-3481-preview.json'), ($preview -join "`n"))
} finally {
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($urlPointer)
  Remove-Item Env:HISTORICAL_RECONCILIATION_DATABASE_URL -ErrorAction SilentlyContinue
}
```

After the owner reviews the target, current/stored totals, receipts, proposed total/outstanding, new schedule, inventory `No change`, commission `No change`, bill-4252 no-op, and preview digests, obtain separate apply authorization and run in a fresh shell:

```powershell
$secureUrl = Read-Host 'Separately authorized write-capable reconciliation URL' -AsSecureString
$urlPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureUrl)
try {
  $env:HISTORICAL_RECONCILIATION_DATABASE_URL = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($urlPointer)
  npm.cmd --silent run reconcile:bill-3481 -- --actor-user-id '<SAME_ACTIVE_ADMIN_USER_ID>' --expected-host '<VERIFIED_HOST>' --expected-database '<VERIFIED_DATABASE>' --apply --preview-file '.\bill-3481-preview.json' --authorize-apply 'APPLY BILL 3481'
  if ($LASTEXITCODE -ne 0) { throw 'Reconciliation apply or verification failed. Inspect the audit evidence before any retry.' }
} finally {
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($urlPointer)
  Remove-Item Env:HISTORICAL_RECONCILIATION_DATABASE_URL -ErrorAction SilentlyContinue
}
```

If any sale, payment, schedule, commission, inventory, or catalogue evidence changes after preview, apply is rejected. Re-run preview and owner review; do not bypass the digest.

## Example disposable preview

The fixture expects two Vintage Putu units plus one other product, LKR 5,000 advance, and LKR 3,000 posted installment receipt. Its key preview values are:

```json
{
  "sale": { "billNumber": "3481", "status": "ACTIVE" },
  "financials": {
    "currentTotal": "25000.00",
    "proposedTotal": "44800.00",
    "grossReceived": "8000.00",
    "proposedOutstanding": "36800.00",
    "overpayment": "0.00"
  },
  "inventoryImpact": "No change",
  "commissionImpact": "No change",
  "bill4252": { "count": 1, "action": "none" }
}
```

## Initial verification results

- TypeScript `tsc --noEmit`: passed.
- Targeted ESLint for the service and both scripts: passed.
- Reconciliation/schedule exact-money tests: 8/8 passed.
- Disposable target-safety tests: 2/2 passed.
- Node syntax checks for both scripts: passed.
- Focused `git diff --check`: passed (only the repository's existing CRLF conversion warning for `package.json`).
- Disposable PostgreSQL acceptance: **not run**. The first sandboxed attempt was denied access to Docker configuration; the approved retry confirmed Docker Desktop's Linux engine pipe does not exist. No PostgreSQL or Neon connection was made. There is no local PostgreSQL service available.

## Initial integration blocker (resolved)

Implementation is code-complete but not financially accepted until `npm run test:bill-3481-reconciliation` passes against disposable PostgreSQL 16 and the broader accepted Sale Correction integration suite is rerun. The unexecuted fixture currently covers the primary historical path and replay; the existing comprehensive Sale Correction fixture supplies rollback, stale review, concurrent collection/inventory/product changes, over-receipt blocking, commission histories, inventory cost layers, and subsequent ordinary correction coverage. Both must pass before any controlled Production procedure.

No Development or Production database was accessed. No financial data was modified.

## Original continuation checklist

1. Start Docker Desktop (Linux engine) or provide an explicitly disposable loopback PostgreSQL 16 test target; do not substitute Neon Development or Production.
2. Run `npm run test:bill-3481-reconciliation` and fix any fixture/service issue without weakening the ordinary correction safeguards.
3. Run `node scripts/test-sale-correction-quantity-increase.mjs` to revalidate rollback, concurrency, stale preview, payments, commission, inventory cost, reporting consumers, replay, and subsequent correction behavior.
4. Run the disposable full financial-integrity audit after reconciliation and preserve its zero-finding result with the fixture evidence.
5. Only after those checks pass, update this document and the acceptance matrix from “code-complete” to verified. Production still requires a separately approved recovery point, read-only preview, owner review, and apply authorization.

## Final acceptance — 2026-12-10

The implementation and disposable verification phase is closed. Both required integration suites exited successfully, each on its own loopback PostgreSQL 16 container with all 45 migrations.

- `npm.cmd run test:bill-3481-reconciliation` verified the LKR 39,800.00 Vintage Putu line, LKR 44,800.00 sale total, LKR 8,000.00 in preserved receipts, and LKR 36,800.00 outstanding. It verified schedule revision history, no commission or inventory writes, bill 4252 as a no-op, replay, target-host and database rejection, missing apply authorization, stale-preview rejection, a full audit with zero findings, customer summaries, the collections overview, CSV export, and a subsequent ordinary correction on the same sale.
- `node scripts/test-sale-correction-quantity-increase.mjs` verified below-receipts rejection, rollback at multiple write stages, concurrent corrections and collection/inventory/catalogue changes, immutable customer and commission payment history, schedule and inventory costing evidence, and continued ordinary rejection of inconsistent and terminal sales.
- TypeScript and `git diff --check` passed. Targeted ESLint reported zero errors and one pre-existing unused-parameter warning in the broader fixture. Database-safety checks passed 16/16.

The live fixture exposed a timezone mismatch between the CLI timestamp read and Prisma's UTC representation. The CLI now reads the stored timestamp explicitly as UTC and closes the Prisma connection at exit. The broader fixture now explicitly loads TypeScript through tsx with project alias resolution, so the requested plain Node command reaches the existing financial assertions.

There are no remaining fixture acceptance blockers. For a future Production operation, verify the exact endpoint and migration state, validate the recovery point, and use a SELECT-only credential for the preview command above. Review the saved JSON with the owner before obtaining separate apply authorization and using the write-capable credential. Confirm the apply output and retain it with the preview and a fresh read-only integrity audit. Development and Production were outside the verification scope. Settings and User Management awaits owner review.

