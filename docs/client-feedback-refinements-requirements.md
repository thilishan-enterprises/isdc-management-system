# ISDC Manager — Client Feedback Refinements, Shared Component Consistency and Application Stability

## 1. Objective

Continue development in the existing project:

`D:\Projects\Work\installment-collection-system`

Implement the latest client feedback covering application stability, Vehicle UI consistency, Sales registration, Sales editing and Collections recording.

The existing application already contains extensive accepted operational and financial functionality.

Do not restart or redesign completed modules.

Maintain our premium, compact, professional and intuitive application structure.

## 2. Persistent requirements and progress

Save this complete brief into:

`docs/client-feedback-refinements-requirements.md`

Create and maintain:

`docs/client-feedback-refinements-progress.md`

Update the progress document after meaningful implementation milestones.

Record completed requirements, modified files, tests, unresolved issues and exact continuation steps.

If the Codex conversation reaches a usage limit, another account must be able to resume directly from these documents and the existing working tree.

## 3. Recover existing application context

Read:

- `AGENTS.md`
- `docs/application-ui-standards.md`
- `docs/vehicle-management.md`
- `docs/vehicle-final-ui-consistency-progress.md`
- `docs/application-scroll-lifecycle-investigation.md`
- Existing Sales, Customers, Collections, Inventory and Employee Commission documentation.

Inspect the actual Prisma schema, server actions, shared components and current working tree.

Preserve all accepted and uncommitted work.

The current migration baseline is 39.

Any genuinely necessary new schema changes must be additive, justified, documented and verified against disposable PostgreSQL.

Do not modify previously accepted migrations.

## 4. Priority — recurring application scrolling and missing-content issue

The client has again experienced two intermittent problems:

1. Scrolling becomes blocked after using the application.
2. Scrolling works, but lower page content disappears until a browser refresh.

The issue affects Sales, Vehicles and potentially other modules.

Previous investigations did not conclusively reproduce or resolve the underlying cause.

Do not claim that the issue was previously fixed.

Investigate the actual shared application layout and lifecycle.

Inspect:

- AppSidebar and AppHeader.
- Main application scroll container.
- PageWorkspace.
- Directory table scroll containers.
- Nested flex layouts and min-height behavior.
- Overflow and height constraints.
- Base UI dialogs and popovers.
- Calendar and dropdown portals.
- Scroll-lock acquisition and cleanup.
- Focus restoration.
- Client-side route transitions.
- Suspense boundaries.
- Motion animations.
- Conditional rendering.
- Hidden or inert ancestors.
- Persistent layout providers.
- Unsaved-change dialogs.
- Table-selection providers.

Determine whether missing content is:

- Absent from the DOM.
- Present but hidden.
- Present but clipped.
- Outside an incorrectly constrained scroll container.
- Left in an unfinished animation state.
- Obscured by an overlay.
- Affected by a stale loading or navigation state.

Reuse and improve the existing development-only application layout diagnostics where appropriate.

Do not collect customer information, form values, credentials or other sensitive data in diagnostics.

## 5. Scrolling reproduction and verification

Run extended authenticated browser sessions against disposable PostgreSQL 16.

Use actual application links and client-side navigation.

Do not repeatedly use direct page.goto or full browser reloads because these may conceal the problem.

Perform at least 50 meaningful client-side transitions during an extended 15–30 minute session.

Include repeated:

- Sales directory and New Sale navigation.
- Sales Details and Edit Sale.
- Products directory and registration.
- Employees details and daily activity.
- Vehicle Overview and Directory.
- Vehicle Details and maintenance dialogs.
- Individual and Batch Collections.
- Calendar opening and closing.
- Dropdown opening and closing.
- Dialog submission and cancellation.
- Browser back and forward.
- Statistics toggling.
- Table filtering and selection.
- Desktop and mobile viewport changes.

Inspect actual scroll owners, scrollHeight, clientHeight, scrollTop, computed overflow, hidden ancestors and overlay state.

If reproduced, capture the broken state before refreshing.

Implement a narrowly scoped root-cause correction and demonstrate the failure before the fix and successful behavior afterward.

Do not use:

- Forced page reloads.
- Arbitrary timeout-based resets.
- Blanket global overflow changes.
- Unconditional removal of scroll locks.
- Disabling animations throughout the application.
- Hiding affected content.

