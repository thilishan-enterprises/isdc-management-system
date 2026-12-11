# ISDC Manager — Approved Comprehensive Financial Sale Correction Workflow

## 1. Objective

Continue development in the existing project:

`D:\Projects\Work\installment-collection-system`

The client requires the ability to correct existing sale information, including financially significant fields, even after installment collections have been recorded.

The required business policies have now been explicitly approved.

Implement a comprehensive, audited, transactionally safe Sale Correction workflow integrated into the existing Edit Sale experience.

Do not implement unrestricted database editing.

Do not restart or replace the existing Sales module.

Preserve all accepted functionality throughout Customers, Products, Inventory, Sales, Collections, Employees, Commissions, Vehicles, Cancellation, Returns and Refunds.

## 2. Persistent requirements

Save this complete brief into:

`docs/sale-correction-requirements.md`

Create and maintain:

`docs/sale-correction-progress.md`

Read the existing:

- AGENTS.md
- docs/application-ui-standards.md
- docs/client-feedback-refinements-requirements.md
- docs/client-feedback-refinements-progress.md
- Existing Sales documentation.
- Existing customer identity and profile correction documentation.
- Inventory costing documentation.
- Employee commission management documentation.
- Collections documentation.
- Deferred inventory documentation.
- Cancellation, Product Returns and Refund documentation.

Inspect the actual schema, server actions, domain services, locking mechanisms and existing correction implementations.

Do not invent existing component or service APIs.

Preserve all accepted and uncommitted work.

## 3. Approved business policies

The following six decisions are explicitly approved.

1. Financial Sale Correction is ADMIN-only.

2. Products, brands, quantities and selling prices may be corrected even after installment payments have been collected, through an audited correction workflow.

3. If the corrected sale amount is less than the amount already received, block the correction until the excess payment is resolved.

4. Changes affecting previously earned or paid employee commissions must use the existing audited commission correction and overpayment-credit mechanisms.

5. Monthly installment amounts and future installment dates may be revised after collections while preserving posted payment history.

6. Completed, cancelled and written-off sales remain protected against ordinary financial corrections. Any future terminal-record correction requires a separately approved workflow.

These decisions supersede the previous financial correction policy boundary in the Client Feedback Refinements brief only to the extent explicitly authorized here.

Continue all other approved client-feedback work.

## 4. Financial correction boundaries

The approved policies authorize a controlled correction workflow, not arbitrary financial record mutation.

Do not interpret them as authorization to:

- Delete posted payments.
- Directly overwrite outstanding balances.
- Fabricate inventory movements.
- Automatically issue customer refunds.
- Create customer credits without an approved policy.
- Delete historical commission payments.
- Silently transfer financial history between customers.
- Modify completed cancellation records.
- Reopen terminal sales.
- Bypass Product Returns.
- Change historical financial evidence without an audit trail.

If an individual operation requires a genuinely unresolved business policy, isolate that operation and continue all independently approved work.

## 5. Integrate into the existing Edit Sale experience

Use the existing Edit Sale route and navigation.

Do not create another permanent sidebar module.

Provide a coherent editing experience containing the applicable sections:

- Customer and Bill Information.
- Sale Information.
- Products and Pricing.
- Payment Information.
- Remaining Installment Terms.
- Guarantor Information.
- Collection Area.
- Salesman and Sales Note.
- Correction Impact.
- Correction Reason.

Reuse the actual existing shared application components.

Do not duplicate the page title and description already displayed in AppHeader.

Use the established right-aligned back navigation.

The interface must remain compact, professional and easy to use.

## 6. Authorization

ADMIN can initiate, review and apply eligible financial corrections.

STAFF must not be able to perform financial corrections through:

- Direct navigation.
- Crafted form submissions.
- Direct server action calls.
- Modified browser requests.
- Stale authorized previews.
- Hidden or manipulated form controls.

Preserve existing authorized STAFF metadata-editing behavior.

Do not unnecessarily remove previously accepted STAFF capabilities.

Financial authorization must be enforced server-side.

## 7. Eligible sale states

Ordinary financial correction must only be available for eligible nonterminal sales.

Inspect the actual sale lifecycle and collection restriction states.

Protect:

