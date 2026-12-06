# Employees Commission Management — verification and operating guide

This record audits the authoritative 67-section brief in [employees-commission-requirements.md](employees-commission-requirements.md) against the current working tree and the disposable PostgreSQL 16 verification evidence. Evidence is local and synthetic. No Neon or production database was accessed, and no production migration or deployment was performed.

## Release status

The implementation and requested local acceptance checks are complete. The commission summary, detailed event ledger and payment exports are implemented and verified. Batch Driver interactions, all requested late-posting scenarios, lifecycle preservation, and the specified responsive/shared UI checks passed. Unattended scheduling remains an external deployment requirement (section 42); it must not be treated as active until a scheduler secret, schedule and approved activation date are configured.

## 67-section compliance audit

“Verified” means covered by current code review and the recorded local checks. “Partial” and “Implemented, not verified” identify the precise gap in the final column.

| § | Requirement | Status | Evidence / limitation |
|---:|---|---|---|
| 1 | Objective and scope | Verified | Sections 4–50 below; authenticated employee, commission and settlement workflows. |
| 2 | Existing application and working-tree rules | Verified | Continued from the existing tree; Next.js guidance and UI standards followed. |
| 3 | Production database safety | Verified | Disposable PostgreSQL 16 only; no Neon, production access, cleanup or deployment. |
| 4 | Employee registration | Verified | Required fields, NIC validation, legacy-profile editing and browser coverage. |
| 5 | Employment lifecycle | Verified | Inclusive employment periods, resignation/rejoin, overlap protection, historical attribution. |
| 6 | Task types | Verified | Configurable task types and authenticated browser coverage. |
| 7 | Simplified daily assignments | Verified | Multiple tasks, assignment history, stale-version checks. |
| 8 | Copy from Date | Verified | Preview and task-only copy; no attendance or Driver decision copied. |
| 9 | Automatic activity recognition | Verified | Sales, collection and active assignments feed employee activity. |
| 10 | Automatic attendance | Verified | Activity and elapsed employment rules; current day and unknown legacy start dates handled. |
| 11 | Manual attendance corrections | Verified | Manual overrides, reset to automatic, revisions and stale submission protection. |
| 12 | Commission calculation architecture | Verified | Immutable posting-time sources and separate adjustment revisions. |
| 13 | Global commission settings | Verified | ADMIN-only audited revisions; STAFF denial tested. |
| 14 | Posting-time rate policy | Verified | Known, explicit zero, and unresolved sales commission posting cases. |
| 15 | Product fixed sales commission | Verified | Per product/variant settings and posting-time snapshots. |
| 16 | Unknown product commission | Verified | Sale remains valid; source is unresolved until explicitly resolved. |
| 17 | Product commission permissions | Verified | ADMIN/STAFF commission controls tested without cost access. |
| 18 | Products UI changes | Verified | Product registration, detail/directory, variant and commission views. |
| 19 | Product Excel import | Verified | 98-row workbook workflow, latency, order, replay and rollback evidence in `test-results/employee-workbook-browser-evidence.log`. |
| 20 | Existing catalogue commission update | Verified | Preview, confirmation, history and preservation checks; workbook evidence above. |
| 21 | Sales commission generation | Verified | Exact quantity × posting-time rate; zero and unknown cases tested. |
| 22 | Cancellation and write-off policy | Verified | The broad cancellation/returns suite snapshots and compares sale commission sources across cancellation completion, returns and inventory restoration; the restriction suite compares source records before and after write-off. |
| 23 | Collection expense financial separation | Verified | Gross customer allocation separated from net commission basis. |
| 24 | Individual collection expenses | Verified | Authenticated posting, expense and commission calculation checks; responsive browser evidence. |
| 25 | Batch collection expenses | Verified | Individual and shared expenses, preview and totals verified. |
| 26 | Collection commission generation | Verified | Group commission, allocation reconciliation and replay/concurrency checks. |
| 27 | Collection correction policy | Verified | An audited correction against a collection commission leaves the original collection commission record unchanged; the detailed export includes the correction separately. No general payment reversal feature was added. |
| 28 | Employee Driver preferences | Verified | Employee settings and activity-specific suggestions. |
| 29 | Driver assignment in Sales | Verified | Suggestion, decline, manual choice, already-assigned state and idempotency. |
| 30 | Driver assignment in Collections | Verified | Dedicated authenticated checks cover enabled/disabled preference, automatic batch suggestion, decline override, repeated and multiple batches, individual-then-batch, Sale-then-batch and batch-then-Sale. Database rows confirm one Driver earning per employee/day. Failed batch rollback leaves no collection commission or Driver row. |
| 31 | Daily Driver override | Verified | Explicit decline/manual assignment and duplicate prevention covered in sales and individual collection workflows. |
| 32 | Driver commission calculation | Verified | Fixed daily amount and one-per-employee/day behavior; integration and browser evidence. |
| 33 | Employee Daily Activity UI | Verified | Monthly activity, attendance and responsive browser views. |
| 34 | Monthly employee summary | Verified | Activity and commission balances are available; monthly earnings remain illustrative where appropriate. |
| 35 | Daily Commission Report dialog | Verified | Desktop and mobile browser checks and screenshots. |
| 36 | Individual commission corrections | Verified | Reasoned, revisioned corrections, exact allocations and replay/tamper rejection checks. |
| 37 | Commission payment architecture | Verified | Immutable payment records and reconciled allocations; actual and assumed settlements are separately stored. |
| 38 | Combined payments | Verified | Oldest eligible balances preview and allocation checks. |
| 39 | Overpayment carry-forward | Verified | Confirmed-payment credit only; LKR 1,000 carry-forward acceptance and replay checks. |
| 40 | Automatic Daily Settlement | Verified | Manual/catch-up service, cutoff, exceptions and concurrent duplicate safety verified. |
| 41 | Settlement exceptions | Verified | Manual payment, unresolved earnings and unpaid/reviewed cases represented and tested. |
| 42 | Automatic settlement execution | External deployment dependency | Authenticated POST route, bounded catch-up and concurrent idempotency are implemented and tested. There is no configured scheduler or activation date; deployment must supply these before unattended operation. |
| 43 | Automatic settlement boundaries | Verified | Deterministic backdated sale and collection fixtures posted after the prior cutoff remain outstanding; historical Driver earnings are reviewed without automatic payment. Existing assumptions remain unchanged, and catch-up marks the late-only date reviewed. |
| 44 | Daily settlement overview | Verified | Daily overview, assumed-settlement indicators, corrections and exceptions in browser checks. |
| 45 | Commission history and exports | Verified | ADMIN CSV/XLSX summary and detailed ledger plus payment export are filter-aware. Detailed rows separate sales, collection, Driver, correction, confirmed payment, assumption, reversal and credit transfer events; they include source IDs, original/effective values, rates, quantities, collection gross/expenses/net, unresolved flags, payment totals/allocations and balances. Formula-injection, role boundary, personal-data exclusion and XLSX cell contents were checked. |
| 46 | Permissions | Verified | ADMIN and STAFF route/action checks; sensitive employee identity fields are not in the commission export. |
| 47 | Shared UI and UX standards | Verified | Employee directories and commission directories use the shared table patterns and exact totals/rows controls; detail and forms scroll in normal flow. Browser checks cover shared typography, navigation, keyboard selection/focus restoration, guarded unsaved batch drafts, searchable selectors and responsive dialogs. |
| 48 | Sales and Collections UI integration | Verified | Sales Driver controls, collection expense and commission paths covered by integration/browser checks. |
| 49 | Financial and inventory boundaries | Verified | Sales/cancellation/returns/refund/inventory safeguards and collection gross-vs-net checks passed on disposable databases. |
| 50 | Concurrency and transaction safety | Verified | Concurrent settlement, collection writers, replay, rollback, deadlock and restricted-role checks. |
| 51 | Migration requirements | Verified | Fresh PostgreSQL install of all 38 migrations and historical upgrades through 38; preservation checks passed. |
| 52 | Sales acceptance scenario | Verified | Posting-time rate, zero/unknown, immutable source and permission coverage. |
| 53 | Collections acceptance scenario | Verified | Gross allocation, expenses and net commission coverage. |
| 54 | Batch expenses acceptance | Verified | Entry and shared expense workflow and reconciliation. |
| 55 | Driver automation acceptance | Verified | Batch and Sale interaction order acceptance passed with SQL row assertions: exactly one LKR 2,050 Driver commission on each employee/date, including subsequent activity. Preference disabled, decline, existing assignment and idempotent replay are covered. |
| 56 | Settlement acceptance | Verified | Close-of-day boundary, replay, concurrent calls, correction and reversal coverage. |
| 57 | Overpayment acceptance | Verified | Confirmed-payment-only carry-forward and exact balance reconciliation. |
| 58 | Unknown commission acceptance | Verified | Unresolved source and explicit resolution workflow. |
| 59 | Attendance/employment acceptance | Verified | Legacy profiles, employment periods, attendance automation and corrections. |
| 60 | Late postings acceptance | Verified | (A) LKR 5,000 daily Driver commission is automatically assumed; a subsequently posted LKR 2,000.08 backdated sale leaves the original assumption intact and the late earning outstanding, with no duplicate. (B) upward adjustment after assumption leaves the increase outstanding. (C) downward adjustment creates an assumption reversal, not cash credit. (D) prior LKR 1,000 confirmed-payment carry-forward remains verified. (E) late collection and historical Driver earnings remain outstanding. (F) catch-up respects activation, review, duplicate and manual-exception boundaries. |
| 61 | Verification requirements | Verified | Disposable PG16 suites, migration checks, authenticated integration/browser checks, unit/database safety and static checks listed below. |
| 62 | Security verification | Verified | ADMIN/STAFF authorization, authenticated job endpoint, role-restricted settings and export scope. |
| 63 | Responsive UI verification | Verified | Employees, assignments, commission detail/report, settings, payments and commission workbook were checked at 320, 390, 768, 1024 and 1440 px for page overflow and duplicate page headings. Light/dark checks and Collections dialog/keyboard flows also passed. |
| 64 | Screenshot deliverables | Verified | 77 actual PNGs; index maps all 45 required states and adds the three final closeout states. |
| 65 | Documentation | Verified | This report, authoritative brief and indexed evidence archive. |
| 66 | Implementation approach | Verified | Existing working tree retained; verification used disposable local databases and synthetic accounts. |
| 67 | Final report | Verified | This document records results, limits, scheduler setup and client operating steps. |

