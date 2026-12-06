# Employees and Commission Management — Complete Module Consolidation, UX Simplification, Bug Fixes and Client Workflow Acceptance

## 1. Current situation

The Employees and Commission Management functionality has been implemented and extensively verified.

However, after manually using the application, I am not satisfied with the overall Employees module, Commission Management interface, navigation structure, component alignment, usability and consistency with the rest of the application.

The previous visual refinement improved some individual screens but did not sufficiently improve the overall user experience.

There are still:

- Unnecessary standalone sidebar navigation.
- Unnecessary links on the Sales page.
- Missing or inconsistently positioned back buttons.
- Inconsistent page headers.
- Component alignment issues.
- Excessive expandable sections.
- Unnecessarily complicated financial workflows.
- Inconsistent use of existing shared components.
- Responsive layout issues.
- Runtime console errors.
- Screens that do not fully follow our established application UI structure.

I also need to ensure that the complete original client requirements are achievable through simple, practical end-to-end workflows.

This task is not another superficial styling pass.

Review and consolidate the entire Employees and Commission Management experience into a cohesive, professional and easy-to-use module.

## 2. Authoritative requirements and standards

Read:

- AGENTS.md
- docs/application-ui-standards.md
- docs/employees-commission-requirements.md
- docs/employees-commission-management.md
- docs/operational-data-cleanup.md

Review the actual current implementation.

Use the previously accepted Customers, Products, Sales and Collections modules as the authoritative visual and structural benchmark.

Inspect the actual shared components and their supported APIs.

Do not create alternative components when suitable shared components already exist.

The original approved client requirements and subsequent financial safeguards remain authoritative.

## 3. Consolidate sidebar navigation

Remove the standalone Employee Commissions sidebar item.

Employee commissions belong within the Employees module.

There must be only one Employees sidebar entry for this functionality.

Use the existing shared module navigation pattern, consistent with Products and Collections.

Recommended Employees module tabs:

- Employees
- Daily Assignments
- Task Types
- Commissions

Preserve existing functionality and permissions.

The Commissions tab must provide access to the complete authorized commission management workspace.

For ADMIN, Employees opens the normal employee management module.

For STAFF, provide an authorized Employees entry that opens the permitted commission workspace directly.

Only display tabs and actions the current user is authorized to access.

Do not grant STAFF access to restricted employee personal information, employment administration, global commission settings or other ADMIN-only functionality.

Preserve server-side authorization.

Existing route URLs may be retained internally or redirected appropriately.

Avoid unnecessary physical route restructuring if the desired navigation can be achieved safely through shared layouts and navigation configuration.

Existing valid bookmarks and deep links must continue to work.

## 4. Remove unnecessary Sales page links

The Sales page currently contains:

- Product commissions
- Employee commissions

These appear as additional links to:

/sales/product-commissions

/sales/employee-commissions

Remove these permanent links from the ordinary Sales directory.

They are management functions and should not clutter the Sales workflow.

Preserve all functionality behind these routes.

Provide a professional Product Commissions button within Employees → Commissions.

Employee commission management is accessed through the Employees module itself.

Where appropriate, preserve individual product commission editing within the authorized Product Details interface.

STAFF must retain the approved dedicated commission-only editing functionality without gaining access to restricted product management or buying-cost information.

## 5. Correct navigation throughout the complete module

Audit all related routes, including:

- Employee directory.
- Employee registration.
- Employee editing.
- Employee details.
- Employment history.
- Daily Assignments.
- Task Types.
- Attendance.
- Commission overview.
- Daily Commission Report.
- Commission payments.
- Commission corrections.
- Commission Settings.
- Product Commissions.
- Commission workbook update.
- Workbook history.
- Commission exports.

Ensure:

- Correct application header title.
- Correct page description.
- Correct active sidebar item.
- Correct active module tab.
- No multiple unrelated sidebar highlights.
- No Sales or Customer Base highlighting for employee commission management.
- No duplicated page titles.
- Consistent navigation back to the relevant parent workspace.

