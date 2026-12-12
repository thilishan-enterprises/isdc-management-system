# Production schema recovery

## CLOSED — owner-confirmed operational handoff

Production migrations 39–45 completed. All 45 ledger entries matched the verified manifest, and the expected schema, enum, constraints, indexes and triggers passed. The incident reader received SELECT on the two new audit tables and its lack of write privileges was verified. The full 14-check audit reported only the known bill 3481 parent-total discrepancy.

The owner confirmed promotion of deployment `2FJqKzSktR2BgDQxi9AKKKeXmEsi` from pinned source `ce75f86a4c039320dcbe945ef819c5fe9209ba31`, 17 passing live ADMIN/STAFF smoke tests, restoration of Standard Protection, and five passing final client-access checks. Maintenance has ended and normal client operations have resumed. Preserve the verified bundle, backup and recovery evidence in their restricted locations. Historical sections below record the checkpoints as they stood at the time.

The separate bill 3481 reconciliation was later completed and verified on 2026-12-12. All 14 checks in the subsequent full Production audit returned zero findings. Bill 4252 was unchanged. See the [reconciliation closure](historical-sale-financial-reconciliation-progress.md).

## Preflight checkpoint

The owner reports 39 completed ledger entries and targeted physical schema consistent with migration 39. The SHA-256 of the byte-exact committed Vehicle migration matches the reported ledger value. The other 38 ledger rows are pending comparison. The candidate release is ce75f86a4c039320dcbe945ef819c5fe9209ba31 and the active rollback is bb8cc18f7fb1151e6eb986527e90d77368a0d1a9.

The reported baseline and release tree indicate six pending migrations in order:

1. 20261208100000_sale_correction_foundation
2. 20261208120000_collection_area_registry
3. 20261208140000_collection_submission
4. 20261208160000_sale_correction_inventory_enum
5. 20261208170000_sale_correction_inventory_evidence
6. 20261209100000_sales_commission_source_history

Migration 44 validates replacement movement direction, costing and correction evidence constraints. Check the existing definitions and the costing helper before rehearsing. Migration 45 requires the expected unique commission-source index. No migration in this set recomputes a historical sale's financial values.

## Separate historical reconciliation

The owner identified a parent-only total discrepancy. A narrowly scoped extension and synthetic PostgreSQL regression now cover the disclosed pattern. Ordinary Sale Edit still rejects inconsistent sale totals. Before a future correction, confirm posted receipts exclude the separately stored advance, allocations match posted collections, and the current schedule ties to the prior obligation. Preserve customer receipts, commission evidence and inventory costing.

## Production audit baseline

The owner ran the pre-correction audit on PostgreSQL 18.7 at 2026-12-11T07:18:26.545Z. The verified reader used TLS with verify-full and PostgreSQL confirmed a read-only transaction. All six checks completed with exit code 0 and no findings. Parent totals versus stored line sums are outside that audit subset. The disclosed historical sale discrepancy remains separate baseline evidence.

The synthetic parent-only PostgreSQL regression passed. It verified the corrected outstanding with separate advance and installment receipts, retention of seven superseded schedule rows and the existing allocation, and ordinary correction's rejection of the inconsistent parent total. The fixture also exposed a preview/apply digest mismatch when an assigned salesperson had no source on this sale. Both paths now include the same salesperson in the evidence. Production receipt provenance and schedule state still require review before a later reconciliation.

## Remaining gates

1. Obtain the non-secret complete ledger for byte-exact hash comparison. Keep full audit and backup artifacts outside the repository.
2. Retain the completed Production audit and separate parent-total evidence for the rehearsal comparison.
3. Capture a PostgreSQL 18 custom-format backup via client-verified TLS. Validate catalog and SHA-256. Restore it into a restricted loopback-only PostgreSQL 18 target and verify baseline ledger, schema, counts and audit.
4. Apply only the candidate release migrations on the isolated restore. Verify final ledger and audit. Compare equivalent checks across audit modes and review additional full-mode findings individually.
5. Coordinate replacement credentials for any exposed roles. Stage and test any live credential switchover before revoking the old credential.
6. Present verified rehearsal results, proposed write pause, fresh recovery point, backup, smoke tests and rollback plan for separate owner approval before touching Production schema or deployment.

