# Business Reports Phase 5C verification report

## Result

## Phase 5D disposable migration gate and persisted commission verification — 2026-12-17

Owner implementation authorization is recorded as 2026-12-16. Implementation of the authorized safety gate started on 2026-12-17. The test harness now contains an explicit 48-migration name/SHA-256 manifest, exact source and staged-set checks, isolated Docker credentials/configuration, pre-migration database identity checks, and a post-migration schema comparison against `prisma/schema.prisma`. The manifest also pins the existing tracked `migration.sql.backup` file as auxiliary content; it is not staged as migration SQL. Commission parity can be invoked with `node --import ./scripts/tsx-userinfo-fallback.mjs --import tsx scripts/test-business-reports.mjs --commission-parity-only`.

Gate results: `node --check scripts/test-business-reports.mjs` passed; the explicit preflight verified all 48 ordered migration names, all 48 SQL SHA-256 values, the exact migration-root entry set, the tracked `migration.sql.backup` hash, and `migration_lock.toml` hash. The migration manifest SHA-256 is `74f323f078d8514db0e2829c944ed4d4d67e22a811811a2e738da9c6ebb758f9`. `node --import ./scripts/tsx-userinfo-fallback.mjs --import tsx --test src/lib/commission-report-calculation.test.ts` passed 13/13.

The first disposable invocation passed preflight and started its generated container, then stopped before connecting because the identity check read Docker's requested port binding (whose dynamic `HostPort` is empty) instead of its realized binding. The harness cleanup ran. After correcting that check, the next invocation passed container identity (image `postgres:18.7`, running generated container, sole `127.0.0.1` published binding) and the database identity query. The three verified staging prefixes culminated in the exact 48-directory/SQL-hash staged set; migration deploy commands returned successfully. The post-migration `prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --exit-code` failed with exit code 2 and reported these database-to-working-tree-schema differences:

- Database indexes absent from the current Prisma schema: `CollectionArea.name`, `CollectionBatch.sharedExpenseVehicleId`, `CollectionBatch.submissionId`, `EmployeeCommissionAdjustment.correctionId`, `InventoryMovement.postingOrder` (unique), and `Payment.collectionExpenseVehicleId`.
- `InventoryMovement.postingOrder` and `Product.registrationOrder` sequence/default representations differ.
- Database defaults for `CustomerPhone.updatedAt` and `Vehicle.updatedAt` are absent from the current Prisma schema.

Per the owner's stop condition, no schema or migration files were changed, no migration-ledger count assertion was reached, and the commission fixture did not run. The invocation's `isdc-reports-*` container list was empty after cleanup, and its exact temporary directory no longer existed. No Production, Development, `.env`, or operational database target was used. Persisted commission parity remains **NOT VERIFIED**; the disposable schema gate is **BLOCKED** pending owner review of these pre-existing schema/migration differences. Do not rerun database-backed tests until the owner resolves the blocker.

## Phase 5D implementation-in-progress audit — 2026-12-16

This section records only checks actually executed during the partial Employee & Commission audit and pure calculation layer work. No database-backed test ran. Latest `node --import ./scripts/tsx-userinfo-fallback.mjs --import tsx --test src/lib/commission-report-calculation.test.ts` passed 13/13, including E5D-03, date grouping, unresolved counts, revision diagnostics, transfer attribution, and Decimal(24,2) validation. `npm.cmd run test:business-report-policy` passed 4/4. `npm.cmd run test:business-report-csv` passed 3/3. Latest `npm.cmd exec tsc -- --noEmit` failed with missing Employee & Commission page maps, missing CSV serializer category, the CSV test fixture missing `dateBasis`/`employeeId`, and `pattern` used before declaration in the partial report service. The pure calculation module has no reported TypeScript diagnostics. `git diff --check` passed. The integration harness was not run because its migration staging/count assertions do not establish a pinned, verified manifest for the current modified working-tree schema and migration set.

Final pure-calculator review on 2026-12-17: the pure test command passed 13/13. No material defect was identified in the declared pure source/adjustment contract. This is not persisted parity evidence: no test invoked `commissionBalances()` against stored rows, and the allocation fixture performs arithmetic only. Latest TypeScript result remains the failure recorded above; no pure module diagnostics were reported. No DB-backed test or DB connection was performed.

Phase 5C implementation and acceptance checks are **PASS**. Isolated database, read-only integrity, CSV, policy, authorization, loading/empty/error, responsive browser, screenshots, focused static checks, optimized build, and exact migration-byte manifest comparison pass. No Production or Development database was accessed. This does not independently verify whether an operational database has a previously recorded migration checksum requiring reconciliation; no operational ledger was queried.