- PAID or otherwise completed sales.
- CANCELLED sales.
- WRITTEN_OFF sales.
- Completed cancellation records.
- Sales with active cancellation, return, refund or settlement operations that conflict with correction.

Do not use a financial correction to bypass an existing collection restriction.

Preserve temporary collection suspension and its audit history.

If a suspended sale is otherwise eligible for correction, preserve its suspended status and prevent accidental collection resumption.

Do not automatically reopen a terminal sale.

## 8. Ordinary metadata editing

Preserve and extend the previously approved ordinary metadata-editing workflow.

Applicable fields include:

- Bill Number.
- Collection Area.
- Guarantor information.
- Sales Note.
- Other existing nonfinancial sale-specific information.

Use normalized uniqueness checks for bill numbers.

Preserve stable sale IDs and all existing relationships.

Record old and new values in audit evidence.

Preserve historical bill-number references where required.

Do not implement metadata changes as a replacement sale.

## 9. Customer identity protection

Display the existing customer information in the Edit Sale experience.

Reuse the existing approved customer-profile correction workflow for:

- Customer name.
- Address.
- NIC.
- Mobile numbers.
- Other customer-profile information.

Preserve the distinction between current customer profile information and historical sale-time information.

Do not silently overwrite historical snapshots.

Relinking a sale containing payments to a different customer is not explicitly authorized by the six approved policies.

Do not implement unrestricted customer reassignment.

Document this separately if the client requires it.

## 10. Financial correction review

Before applying a financial correction, generate an authoritative server-side review.

The review must display the relevant before-and-after values:

- Products and brands.
- Quantities.
- Unit selling prices.
- Total sale amount.
- Existing posted payments.
- Remaining outstanding balance.
- Inventory quantity impact.
- Inventory cost impact.
- Employee commission impact.
- Remaining installment schedule.
- Sale status consequences.
- Applicable restrictions and validation failures.

Require an explicit correction reason.

Do not perform financial mutations while merely generating a review.

Use stable review identity, expected versions or an equivalent authoritative stale-state protection mechanism.

Do not trust client-calculated financial totals.

## 11. Product and brand correction

Allow correction of the existing sale product lines through the audited workflow.

Reuse the established shared product, category and brand selection experience.

Support applicable:

- Product replacement.
- Brand correction.
- Quantity increase.
- Quantity decrease.
- Selling price correction.
- Addition of a product line.
- Removal of an incorrectly recorded product line.

Preserve product and brand identity integrity.

Do not silently change historical catalogue records.

Do not allow invalid or unavailable products to be newly sold through the correction workflow.

Historical inactive product lines may remain unchanged.

Use the existing authoritative inventory eligibility rules for new or additional quantities.

## 12. Inventory quantity reconciliation

Determine the exact inventory difference between the original effective sale and the proposed corrected sale.

Examples:

- Original quantity 2, corrected quantity 3: additional deduction of 1.
- Original quantity 3, corrected quantity 2: potential correction of 1 originally deducted unit.
- Original product A replaced by product B: reconcile both original and replacement inventory effects.

Do not blindly restore or deduct the full sale quantity again.

Do not create duplicate original sale movements.

Use immutable, correction-linked inventory movements.

Preserve the original inventory movement history.

Validate stock availability using the authoritative locked inventory state.

Reject negative inventory.

## 13. Recording mistakes versus physical product returns

Distinguish an incorrect original recording from a real-world product return or exchange.

A correction may reconcile an original inventory deduction when the administrator confirms that the original record was incorrect.

A physical product returned by a customer must follow the existing authorized Product Returns workflow.

Do not use Sale Correction as a shortcut around return condition, restoration eligibility, cancellation or refund safeguards.

For inventory-restoring corrections, require explicit confirmation of the recording-error basis.

If the proposed operation represents a real physical exchange or partial return not supported by existing approved workflows, do not invent a new return policy.

Document that case separately.

## 14. Inventory costing

Preserve the existing moving weighted-average inventory costing rules.

Do not retroactively recalculate unrelated historical sale costs.

For additional quantities newly deducted, use the applicable authoritative inventory cost basis at correction posting time.

For reversal of an incorrectly recorded original deduction, reuse the original allocated sale cost evidence where available.

Preserve exact-cent cumulative allocation behavior.

Do not restore inventory at the latest buying price merely because it is available.

Preserve:

- Known inventory cost.
- Unknown inventory cost.
- Original allocated sale cost.
- Mixed known and unknown cost evidence.
- Existing immutable price history.

Record correction-related cost effects explicitly.

A selling-price-only correction must not change inventory quantity or allocated inventory cost.

## 15. Deferred inventory handling

The application supports inventory with unknown opening quantities and unknown costs.

Preserve these semantics.

Do not treat unknown stock as zero.

Do not fabricate stock movements for original sales made before physical inventory initialization.

Do not blindly reverse a deferred-inventory sale into a subsequently initialized physical count.

Reuse existing deferred-inventory safeguards.

If a correction requires determining whether an original deferred sale was included in a later physical count, require the existing approved evidence or block the affected operation.

Do not invent a new deferred-restoration policy.

## 16. Selling price correction

Allow authorized correction of existing unit selling prices.

Calculate the corrected sale total from the effective product lines and quantities.

Preserve exact Decimal arithmetic.

Do not allow independently entered total-sale overrides.

Reuse existing below-cost warning behavior where applicable.

Do not expose restricted cost information to STAFF.

A price-only correction must preserve:

- Existing payment records.
- Inventory quantities.
- Original allocated product costs.
- Existing product quantity evidence.

Adjust the remaining obligation and installment schedule as necessary.

## 17. Authoritative amount already received

Calculate the amount already received using the existing authoritative financial records.

Include applicable posted advance payments and installment collections.

Respect existing payment status and reversal semantics.

Do not derive the amount received from the displayed installment schedule alone.

Do not use net employee collections after expenses as customer debt reduction.

Customer payments reduce debt by their gross posted amounts.

Preserve existing collection expense and commission calculations.

## 18. Overpayment protection

If the proposed corrected total is less than the authoritative amount already received, block the correction.

Example:

Original sale: LKR 120,000.

Already received: LKR 50,000.

Proposed corrected sale: LKR 40,000.

Excess payment: LKR 10,000.

The correction must be rejected without any financial mutation.

Display the exact excess amount and a clear explanation.

Do not:

- Automatically create a refund.
- Automatically create a customer credit.
- Silently set the outstanding balance to zero.
- Delete a payment.
- Reduce an existing posted payment.
- Misclassify the excess as an expense.

The approved policy is to block until the excess has been resolved through an authorized workflow.

If no suitable authorized resolution workflow exists, keep the correction blocked.

## 19. Advance payment protection

Distinguish the original contractual advance amount from actual posted payment evidence.

Do not implement ordinary editing of an already posted advance payment as a simple amount-field update.

An actual payment correction must use an existing authorized payment correction mechanism, if available.

If no approved payment correction mechanism exists, preserve the original posted advance payment and clearly explain the restriction.

Do not fabricate a new payment reversal or refund workflow.

Do not change cash receipt history through Sale Correction.

## 20. Remaining installment schedule revision

Allow correction of:

- Monthly installment amount.
- Remaining installment dates.
- Next installment date.
- Applicable future installment terms.

Preserve all posted payment records and their original allocation evidence.

Do not delete previously paid installment history.

Do not silently rewrite historical payment allocations.

Use the existing authoritative schedule and allocation services where possible.

Create an audited revision of the remaining schedule.

The sum of effective remaining unpaid installments must exactly equal the corrected outstanding balance.

Handle:

- Fully paid historical installments.
- Partially paid installments.
- Unpaid overdue installments.
- Future installments.
- Final installment differences.
- Exact-cent rounding.
- Corrected balances of zero.

## 21. Schedule history and overdue aging

Preserve the original schedule and its historical evidence.

Do not make overdue debt appear current merely because an unrelated product or price correction was performed.

Distinguish a genuine approved rescheduling operation from a financial amount correction.

If the administrator explicitly changes future repayment terms, record the old and new schedule terms and effective date.

Do not erase historical overdue evidence.

If the existing schema cannot preserve both posted allocations and schedule revisions safely, implement the necessary additive revision model.

Do not replace historical installments destructively.

## 22. Schedule calculation example

Original outstanding balance: LKR 70,000.

Revised monthly installment: LKR 15,000.

Expected remaining schedule:

- Installment 1: LKR 15,000.
- Installment 2: LKR 15,000.
- Installment 3: LKR 15,000.
- Installment 4: LKR 15,000.
- Installment 5: LKR 10,000.