No Production connection or write was performed in this workspace.

## PostgreSQL 18 restore rehearsal checkpoint — 2026-12-11

- Verified the restricted archive at 644,944 bytes and SHA-256 `6375c50a6442ff84f2e818ce2e1f329349dd09cf2eadc8c090707457ea66d7ca`. The file ACL listed the owner and SYSTEM. PostgreSQL 18.7 listed a custom archive with 844 TOC entries.
- Restored successfully in one transaction to a fresh loopback-only PostgreSQL 18.7 container. The archive was mounted read-only. Ownership and ACL restoration were omitted to avoid importing Production role dependencies. Functions, triggers and constraints were restored from the archive. This restore does not prove Production role permissions.
- The restored ledger contained 39 completed migrations with no failed, rolled-back or unknown entries, and the expected six pending names. The restored pre-correction audit ran all six checks and returned zero findings, matching the Production baseline.
- Byte-exact comparison against the pinned release found 30 exact matches, one line-ending-only difference in `20261127100000_add_refund_execution_structure`, and eight differences not explained by LF/CRLF conversion:

  - `20261126091000_add_refund_planning_structure`
  - `20261126092000_guard_refund_planning`
  - `20261126093000_harden_settlement_guard_search_paths`
  - `20261129100000_guard_sale_cancellation_completion`
  - `20261201120000_add_collection_recording`
  - `20261201180000_add_sale_collection_restrictions`
  - `20261203190000_add_inventory_costing`
  - `20261205100000_add_employee_operations`

The checksum gate failed before Prisma migration execution. The isolated restore and baseline clone remain local for investigation. No migration-45 validation, preservation comparison across migration, full post-migration audit, or application smoke test is claimed. Retrieve the exact historical migration artifacts and compare resulting guard/schema definitions with the restored baseline before clearing this gate. Production approval should wait for that review and a successful rehearsal.

## Historical migration integrity decision

All nine differing byte streams were recovered from the existing working tree. Each exactly matches its restored ledger SHA-256 and was copied and rehashed in a newly created restricted evidence directory beside the backup. The other 30 match the pinned blobs byte for byte. All nine differ only in LF versus CRLF. Eight use mixed endings on disk, which explains why testing only fully LF and fully CRLF encodings missed them. No SQL tokens, comments, encoding marks or final-line changes were required. Git history, local and remote-tracking references, reflog, tags and 2,820 candidate Git blobs including unreachable objects were checked. No distinct historical SQL implementation was found. Git path history showed only the introduction commit for each listed migration.

References below are abbreviated commit IDs. The working-tree SHA-256 equals the Production checksum in every matrix row.