If the problem cannot be reproduced, keep the investigation explicitly open and document the actual attempted coverage.

Do not block unrelated approved client refinements indefinitely because the intermittent issue remains unresolved.

## 6. Vehicle shared date-component consistency

The client confirms that Vehicle Overview and several Vehicle pages still use date or period controls that look different from the established application controls.

Review the uploaded final screenshot evidence and the actual source implementation.

Compare the real shared calendar used in Products, Sales and Employees with every Vehicle date field.

Reuse the actual established AppDatePicker component.

Audit:

- Vehicle registration.
- Edit Vehicle.
- Last maintenance date.
- Next maintenance date.
- Record Maintenance.
- Separate maintenance scheduling.
- Manual next maintenance date.
- Driver assignment.
- Expense recording.
- Historical correction forms.

Remove unnecessary Vehicle-specific date implementations.

Do not create another visually similar component.

Preserve date validation, optional dates and Asia/Colombo date semantics.

## 7. Vehicle month and period selector

Inspect the established Employees month-selection implementation.

Reuse the same shared period selector in:

- Vehicle Overview.
- Driver History.
- Vehicle Expenses.
- Other applicable period-based Vehicle views.

Preserve URL-backed period state, browser navigation and previous/next month behavior.

A month-only selector must remain a month-period selector rather than an ordinary day calendar.

If a reusable month-selection capability is missing, implement one backward-compatible shared component and use it consistently.

Do not maintain separate Vehicle-specific and Employees-specific implementations unnecessarily.

Verify actual rendered component consistency, not merely similar CSS.

## 8. Remaining Vehicle visual consistency

Preserve the accepted Vehicle Directory selection implementation.

Correct remaining minor visual inconsistencies, including:

- Oversized mobile statistics.
- Excessive mobile navigation wrapping.
- Unnecessarily large maintenance summary cards.
- Crowded Vehicle Details action areas.
- Calendar and dropdown positioning.

Do not initiate another broad Vehicle redesign.

Preserve all Vehicle financial, maintenance, lifecycle, assignment and commission behavior.

## 9. New Sale — unified customer identification workflow

Replace the existing requirement to complete all customer fields before searching for an existing customer.

Implement one unified New Sale workflow.

Add a prominent shared searchable Find Existing Customer control at the beginning of the Customer & Bill Information section.

Allow searching using any one of:

- Customer name.
- NIC number.
- Primary mobile number.
- Additional mobile number.
- Previous bill number.
- Customer address.

Do not require all customer fields to be completed before searching.

Reuse the established shared searchable selector and existing customer identity-resolution services.

## 10. Real-time customer suggestions

When the user manually enters a customer name, NIC or mobile number, provide relevant existing-customer suggestions where appropriate.

Use bounded, authenticated server-side search.

Requirements:

- Debounced queries.
- Appropriate minimum search lengths.
- Exact matching priority for normalized NIC and mobile numbers.
- Relevant partial matching for names.
- Bounded result counts.
- Loading and empty states.
- Keyboard navigation.
- Stale-response protection.
- No unnecessary disclosure of customer information.

Display sufficient authorized information to distinguish customers with similar names.

Do not automatically select a customer merely because their name matches.

Do not silently merge customers.

When multiple or conflicting identities exist, require explicit resolution.

## 11. Existing customer selection

Selecting an existing customer must populate the registered:

- Customer name.
- Address.
- NIC number.
- Primary mobile.
- Additional mobile.

Preserve the stable customer ID.

Display a compact Existing Customer Selected state.

Provide a clear Change Customer action.

Searching by an existing bill number must identify the customer without copying that previous bill number into the new sale.

The new Bill Number remains independently entered and validated.

Do not automatically copy sale-specific information such as the previous sale's collection area, guarantor or salesman unless explicitly supported by an approved workflow.

## 12. New customer registration

When no existing customer is selected, allow the user to continue entering new customer information.

Display concise matching results or a persistent no-match state where appropriate.

Do not require the user to complete all fields merely to perform a search.

Remove the ordinary manual Check Record button only after its necessary verification responsibilities have been safely replaced.

Preserve authoritative server-side duplicate and identity verification before final sale registration.

Do not weaken existing customer-profile approval requirements.

If relevant identity fields change, invalidate stale verification state and perform the required new verification.

Ordinary unrelated field edits must not unnecessarily reset the selected customer.