The previous screenshot archive still showed inconsistent navigation on some commission and workbook pages.

Verify every route rather than only the primary overview.

## 6. Standardize all back navigation

Audit every nested page in the Employees and Commission Management workflows.

Use the existing shared HeaderBackLink or actual equivalent used in accepted Products and Sales pages.

Place back navigation consistently on the right side of the appropriate page header.

Examples:

- Employee registration → Employees directory.
- Employee editing → Employee details.
- Employee details → Employees directory.
- Commission Settings → Commissions.
- Product Commissions → Commissions.
- Commission workbook → Product Commissions.
- Workbook history → Commission workbook.

Do not create unnecessary additional header rows merely to display back navigation.

Preserve relevant filters, selected dates, pagination and search state when returning to a parent workspace where practical.

Do not rely solely on browser history when an explicit parent destination is required.

## 7. Fix the Base UI runtime console error

The following console error occurs in the commission workbook:

Base UI: A component that acts as a button expected a native button because the nativeButton prop is true. Rendering a non-button removes native button semantics, which can impact forms and accessibility. Use a real button in the render prop, or set nativeButton to false.

Stack:

- Button
- CommissionWorkbookForm
- Workbook
- WorkbookPage

Relevant route:

src/app/(app)/sales/product-commissions/workbook/page.tsx

The reported code frame points to CommissionWorkbookForm at line 21.

Reproduce the error in the actual Next.js development application.

Inspect CommissionWorkbookForm and the existing shared Button implementation.

Identify the exact invalid element composition.

If a download or navigation control renders an anchor or Next.js Link, use the correct supported non-native button composition or a properly styled semantic link.

If the control performs a form action, preserve a real native button.

Do not globally disable nativeButton semantics.

Do not suppress the console warning.

Do not modify unrelated shared Button behavior unnecessarily.

Audit the other new Employees and Commission Management components for similar problems.

Verify that the workbook template download, upload, preview, confirmation and history navigation work correctly without the console error.

## 8. Complete runtime and component audit

Inspect the actual application in development mode.

Check all related pages for:

- React console errors.
- Missing list keys.
- Invalid HTML nesting.
- Hydration errors.
- Base UI warnings.
- Invalid Button, Link, Dialog and Select composition.
- Suspense and request-time rendering errors.
- Next.js prerendering errors.
- Unhandled promise errors.
- Incorrect loading states.
- Missing labels.
- Broken focus restoration.
- Accidental form submissions.
- Disabled controls that do not become enabled correctly.

Fix genuine issues.

Do not merely suppress warnings or change tests to hide application errors.

## 9. Simplify the complete employee workflow

The client should be able to understand and use the application without understanding its underlying financial accounting architecture.

Design the ordinary workflow around these activities:

1. Register an employee.
2. Assign duties when necessary.
3. Register sales and collections through the existing modules.
4. Automatically calculate attendance and commission earnings.
5. Review daily commissions.
6. Record unpaid or partial-payment exceptions.
7. Record actual commission payments when required.
8. Review monthly employee activity and outstanding balances.

Advanced financial corrections, source evidence, settlement assumption reversals and audit records must remain available but must not dominate ordinary daily operations.

Use progressive disclosure, meaningful summaries, shared dialogs and contextual actions.

Do not hide required financial information or change accounting semantics.

## 10. Employee directory

Follow the accepted Customers directory design.

Preserve:

- Shared DataTable.
- Shared toolbar.
- Search.
- Contextual selection actions inside the table header.
- Row-click navigation.
- Exact record totals.
- Rows-per-page control.
- Pagination.
- Full-height table workspace.
- Internal table scrolling.

Do not add an Actions column.

Do not introduce unnecessary statistics cards.

Use consistent employee status presentation.