Total: LKR 70,000.

Existing posted payments and their historical allocations remain unchanged.

Use the existing Asia/Colombo calendar and month-end date semantics.

## 23. Salesman correction

Allow ADMIN to correct the salesman through the audited financial correction workflow when commission consequences exist.

Preserve the original salesman attribution evidence.

Update the effective sale attribution only after successful correction.

Do not silently move existing commission payments between employees.

Determine the appropriate commission entitlement correction for both the original and corrected salesman.

Preserve actual collection attribution independently.

Changing the salesman must not change the employee who collected previously posted customer payments.

## 24. Product sales commission correction

Reuse the existing audited commission adjustment mechanism.

Calculate the difference between original effective sales commission entitlement and corrected entitlement.

For unchanged original quantities, preserve their original applicable commission-rate evidence.

Do not recalculate every original product using today's commission settings.

For genuinely additional quantities or replacement product lines, use the applicable approved commission basis and record it explicitly.

If the existing commission configuration is unknown, preserve the unresolved commission state rather than treating it as zero.

Do not fabricate commission entitlement.

Record all correction deltas and their source sale correction identity.

## 25. Previously paid commissions

The approved policy requires adjustment through the existing audited commission correction and credit workflow.

Example:

Employee A originally earned LKR 2,000 and was paid LKR 2,000.

The corrected salesman is Employee B.

Employee A's corrected entitlement becomes zero.

Employee B receives the corrected LKR 2,000 entitlement.

Employee A's original payment remains intact.

The resulting LKR 2,000 overpayment must be handled through the existing applicable overpayment-credit mechanism.

Do not delete the original payment.

Do not record a fake employee cash recovery.

Do not automatically create a second payment.

Preserve the distinction between actual confirmed commission payments and assumed daily settlements.

Use the existing correction behavior appropriate to each settlement type.

## 26. Collection commissions

Previously posted customer collections must retain their actual collectors, dates, amounts, expenses and commission evidence.

A sale price or salesman correction must not automatically recalculate historical collection commissions.

Collection commission is based on the applicable actual net collection amount, not the sale's revised total price.

Preserve all previously accepted commission and expense calculations.

## 27. Driver and vehicle associations

Preserve existing Driver duty and vehicle association evidence.

Do not automatically remove Driver duties or vehicle history merely because a sale is corrected.

Do not automatically transfer a historical vehicle assignment to another employee when the salesman changes.

Driver and vehicle records may have independent daily operational evidence.

Use existing authorized correction workflows where applicable.

Do not create duplicate daily Driver commissions.

If changing a historical sale date or salesman requires an unresolved Driver association policy, isolate that issue rather than silently rewriting history.

## 28. Sale date correction

The client requested broad editing capability, but the approved policies do not define all historical consequences of changing a sale date.

Audit dependencies on:

- Existing customer payment dates.
- Employee employment eligibility.
- Sales commission activity dates.
- Driver duties.
- Vehicle associations.
- Inventory movement dates.
- Reporting periods.
- Historical schedule dates.

Do not permit arbitrary backdating or future dating.

Do not rewrite original inventory movement timestamps.

Implement only date correction behavior already supported by an authorized existing workflow.

Otherwise, document the specific remaining policy requirements and keep unrestricted sale-date correction protected.

Continue all other approved corrections.

## 29. Sale status after correction

Preserve the existing authoritative sale status rules.

If an eligible active sale is corrected so that the total equals the amount already received, reconcile the resulting fully satisfied obligation using the established status transition rules.

Do not leave a sale with an inconsistent collectible balance.

Do not reopen a previously terminal sale.

Do not bypass cancellation, write-off or suspension protections.

Use the existing lifecycle service rather than independently assigning sale statuses.

## 30. Immutable correction history

Introduce or reuse a suitable immutable Sale Correction audit structure.

Record:

- Stable correction ID.
- Stable sale ID.
- Responsible administrator.
- Actual correction posting timestamp.
- Correction reason.
- Original effective values.
- Corrected effective values.
- Financial impact.
- Inventory movement references.
- Cost reconciliation references.
- Commission adjustment references.
- Schedule revision references.
- Relevant lifecycle and version evidence.
- Idempotency identity.

Preserve the original registration evidence.

