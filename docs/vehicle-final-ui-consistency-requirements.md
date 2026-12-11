# Vehicle Management — Final Shared UI Consistency, Component Standardization and UX Refinement

## 1. Objective

Act as a senior enterprise application UI/UX designer, frontend architect and experienced Next.js developer.

The Vehicle Management module has completed its functional implementation, financial verification and initial premium UI enhancement.

However, the latest screenshot review confirms that several pages still do not consistently follow the established ISDC Manager application structure.

This task is a focused final refinement to achieve complete visual and interaction consistency with our existing Products, Employees, Customers, Sales and Collections modules.

The result must be modern, premium, compact, intuitive and exceptionally easy to operate.

Do not make the system more complicated.

Do not redesign the entire application or introduce another design system.

## 2. Review existing implementation and standards

Before making changes, read:

- `AGENTS.md`
- `docs/application-ui-standards.md`
- `docs/vehicle-management-requirements.md`
- `docs/vehicle-management.md`

Review the latest screenshot archive:

`test-results/vehicle-premium-ui-enhancement.zip`

Inspect the actual implementation of the most recently refined Products, Employees, Customers and Collections pages.

These modules are the authoritative visual and interaction references.

Pay particular attention to:

- Application header titles.
- Module navigation.
- Shared workspace structure.
- Table toolbars.
- Contextual selection actions.
- Calendar components.
- Month selection.
- Searchable dropdowns.
- Form controls.
- Statistics toggles.
- Back navigation.
- Pagination.
- Dialogs.
- Scroll ownership.

Do not invent component APIs.

Reuse the actual existing components and established implementation patterns.

## 3. Remove duplicate page titles and descriptions

This is a mandatory correction.

The application already has a shared AppHeader that displays the current page or module title and its associated description.

Do not repeat the same title and subtitle inside the page body.

The latest Vehicle screenshots still contain unnecessary body headings such as:

- Vehicle Overview.
- Vehicle Directory.
- Register Vehicle.
- Repeated explanatory descriptions.

Inspect all Vehicle pages and remove redundant page-level titles and descriptions.

Apply the same page structure used by Products and Employees.

The expected structure for module directory pages is:

1. Existing application header.
2. Shared module navigation.
3. Compact action/filter toolbar.
4. Optional collapsible statistics.
5. Main table or workspace.

For registration and editing pages, follow the existing Products and Employees form-page structure.

For Vehicle Details, preserve the actual vehicle identity where necessary, including its name, registration number and status, but do not duplicate the page-level title.

Do not remove meaningful form section headings, dialog titles, history headings or accessibility labels.

If route-specific AppHeader metadata is missing, update the existing header title-resolution mechanism rather than creating another body header.

Do not introduce another header row merely to contain a back button.

## 4. Standardize Vehicle module navigation

Preserve the three approved sections:

- Overview.
- Vehicle Directory.
- Maintenance.

Use the exact existing shared module navigation component and its established styling.

Match the Products and Employees navigation:

- Font sizes.
- Icon sizes.
- Active indicator.
- Spacing.
- Alignment.
- Hover behavior.
- Responsive behavior.

Ensure the correct active section is displayed for registration, editing, details and maintenance routes.

At narrow widths, follow the existing shared responsive navigation behavior.

Avoid unnecessary navigation wrapping and excessive vertical space.

## 5. Vehicle Overview toolbar

Remove the separate Register Vehicle header section.

Place Register Vehicle in the same toolbar as the period selector and Filters control.

Expected desktop arrangement:

Left side:

- Shared month/period selector.
- Filters.
- Reset control when applicable.

Right side:

- Register Vehicle.
- Existing compact statistics toggle at the far-right edge.

The statistics toggle must remain in the same position whether statistics are visible or collapsed.

Do not create a separate statistics title.

Do not place Register Vehicle on an independent row on desktop.

Use the existing shared toolbar layout and spacing.

On mobile, allow intelligent wrapping while keeping the controls compact and easy to operate.