## Verification evidence

The following current runs passed against disposable PostgreSQL 16:

- Fresh installation of all 38 migrations; historical upgrades through migration 38 preserving existing records.
- Financial/commission integration and authenticated browser suites for posting-time rates, unknown and zero rates, corrections, confirmed payment allocation, LKR 1,000 carry-forward, replay, concurrent settlement, reversal and the no-settlement-before-close boundary.
- Employee production and development browser suites for profiles, employment, attendance, assignments, task-only copy, reports, mobile STAFF access restrictions and exports.
- Sales Driver and sale-registration browser suites; individual collection and batch expense suites; collection authorization, stale review, replay, rollback and concurrent writer checks.
- Restriction/write-off lifecycle suite, refund planning standard and adversarial guards (89 rejection/rollback cases and 23 multi-connection cases), and existing cancellation/returns/inventory restoration regression logs.
- Detailed commission CSV/XLSX export integration checks for source rows, rate/quantity, collection totals, corrections, formula injection, assumptions, reversals, confirmed payments, credit transfers, role denial and personal-data exclusion.
- Batch Driver integration checks for preference off/on, automatic suggestion, decline, existing Driver, multiple entries and batches, replay, rollback, individual-then-batch, Sale-then-batch and batch-then-Sale. SQL assertions confirmed exactly one Driver commission per employee/date.
- Deterministic late-posting fixtures for a sale after an assumed settlement, an upward correction, an assumption reduction, a late collection and Driver assignment, activation cutoff, catch-up and no duplicate automatic payment. The existing confirmed-payment LKR 1,000 carry-forward check also passed.
- Responsive/shared UI checks for Employees, Daily Assignments, Commission detail/report, Settings, Payments and commission workbook at 320, 390, 768, 1024 and 1440 px; dark mode, one application page heading, table typography/totals/rows controls, search and focus behavior.
- Deferred inventory, product workbook and catalogue commission logs; the 98-row workbook evidence is in `test-results/employee-workbook-browser-evidence.log`.
- 144 unit checks, 14 database-safety checks, Prisma validation/generation, TypeScript, targeted ESLint and `git diff --check` passed. The guard suite was corrected to validate the current 38-migration history rather than an obsolete 27-migration count.

