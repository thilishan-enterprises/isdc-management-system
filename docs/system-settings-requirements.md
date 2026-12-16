# Approved System Settings requirements

Phase 4B approves an ADMIN-only Settings workspace with Business Context, Commission Settings, Security & Data Policy, and Settings Change History. Only the global Collection rate and daily Driver amount can be edited. Reuse the typed singleton and existing administrative audit. Migration baseline remains 48.

Rate saves require a current unrestricted ADMIN session, allowlisted fields, exact decimal validation, the loaded row version, a reason of 5–1,000 characters for meaningful changes and explicit confirmation. No-op saves leave the version and history intact. Keep operational activation and activation date outside the ordinary mutation. The legacy page resolves to the new editor with the same ADMIN guard.

New earnings use posting-time values, including eligible backdated activity. Historical commission amounts, settlement decisions, payments, credits, attendance rules and catalogue rates stay intact. A new Driver earning with a stale displayed quote requires explicit review of the previous and current amounts before a separate retry. Existing earning deduplication takes precedence. Collection confirmation checks the actual reviewed percentage rather than forcing a re-review for a Driver-only edit that produces no new earning.

Settings forms use unsaved-change protection. Sale and Collection drafts may retain the quoted Driver amount while keeping the existing payload version compatible. A stale posting rolls back and keeps the draft, with no automatic posting after review.

Security rules, business timezone/currency and maintenance policy are read-only. Scheduler activation, settlement activation, business profile, form defaults, dynamic payment methods, Business Reports and operational release remain separately approved or deferred.

Phase 4D verifies this same policy through the four independent Driver posting browsers, keyboard navigation, final history rendering, synthetic financial posting and the 14-check integrity audit. Employee Assignment uses the existing unsaved-changes guard for ordinary state. See the [integrated acceptance matrix](system-settings-acceptance-matrix.md).