| Migration | Production SHA-256 | Pinned SHA-256 | First commit | Exact artifact and difference | Restored schema and remediation |
|---|---|---|---|---|---|
| 20261126091000_add_refund_planning_structure | `7b668c901c5cc4b25d4764d2ea803e5b66aae0b46a206cf7fc147adc2c11eab1` | `8b0c75b1b78dece4d1f62bfddd899ed481e5834934bcfd2f69134079310811e4` | 677bfa8 | Recovered, 1 CRLF | Settlement proposal CHECK grouping differs only in associative AND parentheses. No functional blocker. |
| 20261126092000_guard_refund_planning | `75a01dcd851ca79da79236d9430bb183367368dc8128eb8d5404e27514d52f94` | `dfd4e224b2f94872469519363356a8b78c27d9543c3335f9e9d55be0a2d2678b` | 677bfa8 | Recovered, 2 CRLF | Final guard definitions match. No functional blocker. |
| 20261126093000_harden_settlement_guard_search_paths | `8afca43f2ec378cbafc64823c517f2f91fea6a88ab690df14a7b00ea95fdda0e` | `a7884940fcf691a156e48bba5256af2d3a2078f002e6fc691fefdde9ed6f5a64` | 677bfa8 | Recovered, 1 CRLF | Final guard definitions and search paths match. No functional blocker. |
| 20261127100000_add_refund_execution_structure | `a120556f2309590251b15e20f75cfc8f9aedce664a9d78082dffece3cf1c4fb2` | `423605bae7f259c9425bebd1749a8c628f8069c85ac137acca5fe374b19f86e6` | 677bfa8 | Recovered, all 323 lines CRLF | Refund execution schema matches. No functional blocker. |
| 20261129100000_guard_sale_cancellation_completion | `06640ea79b6765b5be525456a7494c8a58d2f239f58d6444d9377d35707d289c` | `cc472fe1ce87f9e8ef63abb000eaf3988bcf7c87d8f6182e35af20d45990d082` | 677bfa8 | Recovered, 1 CRLF | Final cancellation guards match. No functional blocker. |
| 20261201120000_add_collection_recording | `795d4cfca1863875438df82dcc374b02beac8a74529895de672bb835a699480f` | `c8ffa73dac9b2c1a756ddb4353fdf8e500fe094d63c01c0828b425204acd0dd7` | 677bfa8 | Recovered, 1 CRLF | Payment expense CHECK grouping differs only in associative AND parentheses. No functional blocker. |
| 20261201180000_add_sale_collection_restrictions | `9a3cdd1208bca662cde4a28bac7fed4f3e7c8842eb0588bf36b942131d987932` | `643059ca8ec87b2911fb9ba7446414810cfed14e8a69e48ea6cc440b8177d434` | 677bfa8 | Recovered, 1 CRLF | Final collection restriction definitions match. No functional blocker. |
| 20261203190000_add_inventory_costing | `07f8afcf8d2e5d12f9849860c5df1150d7dd3b0ecccfdc73548a5f891412546c` | `29b8b9dd249f8c8f10d1d12032b220215b0fa8cc8d535a5bae4e35944a185d5e` | 8a1947c | Recovered, 1 CRLF | Inventory cost CHECK casts the same constant array to text element-by-element versus as a whole. Product price type CHECK has the same rendering distinction. Migration 44 replaces the costing CHECK. No functional blocker. |
| 20261205100000_add_employee_operations | `12955713b0d5f8e436399659141e9f3f99d7ef829d767944e0628caf66614288` | `b8ac48d047e2d58f1e7ad21081799074cc237b387e910651f3ec321c1a83504c` | dc17505 | Recovered, 1 CRLF | Final employee operation schema matches. No functional blocker. |

Both fresh PostgreSQL 18.7 reference databases completed migrations 1–39, one using pinned blobs and one using exclusively ledger-matched bytes. Both schema-only dumps compared to the untouched restored baseline with ownership, ACLs and Prisma's bookkeeping table excluded. Functions, triggers, enums, sequences and indexes matched. The four CHECK renderings above were the only application schema differences. The same differences appeared with both reference inputs, so they are independent of the migration byte differences. An empty schema reference does not validate Production data transformation history or live role privileges.

Decision: no forward-only schema correction is indicated by these discrepancies. Preserve the recovered bytes and leave existing ledger checksums immutable. The six-migration rehearsal can proceed on a fresh disposable clone using an externally staged migration bundle with ledger-matched bytes for 1–39 and byte-exact pinned release files for 40–45. Hash both groups before execution. Keep the original restore and baseline clone intact. A permanent repository packaging change, if desired, requires review of ledger bytes across environments and a Git attribute or artifact strategy that preserves the chosen exact bytes. No such change was implemented. Production approval still requires the successful clone rehearsal and data-preservation evidence.

The synthetic migration-upgrade and sale-correction integration suites both exited 0 on disposable PostgreSQL 16. They covered historical sale, schedule, payment and commission preservation, collections concurrency, inventory costing, rollback and idempotency. These complement the PostgreSQL 18 catalog comparison. No new role-specific refund or employee authorization scenario ran against the restored data during this investigation.

## Approved isolated six-migration rehearsal — 2026-12-11

The restricted bundle contains a 45-entry `manifest.json` with names, SHA-256 hashes and source class. Manifest SHA-256: `d7115aa7c4c0862ec765212582de572500cc7094987ac49f24017dd34ee2075a`. The bundle used ledger-matching historical SQL, pinned migration 40–45 SQL, and the pinned Prisma schema and migration lock. Its standalone config requires an explicit validated URL and has no dotenv fallback. The manifest and full audit remain in restricted local storage beside the backup.