## Environment and scope

- Docker Engine 29.9.3; disposable PostgreSQL 18.7; each test container used a randomized name/password and published PostgreSQL only to a randomized `127.0.0.1` port.
- The harness staged the local 48 migrations into the disposable test database; no operational database URL was used or read from `.env`.
- Synthetic-only customer, user, sale, payment, allocation, correction, schedule, refund, expense and inventory evidence. Temporary database/container and test workspace were cleaned by the harness.
- No production records, `.env`, credentials, deployment settings, schema, migration SQL or migration ledger were changed by Phase 5C.

## Commands and results

| Command | Result |
| --- | --- |
| `npm run test:business-report-policy` | PASS, 4/4. Includes date/group validation and all five aging boundaries. |
| `npm run test:business-report-csv` | PASS, 3/3. Decimal/quote handling, formula safety, and stable empty headings. |
| `npm run test:ci-database-safety` | PASS, 14/14. |
| `node --check scripts/test-business-reports.mjs` | PASS. |
| `node --check scripts/test-business-reports-browser.mjs` | PASS. |
| `npm run test:business-reports:integration` | PASS on isolated PostgreSQL 18.7; exact metrics below. |
| `npm exec tsc -- --noEmit` | PASS. |
| Targeted ESLint on Phase 5C source/test files | PASS. |
| `npx prisma validate` with explicit unreachable loopback URL | PASS; schema validation only, no connection. |
| `git diff --check` | PASS; Git may emit existing LF/CRLF working-copy notices. |
| `git diff --exit-code HEAD -- prisma/migrations` | PASS for tracked migration files; no tracked migration SQL modification. |
| `npm run build` with explicit unreachable loopback `DATABASE_URL` | PASS, including optimized Next build and TypeScript. The build logs expected connection errors from the health-check route because its database URL is deliberately unreachable; build exits 0. See build details below. |

## Verification retries and resolved harness issues

- The first integration invocation was blocked because the restricted process could not access Docker's local named pipe. The same approved command was rerun with permission to use Docker; it used only the script's randomized loopback PostgreSQL 18.7 container and passed.
- A first attempt to observe `loading.tsx` by delaying a same-route query-string navigation did not expose the fallback in that transition. That probe was discarded. The final browser harness injects a two-second delay only into the temporary copied Reports page on the initial Dashboard-to-Reports navigation; it observes the accessible loading status and skeleton.
- The first error-boundary browser assertion reached the expected fallback but also observed the React development diagnostic for the deliberately induced `Sale` table rename. The final harness recognizes only that exact error when it includes React's “handled by the ErrorBoundaryHandler” text, plus the matching Reports boundary log; other console errors still fail. The disposable table is restored in a `finally` block before STAFF checks.
- An early optimized-build attempt could not fetch Geist fonts in the restricted network. Retrying the same build with network access succeeded; no font or source workaround was made. The health route still logs the expected refusal against the explicit unreachable loopback database URL.

## PostgreSQL fixtures, report results, and integrity

The passing integration fixture installed all 48 local migrations in disposable PostgreSQL 18.7, then exercised:

- ACTIVE, PAID, CANCELLED and WRITTEN_OFF sale states; corrections, cancellations, return evidence and executed versus planned/initiated/reversed refunds.
- Stored effective product lines and corrected-sale movement; period sales, exact decimals, effective quantity and filters.
- Advances separated from posted installment receipts; legacy advance timing attributed by sale creation date; posted and voided payment expenses; one shared expense per collection batch; bill-search omission of unallocatable shared expense.
- Historical label snapshot and current-label fallback, current parent balance, current schedule reconciliation, valid allocations, a missing-schedule exception, and the five aging bands including due today.
- 10,000 additional internally reconciled synthetic ACTIVE sales, lines and future installment obligations. The report returned 10,005 obligation rows exactly and remained page-bounded at 25 rows.
- 10,000 CSV matching rows exported with one header; 10,001 matching rows rejected with exact count 10,001 and limit 10,000. No report request changed the before/after synthetic financial fingerprints.

All 14 read-only financial integrity checks ran with PostgreSQL `transactionReadOnly=true`. The sole finding was the deliberately seeded synthetic `ACTIVE_SALE_SCHEDULE_RECONCILIATION` for a bill intentionally created without a schedule. No other finding was returned. This is an expected test-fixture finding, not an application-data claim.

