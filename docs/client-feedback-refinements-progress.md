# Client Feedback Refinements â€” Progress

## Current status

Implementation has started. The complete source brief is preserved in `docs/client-feedback-refinements-requirements.md`. No operational database, migration, deployment, cleanup, commit, or push operation has been performed.

The working tree contained extensive pre-existing uncommitted work before this task, including the Vehicle Management migration and implementation, collection expense attribution, Sales customer record verification, and shared UI/diagnostic changes. Those changes are preserved and must be treated as user work.

## Context recovered

- Read `AGENTS.md`, the shared UI standards, Vehicle Management docs, Vehicle final consistency requirements/progress, scroll lifecycle investigation, the Products/Sales client-meeting brief, and Employee Commission requirements/management docs.
- Read the installed Next.js 16.4.6 linking/navigation guide before editing UI code.
- Existing migration count is 39. The active pre-existing Vehicle migration is `20261207100000_vehicle_management`.
- The Vehicle final UI report confirms Vehicle fields use `AppDatePicker`, period routes use `AppMonthPicker`, and its latest desktop/mobile development browser coverage passed. No Vehicle UI modifications were needed in this continuation.
- The scroll lifecycle report explicitly leaves the issue unresolved. Prior browser coverage did not meet the requested 50-transition, 15â€“30-minute session; Docker was unavailable during that investigation. No claim of a fix is made.
- New Sale already has an authenticated, authoritative customer identity resolution dialog and profile approval workflow, but its current UI still gates product/financial entry on explicit Check Record verification. Customer search is currently based on entered form details. The requested early unified search and bounded live suggestions are not yet implemented.
- Collection Area is currently stored in existing customer/sale snapshot `area` fields; there is no dedicated lookup model. Searchable historical areas can be sourced from those fields. Atomic, normalized persistence for newly entered values has not yet been implemented.
- Edit Sale currently keeps financial/customer details read-only and edits existing limited metadata. Bill number, area and guarantor correction behavior still needs a safe audited design.
- Individual Collections currently uses a one-entry `INDIVIDUAL` command. The transaction creates a genuine `Payment` plus allocations and shared batch/commission evidence. It rejects duplicate sale IDs and currently permits exactly one entry for `INDIVIDUAL`; multiple dated/collector payments for one bill therefore require a deliberately extended command contract and transaction semantics.

## Changes in this continuation

- `src/app/(app)/collections/collection-form.tsx`
  - Moved the Individual Collection bill search ahead of collection date and collector controls.
  - Added a compact selected bill/customer/outstanding summary directly after selection.
  - Removed per-payment expense controls from the ordinary Batch Collection UI and force new batch draft entries to carry no individual expense values.
  - Moved Shared Batch Expenses below the payment-entry/draft workspace.
  - Preserved individual payment expense controls and existing shared expense form data.
- `src/app/(app)/sales/_components/recent-sales-table.tsx`
  - Made Installment Information a semantic disclosure, collapsed by default, with visible Show/Hide state. Schedule content and calculations are unchanged.

## Verification

Checks completed for this continuation:

- `tsc --noEmit`: passed.
- Targeted ESLint for the two changed UI files: passed.
- `git diff --check`: passed.
- Customer match and collection expense unit tests: 4/4 passed.
- Prisma schema validation: passed.
- Migration directories: 39; no migration was added.

Not run: authenticated browser/integration scenarios, PostgreSQL posting tests, the 50-transition extended scroll session, screenshot capture, and fresh production build. Browser testing must use a disposable PostgreSQL database only. The existing scroll report notes that a disposable PG16 browser attempt was blocked by unavailable Docker Desktop in that earlier run; re-check environment availability before attempting it.

## Open requirements and limitations

1. Implement unified Find Existing Customer before customer form completion; add bounded authenticated suggestions for name/NIC/mobile with exact normalized identifier priority, keyboard access, stale-response handling, and no auto-selection.
2. Support prior bill number and address in explicit customer resolution without copying bill-specific fields.
3. Replace New Sale Collection Area input with a shared searchable/creatable selector. Audit normalization/concurrency and persist a new area atomically with successful registration while retaining readable historical values.
4. Extend safe audited sale metadata editing for bill number, collection area, guarantor and notes with stale version checks and normalized uniqueness. Financial Sale Correction policies were superseded by the later explicit approval brief in `docs/sale-correction-requirements.md`; follow that brief and its dedicated progress record.
5. Extend collection command and posting to support multiple entries for one bill with per-entry actual date, collector, payment details, expense/vehicle/driver evidence, deterministic allocation order, atomic rollback and idempotency. Existing shared posting uses one collector/date/driver decision per command, so this must not be approximated by repeatedly submitting individual commands.
6. Finish moving Individual Collection into bill-first, selected summary, date, collector, amount, method, optional details, driver/vehicle, and review order. Add the Single/Multiple payment mode and persistent editable unsaved draft experience.
7. Preserve historical individual Batch expense records while ensuring ordinary new Batch commands contain no per-entry expenses. Add/adjust tests for the new UI contract and confirm existing shared expense reconciliation remains exact.
8. Run authenticated disposable-database scenarios, 50+ meaningful client transitions in an extended session, ADMIN/STAFF browser coverage, mobile/dark theme and screenshots. If not reproduced, document actual attempt and leave scroll investigation open.
9. Produce the requested `client-feedback-refinements.zip` with at least 45 settled authenticated screenshots plus `INDEX.md`, isolated Playwright outputs, and SHA-256.

