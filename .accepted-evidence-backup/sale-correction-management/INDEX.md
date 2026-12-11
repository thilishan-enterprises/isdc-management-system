# Financial Sale Correction authenticated browser evidence

Captured from approved loopback-only disposable PostgreSQL 16 browser fixtures. These 69 PNG files are actual Playwright captures from the development server and a fresh production server; both environments are listed separately. Each environment includes the posted replacement and quantity correction; production also records overpayment rejection and PAID/CANCELLED/WRITTEN_OFF protection states. Both focused browser runs passed 14 checks with eight documented project skips. Production acceptance also directly denied STAFF review and apply action requests and verified that no correction row was written. Both environments include mobile dark-theme correction review, posted result, visible history, dashboard outstanding and the customer financial summary after the sale correction.

| Environment | Screenshot | Captured state |
|---|---|---|
| development | `screenshots/development/sale-metadata-correction-review.png` | Authenticated ADMIN sale-time metadata correction review before submit; desktop. |
| development | `screenshots/development/sale-metadata-edit-before.png` | Authenticated ADMIN Edit Sale metadata baseline; desktop. |
| development | `screenshots/development/sale-correction-due-date-draft-desktop.png` | Correction draft with first remaining due date changed to 2027-01-15. |
| development | `screenshots/development/sale-correction-edit-initial-desktop.png` | Authenticated ADMIN Financial Sale Correction editor with original lines, commission and installment controls. |
| development | `screenshots/development/sale-correction-employee-selected-desktop.png` | Correction draft after selecting the corrected employee and entering the reason. |
| development | `screenshots/development/sale-correction-price-draft-desktop.png` | Correction draft with selling price changed to 110.00 before review. |
| development | `screenshots/development/sale-correction-salesperson-history-desktop.png` | Authenticated Sales details with immutable Financial Sale Correction History expanded after the ADMIN correction. The historical implementation screenshot is retained; the fully visible record is captured in the production screenshot. |
| development | `screenshots/development/sale-correction-salesperson-review-desktop.png` | Earlier server-calculated before/after sale, outstanding, inventory, commission and schedule review before posting. |
| development | `screenshots/development/sale-correction-schedule-draft-desktop.png` | Correction draft with remaining monthly installment changed to 80.00. |
| development | `screenshots/development/sale-details-installments-collapsed-desktop.png` | Authenticated Sales details with Installment Information collapsed. |
| development | `screenshots/development/sale-details-installments-expanded-desktop.png` | Authenticated Sales details with Installment Information expanded. |
| development | `screenshots/development/sale-correction-unsaved-guard-desktop.png` | Unsaved correction reason and schedule values trigger the shared navigation confirmation; Stay on Page is available. |
| development | `screenshots/development/sale-correction-unsaved-guard-mobile.png` | Mobile unsaved correction reason and schedule values trigger the shared navigation confirmation. |
| development | `screenshots/development/sale-correction-mobile-controls.png` | Authenticated mobile ADMIN correction editor with employee, quantity, schedule and due-date controls. |
| development | `screenshots/development/sale-correction-mobile-date-picker.png` | Mobile first-due-date picker opened from the correction editor. |
| development | `screenshots/development/sale-correction-mobile-employee-search.png` | Mobile corrected-salesperson selector showing matching authenticated employee search. |
| development | `screenshots/development/sale-correction-mobile-employee-selected.png` | Mobile correction draft after choosing the corrected salesperson. |
| development | `screenshots/development/sale-correction-mobile-price-draft.png` | Mobile correction draft with selling price changed to 110.00. |
| development | `screenshots/development/sale-correction-mobile-schedule-draft.png` | Mobile correction draft with remaining monthly installment changed to 80.00. |
| development | `screenshots/development/sale-correction-mobile-review-dark.png` | Dark-theme mobile review showing the server-calculated 1,000.00 to 1,100.00 sale total. |
| development | `screenshots/development/sale-correction-mobile-posted.png` | Dark-theme mobile confirmation after the reviewed correction was posted. |
| development | `screenshots/development/sale-correction-mobile-history.png` | Dark-theme mobile Sales details with the posted correction reason and sequence visible. |
| development | `screenshots/development/sale-metadata-edit-mobile.png` | Authenticated mobile Edit Sale metadata and sale-time form layout. |
| development | `screenshots/development/sale-correction-dashboard-outstanding.png` | Dashboard outstanding balance after both financial corrections; compared against fixture-derived active-sale balances. |
| development | `screenshots/development/customer-directory-outstanding-desktop.png` | Authenticated desktop Customer directory outstanding balance for a customer with six sales, captured after correcting one sale. |
| development | `screenshots/development/customer-financial-summary-desktop.png` | Authenticated desktop Customer Details with total sales, active sales, gross receipts and corrected outstanding balance. |
| development | `screenshots/development/customer-directory-outstanding-mobile.png` | Authenticated mobile Customer directory outstanding balance for the same six-sale customer after correction. |
| development | `screenshots/development/customer-financial-summary-mobile.png` | Authenticated mobile Customer Details showing the first two financial summary cards. |
| development | `screenshots/development/customer-financial-summary-mobile-bottom.png` | Authenticated mobile Customer Details scrolled to show total received and outstanding alongside the full four-card summary. |
| development | `screenshots/development/sale-correction-replacement-quantity-draft.png` | ADMIN desktop correction draft replacing the product and increasing quantity from two to three. |
| development | `screenshots/development/sale-correction-replacement-quantity-review.png` | Authoritative review for the combined product replacement and quantity correction. |
| development | `screenshots/development/sale-correction-replacement-quantity-posted.png` | Posted correction with the replacement product, quantity three, LKR 330.00 total and LKR 325.00 outstanding. |
| production | `screenshots/production/sale-metadata-correction-review.png` | Authenticated ADMIN sale-time metadata correction review before submit; desktop. |
| production | `screenshots/production/sale-metadata-edit-before.png` | Authenticated ADMIN Edit Sale metadata baseline; desktop. |
| production | `screenshots/production/sale-correction-due-date-draft-desktop.png` | Correction draft with first remaining due date changed to 2027-01-15. |
| production | `screenshots/production/sale-correction-edit-initial-desktop.png` | Authenticated ADMIN Financial Sale Correction editor with original lines, commission and installment controls. |
| production | `screenshots/production/sale-correction-employee-selected-desktop.png` | Correction draft after selecting the corrected employee and entering the reason. |
| production | `screenshots/production/sale-correction-price-draft-desktop.png` | Correction draft with selling price changed to 110.00 before review. |
| production | `screenshots/production/sale-correction-salesperson-history-desktop.png` | Authenticated ADMIN Sales details scrolled to the visible correction record, showing sequence, administrator, timestamp, reason, before/after total and salesperson, commission source/adjustment references, and revised schedule. |
| production | `screenshots/production/sale-correction-salesperson-review-desktop.png` | Server-calculated before/after sale, outstanding, inventory and schedule review, with commission impact displayed in compact employee-labeled rows before posting. |
| production | `screenshots/production/sale-correction-schedule-draft-desktop.png` | Correction draft with remaining monthly installment changed to 80.00. |
| production | `screenshots/production/sale-details-installments-collapsed-desktop.png` | Authenticated Sales details with Installment Information collapsed. |
| production | `screenshots/production/sale-details-installments-expanded-desktop.png` | Authenticated Sales details with Installment Information expanded. |
| production | `screenshots/production/sale-correction-unsaved-guard-desktop.png` | Unsaved correction reason and schedule values trigger the shared navigation confirmation; Stay on Page is available. |
| production | `screenshots/production/sale-correction-unsaved-guard-mobile.png` | Mobile unsaved correction reason and schedule values trigger the shared navigation confirmation. |
| production | `screenshots/production/sale-correction-mobile-controls.png` | Authenticated mobile ADMIN correction editor with employee, quantity, schedule and due-date controls. |
| production | `screenshots/production/sale-correction-mobile-date-picker.png` | Mobile first-due-date picker opened from the correction editor. |
| production | `screenshots/production/sale-correction-mobile-employee-search.png` | Mobile corrected-salesperson selector showing matching authenticated employee search. |
| production | `screenshots/production/sale-correction-mobile-employee-selected.png` | Mobile correction draft after choosing the corrected salesperson. |
| production | `screenshots/production/sale-correction-mobile-price-draft.png` | Mobile correction draft with selling price changed to 110.00. |
| production | `screenshots/production/sale-correction-mobile-schedule-draft.png` | Mobile correction draft with remaining monthly installment changed to 80.00. |
| production | `screenshots/production/sale-correction-mobile-review-dark.png` | Dark-theme mobile review showing the server-calculated 1,000.00 to 1,100.00 sale total. |
| production | `screenshots/production/sale-correction-mobile-posted.png` | Dark-theme mobile confirmation after the reviewed correction was posted. |
| production | `screenshots/production/sale-correction-mobile-history.png` | Dark-theme mobile Sales details with the posted correction reason and sequence visible. |
| production | `screenshots/production/sale-metadata-edit-mobile.png` | Authenticated mobile Edit Sale metadata and sale-time form layout. |
| production | `screenshots/production/sale-correction-dashboard-outstanding.png` | Dashboard outstanding balance after both financial corrections; compared against fixture-derived active-sale balances. |
| production | `screenshots/production/customer-directory-outstanding-desktop.png` | Authenticated desktop Customer directory outstanding balance for a customer with six sales, captured after correcting one sale. |
| production | `screenshots/production/customer-financial-summary-desktop.png` | Authenticated desktop Customer Details with total sales, active sales, gross receipts and corrected outstanding balance. |
| production | `screenshots/production/customer-directory-outstanding-mobile.png` | Authenticated mobile Customer directory outstanding balance for the same six-sale customer after correction. |
| production | `screenshots/production/customer-financial-summary-mobile.png` | Authenticated mobile Customer Details showing the first two financial summary cards. |
| production | `screenshots/production/customer-financial-summary-mobile-bottom.png` | Authenticated mobile Customer Details scrolled to show total received and outstanding alongside the full four-card summary. |
| production | `screenshots/production/sale-correction-replacement-quantity-draft.png` | ADMIN desktop correction draft replacing the product and increasing quantity from two to three. |
| production | `screenshots/production/sale-correction-replacement-quantity-review.png` | Authoritative review for the combined product replacement and quantity correction. |
| production | `screenshots/production/sale-correction-replacement-quantity-posted.png` | Posted correction with the replacement product, quantity three, LKR 330.00 total and LKR 325.00 outstanding. |
| production | `screenshots/production/sale-correction-overpayment-blocked.png` | Review rejects a corrected total LKR 2.00 below posted receipts; no Apply action is available. |
| production | `screenshots/production/sale-correction-protected-paid.png` | PAID sale Edit Sale page does not expose Financial Sale Correction. |
| production | `screenshots/production/sale-correction-protected-cancelled.png` | CANCELLED sale displays the immutable-record protection message. |
| production | `screenshots/production/sale-correction-protected-written_off.png` | WRITTEN_OFF sale displays the immutable-record protection message. |

The desktop correction transaction corrected the sale total to 220.00, kept the sale ACTIVE with 5.00 received, revised the remaining schedule to 215.00 beginning 2027-01-15, retained both commission sources and preserved the corrected 10.00 employee entitlement. The persisted browser acceptance confirmed these values in the disposable database.

After the combined product/quantity browser correction, the six-sale customer fixture shows LKR 1,850.00 total non-cancelled sales, LKR 1,250.00 active sales, LKR 280.00 in advances and posted receipts, and LKR 1,145.00 outstanding. The authenticated production and development browser runs parsed the generated ACTIVE Sales CSV for a replacement-history fixture: three effective lines, quantity four, current product names only, the corrected brand, LKR 420.00 total, LKR 50.00 advance and LKR 370.00 outstanding/collectible. Removed and inactive historical line names were absent. The export has no per-line unit selling-price column.

| production | `screenshots/production/sale-correction-staff-controls-denied.png` | Authenticated STAFF has no financial correction controls on Edit Sale. |
