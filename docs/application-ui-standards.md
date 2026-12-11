# Application UI standards

Use the Sales directory as the reference for selectable directory tables. Keep the current theme, component sizes, and shared typography when adding a module.

## Directory pages

Use `ModuleNavigation` for module destinations above the directory. Supply the active URL and an ordered list of `[href, label, icon]` entries. Products resolves the active destination from its pathname. Collections resolves it from the active view and verified return context. The shared component renders underlined, wrapping tabs with guarded links and `aria-current`.

Use `PageWorkspace` for the existing application heading and scroll ownership. Place optional `PageStats` before the table and keep search, filters, normal actions, and `PageStatsToolbarToggle` in `DataTableToolbar`. Selection should leave those controls and their state available.

Use `DataTable` for the column headings, records, pagination, and the selected-record header immediately above the headings. Supply `selectionActions` from a client component for callback actions, or pass `selectionContent` for a client component with guarded navigation or a format menu. Use `RecordSelectionProvider` at the directory boundary when selections must persist across pages and filters. Leave selection off for tables without meaningful batch actions.

```tsx
<DataTableToolbar standalone searchPlaceholder="Find a record" filters={filters} actions={actions} />
<DataTable
  columns={columns} rows={rows} page={page} pageSize={pageSize}
  pageHref={pageHref} selectable selectionScope="catalogue"
  selectionContent={<CatalogSelectionActions scope="products" />}
/>
```

The shared header presents the total selected, the current-page count when useful, and an X to clear. Use Eye for View, Pencil for Edit, Download for Export, Archive for Deactivate, and RotateCcw for Reactivate. Use Trash2 for a genuine authorized deletion only. Show record-specific actions for one selected record. With multiple records, offer export and supported bulk actions. Use `selectionActionClass` for custom controls in the header. Keep row activation and checkbox selection independent.

Use `standalone` for a toolbar above a directory table, with the statistics toggle at the right edge of its action group. Products and Collections both use `DataTable` with `nowrap` for standard directories. Let long secondary text wrap or truncate within the cell where appropriate and keep horizontal scrolling inside the table.

`DataTableToolbar` keeps search enabled by default. For compact overview controls, use its backward-compatible `searchable={false}` and `leading` props to place a period picker or other scoped control in the normal toolbar flow. Put less-used filters in `advanced` mode so the shared filter popover shows the active count and provides Reset. Use the toolbar's existing query navigation so filter, month and page state stay in the URL.

When an overview needs its compact period selector and Filters control on the left while primary actions stay at the right, set `advancedFiltersPlacement="leading"`; the default keeps advanced filters beside actions. A `RecordSelectionProvider` can receive a scoped `storageKey` when its selected IDs must survive refresh. Keep that provider at a route-stable boundary so query-only navigation does not discard the in-memory selection.

Use the shared `AppMonthPicker` for a month and year period that belongs in route query state. It provides previous/next month buttons and keyboard-operable month and year selectors, preserves other query parameters, and navigates without resetting the shell scroll position. Keep native date pickers for day-based values.

Count records using the same server-side predicate as the page query. Pass that total to `directoryWindow` and use its bounded skip and take values. The shared footer shows **Showing X–Y of Z records**, **Rows per page**, and **Page X of Y**, with first, previous, next and last navigation when applicable. The supported sizes are 10, 25, 50 and 100, defaulting to 25. Use `directoryLinks` to preserve search, filters and sorting while resetting the page when the size changes.

Wrap standalone directory content in `DirectoryContent` within `PageWorkspace` and set `fillHeight` on `DataTable`. Keep module navigation, statistics and search controls outside the scrolling table body. The same scroll region manages both axes, keeping its headers sticky and the pagination footer visible. Preserve selection across pages using the existing selection provider. Let toolbars and the footer wrap on narrow screens. Keep forms, details, dialogs, imports, batch entry and embedded tables in natural page flow, including embedded tables with their own pagination.

## Registration, editing, and details

Use the existing application heading and short section headings without repeating the page title. Align `HeaderBackLink` on the right of the relevant header. It uses the shared button style and `UnsavedChangesLink`. Carry verified return context when the route supports it.

```tsx
<div className="flex flex-wrap items-center justify-between gap-2">
  <h2 className="text-sm font-semibold">Record information</h2>
  <HeaderBackLink href="/products">Products directory</HeaderBackLink>
</div>
```

Use `FormField` and `AppInput` for labels and inputs, `AppSearchSelect` for searchable entities, `AppSelect` for short option lists, and `AppDatePicker` for dates. Group related fields in a responsive grid. Use a live summary where it helps review several fields or calculations.