## Query-plan evidence

`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)` was captured for daily, monthly and annual Sales detail, Collection detail and current obligation aggregation over the expanded synthetic data:

| Query | Synthetic rows processed / key nodes | Execution |
| --- | --- | ---: |
| Daily Sales detail | 10,007 matching-period rows; sequential `Sale` scan, customer hash join, sort, then limit 25. | 7.344 ms |
| Monthly Sales detail | 10,007 matching-period rows; sequential `Sale` scan, customer hash join, sort, then limit 25. | 6.933 ms |
| Annual Sales detail | 10,007 matching-period rows; sequential `Sale` scan, customer hash join, sort, then limit 25. | 6.850 ms |
| Collection detail | `Payment_paymentDate_idx` index scan, incremental sort, limit 25. | 0.061 ms |
| Current obligations | 10,002 ACTIVE sales and 10,007 installment rows; set-based scans, hashes and aggregates, no per-row query loop. | 24.344 ms |

The `Sale.saleDate` sequential scan is enabled by the current schema’s lack of a sale-date index. The measured 10,007-row synthetic ranges did not justify an unapproved schema/index change. No migration was created. The numbers are PostgreSQL microbenchmarks, not a production-scale SLA.

## Authenticated browser and screenshots

The passing development browser run used a synthetic ADMIN and STAFF account on the same disposable PostgreSQL 18.7 database:

- ADMIN sign-in, all seven approved category labels (the three Phase 5D categories are disabled, marked as deferred and have no route), four implemented report categories, default Receivables aging, date/status/search query-string persistence, an empty-result state, CSV download and content headers passed.
- STAFF direct `/reports` navigation redirected to Dashboard; `/reports/export` returned 403; STAFF navigation had no Reports link.
- 1440×1000 and 1080×760 desktop plus actual touch navigation at 360×850, 390×850 and 430×850 passed without document-level horizontal overflow. The 390px run scrolled to the current obligations table.
- No page errors, browser console errors, React controlled/uncontrolled input warnings or genuine failed requests were recorded. Browser download handoff and context teardown produce expected `net::ERR_ABORTED` cancellation events, excluded from failures; the download itself and server response were verified.
- The Reports loading status/skeleton appeared during a two-second delay injected only into the temporary browser copy. The empty-result state rendered. The error boundary and retry control rendered after the harness temporarily renamed `Sale` in the disposable database, restoring it in a `finally` block. Next development’s expected diagnostics for that deliberately induced error were isolated from ordinary browser error assertions and excluded from the screenshots.
- The browser harness used fallback fonts only in its temporary source copy to avoid external font requests. Application font code/assets/configuration were not changed. Therefore screenshots demonstrate the report layout and synthetic data, not final Geist font rendering.

Latest screenshot archive from the final passing integration/browser run, outside the repository:

`C:\Users\enuka\AppData\Local\Temp\isdc-business-reports-phase5c-c634c154e450.zip`

SHA-256: `A7D3F610319D1D68D18E7C25885FA0D5797AB0AC700BED17583DF094310732E`

The archive contains eight indexed PNGs plus `INDEX.md`: 1440px Overview, filtered Sales, 1080px Sales, 360/390/430px mobile Receivables, the 390px scrolled obligation table, and the loading skeleton. The archive was extracted to a temporary folder; Overview, filtered Sales, mobile obligation table, and the loading skeleton were visually reviewed. All content is synthetic. The category strip represents all seven approved report categories; three are clearly disabled for Phase 5D.

## Migration-byte manifest gate

- Local migration directory count is 48. There is no migration 49.
- The existing owner-approved manifest remains unchanged. Its pinned ref is `ce75f86a4c039320dcbe945ef819c5fe9209ba31`; manifest SHA-256 is `d7115aa7c4c0862ec765212582de572500cc7094987ac49f24017dd34ee2075a`.
- **45/45 manifest entries match**. The two previously mismatching files now match these exact approved hashes and lengths:

| Migration | Approved/current SHA-256 | Exact byte length |
| --- | --- | ---: |
| `20261208120000_collection_area_registry` | `6a12f66e50c090f875e0ce06789d2746983475a26302ec93476acc05bf787fa2` | 803 |
| `20261209100000_sales_commission_source_history` | `273e5f57efe5a654e3d3e238b900772b28d278bca55309c4554c5d50aa524903` | 310 |

