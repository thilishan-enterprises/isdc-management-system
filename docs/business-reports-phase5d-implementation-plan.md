# Business Reports Phase 5D implementation plan

## Authorization boundary

Historical status: this plan was proposal-only before owner approval. The owner authorized Phase 5D implementation on 2026-12-16. Implementation proceeds category-by-category; Phase 5C remains accepted. Use only disposable PostgreSQL and synthetic fixtures for database tests. No operational database is authorized.

## Recommended design

Extend the existing Reports route and service rather than introduce new report infrastructure:

- Extend `src/lib/business-report-policy.ts` with three typed categories, their allowed filters/groupings, validation, pagination and date-basis rules. Keep invalid category/group rejection and the existing 366-day cap for activity reports unless synthetic performance evidence and owner approval support a different maximum.
- Extend `src/lib/business-reports.ts` with fixed parameterized SQL/query functions and narrow DTOs. For each output, document the source grain and preaggregate fact sets independently before joining. Use repeatable-read/read-only snapshots for financially related totals/details/export; return decimal strings without binary floating point.
- Extend `src/app/(app)/reports/page.tsx` category labels, filters, tables, summary cards, empty/loading/error states and accessible drill-down. Reuse `PageWorkspace`, `DirectoryContent`, `DataTable`, and common report controls; keep mobile table scrolling/filters usable and do not change unrelated Dashboard or operational pages.
- Extend `src/app/(app)/reports/export/route.ts` through the same report registry and calculations. Reuse `business-report-csv.ts`; preserve ADMIN authorization, private/no-store, stable UTF-8 CSV, formula safety, exact totals and the 10,000-row hard cap. Reject excess rows, never silently truncate.
- Avoid a second commission balance implementation: reuse or parity-test against `commissionBalances()`. Use established collection/date helpers and existing inventory/vehicle lifecycle helpers only where their exact definitions match the reporting contract.

## Sequence and approval gates

### 1. Lock detailed definitions and fixtures

Review `business-reports-phase5d-metric-dictionary.md` with the owner. Resolve whether any unsupported historical salesperson contract-value total is required; current discovery does not support it. Freeze query grain, date basis, lifecycle, historical label fallback and empty/unknown behavior before writing queries.

### 2. Employee & Commission

Implement separate result sections for collection performance, immutable commission source/adjustment evidence, collection commission, driver-day earning, confirmed cash, assumed/reversed settlement and current unsettled balance. Keep earning-day, payment-day, and posted-at filters explicitly distinct. Retain former employees by id and label names as current when no snapshot exists. Do not show compensation details to STAFF or reprice older records.

For SALES earnings, use one canonical aggregation only: original `EmployeeCommissionSource.amount` plus all signed `EmployeeCommissionAdjustment.difference`, grouped by employee/businessDate, as `commissionBalances()` does. Show revision `amount` as the resulting effective source snapshot in event detail, not as an additional additive amount. In the detail path, order each source chain by revision and identify discontinuities; the existing helper does not validate chains, so display its total with a warning rather than create an alternate earnings result. Reuse `commissionBalances()` for earned/unpaid/allocated totals and compare every synthetic fixture independently against expected arithmetic. Include the E5D-03 fixture: source S-A for employee A 10.00, revisions +4.00 and -2.00; source S-B for A 6.00 with transfer revision -6.00; new source S-B2 for employee B 6.00. Expected earned A=12.00, B=6.00, combined=18.00. Add manual allocations A=3.00, B=2.00; expected balances A=(earned 12, paid 3, unpaid 9), B=(6,2,4), and assert equality with `commissionBalances()`.

For settlement, payment/allocation event rows are the historical ledger view; current `EmployeeCommissionDayPolicy.state` is a separate present-time snapshot. Do not derive historical state from the current row. Show MANUAL, AUTOMATIC, REVERSE_ASSUMPTION and CREDIT separately; if an as-of state cannot be reconstructed from complete persisted events, render “historical policy state unavailable.”

### 3. Inventory