## Exact continuation steps

1. Run targeted static checks and inspect the current diff for the edits above.
2. Continue with collection contract/service design (`src/lib/collections.ts`) and its existing integration harness before exposing Multiple Payments UI.
3. Implement the Sale metadata correction action with transaction locking, normalized bill uniqueness, audit reason, and version checking; inspect current correction model/version fields first.
4. Implement customer search and Collection Area selection by reusing existing authenticated server actions, shared `AppSearchSelect`, and existing profile-approval logic.
5. Add focused tests and the disposable PostgreSQL 16 integration/browser scenarios before claiming financial acceptance.
6. Update this file after each milestone with files, tests, unresolved decisions, and exact next actions.

## Financial policy boundary

The initial Client Feedback Refinements brief did not authorize financial Sale Correction. The client later explicitly approved six bounded financial correction policies; that approval supersedes this earlier boundary only for the listed operations. See `docs/sale-correction-requirements.md` and `docs/sale-correction-progress.md`. Terminal sales, customer reassignment, posted advances/payments, real returns, unsupported date corrections and other unapproved operations remain protected. Existing Collection posting behavior has not been intentionally changed; only the Batch form no longer supplies entry-level expense values through the ordinary UI.

## Subsequent Sale Correction schema milestone

The dedicated Sale Correction continuation added the additive migration `20261208100000_sale_correction_foundation`; the working tree now contains 40 migration directories (39 before this addition). It has not been applied to a database. See `docs/sale-correction-progress.md` for schema guard details, current schedule-reader updates, and verification limits.

## Consolidated continuation recovery — 2026-12-08

Recovered and preserved the full existing implementation tree. The actual migration directory count is 40. Docker CLI resolves the `default` context, but `docker info` returns access denied for `npipe:////./pipe/docker_engine`; no disposable database was started, no DATABASE_URL was used, and no operational database was accessed.

Added `docs/consolidated-client-refinements-continuation.md`, which indexes every numbered requirement in the Client Feedback and Sale Correction briefs, plus Vehicle consistency and cross-cutting verification. This checklist is a continuation tracker; items remain open until their implementation and acceptance evidence are confirmed.

The inherited partial financial review/apply UI had an undefined `reviewDraft` reference and did not retain the reviewed payload. `src/app/(app)/sales/_components/sale-edit-form.tsx` now retains the exact draft, displays the server review summary, uses the shared AppDatePicker for the first remaining due date, and applies only that reviewed draft. This remains explicitly a price/schedule-only partial workflow; product/quantity/inventory/commission corrections are not represented as available.

Current checks: TypeScript passed after the fix; ESLint passed for the edited file. Before the fix TypeScript identified the undefined reference. Focused sale correction, Vehicle management, and collection expense unit tests passed 12/12; Prisma validation passed. No database integration, browser, migration application, build, or screenshot verification has run in this recovery.

Next: run Prisma generation and database-safety checks; continue source audit and independently safe Client Feedback refinements. Recheck Docker only for isolated database work. Keep the scroll issue unresolved until extended authenticated reproduction evidence exists.

## Disposable database and browser verification — 2026-12-08

Docker Desktop access was approved for test execution. `node scripts/test-returns-browser.mjs --vehicle-review --application-only` passed the fresh full migration and Vehicle database integration against an isolated PostgreSQL 16 container, including concurrency and injected rollback scenarios. `node scripts/test-sales-settlement-upgrade.mjs` passed the isolated 13-to-14 migration historical upgrade fixture, preserving 49 records across 26 tables without fabricated evidence. A fresh production build passed and generated all 53 routes.

The first Vehicle production browser run exposed an obsolete Batch Collection test that expected an individual expense per payment. Updated `tests/e2e/vehicle-management.spec.ts` to assert that field is absent, that shared expense is below the entry workspace, and that gross payments reduce each bill balance in full. Rerun passed 9 tests (3 intentional mobile write skips). The tested Batch totals were LKR 1,000 gross, zero entry expense, LKR 100 shared expense, LKR 900 commission base, and LKR 90 commission; both customers' balances reduced by the gross LKR 500 payment each. Individual expense behavior remains covered separately.