Do not rely solely on an updatedAt timestamp or free-text sales note as the correction audit.

## 31. Multiple successive corrections

Support successive eligible corrections safely.

Every new correction must operate against the latest effective sale state.

Do not repeatedly reconcile against the original registration amount when previous corrections have already been applied.

Example:

Original quantity: 2.

First correction: quantity 3.

Second correction: quantity 4.

The second correction must deduct only one additional unit.

Preserve the complete ordered correction history.

Prevent cumulative cost or commission overcorrection.

## 32. Transactional atomicity

Apply each financial correction in one authoritative transaction.

The transaction must reconcile all affected records together:

- Effective sale information.
- Product lines.
- Inventory quantities.
- Inventory costing.
- Inventory movements.
- Remaining obligation.
- Installment schedule revision.
- Sales commission adjustments.
- Audit evidence.
- Applicable lifecycle transition.

If any required operation fails, roll back the entire correction.

Do not allow a corrected sale amount to persist while inventory or commission reconciliation fails.

Do not perform external financial movement inside the transaction.

## 33. Concurrency and locking

Reuse the established lifecycle, inventory, collection and financial locking conventions.

Preserve consistent lock acquisition order.

Inspect the existing serial Prisma PostgreSQL adapter and serialization-retry handling.

Protect against concurrent:

- Customer collections.
- Sale corrections.
- Product stock adjustments.
- Product deactivation.
- Product returns.
- Sale cancellation.
- Write-offs.
- Commission payments.
- Automatic assumed commission settlement.
- Relevant customer profile changes.

Revalidate all authoritative financial values inside the transaction.

Do not trust the earlier browser review as the final source of truth.

## 34. Stale review protection

If any relevant sale, payment, inventory, commission or lifecycle state changes after the administrator reviews the correction, reject the stale confirmation or require a fresh review.

Example:

Administrator reviews a corrected total of LKR 55,000 while the customer has paid LKR 50,000.

Another employee records LKR 10,000 before confirmation.

The corrected total is now below the amount received.

The correction must be blocked.

Do not allow stale reviews to create overpayments or inconsistent financial records.

## 35. Idempotency

Use a stable correction submission identity.

Repeated submission, double-click, browser retry or network retry must not duplicate:

- Sale corrections.
- Inventory movements.
- Commission adjustments.
- Schedule revisions.
- Audit records.

An exact successful replay should return the existing committed outcome where appropriate.

A changed payload using an existing submission identity must be rejected.

## 36. Edit Sale UI structure

Use the established Products and Employees form structure.

Provide a clear editing workspace without excessive nested cards or repeated titles.

Use shared:

- AppDatePicker.
- AppSelect.
- AppSearchSelect.
- Creatable Collection Area selector.
- Product selection controls.
- Numeric steppers.
- Form labels and inputs.
- Collapsible sections.
- Dialogs.
- Back navigation.
- Notifications.

Keep all important controls accessible on mobile and short-height screens.

Preserve unsaved-change protection.

Do not introduce another application-wide scroll architecture.

## 37. Financial impact preview

Provide a compact authoritative before-and-after review.

Show only relevant changes.

Example:

Total Sale: LKR 120,000 → LKR 110,000.

Already Received: LKR 50,000 → LKR 50,000.

Outstanding: LKR 70,000 → LKR 60,000.

Inventory: No change.

Remaining Schedule: Revised.

Sales Commission: No change, where applicable.

Use neutral styling for ordinary changes.

Use amber for genuine consequences requiring attention.

Use red for blocking validation failures.

Do not overwhelm the administrator with internal implementation terminology.

## 38. Correction confirmation

Require a meaningful correction reason.

Display the authoritative review immediately before confirmation.

Use a clear action label such as Apply Correction.

Prevent duplicate submissions.

Preserve the draft after recoverable errors.

On success:

- Display one meaningful success notification.
- Refresh authoritative sale data.
- Navigate or return to the existing Sale Details experience.
- Make the correction history accessible.

Do not force a full browser reload.

## 39. Sale Details correction history

Add a compact Correction History section to Sale Details.

Use an existing shared collapsible section or established history pattern.

Default to collapsed when appropriate.

Display:

- Correction date.
- Administrator.
- Reason.
- Changed fields.
- Financial impact summary.