The successful fresh restore used PostgreSQL 18.7 in container `isdc-45-f05eacf02b`, volume `isdc-45-f05eacf02b-data`, database `isdc_45_f05eacf02b`, bound only to host loopback. The original archive was mounted read-only. The original restore and baseline clone were preserved. The initial rehearsal attempt stopped before migration because the verifier received an information_schema domain array as a string. The corrected verifier cast column names to text before aggregating and ran on a new restore.

| Migration | Result | Ledger duration |
|---|---|---:|
| 20261208100000_sale_correction_foundation | Applied | 30.441 ms |
| 20261208120000_collection_area_registry | Applied | 9.330 ms |
| 20261208140000_collection_submission | Applied | 12.844 ms |
| 20261208160000_sale_correction_inventory_enum | Applied | 4.843 ms |
| 20261208170000_sale_correction_inventory_evidence | Applied | 22.192 ms |
| 20261209100000_sales_commission_source_history | Applied | 6.286 ms |

Prisma migrate deploy exited 0 with no migration warnings. All 45 ledger checksums matched the verified bundle, and the first 39 ledger rows were unchanged. All 65 pre-existing tables in the checked schemas matched by row count and deterministic hash over every original column. Numeric values were serialized by PostgreSQL without conversion to JavaScript floating-point values. Both existing sequences retained their exact value and called state. This covers receipt and allocation history, inventory and costs, commissions, customers, employees, vehicles, cancellations, refunds, returns, schedules and audit records. Bill 3481 retained its original discrepancy and bill 4252 was unchanged.

All existing installments and sale items received the expected true defaults. Existing collection batches had null submission references. All four new tables existed and were empty. The three replacement or new inventory checks were validated. The non-unique commission-source index replaced the unique index. Existing settlement guard function definitions matched, and all 89 pre-existing user trigger definitions and enablement states matched. Eleven expected triggers were added.

The migration-39 audit and the six equivalent checks in the full migration-45 audit produced zero findings. The only full-mode finding was `SALE_TOTAL_VS_LINES` for the known historical parent-total discrepancy. Unchanged before-and-after row hashes verify it was not migration-induced. No other full-mode error, review or contextual finding appeared.

Application data smoke passed with PostgreSQL enforcing read-only transactions. It exercised the Dashboard collections overview, customer financial summaries, Sales export and schedule readers, Collections sale detail, and Customer, Product, Inventory, Employee, Commission and Vehicle model reads. The two missing-column errors did not recur on those paths. This was a service and model smoke test, not an authenticated browser run of the pinned Vercel build. Live ADMIN/STAFF authentication, deployed environment binding and Production owner permissions remain unverified.

### Checksum prevention proposal

System Git configuration has `core.autocrlf=true` and migration SQL has no explicit text/eol attributes. The recovered byte patterns establish LF/CRLF conversion, but do not establish which editor or checkout operation created the mixed endings. Keep historical SQL immutable. For the incident, consume the exact rehearsed bundle and verify its manifest immediately before use. For new migrations, propose a reviewed LF-only attribute policy and a CI job that hashes byte-exact release artifacts, rejects unexpected modifications to applied migrations, and checks fresh installs using the same packaged SQL. Do not apply a wildcard renormalization to historical files. First inventory Development and Production ledgers, then preserve any environment-specific historical byte variants in verified manifests where required. No repository configuration change was made.

### Production approval checkpoint

The isolated schema and preservation gates passed. Keep the existing Vercel rollback serving traffic while preparing the live gates. Before scheduling apply, confirm the active Vercel deployment and its Production endpoint, the pinned promotion candidate, and migration-owner DDL permissions on the affected objects including settlement_guard. Confirm the actual Neon restore window. At the approved write pause, stop application and background writers, record a fresh recovery point, create and verify a fresh backup, and recheck the live ledger against the rehearsal manifest.

Upon separate approval, run the same Prisma migrate deploy command against the verified Production target using the exact rehearsed bundle and private process-only credentials. Stop on failure, retain the write pause, inspect committed migrations and restore evidence, and get approval for any database recovery action. Constraint validation and index builds took milliseconds on an idle clone, but can wait behind live transactions. Check for long-running transactions and agree operational lock and timeout limits before apply.

