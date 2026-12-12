# Consolidated Client Refinements and Financial Integrity Continuation Checklist

> The dated checklist below is historical; its unchecked boxes reflect the point when each section was first recorded. The final closure notice at the end and the current authoritative Financial Sale Correction matrix supersede those historical checkboxes.

## Current closure and handoff — 2026-12-12

Production schema recovery and the separate bill 3481 reconciliation are closed. The owner verified migration 45, the promoted release and restored client access. The subsequent historical correction preserved receipts and allocations, retained the original schedule history, and cleared the last finding in the full 14-check Production financial audit. The final UI checks passed. See the [recovery record](production-schema-recovery.md) and [reconciliation record](historical-sale-financial-reconciliation-progress.md).

Repository finalization is pending owner review. The intermittent scrolling defect remains deferred to Application Stability. Settings and User Management is the next major module after repository finalization.

## Recovered state

- [x] Preserve the existing working tree; no reset, stash, or discard performed.
- [x] Confirmed no operational database was accessed.
- [x] Applied and tested all 44 migrations in a random loopback-only disposable PostgreSQL 16 database; historical upgrade from migration 42 preserved synthetic sale, payment/allocation, inventory/cost, installment, commission source, and actual commission payment evidence. Migration 44 root cause was duplicate creation of `settlement_guard.protect_corrected_sale_item()` already established by migration 42; migration 44 now uses `CREATE OR REPLACE FUNCTION`.
- [x] Fresh production build, Prisma generation, and all 53 Next routes passed.
- [x] Read-only Financial Integrity Audit implemented and verified on disposable PostgreSQL 16 at full migration 44 and on migration 39 pre-correction schema. The historical mode detected the unit-price mismatch without correction tables and did not modify records. Report and safe command are in `docs/financial-integrity-audit.md`.

## Client Feedback Refinements

- [ ] Client §1: Objective
- [ ] Client §2: Persistent requirements and progress
- [ ] Client §3: Recover existing application context
- [ ] Client §4: Priority — recurring application scrolling and missing-content issue
- [ ] Client §5: Scrolling reproduction and verification
- [ ] Client §6: Vehicle shared date-component consistency
- [ ] Client §7: Vehicle month and period selector
- [ ] Client §8: Remaining Vehicle visual consistency
- [x] Client §9: New Sale — unified customer identification workflow (search is available before customer fields are entered).
- [x] Client §10: Real-time customer suggestions (bounded authenticated search, 250 ms debounce, stale-response guard, exact identifier priority, keyboard selection, no auto-selection).
- [x] Client §11: Existing customer selection (stable ID retained; identity fields filled; bill number, area, and guarantor are not copied; verification remains required).
- [x] Client §12: New customer registration (no-match states retained; server verification and duplicate checks remain authoritative).
- [ ] Client §13: Existing customer profile corrections
- [x] Client §14: Collection Area — searchable creatable selector (authenticated browser creation and reuse passed desktop/mobile).
- [x] Client §15: Collection Area persistence and integrity (successful registration upsert and one normalized row asserted; migration intentionally leaves history unchanged).
- [ ] Client §16: Sales Details — collapsible Installment Information
- [ ] Client §17: Edit Sale — enhanced interface
- [ ] Client §17: Edit Sale — metadata experience and audited bill-number correction passed desktop/mobile; comprehensive financial correction sections remain incomplete.
- [x] Client §18: Ordinary sale metadata editing (bill number, Collection Area, sale-time guarantor, audited reason; customer profile preserved).
- [ ] Client §19: Financially significant Sale Correction — policy boundary
- [x] Client §20: Individual Collection — bill-first field order (authenticated browser flow passed).
- [x] Client §21: Individual Collection — recording mode selection (Single/Multiple mode verified in browser).
- [x] Client §22: Multiple Payments for One Bill — per-payment day, collector, method, expense, and vehicle/Driver association.
- [x] Client §23: Multiple-payment editable draft experience and grouped review (browser verified).
- [x] Client §24: Sequential installment allocation and aggregate outstanding validation (database verified).
- [x] Client §25: Atomic posting, immutable idempotent replay, changed-payload rejection, and injected rollback (database verified).
- [x] Client §26: Per-payment commission and vehicle/Driver association integration (database verified).
- [x] Client §27: Group receipt, per-payment history labels, dates, methods, collectors, and totals (database and browser verified).
- [x] Client §28: Batch Collection — remove individual expense entry
- [x] Client §29: Batch Collection — shared expense placement
- [x] Client §30: Batch financial behavior
- [ ] Client §31: Shared UI consistency
- [ ] Client §32: Mandatory functional acceptance scenarios
- [ ] Client §33: Testing and verification
- [ ] Client §34: Screenshot evidence
- [ ] Client §35: Strict boundaries
- [ ] Client §36: Completion report

## Financial Sale Correction

