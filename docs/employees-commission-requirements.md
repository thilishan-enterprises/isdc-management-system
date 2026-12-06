# Employees Module — Complete Commission, Attendance, Collection Expenses and Automated Daily Settlement Implementation

## 1. Objective

Implement the complete finalized Employees module based on the confirmed client requirements.

This is a coordinated cross-module enhancement involving:

- Employees
- Products
- Sales
- Collections
- Commission Settings
- Employee Commission Payments
- Automatic Daily Settlement

The client operates an installment-based product sales business with approximately six to seven employees.

Employees perform multiple duties depending on the date. They do not receive basic salaries. Their earnings are commission-based.

The primary business objective is to automate as much work as possible while maintaining accurate, auditable financial records and a simple, premium user experience.

Implement the complete task in internally organized phases without unnecessary approval checkpoints.

Only stop if a genuinely unresolved financial or business policy prevents safe implementation.

## 2. Existing application and working-tree requirements

Before implementation, inspect:

- AGENTS.md
- docs/application-ui-standards.md
- Current Prisma schema and migrations
- Existing Employees implementation
- Products and inventory implementation
- Sales registration and lifecycle implementation
- Individual and Batch Collections
- Existing shared UI components
- Existing transaction, locking, idempotency and retry infrastructure
- Existing financial and inventory documentation

Use the actual checked-out code as the source of truth.

Preserve all previously accepted functionality and UI improvements.

If the shared table standardization task is still incomplete, identify its state and preserve its changes. Do not discard or overwrite unrelated work.

Do not assume that the most recently proposed migration has already been completed or applied.

## 3. Production database safety

The client's Neon database contains real product catalogue data.

Do not:

- Access Neon.
- Modify production data.
- Apply migrations to production.
- Delete existing products.
- Import the client's actual workbook.
- Execute operational cleanup.
- Seed production.
- Run Prisma migrate reset.
- Run Prisma db push.
- Deploy.
- Commit or push.
- Reset, stash or discard existing working-tree changes.

Use disposable PostgreSQL 16 databases for implementation and verification.

Preserve all existing migration files and frozen migration hashes.

Any required migrations must be additive, documented and verified against fresh and upgraded databases.

The client intends to populate product commissions through an updated workbook. Do not make catalogue deletion a prerequisite for implementing this enhancement.

## 4. Employee registration

Restore the following mandatory fields for new employee registrations:

- Full Name
- NIC Number
- Primary Mobile Number
- Address
- Joining Date

Optional fields:

- Additional Mobile Number
- Resignation Date

Apply existing NIC and mobile validation standards.

Preserve existing employee records that were created under the previous name-only registration policy.

Do not fabricate missing historical employee information.

Allow legacy records to be completed through the existing edit workflow.

Do not introduce basic salary, permanent employment roles, payroll, overtime or unrelated HR functionality.

## 5. Employment lifecycle

Support employee resignation and rejoining.

Requirements:

- Preserve the existing employee identity.
- Preserve historical sales, collections, assignments, attendance and commission records.
- Preserve previous employment periods.
- Require a reason for material employment status changes.
- Record actor, effective date and posting timestamp.
- Prevent overlapping or invalid employment periods.
- Do not automatically delete or reassign historical records.
- Maintain appropriate transaction-date eligibility for historical activities.

Use a suitable employment history structure rather than overwriting historical joining and resignation information.

## 6. Task types

The standard task types are:

- Sales
- Collections
- Driver

Preserve the existing ability to create additional custom task types.

Use stable semantic identifiers for system-recognized tasks. Do not rely on editable display names for financial calculations.

Do not automatically assign commission calculations to arbitrary custom task types.

Custom duties may establish attendance without generating commission unless a supported commission policy is explicitly introduced in the future.

Preserve existing task records and historical references.

## 7. Simplified Daily Assignments

Remove the following from the ordinary assignment creation workflow:

- Commission rate
- Notes
- Rate change reason

The normal assignment form must contain only:

- Assignment date
- Employee
- Assigned task types

Support selecting multiple task types simultaneously for the same employee and date.

Provide a compact, professional multi-selection interface.

Save the selected assignments atomically.

Prevent duplicate effective assignments for the same employee, date and task type.

Preserve assignment editing and cancellation with appropriate audit evidence.

Do not require an ordinary assignment note or reason for every new assignment.

Material corrections and cancellations may require an appropriate reason.

Preserve historical assignment information from the previous implementation without continuing to use its obsolete commission-rate mechanism for new earnings.

## 8. Copy from Date

Preserve and simplify Copy from Date.

Copy task assignments only.

Do not copy:

- Commission amounts
- Historical commission rates
- Attendance overrides
- Payments
- Sales
- Collections
- Historical earnings

Prevent duplicate assignments and accidental overwriting.

Show a clear preview of the assignments that will be created or skipped.

Copying a Driver assignment is a financially significant operation because Driver commission is earned on assignment. Show the resulting driver commission implications in the review.

Use the current posting-time driver commission configuration for newly created eligible assignments.

## 9. Automatic activity recognition

Actual sales and collections must establish employee activity without requiring a manually created daily assignment.

A missing manual Sales or Collections assignment must not block:

- Sale registration
- Collection recording
- Commission generation
- Automatic attendance

Distinguish manually assigned duties from duties evidenced by actual transactions where necessary.

The employee daily activity display should combine these sources without duplicate task labels.

Do not create duplicate commission earnings simply because an employee has both a manual assignment and an actual transaction.

## 10. Automatic attendance

