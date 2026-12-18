# Sale Field Ownership and Propagation Matrix

This matrix describes the current Prisma model and application behavior. “Current profile” means the linked `Customer`, `Product`/`ProductBrand`, or `Employee` record. “Transaction snapshot” means data captured on `SaleCustomerSnapshot` or `SaleItem` when the sale was recorded. Posted payments, allocation rows, commission sources, inventory movements, correction rows, and audit rows are historical evidence.

## Sale and customer fields

| Field | Source of truth | Editable from Sale? | Records and views affected | Propagation rule | Audit requirement |
|---|---|---|---|---|---|
| `Sale.id`, `createdAt` | Sale | No | Every relation and registration ordering | Immutable identity/time | Preserve registration evidence |
| `Sale.customerId` | Sale → Customer relation | No | Customers, Sales, Collections, reports | Preserve linked identity; no customer reassignment in metadata edit | A reassignment would require a separate reviewed workflow |
| Customer name, NIC, mobiles, address | Customer master for current profile; `SaleCustomerSnapshot` for recorded sale identity | Yes, with explicit choice | Customer directory, Sales directory, collection due directory and collection entry forms use current master; sale detail, payment history, employee sale history and sales CSV use sale snapshot | Sale-only changes this sale snapshot. Profile choice changes the linked Customer and current sale snapshot atomically. Other sale snapshots and posted receipt snapshots remain historical. Customer search in these directories covers current profile and linked historical snapshots. | Before/after Sale audit and Customer audit, actor/approver, correction reason, transaction/version guards |
| Customer area, guarantor | Customer master and sale snapshot | Yes, in sale metadata | Customer views use master; sale/collection historical details may use snapshot | Sale edit changes current sale snapshot only. Customer master edit propagates via Customer relationship; historical snapshots remain unchanged. | Sale metadata audit; Customer audit for master edits |
| Customer notes | Customer master | Not from Sale | Customer views and future customer operations | Edit in Customers module only | Customer audit |
| Sale notes | `Sale.notes` | Yes | Sale detail, sale exports where selected | Update current Sale only | Sale update audit; reason when consequential correction fields also change |
| Bill number | `Sale.billNumber` | ACTIVE only | Sales lookup, receipts, collections, reports, exports, payment references | Unique bill guard and normalized bill lock; PAID bill is immutable through ordinary edit | Before/after audit and mandatory correction reason |
| Sale date | `Sale.saleDate` plus business-date evidence on commission and inventory records | No | Sales date filters, exports, historical reports, commission and inventory business dates, collection eligibility | No propagation workflow exists. Editing only `Sale.saleDate` would make historical ledgers inconsistent. Requires separately reviewed historical reconciliation. | Must preserve original and corrected attribution, employment/driver validation and reports |
| Status / collection suspension | Sale lifecycle and restriction events | No | Sales, Collections, dashboard, reports | Derived/transitions owned by collection, cancellation, settlement, and correction workflows | Existing lifecycle event/correction evidence |

## Financial and schedule fields

| Field | Source of truth | Editable from Sale? | Records and views affected | Propagation rule | Audit requirement |
|---|---|---|---|---|---|
| `Sale.totalAmount` | Effective SaleItem lines, corrected through SaleCorrection | Not directly | Outstanding, status, collection eligibility, reports, exports, commissions, inventory | ACTIVE-only reviewed correction recomputes from lines, blocks below received amounts, updates commission/inventory and schedule evidence | SaleCorrection, ScheduleRevision, audit, inventory and commission adjustment evidence |
| `Sale.advancePayment` | Original Sale registration | No | Received/outstanding/status, dashboard, collections, reports, exports | No correction workflow; changing it requires immutable advance correction evidence and commission/report policy | Requires new audited correction design and likely migration |
| `SaleItem.productId`, brand, quantity, unit price, line total | SaleItem snapshot plus linked current Product/ProductBrand | ACTIVE-only reviewed correction | Sale values, stock movements, commission, schedule and exports | Correction service manages inventory and commission deltas; preserves original lines/movements; cannot treat a physical return as a recording correction | SaleCorrection plus movement, commission and schedule revision history |
| Sale discount/adjustment | Not a Sale field in current schema | No | Would affect total, taxes/discount reporting if introduced | No separate discount value exists; pricing adjustments are represented through corrected SaleItem prices | A new field would need an explicit accounting/reporting contract |
| Installment count, amount and due dates | Current Installment rows (`scheduleCurrent`) | ACTIVE-only reviewed correction for remaining schedule | Collection allocation, overdue/aging, Sales directory/export, dashboard | Retains old installments and allocations; creates new current rows for remaining outstanding. Requires schedule to reconcile exactly with authoritative outstanding. | Linked SaleScheduleRevision and SaleCorrection audit |
| `Payment.amount`, date, collector, method, expense | Posted Payment with batch commission evidence | No | Collection history, balances, allocation, collector commission, reports, exports | Posted receipt is preserved; no payment correction entity/version exists. Do not overwrite amount or allocation. | Requires new collection correction schema/workflow |
| `PaymentAllocation.amount` and installment link | Allocation rows | No direct edit | Installment status, overdue, outstanding, collection allocation reports | Preserve posted allocations; schedule revision preserves old allocations and adds new current installment rows | Existing schedule revision captures prior allocation evidence |
| Sale cancellation, refund, write-off, returns | Dedicated lifecycle records | No ordinary edit | Financial settlement, inventory, reports, collections eligibility | Use the corresponding workflow only | Immutable lifecycle/settlement/return evidence |