After apply, verify the 45-entry ledger, schema, guards, financial baseline and audit. Only then promote the pinned compatible Vercel build under owner authorization, verify the endpoint and smoke-test ADMIN, STAFF, Dashboard, Sales, Customers, Collections, Inventory, Employees and Vehicles before resuming writes. If smoke tests fail, hold writes and evaluate an application rollback against the now-migrated schema. An application rollback does not reverse schema changes. Coordinate staged credential replacement for live consumers before revocation, and retire the incident reader and temporary grants once recovery evidence is retained.

## Final operational runbook — authorization required for live changes

### Authenticated isolated browser verification

The exact candidate commit was exported from Git and built successfully with the production Next.js build in restricted local staging. The default compiler required real staged dependencies because its filesystem boundary excluded an external junction. Installed Microsoft Edge provided the browser after the Playwright-bundled browser was found unavailable. The application used a loopback-only disposable clone with generated local ADMIN and STAFF accounts.

Both roles signed in successfully and returned HTTP 200 on Dashboard, Customers, Sales, Collections, Products, Stock, Employees, both tested commission views and Vehicles. Product and employee details also returned HTTP 200. No vehicle detail record was available in the clone. No browser JavaScript exception or recurrence of either missing-column error was detected in the successful pass. The Auth.js session endpoint confirmed both roles and verified that sign-out cleared each session. Automation did not complete the account-menu click workflow, so UI sign-out remains a live smoke item. Existing service-level checks covered financial summaries and exports. Settings and Users were outside this verification because those routes are unavailable in the candidate.

The browser result verifies the local build and local role behavior. Vercel connection binding, live account access, database-owner permissions, the enforceable write pause and fresh recovery evidence still require confirmation. The migration-38 application has not been verified against migration 45 and is excluded as an assumed post-migration fallback.

1. In Vercel Deployments, record the currently assigned Production deployment ID and full source SHA. The expected rollback SHA is `bb8cc18f7fb1151e6eb986527e90d77368a0d1a9`. Locate the Ready candidate built from `ce75f86a4c039320dcbe945ef819c5fe9209ba31`. Confirm its target environment, database hostname/database, TLS mode, and presence of the required authentication and signing settings. Use the configured Neon integration or a private operator view to verify the endpoint. Share only the host/database and deployment IDs. If environment settings changed since the build or the candidate uses Preview-scoped values, stop and obtain approval for a correctly configured candidate. Promotion alone must not be assumed to replace baked-in or deployment-scoped settings.
2. In Neon project `flat-voice-21478965`, record the full ID of `production`, the direct endpoint, and the actual earliest restorable timestamp. Confirm that point-in-time recovery is enabled and that the planned window fits inside retained history. Capture a fresh UTC recovery timestamp after write quiescence, alongside backup identity and ledger evidence. A Vercel rollback changes application routing only. A database restore discards later database changes, so keep writes stopped and prefer examining an isolated recovery branch before approving any Production restore.
3. Schedule an owner-approved maintenance window. Budget 30–60 minutes for a small archive if the backup restore, credential, and routing checks are rehearsed in advance. Treat this as an estimate, not a guarantee. Use an enforceable maintenance gate for every public deployment alias and direct deployment URL, including cached sessions, POST/server actions, and API traffic. Pause scheduled jobs and external writers. A public maintenance page alone does not prove write quiescence. Inventory database principals and direct writers. If the application uses a distinct runtime login, a separately approved database-level login block and drain of its existing sessions can enforce the pause while the migration owner and reader remain available. If runtime shares the owner role, do not disable the migration owner or rely on a default read-only setting that the application can override. Confirm an ingress gate that covers all access paths or separately authorize splitting the runtime credential. Check active sessions and in-flight transactions after gating. Keep the public gate closed during privileged smoke tests. Resume only after successful verification, then re-enable the runtime login, jobs and traffic in a controlled order and monitor errors.
4. With writes paused, capture the recovery point and take a fresh PostgreSQL 18 custom-format backup. Verify its catalog, byte length and SHA-256. Restore it into a fresh restricted local rehearsal target and check its migration ledger and audit. Compare targeted schema and ledger with the rehearsed baseline. Stop on newly introduced drift, missing backup coverage, restore failure or any unexpected audit finding.