Automatically determine attendance using the employee's effective employment period and actual activity date.

An employee is automatically Present when at least one qualifying activity exists:

- A recorded sale
- A recorded collection
- An effective Driver assignment
- Any other effective manual task assignment

If no qualifying activity exists on an elapsed employment day, the automatic attendance status is Absent.

Do not mark future dates absent.

Do not mark dates outside the employee's known employment periods absent.

For the current business date, attendance may update as activities are recorded. Clearly distinguish a day still in progress where appropriate.

Use Asia/Colombo business dates.

Avoid creating unnecessary attendance records for every employee and date when the status can be reliably derived.

## 11. Manual attendance corrections

Preserve the following manual attendance statuses:

- Present
- Absent
- Day Off
- Leave

Support authorized manual attendance overrides.

A deliberate manual override takes precedence over automatic attendance until explicitly cleared or corrected.

Show whether the displayed status is automatic or manually overridden.

Provide a Reset to Automatic option.

Flag contradictory evidence, such as an employee manually marked Absent despite recorded sales or collections.

Do not silently overwrite manual attendance corrections.

Attendance overrides must not automatically remove or alter earned commissions.

Preserve audit history.

## 12. Commission calculation architecture

Implement a centralized, server-authoritative commission calculation and accounting architecture.

The supported commission sources are:

1. Sales — fixed LKR amount per product unit.
2. Collections — percentage of net installment collections.
3. Driver — fixed LKR amount per employee per date.

Use appropriate Prisma Decimal/database numeric types.

Use deterministic exact monetary calculations and documented rounding rules.

Do not use JavaScript floating-point arithmetic as the authoritative financial calculation.

Store immutable source calculation evidence and subsequent audited corrections.

Avoid duplicate commission earnings across retries, refreshes, concurrent requests and repeated submissions.

Reuse existing transaction and idempotency patterns where appropriate.

Commission creation must be atomic with its originating sale, collection or qualifying Driver assignment.

## 13. Global Commission Settings

Create an ADMIN-only Commission Settings workspace within Employees.

Design the underlying settings so the future main Settings module can reuse the same configuration.

Initial configurable values:

- Collection commission percentage: 10%.
- Driver daily commission: LKR 2,000.
- Automatic daily settlement: enabled for the intended client workflow.

The initial driver amount is provisional and editable.

Do not hardcode the commission percentage or driver amount inside calculation logic.

Store defaults centrally.

Validate:

- Collection percentage between 0 and 100 inclusive.
- Driver amount nonnegative.
- Monetary precision.
- Valid settlement configuration.

Record configuration revisions, actor, reason where appropriate and posting timestamp.

Changing a default must affect future eligible postings only.

Do not automatically recalculate historical commission records.

For existing environments, introduce automatic settlement safely through an explicit activation date or equivalent configuration boundary. Do not retroactively settle all historical commissions when a migration is applied.

## 14. Posting-time rate policy

The client explicitly selected current posting-time commission rates for backdated transactions.

Example:

- A sale occurred on December 1.
- Product commission on December 1 was LKR 2,000.
- Current product commission is LKR 2,500.
- The sale is entered on December 6.

The commission is LKR 2,500 and is attributed to the employee's December 1 activity.

Apply the same posting-time policy to collection and driver commission defaults.

Preserve both actual business date and posting timestamp.

Do not silently recalculate previously posted earnings when defaults change.

## 15. Products — fixed sales commission

Introduce an independent fixed sales commission amount per stock-bearing product identity.

For unbranded products:

- Store commission at the product level.

For branded products:

- Store commission independently for each brand variant.

Example:

- Rice Cooker / Elevate: LKR 2,000 per unit.
- Rice Cooker / National: LKR 2,500 per unit.

Do not use a single parent commission for all branded variants.

Use the existing product and variant structure.

Preserve buying prices, selling prices, stock quantities, valuation, deferred inventory initialization and historical pricing evidence.

Commission changes must not modify inventory balances or inventory cost.

## 16. Unknown product commission

Product sales commission is optional.

Distinguish:

- Unknown/not configured.
- Explicit zero commission.
- Positive configured commission.

Do not interpret blank values as zero.

Existing products without a commission configuration must remain valid and sellable.

When a product with an unknown commission is sold:

- Record the sale normally.
- Record an unresolved commission source for the sale item.
- Do not fabricate a zero commission.
- Clearly indicate that the employee's commission calculation is incomplete.
- Allow authorized resolution later.
- Preserve the original sale date and quantity.

Configuring a product's commission later must not silently rewrite historical unresolved earnings.

Provide an explicit audited resolution workflow for those historical earnings.

Unknown commission must not block customer sales, inventory operations or collection recording.

## 17. Product commission permissions

Both ADMIN and STAFF may view and edit product sales commission amounts.

This is a narrowly scoped permission.

Do not grant STAFF access to:

- Buying costs
- Inventory valuation
- ADMIN-only inventory adjustments
- Restricted product management actions
- Confidential cost information

Provide a suitable commission management entry point for STAFF if the existing Products module is otherwise ADMIN-only.

Enforce permissions on the server.

Do not rely solely on hiding UI controls.

Preserve existing ADMIN-only cost confidentiality in server responses, client props, exports and action results.

## 18. Products UI changes

Enhance the Products directory and relevant detail views with sales commission information.

Use a clear label:

Sales Commission (LKR/unit)

For branded products, show the applicable variant commissions.

For parent-level summaries, use an appropriate range or configured/unknown summary without implying all variants have the same commission.

Display unknown commission as Not configured.

