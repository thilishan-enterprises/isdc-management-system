# System Settings implementation and verification

## Current implementation

`/settings` uses the existing shell and ADMIN route guard. The server-rendered categories load typed rate or scoped AuditLog data only when selected. The direct mutation checks the current active session, locks the session and User while applying, checks current role and temporary-password restrictions, and rechecks expiry after the potentially blocked database update. Rate edits compare the existing version and write a same-transaction audit event containing only changed approved fields with formatted monetary values. The legacy commission route redirects authenticated administrators to the single editor. Its server action now supports only the rate-only contract and rejects extra fields.

The business and policy views are read-only. Settings history paginates narrowly scoped events and displays safe before/after values, date/time in Colombo, recorded actor and reason. The view indicates when a legacy event does not provide a recoverable rate delta. No operational scheduler status is inferred from source or row flags.

## Financial integration

Collection posting holds a share lock on the singleton through posting and compares the reviewed Collection rate. The prior version contract remains supported by the internal service for earlier callers. The normal interactive action sends both reviewed rates. Sale locks the singleton before its employee commission lock for new Driver intent. The Driver helper acquires the same singleton share lock before its employee/day locks and compares exact amounts only when it will create an earning. An existing day retains its amount. Duty copying and manual vehicle association do not currently display a monetary confirmation and use posting-time values. Employee assignment with a displayed preview uses the checked quote. Rate saves acquire the singleton row exclusively and cannot interleave with the snapshot taken by a covered financial writer.

Sale and Collection payloads can retain an optional Driver quote. The server never uses a draft quote as the authoritative rate. The new UI shows stale quotes and current values, updates the quote only on an explicit click and requires a separate submit. Stored business values and ownership stay intact. A failed re-review or posting retains the draft. The transaction still retires the exact draft only on successful business posting.

## Verification results

- Settings Chromium passed in development and production mode, including ADMIN and STAFF guards, the legacy redirect, all four categories, one-rate and two-rate saves, stale version and concurrent ADMIN edits, forbidden request fields, invalid precision, audit rollback, expired and revoked sessions, restricted or ineligible accounts and actual touch at 360, 390 and 430 px.
- Isolated financial posting and draft checks passed, including posted evidence preservation, new and backdated postings, daily Driver deduplication, repeated stale Driver rejection, a posting waiting for a concurrent rate writer, atomic draft retirement and the covered replay flows. The full read-only financial integrity audit ran 14 checks with zero findings on synthetic data.
- The production-mode draft browser suite passed across five workflows. A recovered Sale showed the stale and current Driver rate, kept its sale price, required explicit review and retired its draft only after successful posting.
- Production build, TypeScript, targeted ESLint, isolated Prisma validation, database-target safety, focused policy and financial unit checks and Git whitespace checks passed. Fresh installation and the 45-to-48 upgrade used the exact-byte artifacts and verified the full 48-entry ledger on disposable loopback PostgreSQL 18.7.
- The indexed synthetic archive is `C:\Users\enuka\AppData\Local\Temp\isdc-phase4c-visual-review.zip`. It includes six Settings views and the recovered Sale re-review. Local visual fixtures use fallback fonts.

During verification, the legacy redirect needed an explicit return for the JSX type check. History loading was separated from JSX rendering to satisfy the React error-boundary lint rule. A synthetic evidence query was corrected to use the Collection commission's batch key. The rate save also rechecks expiry inside its transaction after the singleton update, so an expiry detected while waiting on the row rolls back the change and its audit.

The browser suites did not independently drive every Collection variant or Employee Assignment through the stale Driver dialog. Those checks and a dedicated keyboard pass are carried forward to integrated acceptance. The shared posting guard and stale recovered Sale behavior have isolated coverage.

## Phase 4C files

- Settings and legacy entry points: `src/app/(app)/settings/{page.tsx,rate-editor.tsx}`, `src/app/(app)/employees/commissions/settings/{page.tsx,actions.ts}`, `src/app/(app)/sales/employee-commissions/page.tsx`.
- Posting and interactive review: `src/app/(app)/collections/{actions.ts,page.tsx,batch/page.tsx,collection-form.tsx}`, `src/app/(app)/sales/{actions.ts,new/page.tsx,_components/sale-form.tsx}`, `src/app/(app)/employees/{actions.ts,forms.tsx,assignments/assignment-task-picker.tsx}`, `src/components/common/driver-rate-review.tsx`.
- Shared domain and policy: `src/lib/{commission-settings.ts,collections.ts,employee-driver.ts,draft-payload.ts,session-policy.ts,account-password.ts,auth-security-maintenance.ts}`.
- Verification: `scripts/{test-settings-browser.mjs,test-session-security.mjs,test-draft-browser.mjs,test-draft-persistence.mjs}`.
- Documentation: `docs/system-settings-{discovery,progress,requirements,implementation}.md`.