Ensure registration, editing and employee details are easy to discover.

## 11. Employee registration and editing

Review the complete registration and editing forms.

Required fields remain:

- Full name.
- NIC number.
- Primary mobile number.
- Residential address.
- Joining date.

Optional fields remain:

- Additional mobile number.
- Resignation date.

Preserve legacy incomplete-profile handling.

Keep Driver preferences understandable and compact.

Use structured form sections and responsive field grids.

Avoid excessive whitespace and unnecessarily narrow layouts.

Use the same input heights, labels, section headers, spacing and button placement as accepted application forms.

Do not introduce additional mandatory fields.

## 12. Employee profile

Simplify the employee profile header.

Display the employee name, meaningful employment status and relevant employment dates.

Keep ordinary actions easy to locate.

Move complex employment lifecycle operations into appropriate contextual dialogs or clearly separated sections.

Do not display resignation, rejoining and deactivation forms permanently inside the ordinary profile header.

Preserve:

- Employment periods.
- Resignation.
- Rejoining.
- Deactivation and reactivation.
- Required lifecycle reasons.
- Historical activity.
- Linked user account integrity.

Keep the existing Daily Activity, Sales, Collections, Commissions and Personal Information views, unless a simpler organization can preserve all required functionality.

Use the shared navigation style consistently.

## 13. Daily Activity and monthly summary

The existing Daily Activity view contains too many simultaneously visible summary metrics.

Create a clearer financial hierarchy.

Prioritize:

- Attendance summary.
- Total commission earned.
- Amount paid or settled.
- Remaining balance.

Keep confirmed payments and assumed settlements separately identifiable.

Provide secondary information such as overall outstanding balance, available credit and unresolved earnings through compact secondary summaries or appropriate details.

Do not remove these financial distinctions.

Preserve the approved Daily Activity columns:

- Date.
- Assigned tasks and actual duties.
- Attendance.
- Total commission.
- Paid / settled.
- Remaining balance.

Use compact semantic attendance indicators.

Avoid excessive wrapping.

Clicking a date must open the existing Daily Commission Report in a clear, responsive detail experience.

Use the existing statistics-toggle convention if summary visibility is configurable.

## 14. Employee Commissions tab

The employee profile Commissions tab must prioritize actual recorded commission earnings and payment history.

Remove remaining unnecessary presentation of obsolete illustrative commission functionality.

Historical assignment-rate audit evidence must remain available but should be placed within a secondary audit or history disclosure rather than occupying prominent ordinary workspace space.

Clearly present:

- Sales commission.
- Collection commission.
- Driver commission.
- Corrections.
- Confirmed payments.
- Assumed settlements.
- Outstanding balances.
- Carry-forward credits.
- Unresolved commissions.

Preserve actual historical Sales and Collections views.

## 15. Daily Assignments

Improve the assignment workflow.

Keep the ordinary inputs simple:

- Business date.
- Employee.
- Task types.

Support multiple task selection in one operation.

Use compact, consistently sized selectable task cards or shared checkbox controls.

The Driver task card must not become significantly taller than other task cards because of lengthy explanatory text.

Display relevant Driver information separately when Driver is selected.

Use the actual configured Driver amount.

Keep the existing assignment list visible alongside the entry form where screen width permits.

Use responsive stacking on narrow screens.

Preserve custom task types, editing, historical assignments and audit evidence.

## 16. Copy from Date

Make the copy workflow straightforward.

Provide a compact Copy from Date action.

Use a clear review dialog or existing shared review pattern.

Display:

- Source date.
- Destination date.
- Employees and tasks being copied.
- Existing assignments that will be skipped.
- Driver commission implications.

Preserve all existing copy rules.

Never copy attendance overrides, commission payments or historical financial transactions.

## 17. Attendance

The current inline attendance correction forms create excessively tall table rows.

Keep the attendance table compact.

Use a contextual correction dialog or another established shared interaction pattern.