Implement a current stock/coverage snapshot and a distinct historical movement view. Treat Product and ProductBrand as mutually exclusive stock-pool levels as existing `stockItems()` does. Show unknown initialized/cost status. Preserve movement type, direction, snapshot labels, optional business date and posting order. Only show stored known movement costs with coverage; do not add a margin, profit, valuation-as-of-history, or net COGS claim without further evidence.

Movement `quantity` remains a positive magnitude; calculate signed stock effect only from direction (+ for IN, - for OUT). Keep `movementCost` as its persisted nonnegative magnitude and apply direction only when explaining pool-cost movement. `SALE_CORRECTION` OUT is an added issue; IN is a linked restoration. **Owner-approved REVERSAL policy:** treat it as a standalone directional movement; do not assume cancellation, reversal, or compensation for a particular original movement. Preserve available source references as evidence only, without inferring linkage. Keep the type distinct and disclose in report descriptions and detail views that no original-movement relationship is established. Fixtures must assert both permitted REVERSAL directions, signed quantity effects, preserved references and no cancellation/netting claims, alongside STOCK_IN, SALE_ISSUE, both SALE_CORRECTION directions, and unknown cost; never coalesce unknown cost to zero.

### 4. Vehicle & Expense

Implement one source-keyed expense detail from direct vehicle expense, maintenance cost, individual collection expense and one shared-batch expense. Preaggregate before vehicle/employee joins. Show expense type, source, lifecycle evidence, date basis and vehicle attribution completeness. Add vehicle-day activity as a distinct non-cost section and current maintenance due state as a timestamped snapshot. Keep driver earnings on employee/day, not vehicle.

Count each maintenance row as an event regardless of cost. Present positive known cost, explicit zero, and null/unknown counts independently. In the union detail, null maintenance cost must remain a null amount with UNKNOWN cost status; include it in event count but exclude it from the known numeric expense subtotal. Assert that a synthetic known 500.00 cost plus explicit zero plus unknown yields 3 maintenance events, 2 known-cost events, 1 unknown, and known subtotal 500.00—not 500.00 plus an invented zero-cost record.

### 5. Integration, UI and exports

For each category, reconcile cards, table and CSV from one validated filter set and one read-only report snapshot. Verify exact group totals, row count and report metadata. Then conduct ADMIN/STAFF authorization, accessibility, responsive, touch, empty/error, filter and CSV tests. Only after all local gates pass should the owner review Phase 5D acceptance; Phase 5E or other work remains out of scope unless separately authorized.

## Test and fixture plan

Use disposable PostgreSQL 18.7 with a fresh synthetic-only database/unique port. Never load an operational URL or reuse client records. Reuse existing report harness conventions and add focused synthetic fixtures/assertions:

### Domain integration

- Commission: employees active/former; overlapping employment intervals; current-vs-historical labels; posted and voided collection payments; MANUAL with actualDay and legacy missing actualDay; split allocations; AUTOMATIC/ASSUMED, REVIEWED, UNPAID, REVERSED; REVERSE_ASSUMPTION; CREDIT transfer; null source amount/prior amount; collection batch with multiple payments; rate/settings version snapshots; sale correction add, decrease, transfer and revisions. Assert source S-A/S-B expected 12/0 for employee A plus new source 6 for B; total earned A=12, B=6 and combined=18, then independently expected allocated balances 12/3/9 and 6/2/4; compare directly to `commissionBalances()`. Assert revisions are not double counted, no repricing, no duplicate collection commission, confirmed cash separated from assumptions, and unresolved chains/source amounts remain visible.
- Inventory: unbranded product and variants; parent/child exclusivity; active/inactive product/brand; initialized and uninitialized quantity including known zero; thresholds; known and unknown cost; all production-emitted movement types/directions; synthetic REVERSAL IN/OUT records clearly marked as schema-level fixtures because no current writer exists; null businessDate; corrections and linked return dispositions including received-but-not-restocked, non-restockable, restored and null restoration cost. Assert signed quantity `+IN/-OUT`, expected fixture net quantity, positive stored cost magnitudes, direction-dependent pool-cost changes, and unknown cost as null. Verify REVERSAL remains a separate row with any reference retained as evidence, and no cancellation/netting claim appears in descriptions or details.
- Vehicle/expense: direct FUEL/OTHER/GENERAL; positive, explicit-zero and unknown maintenance; current and historical schedule; individual payment expense on POSTED and VOIDED payment; shared expense on a batch with several payments; batch with no vehicle attribution; attribution version changes; multiple source links for one vehicle-day; removed/reactivated association; employee attached to two vehicles on one day. Assert each expense source id once, null maintenance remains null in combined detail, event counts include it, known totals exclude it, and driver earnings are not multiplied by vehicle.

