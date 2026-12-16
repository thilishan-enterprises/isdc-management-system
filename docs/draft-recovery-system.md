# Secure draft recovery

## Phase 3E scope and status

Local implementation covers New Sale Registration, standalone Customer Registration, Single Payment, Multiple Payments and Batch Collection. Product, employee and vehicle registration, Financial Sale Correction, cancellation, returns, refunds, credentials and System Settings remain deferred. Phase 3E requires acceptance before the fifteen-minute inactivity and midnight logout experience is released.

## Storage and authorization

Migration 48 is `20261213140000_user_drafts`. Its LF SQL SHA-256 is `ff15d0d563c90624a18e48c0bdfbe36df66d7ef773da9da00a7c16d7025c321e`. `UserDraft` uses a composite primary key of permanent User ID and draft UUID, a User foreign key, a checked workflow, payload schema version, optimistic revision, JSONB payload, creation/save/expiry timestamps, and optional closure timestamp and receipt. Indexes support bounded owner listing and expiry cleanup. The database enforces timestamp order and requires closed rows to have no stored payload. An identical UUID under another user resolves independently.

All operations use the current unrestricted Auth.js session. ADMIN and STAFF can use the same supported workflows and see only their own drafts. The database owner key comes from the authenticated session. Write and posting transactions acquire a per-owner advisory lock and recheck the live account and browser session after acquiring locks. No draft operation records activity or changes a session deadline. Draft ownership remains stable when the username changes. The account historical-attribution scan excludes the draft relation because the draft does not attribute a posted business transaction.

The save request uses a same-origin JSON route with a bounded request body and private no-store responses. This avoids recording draft arguments in Next.js server action development logs. Loading and listing use authenticated server actions. The browser stores form values only in memory, and the URL contains an opaque draft UUID and may include a revision to resume. Lists expose workflow, optional bill reference, mode, timestamps and revision. Credentials, verification tokens, inventory costs, calculated balances and entire client entities are excluded from draft payloads.

## Payload version 1

The exact allowlists and field bounds are in `src/lib/draft-payload.ts`. Unknown properties, unsupported workflows/versions and payloads over the byte limit are rejected. Incomplete typed values are distinct from final submission validation.

- SALE stores bill, customer selection and contact/address fields, area, guarantor, note, profile-update intent, sale and installment dates, finance inputs, salesman, driver and vehicle selections, and up to 100 selected product rows. Rows store product/variant IDs, display names, quantity and entered unit price. It also keeps the in-progress product entry. Recovery checks current product availability, stock, catalog prices, saved bill uniqueness and selected customer existence. It requires fresh customer and bill verification, including any approval needed to update an existing customer profile.
- CUSTOMER stores full name, NIC, two contact numbers, address, area, guarantor and notes. The existing registration action checks current uniqueness and phone ownership before insertion.
- COLLECTION stores the selected bill identity and last reviewed revision, recording mode, date, collector, vehicle and driver, amount, method, notes, expense, editing row and up to 100 entered rows. Multiple Payment row fields include its own date, collector, method, amount, notes and expense details. Recovering bills fetches current sale data in one bounded request, preserves entered values and requires review when eligibility or balances changed.
- BATCH uses the same bill-reference and row approach but retains shared expenses only. Ordinary batch rows have no per-payment expense control.

## Lifecycle

Meaningful edits schedule a two-second debounce and a periodic fifteen-second attempt. Manual Save Draft and session warnings can flush a pending edit. Saves serialize per browser form. A stable UUID and a retry of the previous exact payload handle a lost save response. Unchanged acknowledged content never extends retention. The warning uses the current acknowledged form revision and only guarantees recovery of data the server saved. Mandatory expiry retains its original deadline.

Each user can have up to 20 active drafts. The approved limit is 1 MiB for Individual Collection, including Multiple Payments, and 512 KiB for Sale, Customer and Batch. The Multiple Payments test verifies a legitimate 100-row payload containing 1,000 Sinhala characters each for notes and expense descriptions, which exceeds 512 KiB. Oversize inputs are reported and no values are truncated. Ordinary posting can still proceed when a first save was definitively rejected for size or capacity.

Sign-in flows through the restricted-aware root route. A user with drafts can resume, discard with confirmation or continue to Dashboard. Continue dismisses the prompt and retains all drafts. The account menu provides on-demand My Drafts. A version conflict leaves the newer saved revision intact and offers an explicit separate-draft save. Resetting Customer Registration clears the current form and its recovery URL while retaining the last saved draft. Recoveries use current live entity details, with unresolved bills and stale revisions preserved for review.

After seven days from the latest meaningful save, recovery and update are denied even before cleanup. The internal `cleanExpiredDrafts` operation clears eligible payloads in bounded batches with `FOR UPDATE SKIP LOCKED`. Closed rows retain only metadata and completion evidence to reject delayed saves and support replay. The invocation can share future protected maintenance scheduling with session, security-event and limiter cleanup. Scheduler activation, tombstone retention policy and operational rollout require later review.

## Posting

