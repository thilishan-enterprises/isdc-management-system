# Sale Cancellation lifecycle closure

**Accepted and closed for development.** The complete lifecycle covers cancellation requests and authorization, Product Returns and verified inventory restoration, settlement approval and amendments, refund planning and execution, and terminal cancellation completion. The [Refund Execution closure record](phase-3c2-closure.md) and accepted screenshots remain intact. Development acceptance does not authorize production deployment.

## Final guided workspace acceptance

The owner visually reviewed and accepted the final guided Sale Cancellation workspace on 29 November 2026. Development closure covers the complete module, including financial settlement, inventory and Product Returns, refunds and recovery, incident handling, authorization and audit. The five stages are Cancellation Approval, Product Returns, Financial Settlement, Customer Refund and Complete Cancellation. No further dedicated Sale Cancellation development phase is required.

The accepted [guided UX screenshot ZIP](../test-results/cancellation-ux-improved.zip) contains 14 before-and-after comparisons and eight responsive captures. The final guided UX run recorded 24 authenticated browser passes, 16 intentional cross-project skips and zero failures. The authenticated backend regression passed on disposable PostgreSQL 16 and recorded zero overlapping-query warnings. TypeScript, ESLint, Prisma validation, the production build, 127 unit tests, 14 database-safety tests and `git diff --check` passed. These are the results of the implementation verification.

The following non-blocking polish items carry forward to final project-wide verification.

- Correct the Customer Base sidebar highlight on the Sale Cancellation route.
- Improve stage navigation spacing at 768 px.
- Replace remaining minor internal terminology in user-facing details.

## Terminal completion

The existing cancellation workspace displays blockers, links to the relevant evidence, requires ADMIN confirmation and retains read-only history for STAFF. PostgreSQL and the authenticated operation revalidate the reviewed record under the sale lifecycle lock. Completion requires a pending cancellation and draft settlement on an eligible sale, a current approved revision matching live financial evidence, and no open revision. Sold units must be resolved through approved Returns evidence, with required restockable units restored. The net verified refund must equal the approved obligation, with no unsettled reservations, open or uncertain movements, retry-held failures, unresolved incidents, ambiguous refund history or uncleared recovered capacity.

Completion atomically marks the sale `CANCELLED`, marks the cancellation and settlement `COMPLETED`, and records the actor, time and immutable audit entry. Repeat requests with the original key replay safely. Sale, payment, allocation, installment, refund, Returns and inventory evidence is preserved. New financial activity and amendments are prohibited after completion. An ADMIN can log observed movement for investigation with protected evidence, without changing financial totals, releasing capacity, authorizing further movement or reopening the cancellation. Actual corrections require a separate approved process.

## Accepted verification

- Disposable PostgreSQL 16 and authenticated Chrome. **23 passed**, **15 intentional cross-project skips**, **zero failures**. The suite covered completion, observation-only reporting, STAFF history, and existing refund, settlement and Returns workflows.
- Authenticated backend passed eligibility, stale review, authorization, replay, rollback, concurrent completion versus recovery, terminal restrictions, and record preservation. A losing recovery initially returned HTTP 503 because the older trigger touched the completed settlement before the terminal guard ran. The corrected trigger order returns HTTP 409 and the recovery remains rolled back.
- Fresh installation and staged historical upgrade passed. PostgreSQL safeguards passed **89 rejection or rollback cases** and **23 multi-connection cases**. Customers Phase 4A, **127 unit tests**, **14 database-safety tests**, Prisma validation and generation, TypeScript, ESLint, the production build and `git diff --check` passed. Disposable resources were removed.
- This documentation review rechecked the migration inventory and all seven frozen hashes. The tests above are the previously executed and accepted results.

## Production release requirements

Remote CI and physical-device verification are outstanding. Review the release candidate and migrations against the intended target, verify recoverability, and obtain separate deployment approval. Refund execution stays disabled by default. Physical receipts and bank workflows require approved channel configuration and protected destination verification as described in the [Refund Execution closure](phase-3c2-closure.md).

## Accepted migration sequence

- `20261020183109_init`
- `20261026171823_allow_shared_customer_addresses`
- `20261028211838_add_customer_additional_mobile`
- `20261029181512_add_product_brand_options`
- `20261029203224_remove_legacy_product_brand`
- `20261113194950_remove_customer_notes`
- `20261114082631_add_written_off_sale_status`
- `20261114183028_add_sale_customer_snapshots`
- `20261118090000_add_import_jobs`
- `20261118150000_add_customer_phone_registry`
- `20261120120000_remove_product_warranty`
- `20261124150000_add_sale_cancellation_foundation`
- `20261124190000_add_sale_return_evidence`
- `20261125230000_add_sale_settlement_revisions`
- `20261126090000_add_refund_planning_enums`
- `20261126091000_add_refund_planning_structure`
- `20261126092000_guard_refund_planning`
- `20261126093000_harden_settlement_guard_search_paths`
- `20261127100000_add_refund_execution_structure`
- `20261127101000_guard_refund_execution_foundation`
- `20261128100000_guard_cash_refund_transitions`
- `20261128110000_guard_refund_return_exceptions`
- `20261128120000_guard_refund_reference_channels`
- `20261128130000_guard_refund_incident_resolution`
- `20261128140000_guard_refund_recovery_clearance`
- `20261128150000_guard_verified_no_movement_amendment`
- `20261129100000_guard_sale_cancellation_completion`

## Frozen SHA-256 hashes

| Frozen migration | SHA-256 |
| --- | --- |
| `20261124150000_add_sale_cancellation_foundation` | `0A7A21E76B4E9FECA44DF0CB9C4C670CB56191CB119FE2F2876F82330776E8C6` |
| `20261124190000_add_sale_return_evidence` | `125B6E06499540EA017DF4680C7203EE5BE49E1AB13818532F62B2E6421DE1AD` |
| `20261125230000_add_sale_settlement_revisions` | `05ECFE29B3860BBF89E9FC25545C9D4FEAA218A668611C73A74627C884479DD1` |
| `20261126090000_add_refund_planning_enums` | `64FD4B31CE0A1E06FF36B0E19C6A787205417AF68AB249048099DC7D5A975C4C` |
| `20261126091000_add_refund_planning_structure` | `7B668C901C5CC4B25D4764D2EA803E5B66AAE0B46A206CF7FC147ADC2C11EAB1` |
| `20261126092000_guard_refund_planning` | `75A01DCD851CA79DA79236D9430BB183367368DC8128EB8D5404E27514D52F94` |
| `20261126093000_harden_settlement_guard_search_paths` | `8AFCA43F2EC378CBAFC64823C517F2F91FEA6A88AB690DF14A7B00EA95FDDA0E` |