## 6. Preserve and refine the Overview comparison table

Preserve the client's approved transposed table:

- Vehicles across the top.
- Vehicle information down the left.

Keep the existing information groups:

- General Information.
- Maintenance.
- Driver Assignments.
- Monthly Expenses.

Improve the visual distinction between group headings and ordinary data rows.

Use subtle section backgrounds and consistent typography.

Preserve the sticky first column and appropriate sticky table header.

Ensure horizontal scrolling does not cause sticky-cell overlap, transparent backgrounds or content clipping.

The first column must remain useful on mobile without occupying nearly the entire viewport.

Long vehicle names must wrap or truncate safely.

Vehicle names must continue opening the corresponding Vehicle Details.

Do not replace the comparison table with individual vehicle cards.

Do not change existing financial calculations or assignment-count definitions.

## 7. Standardize all date components

This is a mandatory requirement.

Inspect the actual shared date picker used by the established Products, Sales and Employees forms.

Reuse the same AppDatePicker implementation and its supported configuration.

Audit every date field throughout the Vehicle module and its integrations, including:

- Vehicle registration dates.
- Vehicle editing dates.
- Last maintenance date.
- Next maintenance date.
- Record Maintenance date.
- Manual next maintenance date.
- Separate maintenance scheduling date.
- Driver assignment date.
- Vehicle expense date.
- Historical correction dates, where applicable.

Remove unnecessary Vehicle-specific date picker implementations and inconsistent native date controls.

Do not simply create another component that looks similar to AppDatePicker.

Reuse the actual shared implementation.

Preserve all existing date restrictions, required/optional rules, validation and Asia/Colombo date handling.

Use the existing human-readable date format consistently.

Do not introduce UTC/local-date conversion errors.

## 8. Standardize month and period selection

Inspect the existing month-selection experience in Employees Daily Activity, commission reports and other period-based pages.

Reuse the existing shared period selector if it supports the required behavior.

Apply the same month-selection component to:

- Vehicle Overview.
- Driver History.
- Vehicle Expenses.
- Other Vehicle period-based views where applicable.

The month selector should have consistent:

- Trigger appearance.
- Previous/next navigation.
- Month/year selection.
- Date formatting.
- Button dimensions.
- Keyboard behavior.
- Responsive positioning.

Preserve URL-backed period state and browser back/forward behavior.

If the existing shared component genuinely lacks a required capability, extend it in a backward-compatible manner.

Do not create multiple independent month picker implementations.

Do not replace a month-period filter with an ordinary day-selection calendar.

## 9. Standardize dropdowns and searchable selectors

Audit all Vehicle dropdowns and selection controls.

Use the existing AppSelect, AppSearchSelect and other established shared selection components as appropriate.

Examples include:

- Vehicle type.
- Employee selection.
- Vehicle selection.
- Expense type.
- Maintenance interval.
- Vehicle status filters.
- Maintenance status filters.
- Expense attribution vehicle.
- Existing historical correction selectors.

Use searchable selectors where the option list can become large.

Use ordinary shared dropdowns for short, fixed option lists.

Preserve the existing selected-label behavior, keyboard navigation, empty states and disabled states.

Do not introduce native select elements or custom dropdowns where an established shared component already provides the required behavior.

## 10. Vehicle Directory — exact shared table structure

The Vehicle Directory must follow the same table structure and interaction behavior as Products and Employees.

Reuse the actual shared:

- PageWorkspace.
- DataTable.
- DataTable toolbar.
- Filter popover.
- Selection toolbar.
- Pagination footer.
- Rows per page control.

Do not maintain a separate Vehicle-specific directory table implementation when the shared DataTable supports the required behavior.

Preserve existing vehicle columns and meaningful maintenance information.

Use the global table typography, padding, row height and alignment standards.

The table should fill the available workspace height.

Use internal table scrolling, sticky table headers and the established fixed pagination footer.

Do not introduce unnecessary page-level scrolling for the directory.

## 11. Vehicle Directory checkbox selection

