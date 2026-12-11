# Financial Integrity Audit

## Status and safety

`scripts/audit-financial-integrity.mjs` performs fixed SELECT queries in a PostgreSQL `READ ONLY` transaction. It never loads `.env`, never falls back to `DATABASE_URL`, never repairs data, and refuses to continue unless PostgreSQL confirms `transaction_read_only=on`. Use a dedicated least-privilege PostgreSQL account with SELECT access only. The report contains record identifiers and financial values, so store it according to the owner's data-access policy.

Safe PowerShell invocation (supply the URL for an explicitly approved read-only database account at the prompt; do not paste it into shell history):

```powershell
$secureUrl = Read-Host 'Dedicated read-only PostgreSQL connection URL' -AsSecureString
$urlPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureUrl)
try {
  $env:FINANCIAL_AUDIT_DATABASE_URL = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($urlPointer)
  node scripts/audit-financial-integrity.mjs --confirm-read-only --pre-correction-schema --fail-on-error
} finally {
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($urlPointer)
  Remove-Item Env:FINANCIAL_AUDIT_DATABASE_URL -ErrorAction SilentlyContinue
  Remove-Variable secureUrl, urlPointer -ErrorAction SilentlyContinue
}
```

The tool requires the explicit flag, the separate `FINANCIAL_AUDIT_DATABASE_URL`, and a server-confirmed read-only transaction. `--fail-on-error` returns exit code 2 when ERROR findings exist; REVIEW/CONTEXTUAL findings do not fail the command. For a machine-readable archive, redirect stdout to an access-controlled JSON file.

Use `--pre-correction-schema` for schemas at migrations 39 through 43. It runs checks that do not require `SaleCorrection`, `SaleScheduleRevision`, `Installment.scheduleCurrent`, or `SaleItem.effective`: line arithmetic, normalized bill collisions, receipt excess with existing cancellation/return lifecycle context, allocation scope, posted allocation totals, and inventory movement arithmetic. It omits sale-total/line reconciliation, active schedule reconciliation, sale status reconciliation, source quantity comparisons, bill audit drift, and correction sequencing. Full mode requires migration 44 or later, including the effective-line column.

## Checks

The report currently runs 14 checks covering line arithmetic, sale total versus effective line totals, normalized bill collisions, audited bill-number drift, receipts versus total, payment/allocation sale scope and amount reconciliation, installment over-allocation, active schedule/outstanding reconciliation, sale status versus receipts, original sale issue movement quantity, immutable commission-source quantity differences, inventory movement arithmetic/cost evidence, and correction/schedule revision sequencing. Sale-total reconciliation explicitly excludes retained inactive SaleItem correction history.

Each finding includes a stable check code, severity, short explanation, record keys, and a lifecycle/historical exception note. Terminal sales and sales with cancellation, return, refund, or settlement evidence are classified for review where arithmetic may reflect a legitimate lifecycle. VOIDED payment allocations and obsolete revised installment rows remain evidence and are not discarded. Unknown/deferred inventory cost is not interpreted as zero. Historical commission sources are not rewritten based on the current sale line.

The audit is diagnostic. An ERROR is not an instruction to edit rows; investigate provenance and use an approved audited workflow. It deliberately does not infer missing history or create evidence.

## Disclosed manual edits reproduced

`node scripts/test-financial-integrity-audit.mjs` creates a random loopback-only PostgreSQL 16 container, verifies host/database/port, applies all 44 migrations through a temporary Prisma config without dotenv loading, and seeds synthetic rows. It simulates direct bill-number/unit-price edits; `SALE_LINE_ARITHMETIC`, the bill-history limitation, terminal REVIEW classification, read-only write rejection, and unchanged rows passed. `node scripts/test-sale-correction-migration-upgrades.mjs` separately verifies the migration-39 pre-correction mode and migration-42-to-44 upgrade preservation. No operational database was accessed.

An unaudited historical bill-number change cannot be proven from the current schema: Sale has no original bill-number snapshot and a direct edit leaves no AuditLog. The audit can report normalized collisions and drift from an existing audited bill-number correction, but cannot fabricate or infer the lost original value. The synthetic bill edit demonstrated this evidence limit. For any known record, retain the owner's external evidence separately and reconcile it through an authorized audited metadata operation.

## Migration impact review

The current directory has 45 migration folders. Migration `20261208100000_sale_correction_foundation` (migration 40) adds `Installment.scheduleCurrent`, `SaleCorrection`, and `SaleScheduleRevision`, plus same-transaction audit guards. Migration 43 adds the `SALE_CORRECTION` inventory movement enum; migration 44 adds correction-linked inventory/commission evidence and retained `SaleItem.effective` state; migration 45 adds employee commission source history. These migrations do not backfill or rewrite existing financial rows. The initial migration 44 failure was SQLSTATE `42723` (`duplicate_function`): `protect_corrected_sale_item()` already exists from migration 42. Migration 44 now uses `CREATE OR REPLACE FUNCTION`. Fresh and historical disposable PostgreSQL verification through migration 45 is recorded in `docs/sale-correction-progress.md` and the acceptance matrix.