### Security, export and performance

- ADMIN access to page/data/export and STAFF denial/redirect at every endpoint; inactive/expired session rejection; navigation visibility is not the security boundary.
- Filter validation: category/group allowlists, ids, status/type, ISO dates, Colombo-day edges, leap/month/year and Monday week start per existing convention, 366-day cap, invalid/oversized text and stable ordering.
- CSV: source detail equals report totals under same filters; exact decimal text; formula/control-character injection; Unicode; empty headings; private/no-store; maximum exactly 10,000 accepted and 10,001 rejected with no truncation; no NIC/contact/notes fields.
- Read-only guarantee: `transaction_read_only`, no writes, before/after synthetic source fingerprints unchanged; concurrent new posting semantics and repeatable-read consistency for page totals/detail/export.
- Performance: synthetic distributions with up to and beyond 10,000 result rows; all-employee and selected-employee query plans; known vs unknown inventory; all-fleet and selected-vehicle expenses; movement period filters on businessDate and createdAt; no N+1 loops; bounded page size and export; record `EXPLAIN (ANALYZE, BUFFERS)` and latency. No index or migration without a separately reviewed and approved requirement.
- Browser/UI: authenticated synthetic ADMIN and STAFF; desktop and 360/390/430 px real touch; filter changes, paginated detail, horizontal table scroll inside workspace, keyboard/accessibility labels, empty/loading/error/permission states and CSV download. No operational business writes.

## Complexity and dependencies

| Category | Relative complexity | Main risk/dependency |
|---|---|---|
| Employee & Commission | High | Multiple earnings grains, signed revisions, nullable legacy source amounts, three date bases, assumed settlement vs cash, and no historical employee label snapshot. Must parity-check `commissionBalances()`. |
| Inventory | Medium-high | Product/variant pool exclusivity, incomplete initialization/cost, movement type semantics, optional event businessDate, and return/correction lineage. Keep valuation current-only. |
| Vehicle & Expense | Medium-high | Four expense source grains/date bases, shared batch not allocated, voided-payment expense retention, unknown maintenance cost, and vehicle-day relationships that are not trips. |

Dependencies: owner acceptance of the metric dictionary; available synthetic PostgreSQL 18.7 tooling; existing Phase 5C service/tests; no schema work assumed. No index change, migration 49, Production/Development access, scheduler, external reporting service, staff reporting permission, Excel/PDF, profit metric, or operational write is in the proposal.

No REVERSAL source-cancellation policy is required for the approved first release: report it as a standalone directional movement and preserve any reference without inferring its meaning. A future request to assert that a REVERSAL cancels a particular movement would require an existing proven domain relationship or separate owner-approved schema/policy work. Commission adjustment chain continuity remains unvalidated by `commissionBalances()`; the proposed report retains its canonical balance and adds a diagnostic, with suppression of anomalous totals requiring a separate owner decision.

## Release gates after implementation is authorized

1. Exact metric, source and date definitions approved; unsupported measures remain omitted.
2. Targeted domain and all three category integration tests pass against disposable synthetic data.
3. ADMIN/STAFF authorization, read-only database behavior, CSV cap and privacy checks pass.
4. Query plans and timing are recorded at the proposed 10,000-row limit and greater matching cardinality; no N+1 or unbounded export.
5. TypeScript, targeted ESLint, production build, existing Phase 5C regression tests and git diff checks pass.
6. Authenticated desktop/mobile touch review at 360, 390 and 430 px; evidence archive indexed and synthetic-only.
7. Update progress with actual results and blockers; stop for a separate Phase 5D acceptance/release decision. No operational database or deployment follows automatically.