Preserve existing successful-sale reset, scroll-to-top and notification behavior.

## 13. Existing customer profile corrections

Selecting an existing customer must not allow unrestricted changes to the registered customer profile.

Reuse the existing customer-profile correction and approval workflow.

Preserve the distinction between:

- Current customer profile.
- Sale-specific information.
- Historical customer information associated with a sale.

Do not silently overwrite historical customer snapshots.

Do not create duplicate customers merely because a registered customer needs an address or mobile correction.

## 14. Collection Area — searchable creatable selector

Replace the ordinary Collection Area text input in New Sale with a shared searchable creatable combobox.

The control must:

- Display existing collection areas.
- Search existing areas while typing.
- Allow selection of an existing area.
- Offer Create New Collection Area when no normalized exact match exists.
- Support keyboard navigation.
- Display the selected value correctly.
- Preserve the draft when unrelated fields change.

Reuse AppSearchSelect or extend the appropriate shared component in a backward-compatible manner.

Do not introduce a separate design system.

## 15. Collection Area persistence and integrity

Inspect how Collection Area is currently stored.

Reuse existing database structures where practical.

Existing historical collection areas must remain searchable.

Normalize surrounding whitespace and case-insensitive identity for duplicate detection.

Preserve readable display names.

Do not silently merge or rename historical values.

A newly created area should become available to future sales after successful registration.

Prefer persisting new area creation atomically with the successful sale operation.

Abandoned or failed sale drafts should not create unnecessary area records.

Handle concurrent creation of equivalent areas safely.

Do not create a separate Collection Area management module unless genuinely necessary.

If a dedicated lookup model is required, use an additive migration with safe historical-data handling.

Preserve existing sale-specific collection-area history.

## 16. Sales Details — collapsible Installment Information

Make the existing Installment Information section expandable and collapsible.

Default state: collapsed.

Use the established shared Collapsible or Accordion implementation.

The header must be compact, accessible and clearly indicate its current state.

Clicking the header should expand or collapse the existing installment information.

Preserve all installment schedule information and payment allocation details.

Keep the primary sale financial summary and collection history independently accessible.

Do not change installment calculations.

Do not introduce unnecessary page reloads.

## 17. Edit Sale — enhanced interface

The client wants to correct more information than the currently editable salesman and sales note.

Inspect the actual existing Edit Sale implementation.

Enhance the interface to match the established Products and Employees editing structures.

Use shared:

- Inputs.
- Date pickers.
- Searchable selectors.
- Form sections.
- Dialogs.
- Back navigation.
- Validation feedback.
- Unsaved-change protection.
- Notifications.

Do not repeat page-level titles and descriptions already displayed by AppHeader.

Display the existing sale information clearly.

Separate ordinary metadata editing from financially significant correction operations.

## 18. Ordinary sale metadata editing

Implement safe editing of applicable ordinary sale-specific metadata, including:

- Bill Number.
- Collection Area.
- Sales Note.
- Existing guarantor information.
- Other existing non-financial sale-specific fields where appropriate.

Preserve existing salesman editing only within its established authorized behavior.

If changing the salesman affects previously earned commissions, do not silently recalculate or transfer commission records.

Use the existing correction workflow where applicable.

Bill Number changes must:

- Preserve the stable sale ID.
- Validate normalized uniqueness.
- Handle concurrent duplicate attempts.
- Preserve all existing payment and inventory relations.
- Preserve historical evidence of the previous bill number.
- Avoid invalidating existing references and historical documents.

Require appropriate authorization and a recorded reason for corrections.

Use version or equivalent stale-record protection.

## 19. Financially significant Sale Correction — policy boundary

The client has expressed a desire to edit every sale detail.

This does not authorize unrestricted financial database updates.

Audit the correction requirements for:

- Sale date.
- Linked customer identity.
- Products.
- Brands.
- Quantities.
- Unit prices.
- Advance payment.
- Monthly installment amount.
- First installment date.
- Salesman commission consequences.
- Driver and vehicle association consequences.

Determine the existing dependencies on:

- Inventory quantity.
- Inventory valuation.
- Original allocated sale cost.
- Product sales commissions.
- Collection commissions.
- Existing payment allocations.
- Installment schedules.
- Outstanding balances.
- Sale restrictions.
- Cancellation.
- Product returns.
- Refund planning and execution.
- Write-offs.
- Historical reports.

