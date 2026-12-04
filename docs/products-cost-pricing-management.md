# Products and Inventory costing

Each unbranded Product and each ProductBrand variant owns an independent stock and cost balance. A branded parent is excluded from variant costing. Its legacy balance stays visible for reconciliation.

## Prices and valuation

- **Latest buying price** comes from the last posted purchase receipt. The separately recorded **buying reference** represents a configured or declared price.
- **Selling price** is the current default quote. The agreed unit price and line total on a Sale stay unchanged by catalog edits. ADMINs receive an advisory warning for prices below cost.
- **Inventory cost** is stored as a two-decimal total. Moving weighted average is derived from that total and the on-hand quantity. Receipts are processed in ledger posting order, including receipts with earlier business dates.
- Money calculations use high-precision Decimal arithmetic with half-up rounding to cents when posting. Sales withdraw the proportional cost. Depleting the stock withdraws the entire remaining value.
- The immutable SALE_ISSUE movement stores the Sale Item's original allocated cost. A verified return restores a share of that exact snapshot. Cumulative rounding makes partial restorations reconcile to the original amount when the full quantity returns.

## Legacy stock

Migration leaves historical quantity, prices and evidence intact. Legacy inventory can continue to be sold. Unknown valuations prevent calculating gross profit and require reviewed initialization before receiving more purchased units. An ADMIN records the current quantity, declared cost, explanation, attestation and optional evidence reference through Product Details. An immutable inventory command and audit event preserve the decision. Initialization keeps quantity, selling price, and latest actual buying price unchanged.

A verified legacy return without an original cost still restores the physical stock. The pool becomes incompletely valued and retains its known subtotal. If a known subtotal already exists, the initialization amount represents the independently supported **missing total**, which is added to that subtotal. The workflow does not retroactively assign costs to historical Sale Items. Where the missing amount cannot be supported by evidence, leave the pool marked incomplete.

Positive corrections use a supported declared cost, the current known average, or an explicitly unknown basis. Negative corrections remove the proportional balance. An explicitly unknown correction does not establish a supplier purchase price.

## Control boundaries

ADMIN access protects costing commands, import previews, Product exports, and cost details. STAFF Sale Registration and Sale Details projections omit the cost fields and below-cost warning. Financial settlement and refund calculations have no dependency on inventory valuation.

Receipts, movements, price history and command audits commit together. The existing Product locks serialize changes to stock and valuation. Receipt and adjustment reviews include the item version and quantity. Inventory command keys protect retries. Deferred PostgreSQL constraints reconcile protected pool changes with same-transaction ledger or reviewed initialization evidence. Existing append-only guards protect the evidence.

Purchase and catalog unit prices use `Decimal(12,2)`. Inventory totals and movement evidence use `Decimal(24,2)`. The calculation engine uses 48 significant digits and half-up cent rounding. The UI derives the weighted average for display. The database checks cent allocation using integer division. It also validates that a costed return matches the original issue and previously restored quantities.

Product and stock receipt imports require the updated Excel templates. Receipt rows must supply buying price and may leave the new selling price blank to keep the current value.

## Migration

`20261203190000_add_inventory_costing` adds cost evidence while preserving the existing 31 migrations and prior records. Deploy the additive migration and regenerate Prisma Client before deploying an application build that uses the new fields. Historical profit reporting and automated revaluation are outside this release.

On a verified local development database, run:

```powershell
npm.cmd exec prisma -- migrate deploy --config prisma7.config.ts
npm.cmd exec prisma -- generate --config prisma7.config.ts
```

## Verification

Disposable PostgreSQL 16 tests applied the complete migration history and compared the 31-migration inventory and financial records with the same records after the upgrade. The seven frozen migration hashes matched. PostgreSQL authentication tests covered posting, stale reviews, failure rollback, replay, authorization, and restoration competing with stock adjustments.

The authenticated worked example established LKR 850,000.00 at 10 units, then LKR 1,325,000.00 at 15 units. A three-unit sale recorded LKR 265,000.00 of immutable cost and LKR 125,000.00 of original gross profit. A later posted, backdated receipt raised the inventory value to LKR 1,860,000.00. Two authorized returns restored LKR 88,333.33 and LKR 176,666.67, resulting in 23 units valued at LKR 2,125,000.00. Depletion reduced valuation to zero. Four more units at LKR 110,000.00 established LKR 440,000.00.

Production browser verification passed three Products cases and one separate Return evidence case. Development browser verification passed two Products cases. These runs covered ADMIN initialization, ADMIN and STAFF Sale Details, the twenty-entry receipt, and light and dark layouts at 320, 390, 768, 1024, and 1440 pixels. Authenticated STAFF response checks covered Sales, Product Returns, Customers, Collections, Dashboard, and Sales exports. Inventory actions and exports rejected STAFF access.

The broader authenticated Customers, Sales, cancellation, settlement, refund, and recovery suite passed and reported zero PostgreSQL query-overlap warnings. Collections passed its authenticated database checks and seven browser cases. All 135 unit tests and 14 database-safety tests passed, along with Prisma validation and generation, TypeScript, ESLint, and the production build. The existing Employees prerender warning remains tracked separately. `test-results/products-cost-pricing.zip` contains 113 verified PNGs and an index for the 31 requested workflows.