Add checkbox selection using the existing shared DataTable selection implementation.

Requirements:

- Checkbox column at the beginning of each row.
- Header checkbox.
- Correct indeterminate state.
- Exact selection counts.
- Correct selection behavior across pages.
- Existing shared selection reset behavior.
- Stable vehicle IDs.
- Correct selection behavior after filtering, navigation and refresh.

Follow the actual Products and Employees implementation.

Do not create an independent checkbox-selection system.

Checkbox interactions must not accidentally open Vehicle Details.

Ordinary row clicks should continue opening Vehicle Details.

## 12. Contextual selection toolbar

When one or more vehicles are selected, use the existing shared contextual selection toolbar inside the table header.

Do not display the contextual toolbar above the search/filter toolbar.

Do not add a separate Actions column.

For one selected vehicle, provide applicable authorized actions:

- Eye icon — View Vehicle.
- Pencil icon — Edit Vehicle.
- Archive icon — Deactivate Vehicle, when active.
- RotateCcw icon — Reactivate Vehicle, when inactive.
- X icon — Clear selection.

Use the same icon dimensions, button variants, tooltips, spacing and semantic colors as Products and Employees.

For multiple selected vehicles, display the correct selection count and Clear Selection.

Do not enable single-record actions when multiple records are selected.

Do not introduce unsupported bulk lifecycle operations.

If an existing authorized bulk action already exists, preserve its established behavior.

Keep search, filters, registration and other ordinary toolbar controls accessible while records are selected.

Do not shift or hide unrelated controls when selection changes.

## 13. Vehicle deletion and lifecycle safety

Do not introduce permanent vehicle deletion.

Vehicles may contain historical:

- Driver assignments.
- Sales associations.
- Collection associations.
- Maintenance records.
- Vehicle expenses.
- Commission-related evidence.
- Lifecycle audit history.

Use the existing safe Deactivate and Reactivate operations.

Reuse the existing confirmation dialog and required reason rules.

Preserve all historical records.

Do not introduce a fake Delete button that actually performs deactivation.

Use accurate action labels and icons.

Do not modify lifecycle permissions or server-side safeguards.

## 14. Directory search, filters and registration action

Place the following controls in the existing shared directory toolbar:

- Search.
- Filters.
- Register Vehicle.

Use the exact shared layout conventions.

Preserve existing search by vehicle name and registration number.

Preserve maintenance and active/inactive filters.

Ensure Clear All resets applicable filters without unexpectedly clearing the independent search query.

Use the established active-filter count and reset behavior.

Keep the Register Vehicle button in the same toolbar rather than creating a separate page-header action.

Remove duplicate registration buttons.

## 15. Shared pagination and table standards

Match Products, Employees and Customers exactly.

Preserve the established wording:

Showing 1–20 of 100 records

Page 1 of 5

Use actual filtered record totals.

Use the existing shared page-size options.

Do not hardcode an alternative set of page sizes.

Preserve the global table standards:

- Data font size: 12px.
- Data line height: 16px.
- Header font size: 11px.
- Header line height: 16px.
- Header weight: 600.
- Baseline row height: approximately 48.5px.
- Existing shared cell padding.
- Natural expansion for multiline content.

Do not create Vehicle-specific typography overrides that conflict with the global standards.

## 16. Maintenance directory consistency

Review the dedicated Maintenance directory, which is not adequately represented in the latest screenshot archive.

Use the same shared directory structure, toolbar, filters, pagination and table styling where appropriate.

Remove duplicate page titles and descriptions.

Make overdue, due-today and due-soon vehicles easy to identify.

Preserve the existing maintenance status definitions and warning-only behavior.

Where selection is useful, use the shared contextual selection pattern and expose only existing authorized actions.

Do not add meaningless checkboxes to read-only historical tables.

Keep completed maintenance history separate from upcoming maintenance scheduling.

Do not introduce additional workflow stages.

## 17. Registration and Edit Vehicle forms

Follow the existing Product and Employee registration/editing page structure.