- [ ] Sale correction §1: Objective
- [ ] Sale correction §2: Persistent requirements
- [ ] Sale correction §3: Approved business policies
- [ ] Sale correction §4: Financial correction boundaries
- [ ] Sale correction §5: Integrate into the existing Edit Sale experience
- [ ] Sale correction §6: Authorization
- [ ] Sale correction §7: Eligible sale states
- [ ] Sale correction §8: Ordinary metadata editing
- [ ] Sale correction §9: Customer identity protection
- [ ] Sale correction §10: Financial correction review
- [ ] Sale correction §11: Product and brand correction
- [ ] Sale correction §12: Inventory quantity reconciliation
- [ ] Sale correction §13: Recording mistakes versus physical product returns
- [ ] Sale correction §14: Inventory costing
- [ ] Sale correction §15: Deferred inventory handling
- [ ] Sale correction §16: Selling price correction
- [ ] Sale correction §17: Authoritative amount already received
- [ ] Sale correction §18: Overpayment protection
- [ ] Sale correction §19: Advance payment protection
- [ ] Sale correction §20: Remaining installment schedule revision
- [ ] Sale correction §21: Schedule history and overdue aging
- [ ] Sale correction §22: Schedule calculation example
- [ ] Sale correction §23: Salesman correction
- [ ] Sale correction §24: Product sales commission correction
- [ ] Sale correction §25: Previously paid commissions
- [ ] Sale correction §26: Collection commissions
- [ ] Sale correction §27: Driver and vehicle associations
- [ ] Sale correction §28: Sale date correction
- [ ] Sale correction §29: Sale status after correction
- [ ] Sale correction §30: Immutable correction history
- [ ] Sale correction §31: Multiple successive corrections
- [ ] Sale correction §32: Transactional atomicity
- [ ] Sale correction §33: Concurrency and locking
- [ ] Sale correction §34: Stale review protection
- [ ] Sale correction §35: Idempotency
- [ ] Sale correction §36: Edit Sale UI structure
- [ ] Sale correction §37: Financial impact preview
- [ ] Sale correction §38: Correction confirmation
- [ ] Sale correction §39: Sale Details correction history
- [ ] Sale correction §40: Reporting consistency
- [ ] Sale correction §41: Acceptance Scenario A — price decrease
- [ ] Sale correction §42: Acceptance Scenario B — price increase
- [ ] Sale correction §43: Acceptance Scenario C — overpayment rejection
- [ ] Sale correction §44: Acceptance Scenario D — additional quantity
- [ ] Sale correction §45: Acceptance Scenario E — incorrect original quantity
- [ ] Sale correction §46: Acceptance Scenario F — product replacement
- [ ] Sale correction §47: Acceptance Scenario G — salesman correction after payment
- [ ] Sale correction §48: Acceptance Scenario H — schedule revision
- [ ] Sale correction §49: Acceptance Scenario I — protected sale states
- [ ] Sale correction §50: Acceptance Scenario J — authorization
- [ ] Sale correction §51: Acceptance Scenario K — concurrent collection
- [ ] Sale correction §52: Acceptance Scenario L — transaction rollback
- [ ] Sale correction §53: Acceptance Scenario M — replay and successive corrections
- [ ] Sale correction §54: Database migration safety
- [ ] Sale correction §55: Browser verification
- [ ] Sale correction §56: Screenshot evidence
- [ ] Sale correction §57: Final validation
- [ ] Sale correction §58: Strict boundaries
- [ ] Sale correction §59: Documentation and completion report

## Vehicle shared UI consistency

- [ ] Vehicle §1: Objective
- [ ] Vehicle §2: Review existing implementation and standards
- [ ] Vehicle §3: Remove duplicate page titles and descriptions
- [ ] Vehicle §4: Standardize Vehicle module navigation
- [ ] Vehicle §5: Vehicle Overview toolbar
- [ ] Vehicle §6: Preserve and refine the Overview comparison table
- [ ] Vehicle §7: Standardize all date components
- [x] Vehicle §7: Standardize all date components (shared AppDatePicker verified in the preserved Vehicle implementation audit).
- [x] Vehicle §8: Standardize month and period selection (shared URL-backed AppMonthPicker verified in overview and details).
- [x] Vehicle §9: Standardize dropdowns and searchable selectors (AppSelect for short options, AppSearchSelect for entity choices).
- [ ] Vehicle §10: Vehicle Directory â€” exact shared table structure
- [ ] Vehicle §11: Vehicle Directory checkbox selection
- [ ] Vehicle §12: Contextual selection toolbar
- [ ] Vehicle §13: Vehicle deletion and lifecycle safety
- [ ] Vehicle §14: Directory search, filters and registration action
- [ ] Vehicle §15: Shared pagination and table standards
- [ ] Vehicle §16: Maintenance directory consistency
- [ ] Vehicle §17: Registration and Edit Vehicle forms
- [ ] Vehicle §18: Vehicle Details â€” simplify header and actions
- [ ] Vehicle §19: Vehicle Details section navigation
- [ ] Vehicle §20: Compact maintenance summary
- [ ] Vehicle §21: Mobile statistics improvements
- [ ] Vehicle §22: Maintenance dialog refinement
- [ ] Vehicle §23: Calendar and dropdown positioning inside dialogs
- [ ] Vehicle §24: Driver assignment dialog
- [ ] Vehicle §25: Expense recording and expense history
- [ ] Vehicle §26: Historical information and empty states
- [ ] Vehicle §27: Toast and notification presentation
- [ ] Vehicle §28: Sales, Collections and Employee integration consistency
- [ ] Vehicle §29: Responsive and scrolling requirements
- [ ] Vehicle §30: Runtime stability preservation
- [ ] Vehicle §31: Preserve business and financial behavior
- [ ] Vehicle §32: Actual browser verification
- [ ] Vehicle §33: Screenshot evidence requirements
- [ ] Vehicle §34: Preserve existing evidence archives
- [ ] Vehicle §35: Final validation
- [ ] Vehicle §36: Strict boundaries
- [ ] Vehicle §37: Final acceptance standard
- [ ] Vehicle §38: Final delivery report

