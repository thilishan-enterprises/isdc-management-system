# Phase 3C.1 closure report

**Development closed on 2026-11-27.** The project owner accepted the final technical results and all seven D.4 visual acceptance screenshots. This closes the approved settlement and refund-planning scope. Release verification and Phase 3C.2 implementation require separate review.

## Implementation register

| Phase | Status | Delivered scope |
| --- | --- | --- |
| A | Closed | Financial settlement, retention and refund-planning architecture |
| B, B.2 | Closed | Decimal calculation engine, settlement revisions, approval foundation, additive constraints, historical upgrade and PostgreSQL CI coverage |
| B.3.1–B.3.3, B.4 | Closed | Settlement initialization and reconciliation, proposals and approvals, authorized read model and integration verification |
| C.1 | Closed | Refund reservation, replacement and amendment design |
| C.2.1–C.2.3 | Closed | Refund schema foundation, permanent reservation and lifecycle guards, historical upgrades and adversarial PostgreSQL tests |
| C.3 | Closed | Authenticated refund planning and alternative-recipient authorization |
| C.4 | Closed | Authenticated withdrawal and atomic replacement |
| C.5 | Closed | Authenticated financial settlement amendments |
| C.6 | Closed | Complete authorized financial management DTO and backend integration |
| D.1–D.3 | Closed | Read-only workspace, settlement and amendment controls, refund management controls |
| D.4 | Closed and accepted | Integrated verification, visual refinements and final acceptance corrections |

## Architecture and safeguards

- The stable settlement parent remains the financial scope. Initialization captures authorized, reconciled evidence of advance and posted collections. Retention proposals use exact decimals and require a reason and supporting reference for positive retention. Approval uses the persisted proposal and reviewed revision. Approved terms and historical evidence remain traceable. The open amendment preserves the current approval and reservations while freezing ordinary refund changes. Eligible approval publishes the new revision atomically and supersedes eligible unused plans from the previous approval. Discard preserves the prior approval and its reservations.
- Approved refund obligation, active reservations, net disbursement and unreserved capacity remain separate. The database enforces aggregate reservation capacity on the stable parent. Exact Decimal arithmetic, revision and plan version enforcement, immutable evidence, one-use authorization consumption, replacement lineage, and atomic projection are covered by PostgreSQL constraints and guards. Historical migration verification checks preservation without fabricating evidence.
- A refund plan reserves capacity. Original recipient resolution prefers the sale-time snapshot and uses the linked customer under the existing fallback policy. An alternative authorization binds the intended recipient, amount and method to a single eligible use in the approved revision. Authorization alone reserves no funds. Withdrawal releases the eligible plan's reservation and retains its record. Replacement evaluates available capacity including the eligible predecessor reservation and commits supersession, successor, authorization consumption where applicable, and audit evidence atomically.
- Active ADMIN and eligible active STAFF can read the authorized financial DTO and create eligible plans. ADMIN is required for initialization, retention proposals and approvals, amendments, alternative-recipient authorization, withdrawal and replacement. Server actions revalidate scope, account status, role, reviewed versions, financial evidence and capacity. Client capabilities inform presentation. Planning remains independent of physical returns and inventory restoration.
- Mutations bind idempotency keys to canonical reviewed intent and persist command and audit evidence atomically. Transaction locking, bounded safe retries, and database guards protect concurrent operations. Stale evidence and version conflicts require a fresh authorized read and review. Following an uncertain response, the UI resubmits the frozen payload and key. Following a confirmed save with a failed refresh, further financial mutations remain blocked until refresh succeeds.
- The accepted UI distinguishes workflow-blocked planning from a genuine zero balance and keeps mathematical capacity in the breakdown. Full recipient names wrap below the selector with provenance and locked authorization terms. Final acceptance also covered singular and plural labels, responsive dialogs, previews, dark mode and reduced-height scrolling.

## Verification record

**Newly verified during closure.** The repository is on `main` at `0fe04f4`. Before the documentation edits the working tree had 25 modified, one deleted and 98 untracked entries. The seven accepted screenshot files were present. The migration directory count is **18**, and all seven SHA-256 hashes match the frozen baseline.