### Read-only migration-owner check

Use the private Docker password prompt and the trusted CA setup already verified during preflight. The connection string below contains no password. Run the SQL in a read-only transaction.

```powershell
$ownerTarget = 'host=ep-blue-shadow-a1ap8x6y.ap-southeast-1.aws.neon.tech port=5432 dbname=neondb user=neondb_owner sslmode=verify-full sslrootcert=system'
docker run --rm -it postgres:18 psql -X -W -v ON_ERROR_STOP=1 $ownerTarget
```

```sql
BEGIN READ ONLY;
SELECT current_database(), current_user, current_setting('transaction_read_only');
SELECT nspname, has_schema_privilege(current_user, oid, 'USAGE') AS usage,
       has_schema_privilege(current_user, oid, 'CREATE') AS create_objects
FROM pg_namespace WHERE nspname IN ('public', 'settlement_guard');

SELECT c.relname, c.relowner::regrole AS owner,
       pg_has_role(current_user, c.relowner, 'USAGE') AS effective_owner,
       has_table_privilege(current_user, c.oid, 'TRIGGER') AS trigger,
       has_table_privilege(current_user, c.oid, 'REFERENCES') AS references
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname='public' AND c.relname IN
 ('Installment','Sale','SaleItem','CollectionBatch','InventoryMovement',
  'EmployeeCommissionAdjustment','EmployeeCommissionSource','EmployeeCommissionSource_saleItemId_key',
  'User','_prisma_migrations')
ORDER BY c.relname;

SELECT t.typname, t.typowner::regrole AS owner,
       pg_has_role(current_user, t.typowner, 'USAGE') AS effective_owner
FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace
WHERE n.nspname='public' AND t.typname='InventoryMovementType';

SELECT
 has_table_privilege(current_user,'public."_prisma_migrations"','SELECT') AS ledger_select,
 has_table_privilege(current_user,'public."_prisma_migrations"','INSERT') AS ledger_insert,
 has_table_privilege(current_user,'public."_prisma_migrations"','UPDATE') AS ledger_update;
ROLLBACK;
```

Require ownership capability on altered tables, the enum and the index being dropped, schema CREATE and USAGE where new objects are created, TRIGGER on affected existing tables, REFERENCES where foreign keys are added, and ledger access. Review the results before requesting any privilege change. No test DDL is required.

### Fresh backup and apply commands for the authorized window

```powershell
# Set $backupDir to the verified restricted local directory.
$archive = 'isdc-production-final-' + [DateTime]::UtcNow.ToString('yyyyMMddTHHmmssZ') + '.dump'
$readerTarget = 'host=ep-blue-shadow-a1ap8x6y.ap-southeast-1.aws.neon.tech port=5432 dbname=neondb user=isdc_incident_reader sslmode=verify-full sslrootcert=system'
docker run --rm -it --mount "type=bind,source=$backupDir,target=/backup" postgres:18 pg_dump -W -Fc -f "/backup/$archive" --dbname $readerTarget
if ($LASTEXITCODE -ne 0) { throw 'Backup failed' }
docker run --rm --mount "type=bind,source=$backupDir,target=/backup,readonly" postgres:18 pg_restore --list "/backup/$archive"
if ($LASTEXITCODE -ne 0) { throw 'Archive catalog check failed' }
$backup = Join-Path $backupDir $archive
(Get-Item -LiteralPath $backup).Length
Get-FileHash -LiteralPath $backup -Algorithm SHA256
```

Use the verified bundle and version-matched installed Prisma CLI from the repository root. The following is an operator command for after separate approval. First independently review and retain a private read-only export of `migration_name,checksum,finished_at,rolled_back_at,applied_steps_count` from `public."_prisma_migrations"`. Run the block only when the sorted 39-row ledger matches the manifest exactly, every row is complete, and targeted schema and fresh restore checks passed. Run the same comparison over all 45 rows afterward.