Draft operations do not call financial posting. Sale, Customer and Collection submission paths keep their own validators, locks and operational writes. If a draft is supplied, the existing transaction verifies owner, workflow, version, current session and matching submitted values before its business writes. Retirement and receipt creation occur in that same transaction. Failed validation or a transaction rollback leaves recovery available. Draft-linked Collection retries check the stored command digest and return the original receipt, in addition to preserving the existing collection request-key rules. Sale and Customer receipts bind the submitted form values and reject changed replay. Sale submission still requires its normal current verification token. Completed, discarded and expired drafts cannot be recreated by delayed autosaves.

## Verification and continuation

- TypeScript, targeted ESLint with zero warnings, isolated Prisma validation and `git diff --check` passed. All 14 database-target safety tests and 15 focused auth, session, routing-policy and navigation-guard tests passed. The disposable authentication and session integration regression passed.
- Disposable PostgreSQL 18.7 verified all 45 historical bytes from the pinned bundle, local 46–48 artifacts, the 47-to-48 upgrade, fresh 48-migration install, exact completed ledger checksums, the draft keys/indexes/constraints and existing historical attribution.
- Draft integration passed duplicate and lost-response save replay, owner isolation, restricted/signed-out/ineligible sessions, username continuity, stale versions, concurrent 20-draft capacity, a 100-row multilingual collection round trip, expiry boundary, bounded clearing, rollback and unchanged operational counts. Actual synthetic Single, Multiple and Batch Collection posting passed draft matching, retirement, original-receipt replay and exact allocation counts.
- The authenticated Chromium suite passed in development and production mode. It covered autosave, interrupted saves and manual retry, reload, inter-tab conflict, owner separation, sign-out/sign-in, inactivity and midnight recovery with controlled deadlines, warning feedback, keyboard continuation, and touch resume/discard at 360, 390 and 430 px. It also covered recovered sale products and entered prices, Driver and vehicle selection, duplicate bill and stock warnings, changed collection balances, failed customer uniqueness validation, and successful standalone Customer, Sale and Single Collection posting with retirement.
- The production-mode build used fallback fonts in the isolated test harness. The 14-image archives contain `INDEX.md` and use only synthetic fixtures. They are `C:\Users\enuka\AppData\Local\Temp\isdc-phase3e-development.zip` and `C:\Users\enuka\AppData\Local\Temp\isdc-phase3e-production-mode.zip`.
- Resume with `node --import ./scripts/tsx-userinfo-fallback.mjs --import tsx scripts/test-session-security.mjs <verified-bundle> <PostgreSQL-18-bin> <archive.zip> <Chromium-executable> drafts`. Use `drafts-production` for the isolated production build and browser test or `drafts-data` for migration and posting verification. The harness verifies the pinned bundle and starts a new isolated cluster on loopback with synthetic data and a private temporary password. Browser source exports use fallback fonts to avoid external font requests.

### Phase 3E files

- Schema and SQL policy are `prisma/schema.prisma`, `.gitattributes`, and `prisma/migrations/20261213140000_user_drafts/migration.sql`.
- Service and auth integration are `src/lib/draft-payload.ts`, `src/lib/user-drafts.ts`, `src/lib/same-origin-request.ts`, `src/lib/account-security.ts`, `src/lib/browser-session.ts`, `src/app/api/drafts/route.ts`, `src/app/api/session-activity/route.ts`, `src/app/(app)/drafts/actions.ts` and `src/app/page.tsx`.
- Shared interface files are `src/hooks/use-user-draft.ts`, `src/components/common/draft-recovery.tsx`, `src/components/common/draft-status.tsx`, `src/components/common/session-monitor.tsx` and `src/components/layout/app-header.tsx`.
- Workflow files are `src/app/(app)/sales/_components/sale-form.tsx`, `src/app/(app)/sales/_components/sale-product-entry.tsx`, `src/app/(app)/sales/actions.ts`, `src/app/(app)/sales/catalogue-actions.ts`, `src/app/(app)/collections/collection-form.tsx`, `src/app/(app)/collections/actions.ts`, `src/lib/collections.ts`, `src/app/(app)/customers/new/page.tsx` and `src/app/(app)/customers/actions.ts`.
- Shared Driver and vehicle recovery adapters are `src/app/(app)/employees/driver-option.tsx`, `src/app/(app)/vehicles/actions.ts` and `src/components/vehicles/vehicle-driver-selector.tsx`. The restoration options prevent the controls’ normal initialization from resetting a saved explicit choice.
- Verification files are `scripts/test-session-security.mjs`, `scripts/test-draft-persistence.mjs` and `scripts/test-draft-browser.mjs`. Continuation files are this document, `settings-user-management-discovery.md`, `settings-user-management-progress.md` and `user-management-security-requirements.md`.

## Open release gates

Owner visual acceptance, production-mode Users verification, actual trusted ingress, physical-device sleep and resume, browser restart/session restoration, cleanup scheduling and integrated User Management acceptance remain open. Phase 3F requires owner approval.

## Phase 3F integration evidence

The [User Management acceptance matrix](user-management-acceptance-matrix.md) supersedes the earlier gate snapshot above. The latest disposable data suite verifies the migration-45 historical baseline through migration 48 and exact ledger equality, permitted draft operations, cleanup, actual Collection posting and replay, and all 14 financial integrity checks with zero findings. See the [progress record](settings-user-management-progress.md) for integrated browser results and the consolidated screenshot index.