Do not implement new financial mutation behavior until the required business policies have been explicitly approved.

In particular, do not:

- Overwrite posted payments.
- Delete historical installment allocations.
- Directly overwrite outstanding balances.
- Recalculate historical commissions silently.
- Change stock without corresponding authorized inventory movements.
- Modify terminal cancellation or write-off records.
- Automatically refund overpayments.
- Relink an existing sale to another customer without an approved correction policy.

Complete the safe metadata editing work independently.

Document the remaining financial correction policy decisions without blocking the other approved refinements.

## 20. Individual Collection — new field order

Reorganize the existing Individual Collection form.

The user must select the bill first.

Expected order:

1. Find Bill.
2. Selected bill and customer summary.
3. Collection Date.
4. Collected By.
5. Collection Amount.
6. Payment Method.
7. Existing expense and optional payment details.
8. Driver and vehicle controls where applicable.
9. Review and Record Collection.

Use the actual collector, not the original salesman, for collection attribution.

Preserve existing sale eligibility, balance validation and payment recording behavior.

## 21. Individual Collection — recording mode selection

Add two modes within the existing Individual Collection page:

- Single Payment.
- Multiple Payments for One Bill.

Use a compact shared segmented control or established mode-selection pattern.

Default to Single Payment.

Do not add a new sidebar item.

Do not create unnecessary duplicate pages.

Switching modes must preserve or safely confirm the removal of unsaved data.

## 22. Multiple Payments for One Bill — workflow

The user selects one eligible bill.

Display its customer information and current outstanding balance.

Allow adding multiple payment entries for that same bill.

Each payment entry must independently support the applicable existing payment fields:

- Actual collection date.
- Collected By.
- Collection amount.
- Payment method.
- Existing reference and optional details.
- Individual expense amount and description.
- Expense classification and vehicle attribution.
- Driver duty choice.
- Applicable vehicle association.

Reuse the existing Individual Collection controls and validation.

Do not force every payment to have the same date or collector.

## 23. Multiple-payment draft experience

Provide a compact payment-entry area and an unsaved payment list.

Allow users to:

- Add a payment.
- Edit an unsaved payment.
- Remove an unsaved payment.
- Review all entries.
- See total gross collections.
- See total expenses.
- See total net collections.
- See the projected remaining outstanding balance.

Use the established keyboard-first interaction patterns.

Do not allow pressing Enter in an entry field to accidentally submit all payments.

Do not allow changing the selected bill while unsaved entries exist without appropriate confirmation.

Preserve drafts after recoverable validation failures.

Do not silently discard unsaved entries.

## 24. Multiple-payment financial validation

Validate every payment independently.

Validate the combined gross amount against the authoritative outstanding balance.

Do not permit future collection dates.

Preserve the existing permitted backdated-payment behavior.

Validate employment eligibility, payment methods, expense amounts and other existing rules.

Expense amounts must not exceed their applicable payment amount.

Customer debt reduction must use the gross payment amount, not the amount remaining after employee expenses.

Do not allow the combined entries to overpay the bill.

Do not permit ordinary collection against suspended, written-off, cancelled or otherwise ineligible sales.

## 25. Multiple-payment atomic posting

Save all reviewed entries in one atomic operation.

Create one genuine payment record for each entry.

Preserve each entry's actual:

- Collection date.
- Collector.
- Payment method.
- Amount.
- Expense evidence.
- Commission attribution.
- Driver and vehicle associations.

Use deterministic processing order, with actual collection date and stable draft order for equal dates.

Preserve the existing authoritative oldest-unpaid-installment allocation behavior.

Do not rewrite previously posted allocations simply because new payments are backdated.

Reuse existing lifecycle and settlement locking mechanisms.

Preserve exact Decimal calculations, concurrency safety, idempotency and rollback.

If any payment fails validation or persistence, roll back the entire operation.

Do not create a single aggregated payment.

Use a stable submission identity to prevent duplicate recording after retry or refresh.

## 26. Multiple-payment commission and vehicle integration

Preserve all accepted employee commission rules.

Use the existing applicable posting-time commission rate behavior.

Each payment must calculate commission from its own net collection amount.

Preserve daily Driver commission deduplication.

Multiple payments on the same date must not create duplicate Driver commissions for the same employee.

Different actual collection dates must retain their correct daily activity attribution.

