# Products & Inventory Management

The owner accepted the core implementation subject to targeted safety verification and visual review. Development verification uses synthetic records in disposable PostgreSQL 16.

The ADMIN-only workspace supports unbranded products and independently stocked brand variants, optional categories, lifecycle controls, price history, low-stock alerts, individual and batch receipts, stock adjustments, and movement history. Excel imports use a signed preview, server-side revalidation and atomic confirmation. Committed imports are recorded in history. Inventory, price and movement views support XLSX and CSV export. STAFF retain their existing Sales and authorized Product Returns workflows.

Sales, Product Returns and inventory management share transaction-scoped advisory locks acquired in sorted product order. Stock-changing commands preserve reviewed balances, commit movements and audit evidence atomically, and reject stale stock reviews. Verified returns restore the original stock location, including inactive inventory, while its lifecycle state still prevents new sales. Sales retain their original item snapshots and negotiated prices.

There are 31 migrations. `20261203180000_add_inventory_movement_types` adds movement types and `20261203181000_add_products_inventory_management` adds optional categories, stock baselines and thresholds, lifecycle fields, immutable inventory commands and price history, and movement evidence. Existing quantities are captured as a baseline. Historical movements, sales and returns remain intact, including legacy stock on branded parent records.

Previously verified results include fresh installation and upgrade from the 29-migration baseline, 129 unit tests, 14 database safety tests, authenticated inventory and financial regression suites, and development and production browser checks. The existing visual review package contains 78 synthetic screenshots and an index at `test-results/products-inventory-management.zip`.

## Targeted safety verification

- PostgreSQL lock-gated authenticated tests verified both commit orderings for product, variant and brand deactivation against sale registration. Earlier sales kept their exact deduction and remained readable. Earlier deactivation rejected the sale before any customer, sale, installment, payment or issue movement committed.
- Authenticated restoration tests verified positive and negative adjustments, an inactive variant correction, an inactive product restoration followed by stale adjustment rejection, and duplicate restoration during concurrent correction. Ledger balances reconciled to physical stock and the database rejected attempts to alter posted movements. Financial records remained unchanged.
- Both import workflows rejected 39 synthetic workbook cases in total, including invalid format and structure, missing and duplicate headings, formulas, unsafe ZIP paths or expansion, macro and external-link parts, row and file limits, invalid quantities, conflicting identities, price precision and inactive targets. Catalogue, movements, stock and import command snapshots were identical before and after the browser tests.
- The brand-deactivation race exposed a raw PostgreSQL serialization conflict outside the existing Prisma P2034 retry classification. Sale registration now also retries P2010 backed by SQLSTATE 40001 within the same three-attempt limit. Isolation and locking are unchanged.
- All seven frozen migration hashes matched. This verification added no schema or migration changes and requires no additional Prisma Client regeneration.

Release follow-ups include owner visual approval, physical-device testing, and the existing `/employees` prerender warning. Refund Execution remains disabled by default. Deployment requires separate authorization.