## Related master data and attribution

| Field | Source of truth | Editable from Sale? | Records and views affected | Propagation rule | Audit requirement |
|---|---|---|---|---|---|
| Product name, description, category, active state, catalogue price | Product master | No, edit in Products | New sale selection, catalogue, current inventory/product views; historic SaleItem name and movement snapshots remain | Linked current product displays can reflect master updates; transaction labels and financial lines retain recorded snapshot | Product history/audit per Products workflow; never rewrite SaleItem or movement snapshots |
| ProductBrand name/price/active state | ProductBrand + Brand master | No, edit in Products/Brands | Catalogue and current stock views; SaleItem/movement brand snapshots retain history | Current catalogue propagates through relation, transaction evidence stays captured | Product/brand audit and price change history |
| Product stock and cost pools | Product/ProductBrand plus InventoryMovement ledger | No | Inventory, availability, cost reports | Change only through inventory movement workflows; do not edit from Sale | Movement evidence and lock/stock guards |
| Salesperson relation | `Sale.salesEmployeeId` | ACTIVE only through financial correction | Sales directory, current employee links, commission review and exports | Correction reconciles entitlement and preserves existing commission sources/payments | SaleCorrection and commission adjustment/credit evidence |
| Employee name/contact/status | Employee master | No, edit in Employees | Current Employee views, selectors, current linked names; commission source/payment records retain employee IDs and captured financial attribution | Name changes display through relations where queried as current employee; historical commission owner/date/amount is unchanged | Employee profile audit/version policy |
| Collector relation | `Payment.collectedById` | No | Collection history, commission and reports | Keep original collector on posted payment; do not replace due to employee profile edits | Posted payment/audit evidence |
| Audit/correction/payment/commission IDs and timestamps | Respective immutable ledger rows | No | Every history/report/export | Append-only evidence | Preserve as recorded |

## Current propagation limitations

- Sales directory presents current linked Customer fields; it also supports search against historical snapshots. Sale detail, sales CSV, customer linked-sale matching, collection payment history/details and employee sale history prefer the sale-time snapshot. The collection due directory and individual/batch collection entry workflow present current linked Customer name/mobile while search matches current and historical values.
- A profile update from Edit Sale updates the Customer master and the current sale snapshot. Other sales snapshots remain unchanged; they are not rewritten as historical transactions.
- The collection amount correction, advance correction, and sale-date historical reconciliation workflows do not exist. They require separately approved correction designs; collection amount correction requires schema changes to preserve immutable receipt/allocation and commission history.
- Product and employee master edits should flow through linked master relations for current display. Captured SaleItem names, commission business dates, collector identity, inventory movements, and sale/customer snapshots remain historical evidence.

## Acceptance and verification boundary

This matrix is based on source/schema inspection. No configured database was queried and no browser scenario was performed for this document. End-to-end propagation still requires isolated fixture coverage for each intended “current master” view and historical snapshot view.

## Screen-level customer display matrix

| Screen/module | Data source | Updated Customer fields appear? | Historical snapshot preserved/displayed? | Evidence |
|---|---|---|---|---|
| Sales directory | Current `Customer`; search also includes linked snapshots | Yes, name/NIC/mobiles/address | Snapshots remain in transaction details and are searchable | Source inspection; sorting/search unit tests |
| Sale details and recent-sale dialog | `SaleCustomerSnapshot`, with Customer fallback for legacy sales | No, intentionally shows sale-time identity | Yes | Source inspection only |
| Edit Sale | Snapshot for displayed sale identity; explicit profile choice writes Customer master and current sale snapshot | Yes after profile choice | Other sale snapshots remain unchanged | Transaction/version/audit code inspection; no database integration test run |
| Customers directory, detail action and CSV exports | `Customer` master | Yes | Sale snapshots are not rewritten; linked-sale matching reports their recorded details | Source inspection |
| Collection due directory and individual/batch entry | Current `Customer` master; legacy fallback; search includes current and snapshot identity fields | Yes, current name/mobile | Snapshot retained for payment history | Source inspection and isolated precedence unit tests |
| Collection payment history, payment detail and receipt reference | `SaleCustomerSnapshot`, with Customer fallback for legacy sales | No, intentionally historical | Yes | Source inspection only |
| Dashboard recent posted collections | Current `Customer` master | Yes, current name | Snapshot remains available in collection history | Source inspection only |
| Business reports | Current `Customer` join for customer labels/search and current receivables grouping | Yes, current name | Financial evidence remains ledger-based; report customer labels are current | Source inspection only |
| Customer selection/autocomplete for new sales | `Customer` master | Yes, all current profile fields | Existing snapshots are not used to populate new sale details | Source inspection only |
| Sales and employee transaction CSV exports | Sale-time snapshot, with legacy Customer fallback | No, intentionally historical | Yes | Source inspection and existing export unit test |
| Collection batch history | Batch/payment/collector evidence; no customer fields in the batch summary | Not applicable | Payment rows are preserved; bill-linked details use payment history | Source inspection only |