Provide compact editing dialogs consistent with existing product variant editing.

Include commission fields in relevant registration and add-variant workflows.

Use shared components and established UI standards.

Do not redesign the entire accepted Products module.

## 19. Product Excel import

Update the product registration workbook template to include:

- Product Name
- Brand
- Category
- Buying Price
- Selling Price
- Sales Commission
- Opening Stock
- Low Stock Threshold

Preserve existing optional buying price and deferred inventory behaviour.

Sales Commission:

- Blank means unknown/not configured.
- Zero means explicitly no commission.
- Positive values are fixed LKR amounts per unit.
- Negative values are invalid.
- Invalid precision and malformed values must produce actionable row/column errors.

Support independent commission values for branded variants.

Preserve existing signed preview, validation, duplicate detection, atomic confirmation, replay protection and import history.

Preserve optimized bulk catalogue insertion.

Do not reintroduce the previously resolved P2028 interactive transaction timeout.

Verify the existing approximately 98-row import scenario and larger supported workloads.

## 20. Existing catalogue commission update

Provide a safe method to populate commission values for existing products without requiring deletion and recreation.

Prefer a dedicated commission-only Excel update workflow if it can reuse existing workbook infrastructure safely.

Use exact product and brand identity matching.

Requirements:

- Preview before confirmation.
- Clear old and proposed commission values.
- Blank and explicit zero remain distinct.
- Reject ambiguous matches.
- Reject duplicate conflicting rows.
- Do not create or delete products.
- Do not change buying prices, selling prices or inventory.
- Preserve historical commission snapshots.
- Atomic confirmation and audit history.
- Appropriate ADMIN/STAFF permissions.

Do not execute this workflow against the client's actual catalogue.

If catalogue replacement is still desired, document it as a separate explicitly authorized operation rather than performing deletion automatically.

## 21. Sales commission generation

When a new sale is successfully registered, generate commission earnings for the selected salesman.

For each sale item:

Commission = Quantity × Applicable fixed commission per unit.

Use the exact product or brand variant commission applicable at posting time.

Store sufficient evidence to reproduce the original calculation:

- Employee
- Sale
- Sale item
- Product identity
- Product name snapshot
- Brand identity/name snapshot where applicable
- Quantity
- Unit commission
- Calculated total
- Commission configuration evidence
- Actual sale date
- Posting timestamp

Support multiple products and quantities in one sale.

Preserve the existing mandatory salesman selection.

Do not require a manual Sales assignment.

Commission creation must be atomic with successful sale registration.

A failed or rolled-back sale must not leave orphan commission earnings.

## 22. Sales cancellation and write-off policy

For this phase, the client explicitly confirmed that existing sales commissions remain earned even if:

- The sale is cancelled.
- Products are returned.
- The sale is written off.
- The customer stops paying.

Do not introduce automatic commission clawbacks.

Preserve the source sale's actual lifecycle status for reference.

Do not allow this policy to modify existing cancellation, return, refund, inventory restoration or write-off behaviour.

Future commission reversal policies are outside the current scope.

## 23. Collection expenses — financial separation

Introduce collection expense recording in Individual and Batch Collections.

The confirmed financial rule is:

Gross customer payment remains the actual amount paid by the customer.

Net collection = Gross customer payment − Eligible collection expenses.

Collection commission is calculated from net collection.

Example:

- Customer payment: LKR 5,000.
- Employee expenses: LKR 1,000.
- Net collection: LKR 4,000.
- Commission percentage: 10%.
- Employee commission: LKR 400.

The customer's outstanding balance must decrease by LKR 5,000, not LKR 4,000.

Do not subtract employee expenses from the customer's payment allocation.

Preserve gross payment values in:

- Payment records
- Installment allocations
- Customer statements
- Sale balances
- Collection history
- Cancellation calculations
- Refund obligations
- Customer financial reports

Maintain separate expense and employee commission evidence.

## 24. Individual Collection expenses

Enhance the existing Individual Collection form.

Provide:

- Gross amount received from customer
- Collection expense amount
- Expense description when a positive expense exists
- Net collection preview
- Applicable commission percentage
- Calculated employee commission preview

Expense defaults to zero.

Use a compact form and live calculation summary.

Do not allow negative expense values.

For the current workflow, do not allow individual expenses to exceed the gross collection.

Do not silently clamp invalid values.

Do not mislabel bank transfers as physical cash in hand. Use net collection as the general commission basis.

Preserve existing payment method selection and customer payment rules.

## 25. Batch Collection expenses

Support both:

1. Expenses attached to individual collection entries.
2. Shared expenses attached to the entire batch.

Calculate:

Gross batch collections = Sum of gross customer payments.

Total batch expenses = Sum of individual expenses + shared batch expenses.

Net batch collections = Gross batch collections − total batch expenses.

Commission = Net batch collections × applicable percentage.

Prevent duplicate expense deductions.

Do not assign shared expenses arbitrarily to customer balances.

Keep shared expenses separate from individual customer payment allocations.

Use an auditable batch commission calculation with sufficient evidence to reconcile all contributing payments and expenses.

If individual source-level commission allocations are required, use a deterministic documented allocation method with exact rounding and remainder reconciliation.

Do not permit total eligible expenses to exceed the relevant gross collections in this phase.

Support a zero net commission basis.

Preserve the existing keyboard-first batch workflow, shared date and collector, duplicate bill protection, review, stale detection and atomic confirmation.

## 26. Collection commission generation

The default collection commission percentage is read from global Commission Settings.

Do not hardcode 10%.

