# Client Meeting Changes — Products Management and New Sale Registration Improvements

## Implementation checkpoint (2026-12-07)

The implementation is in progress and the current workspace includes accepted changes from earlier phases. Product inventory now exposes safe per-variant brand reassignment only when the variant has no stock or dependent operational identity; duplicate brands are rejected and historical records are not transferred. Brand Details offers **Add Product**, with a preselected-brand new-product path and a searchable existing-product path that reuses the existing Add Brand Variant form. Existing-product search includes only active branded products that do not already contain that brand; server safeguards remain authoritative. Product Details places **Add Stock** between Deactivate and Product Directory, routes to the existing Receive Stock workflow, preselects a sole eligible item and asks the user to choose when multiple active variants are eligible.

Register New Sale includes a persistent inline success state for a confirmed successful no-match check, retains the existing matching-record dialog, capitalizes entered name word starts on blur without lowercasing internal characters, starts payment inputs empty, and uses exact minor-unit numeric steppers. Successful server registration redirects with a unique reset key, resets the sale form and displays a five-second toast; the toast scroll reset targets `main.relative`, the application's natural scroll owner. Failed submission remains on the form with entered values.

Verification results: Docker diagnostics required approved execution because the sandbox could not read `%USERPROFILE%\\.docker`; `desktop-linux` was running with zero containers before the isolated run. The existing harness used disposable PostgreSQL 16 and completed historical upgrades through migration 38. The Product and Inventory authenticated application review passed (desktop main flow and mobile responsive flow, 2 passed; 6 optional fixture-dependent tests skipped), including brand editing, both Brand Details Add Product paths, Add Stock and Receive Stock. Sale registration passed on desktop and mobile (2 passed; 4 opt-in Driver/catalogue fixture tests skipped), including empty payment defaults, capitalization, stepper adjustments, one committed sale, reset state, the five-second toast configuration and rendered `main.relative` scroll reset. A production build completed successfully during the verification run. TypeScript, targeted ESLint, Prisma validation and `git diff --check` passed. The compact screenshot archive is `test-results/client-meeting-products-sales-improvements.zip`; it includes a state index and newly generated screenshots. No database migration was added; the migration count remains 38. Existing inventory and sale integration checks passed; no financial policies were changed. The intermittent client-side navigation clipping issue remains unresolved and is not claimed fixed.

## 1. Scope

Following the latest client meeting, implement the approved usability improvements to the Products module and Register New Sale workflow.

The current Employees module UI is accepted for now.

Do not perform further Employees UI redesign.

The intermittent client-side navigation clipping issue was not reproduced during the previous investigation. Preserve the new scroll regression tests and documented scroll architecture, but do not claim that the intermittent issue has been resolved.

Focus on the following client-requested changes.

## 2. Existing project standards

Read:

- AGENTS.md
- docs/application-ui-standards.md
- docs/products-inventory-closure.md
- docs/deferred-inventory.md
- docs/employees-commission-management.md

Inspect the actual current implementation and shared components.

Preserve all previously accepted working-tree changes.

Follow the existing Products, Sales, Customers and Collections UI standards.

Reuse existing shared components, navigation, form controls, dialogs, server actions and validation wherever possible.

Do not introduce a separate visual design system.

# PART A — PRODUCTS MODULE

## 3. Allow brand editing in the product editing workflow

Currently, when editing a product, the brand cannot be edited through the ordinary Edit Product interface.

The client requires a brand-editing option.

Inspect the existing Product, ProductBrand and Brand models, product editing workflows and any previously implemented safe brand-reassignment functionality.

Expose an appropriate searchable brand-editing control within the existing product editing workflow.

For products with multiple branded variants, make it clear which variant is being edited.

Do not present a single ambiguous brand field that could accidentally replace all existing variants.

Reuse AppSearchSelect or the established searchable selector.

Allow searching and selecting from existing eligible brands.

Preserve existing product names, categories, prices, inventory and commissions.

## 4. Protect product and brand identity