Exact command invocations for the employee, finance, driver, collection and fresh migration runs are recorded in the earlier run section of this document's history and in `test-results/*.log`; the main browser harness commands were:

```powershell
node scripts/test-returns-browser.mjs --application-only
node scripts/test-returns-browser.mjs --employees-review --application-only
node scripts/test-returns-browser.mjs --collections-review --application-only
node scripts/test-returns-browser.mjs --employee-commission-foundation --application-only
node scripts/test-returns-browser.mjs --restrictions-review --application-only
node scripts/test-returns-browser.mjs --verify-fresh-migrations --application-only
node scripts/test-returns-browser.mjs --fresh-build --existing-prisma-client --employees-review --employee-commission-foundation --application-only
node scripts/test-returns-browser.mjs --employees-review --employees-dev --application-only
node scripts/test-returns-browser.mjs --sale-registration-review --driver-browser-review --application-only
node scripts/test-returns-browser.mjs --collections-review --collections-final-polish --application-only
```

The refund guard was run in both standard and adversarial modes against a dedicated disposable PostgreSQL 16 container. Do not point any of these commands at a client or production database.

For an isolated local PostgreSQL 16 target, the exact version-matched Prisma CLI commands are:

```powershell
npm.cmd exec prisma -- validate --config prisma7.config.ts
npm.cmd exec prisma -- migrate status --config prisma7.config.ts
npm.cmd exec prisma -- migrate deploy --config prisma7.config.ts
npm.cmd exec prisma -- generate --config prisma7.config.ts
```

