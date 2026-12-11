# Application scroll lifecycle investigation

## Reported symptoms and current finding

The report describes (1) scrolling that stops after normal use and returns after refresh, and (2) lower content disappearing on a Sales route while scrolling remains possible. The earlier investigation did not reproduce either symptom. This follow-up also has not reproduced either symptom, so neither is marked fixed and no shared root cause is claimed.

The source review did find that scroll ownership varies by workspace. This is intentional for directories versus ordinary forms, but it means a route needs to be tested through real client navigation: inspecting the document alone does not identify the active scroll owner. The existing authenticated production regression evidence shows the shell scrolling for Employee detail and New Sale and an internal scroll region for directory tables. It does not cover the reported extended Sales sequence.

## Shared hierarchy and ownership

Authenticated pages render as `html > body > ThemeProvider > SidebarProvider > SidebarInset > AppHeader + AppMain > route content`. `SidebarInset` is a viewport-height, keyboard-focusable `overflow-y-auto` flex column. `AppMain` takes the remaining height and applies `overflow-hidden` to the Customers and Sales directory routes. `PageWorkspace` keeps its header and toolbar above its content region.

| Page/workspace | Intended scroll owner |
| --- | --- |
| Sales directory | `DataTable` records region (`data-table-scroll-region`); its header, toolbar, and footer remain available |
| New Sale and recent sales | Authenticated `SidebarInset` shell |
| Products and Employees ordinary workspaces | Authenticated shell; their persistent module navigation remains in `PageWorkspace` |
| Customers and sales directories | Table records region |
| Dialogs and sheets | Base UI modal/document lock with a separately scrollable dialog body when supplied |

The Sales “details” experience is currently a record dialog opened from the Sales directory table; there is no `sales/[id]/page.tsx` route. Cancellation and sale editing are dedicated `[id]/cancel` and `[id]/edit` routes.

## Lifecycle review

- The shared selector `AppSelect` adds its capture-phase scroll listener only while open and removes it in the effect cleanup. It closes on ancestor scrolling, but the code does not mutate body or shell overflow.
- `AppSearchSelect` delegates popup lifecycle to Base UI Combobox 1.9.0 and does not install a scroll lock.
- Dialog and Sheet components use `@base-ui/react` 1.9.0. The installed `@base-ui/utils` scroll locker reference-counts modal locks, snapshots the original document styles, and restores them when the last owner releases. If a different lock is already present, it waits for that style to clear before taking ownership. This source review did not prove a runtime lock leak.
- The authenticated layout persists across client routes. The existing navigation regression covers shell reset, internal table scrolling, browser back/forward, and one dialog close, but not 50 transitions or the full overlay matrix requested.
- Sales registration renders the `SaleForm` and `RecentSalesTable` together under a Suspense boundary. The fallback is finite skeleton content; no source evidence was found that conditionally removes lower form sections. Runtime DOM and reachability still need a disposable database browser run.

## Evidence and limits

The retained baseline evidence in `test-results/client-navigation-scroll-fix/` records an authenticated production run at 1440×600. It measured the shell at `scrollTop=1449`, `clientHeight=600`, `scrollHeight=2049`, `overflowY=auto` before navigation; after following a sidebar link to New Sale it measured `scrollTop=0`, `clientHeight=600`, `scrollHeight=2162`, `overflowY=auto`. The test brought the sale action into view and separately scrolled the directory table. This evidence is useful as a baseline, but it is not a reproduction of the newly reported failure and is not an extended route/overlay session.

The follow-up source inspection covered root/authenticated layouts, CSS, AppMain, PageWorkspace, SidebarInset/SidebarProvider, the shared selectors, theme provider, unsaved-changes guard, sales registration, directory dialogs, and the installed Base UI scroll-lock implementation. Browser reproduction, route-by-route computed measurements, the 50-transition run, mobile sidebar transitions, and production/development comparison remain unverified in this run because Docker desktop-linux was unavailable (`dockerDesktopLinuxEngine` pipe missing). The isolated PostgreSQL 16 browser harness stopped before creating a database; no operational database was accessed.

## Development-only capture