## Cross-cutting verification and evidence

- [x] TypeScript and targeted ESLint (no errors; 2 unused-import warnings remain in sale-correction-management.ts) at the previous accepted checkpoint. The current schema-only continuation has not rerun TypeScript/ESLint.
- [x] Prisma validation and client generation (current schema passed).
- [x] Current fresh disposable PostgreSQL migrations and historical upgrade fixtures through 44 passed. Final migration count: 44.
- [ ] Customer identity, collection area, sale metadata, financial correction, inventory cost/quantity, and commission coverage.
- [x] Financial audit synthetic acceptance reproduced the direct bill-number and sold-unit-price edits; line inconsistency detection, lifecycle REVIEW classification, immutable-history limitation, and read-only write rejection passed.
- [x] Collections regression on fresh production build: 3 passed, 3 skipped by configured project/fixture selection; DB acceptance and migrations through 42 passed.
- [x] Extended authenticated browser navigation regression (60 authenticated client-side transitions; lower-content and scroll-owner checks passed). The intermittent issue was not reproduced and remains unresolved.
- [ ] Authenticated ADMIN/STAFF, desktop/mobile, dark-theme browser coverage.
- [x] Fresh production build and authenticated Vehicle production browser checks passed (9 passed, 3 intentional mobile skips); new-sale area creation/reuse passed (2 passed, 4 intentional skips).
- [ ] Persistent `sale-correction-management.zip` (at least 35 authenticated correction captures not yet available).
- [x] Persistent `client-feedback-refinements.zip` created with `INDEX.md`, 265 PNGs, archive/index path-count verification, SHA-256 `2EB971374C0C13DD587287EAA7500F750923D9A2E8594D21E154DB3F265743E6`; index identifies remaining uncaptured scenarios.
- [x] `git diff --check`.

## Current blockers and continuation

- PostgreSQL browser verification used only a random loopback-only disposable container. Do not substitute any configured DATABASE_URL.
- No final completion claim until every applicable requirement and acceptance scenario above has evidence.
- Update `docs/client-feedback-refinements-progress.md`, `docs/sale-correction-progress.md`, `docs/vehicle-final-ui-consistency-progress.md`, `docs/application-scroll-lifecycle-investigation.md`, and `docs/sale-correction-management.md` after each meaningful milestone.
- Exact next step: complete ordinary Sale metadata editing (normalized bill correction with reason and stale-state protection, Collection Area selector, and sale-time guarantor metadata), then extend the Sale Correction service to product/brand/quantity, inventory and commission reconciliation. Extended scroll reproduction and requested screenshot archives remain open.

## Financial Integrity Audit — 2026-12-08

Implemented a fixed-query audit that requires an explicitly supplied `FINANCIAL_AUDIT_DATABASE_URL` and PostgreSQL `READ ONLY` transaction; no dotenv or `DATABASE_URL` fallback exists. Fourteen checks cover sale line/total arithmetic, bill collisions and available bill audit evidence, posted receipt and allocation consistency, active schedule reconciliation, lifecycle status, original sale inventory issues, commission source deltas, inventory movement arithmetic/cost evidence, and correction/schedule revision sequencing. Findings carry ERROR/REVIEW severity and lifecycle exception guidance. No data is modified or repaired. Exact owner command, exception semantics, evidence limits and migration review are documented in `docs/financial-integrity-audit.md`.

Disposable acceptance applied all 42 migrations to a random loopback PostgreSQL 16 container, simulated a direct bill-number edit and a direct unit-price edit without changing the stored line total, and verified the audit flags the unit-price/line-total mismatch. The recorded Sale total still equals stored line totals, so that separate check correctly remains clear. The test also verifies terminal over-receipts are REVIEW, bill number history cannot be inferred without prior evidence, and PostgreSQL rejects writes in a read-only transaction. The migration SQL review found no historical financial-row scan or rewrite; the correction foundation adds future-write guards and the Collection Submission migration adds an empty evidence table plus nullable relation. No operational database was accessed.

## Multiple payments for one bill — 2026-12-08

Individual Collection now offers Single Payment and Multiple Payments for One Bill. The multiple-payment mode keeps one selected bill and an editable unsaved list; each entry retains its own payment date, collector, method, notes, expense, and optional Driver/vehicle evidence. Review shows combined gross, expenses, net, per-payment commission, and projected outstanding. The form checks the combined amount against the reviewed balance.

Posting creates an immutable `CollectionSubmission` receipt and one normal individual batch/payment/commission source per entry in a single database transaction. Payments allocate against the remaining installment schedule in draft order. Actor/request-key replay returns the same receipt; a changed payload is rejected. Receipt history aggregates the child payments and preserves their dates, bill number, collectors, methods, gross, expenses, net, and commissions. The additive 42nd migration leaves historical batches unattached and creates no fabricated submissions.

Database acceptance passed against a random loopback-only disposable PostgreSQL 16 instance: all 42 migrations and the historical 41-to-42 fixture; independent collectors/dates/methods/expenses/commissions; sequential installment allocation; replay and changed-payload rejection; and an injected second-payment failure with no partial payment, allocation, submission, commission, or audit state. The focused browser run passed bill-first mode selection and grouped receipt. The interrupted full Collections browser regression was recovered: prior artifacts showed the twenty-bill batch flow passed in 26.6 seconds but the surrounding run timed out at 120 seconds during final confirmation. Rerunning `node scripts/test-returns-browser.mjs --collections-review --collections-form-regression --fresh-build --existing-prisma-client` passed the fresh production build (53 routes), all 42 migrations and 31-to-42 historical fixtures, authenticated DB checks, and 3 selected Playwright tests; 3 cases were skipped by project/fixture selection. The twenty-bill case passed in 26.6 seconds. No assertions were weakened. Only a random loopback disposable PostgreSQL 16 container was used; no operational database was accessed.