Preserve:

- Automatic attendance.
- Present.
- Absent.
- Day Off.
- Leave.
- In progress.
- Not recorded.
- Not employed.
- Manual overrides.
- Reset to Automatic.
- Required reasons and audit evidence.
- Activity conflicts.

Do not change attendance calculation rules.

Ensure automatic and manual attendance are visually distinguishable.

## 18. Main Commissions workspace

This is the most important workflow for the client.

The default Commissions workspace should be a daily overview of employees and their earnings.

Use today's Asia/Colombo business date by default.

Provide compact date, employee and status filtering.

Useful status filters include:

- All.
- Outstanding.
- Partially paid.
- Confirmed paid.
- Assumed settled.
- Incomplete or unresolved.
- Manual settlement exceptions.

Use shared table and toolbar components.

Display the information necessary for ordinary daily decisions:

- Employee.
- Duties.
- Total commission.
- Confirmed payments and assumed settlement information.
- Remaining payable.
- Settlement status.

Use a responsive presentation that keeps outstanding balances and settlement status easy to find on mobile.

Clicking an employee should open the selected employee's daily commission details.

Do not force users to select an employee and navigate through multiple unrelated pages before viewing ordinary daily commission information.

Provide appropriately positioned management actions for:

- Product Commissions.
- Commission Settings, ADMIN only.
- Authorized exports.

Avoid unnecessary duplicated titles and permanent text links.

## 19. Daily Commission Report

Simplify and consolidate the Daily Commission Report.

Use a shared responsive dialog or detail workspace appropriate to the existing application.

Avoid a long page containing numerous unrelated vertically stacked forms.

The report should present:

### Primary information

- Employee name.
- Business date.
- Attendance.
- Actual duties.
- Total known commission.
- Remaining payable.

### Financial settlement summary

- Confirmed payments.
- Assumed settlements.
- Applied credits.
- Remaining payable.
- Unresolved commission warnings where applicable.

### Commission breakdown

Display the primary amounts for:

- Sales.
- Collections.
- Driver.

For Sales, show actual products, quantities and fixed unit commissions in the detail view.

For Collections, show gross collections, expenses, net basis, applied rate and earned commission.

For Driver, show the daily earning and relevant assignment evidence.

Advanced source evidence and correction history can be expanded when necessary.

### Ordinary actions

Make the following authorized actions easy to discover:

- Record payment.
- Mark an unpaid or partial-payment exception.
- Review settlement status.

### Advanced actions

Keep corrections, unknown commission resolution, assumption reversals and detailed financial history accessible through clearly identified secondary actions.

Do not make ordinary users scroll through every advanced financial operation.

Preserve all accounting distinctions.

## 20. Commission payment workflow

Keep ordinary payment recording simple.

Support:

- Full outstanding payment.
- Partial payment.
- Combined payment across outstanding dates.

Preserve the approved inputs:

- Amount.
- Payment date.

Use the existing outstanding balance to provide a clear full-payment option.

Show an understandable allocation preview for combined payments.

Display the final amount and remaining balance before confirmation.

Keep confirmation dialogs compact.

Do not introduce unnecessary fields.

Preserve payment allocation, idempotency, credits and exact monetary calculations.

## 21. Automatic settlement and exception workflow

The client normally settles employee commissions daily.

The application should prioritize identifying exceptional unpaid and partially paid dates.

Keep the ordinary workflow simple while preserving the approved financial distinction between:

- Actual confirmed payment.
- Automatically assumed settlement.
- Outstanding commission.
- Partial payment.
- Manual exception.
- Assumption reversal.
- Actual overpayment credit.

Never present assumed settlement as verified cash payment.

Make unpaid and partial exceptions easy to record before automatic settlement.

Keep the automatic settlement service inactive operationally until the production scheduler is configured and an activation date is approved.

Do not configure production infrastructure.