- Each authorized edit removed only its final CR byte and preserved the final LF. Both files were compared byte-for-byte to the pinned Git blobs. Every other byte is unchanged.
- The three additional local migration SQL files match their already documented hashes: `20261213120000_user_security_foundation` (`26e7e9b12867eab606536a79a1ad4373908c9b97efb2c2e11658b49f999f8af9`), `20261213130000_session_security` (`f15c971d7c457388932fa0e72a5f3b420f784eb02ce68b714da4c4d762a6de8e`), and `20261213140000_user_drafts` (`ff15d0d563c90624a18e48c0bdfbe36df66d7ef773da9da00a7c16d7025c321e`). Thus all 48 local migration SQL files match the approved evidence available for them.
- The manifest itself retains its recorded SHA-256. No replacement manifest was created. `git diff --check` passed. Git status marks the two authorized files modified; Git also warns that its configured `core.autocrlf=true` may convert LF to CRLF if it touches them. The exact current file hashes match the pinned Git blobs despite that status/warning. Three previously existing untracked migration directories remain unchanged.
- This normalization restores the approved migration bytes. It does **not** establish whether a previously recorded operational database migration checksum needs reconciliation. No Production or Development database or migration ledger was accessed; no migration was executed.

## Build gate

Final `npm run build` used `DATABASE_URL=postgresql://build_only:unused@127.0.0.1:65431/build_only` and completed successfully: Prisma Client generation, optimized compilation, TypeScript, page generation and route output all passed. During static generation, the `/api/health/db` route logged expected connection failures against the intentionally unreachable loopback URL; those did not fail the build. Existing Geist and Geist Mono fetched successfully. No font or app configuration workaround was made. Gate: **PASS**.

## Acceptance and remaining action

**Phase 5C acceptance: PASS.** All previously recorded implementation and verification gates pass, and all 48 local migration files match the approved manifest or documented additional hashes. This is a local implementation/acceptance result only and does not assert operational migration-ledger checksum verification. Phase 5D remains unstarted and requires a separate owner approval checkpoint.

## Phase 5D implementation verification update — 2026-12-17

Owner authorization is dated 2026-12-16. The following results supersede the earlier schema-diff blocker while preserving that blocker as historical evidence.

### Schema and commission parity

- Pre-Docker manifest preflight: **PASS, 48/48 ordered migration names and SHA-256 values**; manifest SHA-256 `74f323f078d8514db0e2829c944ed4d4d67e22a811811a2e738da9c6ebb758f9`.
- Staged migration set: **PASS, exact 48 directories and SQL hashes**.
- Isolated PostgreSQL: **PASS, PostgreSQL 18.7 identity confirmed** in the completed parity run.
- Prisma schema comparison: **PASS**, exact output `No difference detected.` Existing named sequences remained represented without replacement or renaming.
- Persisted E5D-03 parity: **PASS**. Employee A: earned 12.00, allocated 3.00, unpaid 9.00. Employee B: earned 6.00, allocated 2.00, unpaid 4.00. Negative unpaid: -1.00. Unresolved counts: current day 0, prior day 1. All allocation kinds participate in coverage as `commissionBalances()` defines.
- No migration SQL or manifest was changed during schema alignment.

### Phase 5D report fixture results

A completed isolated integration run exercised report SQL with synthetic records and passed these assertions:

- Employee & Commission: date-basis filters; period SALES original source plus signed adjustments; all-kind current `commissionBalances()` totals; exact allocation coverage; MANUAL actual-day cash; former employee status; and ledger event detail.
- Inventory: one current pool for the unbranded product; two standalone REVERSAL movements with signed effects +2 and -1.
- Vehicle & Expense: 58.50 known recorded cost; nullable maintenance remained null/UNKNOWN; explicit zero remained known zero; VOIDED payment expense evidence remained visible; one shared batch expense appeared once; one vehicle-day association was reported without trip or mileage inference.
- Existing Phase 5C report assertions and all 14 read-only synthetic financial integrity checks passed. The expected sole finding was the deliberately unscheduled synthetic active bill.

The browser run reached all seven report routes successfully, then stopped on the old hard-coded `2026-12-15` filter excluding synthetic `RPT-1` on the current date. The test was updated to `2026-12-17`, but its rerun is pending because the next harness invocation timed out at `docker info` before Docker startup. That invocation passed preflight 48/48 and made no database connection. The local Docker status check also did not respond and was interrupted. No Dev/Production or operational target was contacted.

### Static and unit verification