Set `DATABASE_URL` to the verified disposable database before migration status/deploy. The verified migration count is 38; fresh install and historical upgrades through migration 38 passed. These commands are documented for local use only.

## Scheduler configuration

The application supplies `POST /api/jobs/commission-settlement`. It returns 503 unless the server-only `COMMISSION_SETTLEMENT_SECRET` exists and has at least 32 characters, and returns 401 unless `Authorization: Bearer <secret>` matches. The comparison uses a constant-time digest check. Successful responses report `{ reviewed, settled }`; each invocation reviews at most 30 employee-days. Repeated and concurrent calls are idempotent. A failed run returns 500; alert and retry it.

After separate deployment authorization, configure the following in the hosting environment:

1. Generate a random secret of at least 32 characters and store it as `COMMISSION_SETTLEMENT_SECRET` in the server-side deployment secret store. Do not expose it to browser/client variables or logs.
2. Configure the hosting scheduler or an external HTTPS cron service to POST to `https://<application-host>/api/jobs/commission-settlement` with the `Authorization: Bearer <stored secret>` header.
3. Run daily at 00:01 Asia/Colombo (18:31 UTC). Alert on non-2xx responses and retry; repeat catch-up calls if the response shows backlog, since each call handles at most 30 employee-days.
4. Have an ADMIN set the settlement activation date and enable automatic settlement in **Employees → Commissions → Commission settings** only after the business approves the cutoff. The current database intentionally has no activation date. Until both scheduling and activation are configured, no unattended settlement occurs.

The repository does not identify a hosting scheduler provider, so no provider-specific cron configuration has been applied or claimed. Production unattended execution is therefore still an external release dependency.

## Client operating guide

1. Register employees with name, NIC, primary mobile, address and joining date. Record resignation/rejoining under **Personal Information → Employment history** with the effective date and reason.
2. Configure task types and optional daily assignments. Use **Copy from Date** to preview and copy duties only. Attendance remains automatic unless an ADMIN records a manual override.
3. Set each product or brand variant's sales commission. A blank rate means unknown; zero means explicitly no commission. Existing rates affect new postings only. Use the commission workbook preview/update flow for catalogue changes.
4. On Sales, review the Driver suggestion and accept, decline, or choose an employee. On Collections, enter the full gross receipt, then record individual or shared batch expenses separately. Expenses reduce commission calculation, not the customer's credit or installment allocation.
5. Review **Daily Activity** and the daily commission report. Resolve unknown commission sources explicitly. Corrections require a reason and create a new revision.
6. Record actual commission payments with the real payment date. Review the oldest-balance allocation preview first. Only confirmed excess payment becomes carry-forward credit; an automatic settlement is an assumption, not proof that cash was paid.
7. Review unpaid exceptions and settlement history regularly. Do not enable automatic settlement until the business agrees the activation date and deployment has configured and monitored the scheduler above.