## Verification record

- `node --check scripts/audit-financial-integrity.mjs`: passed.
- `node --check scripts/test-financial-integrity-audit.mjs`: passed.
- `node scripts/test-financial-integrity-audit.mjs`: passed against fresh disposable PostgreSQL 16 through all 44 migrations; manual unit-price edit detected, bill-history limitation asserted, terminal excess classified REVIEW, and read-only write rejection/unchanged fixture verified.
- `node scripts/test-sale-correction-migration-upgrades.mjs`: passed migration 39 pre-correction audit (6 compatible checks; no correction schema; read-only mutation rejection) and migration 42-to-44 preservation fixture.
- `node --test scripts/database-target-safety.test.mjs`: 2/2 passed; accepted an explicit loopback URL and rejected missing, ambiguous, unexpected database, and remote/Neon-style hosts without connecting.
- No operational Neon database or configured `DATABASE_URL` was accessed.

## Startup mismatch and current development target

`src/lib/collection-views.ts` deliberately filters installment rows with `i."scheduleCurrent"`; Dashboard reaches that query through `collectionOverview`. That reader is correct for the accepted migration-45 schema and must not be weakened for older databases. The endpoint in `.env` was incorrectly classified as operational in the initial investigation; the owner later confirmed it is the Neon Development branch. A read-only status check found 39 migrations applied and accepted migrations 40–45 pending, explaining PostgreSQL 42703 for `Installment.scheduleCurrent`. Those migrations have since been applied to Development and the column/revision table verified. Production was not accessed.

An ignored `.env.development.local` temporarily pointed normal development processes to the disposable PostgreSQL 16 container on loopback, overriding the actual Development URL in `.env`. Its `DATABASE_URL` has now been removed. `.env` remains the owner-confirmed Development connection and retains its original `sslmode=require` and other URL parameters. Restart an already-running `next dev` process after environment changes because a hot env reload does not replace an initialized Prisma adapter/pool. Automated verification continues using the separate disposable loopback test harness.

## Owner-approved operational migration status and audit procedure

No operational connection, migration-status query, financial audit, or migration was run for this startup investigation. The known direct bill-number edit and the SaleItem unit selling-price edit remain unrepaired. The latter did not update `lineTotal`/stored sale total and should be reported by the line arithmetic check; the direct bill edit has no reconstructable old value unless separate evidence exists.

Run the following only after the owner explicitly approves read-only access to the identified Neon project and a dedicated SELECT-only role is supplied. Use a fresh PowerShell session, keep the URL out of command arguments/history, and use the same Neon connection parameters with `sslmode=verify-full`. The status script does not load dotenv, never falls back to `DATABASE_URL`, begins a server-confirmed `READ ONLY` transaction, and only selects `_prisma_migrations` metadata. It reports migration names/status and a target category, not the hostname or credentials:

```powershell
$secureUrl = Read-Host 'Owner-approved SELECT-only Neon migration-status URL (sslmode=verify-full)' -AsSecureString
$urlPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureUrl)
try {
  $env:MIGRATION_STATUS_DATABASE_URL = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($urlPointer)
  node scripts/check-database-migration-status.mjs --confirm-read-only
} finally {
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($urlPointer)
  Remove-Item Env:MIGRATION_STATUS_DATABASE_URL -ErrorAction SilentlyContinue
  Remove-Variable secureUrl, urlPointer -ErrorAction SilentlyContinue
}
```

Review the pending, failed/incomplete, rolled-back and unknown migration lists. This status command does not compare physical schema drift. If migration 40 is absent, the `scheduleCurrent` error is consistent with pending migrations. If metadata says migration 40 is applied while the column/table is absent, stop and treat it as schema drift or inconsistent migration metadata. Do not run `migrate deploy`, `db push`, or any repair based solely on this report.

After the status report, and with separate owner approval, run the financial audit using a dedicated read-only URL and the existing fixed-query audit. For a confirmed migration-39 schema, select the documented `--pre-correction-schema` subset. For a schema with the correction foundation (migration 40 onward), run full mode, which checks `SaleCorrection`, `SaleScheduleRevision`, and current-schedule reconciliation. If migration state is failed/incomplete or disagrees with physical schema, stop and obtain database-owner review before choosing an audit mode. Treat full audit JSON as sensitive financial data and save it only in an owner-approved restricted location. Do not repair findings through SQL; preserve external evidence about the two manual edits.

For the audit, use a separate dedicated read-only URL. Choose pre-correction mode only if the status report confirms migration 39; choose full mode for migration 40 or later. Store JSON only in an owner-approved restricted location; it includes record IDs and financial values:

```powershell
$confirmedMigration = [int](Read-Host 'Highest successfully applied migration from approved status report')
$reportPath = Read-Host 'Owner-approved restricted JSON report path'
if ($confirmedMigration -ge 39 -and $confirmedMigration -le 43) {
  $auditArgs = @('--confirm-read-only', '--pre-correction-schema', '--fail-on-error')
} elseif ($confirmedMigration -ge 44 -and $confirmedMigration -le 45) {
  $auditArgs = @('--confirm-read-only', '--fail-on-error')
} else {
  throw 'Schema version is outside the verified audit modes; stop for database-owner review.'
}
$secureAuditUrl = Read-Host 'Owner-approved SELECT-only Neon financial-audit URL (sslmode=verify-full)' -AsSecureString
$auditPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureAuditUrl)
try {
  $env:FINANCIAL_AUDIT_DATABASE_URL = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($auditPointer)
  node scripts/audit-financial-integrity.mjs @auditArgs *> $reportPath
  $auditExit = $LASTEXITCODE
  if ($auditExit -ne 0) { throw "Read-only audit exited with status $auditExit; inspect the restricted report." }
} finally {
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($auditPointer)
  Remove-Item Env:FINANCIAL_AUDIT_DATABASE_URL -ErrorAction SilentlyContinue
  Remove-Variable secureAuditUrl, auditPointer -ErrorAction SilentlyContinue
}
```

An operational migration is a separate future action requiring explicit owner approval after reviewing both reports and an approved backup/snapshot. Only then may an authorized operator use a write-capable deployment credential. In a fresh PowerShell session, securely prompt for that separately approved URL and run:

```powershell
$secureDeployUrl = Read-Host 'Separately approved write-capable Neon migration URL (sslmode=verify-full)' -AsSecureString
$deployPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureDeployUrl)
try {
  $env:DATABASE_URL = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($deployPointer)
  node node_modules/prisma/build/index.js migrate deploy --config prisma7.config.ts
} finally {
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($deployPointer)
  Remove-Item Env:DATABASE_URL -ErrorAction SilentlyContinue
  Remove-Variable secureDeployUrl, deployPointer -ErrorAction SilentlyContinue
}
```

Re-run the read-only migration status afterward. Do not substitute `db push`, `migrate reset`, or any SQL repair. None of those operational actions is authorized or performed in this task.

## Startup mismatch verification — 2026-12-09

At the time, the effective target was `.env` with `sslmode=require`; the initial report incorrectly labeled it operational. No Neon query was made during that investigation. The owner later confirmed the endpoint as Development. Subsequent migration status and repair are recorded below.

A separate PostgreSQL 16 development container was started on loopback at `127.0.0.1:50191`, database `isdc_dev`; its URL is held only in ignored `.env.development.local`. Migrations 1–45 applied successfully. Read-only metadata verification returned 45 applied, no pending/failed/rolled-back/unknown migrations, `scheduleCurrent` present, and `SaleScheduleRevision` present. The new `scripts/check-database-migration-status.mjs` returned `IN SYNC` in a server-confirmed read-only transaction against that local database. The full local financial audit also passed 14 checks with zero findings on the empty disposable schema.

A fresh standard `npm run dev` process on port 3098 loaded `.env.development.local` and served `/login` with HTTP 200. Authenticated Dashboard financial assertions passed on desktop and mobile in the development browser suite (14 passed, 8 intentional skips). The Dashboard test now explicitly watches for the reported negative `Performance.measure` / `DashboardContent [Prerender]` error; neither it nor the missing-column error recurred. No separate timing workaround was added.

During review, the full audit's sale-total query was found summing inactive retained SaleItem history. It now joins only `effective` lines. The disposable financial-audit regression now seeds an inactive original plus effective corrected line and confirms there is no false sale-total finding, while it still detects the manually changed unit-price/line-total inconsistency. `node scripts/test-financial-integrity-audit.mjs` passed on PostgreSQL 16 after applying all 45 migrations. No migration, financial safeguard, operational record, or accepted migration was changed.

## Development branch migration — 2026-12-10

Owner-confirmed Development had 39 of 45 migrations applied. A local custom-format PostgreSQL backup was captured before writes and validated with `pg_restore --list`. `prisma migrate deploy` then applied migrations 40–45; the post-deploy read-only status check returned 45 applied, no pending or failed migrations. Physical checks confirm `Installment.scheduleCurrent` and `SaleScheduleRevision` exist. One active ADMIN account is present; no username or password hash was retrieved. Production was not accessed or modified.

The backup archive is `.development-db-backups/development-pre-migration-45-20261209182652.dump` (552,684 bytes; SHA-256 `31179959394B5B914BA1F3C36483DD90AB1DC09F5F964ED78CC51639BAED091F`). `pg_restore --list` succeeded. The fresh normal dev server loaded `.env`; `/login` and `/dashboard` returned HTTP 200 and Dashboard data loaded without the missing-column error. The existing ADMIN password was not submitted by automation; the owner’s previously confirmed bcrypt comparison and the active account state were preserved without resetting credentials.