The rerun used unique paths to preserve accepted evidence: `.accepted-evidence-backup/vehicle-final-ui-consistency/continuation-20261208/production` (89 authenticated PNG captures). Existing archives and Playwright outputs were not overwritten. Production diagnostics had no page errors or warnings; requests to absent `/users` and `/settings` sidebar routes still returned 404, as documented previously.

The new collection UI behavior now has database and browser evidence. Multiple payments against one bill, improved customer search, area selector, bill/guarantor metadata corrections, Sale Correction financial integration, extended scroll reproduction, and requested final archives remain open.

## Collection Area and current verification ? 2026-12-08

Added the searchable/creatable New Sale Collection Area selector and additive normalized registry. Registration upserts the chosen area in the same database transaction as the sale; unsuccessful drafts do not persist registry entries. The migration does not backfill historical text. The authenticated integration created "South route" as ADMIN, selected it as STAFF, and asserted one normalized registry row after both registrations. Desktop and mobile browser runs passed (2 tests; 4 project/role skips).

Verification also passed: all 41 migrations on disposable PostgreSQL 16; historical 39-to-40 and 40-to-41 fixtures; current production build (53 routes); TypeScript; Prisma validation/client generation; focused unit tests (13/13); database safety tests (14/14); and diff check. Targeted ESLint had two unused-import warnings in sale-correction-management.ts and no errors. Vehicle production browser acceptance remains 9 passed with 3 intentional mobile write skips; previous archives were preserved.

The scroll investigation remains unresolved. Unified customer search, multiple payments per bill, safe sale metadata correction, complete financial Sale Correction and its evidence archive, extended 50+ transition session, and the requested Client Feedback screenshot archive are not complete.

## Unified customer lookup ? 2026-12-08

New Sale now provides a prominent shared customer lookup before the customer fields. The authenticated, bounded search covers current name, NIC, primary/additional mobile, address, and previous bill number. Exact NIC/mobile matches rank first. Manually entering name, NIC, or either mobile field also shows debounced suggestions with stale-response protection. Results are bounded and expose only the name with masked NIC/mobile endings. Selection fills customer identity only; it preserves the new bill field and leaves collection area and guarantor blank. The selected customer still must pass the existing server-side Check Record and confirmation flow before products are enabled.

Production browser/build verification: fresh build passed (53 routes). Authenticated desktop/mobile registration passed (2 passed, 4 unrelated skips) against disposable PostgreSQL 16. The STAFF browser scenario selected by prior bill, verified the new bill remained empty, searched by NIC/mobile/address, selected a partial-name suggestion with Enter, and checked Change Customer cleared the identity. Fresh all-41-migration and historical fixtures passed again in the same run. TypeScript, targeted ESLint (no findings), and diff check passed. No operational database was accessed.

Remaining: multi-payment collection, safe sale metadata correction, complete financial Sale Correction integration and archive, extended scrolling session, and Client Feedback evidence archive.

## Financial Integrity Audit milestone ? 2026-12-08

Implemented `scripts/audit-financial-integrity.mjs` and `scripts/test-financial-integrity-audit.mjs`. The utility requires an explicit `FINANCIAL_AUDIT_DATABASE_URL`, the `--confirm-read-only` flag, and PostgreSQL confirmation of a READ ONLY transaction; it does not load dotenv or fall back to `DATABASE_URL`. Fourteen checks report ERROR, REVIEW, or lifecycle-contextual findings with no repair path. The audit report, exact secure PowerShell invocation, limitations, and migration impact review are in `docs/financial-integrity-audit.md`.

Acceptance passed against a random loopback-only disposable PostgreSQL 16 container. The test applied all 42 migrations, seeded synthetic rows, reproduced a direct bill-number edit and a direct sold-unit-price edit while preserving the old line total, detected the line arithmetic inconsistency, distinguished terminal over-receipts as REVIEW, asserted that the unaudited bill-number change has no reconstructable prior value, and verified PostgreSQL rejects writes in a READ ONLY transaction. The fixture remained unchanged by the audit. No operational Neon or configured DATABASE_URL was accessed.

Next implementation step: complete ordinary Sale metadata editing (bill number, Collection Area, guarantor and reason/version auditing) and keep customer profile snapshots distinct. Then continue the approved comprehensive Sale Correction workflow; the existing financial service still only supports price and schedule changes.

## Sale metadata correction follow-up ? 2026-12-08