Remove duplicate body page titles and descriptions.

Use the established shared back-navigation placement.

Organize the existing fields into compact, meaningful sections:

- Vehicle Information.
- Maintenance Information.
- Additional Information.

Use existing shared form labels, inputs, dropdowns and calendars.

Use available desktop width appropriately.

Avoid both excessively narrow centered forms and excessively stretched individual inputs.

Use responsive multi-column layouts where appropriate.

Keep optional maintenance dates genuinely optional.

Do not fabricate historical maintenance records.

Preserve validation, unsaved-change protection and successful submission behavior.

Ensure Edit Vehicle displays all current values correctly.

Capture the actual open Edit Vehicle form in the final evidence.

## 18. Vehicle Details — simplify header and actions

The latest screenshots still show a separate bordered action container containing several competing buttons.

Simplify this presentation using the established Product and Employee detail-page patterns.

Preserve a compact vehicle identity area containing:

- Vehicle name.
- Registration number.
- Vehicle type.
- Active/inactive status.

Place the contextual back link in the established right-side position.

Avoid repeating the same page title in both the AppHeader and page body.

Keep frequently used actions immediately discoverable:

- Record Maintenance.
- Assign Driver.
- Record Expense.
- Edit Vehicle.

Use appropriate primary and secondary button variants.

Place less frequent lifecycle actions in the existing secondary action pattern.

Do not make deactivation visually compete with ordinary daily operations.

Avoid duplicate Record Maintenance or Record Expense buttons within the same visible workspace unless there is a clear contextual benefit.

Preserve all existing functionality.

## 19. Vehicle Details section navigation

Preserve the existing sections:

- Driver History.
- Maintenance.
- Expenses.
- Information.

Use the established detail-page navigation pattern from Products and Employees.

Ensure the selected tab matches the content actually displayed.

Some screenshot evidence appears to have been captured during section transitions, with the filename, selected tab or visible content not consistently matching.

Verify the final settled state before capturing evidence.

Avoid excessive wrapping on mobile.

Preserve browser navigation and refresh behavior.

Do not require users to scroll through unrelated historical sections.

## 20. Compact maintenance summary

Refine the three existing maintenance summary cards:

- Last Maintenance.
- Next Maintenance.
- Maintenance Status.

Match the established shared card styling.

Use compact icons, typography and spacing.

On mobile, avoid three unnecessarily tall full-width cards when a compact responsive arrangement can display the same information clearly.

Do not reduce text to unreadable sizes.

Preserve readable dates and unknown-state labels.

Ensure long dates and status labels do not overflow.

## 21. Mobile statistics improvements

The latest mobile Overview screenshots show four statistics cards occupying most of the initial viewport.

Improve the responsive statistics layout.

Use the existing PageStats and StatCard responsive behavior.

Where space permits, use a compact two-column arrangement.

At very narrow widths, use the most readable compact arrangement supported by the shared components.

Ensure large LKR amounts remain readable without clipping.

Keep the statistics toggle accessible.

Do not force users to scroll through oversized statistics cards before reaching the comparison table.

Do not create a separate Vehicle-only statistics system.

## 22. Maintenance dialog refinement

Preserve the existing maintenance form and approved scheduling options.

Improve:

- Field alignment.
- Shared date picker consistency.
- Cost input styling.
- Description field sizing.
- Scheduling option cards.
- Interval selection.
- Calculated next maintenance date presentation.

The calculated next maintenance date must be easy to see before submission.

Do not allow it to become hidden behind the dialog footer.

Only display fields relevant to the selected scheduling option.

Use the existing authoritative calendar-month calculation.

Do not introduce a second conflicting calculation.

Preserve unknown cost versus confirmed zero cost.

Preserve all existing scheduling validation.

## 23. Calendar and dropdown positioning inside dialogs

Review the latest maintenance calendar screenshots carefully.

Some mobile captures show the calendar covering much of the form, and some appear to show a transitional or partially transparent popover.

Determine the actual settled behavior in the browser.