Allow viewing detailed before-and-after evidence through the existing detail/dialog pattern.

Preserve original payment, inventory and commission history.

Do not add Edit or Delete actions to immutable correction records.

## 40. Reporting consistency

Ensure all existing operational views use the correct effective sale information.

Review:

- Sales Directory.
- Sale Details.
- Customer Details.
- Dashboard.
- Outstanding balances.
- Collection eligibility.
- Due collections.
- Inventory history.
- Employee commissions.
- Existing exports.

Preserve historical registration and correction evidence.

Do not introduce contradictory totals between modules.

Do not silently rewrite historical accounting or commission reports.

Record the actual correction posting date separately from the original sale date.

The future Business Reports module must be able to distinguish original sales from subsequent corrections.

## 41. Acceptance Scenario A — price decrease

Original sale: LKR 120,000.

Already received: LKR 50,000.

Corrected total: LKR 110,000.

Expected outstanding: LKR 60,000.

Verify:

- Payment records unchanged.
- Inventory quantities unchanged.
- Original allocated inventory cost unchanged.
- Corrected effective sale amount.
- Correct remaining schedule.
- Immutable correction audit.

## 42. Acceptance Scenario B — price increase

Original sale: LKR 120,000.

Already received: LKR 50,000.

Corrected total: LKR 140,000.

Expected outstanding: LKR 90,000.

Verify no fabricated customer payment or inventory movement.

## 43. Acceptance Scenario C — overpayment rejection

Original sale: LKR 120,000.

Already received: LKR 50,000.

Proposed corrected total: LKR 40,000.

Expected:

- Correction blocked.
- Excess amount LKR 10,000 displayed.
- No payment changes.
- No inventory changes.
- No commission changes.
- No schedule changes.
- No committed correction record.

## 44. Acceptance Scenario D — additional quantity

Original quantity: 2.

Corrected quantity: 3.

Verify:

- Exactly one additional unit deducted.
- Correct additional allocated inventory cost.
- Correct additional sales commission.
- Original movement evidence preserved.
- Correct total and outstanding balance.

Reject insufficient known stock.

## 45. Acceptance Scenario E — incorrect original quantity

Original recorded quantity: 3.

Corrected quantity: 2.

The administrator confirms that the original recorded quantity was incorrect and this is not a physical customer return.

Verify:

- Exact authorized correction of one original deduction.
- Original cost-basis preservation where known.
- Correct commission adjustment.
- No duplicate restoration.
- Original movement evidence retained.

Reject attempts to use this workflow to bypass an actual physical return.

## 46. Acceptance Scenario F — product replacement

Correct an incorrectly recorded original product to the actual product.

Verify:

- Original inventory correction.
- Replacement inventory deduction.
- Correct inventory cost reconciliation.
- Correct sales commission reconciliation.
- No duplicate inventory movements.
- Full rollback if replacement stock is insufficient.

Preserve all customer payments.

## 47. Acceptance Scenario G — salesman correction after payment

Employee A originally earned and received LKR 2,000.

Employee B is the corrected salesman.

Verify:

- Original payment preserved.
- Original entitlement corrected through audited adjustment.
- Applicable overpayment credit recorded.
- Employee B receives corrected entitlement.
- No duplicate payment.
- Existing collection commissions unchanged.
- No automatic transfer of historical Driver or vehicle evidence.

## 48. Acceptance Scenario H — schedule revision

Remaining outstanding: LKR 70,000.

Revised monthly amount: LKR 15,000.

Verify five remaining installments:

15,000 + 15,000 + 15,000 + 15,000 + 10,000.

Verify all original posted payments and allocations remain preserved.

Test partially paid installments and overdue obligations.

## 49. Acceptance Scenario I — protected sale states

Attempt financial correction against:

- Completed or PAID sale.
- CANCELLED sale.
- WRITTEN_OFF sale.
- Sale with conflicting active cancellation or refund operations.

Verify authoritative rejection and unchanged database evidence.

## 50. Acceptance Scenario J — authorization

Verify ADMIN can review and apply eligible corrections.

Verify STAFF cannot execute financial corrections through the UI or direct server action invocation.

Preserve authorized ordinary metadata editing.

## 51. Acceptance Scenario K — concurrent collection

Generate a valid correction review.

Post another customer collection before confirmation.