## Scope boundary

Operational scheduler and settlement activation, trusted Vercel ingress, physical-device sleep and resume, client browser session restoration, owner visual approval, operational cleanup scheduling, and Production migration and promotion authorization remain open. Dedicated lost-successful-response replay for New Sale and standalone Customer Registration remains pending.

## Phase 4D transaction ordering review

The Settings action locks the actor and browser session, compares the singleton version, takes the row write lock through the conditional update and records the audit before commit. Single and Batch Collection, Multiple Payments and New Sale take shared employee eligibility locks before taking a shared singleton snapshot when required. They acquire employee commission advisory locks after that snapshot. The Driver helper takes its daily advisory lock after its employee commission lock and checks existing daily evidence before comparing the displayed quote. Employee Assignment and duty copying lock employee records before entering that helper. Automatic settlement shares its settings row before taking the employee commission lock. Financial Sale Correction uses its employee commission lock to retain historical evidence without reading global rates.

Manual vehicle assignment previously could enter the Driver advisory lock before protecting the employee row. A concurrent Employee Assignment could hold the employee row while waiting for the advisory lock, leaving manual assignment waiting on an employee foreign-key check. Manual vehicle assignment now takes the same shared employee lock used by Sale and Collections before it enters the Driver helper. The lock covers the specific employee row for that transaction.

The Employee Assignment form now registers its unsaved task and vehicle choices with the existing navigation guard. It retains those choices during stale Driver review and uses ordinary form state.

The Phase 4D suite fingerprinted 16 financial tables around rate changes and failed submissions. The matrix distinguishes evidence from populated commission/payment fixtures and scope confirmed by inspecting the write paths. The lock review was complemented by concurrent manual Vehicle and Assignment browser submissions, concurrent Collection posting on two separate bills, and a posting held behind a live rate writer. Each same-day concurrency test produced a single Driver earning.

## Phase 4D verification and files

- Both final authenticated Chromium modes passed Single Payment, Multiple Payments, Batch Collection and Employee Assignment with a separate ADMIN rate change and explicit re-review before posting. The Single Payment draft was reloaded after the rate changed, and a second change invalidated its next confirmation. Rejected Collection drafts remained open, and successful submissions retired them. The New Sale browser and draft retirement evidence was reused from Phase 4C.
- The final history passed ordinary, empty, legacy, paginated and deliberately unavailable states. Dedicated browser checks exercised Tab and Shift+Tab, visible focus, Enter and Space, Escape, focus containment and restoration, unsaved-change cancellation, and keyboard history navigation. Desktop covered 1080 and 1440 px. Actual touch Settings runs covered 360, 390 and 430 px, including dark confirmation. The independent stale financial cases ran at desktop width.
- PostgreSQL 18.7 passed the exact 48-entry upgrade and fresh-install ledger checks. Isolated Prisma validation, TypeScript without incremental compilation, targeted ESLint, 14 CI database-safety tests, 13 focused policy/financial tests, the final production-mode build and Git whitespace checks all passed. The `drafts-data` test passed its focused lock, posting, draft and replay assertions and all 14 audit checks, with zero findings, errors, reviews and contextual entries. Local browser builds used fallback fonts and avoided network font fetches. The final build output contained no build warnings.
- The indexed archive is `C:\Users\enuka\AppData\Local\Temp\isdc-phase4d-system-settings-visual-review.zip`. It contains 13 synthetic screenshots and `INDEX.md`. Source browser outputs are `isdc-phase4d-settings.zip` and `isdc-phase4d-final-acceptance.zip` in the same directory. The archived recovered Sale screenshot is reused from Phase 4C.
- Runtime files changed in Phase 4D are `src/app/(app)/employees/assignments/{page.tsx,assignment-entry.tsx,assignment-task-picker.tsx}`, `src/app/(app)/employees/forms.tsx` and `src/app/(app)/vehicles/actions.ts`.
- Verification files changed are `scripts/test-settings-browser.mjs` and `scripts/test-draft-persistence.mjs`.
- Documentation files changed are `docs/system-settings-{discovery,progress,requirements,implementation,acceptance-matrix}.md`, `docs/settings-user-management-progress.md` and `docs/user-management-release-readiness.md`.

Early harness runs exposed unready Collection fields before bill selection, a broad locator that also matched Next's route announcer and a focus assertion that did not wait for Chromium to complete the dialog transition. The final runs used the normal bill-first flow, scoped the history alert and waited for keyboard focus assertions.

All work remains local and unstaged on `main` at `2dc262c7c67732bc111a96be6dceb78a11863181`. The local `origin/main` reference is aligned. No operational database, migration SQL, deployment, scheduler or credential settings were changed in this phase.