Use the established shared component portal, collision-handling and positioning mechanisms.

Verify:

- Calendar fully visible within the viewport.
- Dropdown fully visible.
- Appropriate placement above or below the trigger.
- Correct stacking order.
- Opaque, readable popover surfaces.
- No clipping by the dialog.
- Correct Escape behavior.
- Correct focus restoration.
- Correct behavior when the dialog scrolls.
- No persistent scroll lock after closing.

A calendar popover may temporarily cover nearby form fields; this is normal when space is limited. The important requirement is that it remains fully usable and dismisses correctly.

Do not introduce arbitrary global z-index increases, overflow hacks or forced reloads.

## 24. Driver assignment dialog

Simplify the existing driver assignment dialog.

Use the shared date picker and searchable employee selector.

Keep vehicle context clearly visible.

The current preview can contain several long explanatory messages and vehicle-association details.

Present the essential information compactly.

For example:

- Driver duty already exists for this date.
- Daily Driver commission will not be duplicated.
- This vehicle will be added to the existing assignment.

Use a neutral informational presentation for ordinary expected behavior.

Reserve amber warnings for genuine issues requiring attention.

Preserve existing association details where necessary.

Do not hide meaningful commission or assignment consequences.

Do not change any driver-assignment or commission rules.

## 25. Expense recording and expense history

Standardize the expense recording dialog using shared:

- Date picker.
- Expense-type selector.
- LKR amount input.
- Description field.
- Optional reference field.
- Dialog footer.

Keep the collection-expense attribution reminder concise.

Do not make the user read excessive explanatory text during ordinary expense recording.

Improve the Expenses section summary cards and history table.

Ensure all financial values:

- Use consistent LKR formatting.
- Align correctly.
- Remain readable at narrow widths.
- Do not clip or overflow.

Preserve the distinction between standalone expenses, maintenance expenses, individual collection expenses and batch collection expenses.

Preserve unknown maintenance-cost indicators.

Do not duplicate financial records or change expense calculations.

## 26. Historical information and empty states

Use consistent shared table styling for:

- Driver History.
- Maintenance History.
- Expense History.
- Schedule History.
- Other applicable historical views.

Do not add selection checkboxes to read-only financial or audit records without a meaningful supported action.

Improve empty states using the existing shared patterns.

Use concise messages.

Do not introduce oversized empty-state cards or unnecessary illustrations.

Where appropriate, provide an existing authorized action to create the first record.

Preserve historical source evidence and audit information.

## 27. Toast and notification presentation

The latest mobile screenshots show stacked success notifications covering substantial portions of the page and, in some cases, the dialog header.

Review the existing shared notification implementation.

Ensure successful operations produce one meaningful notification per operation.

Prevent accidental duplicate notifications caused by rerendering, refresh or replay.

Do not remove important error or success feedback.

Use existing shared notification positioning and duration conventions.

If a shared notification improvement is necessary, keep it narrowly scoped and backward-compatible.

Do not change the previously approved success-notification duration for New Sale registration.

Capture visual evidence after temporary notifications have settled, unless the screenshot specifically demonstrates notification behavior.

## 28. Sales, Collections and Employee integration consistency

Inspect the existing Vehicle-related controls within:

- New Sale.
- Individual Collection.
- Batch Collection.
- Employee Daily Assignments.

Ensure they reuse the same shared searchable vehicle selector and date components.

Keep optional vehicle selection simple.

Avoid unnecessary explanatory text.

Preserve:

- Driver suggestions.
- Explicit not-driving choices.
- Multiple vehicle associations.
- Optional vehicle association.
- Expense attribution.
- Existing commission behavior.
- Batch keyboard-first workflow.
- Shared batch context.
- Existing zero-amount expense parser correction.

Do not redesign unrelated Sales, Collections or Employees functionality.

## 29. Responsive and scrolling requirements

Preserve the established application scroll architecture.

Directory pages must use their intended full-height workspace and internal table scrolling.

Registration, editing and details must use the intended natural page scroll owner.