```powershell
$bundle = 'C:\Users\enuka\AppData\Local\ISDC-Private-Backups\Production\verified-rehearsal-xi3qx9'
$manifestFile = Join-Path $bundle 'manifest.json'
if ((Get-FileHash -LiteralPath $manifestFile -Algorithm SHA256).Hash -ne 'd7115aa7c4c0862ec765212582de572500cc7094987ac49f24017dd34ee2075a') { throw 'Manifest hash mismatch' }
$bundleMetadata = @{
  'prisma.config.mjs' = 'AB10938CC5FFC9D8BF5AF4A87F9E9C84D296E6389CC645D4CB4AF6A965BCBA90'
  'schema.prisma' = 'A00C37603831A7F5AE1956840BA0BBA54AC98FBAF43291FF1CFE74DEF17BA418'
  'migrations/migration_lock.toml' = '99836963713B4F5B269AD49AF0ED3D7B0B2E336115C2F92DC9AC683D139D0900'
}
foreach ($file in $bundleMetadata.Keys) {
  if ((Get-FileHash -LiteralPath (Join-Path $bundle $file) -Algorithm SHA256).Hash -ne $bundleMetadata[$file]) { throw 'Bundle metadata hash mismatch' }
}
$manifest = Get-Content -Raw -LiteralPath $manifestFile | ConvertFrom-Json
$dirs = @(Get-ChildItem -LiteralPath (Join-Path $bundle 'migrations') -Directory | Sort-Object Name)
if ($dirs.Count -ne 45 -or $manifest.migrations.Count -ne 45) { throw 'Unexpected migration count' }
for ($i = 0; $i -lt 45; $i++) {
  $entry = $manifest.migrations[$i]
  if ($dirs[$i].Name -cne $entry.migration -or
      (Get-FileHash -LiteralPath (Join-Path $dirs[$i].FullName 'migration.sql') -Algorithm SHA256).Hash -ne $entry.sha256) {
    throw 'Migration byte or directory mismatch'
  }
}
$secret = Read-Host 'Approved Production migration-owner password' -AsSecureString
$ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secret)
$env:ISDC_VERIFIED_MANIFEST = $manifestFile
$ledgerCheck = @'
const { Client } = require("pg");
const { readFileSync } = require("node:fs");
const assert = require("node:assert/strict");
const url = new URL(process.env.ISDC_VERIFIED_REHEARSAL_URL);
assert.equal(url.hostname, "ep-blue-shadow-a1ap8x6y.ap-southeast-1.aws.neon.tech");
assert.equal(url.port, "5432");
assert.equal(url.pathname, "/neondb");
assert.equal(url.username, "neondb_owner");
assert.equal(url.search, "?sslmode=verify-full");
const expected = JSON.parse(readFileSync(process.env.ISDC_VERIFIED_MANIFEST, "utf8")).migrations;
const count = Number(process.argv[2]);
assert([39, 45].includes(count));
const pg = new Client({ connectionString: url.href, connectionTimeoutMillis: 10000 });
(async () => {
  try {
    await pg.connect();
    await pg.query("BEGIN READ ONLY");
    const { rows: [target] } = await pg.query("SELECT current_database() db, current_user AS role, current_setting('transaction_read_only') ro");
    assert.deepEqual(target, { db: "neondb", role: "neondb_owner", ro: "on" });
    const { rows } = await pg.query('SELECT migration_name, checksum, finished_at IS NOT NULL AND rolled_back_at IS NULL AND applied_steps_count=1 AS complete FROM public."_prisma_migrations" ORDER BY migration_name COLLATE "C"');
    assert.equal(rows.length, count);
    for (let i = 0; i < count; i++) {
      assert.equal(rows[i].migration_name, expected[i].migration);
      assert.equal(rows[i].checksum, expected[i].sha256);
      assert(rows[i].complete);
    }
    await pg.query("ROLLBACK");
    console.log("Verified Production database, read-only transaction and exact ledger count:", count);
  } finally {
    await pg.end();
  }
})().catch(() => { console.error("Production identity or ledger verification failed."); process.exitCode = 1; });
'@
try {
  $encoded = [Uri]::EscapeDataString([Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr))
  $env:ISDC_VERIFIED_REHEARSAL_URL = "postgresql://neondb_owner:${encoded}@ep-blue-shadow-a1ap8x6y.ap-southeast-1.aws.neon.tech:5432/neondb?sslmode=verify-full"
  $ledgerCheck | node - 39
  if ($LASTEXITCODE -ne 0) { throw 'Production pre-apply ledger check failed' }
  # Use the rehearsed standalone config. It requires this explicit variable and does not load dotenv.
  node node_modules/prisma/build/index.js migrate deploy --config (Join-Path $bundle 'prisma.config.mjs')
  if ($LASTEXITCODE -ne 0) { throw 'Migration failed. Keep writes paused and inspect the ledger. Do not retry.' }
  $ledgerCheck | node - 45
  if ($LASTEXITCODE -ne 0) { throw 'Production post-apply ledger check failed. Keep writes paused.' }
} finally {
  Remove-Item Env:ISDC_VERIFIED_REHEARSAL_URL, Env:ISDC_VERIFIED_MANIFEST -ErrorAction SilentlyContinue
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)
  Remove-Variable encoded, secret, ptr -ErrorAction SilentlyContinue
}
```