Remaining Client Feedback work includes ordinary sale metadata correction, collapsible installment details, remaining shared UI consistency, full scroll lifecycle investigation, and persistent screenshot archives. Financial Sale Correction remains incomplete.

## Collection Area and current verification — 2026-12-08

Added the searchable/creatable New Sale Collection Area selector and additive normalized registry. Registration upserts the chosen area in the same database transaction as the sale; unsuccessful drafts do not persist registry entries. The migration does not backfill historical text. The authenticated integration created "South route" as ADMIN, selected it as STAFF, and asserted one normalized registry row after both registrations. Desktop and mobile browser runs passed (2 tests; 4 project/role skips).

Verification also passed: all 41 migrations on disposable PostgreSQL 16; historical 39-to-40 and 40-to-41 fixtures; current production build (53 routes); TypeScript; Prisma validation/client generation; focused unit tests (13/13); database safety tests (14/14); and diff check. Targeted ESLint had two unused-import warnings in sale-correction-management.ts and no errors. Vehicle production browser acceptance remains 9 passed with 3 intentional mobile write skips; previous archives were preserved.

The scroll investigation remains unresolved. Multiple payments per bill, safe sale metadata correction, complete financial Sale Correction and its evidence archive, extended 50+ transition session, and the requested Client Feedback screenshot archive are not complete.

## Unified customer lookup — 2026-12-08

New Sale now has a prominent `AppSearchSelect` before the customer fields. Its authenticated bounded lookup supports name, NIC, primary/additional mobile, address, and prior bill number. Exact NIC/mobile hits rank first. The manual name/NIC/mobile fields also show debounced, bounded suggestions with stale-response protection. Options show a name plus masked identifier endings for distinction. Choosing a customer fills only registered identity fields; it does not set the new bill number, collection area, or guarantor. The existing server-side Check Record / confirmation flow remains required before product entry.

Authenticated disposable PostgreSQL browser coverage passed on desktop and mobile (2 registration tests passed, 4 unrelated role/project tests intentionally skipped). The STAFF flow searched and selected by prior bill, confirmed the bill field stayed blank, then checked NIC, mobile, address, and partial name suggestions; it also used the keyboard to select a live name suggestion. Change Customer cleared the selected identity. Fresh production build (53 routes), TypeScript, targeted ESLint, and `git diff --check` passed. No operational database was accessed.

## Sale Metadata Editing — 2026-12-08

Enhanced the existing Edit Sale experience with four-digit bill-number correction, authenticated searchable/creatable Collection Area selection, sale-time guarantor editing, and a required reason for bill/area/guarantor corrections. The action uses server authorization, stale `updatedAt` protection, lifecycle and normalized bill locks, collision checks, immutable before/after AuditLog evidence, and updates only the sale snapshot; it never rewrites the current Customer profile. Existing notes and salesperson fields remain available.

Verification passed on a fresh production build and random loopback disposable PostgreSQL 16: all 42 migrations and historical upgrade fixtures through 42, metadata DB assertions for snapshot/profile separation, existing payment/allocation preservation, duplicate/stale rejection, staff authorization denial, and concurrent normalized bill uniqueness. Playwright passed 2 metadata cases (desktop correction and mobile field reachability); 2 cases were skipped by project selection. Evidence screenshots are under `test-results/consolidated-20261208/sale-metadata/`. No operational Neon was accessed.

Comprehensive Financial Sale Correction remains incomplete. Current review/apply still permits price and schedule changes only; product/brand/quantity, inventory cost reconciliation, salesman entitlement adjustment/credit behavior, correction-history UI and the full rollback/concurrency acceptance matrix remain open. Vehicle consistency, 50+ navigation scrolling, and persistent evidence archives also remain open.

## Extended application navigation and scrolling — 2026-12-08

Added and ran a dedicated authenticated production-browser session with 60 Next.js client-side link transitions across Sales, Products, Collections, Vehicles, and Employees on a 1440×600 viewport. At every transition it checked that the route rendered, the active shell or DataTable scroll region remained the expected owner, its overflow remained scrollable, and the designated lower content could be brought fully into the viewport. The run passed on a fresh production build and disposable PostgreSQL 16; the existing shorter navigation regression also passed. Per-transition JSON and settled screenshots are stored under `test-results/employees-navigation/production/`.

Neither reported intermittent failure reproduced during this finite session. No root cause is confirmed and no resolution claim is made. A longer soak and the reported failure capture remain outstanding.



## Focused final checks for current continuation — 2026-12-08

TypeScript passed. Targeted ESLint passed cleanly for the Sale metadata/correction and Employee navigation files. Prisma schema validation passed. Sale metadata and pure Sale Correction domain tests passed 12/12. `git diff --check` passed; Git emitted only existing LF-to-CRLF worktree warnings. The financial service remains partial; these focused checks do not substitute for the outstanding financial DB matrix or archives.

## Client Feedback evidence archive — 2026-12-08