Preserve existing vehicle association and expense ownership rules.

Do not introduce duplicate expense records.

Preserve existing automatic assumed-settlement and late-posting behavior.

## 27. Multiple-payment history and reporting

Each recorded payment must appear correctly in existing:

- Collection History.
- Sale Collection History.
- Customer history.
- Employee Daily Activity.
- Commission reports.
- Dashboard metrics.
- Vehicle expense history, where applicable.

If a submission-group identifier is necessary, introduce it safely without changing the individual payment identities.

Do not incorrectly represent multiple payments for one bill as an ordinary multi-bill collection batch.

Preserve actual payment dates and recorder information.

## 28. Batch Collection — remove individual expense entry

For new ordinary Batch Collections, remove individual per-payment expense-entry controls.

The client wants expenses recorded once at the shared batch level.

Preserve the existing shared batch expense functionality.

Do not remove historical individual batch expense data.

Do not recalculate historical commissions.

Do not remove database fields solely because the ordinary UI no longer exposes them.

Ensure new ordinary Batch Collection submissions cannot silently include hidden per-payment expense values.

Preserve historical replay and correction behavior where already supported.

Do not remove individual expenses from Single Payment or Multiple Payments for One Bill.

## 29. Batch Collection — shared expense placement

Move Shared Batch Expenses below the completed payment-entry workspace.

Expected structure:

1. Batch information.
2. Payment-entry controls.
3. Unsaved collection list.
4. Shared Batch Expenses.
5. Final financial summary.
6. Review and Save Batch.

Preserve the existing shared expense-entry capabilities, including:

- Amount.
- Description.
- Expense classification.
- Applicable vehicle attribution.
- Existing support for multiple shared expense lines, if available.

Do not force all shared expenses into a single classification or vehicle.

Keep the interface compact and easy to understand.

## 30. Batch financial behavior

Preserve existing shared-expense allocation and reconciliation logic.

Customer outstanding balances must reduce by their gross payments.

Employee commission must use the existing net collection calculation after shared expense allocation.

Vehicle expense reporting must count the original shared expense once.

Do not count internal allocation rows as separate vehicle expenses.

Preserve exact-cent reconciliation.

Prevent expenses from exceeding the applicable gross batch total.

Preserve existing batch atomicity, idempotency, lifecycle locking and rollback.

## 31. Shared UI consistency

All modified pages must follow the established application design system.

Reuse actual shared components for:

- Calendar.
- Month selector.
- Searchable dropdown.
- Creatable searchable dropdown.
- Inputs.
- Table.
- Toolbar.
- Selection.
- Pagination.
- Collapsible sections.
- Dialogs.
- Back navigation.
- Notifications.

Do not introduce duplicate page-level titles or descriptions.

Preserve compact global table typography and spacing.

Use natural page scrolling for forms and details.

Use internal table scrolling for directory workspaces.

Keep responsive layouts usable from 320px through 1920px.

Do not introduce global styling changes that regress other modules.

## 32. Mandatory functional acceptance scenarios

Scenario A — Existing customer:

Search using only a mobile number.

Select an existing customer.

Verify all registered customer details populate correctly.

Register a new sale using a different unique bill number.

Verify no duplicate customer is created.

Scenario B — Previous bill search:

Search using an existing bill number.

Select the associated customer.

Verify the old bill number is not copied into the new sale.

Scenario C — New customer:

Search and receive no matching customer.

Enter new customer information.

Register successfully with authoritative duplicate protection.

Scenario D — Collection Area:

Select an existing collection area.

Create a new area during another sale.

Verify the new area becomes searchable after successful registration.

Verify equivalent capitalization and whitespace do not create duplicates.

Scenario E — Installment Information:

Open Sales Details.

Verify Installment Information is collapsed by default.

Expand and collapse it.

Verify existing financial information remains unchanged.

Scenario F — Safe sale editing:

Change a bill number, collection area, guarantor information and sales note.

Verify stable sale identity, existing payments, inventory and historical references remain intact.

Reject a duplicate bill number and stale correction.

Scenario G — Multiple payments:

Start with an outstanding balance of LKR 70,000.

Record three payments:

- LKR 19,000 on one date.
- LKR 21,000 on another date.
- LKR 10,000 on a third date.

Use different collectors where appropriate.

Verify three genuine payment records exist.

Verify total collection is LKR 50,000.