Brand editing must not corrupt historical operational records.

Reuse the existing safe brand-reassignment rules if already implemented.

For a genuinely unused variant with no stock or dependent operational history, permit authorized reassignment to another eligible brand.

Perform server-side validation, stale-state checks and appropriate locking.

Prevent duplicate product-brand combinations.

Do not silently merge variants.

Do not transfer stock, buying-cost valuation, historical sales, returns, commissions, inventory movements or price history to a different product identity.

If an existing variant cannot safely be reassigned because it has stock or dependent history:

- Explain the restriction clearly.
- Provide access to the existing safe Add Brand Variant workflow.
- Preserve the original variant and its historical records.
- Allow existing lifecycle operations where appropriate.

Do not silently deactivate or replace the original variant.

If the client intends to reclassify a variant that already has operational history, that is a separate business decision. Do not invent a historical data-rewriting policy.

Changing a brand's display name remains the responsibility of the existing Brand editing workflow.

Preserve ADMIN-only product and inventory management permissions.

## 5. Add Product button on Brand Details

When viewing an individual Brand Details record, add a clearly visible Add Product button.

Place it in the existing shared page header alongside the appropriate brand management and back-navigation actions.

Use the established shared Button styling and suitable Plus icon.

Do not create a duplicate page header.

Clicking Add Product should open the existing product registration workflow with the current brand automatically selected.

The selected brand must be visible and understandable.

The user should not need to search for the same brand again.

Validate the supplied brand server-side.

Do not rely on URL parameters as authorization or trusted data.

## 6. Support existing and new products from Brand Details

The Brand Details Add Product workflow should allow the user to:

- Register a genuinely new product associated with the current brand.
- Associate the current brand with an existing eligible product through the existing Add Brand Variant workflow.

Reuse the current product registration and variant creation functionality.

Do not duplicate the underlying creation logic.

Prevent duplicate product identities and duplicate product-brand combinations.

Preserve existing product structure rules.

Do not automatically convert an unbranded product into a branded structure if existing stock or operational history makes that conversion unsafe.

If such a conversion is restricted, explain the existing restriction and use the approved alternative workflow.

Preserve:

- Selling price.
- Buying-price and cost restrictions.
- Sales commission configuration.
- Optional opening stock.
- Deferred inventory initialization.
- Unknown versus zero stock.
- Unknown versus zero cost.
- Unknown versus zero commission.
- Existing audit and inventory movement rules.

After successful registration, provide appropriate navigation back to the originating brand record.

The normal Products registration workflow must continue working independently.

## 7. Add Stock button on Product Details

Currently, the Brand Inventory table inside Product Details contains an Actions dropdown with a Receive Stock option.

The client wants an additional convenient page-level button.

Add a button labeled:

Add Stock

Place it in the existing Product Details header, specifically between:

- Deactivate.
- Product Directory.

Use the existing shared button styling and a suitable stock-related icon.

Maintain consistent button spacing, alignment and responsive behavior.

Do not introduce a separate header row.

Preserve the existing Receive Stock action in the Brand Inventory table.

## 8. Reuse the existing Receive Stock workflow

The new Add Stock button must navigate to the existing Receive Stock page.

Do not create a new inventory receipt implementation.

Use the current product context.

For an unbranded product:

- Preselect the product's existing inventory item.

For a product with exactly one eligible branded variant:

- Preselect the product and eligible variant.

For a product with multiple eligible branded variants:

- Allow the user to select the appropriate variant using the existing searchable selection pattern.
- Keep the current product context.
- Do not arbitrarily choose a brand.

If the existing receipt workflow requires an exact variant before navigation, use a compact shared selection dialog or the existing suitable selector.

Avoid unnecessary intermediate steps.

If the product has no eligible inventory item for ordinary stock receiving, follow the existing availability restrictions.

Do not bypass deferred inventory initialization requirements.

Preserve:

- Existing stock receipt validation.
- Buying cost and selling price behavior.
- Weighted-average costing.
- Unknown inventory safeguards.
- Receipt dates.
- Audit history.
- Idempotency.
- Transaction locking.
- Existing ADMIN authorization.

# PART B — REGISTER NEW SALE

## 9. Customer record verification: no matching records

Currently, clicking Check Record opens the customer verification modal even when no matching customer records are found.

The client does not want a modal for this successful no-match result.

Change the presentation so that when the existing server-side verification successfully completes and returns no matching customer records:

- Do not open the matching-record modal.
- Display a persistent inline success message near the Check Record controls.
- Use the existing light semantic green success styling.
- Include a suitable success icon if consistent with existing UI patterns.

Use the following message:

No matching customer records found. You may proceed with the new sale registration.

Keep the message compact and professional.

Do not display it as a temporary toast.

Do not create an unnecessarily large alert card.

## 10. Verification message lifecycle

The successful no-match message must remain visible during ordinary completion of the sale form.

Do not remove it merely because the user:

- Selects products.
- Changes quantities.
- Changes unit prices.
- Enters payment-plan information.
- Selects a salesman.
- Enters unrelated sale information.
- Scrolls the page.

Clear or replace the message when:

- The user checks the customer record again.
- The user changes customer information that affects the verified matching identity.
- The form is successfully submitted and reset.
- The user explicitly resets the form.

Preserve the existing verification validity and stale-result safeguards.

Use the actual identity fields currently used by the matching implementation.

Do not unnecessarily invalidate verification when unrelated fields change.

Do not display an old success result for a newly entered customer.

If verification fails because of a network, database or server error, display the appropriate error state rather than treating the failure as a successful no-match result.

## 11. Preserve the matching-record modal

When the existing verification finds matching customer records, retain the current modal and all approved matching-record workflows.

Do not redesign or remove the existing modal.

Preserve:

- Existing customer matching.
- Existing customer selection.
- Duplicate-customer protection.
- Customer verification requirements.
- Existing approval workflows.
- Existing profile-update safeguards.
- Server-side validation.
- Existing form enablement rules.

Only remove the unnecessary modal for a genuine successful no-match result.

The existing Product Information and other dependent fields must become enabled according to the same approved verification rules.

## 12. Automatically capitalize customer names

In the New Sale form, automatically capitalize the first letter of each word entered in the Customer Name field.

Examples:

kasun perera → Kasun Perera

enuka pinsara → Enuka Pinsara

mohamed rizwan → Mohamed Rizwan

k. a. silva → K. A. Silva

Apply the formatting naturally during typing or at an appropriate input event.

Ensure:

- No cursor jumping.
- No interruption while typing.
- No unexpected removal of spaces.
- No destructive modification of initials.
- No destructive modification of apostrophes or hyphens.
- Support for pasted names.
- Support for Unicode and non-English names.
- Preservation of intentionally entered internal capitalization where appropriate.

Do not force every other character to lowercase.

Do not rename an existing verified customer's stored profile merely because it is selected in the sale form.

Apply formatting to new or manually edited customer name input.

Preserve existing name validation and customer matching behavior.

## 13. Initially empty Advance Payment field

The Advance Payment field currently defaults to a visible numeric zero.

The client wants the input to be empty initially so that the amount can be entered immediately.

Change the initial controlled input value to an empty string or the equivalent supported by the current form implementation.

Use an appropriate placeholder such as:

Enter amount

Do not display a default zero as the actual input value.

For calculation purposes, an empty advance payment continues to represent zero.

The server must safely normalize an empty advance payment to zero.

Preserve the existing Decimal and exact-money validation.

Do not make advance payment mandatory.

The user must still be able to explicitly enter zero.

Do not change advance-payment accounting or customer debt calculation.

## 14. Initially empty Monthly Installment field

Apply the same initial empty-input behavior to the Monthly Installment field.

Do not display a default zero as the actual input value.

Use an appropriate placeholder.

For live calculation purposes, an empty value may be treated as zero.

However, preserve existing submission validation:

- If a remaining balance exists, a valid positive monthly installment amount is required.
- If the sale is fully paid, a monthly installment amount is not required.

Do not create zero-value installment schedules.

Preserve the existing installment count, final installment calculation and maximum schedule limits.

## 15. Quantity increase and decrease controls

The product quantity field must provide convenient increase and decrease controls.

Requirements:

- Default quantity: 1.
- Increment: 1.
- Decrement: 1.
- Minimum quantity: 1.
- Quantity must be a positive integer.

The decrease control must stop at 1.

Disable the decrease control when the current quantity is 1.

Never allow the decrease operation to produce zero or a negative quantity.

Preserve existing stock availability restrictions.

For known stock, prevent the increment control from exceeding the available quantity after accounting for existing draft sale items.

For deferred or unknown stock, preserve the existing approved quantity and validation rules.

Do not interpret unknown stock as zero stock.

Allow direct manual quantity entry with appropriate validation.

Temporary empty input while editing may be supported, but an invalid quantity must not be added or submitted.

Use the existing shared numeric input styling.

If a suitable shared quantity control already exists, reuse it.

## 16. Unit Price increment and decrement

The product Unit Price field must support:

- Increase by LKR 50.
- Decrease by LKR 50.

Do not increment or decrement by cents.

Preserve the current automatically selected product selling price.

Preserve manually negotiated selling prices.

The increment is a relative adjustment to the current value.

For example:

125,025 → 125,075 when increased.

125,025 → 124,975 when decreased.

Do not automatically round the current amount to a multiple of 50.

Prevent the decrease control from producing an invalid zero or negative selling price.

Preserve exact-money validation and the existing supported price precision.

Preserve ADMIN-only below-cost warnings.

Do not expose restricted buying-cost information to STAFF.

## 17. Advance Payment increment and decrement

The Advance Payment field must support:

- Increase by LKR 100.
- Decrease by LKR 100.

When the field is empty, the first increase should produce 100.

The minimum is zero.

The decrease control must not produce a negative amount.

Preserve the existing validation preventing advance payment from exceeding the total sale amount.

The increment control must not produce an invalid amount above the permitted total.

Allow direct manual entry of any otherwise valid amount.

For example, LKR 12,350 remains a valid advance payment.

Do not enforce multiples of 100.

## 18. Monthly Installment increment and decrement

The Monthly Installment field must support:

- Increase by LKR 500.
- Decrease by LKR 500.

When the field is empty, the first increase should produce 500.

The minimum numeric value is zero, subject to existing payment-plan submission validation.

Do not produce negative values.

Allow direct manual entry of any otherwise valid installment amount.

For example, LKR 7,250 remains valid.

Do not enforce multiples of 500.

Preserve existing installment calculation and validation rules.

## 19. Numeric control consistency

Inspect the existing shared Input and numeric input implementations.

Use the established application styling.

Provide accessible increase and decrease controls.

Use native numeric stepping only if it correctly supports the required relative adjustments and does not impose unintended step-mismatch validation on manually entered amounts.

Otherwise, use an appropriate reusable numeric stepper control with the existing Input and Button components.

Do not create a different visual style for every numeric field.

Ensure:

- Correct input heights.
- Appropriate button sizes.
- Consistent spacing.
- Keyboard accessibility.
- Accessible button labels.
- Clear disabled states.
- Correct light and dark themes.
- Responsive layout.
- No horizontal overflow.
- No accidental form submission.

Increase and decrease buttons inside forms must use the appropriate non-submit button semantics.

Preserve direct typing and pasting.

Do not introduce floating-point money calculation errors.

Do not globally change numeric increments for unrelated application modules.

## 20. Successful sale registration behavior

After a sale is successfully registered, the client wants the page to return to its initial top position automatically.

Preserve the existing successful registration and form-reset workflow.

After confirmed server success:

- Display the existing success toast.
- Reset the sale form to its intended initial state.
- Clear the previous customer verification message.
- Clear the selected customer information according to the existing reset behavior.
- Reset the draft quantity to 1.
- Reset Advance Payment to empty.
- Reset Monthly Installment to empty.
- Preserve other approved initial form defaults.
- Scroll the actual application content container to the top.

