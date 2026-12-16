# Business Reports Phase 5C implementation record

## Acceptance status

Phase 5C implementation and verification are **accepted**. The isolated reporting, policy, CSV, safety, loading/empty/error, responsive browser, optimized build, and exact local migration-manifest checks pass. No operational migration checksum was queried. Phase 5D remains deferred pending separate owner approval. See the [acceptance evidence and commands](business-reports-testing.md).

## Implementation files

- `src/lib/business-report-policy.ts` and `src/lib/business-report-policy.test.ts`: four supported categories, validated filters, Colombo-date bounds, fixed groupings, 366-day maximum, and five aging-band boundaries. Receivables defaults to aging and supports customer/area alternate groups.
- `src/lib/business-reports.ts`: parameterized report SQL; repeatable-read, transaction-read-only snapshots; exact decimal serialization; current obligation and lifecycle calculations; page-bounded detail; and the enforced 10,000-row export ceiling with explicit over-limit rejection.
- `src/lib/business-report-csv.ts` and `src/lib/business-report-csv.test.ts`: stable category headings, CSV quoting, spreadsheet formula-cell safety, and exact monetary text.
- `src/app/(app)/reports/page.tsx`, `loading.tsx`, and `error.tsx`: ADMIN-only workspace with four implemented categories and three disabled Phase 5D category labels, filters, date presets, period/current-state distinctions, completeness notices, shared paginated table, CSV link, loading fallback and retry/reset error boundary. The form remounts by category so uncontrolled fields take their new category defaults. Date inputs use `defaultValue`.
- `src/app/(app)/reports/export/route.ts`: current-session ADMIN guard, validated filters, read-only report request, UTF-8 CSV attachment, private/no-store response, and explicit 400/403/413 behavior.
- `src/lib/navigation.ts`: ADMIN-only Reports navigation.
- `scripts/test-business-reports.mjs`: disposable PostgreSQL 18.7 integration, all local 48 migrations, synthetic financial history and 10,000-row scale fixtures, independently asserted totals, financial fingerprints, exact CSV cap, query plans, and the 14-check read-only audit.
- `scripts/test-business-reports-browser.mjs`: synthetic authenticated ADMIN/STAFF development browser and touch checks. Loading is delayed only in a temporary browser copy; an error boundary is verified by a temporary schema fault in the disposable database and the schema is restored in `finally`. It is run through the existing isolated session browser harness.
- `package.json`: focused policy, CSV, isolated integration, and aggregate Business Reports test commands.

No Prisma schema or migration SQL was changed. No migration 49 was added.

## Approved data behavior

| Report | Implemented basis |
| --- | --- |
| Business Overview | Period activity and current balances have separate labels. Current effective contract value uses ACTIVE, PAID and WRITTEN_OFF sales; CANCELLED is separate. Corrections are shown as dated movements. Executed refunds are gross cash outflows by actual `paidAt`; planned and initiated refunds are excluded. |
| Sales | Current parent contract value and effective product quantity; advances remain separate and use sale creation date when no receipt timestamp exists. Posted payments remain separate. Current outstanding is not presented as a historical closing balance. |
| Collections | POSTED receipts are by payment date. VOIDED payments remain distinct. Payment-entry expenses are retained regardless of a voided payment. Shared batch expense is counted once from its unique batch snapshot and omitted from an unallocatable bill search with a notice. |
| Receivables | Current ACTIVE parent balance and currently reconciled schedules with valid posted allocations. Aging is by unpaid installment obligation; due today is not overdue. Unsupported schedule balances remain in current parent outstanding and are disclosed outside aging. |

Historical/customer labels disclose current fallback when immutable bill attribution is unavailable. Stored product text is preferred; current brand fallback is identified. No historical commission is recalculated. No unsupported cost, profit, P&L, or cash-flow value is synthesized.

## Defects found and resolved

1. Disposable PostgreSQL exposed a product-group query referencing the wrong SQL identifier casing for `lineTotal`; it now uses the quoted physical column and the independent product total assertion passes.
2. The Receivables category navigation retained the previous category’s uncontrolled `groupBy` selection. A category-specific form key now remounts the form with the approved default aging selection. The real-touch browser regression verifies it.
3. Next 16 development logged a request-time random-value prerender warning for this authenticated live report page. Following the installed Next 16 `connection()` and `instant` route-segment guidance, the route now waits for the request and opts out of instant-navigation validation; the final browser run emitted no such warning.
4. The reported date-input warnings were corrected by using `defaultValue` for the editable GET form inputs. Authenticated browser checks found no controlled/uncontrolled React warning.

The initial browser test also had navigation races and an incorrect expectation; those were test synchronization issues, corrected before the passing final run. They did not require an application workaround.

## Verification result

Detailed gate-by-gate results, `EXPLAIN (ANALYZE, BUFFERS)` evidence, audit finding, screenshot archive digest, final command outputs, migration check limitation, and successful build are maintained in [business-reports-testing.md](business-reports-testing.md). The report also documents that no operational database or `.env` database URL was used.

## Deferred work and blockers

- Phase 5D categories: Employee & Commission, Inventory, Vehicle & Expense. Not implemented or started.
- Exact byte comparison: PASS. The unchanged manifest digest is `d7115aa7c4c0862ec765212582de572500cc7094987ac49f24017dd34ee2075a`; all 45 entries and three additional documented local migration hashes match. The two authorized final-line normalizations restore the pinned bytes. No operational migration ledger checksum was queried or reconciled.
- Optimized build: PASS. Existing Geist and Geist Mono fetched successfully; health-check route database errors during static generation were expected against the explicit unreachable loopback URL.
- Query-plan scale note: existing Sales date filters use a sequential scan and sort because Sale has no `saleDate` index. The synthetic plan processed 10,007 matching rows in about 7 ms; current obligation aggregation processed 10,002 active bills/10,007 installments in about 23 ms. These measurements did not justify an unapproved index or migration. Reassess with a representative larger production-shaped synthetic fixture if scale evidence warrants a separate proposal.

Do not commit, push, deploy, access operational databases, generate a replacement byte manifest, edit historical migration files, or begin Phase 5D without completing the stated approval gates.
