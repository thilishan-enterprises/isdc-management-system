# Business Reports requirements

## Approved scope and policies

Owner approval recorded 2026-12-15. The first release contains seven categories. Phase 5C contains Business Overview, Sales, Collections, and Receivables & Installments, including approved CSV export capped at 10,000 matching rows. Phase 5D contains Employee & Commission, Inventory, and Vehicle & Expense. Excel/PDF, migration 49, STAFF reports, standalone P&L, and formal cash-flow reporting are not approved.

The authoritative decisions are in [discovery](business-reports-discovery.md) and [metric dictionary](business-reports-metric-dictionary.md). Current effective contract sale value is not cash received. Advances remain separate from posted installment receipts; legacy advance timing uses an explicitly disclosed available basis. Only executed refunds with actual execution evidence count as gross refund outflows. Shared batch expenses are counted once at batch source grain. Payment voids do not prove expense reversal. Current receivables use current parent obligations and posted receipts; aging uses only current schedules and valid posted allocations, per obligation, with due today not overdue. Current labels are identified where historical attribution is unavailable. Confirmed and assumed commission settlements remain separate. Unknown costs remain unknown.

## Access and data handling

Reports are ADMIN-only and require the current eligible session on every server request. The route uses `requireAdmin`, which rechecks account activity, employee eligibility, session version/expiry state, role and mandatory password-change restrictions. Reports use no client-side data endpoint or mutation action. STAFF has no reporting navigation and a direct request is denied by the server guard. DTOs omit NICs, phone numbers, credentials, and unrestricted audit payloads.

## Date, filtering and consistency

Activity dates are inclusive Asia/Colombo calendar dates. Timestamp facts use a lower bound at Colombo midnight and an exclusive upper bound after the selected end date. Current receivables are point-in-time and have no activity date filter. Activity ranges are limited to 366 calendar days. Reports use parameterized, allowlisted filters and stable pagination of 10, 25, 50, or 100 rows. A request uses one PostgreSQL repeatable-read transaction, set read-only before the report queries; independent page requests can observe later commits.

Monday begins a reporting week because no established report-week convention was found in the inspected repository. It is used by date presets only. Dashboard, Sales-directory and Collections operational metrics retain their existing separately documented scopes.

### Existing Dashboard / directory / Collections scopes

The Dashboard headline sales amount and advances sum ACTIVE parent Sales only; its displayed outstanding is `max(active total - advances - posted receipts, 0)` and includes active accounts regardless of collection suspension. Its separate Collections Due balance uses valid current schedules reconciled exactly to the parent outstanding, excludes suspended and cancellation-in-progress accounts from collectible total, and presents suspended debt separately. The Sales directory has its own selected-row/filtered aggregate context. Phase 5C's S01 is a sale-date cohort of current parent totals for ACTIVE, PAID and WRITTEN_OFF, with CANCELLED excluded; its R01 is the un-clamped current ACTIVE parent balance. These are intentionally distinct labels and scopes. Phase 5C does not alter existing operational totals.

## Phase 5C service contract

`src/lib/business-report-policy.ts` validates categories, date ranges, sale statuses, groupings, page sizes and bounded search. It rejects invalid dates, reversed or over-366-day ranges, unsupported groups/statuses, and category-inapplicable filters. `src/lib/business-reports.ts` executes only fixed parameterized SQL/CTEs and returns monetary values as decimal strings. Summary, chart and detail queries share a single read-only repeatable-read snapshot. Detail records are paginated; charts are bounded to ten categories and disclose that bound. No arbitrary client SQL or field names are accepted.

The Sales, Collection, and Receivable supporting tables use stable database keys and report-specific DTO columns. Report computation has no write path. CSV is exposed through an ADMIN-checked, private/no-store route; exports over 10,000 matching detail rows are rejected with the exact count and are never silently truncated. CSV uses stable headings, exact decimal values, formula-cell protection, and UTF-8 output.

## Known limitations and verification gates

Legacy `Sale.advancePayment` has no receipt timestamp; Phase 5C reports it by sale creation date and labels that basis. Executed refund totals are gross cash outflows by `paidAt`; separate recovery/reversal movements are not netted. Payment expenses have no independent void timestamp, so recorded expense values remain gross and void status alone does not reverse them. Shared batch expense comes from the one-per-batch commission snapshot; it is not distributed to a collector, bill, area, or method. SaleItem's stored product name is used; brand and employee/current customer-area fallbacks may be current labels and are disclosed. Historical closing balances are unsupported.

Phase 5C synthetic PostgreSQL, policy/CSV, database-target safety, authenticated development browser, loading/empty/error states, responsive touch, query-plan, optimized build, read-only audit, and exact migration-manifest checks are recorded in [the test report](business-reports-testing.md). Phase 5C is accepted on these local verification gates. Operational database migration checksum status was not checked. No operational database was accessed for these steps.