The form should be ready for the next sale.

Do not reset the form after a failed submission.

Do not scroll away from validation errors after a failed submission.

Preserve entered values on failure.

Preserve existing sale registration idempotency and duplicate-submission protection.

## 21. Success toast duration

The successful sale registration toast must remain visible for at least five seconds.

Use the existing toast library and shared notification pattern.

Set the appropriate per-toast duration of at least 5,000 milliseconds.

Do not unnecessarily change the duration of all application notifications.

The toast should remain visible after the form resets and the application scrolls to the top.

Do not create duplicate success toasts.

Do not display success before the server confirms that the sale transaction completed.

## 22. Correct application scroll ownership

The previous navigation investigation identified main.relative as the natural scroll owner for relevant application pages.

Inspect the actual current AppMain, shared layout and PageWorkspace implementations.

Use the existing correct scroll container or a suitable shared scroll API.

Do not assume that window.scrollTo() will scroll the application content.

Trigger the scroll reset after successful form reset and the appropriate rendering lifecycle.

Avoid arbitrary timeout-based workarounds.

Do not force a browser refresh.

Do not change global navigation scrolling behavior for this feature.

Preserve:

- Directory internal scrolling.
- Natural form scrolling.
- Keyboard End/Home support.
- Existing client-side navigation regression tests.
- Existing dialog scroll-lock behavior.

# PART C — VERIFICATION

## 23. Products acceptance tests

Verify through the actual authenticated application:

1. Edit an unused eligible product variant and change its brand.
2. Verify duplicate product-brand combinations are rejected.
3. Verify unsafe reassignment of a variant with operational history is prevented.
4. Verify the appropriate alternative workflow remains available.
5. Open a Brand Details record.
6. Click Add Product.
7. Verify the originating brand is preselected.
8. Register a new product for that brand.
9. Add the brand to an existing eligible product without duplicating the product identity.
10. Verify the new product or variant appears in Brand Details.
11. Open Product Details.
12. Verify Add Stock appears between Deactivate and Product Directory.
13. Verify Add Stock opens the existing Receive Stock workflow.
14. Verify unbranded, single-brand and multiple-brand product scenarios.
15. Verify existing stock-receipt restrictions and deferred inventory safeguards.

Verify appropriate ADMIN and STAFF authorization.

## 24. Customer verification acceptance tests

Verify:

- Successful no-match verification does not open a modal.
- The persistent green success message appears.
- Product selection becomes available according to existing verification rules.
- Changing unrelated sale fields does not clear the message.
- Changing verified matching identity fields invalidates the old result.
- Rechecking replaces the previous result.
- Matching records still open the existing modal.
- Verification errors do not display a false success message.
- Successful sale registration clears the message.

## 25. Numeric input acceptance tests

Verify:

Quantity:

- Initially 1.
- Increase to 2.
- Decrease to 1.
- Cannot decrease below 1.
- Known stock limits remain enforced.

Unit Price:

- 125,000 increases to 125,050.
- Decreases to 125,000.
- A manually entered 125,025 increases to 125,075.
- Invalid zero or negative prices cannot be submitted.

Advance Payment:

- Initially empty.
- First increase produces 100.
- Subsequent increase produces 200.
- Decrease never produces a negative amount.
- Manual amount 12,350 remains valid.
- Empty input is treated as zero.
- Amount cannot exceed the sale total.

Monthly Installment:

- Initially empty.
- First increase produces 500.
- Subsequent increase produces 1,000.
- Decrease never produces a negative amount.
- Manual amount 7,250 remains valid.
- Empty input cannot create an invalid installment plan.
- Fully paid sales remain supported.

Verify exact monetary calculations and existing installment schedule behavior.

## 26. Successful registration acceptance test

Use a realistic disposable test sale.

Scroll down to the bottom of the form.

Complete a valid registration.