Only subsequent installment collections earn collection commission.

Advance payments recorded during sale registration do not earn collection commission.

Attribute earnings to the actual Collected By employee.

Do not attribute earnings to:

- The original salesman unless that person is also the actual collector.
- The user recording the transaction unless that person is the selected collector.

Support individual and batch collections.

Store the applicable percentage and calculation basis at posting time.

Prevent double counting batch totals and individual payment sources.

A failed or rolled-back collection must not leave expenses or commission earnings.

## 27. Collection correction policy

For this phase, do not automatically reverse previously earned collection commission when an underlying payment is reversed or corrected.

Preserve original commission evidence.

Display the source payment's actual status where relevant.

Authorized users may make explicit audited commission corrections.

Do not introduce a general-purpose customer payment editing or reversal feature beyond existing authorized financial workflows.

## 28. Employee driver preferences

Add configurable employee-level duty preferences:

- Usually performs driving duties when making sales.
- Usually performs driving duties when collecting payments.

These are default suggestions, not permanent employee roles.

Both preferences default to disabled for existing employees unless explicitly configured.

Allow authorized employee management users to edit them.

Preserve historical preference-related evidence where needed.

Do not generate historical Driver assignments merely because an employee preference is enabled.

## 29. Driver assignment in Sales

Add a compact option to the existing New Sale form:

Also assign Driver duty for this date.

When a salesman is selected:

- Read the employee's sales-related driver preference.
- Read the existing Driver assignment state for the selected employee and date.
- Read any explicit daily driver override.

Automatically select the option when the employee usually drives and no conflicting daily override exists.

Allow the user to uncheck it.

Allow employees without a default driver preference to be assigned Driver manually.

If Driver is already assigned, clearly indicate that it is already assigned for this date.

Do not generate duplicate Driver assignments or commissions.

Only create the additional assignment when the sale is successfully posted.

## 30. Driver assignment in Collections

Apply the same behaviour to:

- Individual Collections
- Batch Collections

For Batch Collections, display the driver option once in the shared date and collector section.

Do not repeat the option for every customer bill.

Use the employee's collection-related driver preference.

Preserve all existing collection validation and keyboard workflows.

Only create a new Driver assignment when the collection or batch is successfully posted.

## 31. Daily driver override

Persist an explicit employee/date driver decision where necessary.

If a user explicitly indicates that an employee is not driving on a date, subsequent sales or collections on that date must not repeatedly reselect Driver automatically.

Distinguish:

- No explicit daily decision.
- Driver assigned.
- Explicitly not driving.

Allow authorized users to correct the daily decision.

Do not interpret unchecking a new assignment suggestion as permission to silently remove an existing effective Driver assignment.

Removing an existing assignment must use an explicit reviewed correction workflow.

Handle employee/date changes in forms without carrying stale driver selections into unrelated transactions.

## 32. Driver commission calculation

Driver commission is earned when an effective Driver assignment is created.

Use the current posting-time driver amount from global Commission Settings.

Attribute it to the assignment date.

Earn the fixed amount only once per employee per date.

Prevent duplicate earnings across:

- Manual Daily Assignments
- Copy from Date
- Sales
- Individual Collections
- Batch Collections
- Concurrent requests
- Repeated submissions

Use database-level uniqueness and appropriate transactional protections.

Driver commission does not depend on vehicle registration or the Vehicles module.

Do not introduce trip tracking, mileage, vehicle management or GPS functionality.

A later Driver assignment correction must preserve original financial evidence and use an audited adjustment where required.

## 33. Employee Daily Activity UI

Redesign the existing Daily Activity table.

Retain the existing month-based navigation.

Default to the current month.

For the current month, display elapsed dates through today.

For historical months, display the relevant calendar dates.

Use the employee's employment periods appropriately.

Recommended columns:

- Date
- Assigned Tasks / Actual Duties
- Attendance
- Total Commission
- Paid / Settled
- Remaining Balance

Remove separate Gross Sales and Posted Collections columns from this daily overview.

Display employee identity prominently in the page header rather than unnecessarily repeating it in every row.

Display unknown or incomplete commission calculations clearly.

Use compact semantic status indicators.

Clicking a date or its row must open the daily commission report dialog.

## 34. Monthly employee summary

Provide concise summary cards for:

- Total known commission earned
- Total settled/paid
- Outstanding commission
- Overpayment credit, where applicable
- Attendance or working days, if useful

Distinguish selected-month totals from the employee's overall carried-forward balance.

Do not present an incomplete known total as a complete final earnings total.

Expose unresolved commission counts where applicable.

Preserve access to employee Sales, Collections, Commissions and Personal Information history.

Avoid redundant cards and oversized layouts.

## 35. Daily Commission Report dialog

Create a premium, compact, responsive modal opened from the selected daily activity row.

Include:

- Employee name
- Selected date
- Attendance
- Effective duties
- Total known commission
- Unresolved commission indicators
- Payment/settlement summary

Sales breakdown:

- Product name
- Brand
- Quantity
- Unit commission
- Total commission
- Relevant bill/source reference

Collections breakdown:

- Gross collection amount
- Individual expenses
- Shared batch expenses where applicable
- Net commission basis
- Applied percentage
- Commission amount
- Relevant payment/batch reference

Driver breakdown:

- Assignment date
- Fixed daily amount
- Assignment source
- Applicable configuration evidence

Display only relevant sections.

Provide expandable details for larger transaction lists.

Do not require navigating away from Employee Details to inspect ordinary daily commission evidence.

## 36. Individual commission corrections