Do not select an activation date on the client's behalf.

## 22. Product Commissions

Provide a dedicated, professional Product Commissions management workspace accessible from Employees → Commissions.

Follow the existing Products directory UI structure.

Use shared search, filtering, table, pagination and contextual editing patterns.

Support:

- Unbranded products.
- Branded product variants.
- Individual fixed commission amounts.
- Explicit zero commission.
- Unknown commission.
- Authorized ADMIN and STAFF editing.

Keep existing permissions.

Do not expose buying prices, stock valuation or restricted inventory operations to STAFF.

Preserve posting-time commission snapshots.

Changing a product's current commission must not silently change historical sale commissions.

## 23. Commission-only Excel update

Follow the accepted Products Excel import workflow as closely as possible.

Provide consistent actions for:

- Download template.
- Upload workbook.
- Validate and preview.
- Confirm update.
- View workbook history.

Use the established shared upload, table, preview and confirmation patterns.

Do not present Workbook History as an isolated underlined text link when a shared header action is appropriate.

Provide consistent back navigation.

Preserve:

- Exact product and brand matching.
- Blank versus explicit zero commission.
- Atomic confirmation.
- Audit evidence.
- Replay protection.
- Existing catalogue data.
- Optimized workbook performance.

Fix the Base UI runtime error.

## 24. Commission Settings

Keep Commission Settings within the Employees → Commissions navigation structure.

ADMIN only.

Use consistent shared form sections for:

- Default collection commission percentage.
- Default daily Driver commission.
- Automatic settlement configuration.

Avoid duplicated page titles.

Use a consistent form width and alignment.

Clearly explain future posting-time rate behavior.

Clearly explain that automatic settlement is an assumption rather than confirmed cash payment.

Preserve required audit reasons and activation controls.

## 25. Shared UI consistency audit

Audit the entire Employees and Commission Management module against the actual accepted application standards.

Inspect and reuse the existing implementations of:

- PageWorkspace.
- PageHeader.
- HeaderBackLink.
- PageStats.
- DataTable.
- Shared table toolbar.
- Shared selection toolbar.
- Shared module navigation.
- AppSelect.
- AppSearchSelect.
- AppDatePicker.
- Shared Dialog.
- Shared Button.
- Shared form controls.
- Shared filter popovers.
- Shared status indicators.

Use the actual component names and APIs present in the repository.

Verify consistent:

- Typography.
- Input heights.
- Button heights.
- Card spacing.
- Section padding.
- Table header styling.
- Table row heights.
- Table cell alignment.
- Toolbar placement.
- Icon sizing.
- Border radius.
- Semantic colors.
- Light and dark themes.
- Currency formatting.
- Date formatting.
- Empty states.
- Loading states.

Do not create an isolated Employees design system.

## 26. Table and scrolling consistency

Follow the global table standards already established.

Preserve:

- Shared table typography.
- Exact record totals.
- Consistent rows-per-page controls.
- Consistent pagination labels.
- Internal scrolling for directory tables.
- Sticky table headers where appropriate.
- Natural mouse-wheel scrolling.
- Natural scrolling for forms and details.
- Accessible responsive table overflow.

Do not introduce unnecessary full-page scrolling for directory workspaces.

Do not force forms and detail pages into inappropriate fixed-height table layouts.

## 27. Responsive design

Review the actual application at:

- 320px.
- 390px.
- 768px.
- 1024px.
- 1440px.

Check light and dark themes.

Pay particular attention to:

- Employee profile header actions.
- Monthly summaries.
- Daily Activity table.
- Daily Assignments.
- Attendance correction.
- Commission overview.
- Daily Commission Report.
- Payment forms.
- Product Commissions.
- Workbook preview.
- Commission Settings.

Prevent unnecessary date wrapping, cramped buttons, inaccessible columns, excessive summary-card stacking and horizontal page overflow.