Verify:

- Exactly one sale is created.
- The existing success toast appears.
- The toast remains visible for at least five seconds under normal conditions.
- The form resets correctly.
- Advance and monthly installment fields are empty.
- Quantity returns to 1.
- The customer verification message is cleared.
- The actual application scroll container returns to the top.
- The next sale can be registered without refreshing the browser.

Also test a failed registration.

Verify that the form values remain available and no false success toast or success scroll-reset occurs.

## 27. Preserve financial and operational behavior

Do not change:

- Inventory stock accounting.
- Weighted-average buying costs.
- Product commission configuration.
- Historical sale commission snapshots.
- Salesman attribution.
- Driver commission rules.
- Customer verification safeguards.
- Advance-payment accounting.
- Installment schedules.
- Customer debt calculations.
- Sale cancellation.
- Product Returns.
- Refunds.
- Collection recording.
- Employee commission settlement.
- Transaction locking.
- Idempotency.
- Authorization boundaries.

Reuse existing business logic.

No new database migration is expected.

The current migration count should remain 38 unless a genuine approved requirement requires an additive migration.

Do not invent a new schema merely to expose an existing feature in the UI.

## 28. UI consistency

Follow the accepted Products and Sales designs.

Use the existing shared:

- PageHeader.
- PageWorkspace.
- HeaderBackLink.
- Button.
- Input.
- AppSearchSelect.
- Dialog.
- Table and toolbar components.
- Toast notifications.

Maintain consistent padding, margins, typography, alignment and button spacing.

Preserve full-width application workspaces.

Keep the client workflows simple.

Do not redesign unrelated pages.

## 29. Technical verification

Use the existing disposable PostgreSQL 16 environment.

Run relevant authenticated browser tests.

Verify actual development application behavior and relevant production checks.

Test representative desktop and mobile layouts.

Run:

- TypeScript.
- Targeted ESLint.
- Relevant unit and integration tests.
- Prisma consistency checks.
- git diff --check.

Run relevant inventory and sale regression tests if their underlying server logic changes.

Preserve the existing navigation and scroll-ownership regression.

Do not repeat unrelated expensive historical test suites unnecessarily.

## 30. Screenshot evidence

Create a compact new archive:

test-results/client-meeting-products-sales-improvements.zip

Include an index.

Capture newly generated loaded browser states showing:

- Product brand editing.
- Brand Details Add Product button.
- Preselected brand registration.
- Product Details Add Stock button.
- Existing Receive Stock workflow with product context.
- Successful no-match customer verification message.
- Existing matching-record modal.
- Initially empty payment-plan inputs.
- Numeric increase and decrease controls.
- Successful sale registration with the form returned to the top.
- Representative mobile layout.

Do not include previous unrelated screenshot archives.

## 31. Safety restrictions

Do not:

- Access or modify Neon.
- Apply production migrations.
- Execute operational cleanup.
- Delete existing products.
- Import the client's actual workbook.
- Activate automatic settlement.
- Configure production scheduling.
- Deploy.
- Commit or push.
- Reset, stash or discard existing changes.

Use disposable PostgreSQL 16 only.

Preserve all existing migration history and frozen migration hashes.

Preserve the default disabled refund execution configuration.

## 32. Final completion report

Report:

- Each client-requested change completed.
- Brand editing behavior and historical identity restrictions.
- Add Product workflow from Brand Details.
- Add Stock workflow from Product Details.
- Customer verification presentation changes.
- Customer name formatting behavior.
- Initial payment input behavior.
- Numeric increment and decrement behavior.
- Successful sale reset and scrolling behavior.
- Toast duration.
- Actual browser acceptance results.
- Financial behavior preservation.
- Migration count.
- Screenshot archive location.
- Remaining limitations.
- Any decisions made without explicit business guidance.

Update the relevant application documentation.

Proceed directly with implementation.

Do not stop after producing a plan.

Only request clarification if a genuinely unresolved business policy cannot safely be handled using the existing approved requirements.