`ApplicationLayoutDiagnostics` is mounted in the authenticated layout but is inert unless both conditions hold: the app runs in development mode and local storage contains `app-layout-diagnostics=enabled`.

1. In the browser DevTools console on the development app, run `localStorage.setItem("app-layout-diagnostics", "enabled")`, then navigate to the affected page (or reload once to enable the listener).
2. When the issue occurs, do not refresh. Press **Ctrl+Shift+D**. The console prints an `Application layout diagnostic snapshot` object. It includes route history, scroll-node and active-element ancestor metrics/styles, overlay state, document inline/computed styles, inert/scroll-lock indicators, and bounded runtime error types. It does not read rendered text, form values, customer names, identifiers, or financial records.
3. Right-click the snapshot in DevTools and choose **Copy object**, save it with the broken-page screenshot, then refresh only after the evidence is saved. Capture a second snapshot for comparison.
4. To disable capture, run `localStorage.removeItem("app-layout-diagnostics")` and navigate once; no external telemetry or production listener is enabled.

This development-only mechanism is diagnostic support, not a correction. Both reported symptoms remain open pending a captured failure or a sufficiently long authenticated run.

## Regression status

The pre-existing client-navigation test in `tests/e2e/employees.spec.ts` is retained. The product inventory browser check now queries the main edit brand selector by its actual accessible role (`combobox`), correcting a false-negative assertion discovered during the prior client-meeting verification. No global overflow style, modal lock behavior, business calculation, or schema was changed for this investigation. Migration count remains 38.

## Consolidated continuation environment check � 2026-12-08

Docker context currently reports `default`; `docker info` fails because access to `npipe:////./pipe/docker_engine` is denied. The extended authenticated session and scroll regression could not run. No root cause is confirmed and the intermittent issue remains unresolved.

## Continuation status ? 2026-12-08

Disposable PostgreSQL 16 and authenticated browser verification are available and have now passed for migrations through 41, Vehicle acceptance, and New Sale Collection Area creation/reuse. The earlier notes that Docker was unavailable describe the prior investigation attempt only. The intermittent scrolling issue is still unresolved: no 50-transition/15-minute authenticated reproduction session has been run, and no root cause is claimed. The development-only diagnostic capture remains available. No operational Neon database was accessed.

## 60-transition authenticated production browser run ? 2026-12-08

Added a dedicated regression that uses Next.js client-side anchors for 60 transitions on a 1440x600 desktop viewport across Employees, Sales, Products, Collections, and Vehicles. The test identifies the expected shell or DataTable scroll region, checks its computed overflow remains scrollable, and verifies route-specific lower content is visible/reachable after scrolling. It captures settled screenshots at transitions 1, 20, 40, and 60 and writes per-transition owner/scroll metrics to JSON.

Run: `node scripts/test-returns-browser.mjs --employees-review --scroll-review --fresh-build --existing-prisma-client`.

Result: fresh build (53 routes), 42 migrations and historical upgrades, authenticated setup, and the focused browser test passed (1 desktop pass; 1 mobile project skip). The existing short navigation regression passed on the broader run. The reported intermittent issue did not reproduce. This finite sequence does not establish resolution or a root cause; longer soak, overlay-matrix lifecycle and an actual failure capture remain open. Only loopback disposable PostgreSQL 16 was used; no operational database was accessed.

## Handoff to Application Stability — 2026-12-09

The intermittent scrolling defect remains unresolved and is explicitly transferred to the upcoming Application Stability phase. Do not treat this as a Sale Correction or Client Feedback acceptance blocker. The authenticated production 60-transition client-navigation run passed at 1440×600, checking shell/DataTable scroll ownership and lower-content reachability on each transition, but did not reproduce the reported failure. No root cause is established and no fix is claimed.

Preserve the prior diagnostic baseline, source review, per-transition results and development-only capture procedure in this document. If the issue recurs, capture the broken-page screenshot and `Ctrl+Shift+D` diagnostic snapshot before refresh, plus a comparison snapshot after recovery. This evidence will help identify the route, active scroll owner, overlay/scroll-lock state and computed overflow at failure time. Optional visual refinements remain assigned to application-wide UI/UX.
## Application Stability continuation — 2026-12-10