Both ADMIN and STAFF may correct individual employee commission records.

Provide compact editing dialogs from the daily report.

Support appropriate corrections to:

- Sales unit commission or resulting source commission.
- Collection commission percentage or authorized commission adjustment.
- Driver commission amount.
- Previously unresolved product commission.

Preserve original calculation evidence.

Record corrections as audited revisions or adjustment entries rather than silently overwriting historical facts.

Require a reason for material financial corrections.

Record:

- Previous effective amount
- New effective amount
- Difference
- Actor
- Reason
- Posting timestamp
- Source reference
- Applicable version

Do not modify customer payment amounts, product quantities, inventory cost or original sale values through commission correction dialogs.

Global default changes and individual historical corrections are separate operations.

## 37. Commission payment architecture

Implement actual employee commission payment records and allocation/accounting evidence.

Both ADMIN and STAFF can record payments.

Required payment details:

- Employee
- Amount
- Actual payment date

Record actor and posting timestamp automatically.

Do not require payment method or bank reference for this phase.

Support:

- Full payment of a selected day's outstanding commission.
- Partial payment.
- Combined payment across multiple unpaid dates.
- Multiple payments over time.

Prevent duplicate payments caused by retries or repeated submissions.

Do not implement payment status as a mutable Boolean without supporting accounting evidence.

Derive outstanding balances from earnings, corrections, payments and settlement evidence.

## 38. Combined payments

Allow an employee's outstanding commission across multiple dates to be settled together.

Provide:

- Selected employee
- Outstanding dates and amounts
- Total outstanding
- Payment amount
- Payment date
- Allocation preview
- Remaining balance

Use oldest eligible outstanding commission first as the default allocation strategy.

Make the allocation visible before confirmation.

Use deterministic exact monetary reconciliation.

Do not allocate payments to unknown commission amounts.

Preserve historical payment allocation evidence.

Do not create unsupported advance payments or arbitrary overpayments through ordinary payment recording.

## 39. Overpayment carry-forward

The client confirmed that reductions to already paid commissions must carry forward overpayment credit.

Example:

- Original commission: LKR 5,000.
- Amount paid: LKR 5,000.
- Corrected commission: LKR 4,000.
- Overpayment credit: LKR 1,000.

If the employee subsequently earns LKR 3,000, the remaining amount payable is LKR 2,000 after applying the credit.

Preserve the original payment.

Do not delete or rewrite payment history.

Use explicit, auditable credit application evidence.

Do not double apply the same credit.

Show overpayment credit separately from ordinary unpaid commission.

Support corrections after partial, full, combined and automatic settlement.

Do not introduce employee debt collection or cash recovery workflows beyond carrying forward the credit.

## 40. Automatic Daily Settlement

The client normally pays employees their full commission at the end of each day.

The system should minimize manual payment recording.

Implement a configurable automatic daily settlement policy.

When enabled, eligible known daily commissions should be automatically settled after the relevant Asia/Colombo business day ends, unless an explicit manual settlement exception exists.

However, automatic settlement is a business-policy assumption, not proof that money was physically handed over.

Maintain an explicit distinction between:

- Automatically assumed settlement.
- Manually confirmed payment.
- Partial payment.
- Unpaid exception.
- Incomplete commission.
- Outstanding subsequent adjustment.

Do not fabricate payment confirmations, cash receipts or manual user actions.

Expose a concise automatic settlement indicator in the UI and reports.

Use a documented settlement accounting model that reconciles correctly with confirmed payments and employee outstanding balances.

## 41. Settlement exceptions

Provide a simple daily settlement control.

Default option:

- Automatic full settlement.

Manual exception options:

- Fully paid manually.
- Partially paid.
- Not paid.

For partial payment, accept the actual amount and date.

For unpaid, carry forward the remaining amount.

An explicit exception must prevent automatic settlement from overwriting the user's decision.

Allow authorized users to correct an incorrect automatic settlement later through an audited workflow.

Do not simply add another payment on top of an already assumed settlement.

If an automatically assumed payment did not actually occur, provide a safe correction that reverses or replaces the assumption while preserving its history.

Avoid requiring manual confirmation for every employee every day.

## 42. Automatic settlement execution

Implement reliable, persistent and idempotent settlement processing.

Use Asia/Colombo business-day boundaries.

Do not depend on:

- A browser tab remaining open.
- A client-side timer.
- A particular employee visiting a page at midnight.
- An unreliable in-process timer in a serverless deployment.

Inspect the actual deployment architecture and available scheduling infrastructure.

Provide a secure scheduled execution mechanism where supported.

Also provide a safe catch-up mechanism for missed settlement runs.

If no deployment scheduler is currently configured, implement and test the settlement service and document the required deployment configuration. Do not claim that unattended midnight execution is active until scheduling is actually configured.

Prevent duplicate settlement under concurrent scheduled and catch-up execution.

Do not require access to production infrastructure for this implementation.

## 43. Automatic settlement boundaries

Do not automatically settle future dates or the current day before its business-day boundary.

Do not retroactively settle dates before the configured activation boundary.

Do not automatically settle historical unpaid exceptions.

Do not automatically settle new backdated earnings merely because their activity date has already passed.

If a sale, collection or correction is posted after a date has already been settled, the additional amount must remain outstanding for review.

Do not silently reopen and increase an existing automatic settlement.

Do not label a date fully settled if unresolved commission sources remain.

Clearly distinguish known settled amounts from incomplete earnings.

Apply available overpayment credits before creating new eligible settlement amounts.

Do not double settle amounts already paid manually.

