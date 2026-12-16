# System Settings progress

## Phase 4A complete

Phase 4A was a source and policy review. The [discovery report](system-settings-discovery.md) records the source-backed configuration inventory, existing validation and role boundaries, proposed first-release scope, Phase 4B decisions and later verification. Current committed baseline is `2dc262c7c67732bc111a96be6dceb78a11863181`. Local migration baseline is 48 and owner-confirmed Production baseline is 45. User Management remains locally accepted with external release gates. Its 37 PASS, zero FAIL, five externally unverified and two deferred groups are preserved.

The ADMIN navigation and AppHeader metadata reference `/settings`, with no implemented page. Global commission already uses `EmployeeCommissionSettings` row 1 and an ADMIN-only domain editor. That editor currently writes rate and settlement controls together. Ordinary Settings should expose only a guarded, versioned rate update if approved; settlement activation and scheduler setup require separate policy and authorization. Sale and Collection configuration remains scoped to the existing workflow.

### Phase 4B approval checkpoint

Decide first-release field scope, posting-time versus effective-date behavior for backdated work, stale Driver rate confirmation, handling of the legacy commission editor, whether any identity or form preference is justified, and the proposed audit/operations boundary. Recommendations and consequences are in the discovery report. No new migration is needed for the recommended scope. Begin no runtime implementation until the approved field and policy list is recorded.

### Continuation and verification

- Inspect `src/app/(app)/employees/commissions/settings/{page.tsx,actions.ts}`, `src/lib/collections.ts`, `src/lib/employee-driver.ts`, and `src/lib/employee-commission-settlement.ts` before implementing an approved change. Check the legacy UI and direct action paths together. Use the existing typed schema, guarded transactions and AuditLog when the approved scope permits.
- Plan checks for cross-role denial, partial input allowlisting, stale rates and concurrency, posting-time financial evidence, settlement invariants and responsive layout. Use disposable PostgreSQL with explicit isolation if implementation testing is later authorized. The current phase used source inspection and Git whitespace/status checks.
- Keep the [User Management matrix](user-management-acceptance-matrix.md) and [release plan](user-management-release-readiness.md) as the external gate records. Dedicated lost-successful-response replay for New Sale and standalone Customer Registration is still pending. All three Collection variants passed safe replay after reauthentication. Owner device, trusted ingress, client profile restoration, visual review, migration/promotion, and separately approved maintenance scheduling remain outside local Settings acceptance.
- Phase 4A files are `docs/system-settings-discovery.md`, `docs/system-settings-progress.md`, and an updated continuation link in `docs/settings-user-management-progress.md`. No runtime, database, migration, operational configuration, or deployment changes.

## Phase 4C implementation complete locally

Phase 4B scope and posting-time policy are approved. The workspace, rate-only action, history, guarded legacy redirect and draft-aware commission preview checks are implemented with the existing schema. The isolated Settings browser suites passed in development and production mode. The posting and draft regression passed, and all 14 synthetic financial integrity checks returned zero findings. See the [approved requirements](system-settings-requirements.md) and [implementation record](system-settings-implementation.md) for the evidence and remaining coverage.

### Phase 4D approval checkpoint

Review the indexed screenshot archive and approve integrated Settings acceptance. Carry forward the browser coverage gaps listed in the implementation record and the existing external release gates. The New Sale and standalone Customer Registration lost-response replay checks remain pending. Local migration baseline remains 48. No operational systems or existing migration files were changed in Phase 4C.

## Phase 4D integrated acceptance complete locally

**Accepted locally with documented external release gates.** The [acceptance matrix](system-settings-acceptance-matrix.md) records 18 PASS, zero FAIL, zero NOT VERIFIED, one DEFERRED and one NOT APPLICABLE for Settings. Independent development and production browser runs passed all four Driver paths, repeated Single Payment re-review, history rendering and keyboard interactions. The final disposable posting and draft regression passed, including all 14 read-only financial checks with zero findings.

Runtime corrections protect ordinary Employee Assignment form changes with the shared navigation guard and make manual vehicle assignment acquire the employee row before the Driver commission lock. No migration was introduced. Existing exact-byte local baseline is 48. Production remains at the owner-confirmed migration 45 baseline.

### Continuation and Business Reports checkpoint

The [implementation record](system-settings-implementation.md) has the exact files, run scopes and indexed archive location. Use the verified migration bundle, PostgreSQL 18.7 bin directory, output ZIP and installed Chromium path with the existing `settings` or `settings-production` harness scope. Use `drafts-data` for the focused posting, draft and audit fixtures. Preserve external gates and the two outstanding dedicated lost-response replay checks. Wait for approval before Business Reports architecture discovery.

The owner subsequently approved Business Reports architecture discovery. Phase 5A findings and the Phase 5B owner policy checkpoint are in the [Business Reports progress record](business-reports-progress.md).