Created `.accepted-evidence-backup/client-feedback-refinements.zip` with 265 authenticated PNGs from passing Collection/multiple-payment, Vehicle shared-component, and Sale Metadata runs plus a root `INDEX.md`. Verified 265 PNG entries and every indexed path against the ZIP. SHA-256: `2EB971374C0C13DD587287EAA7500F750923D9A2E8594D21E154DB3F265743E6`. The index calls out missing unified customer search and Installment Information collapse/expand evidence. This is a persistent evidence archive, but those implementation/acceptance items remain open.

## Financial correction schema groundwork — 2026-12-08

Added additive schema support and two new migrations for correction-linked inventory movements and source movements, retained inactive SaleItem evidence, and correction-linked employee commission adjustments. Prisma validation and generation passed. Migration 44 has not passed disposable PostgreSQL deployment: the harness reports an aborted migration transaction but the first SQL error is still hidden. Do not consider this groundwork accepted or use the new schema in an application flow until the disposable migration error is captured and corrected. The comprehensive correction service/UI, acceptance matrix, and financial screenshot archive remain open. A pre-correction-compatible audit subset and runbook description have been added but still require execution against a historical fixture.

## Migration 44 recovery and database isolation — 2026-12-08

Found why the earlier Prisma command could resolve Neon: `prisma7.config.ts` imports `dotenv/config`; a CLI child without an explicit URL can load `.env`. Added a fail-closed URL validator and sanitized child environment for this continuation's database fixtures. It accepts only explicit PostgreSQL loopback targets and checks expected database/port; no-connection tests passed 2/2 for local acceptance and remote/missing/ambiguous rejection. The migration diagnostic, audit suite, and historical fixtures use temporary Prisma configs without dotenv. Details are in `docs/database-target-isolation.md`.

Captured migration 44's original error with fail-fast verbose psql after applying through migration 43: SQLSTATE `42723`, duplicate function `settlement_guard.protect_corrected_sale_item()` already created by migration 42. Corrected migration 44 to `CREATE OR REPLACE FUNCTION`, retaining and extending its evidence guard. Fresh migrations 1-to-44 passed. Migration 42-to-44 upgrade passed with seeded sale, item, installment, posted payment/allocation, opening and sale issue movement/cost, commission source, and actual commission payment/allocation preserved; no correction history was fabricated. Final migration count is 44.

Pre-correction audit mode passed on a true migration-39 schema: six compatible checks ran without `SaleCorrection` or `scheduleCurrent`; the manual unit-price inconsistency was detected; the untracked bill edit remained unreconstructable; read-only UPDATE was rejected; fixture values were unchanged. Full audit simulation passed through migration 44. Comprehensive financial correction service/UI and financial screenshot archive remain outstanding; this recovery does not complete those requirements.

## Effective item reads and ADMIN correction history ? 2026-12-08

Updated current Sale readers to honor `SaleItem.effective`: Edit Sale and Sale Details now show effective items only; Sales directory product and quantity summaries exclude inactive lines; Collection bill product labels and Sale exports exclude inactive lines. Added an ADMIN-only, collapsed-by-default Correction History section to Sale Details. It displays correction sequence/time, administrator identity, reason, before/after totals, corrected item snapshots, and linked inventory, commission, and schedule evidence IDs. STAFF responses do not load or expose this sensitive correction history.

Verification: TypeScript passed; targeted ESLint passed; Sale Correction domain suite passed 6/6 with `node --import ./scripts/tsx-userinfo-fallback.mjs --import tsx --test src/lib/sale-correction.test.ts`; `git diff --check` passed (only Git line-ending warnings). A first test invocation without the repository tsx loader failed to resolve extensionless TypeScript imports; rerunning with the project loader passed. No database or browser verification was performed for these changes.

The financial posting service remains price-and-schedule-only. Product/brand/quantity application, inventory/cost posting, commission adjustment/credit reconciliation, full authoritative review, browser/database acceptance matrix, and screenshot archives remain open. Exact next step: implement server-side product/brand/quantity correction planning and locked inventory/cost reconciliation, while preserving original source movement allocations and rejecting unresolved deferred/unknown provenance; integrate commission reconciliation before enabling any item-change apply path.
Effective SaleItem read-path audit follow-up: cancellation editing, return-progress calculations, and Product detail historical-sale listing now exclude inactive items from the current sale quantity scope. This is a read-model consistency update only; existing historical cancellation/return evidence remains untouched. TypeScript and targeted ESLint passed across all modified readers, and the Sale Correction helper tests passed 6/6. No database/browser integration was run.
## Functional milestone A ? quantity increases ? 2026-12-09

The ADMIN-only correction review/apply path now accepts quantity increases on existing effective sale lines. The review locks no data and includes an authoritative stock/cost preview, current commission basis and entitlement delta, corrected sale totals, gross receipts/overpayment protection, outstanding balance, and revised remaining schedule. Posting re-locks the sale lifecycle and sale row, then sorted product and employee commission advisory locks; it re-reads inventory and commission state before comparing the review digest. The serializable transaction writes the correction and schedule revision, issues only incremental stock at the authoritative current weighted-average cost (or records UNKNOWN cost without inventing a value), creates a correction-linked `SALE_CORRECTION` outbound movement, and appends an immutable SALES commission adjustment for the incremental units. Effective SaleItem quantity/line total, Sale total/status and the remaining schedule update in that same transaction. Original items, issue movements, commission source/payment evidence, posted customer payments and their allocations are retained. Price-only corrections continue to make no inventory or commission writes.