Use the separately verified reader for post-apply status, physical columns/defaults, four new tables, validated inventory constraints, replacement commission index and guard trigger checks. Run the full audit using the private reader prompt. The expected report has one known `SALE_TOTAL_VS_LINES` finding for the historical discrepancy and zero new findings. A successful audit process with `--fail-on-error` returns 2 while that known finding is present. Inspect the actual findings rather than treating the exit code as clearance.

| Failure point | Decision while writes remain paused |
|---|---|
| Before any migration applies | Verify ledger and physical state against the fresh baseline. Fix the precondition, then obtain authorization for a new attempt or reopen the verified rollback service. |
| Partial apply or constraint validation failure | Stop. Record completed and failed steps and check physical schema. Keep the backup and recovery point. Review forward repair versus recovery with the owner before any further DDL. |
| Unexpected financial finding | Compare to the fresh baseline. Treat a new regression as a blocker even if schema deployment succeeded. |
| Promotion or smoke failure after migration | Keep writes paused. Correct deployment binding or authentication on an approved candidate. The migration-38 rollback has not been established as compatible with schema 45. Do not use it as an automatic fallback. |
| Database recovery required | Confirm the exact pre-write-pause point and the loss boundary. Prefer validating the target in isolation. Obtain explicit approval for Neon PITR or backup restoration and verify ledger, records and application compatibility before reopening. |

### Final backup checkpoint — 2026-12-12

The owner reported Vercel Authentication redirects for all four public/direct URLs and their health endpoints, two clear transaction checks on the TLS-verified direct Production connection, and recovery timestamp `2026-12-12T14:42:05.191223Z` on branch `br-muddy-mud-a1s4zaj3`. The staged Production candidate reports Ready, deployment ID `2FJqKzSktR2BgDQxi9AKKKeXmEsi`, from the pinned source export.

Independently verified the fresh archive size of 644,944 bytes and SHA-256 `cb374864593b4dd2775aa0dd8c8e2b536ee2210aaa6d70249a89d73955dfe780`, the custom archive catalog, and a complete restore on loopback-only PostgreSQL 18.7. All 39 completed ledger entries matched the bundle byte-for-byte by checksum. All 45 bundle hashes, pinned pending blobs, and bundle configuration hashes passed. Schema-only output matched the preserved migration-39 baseline after removing dump session markers. All 66 tables compared (65 application tables plus the ledger) and both sequences matched. The pre-correction audit returned zero findings on all six checks. The known parent-total discrepancy and the other historical bill remained unchanged. The backup-time ledger was checked through the restore. The guarded apply block checks the live ledger again at execution time.

Owner confirmation is still required for Trusted Sources rules and external writers remaining paused, the new Production database secret being bound to the staged candidate, and Production Current remaining on the rollback. The owner already reported intentional owner credential rotation and demonstrated direct TLS login. Keep the recovery point within the actual Neon history window and retake the backup if the pause was breached or the recovery point is no longer available. Migration, promotion and historical reconciliation have not been executed.