For interconnected selectors, keep explicit filters separate from values derived from the selected record. Pass stable, scope-aware search callbacks to `AppSearchSelect`. It debounces typing and discards results from an obsolete query or callback. New Sale uses an explicit category and brand to narrow the product list. An inferred category and a single automatically selected brand describe the current product without narrowing the next product search. Clear dependent stock and price data when the selection changes, and resolve the exact sellable item on the server before enabling Add. Keep protected values out of browse responses and return role-specific details only where needed.

In details pages, lead with record identity, status, actions and back navigation. Show compact metrics and separate associated records and history. Use a shared `DropdownMenu` for compact embedded-row actions. Use Base UI Dialog for compact edits and the shared `ConfirmationDialog` for standalone confirmation. A single dialog can switch to a review step when returning to the same draft matters. Keep the header and action footer visible with an independently scrollable body. Restore focus to the trigger and retain input on failed submissions. Register drafts with `useUnsavedChanges` and use the guard for dismissal or navigation.

Keep complex workflows such as Batch Stock In in dedicated workspaces. Use a stable keyboard sequence, editable row controls, and a sticky summary with totals and the review action. Preserve the existing shell scroll mode and let wide data tables scroll horizontally within their own bounds.

Collections uses the same shell for individual and batch entry. Place payment fields in the entry panel and the existing sale balance and expected allocations in a companion panel. Keep the batch summary above both panels so Review Batch remains reachable while entering or editing a long list. Limit horizontal scrolling to the draft table. Trash2 removes a draft row only.

Use compact `ConfirmationDialog` for financial review. Show the reviewed date, collector, totals and per-record allocations. Keep the entry workspace mounted so cancelling leaves draft inputs intact. Use a scrollable dialog body with a fixed action footer. A stale row should identify the affected record and offer the existing refresh step. The `cancelDisabled` prop is appropriate when an uncertain submission must be retried with the same request key.

For read-only financial history, give a record row a keyboard-accessible destination and keep a visible primary link in it. Preserve its search, filters and pagination in the return link. Display actual business dates separately from recorded timestamps, and label salesperson, collector and recorder independently. Collections uses `DataTableToolbar` searchable filters and its opt-in Clear All behavior, which keeps the main text query.

## Scrolling across client-side navigation

The authenticated `SidebarInset` is a persistent, nested scroll container and is keyboard-focusable so End/Home can operate its scroll position. In the browser regression, a real Next.js sidebar navigation from a scrolled page resets the shell to the top while query-only changes keep their position. Keep route scroll ownership explicit and avoid adding a second reset mechanism unless a reproducible route demonstrates that the shared navigation behavior fails.

Keep page scroll ownership explicit: ordinary forms and details use the shell's vertical scrolling, while full-height directories keep their scroll region inside `DataTable`. Do not move scrolling to the document or reset table-region scroll as a substitute. When changing the persistent shell, route layouts, or scroll modes, extend and run the client-navigation regression in `tests/e2e/employees.spec.ts`: it wheels a populated long page, verifies End/Home on the focused shell, follows real module links across Employees, Sales, Products and Collections, checks the shell offset, verifies internal directory scrolling, exercises back/forward, and navigates after a dialog closes. Direct URL and refresh checks alone do not cover this behavior.

## Visual and feedback defaults

The centralized table styles use 12px data text and 16px line height, 11px headers with 16px line height and weight 600, and a 48.5px ordinary row baseline. Multiline content can expand. Follow the shared cell padding, button sizing, theme colors, and responsive wrapping. Use `Skeleton` or a named loading status while loading, and the shared DataTable empty state when filters produce no rows. Publish confirmed operation outcomes with `notify`. Keep field validation and actionable dialog errors near the relevant controls.

References include `src/components/common/data-table.tsx`, `data-table-rows.tsx`, `data-table-toolbar.tsx`, `data-table-selection-toolbar.tsx`, `record-selection-provider.tsx`, `header-back-link.tsx`, and `src/app/(app)/products/product-forms.tsx`.
### Product catalogue ordering

The Products directory defaults to oldest registration first. Products that predate the registration sequence appear first in ascending `createdAt`, name, and ID order. This deterministic fallback does not reconstruct the order of earlier workbooks. New registrations use the database sequence, and a bulk import assigns sequence values in workbook first-occurrence order. Explicit sort selections still override the default. Brands and Categories default to alphabetical ordering.