| Frozen migration | SHA-256 |
| --- | --- |
| `20261124150000_add_sale_cancellation_foundation` | `0A7A21E76B4E9FECA44DF0CB9C4C670CB56191CB119FE2F2876F82330776E8C6` |
| `20261124190000_add_sale_return_evidence` | `125B6E06499540EA017DF4680C7203EE5BE49E1AB13818532F62B2E6421DE1AD` |
| `20261125230000_add_sale_settlement_revisions` | `05ECFE29B3860BBF89E9FC25545C9D4FEAA218A668611C73A74627C884479DD1` |
| `20261126090000_add_refund_planning_enums` | `64FD4B31CE0A1E06FF36B0E19C6A787205417AF68AB249048099DC7D5A975C4C` |
| `20261126091000_add_refund_planning_structure` | `7B668C901C5CC4B25D4764D2EA803E5B66AAE0B46A206CF7FC147ADC2C11EAB1` |
| `20261126092000_guard_refund_planning` | `75A01DCD851CA79DA79236D9430BB183367368DC8128EB8D5404E27514D52F94` |
| `20261126093000_harden_settlement_guard_search_paths` | `8AFCA43F2EC378CBAFC64823C517F2F91FEA6A88AB690DF14A7B00EA95FDDA0E` |

**Previously executed and accepted.** D.4 passed the full authenticated regression on disposable PostgreSQL 16 and a fresh production build, with 96, 81 and 136 checked action responses for C.3, C.4 and C.5 respectively. Phase 4A passed. Dedicated database coverage included 46 settlement constraint rejections, preservation of 49 historical records across 26 tables, 85 refund rejection or rollback cases, and 23 multi-connection cases. The D.4 full run passed 123 unit tests and 14 database-safety tests. The final visual-correction run passed TypeScript, ESLint, 16 focused unit tests, 14 database-safety tests, Prisma validation and generation, and the full authenticated and fresh-build regression. Playwright recorded 16 passes, 10 intentional cross-project skips, zero failures and zero retries in the final run. The project owner accepted all seven captures in the ignored `test-results/d4-acceptance/` artifact directory. Browser evidence used simulated viewport sizes. The closure rechecked artifact presence and file integrity of the frozen migrations. Application and database suites were carried forward from the accepted runs.

### Outstanding pre-release items

- Verify mobile keyboard behavior on a physical device.
- Run and review remote CI against the release candidate.
- Review the minor, non-blocking overlap between a toast and the dialog heading on narrow mobile screens.

## Next planned phase for review

**Phase 3C.2 — refund execution.** The approved 3C.1-A and 3C.1-C.1/C.2 briefs assign actual refund initiation, confirmation, failure and reversal writers to 3C.2. The C.2.1 and C.2.2 briefs defer final destination verification and the execution-reference gate to that phase. This records the roadmap handoff. Implementation scope and permissions still require explicit approval.

**Dependencies and prerequisites.** Build on closed 3C.1 approved revisions, exact refund plans and reservations, one-use recipient evidence, current database guards, and the authorized command and audit infrastructure. Before implementation, agree on the transition matrix, ADMIN and STAFF authority and any independent approval requirements, destination verification and minimal evidence storage, unique execution references, and handling of uncertain, failed or partial outcomes and reversals. Review any required database changes separately against the frozen baseline. Use disposable PostgreSQL 16 and synthetic fixtures for write verification.

**Proposed order.**

1. Review the execution policy and authorization matrix, including reconciliation and external-side-effect boundaries.
2. Define state transitions, accounting effects, idempotency and audit evidence. Determine whether a separately approved additive migration is required.
3. Implement and verify authorized backend initiation and confirmation, then failure and reversal paths, with PostgreSQL tests for concurrent claims, ambiguous retries, rollback and accounting.
4. Expose explicit execution capabilities and narrowly scoped UI after backend review. Run authenticated, browser and isolation regression before release review.

**Proposed exclusions.** Cancellation completion, permanent deletion, Product Returns and inventory behavior, unrelated modules, production data repair, and deployment remain outside this handoff. Bank or payment-provider automation and advanced post-disbursement amendments require their own approved policy and scope. No 3C.2 work began during closure.