Use a consistent documented policy for late catch-up execution and transactions posted after the relevant business-day cutoff.

## 44. Daily settlement overview

Provide an efficient Employees → Commissions or Daily Settlement workspace.

Allow ADMIN and STAFF to inspect a selected date across all employees.

Recommended columns:

- Employee
- Duties
- Known commission
- Unresolved commission
- Paid/settled
- Outstanding
- Settlement status

Use a compact table and shared UI standards.

Make exceptions easy to identify.

Allow opening the employee's daily commission report.

Provide convenient controls for recording partial or unpaid exceptions.

The ordinary workflow should require intervention only when actual payment differs from the default daily settlement policy.

Avoid creating unnecessary separate workflows for each employee.

## 45. Commission history and exports

Provide clear employee commission and payment history.

Support date-range and employee filtering where appropriate.

Include:

- Original earnings
- Corrections
- Effective earnings
- Payment records
- Automatic settlement records
- Outstanding balances
- Overpayment credits
- Unresolved commission sources

Preserve existing export conventions.

Support appropriate Excel/CSV exports.

Distinguish assumed settlements from confirmed payments in exported records.

Use formula-injection protection.

Apply permissions and confidential data restrictions.

Do not expose employee NIC or unrelated personal information unnecessarily in commission exports.

## 46. Permissions

Confirmed financial permissions:

ADMIN:

- Global Commission Settings.
- Product commission configuration.
- Individual commission corrections.
- Commission payments.
- Settlement exceptions and corrections.

STAFF:

- Product commission configuration.
- Individual commission corrections.
- Commission payments.
- Settlement exceptions and corrections.

Preserve existing employee personal-information and employment-management permission boundaries unless a specific approved workflow requires adjustment.

Provide STAFF with the necessary commission workspace access without exposing restricted employee personal information or ADMIN-only inventory costs.

Validate all permissions server-side.

Do not allow STAFF to modify global commission defaults.

Do not introduce new user roles.

## 47. Shared UI and UX standards

Follow AGENTS.md and docs/application-ui-standards.md.

Reuse actual existing components, including applicable:

- PageWorkspace
- PageHeader
- HeaderBackLink
- PageStats
- DataTable
- Shared table toolbar
- Shared selection toolbar
- AppSelect
- AppSearchSelect
- AppDatePicker
- Shared module navigation
- Shared filter popovers
- Shared confirmation and dialog components

Use the accepted Products and Sales modules as visual references.

Maintain:

- Compact premium layout.
- Light semantic statistics cards.
- Consistent light and dark themes.
- Shared table typography and row heights.
- Exact record totals and pagination where applicable.
- Rows-per-page selection.
- Internal scrolling for full-height directory tables.
- Natural scrolling for forms and detail pages.
- Stable table toolbar during selection.
- Right-aligned existing header back links.
- No unnecessary duplicate page titles.
- No fake Delete actions.
- Responsive dialogs.
- Keyboard accessibility.
- Proper focus restoration.
- Unsaved-change protection.

Do not introduce independent competing UI standards.

## 48. Sales and Collections UI integration

Integrate the new commission and driver options into the accepted existing forms.

Do not make ordinary sale registration unnecessarily complicated.

Do not introduce a large separate commission form into every sale.

Prefer automatic calculation and a concise relevant preview.

Preserve the existing searchable Category/Product/Brand selection workflow.

Preserve customer verification, salesman requirements, draft products, pricing overrides, stock handling and installment calculations.

For Collections, integrate expenses and net commission previews without breaking the existing individual and batch entry workflows.

Preserve batch keyboard efficiency for approximately 20 customer entries.

## 49. Financial and inventory boundaries

Employee commission accounting must remain separate from customer receivable accounting.

Do not alter:

- Customer outstanding balances because of employee expenses.
- Installment allocations because of commission payments.
- Product inventory because of employee earnings.
- Inventory valuation because of product commission changes.
- Original gross profit because of employee commission adjustments.
- Refund obligations because of employee settlement.
- Sale cancellation completion because of employee payments.

Commission expenses and payments may be available for future profitability or expense reporting, but do not introduce a full accounting or profit-reporting module in this phase.

Preserve existing deferred inventory and unknown buying-cost behaviour.

## 50. Concurrency and transaction safety

Reuse existing safe transaction infrastructure.

Preserve the serial Prisma PostgreSQL adapter behaviour and existing retry handling.

Use appropriate lock ordering and uniqueness constraints.

Verify concurrency involving:

- Sale posting versus product commission changes.
- Collection posting versus global rate changes.
- Driver assignment from simultaneous sales and collections.
- Manual Driver assignment versus automatic assignment.
- Commission correction versus payment.
- Manual payment versus automatic settlement.
- Concurrent automatic settlement executions.
- Overpayment credit application.
- Duplicate workbook confirmation.
- Employment status changes versus employee activity posting.

Ensure atomic rollback.

Prevent duplicate commission earnings, duplicate settlements, duplicate payments and duplicate credit application.

Do not introduce overlapping queries on the same transaction connection.

## 51. Migration requirements

Inspect the actual migration baseline before making changes.

Preserve all existing migrations and frozen hashes.

Use additive migrations.

Preserve:

- Existing employees and linked users.
- Historical employee assignments.
- Existing attendance records.
- Existing sales and collections.
- Existing products and variants.
- Inventory and cost history.
- Import history.
- Financial settlement and refund history.

Existing product commissions must begin as unknown unless reliable evidence exists.

Do not manufacture historical employee commission earnings or payments.