Preserve accessibility, keyboard interaction, focus restoration and unsaved-change protection.

## 28. Original client requirements verification

Re-read the complete original 67-section requirements document.

Verify that the implemented application allows the client to achieve all approved requirements through actual user workflows.

Do not rely solely on database models, server actions or previous unit test results.

Review the complete end-to-end process from the perspective of ADMIN and STAFF users.

If a requirement exists technically but is difficult to discover or unnecessarily complicated, improve its presentation.

If genuine approved functionality is missing, implement the missing requirement safely and verify it.

Do not invent new business requirements.

## 29. End-to-end client acceptance scenario

Use a realistic disposable database fixture.

Register three employees with different combinations of Sales, Collections and Driver duties.

Configure example product commissions:

- Washing machine: LKR 2,000 per unit.
- Refrigerator: LKR 2,500 per unit.
- Television: LKR 1,500 per unit.

Use the approved default collection rate of 10% and example Driver rate of LKR 2,000, configured through the existing settings rather than hardcoded.

### Employee A

Register a sale containing:

- Two washing machines.
- One refrigerator.
- One television.

Expected Sales commission:

LKR 8,000.

If Driver duties are confirmed for the date:

Expected total commission:

LKR 10,000.

### Employee B

Record batch Collections:

- Gross collections: LKR 30,000.
- Collection expenses: LKR 2,000.
- Net collection basis: LKR 28,000.
- Collection commission: LKR 2,800.
- Driver commission: LKR 2,000.

Expected total commission:

LKR 4,800.

Customer debt must reduce by the gross collected amounts, not the net commission basis.

### Employee C

Record an individual collection:

- Gross collection: LKR 5,000.
- Expense: LKR 1,000.
- Net collection basis: LKR 4,000.
- Commission: LKR 400.

Explicitly decline Driver duties.

Expected total commission:

LKR 400.

### Daily overview

Expected total known commission across all three employees:

LKR 15,200.

Verify attendance and actual duties.

Record a partial payment of LKR 3,000 for Employee B.

Expected remaining payable:

LKR 1,800.

Record a full payment of LKR 10,000 for Employee A.

Expected remaining payable:

LKR 0.

Verify that Employee C remains unpaid unless an authorized settlement occurs.

Verify that additional activity on the same date does not duplicate Driver commission.

Verify that the complete scenario is straightforward to perform through the actual UI.

## 30. Preserve financial safeguards

Do not redesign the existing financial architecture.

Preserve:

- Exact monetary calculations.
- Posting-time commission snapshots.
- Unknown versus zero commission.
- Collection gross and net distinctions.
- Customer debt allocation.
- One Driver earning per employee per date.
- Employment-period validation.
- Attendance override precedence.
- Commission correction audit evidence.
- Confirmed payment allocation.
- Overpayment carry-forward.
- Assumption reversals.
- Late-posting protection.
- Scheduler cutoff and catch-up rules.
- Transaction locking.
- Concurrency safeguards.
- Idempotency.
- Authorization boundaries.

Preserve the approved commission retention behavior for cancellations, returns and write-offs.

Do not change accepted financial behavior to simplify the UI.

## 31. Permissions

Verify actual ADMIN and STAFF workflows.

Preserve:

- ADMIN employee administration.
- ADMIN global commission settings.
- Authorized ADMIN and STAFF product commission editing.
- Authorized ADMIN and STAFF commission corrections.
- Authorized ADMIN and STAFF commission payments.
- Authorized commission-only workbook updates.
- Restricted detailed exports according to the approved permissions.
- Restricted employee personal information.
- Restricted inventory buying-cost information.

Hiding an action in the UI is not a substitute for server-side authorization.

Verify direct route access and server action authorization.

## 32. Preserve existing application modules

Do not redesign Customers, Sales, Products, Collections, Cancellation, Returns or Refunds.

Only make changes necessary for the Employees consolidation, shared navigation and genuine integration consistency.