Verify stale review rejection or mandatory re-review.

Verify no overpayment, duplicate collection or inconsistent schedule.

## 52. Acceptance Scenario L — transaction rollback

Inject failures after:

- Sale update.
- Inventory reconciliation.
- Inventory cost reconciliation.
- Commission adjustment.
- Schedule revision.

Verify the complete transaction rolls back.

Verify no partial financial or operational evidence remains.

## 53. Acceptance Scenario M — replay and successive corrections

Submit the same correction twice.

Verify one committed correction.

Attempt changed payload with the same identity.

Verify rejection.

Apply another legitimate correction afterward.

Verify only the incremental difference is reconciled.

## 54. Database migration safety

Inspect the current migration baseline, which was 39 before the latest Client Feedback Refinements.

Use additive migrations only where necessary.

Do not modify accepted historical migrations.

Preserve existing historical migration checksums.

Do not fabricate historical correction records.

Verify:

- Fresh database migration.
- Upgrade from the applicable accepted historical baseline.
- Preservation of existing operational records.
- Existing financial and inventory constraints.
- Required uniqueness and idempotency constraints.
- Safe historical unknown-state handling.

Report the final migration count and exact reasons for new migrations.

## 55. Browser verification

Use disposable PostgreSQL 16.

Run actual authenticated Turbopack development and fresh production browser tests.

Test ADMIN and STAFF.

Verify real submissions and persisted database outcomes.

Include:

- Ordinary metadata editing.
- Financial correction review.
- Price correction.
- Quantity correction.
- Product replacement.
- Commission reconciliation.
- Installment revision.
- Overpayment rejection.
- Protected sale states.
- Correction history.
- Stale review handling.
- Duplicate submission prevention.
- Responsive layouts.
- Shared calendar and dropdown behavior.
- Unsaved-change protection.
- Actual lower-page accessibility.

Do not report unexecuted tests as passed.

## 56. Screenshot evidence

Create a persistent archive:

`sale-correction-management.zip`

Include at least 35 meaningful authenticated browser screenshots.

Cover:

- Existing Edit Sale.
- Product correction.
- Price correction.
- Quantity correction.
- Corrected financial summary.
- Installment schedule revision.
- Salesman correction.
- Commission impact.
- Inventory impact.
- Overpayment blocking state.
- Protected terminal sale state.
- Correction reason.
- Review confirmation.
- Successful correction.
- Correction history.
- ADMIN and STAFF behavior.
- Desktop and mobile layouts.
- Dark theme.
- Shared component consistency.

Use accurate filenames and INDEX.md.

Capture settled states.

Preserve all previously accepted evidence archives.

Use isolated Playwright output directories.

## 57. Final validation

Run:

- TypeScript.
- Targeted ESLint.
- Prisma validation and generation.
- Relevant unit tests.
- Database-safety tests.
- Financial integration tests.
- Inventory costing tests.
- Commission reconciliation tests.
- Collection allocation tests.
- Concurrency and rollback tests.
- Relevant browser regression tests.
- Fresh production build.
- git diff --check.

Preserve accepted cancellation, returns, refunds, write-off, collection, inventory and commission behavior.

## 58. Strict boundaries

Do not access the operational Neon database.

Do not apply migrations to the operational database.

Do not execute operational cleanup scripts.

Do not deploy.

Do not configure production schedulers.

Do not commit or push.

Do not reset, stash or discard existing work.

Do not introduce unrelated modules.

Do not fabricate customer payments, employee payments, inventory history or refund evidence.

Do not bypass existing lifecycle protections.

## 59. Documentation and completion report

Create or update:

- docs/sale-correction-requirements.md
- docs/sale-correction-progress.md
- docs/sale-correction-management.md

Record:

- Approved policies.
- Implemented correction operations.
- Protected operations.
- Inventory reconciliation rules.
- Costing rules.
- Commission correction rules.
- Schedule revision behavior.
- Authorization.
- Transaction and locking design.
- Migration changes.
- Actual test results.
- Evidence archive location and checksum.
- Remaining policy limitations.

Provide one concise completion report.

Do not stop after producing another implementation plan.

Proceed independently with all approved correction operations.

Only isolate genuinely unresolved financial or operational policies.

Complete the implementation and verification without introducing unnecessary approval gates.