Do not convert obsolete assignment percentage previews into real payable commission without confirmed evidence.

Document legacy handling.

Verify fresh migration and upgrade paths using disposable PostgreSQL 16.

## 52. Required acceptance scenario — sales

Configure:

- Rice Cooker / Elevate commission: LKR 2,000.
- Rice Cooker / National commission: LKR 2,500.
- Blender commission: LKR 1,500.

Employee A sells:

- Two Elevate Rice Cookers.
- One National Rice Cooker.
- One Blender.

Expected commission:

4,000 + 2,500 + 1,500 = LKR 8,000.

Verify exact employee attribution and sale date.

Change Elevate commission to LKR 3,000.

Verify the original sale retains LKR 2,000 per unit.

Verify a newly posted sale uses LKR 3,000.

Verify a backdated newly posted sale also uses the current posting-time commission.

## 53. Required acceptance scenario — collections

Customer outstanding balance: LKR 20,000.

Record:

- Gross customer payment: LKR 5,000.
- Expenses: LKR 1,000.
- Collection commission: 10%.

Expected:

- Customer remaining balance: LKR 15,000.
- Gross payment record: LKR 5,000.
- Net collection: LKR 4,000.
- Employee commission: LKR 400.

Verify installment allocations use LKR 5,000.

Verify changing the global percentage does not alter the historical LKR 400 commission.

Verify advance payments do not generate collection commission.

## 54. Required acceptance scenario — batch expenses

Record a batch containing:

- Bill A: LKR 5,000 gross, LKR 500 individual expenses.
- Bill B: LKR 8,000 gross, no individual expenses.
- Bill C: LKR 12,000 gross, LKR 1,000 individual expenses.
- Shared batch expenses: LKR 1,500.

Expected:

- Gross customer payments: LKR 25,000.
- Total expenses: LKR 3,000.
- Net collections: LKR 22,000.
- Commission at 10%: LKR 2,200.

Verify each customer's outstanding balance is reduced by its full gross payment.

Verify expenses and commissions are not counted twice.

## 55. Required acceptance scenario — driver automation

Configure Employee A with both driver preferences enabled.

On one date:

- Register two sales.
- Record one individual collection.
- Record one batch collection.
- Attempt a duplicate manual Driver assignment.

Expected:

- One effective Driver assignment.
- One LKR 2,000 Driver commission.
- Present attendance.
- All actual sales and collections correctly attributed.

On another date, explicitly uncheck Driver.

Verify subsequent transactions respect the daily override.

Verify an authorized correction can assign Driver later.

Verify concurrent posting cannot generate duplicate Driver commission.

## 56. Required acceptance scenario — settlement

Employee earns:

- Sales commission: LKR 4,000.
- Collection commission: LKR 400.
- Driver commission: LKR 2,000.

Total: LKR 6,400.

Verify:

- Before day end, the amount is not automatically settled.
- After day end, eligible automatic settlement is recorded once.
- Repeated execution creates no duplicate.
- Automatic settlement is distinguishable from manual confirmation.

For another date, record partial payment of LKR 4,000 against LKR 6,400.

Expected outstanding: LKR 2,400.

Verify automatic settlement respects the partial-payment exception.

Verify a completely unpaid exception remains outstanding.

Verify combined payment across dates.

Verify correction of an incorrectly assumed settlement.

## 57. Required acceptance scenario — overpayment

Employee earns and is paid LKR 5,000.

Correct the effective commission to LKR 4,000.

Expected overpayment credit: LKR 1,000.

Employee subsequently earns LKR 3,000.

Expected net payable: LKR 2,000.

Verify credit is applied once.

Verify original earnings and payment evidence remain available.

Verify concurrent payment and correction operations cannot create incorrect balances.

## 58. Required acceptance scenario — unknown commission

Register a sale containing:

- One product with known commission.
- One product with unknown commission.
- One product with explicit zero commission.

Verify:

- Sale registration succeeds.
- Known earnings are calculated.
- Explicit zero is correctly represented.
- Unknown commission is unresolved, not zero.
- Daily totals are clearly incomplete.
- Automatic settlement does not falsely mark the entire date fully settled.
- Authorized historical resolution creates auditable earnings.
- Later product configuration does not silently rewrite the original source.

## 59. Required acceptance scenario — attendance and employment

Verify:

- Sale activity establishes Present without manual assignment.
- Collection activity establishes Present.
- Driver assignment establishes Present.
- Custom task assignment establishes Present.
- Elapsed day without activity becomes Absent.
- Future day is not marked Absent.
- Dates outside employment periods are not marked Absent.
- Manual Day Off and Leave are supported.
- Manual overrides persist.
- Reset to Automatic works.
- Contradictory attendance evidence is visible.
- Resignation and rejoining preserve historical periods.
- Attendance changes do not automatically alter commission earnings.

## 60. Required acceptance scenario — late postings

Settle December 1 automatically.

On December 3, register a new backdated sale dated December 1.

Verify:

- Current posting-time product commission is used.
- Earnings are attributed to December 1.
- The original settlement remains unchanged.
- Additional earnings remain outstanding for review.
- No duplicate or fabricated historical payment is created.

Repeat with a backdated collection and an upward commission correction.

Verify the same principles.

## 61. Verification requirements

Perform appropriate:

- Prisma schema validation.
- Prisma client generation when required.
- TypeScript checks.
- ESLint checks.
- Unit tests.
- Financial calculation tests.
- Database safety tests.
- Authenticated integration tests.
- Concurrency and rollback tests.
- Fresh database migration tests.
- Existing database upgrade tests.
- Production build.
- Actual development-mode browser testing.
- Production-mode browser testing.
- Git diff whitespace checks.

