# Financial Sale Correction authenticated browser evidence

Captured from the approved loopback-only disposable PostgreSQL 16 browser fixture. These 40 PNG files are actual Playwright captures from the development server and a fresh production build; both environments are listed separately. They represent 20 named states per environment. A byte-level SHA-256 check found two matching cross-environment pairs, leaving 38 distinct image payloads; the set exceeds the 35 meaningful-image minimum without counting those pairs twice. The recorded browser runs passed 7 checks each with five documented project skips. The recorded production acceptance also directly denied STAFF review and apply action requests and verified that no correction row was written.

| Environment | Screenshot | Captured state |
|---|---|---|
| development | `screenshots/development/sale-metadata-correction-review.png` | Authenticated ADMIN sale-time metadata correction review before submit; desktop. |
| development | `screenshots/development/sale-metadata-edit-before.png` | Authenticated ADMIN Edit Sale metadata baseline; desktop. |
| development | `screenshots/development/sale-correction-due-date-draft-desktop.png` | Correction draft with first remaining due date changed to 2027-01-15. |
| development | `screenshots/development/sale-correction-edit-initial-desktop.png` | Authenticated ADMIN Financial Sale Correction editor with original lines, commission and installment controls. |
| development | `screenshots/development/sale-correction-employee-selected-desktop.png` | Correction draft after selecting the corrected employee and entering the reason. |
| development | `screenshots/development/sale-correction-price-draft-desktop.png` | Correction draft with selling price changed to 110.00 before review. |
| development | `screenshots/development/sale-correction-salesperson-history-desktop.png` | Authenticated ADMIN Sales details scrolled to the visible correction record, showing sequence, administrator, timestamp, reason, before/after total and salesperson, commission source/adjustment references, and revised schedule. |
| development | `screenshots/development/sale-correction-salesperson-review-desktop.png` | Server-calculated before/after sale, outstanding, inventory and schedule review, with commission impact displayed in compact employee-labeled rows before posting. |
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
| development | `screenshots/development/sale-metadata-edit-mobile.png` | Authenticated mobile Edit Sale metadata and sale-time form layout. |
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
| production | `screenshots/production/sale-metadata-edit-mobile.png` | Authenticated mobile Edit Sale metadata and sale-time form layout. |

The desktop correction transaction corrected the sale total to 220.00, kept the sale ACTIVE with 5.00 received, revised the remaining schedule to 215.00 beginning 2027-01-15, retained both commission sources and preserved the corrected 10.00 employee entitlement. The persisted browser acceptance confirmed these values in the disposable database.