The correction UI now has a quantity control bounded to increases for each existing line. Review/apply still rejects reductions, product/brand changes, additions and removals; those operations remain disabled until their linked restoration/replacement and commission evidence can be reconciled safely. Quantity increases are rejected for deferred/uninitialized inventory, insufficient stock, unknown commission rates, missing/unresolved commission sources, or a source attributed to a different current salesperson.

A changed-payload replay flaw found while building acceptance was fixed: apply now recomputes the normalized draft digest before consulting the idempotency replay record. Exact replay returns the original correction; altered payload with the same key is rejected.

Database acceptance script: `scripts/test-sale-correction-quantity-increase.mjs`. Run as `node --conditions=react-server --import ./scripts/tsx-userinfo-fallback.mjs --import tsx scripts/test-sale-correction-quantity-increase.mjs`. It creates a random Docker PostgreSQL 16 container bound only to 127.0.0.1, validates the Docker image/host, supplies Prisma a sanitized explicit database URL, and applies all 44 migrations. Synthetic seed rows use `session_replication_role=replica` to bypass historical transition triggers while creating coherent prior evidence; all correction operations and correction-time guards execute with triggers enabled. Persisted DB assertions passed for: quantity 2?3 (sale 200?300, stock 8?7, known cost 800?700, correction issue cost 100, commission 10?15, current schedule 270, historical payment 30 and original allocation unchanged); successive 3?4 correction (stock 7?6, cost 700?600, cumulative commission 20 with one new adjustment); exact idempotent replay; changed-payload replay rejection; price-only change (no new movement or commission adjustment); insufficient-stock rejection (no correction row); and injected commission-adjustment failure (sale/item/stock/cost/movement/schedule/correction fully rolled back). No operational database was accessed.

Verification also passed TypeScript, targeted ESLint, JavaScript syntax validation, Sale Correction domain tests (6/6), and `git diff --check`. No authenticated browser run was performed for the new quantity UI or Correction History.

Remaining: verified quantity decreases with source movement and original cost restoration; product/brand replacement, item addition/removal; salesman and commission reductions/paid overpayment credits; complete impact/history UI and authenticated browser evidence; the broader stale/concurrency/authorization/rollback matrix; and both persistent screenshot archive requirements. Exact next step: implement the explicitly confirmed quantity-decrease path by selecting only still-restorable outbound correction/original issue movements, allocating their original movementCost cumulatively, and applying corresponding commission reduction only when original/current per-unit entitlement provenance is fully established; otherwise retain a precise block and continue with independently safe replacement/add/remove work.
## Functional milestone B — verified quantity decreases — 2026-12-09

Implemented the verified original-recording-error quantity decrease path. The UI requires an explicit confirmation that the sale quantity was entered incorrectly and warns that physical returns/exchanges belong in Product Returns. Review refuses decreases without confirmation, missing or mismatched commission provenance, commission entitlement that cannot be explained by a single known per-unit basis, or insufficient unrestored outbound movement evidence. For stock-deducted lines, the planner selects the latest outbound evidence first, accounts for already-restored quantities, allocates the exact remaining original movement cost, and retains UNKNOWN cost semantics when the source cost is unresolved. Deferred lines do not fabricate inventory changes.

Apply posts source-linked `SALE_CORRECTION` inbound movements and inventory cost-pool updates under inventory locks; appends an immutable lower SALES commission entitlement; reverses only automatic settlement assumptions when applicable; and records an employee CREDIT allocation across the affected and eligible future unpaid days when actual past commission payment creates overpayment. Actual employee payments, customer payments, customer allocations, source movements, and commission sources remain unchanged. Credit payment IDs are included in ADMIN correction audit history.

Disposable loopback PostgreSQL 16 passed the expanded integration harness after applying all 44 migrations. Persisted checks covered the confirmed decrease 4→3 (stock 6→7, known cost 600→700, movement linked to the latest correction issue for cost 100, entitlement 20→15), unchanged actual commission payment 40 and customer payment/allocation 30, a single employee credit with -5/+5 day allocations, and credit reference in audit history. Existing increase/successive increase, price-only no-movement, exact replay, changed payload rejection, insufficient stock, and injected commission persistence failure/full rollback also passed. A fixture payment/allocation had to be seeded atomically to satisfy the deferred commission reconciliation guard. A source ordering mistake was caught by integration: nullable correction sequence did not provide reliable ordering, so source movement ordering now uses posting order descending (and ID tie-break). TypeScript, targeted ESLint, and JavaScript syntax checks passed. No authenticated browser run was performed.

Product/brand replacement, addition/removal, cross-salesperson commission attribution, and broader concurrency/authorization/browser verification remain open. The current correction API still requires every effective item to map to its existing SaleItem and product/brand identity; the UI does not enable product or brand replacement. Next step: build a complete effective-line reconciliation plan supporting replacement/add/remove only after both inventory and commission source consequences can be represented atomically, with multi-employee and multi-product lock ordering.

## Replacement acceptance and Edit Sale controls - 2026-12-09

The approved Docker Desktop context was available through elevated execution permission. No Docker context/config was changed. The existing harness verified the Docker image and 127.0.0.1 port binding, created random disposable PostgreSQL 16 instances, used sanitized child environments, and applied all 44 migrations; no operational Neon or configured operational database was accessed.