Verify relevant regressions in:

- Customers.
- Sales.
- Collections.
- Products.
- Employee management.
- Sale cancellation.
- Returns and inventory restoration.
- Existing refund planning and execution safeguards.

Preserve the default disabled refund execution configuration.

Verify that Employees routes do not introduce or retain avoidable Next.js blocking-route or Suspense errors.

Do not claim browser verification that was not actually performed.

## 62. Security verification

Verify ADMIN and STAFF permissions independently.

Test direct unauthorized action invocation, not only hidden UI.

Confirm STAFF can:

- Manage permitted product commissions.
- Correct individual commissions.
- Record employee commission payments.
- Manage settlement exceptions.

Confirm STAFF cannot:

- Change global commission defaults.
- Access restricted buying costs or inventory valuation.
- Bypass existing inventory management permissions.
- Access unrelated restricted employee personal information.

Verify authenticated data is not leaked through client payloads, exports, server actions or cached responses.

## 63. Responsive UI verification

Verify representative screens at approximately:

- 320px
- 390px
- 768px
- 1024px
- 1440px

Test light and dark themes.

Verify:

- No unintended horizontal page overflow.
- Proper internal table scrolling.
- Accessible dialogs.
- Correct dropdown positioning.
- Compact forms.
- Stable toolbars.
- Readable monetary values.
- Usable daily report and payment controls.
- Keyboard navigation.
- Focus restoration.

Use the accepted Products and Sales interfaces as the quality benchmark.

## 64. Screenshot deliverables

Create a verified screenshot archive:

`test-results/employees-commission-management.zip`

Include an index identifying the screenshots.

Capture at minimum:

1. Employee directory.
2. Updated employee registration.
3. Employee editing and driver preferences.
4. Employment history.
5. Multi-task Daily Assignment form.
6. Copy from Date preview.
7. Automatic attendance.
8. Manual attendance override.
9. Task Types.
10. Commission Settings.
11. Products directory commission column.
12. Branded variant commission editing.
13. STAFF commission management.
14. Updated product registration.
15. Updated Excel import preview.
16. Existing catalogue commission update.
17. Unknown product commission.
18. Sales driver suggestion.
19. Sales driver override.
20. Driver already assigned state.
21. Individual Collection expenses.
22. Individual Collection commission preview.
23. Batch Collection individual expenses.
24. Batch Collection shared expenses.
25. Batch review and totals.
26. Employee Daily Activity.
27. Daily sales commission report.
28. Daily collection commission report.
29. Driver commission report.
30. Combined daily commission report.
31. Individual commission correction.
32. Unresolved commission resolution.
33. Daily settlement overview.
34. Automatic settlement indicator.
35. Partial payment.
36. Unpaid exception.
37. Combined payment.
38. Overpayment credit.
39. Payment history.
40. Automatic settlement correction.
41. Mobile Employee Details.
42. Mobile daily report.
43. Mobile Collections expense workflow.
44. Dark-theme commission settings.
45. Dark-theme settlement overview.

Capture actual loaded application states.

Do not substitute conceptual mockups for browser screenshots.

Preserve all previous screenshot archives.

## 65. Documentation

Create comprehensive documentation, for example:

`docs/employees-commission-management.md`

Document:

- Final business policies.
- Commission source architecture.
- Product commission unknown state.
- Collection expense accounting.
- Driver preferences and daily overrides.
- Attendance derivation.
- Historical commission corrections.
- Payment allocation.
- Overpayment carry-forward.
- Automatic settlement assumptions.
- Settlement activation boundary.
- Scheduling and catch-up requirements.
- Late posting behaviour.
- Permission boundaries.
- Migration and legacy handling.
- Operational limitations.
- Verification evidence.

Update AGENTS.md and application UI standards only where appropriate.

Provide a short operational guide explaining the client's ordinary daily workflow.

## 66. Implementation approach

Complete the task in the following internal dependency order:

Phase A — Inspect existing implementation, establish database and commission foundation.

Phase B — Product commission configuration, workbook updates and Sales integration.

Phase C — Individual and Batch Collection expenses and commission integration.

Phase D — Employee employment history, simplified assignments, attendance and driver automation.

Phase E — Daily commission reports, corrections, payments, credits and automatic settlement.

Phase F — Shared UI refinement, integration testing, migration verification, documentation and screenshots.

Continue directly between phases.

Do not stop after producing a plan.

Do not request repeated approval for already confirmed decisions.

If interrupted by a usage limit, preserve the working tree and document the exact remaining implementation and verification tasks.

## 67. Final report

Provide a comprehensive completion report containing:

- Implemented functionality by module.
- Database schema and migration changes.
- Commission calculation rules.
- Collection expense accounting examples.
- Driver automation behaviour.
- Attendance behaviour.
- Payment and credit reconciliation.
- Automatic settlement execution and scheduling status.
- Legacy data treatment.
- Permission verification.
- Exact acceptance scenario results.
- Test commands and results.
- Browser verification results.
- Screenshot archive location.
- Documentation location.
- Modified files.
- Remaining limitations.
- Any decisions made without explicit business guidance.
- Exact local commands required after implementation.
- Whether Prisma migration deployment and client generation are required.

Explicitly confirm whether production data was accessed or modified.

Do not claim unattended automatic settlement is operational unless the required scheduling mechanism is actually configured.

Do not report completion until implementation and relevant verification are genuinely complete.