The opt-in development diagnostics now retain a bounded event trail for route changes, captured scroll events (including event target and scroll metrics), browser history navigation, window/visual viewport resize, and DOM attribute changes relevant to layout, modal state, inertness, or scroll locks. A snapshot also lists scrollable DOM candidates, viewport dimensions, active-element ancestors, modal nodes, html/body styles, and current lock markers. It remains disabled unless `NODE_ENV=development` and `localStorage.app-layout-diagnostics` is `enabled`; it does not record rendered text, form data, record IDs, or network payloads. Use `window.__captureAppLayoutDiagnostics()` or Ctrl+Shift+D before refreshing to print a snapshot.

Added a disposable-fixture browser regression for select and column-menu dismissal, modal Escape dismissal, mobile sidebar navigation, resize, shell scrolling, and browser back/forward. Static verification passed (`tsc --noEmit` and focused ESLint). The isolated browser harness started its PostgreSQL 16 fixture, migrations/fixtures and Next test server, and passed authentication/anonymous authorization; its authenticated employee and scroll scenarios are still running for this report. No Development or Production database was used.

### Historical sale assessment — read-only Development branch

The verified Development branch audit was run in a server-confirmed read-only transaction. It found no rows for bill 4252 or bill 3481; one unrelated Development sale already occupies bill 4250. The complete audit reported zero findings, errors, reviews, or contextual findings for the data present in Development. These results cannot establish the state of those two records in Production or another database, and no Production access was made.

The existing Sale metadata correction can change a current bill number with administrator authorization, a reason, concurrency locking, uniqueness validation, and before/after audit data. If bill 4252 is present in the intended database and 4250 is available there, the supported correction is to change the current value 4252 to 4250; the owner's evidence about the prior manual change should be recorded as the reason/provenance. This does not recreate any audit history lost by the original direct edit.

The Financial Sale Correction workflow validates all persisted effective line arithmetic and the sale total before it accepts a draft. Consequently, a row whose unit price is already 19,900 but whose recorded line total or sale total is stale is intentionally rejected before a price correction can proceed. It cannot safely be repaired through the current correction workflow by re-entering the same price. No row was available in Development to quantify this sale's existing payments, schedules, commission sources, or inventory effects. A dedicated legacy reconciliation flow would need a read-only impact preview, authoritative evidence and reason, guarded arithmetic repair, immutable audit/revision evidence, and preservation of posted receipts and inventory history. That feature was not implemented; owner approval is required before starting it. No database records were changed.

The scroll regression remains assigned to Application Stability. A passing finite run does not establish resolution; an actual broken-state snapshot or reproducible failing transition is still required to identify a root cause.

## Final verification update — 2026-12-10

A focused browser run reproduced one concrete scroll-lock lifecycle failure: on a mobile-width viewport, opening the sidebar Sheet and navigating through one of its links changed the route but left the modal Sheet open in the shared layout. The retained dialog held the document scroll lock. This is a confirmed trigger for scrolling becoming unavailable after mobile client navigation; it does not establish that every earlier report of intermittent scrolling had this same cause.

Fixed the lifecycle by deriving the mobile sidebar Sheet's open state from the pathname where it was opened. When client navigation changes the pathname, the open state becomes false in the same render and Base UI releases its modal lock. The regression asserts modal dismissal, absence of `data-scroll-locked`, scrollable shell state and browser back/forward behavior. No global overflow or financial logic changed.

Final verification used the established disposable PostgreSQL 16 loopback fixture only. A fresh production build passed (53 routes); the 60-transition desktop navigation test passed; the new overlay/mobile navigation lifecycle test passed. Playwright reported 2 desktop passes and 2 expected mobile-project skips. Focused ESLint and `tsc --noEmit` passed. No report of the separate long-session scroll-stop behavior reproduced, so that broader intermittent symptom and root cause remain open for the Application Stability phase.

The earlier line saying the expanded browser cases were still running was written before this final run; these results supersede it. The two historical sales remain unavailable in the verified Development database and unchanged; no Production database was contacted.