Persisted correction integration now passes for the established idempotency, quantity increase/decrease, price-only, added-line and removed-line paths plus: different-product replacement; same-product/different-brand replacement; replacement of a previously added effective line; replacement after successive quantity corrections while actual employee commission payment and customer payment/allocation exist; invalid brand ownership; insufficient replacement stock; corrected total below posted receipts; and injected commission adjustment failure after replacement inventory stages, with the entire transaction including stock/cost, item states, schedule, movements and correction row rolled back. The run also retains the prior sufficient-stock rejection and generic commission rollback assertions. All assertions were against persisted rows in disposable PostgreSQL 16. The migration foundation remained 44; no schema/migration change was needed.

Edit Sale now uses shared AppSearchSelect catalogue search for product and brand/variant, supports adding omitted lines and marking incorrectly recorded lines for removal, supports quantity and selling-price changes, requires recording-error confirmation for product/brand, quantity, add or removal changes, and shows authoritative current/corrected item lists and remaining installment rows before apply. The server remains the source of catalogue, stock, cost, commission, receipt and schedule calculations. Correction History now reads stored schedule revision data and replacement pairs, including product/brand labels. The ADMIN-only history behavior is preserved.

Safety follow-up: ordinary Sale metadata update now rejects a changed salesperson because it cannot reconcile commission entitlement. The existing salesperson field is disabled with an explanation. A complete transactional salesman correction workflow is still outstanding; it must preserve original sources/payments and create corrected entitlement/forward credits before re-enabling assignment.

Validation: fresh migration 1-to-44 disposable integration passed with all listed correction assertions; TypeScript, targeted ESLint, the Sale Correction domain suite (6/6) and git diff validation passed. Browser verification, salesman financial correction, multi-movement/unknown-cost edge matrix, concurrency/stale review matrix, broader workflow regressions, fresh production build/browser acceptance, and both screenshot archives remain unexecuted. The intermittent scrolling defect remains unresolved. No reset, stash, discard, commit, push, deployment, or operational data access occurred.

## Sale correction continuation checkpoint - 2026-12-09

The transactional salesman correction milestone is implemented and persisted acceptance passed on loopback disposable PostgreSQL 16 with all 45 additive migrations. The new migration adds commission-source history; the existing commission adjustment, assumed-settlement reversal, actual payment, and forward-credit mechanisms remain authoritative. Combined salesperson plus product replacement, quantity/price and installment schedule cases passed, including actual payment, partial payment, successive employee changes, stale commission review, and injected rollback. See `docs/sale-correction-progress.md` for exact scope and results.

Next required work: build authenticated development and fresh production browser acceptance specifically for financial correction and restricted Correction History; complete multi-movement costing and concurrency/lifecycle/workflow regression; close the client-feedback archive gaps; create the >=35 authenticated screenshot archive with indexes and checksums; then consolidate results. The intermittent scrolling defect remains unresolved. No operational DB, deploy, commit, push, reset, stash, or discard was used.
Authenticated browser regression update - 2026-12-09: the isolated `--sale-metadata-review` run now migrates a fresh loopback PostgreSQL 16 database through all 45 current migrations. The historical fixture still separately verifies its intended 31-to-42 path. Authenticated metadata correction and mobile edit layout passed (2 passed, 2 duplicate-project skips). Initial failure revealed the runner was applying only 42 migrations and the page failed on its current schema; the runner now selects fresh current migrations for this scenario. This is not financial-correction browser acceptance. Financial correction browser coverage, production browser, full browser matrix, and archives remain open.
Financial Sale Correction browser acceptance update - 2026-12-09: the authenticated isolated browser harness now seeds a synthetic commission source and exercises the actual ADMIN Edit Sale correction flow. ADMIN selected a corrected employee, reviewed the server-calculated attribution/commission impact, posted the transaction, and opened the collapsed Correction History from the Sales details dialog. STAFF authenticated and could not access the correction controls. The wrapper verified persisted Sale.salesEmployeeId, immutable source count/history, corrected employee entitlement, and correction record in disposable PostgreSQL 16 through migration 45. Playwright result: 4 passed, 4 intentional project-specific skips. Earlier failures were stale/incorrect test navigation locators; the final run passed. This is a focused salesperson UI scenario only. See `docs/sale-correction-acceptance-matrix.md` for the full remaining gap list.
## Focused browser and concurrency acceptance - 2026-12-09

The latest authenticated financial correction UI acceptance passed in Next.js development mode and in production mode after a fresh 53-route build. Each Playwright run reported 4 passed and 4 intentional project-specific skips. ADMIN corrected the salesperson through Edit Sale, reviewed the server-generated commission impact, posted the transaction and expanded immutable Correction History in the Sales details dialog. STAFF authenticated but had no Financial Sale Correction controls. SQL assertions against disposable PostgreSQL 16 verified Sale.salesEmployeeId, preserved original plus corrected commission sources, the corrected 10.00 entitlement, and the correction row. Both modes applied all 45 migrations.

A persisted concurrency case now posts two previously reviewed salesperson corrections concurrently. Exactly one committed; the competing stale correction was rejected, and persisted evidence showed one correction, two sources and one adjustment. The complete correction integration rerun passed through all 45 migrations with the earlier payment, credit, assumed settlement, successive employee, quantity/price/schedule, replacement, brand replacement, add/remove, idempotency, overpayment, insufficient-stock and rollback cases. The future commission fixture was retained because its seeded future day is required to verify employee credit allocation.