There is no basic salary or clawback workflow in this commission feature. Use the audited correction and payment records for supported commission changes.

## Archive and outstanding work

The archive [employees-commission-management.zip](../test-results/employees-commission-management.zip) contains 77 actual authenticated browser screenshots and an index mapping all 45 required screenshot states plus batch Driver suggestion/override and detailed-ledger export evidence. The original 74 images and earlier five-image checkpoint archive remain preserved.

Client acceptance testing is ready on a non-production environment. Unattended settlement is not operationally ready until the hosting scheduler is configured and the business approves an activation date. No production or Neon access, cleanup, production migration, deployment, commit or push was performed.

## UI refinement evidence (2026-12-06)

The focused premium UI pass refined employee registration/editing, profile and Daily Activity, actual commission history, assignment/copy review, attendance corrections, ADMIN/STAFF commission navigation, daily reports, payment/correction disclosures, settings and commission workbook preview. It reused the shared form, selector, date picker, checkbox, currency, table and disclosure components. Obsolete illustrative commission previews were removed from the operational tab while historical rate evidence remains available. Financial calculations, posting rules, authorization, scheduler behavior and all 38 migrations were left unchanged.

The separate [employees-commission-ui-refinement.zip](../test-results/employees-commission-ui-refinement.zip) contains 30 loaded screenshots with an index; the original 77-image [employees-commission-management.zip](../test-results/employees-commission-management.zip) was preserved. The refinement archive includes the ADMIN overview, STAFF workspace, report evidence, payment/correction and settlement states, settings in light/dark themes, workbook preview, and screenshots at 320, 390, 768, 1024 and 1440 px.

The focused development browser review passed its employee management and responsive checks. The production browser review passed the employee commission foundation and settlement suites on disposable PostgreSQL 16; fresh historical upgrades through migration 38, commission acceptance, corrections/credits, replay/concurrency, automatic-settlement reversals, scheduler/manual-payment races and exact posting-time behavior passed. TypeScript, targeted ESLint and `git diff --check` passed. Neon and production were not accessed or modified. Automatic settlement remains inactive pending a separately configured scheduler and approved activation date.

## Premium workspace and reachability pass (2026-12-06)

The follow-up browser audit identified page-local width constraints on employee registration/editing, Commission Settings and the commission workbook as the source of unused desktop workspace. These ordinary pages now use the full content-shell width with balanced responsive grids. Daily Assignments uses a full-width assignment entry section followed by the shared full-width directory table; its assignment editor, copy review and attendance correction are bounded dialogs. Task Type create/edit/activation controls and employee lifecycle changes use shared dialogs instead of inline forms. Personal Information groups lifecycle actions under employment history, and secondary monthly figures are in a disclosure. No application-wide overflow or table behavior was changed; ordinary forms retain the app shell's natural vertical scroll, while directory tables keep their shared table scrolling and pagination.

Browser reachability checks exercise 1366×768 and 1440×900 desktop sizes, a 1440×600 short viewport, and 320, 390, 768, 1024, 1280, 1366, 1440 and 1920 px widths. They send mouse-wheel input, use keyboard End/Home, and bring registration/edit saves, profile history, assignment pagination, attendance correction, copy review, settings save and workbook confirmation into view with viewport-bound assertions. The test records computed DOM ancestor dimensions and overflow in the evidence archive. On the short viewport, the app content `main.relative` owns vertical scrolling where pages exceed the viewport; registration and tested dialogs fit without a competing inner scrollbar. Administrator employee workflows and STAFF access/responsive checks passed against disposable PostgreSQL 16. The commission foundation and settlement browser suites also passed against disposable PostgreSQL 16, including desktop and mobile settlement review. The build, TypeScript, targeted ESLint and whitespace checks passed; the migration count remains 38 and no financial policy or persistence behavior changed.

Fresh representative before/after screens and loaded browser evidence are collected in [employees-premium-ui-enhancement.zip](../test-results/employees-premium-ui-enhancement.zip). The archive index maps its baseline and enhanced screenshots. Existing screenshot archives remain preserved. The automated checks verify that important final controls are visible and interactable at the tested viewport sizes; they do not replace a manual touch-device acceptance pass.