Dialogs must use bounded internal scrolling where necessary.

Test actual DOM behavior and real wheel/touch scrolling.

Verify all important lower sections and final action buttons remain accessible.

Test realistic viewport sizes:

- 320px.
- 375px.
- 390px.
- 768px.
- 1024px.
- 1366 × 768.
- 1440 × 600.
- 1440 × 900.
- 1920px.

Ensure no application-level horizontal overflow.

Do not introduce global overflow changes, forced reloads, arbitrary timeout resets or blanket scroll-lock removal.

The previously reported intermittent application scrolling issue remains a separate unresolved investigation.

Do not claim it is resolved unless reproduced and verified.

## 30. Runtime stability preservation

Preserve the previous corrections for:

- Next.js request-time data access outside Suspense.
- Controlled/uncontrolled input warnings.
- Month filter synchronization.
- React key warnings.
- Base UI nativeButton warnings.
- Hydration issues.

Do not remove authentication checks.

Do not cache private operational data to suppress runtime errors.

Do not disable instant navigation.

Run the actual Turbopack development server and inspect browser console output.

The existing `/users` and `/settings` prefetch 404s relate to routes reported as absent from the current checkout.

Document them separately if they remain.

Do not create incomplete placeholder modules or redesign unrelated sidebar navigation merely to suppress these warnings.

Settings and User Management will be addressed through their appropriate development work.

## 31. Preserve business and financial behavior

This is a final UI consistency and usability refinement.

Do not change:

- Vehicle registration rules.
- Vehicle lifecycle rules.
- Maintenance calculations.
- Maintenance scheduling behavior.
- Driver duty behavior.
- Driver commission calculations.
- Canonical vehicle associations.
- Sales behavior.
- Collection behavior.
- Employee assignment behavior.
- Expense ownership.
- Expense attribution.
- Financial reconciliation.
- Idempotency.
- Concurrency safeguards.
- Transactional rollback.
- Existing ADMIN and STAFF permissions.
- Historical records.
- Audit evidence.

Do not introduce new database models or migrations.

The migration count must remain 39.

## 32. Actual browser verification

Use disposable PostgreSQL 16.

Run authenticated development and production browser verification.

Mandatory checks:

1. Overview has no duplicate body title or description.
2. Register Vehicle appears in the same desktop toolbar as the period selector and Filters.
3. Statistics toggle remains in its established far-right position.
4. Overview month selection works correctly.
5. Overview horizontal scrolling works.
6. Vehicle Directory matches the shared table structure.
7. Single-row checkbox selection works.
8. Multiple-row selection works.
9. Header checkbox and indeterminate state work.
10. Selection across pages follows the shared behavior.
11. View Vehicle contextual action works.
12. Edit Vehicle contextual action works.
13. Deactivate and Reactivate actions follow existing safe behavior.
14. Search and filters remain accessible during selection.
15. Clear selection restores the ordinary table header.
16. Registration form uses shared controls.
17. Edit Vehicle form uses shared controls.
18. Maintenance directory renders correctly.
19. Vehicle Details navigation works.
20. Shared calendar works inside maintenance dialogs.
21. Driver assignment uses shared selectors.
22. Expense recording uses shared controls.
23. Month state survives browser navigation.
24. Mobile layouts remain usable.
25. Dark theme remains consistent.
26. Short-height dialogs expose all required controls.
27. Lower page content and form actions remain accessible.
28. Existing Sales, Collections and Employee integrations remain functional.

Use actual interactions, not only screenshots of initial page states.

Test ADMIN and STAFF permissions.

Capture console warnings, errors and uncaught exceptions.

Do not report unexecuted tests as passed.

## 33. Screenshot evidence requirements

Create a new archive named:

`vehicle-final-ui-consistency.zip`

Include at least 35 meaningful, settled-state browser screenshots.

Mandatory evidence:

- Overview without duplicate body title.
- Overview compact toolbar.
- Overview statistics visible.
- Overview statistics collapsed.
- Overview month picker.
- Overview horizontal scrolling.
- Vehicle Directory normal state.
- Vehicle Directory single selection.
- Vehicle Directory multiple selection.
- Vehicle Directory contextual actions.
- Vehicle Directory pagination.
- Vehicle Directory filters while selected.
- Registration form.
- Actual Edit Vehicle form.
- Dedicated Maintenance directory.
- Vehicle Details.
- Driver History.
- Maintenance section.
- Expenses section.
- Vehicle Information.
- Shared date picker open.
- Maintenance dialog.
- Calculated next maintenance date.
- Separate scheduling dialog.
- Driver assignment dialog.
- Expense recording dialog.
- Lifecycle confirmation.
- Mobile Overview.
- Mobile directory selection.
- Mobile registration and editing.
- Mobile maintenance calendar.
- Short-height desktop.
- Dark theme.
- Lower form content and accessible submit buttons.

Include INDEX.md with accurate screenshot descriptions.

Wait for route transitions, loading states and animations to settle before taking screenshots.

Do not use misleading filenames or capture the previous tab's content under the next tab's filename.

## 34. Preserve existing evidence archives

The previous implementation accidentally removed `vehicle-management.zip` because Playwright cleared its test-results output directory.

Prevent this from happening again.

Before running browser tests:

- Identify the actual Playwright output directory.
- Preserve existing accepted screenshot archives.
- Keep persistent evidence archives outside directories automatically cleared by Playwright.
- Use an isolated output directory for new browser runs.
- Verify existing archive checksums before and after testing where applicable.

Do not delete or overwrite:

- `vehicle-premium-ui-enhancement.zip`.
- Other accepted module evidence archives.
- Existing documentation.

The original `vehicle-management.zip` was previously uploaded to ChatGPT and can be restored manually if required.

Do not claim it has been recovered unless the actual file has been restored and verified.

Use a persistent evidence location consistent with the repository structure.

## 35. Final validation

Run:

- TypeScript.
- Targeted ESLint.
- Prisma validation.
- Relevant Vehicle and expense utility tests.
- Database-safety tests.
- Relevant browser regression tests.
- Fresh production build.
- git diff --check.

Preserve previously accepted financial verification evidence.

Do not unnecessarily repeat the complete historical migration matrix because no schema changes are permitted.

Update `docs/vehicle-management.md`.

Update shared UI standards only where a genuine reusable convention has been clarified or improved.

## 36. Strict boundaries

Do not access the operational Neon database.

Do not apply migrations to the operational database.

Do not execute cleanup scripts.

Do not deploy.

Do not configure production schedulers.

Do not commit or push.

Do not reset, stash or discard existing work.

Do not introduce unrelated functionality.

Preserve all 39 migrations.

Do not request additional approval for ordinary visual design decisions.

Proceed independently unless a genuine unresolved business-policy decision is encountered.

## 37. Final acceptance standard

The Vehicle module must visually and behaviorally match our established Products and Employees modules.

A user should immediately recognize the same:

- Calendar.
- Dropdown.
- Table.
- Checkbox selection.
- Contextual actions.
- Toolbar.
- Pagination.
- Navigation.
- Form structure.
- Dialogs.
- Notifications.

The application should feel like one professionally designed system.

Remove unnecessary titles, descriptions, containers, repeated actions and visual clutter.

Improve usability rather than adding more interface elements.

Do not consider the task complete merely because the production build passes.

Review the actual rendered pages and correct remaining inconsistencies.

## 38. Final delivery report

Provide a concise report containing:

- Duplicate headers removed.
- Shared date and dropdown components reused.
- Overview toolbar corrections.
- Directory selection implementation.
- Contextual actions implemented.
- Additional UI improvements.
- Responsive verification.
- Actual browser workflows tested.
- Console results.
- Validation results.
- Screenshot archive location.
- Existing evidence preservation results.
- Migration count.
- Remaining limitations.

Complete the implementation and verification.

Do not stop after producing another implementation plan.