The authenticated extended 60-transition navigation/scroll test passed on desktop; mobile project skipped. The intermittent scrolling problem did not reproduce and remains unresolved. Remaining gaps include concurrent collection/stock/settlement/payment/lifecycle races; detailed multi-movement and unknown-cost edge cases; equal-to-received/terminal/inconsistent-baseline protections; broad lifecycle/workflow regression; mobile/light/dark financial correction coverage; STAFF direct-action/history request checks; both archives and the Client Feedback lookup/installment evidence gaps. See `docs/sale-correction-acceptance-matrix.md`.
## Existing-customer and installment evidence completion - 2026-12-09

Authenticated New Sale browser acceptance passed on desktop and mobile using fresh disposable PostgreSQL 16 through migration 45. The mobile STAFF flow searched an existing synthetic customer by NIC, phone, address and bill; selected the record; and verified identity autofill while bill, area and guarantor values remained independent. Screenshots document matching results and selected autofill. The first run found an old browser assertion searching bill `9968` although the scenario created `9191`/`9192`; the test now searches the actual fixture bill, and the rerun passed (2 passed, 4 project-specific skips).

The authenticated Sales details browser flow now captures and verifies Installment Information's default collapsed state and expanded schedule. Added those two screenshots and the customer lookup/autofill screenshots to `.accepted-evidence-backup/client-feedback-refinements.zip`; it now contains 269 PNGs and an updated `INDEX.md`. SHA-256: `85639C59DF4C3FB864EF3F74F56D3C557F3A00ECC3F62C58CFEC388DF716ABFA`. Preserved an independently recoverable exact copy of the original 265-screenshot archive at `.accepted-evidence-backup/client-feedback-refinements-original-265.zip`; SHA-256: `2EB971374C0C13DD587287EAA7500F750923D9A2E8594D21E154DB3F265743E6`.

Final current-tree Prisma validation/generation, TypeScript, targeted ESLint (clean), JS syntax, safety tests, domain tests and diff check passed. Client Feedback's reported lookup and installment-information archive gaps are now addressed. Financial Sale Correction still lacks the >=35-image archive and complete broad acceptance matrix; see the acceptance matrix for remaining cases.
## Exact-receipt lifecycle and financial safeguards - 2026-12-09

The migration-45 persisted Sale Correction integration now includes exact-total-received transition coverage. A corrected sale with LKR 200 received against LKR 200 total was posted as `PAID`, with zero current installments, payment and allocation retained, updated salesperson and both commission sources preserved. A later correction against that `PAID` sale was rejected. `CANCELLED` and `WRITTEN_OFF` fixture sales were also rejected without correction history, and a line-total mismatch in the historical baseline was rejected before writes. Assertions checked persisted status, amounts, schedule count, source count and correction count. The full focused correction integration passed after these additions.

The latest remaining statuses and archived evidence are summarized in `docs/sale-correction-acceptance-matrix.md`. Broad concurrency (collections/stock/commission settlement and actual payment), detailed cost provenance, cross-workflow regression, direct STAFF action/history requests, full multi-theme/mobile correction acceptance and the >=35 screenshot Sale Correction archive remain unverified.
Archive index reconciliation - 2026-12-09: corrected the original index summary so it reports 269 total screenshots and states that the two documented lookup/installment evidence gaps are covered. Final updated archive SHA-256 is `35F7A9CE7E4A357EC5B5976E4F21A1C1F1A69A5527017CA411E2B0C7B6415B44`; this supersedes the interim checksum recorded above before the index text was reconciled. The independently preserved 265-image original remains SHA-256 `2EB971374C0C13DD587287EAA7500F750923D9A2E8594D21E154DB3F265743E6`.
Persisted acceptance update - 2026-12-09: the full migration-45 Sale Correction integration suite passed on isolated loopback PostgreSQL 16, including exact-receipt transition to PAID, later PAID rejection, CANCELLED/WRITTEN_OFF protections, inconsistent historical line rejection, transaction rollback, concurrent competing correction, employee commission states, quantity/price/schedule correction, replacement, stock/overpayment guards, and replay protection. A supplemental distinct-cost multi-movement fixture was attempted but rejected as invalid/inconclusive because its synthetic historical movement evidence did not fully reconcile; it has been removed from the test harness and is not counted as passing evidence. Distinct-cost multi-movement costing, unknown/deferred inventory, excessive/missing restoration evidence, cross-operation races, broad workflow regression, full mobile/theme correction UI, direct STAFF authorization and the >=35-image Sale Correction archive remain unverified. See docs/sale-correction-acceptance-matrix.md.

## Final acceptance closure — 2026-12-09

**Financial Sale Correction and the accepted Client Feedback refinements are COMPLETE.** This closure supersedes all preceding unchecked checklist items and interim “remaining” statements in this historical continuation. The authoritative financial matrix is `docs/sale-correction-acceptance-matrix.md`; management and chronological evidence are in `docs/sale-correction-management.md` and `docs/sale-correction-progress.md`. Client Feedback customer lookup/autofill, Collection Area, ordinary Sale metadata, collapsed/expanded installments, multiple-payment collection behavior and customer financial summary have current implementation/browser evidence; the preserved Client Feedback archive contains 269 PNGs.

The Sale Correction archive contains 69 indexed captures and passed path/count/integrity/SHA checks. Migration-45 persisted acceptance, production/development browser suites, current-migration workflow regression, financial rollback/concurrency, exports, domain/safety/static checks are closed as detailed in the matrix. The intermittent scroll defect is unresolved and handed off to Application Stability with diagnostic instructions retained; it did not block this phase. Optional visual refinements are deferred to application-wide UI/UX. No mandatory blocker remains.