Completed the existing Edit Sale metadata workflow for four-digit bill-number correction, Collection Area selection, and sale-time guarantor details. Bill/area/guarantor changes require a reason and write before/after audit evidence; profile data stays unchanged. Authenticated disposable PostgreSQL checks passed stale-state, duplicate, STAFF denial, concurrent bill uniqueness, and payment/allocation preservation. Desktop correction and mobile field reachability passed (2 tests, 2 project-specific skips), with a fresh production build and 42 migrations. Full financial correction and extended scroll acceptance remain incomplete.

## Extended client navigation and scroll regression ? 2026-12-08

Added a dedicated authenticated 60-transition client-side navigation test at 1440x600 across Employees, Sales, Products, Collections, and Vehicles. It records shell/table scroll-owner metrics and asserts scrollability plus reachability of route-specific lower content on every transition. Focused disposable production-browser run passed (1 desktop, 1 mobile project skip); screenshots and per-transition JSON are under `test-results/employees-navigation/production/`. The existing shorter client navigation test also passed in the broader Employee run. The intermittent issue did not reproduce; it remains unresolved and no root cause is claimed.

## Client Feedback screenshot archive ? 2026-12-08

Created `.accepted-evidence-backup/client-feedback-refinements.zip` from authenticated Collection/multi-payment, Vehicle shared-component, and Sale Metadata captures. It contains 265 PNGs and an `INDEX.md`; ZIP verification confirmed all 265 indexed screenshot paths exist. SHA-256: `2EB971374C0C13DD587287EAA7500F750923D9A2E8594D21E154DB3F265743E6`. The index explicitly records absent evidence for unified customer lookup and collapsed/expanded installment details; therefore archive existence does not complete the full Client Feedback acceptance matrix. Existing Vehicle archives were preserved.

Effective SaleItem read-path audit follow-up: cancellation editing, return-progress calculations, and Product detail historical-sale listing now exclude inactive items from the current sale quantity scope. This is a read-model consistency update only; existing historical cancellation/return evidence remains untouched. TypeScript and targeted ESLint passed across all modified readers, and the Sale Correction helper tests passed 6/6. No database/browser integration was run.
## Correction quantity increase milestone ? 2026-12-09

The Edit Sale ADMIN correction controls now allow quantity increases on existing lines. The posting path atomically adds weighted-average inventory issue evidence, incremental sales commission adjustment, effective item quantity, sale total and revised schedule while preserving customer payment/allocation evidence. Disposable PostgreSQL 16 acceptance passed successful and successive increases, exact and changed-payload replay behavior, price-only no-inventory behavior, insufficient-stock rejection, and injected commission-write rollback. Details and limitations are recorded in `docs/sale-correction-progress.md`. Product/brand replacement, reductions, salesman reconciliation, complete browser coverage and evidence archives remain open.
## Existing-customer and installment evidence completion - 2026-12-09

Authenticated New Sale browser acceptance passed on desktop and mobile using fresh disposable PostgreSQL 16 through migration 45. The mobile STAFF flow searched an existing synthetic customer by NIC, phone, address and bill; selected the record; and verified identity autofill while bill, area and guarantor values remained independent. Screenshots document matching results and selected autofill. The first run found an old browser assertion searching bill `9968` although the scenario created `9191`/`9192`; the test now searches the actual fixture bill, and the rerun passed (2 passed, 4 project-specific skips).

The authenticated Sales details browser flow now captures and verifies Installment Information's default collapsed state and expanded schedule. Added those two screenshots and the customer lookup/autofill screenshots to `.accepted-evidence-backup/client-feedback-refinements.zip`; it now contains 269 PNGs and an updated `INDEX.md`. SHA-256: `85639C59DF4C3FB864EF3F74F56D3C557F3A00ECC3F62C58CFEC388DF716ABFA`. Preserved an independently recoverable exact copy of the original 265-screenshot archive at `.accepted-evidence-backup/client-feedback-refinements-original-265.zip`; SHA-256: `2EB971374C0C13DD587287EAA7500F750923D9A2E8594D21E154DB3F265743E6`.

Final current-tree Prisma validation/generation, TypeScript, targeted ESLint (clean), JS syntax, safety tests, domain tests and diff check passed. Client Feedback's reported lookup and installment-information archive gaps are now addressed. Financial Sale Correction still lacks the >=35-image archive and complete broad acceptance matrix; see the acceptance matrix for remaining cases.
Archive index reconciliation - 2026-12-09: corrected the original index summary so it reports 269 total screenshots and states that the two documented lookup/installment evidence gaps are covered. Final updated archive SHA-256 is `35F7A9CE7E4A357EC5B5976E4F21A1C1F1A69A5527017CA411E2B0C7B6415B44`; this supersedes the interim checksum recorded above before the index text was reconciled. The independently preserved 265-image original remains SHA-256 `2EB971374C0C13DD587287EAA7500F750923D9A2E8594D21E154DB3F265743E6`.