Preserve all previously accepted functionality and designs.

## 33. Verification

Run the actual development application.

Verify the new navigation structure, parent back links and all affected routes.

Reproduce and resolve the reported Base UI console error.

Run targeted authenticated browser tests for the changed workflows.

Check both ADMIN and STAFF.

Run relevant production browser checks.

Run TypeScript, ESLint, Prisma consistency and git diff whitespace checks.

Run relevant financial regression tests if financial integration code is touched.

Reuse existing valid verification evidence for unchanged functionality.

Do not unnecessarily repeat every historical expensive test suite.

No additional migration should be necessary for ordinary navigation, UI and runtime bug fixes.

If a genuine missing approved requirement requires a migration, document the reason and preserve all existing migration history.

## 34. Screenshot evidence

Preserve both existing archives:

- test-results/employees-commission-management.zip
- test-results/employees-commission-ui-refinement.zip

Create a new archive:

test-results/employees-module-final-consolidation.zip

Include an index.

Capture actual loaded browser states showing:

- Consolidated Employees sidebar.
- ADMIN Employees directory.
- STAFF Employees commission access.
- Employee registration and editing.
- Employee profile.
- Daily Activity.
- Actual commission history.
- Daily Assignments.
- Copy from Date.
- Attendance correction.
- Daily commission overview.
- Daily Commission Report.
- Full payment.
- Partial payment.
- Combined payment.
- Settlement exception.
- Commission correction.
- Product Commissions.
- Commission workbook preview.
- Workbook history.
- Commission Settings.
- Sales directory without the unnecessary commission links.
- Representative mobile and dark-theme layouts.

Verify correct navigation and back actions.

Do not capture loading screens as completed evidence.

## 35. Client operating guide

Update the Employees Commission Management documentation.

Provide a concise, practical operating guide explaining:

- What the client needs to do each morning.
- When manual daily assignments are necessary.
- How Sales and Collections automatically generate earnings.
- How Driver suggestions work.
- How attendance is determined.
- How to review daily commissions.
- How to handle unpaid and partially paid employees.
- How to record combined payments.
- How to correct an incorrect commission.
- How to update product commissions individually and through Excel.
- How to review monthly employee activity.
- How to use automatic settlement once operationally configured.

Use ordinary business terminology.

Do not make the client understand internal database models or accounting implementation details.

## 36. Safety restrictions

Use disposable PostgreSQL 16 databases only.

Use the working Docker desktop-linux context and request approved execution where necessary.

Do not:

- Access or modify Neon.
- Apply production migrations.
- Execute operational cleanup.
- Delete existing products.
- Import the client's actual workbook.
- Configure production scheduling.
- Deploy.
- Commit or push.
- Reset, stash or discard existing changes.

Preserve the existing 38 migrations and frozen migration hashes unless a genuine approved missing requirement necessitates an additive migration.

Preserve the default disabled refund execution configuration.

## 37. Final completion report

Report:

- Navigation consolidation.
- Removal of unnecessary Sales links.
- STAFF access preservation.
- All back-navigation corrections.
- Exact cause and fix of the Base UI console error.
- Other runtime errors discovered and corrected.
- Shared UI components reused.
- Employee workflow simplifications.
- Commission workflow simplifications.
- Original client requirements coverage.
- End-to-end acceptance scenario results.
- Responsive and theme verification.
- Financial behavior preservation.
- Final migration count.
- Test results.
- Screenshot archive location.
- Remaining limitations.
- Any decisions made without explicit business guidance.
- Confirmation that Neon and production remain untouched.

Do not stop after producing another plan.

Do not merely adjust colors and spacing.

Complete the module consolidation, usability improvements, runtime bug fixes and practical client workflow verification.

Continue directly without unnecessary intermediate approval requests.

Only stop for a genuinely unresolved business decision that cannot safely be inferred from the existing approved requirements.