| Check | Result |
| --- | --- |
| Pure commission calculation | PASS, 13/13 |
| Report policy | PASS, 4/4 |
| Report CSV | PASS, 4/4, including signed cents and unknown maintenance export |
| TypeScript (`tsc --noEmit`) | PASS; final optimized build TypeScript phase also passed |
| Focused ESLint | PASS after removing one unused local |
| `git diff --check` | PASS; Git printed existing LF/CRLF working-copy notices |
| Optimized Next build | PASS after allowing the existing Google Fonts fetch; the app health route logged the expected refusal against explicit unreachable `127.0.0.1:65431` |
| Final full disposable integration/browser rerun | BLOCKED before Docker startup: `docker info` timed out |

The Next build output noted `.env` among Next's loaded environment files, but the process-level `DATABASE_URL` was explicitly set to the unreachable loopback test URL; the health route confirmed it could not reach a server there. No `.env`, credential, or database configuration file was modified.

### Pending verification

Rerun `npm run test:business-reports:integration` only when the local Docker engine is responsive. The 48-migration preflight must pass again before it starts any disposable service. The latest corrected browser date assertion has not yet been verified. Phase 5D remains **in progress**, not accepted or released.

### Latest additions and final static checks — 2026-12-17

The final implementation added Employee employment-period, attendance and task-assignment events, explicitly separated from commission earnings; current Vehicle maintenance schedule snapshots using the existing maintenance status helper; and linked return-disposition IDs in Inventory movement details. Focused policy (4/4), CSV (4/4), pure commission (13/13), TypeScript, focused ESLint, and optimized build passed after these changes. The build used explicit unreachable `127.0.0.1:65431`; expected health-check connection refusals were logged.

The latest report SQL branches and synthetic assertions for employee activity and maintenance snapshots were added after the last completed database-backed run. They remain **unverified against PostgreSQL**. The last harness invocation passed the 48/48 manifest preflight but timed out on `docker info` before starting Docker or connecting to any database. The corrected browser date regression is also still pending rerun. Do not mark Phase 5D complete until the full isolated report, integrity, authorization, and browser suite passes on a responsive Docker engine.
`r`n`r`n## Phase 5D final verification attempt � 2026-12-17`r`n`r`nDocker availability was checked once. `docker info` failed before startup with permission denied connecting to `npipe:////./pipe/docker_engine` and denied access to the user Docker config. Per the owner instruction, no retry was made and the integration harness was not launched. No database connection occurred. The following non-database checks passed: report policy 4/4; report CSV 4/4; pure commission calculation 13/13; `npm.cmd exec tsc -- --noEmit`; focused ESLint over the report policy, CSV, report service, Reports page/export route, and integration/browser harnesses; `node --check` for both harness scripts. A first lint invocation used a nonexistent API route path and failed to match files; rerun against the actual `src/app/(app)/reports/export/route.ts` passed. The complete PostgreSQL 18.7 verification, latest employee-activity and maintenance-snapshot SQL assertions, and corrected browser date check remain blocked. Phase 5D is not complete.`r`n
`r`n`r`n## Client feedback refinements � verification 2026-12-17`r`n`r`n- Pure test command: `node --import ./scripts/tsx-userinfo-fallback.mjs --import tsx --test src/components/common/date-picker-month.test.ts src/lib/collection-money.test.ts src/lib/vehicle-metadata.test.ts src/lib/vehicle-management.test.ts` � PASS, 14/14. Covers explicit/fallback calendar-month choice, date value separation, before/on/after overdue boundary, selected date independent of the system date, partial POSTED allocation, VOIDED allocation exclusion, overdue sum, FIFO allocation, repeated shortcut-value replacement, optional vehicle fields, integer odometer validation, and date validation.`r`n- TypeScript `npm.cmd exec tsc -- --noEmit` � PASS.`r`n- Focused ESLint on all affected app, helper, and test files � PASS.`r`n- `npm.cmd run build` with explicit `DATABASE_URL=postgresql://build_only:unused@127.0.0.1:65431/build_only` � PASS. Prisma Client generation and optimized Next build completed. The health route emitted expected connection refusals at the explicit unreachable loopback address during static generation. Next reported `.env` as a loaded file, but the process-level URL override was used; no operational database was contacted.`r`n- Not run: database-backed vehicle create/edit persistence, browser interaction tests, or responsive table scrolling. The local Docker engine had previously denied access; no database attempt was made for this task. These checks remain unverified.`r`n- No Prisma schema, migration, database, credential, or environment file was changed. Phase 5D remains pending its separate Docker-dependent verification.`r`n