Verify remaining outstanding balance is LKR 20,000.

Scenario H — Multiple-payment expenses:

Record a payment of LKR 5,000 with LKR 1,000 expense.

Verify customer debt reduces by LKR 5,000.

Verify net collection is LKR 4,000.

At an applicable 10% commission rate, verify commission is LKR 400.

Scenario I — Atomic rollback:

Inject a failure after one payment has been prepared or written inside the multiple-payment transaction.

Verify no partial payment, allocation, commission, expense or vehicle evidence remains.

Scenario J — Batch shared expenses:

Record gross batch collections of LKR 30,000.

Record shared expenses of LKR 2,000.

Verify net collections equal LKR 28,000.

At an applicable 10% rate, verify total collection commission equals LKR 2,800.

Verify no individual expense-entry controls are present.

Verify historical individual batch expenses remain intact.

Scenario K — Concurrent posting:

Test competing collection submissions against the same sale.

Verify no overpayment, duplicate recording or partial financial evidence.

Scenario L — Shared components:

Verify actual calendar, period-selector and dropdown consistency across Vehicles, Sales, Collections and Employees.

## 33. Testing and verification

Use disposable PostgreSQL 16.

Run actual authenticated Turbopack development and fresh production browser tests.

Test ADMIN and STAFF permissions.

Verify real submissions and persisted database outcomes.

Test:

- Customer search and identity conflicts.
- Collection Area concurrency.
- Sale metadata correction.
- Bill-number uniqueness.
- Multiple-payment validation.
- Atomic rollback.
- Concurrent posting.
- Duplicate submission.
- Backdated collection behavior.
- Commission reconciliation.
- Vehicle expense attribution.
- Driver commission deduplication.
- Batch shared expenses.
- Shared-component regressions.
- Responsive layouts.
- Calendar and dropdown positioning.
- Client-side navigation.
- Scroll accessibility.

Run TypeScript, targeted ESLint, Prisma validation, relevant unit tests, database-safety tests, integration tests, fresh production build and git diff --check.

If schema changes are necessary, verify fresh migration and historical upgrade paths.

Report actual executed results and intentional skips separately.

## 34. Screenshot evidence

Create a persistent evidence archive:

`client-feedback-refinements.zip`

Include at least 45 meaningful authenticated browser screenshots covering:

- Customer search.
- Existing customer selection.
- Automatic field population.
- New customer no-match state.
- Conflicting customer identity.
- Collection Area search.
- Create Collection Area.
- Collapsed and expanded Installment Information.
- Enhanced Edit Sale.
- Bill-number correction.
- Individual Collection reordered form.
- Single Payment mode.
- Multiple Payments mode.
- Multiple-payment draft editing.
- Multiple-payment review.
- Successful multiple-payment recording.
- Resulting Collection History.
- Batch Collection without individual expenses.
- Shared Batch Expenses below entries.
- Batch financial summary.
- Vehicle shared calendar.
- Vehicle shared month selector.
- Mobile and desktop layouts.
- Dark theme.
- Accessible lower page content.

Capture settled states.

Use accurate filenames and an INDEX.md.

Preserve all existing accepted evidence archives.

Use isolated Playwright output directories.

Do not allow Playwright cleanup to delete accepted evidence.

## 35. Strict boundaries

Do not access the operational Neon database.

Do not apply migrations to the operational database.

Do not execute cleanup scripts.

Do not deploy.

Do not configure production schedulers.

Do not commit or push.

Do not reset, stash or discard existing work.

Do not change accepted historical financial behavior without explicit approval.

Do not introduce unrestricted Sale Correction operations.

Do not create unrelated modules.

Preserve all previously accepted functionality.

## 36. Completion report

Provide one concise implementation report containing:

- Completed client requirements.
- Modified shared components.
- Scrolling investigation results.
- Whether the scrolling issue was actually reproduced and corrected.
- Customer search implementation.
- Collection Area persistence approach.
- Sale editing fields implemented.
- Financial correction policies still awaiting approval.
- Multiple-payment financial verification.
- Batch shared-expense verification.
- Actual browser and integration test results.
- Migration count and reasons for any new migrations.
- Screenshot archive location and checksum.
- Remaining limitations.

Do not stop after producing an implementation plan.

Proceed independently with all approved requirements.

Only pause the financially sensitive portion where a genuine unresolved business-policy decision exists.
