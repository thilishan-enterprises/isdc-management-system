# Financial Settlement UI contract

Phase 3C.1 is **development closed** as of 2026-11-27, following technical and visual acceptance of D.4. See the [closure report and phase register](phase-3c1-closure.md) for delivered scope, remaining pre-release checks, and the proposed Phase 3C.2 review.

`readSaleSettlement({ saleId, cancellationId, settlementId })` is the authenticated Server Action. It wraps `getSaleSettlementDetails`. The result is `SaleSettlementReadResult`. On success, `details` has type `SaleSettlementDetails` from `src/lib/sale-settlement-details.ts`. Failures use `FORBIDDEN`, `VALIDATION`, `NOT_FOUND`, or `UNAVAILABLE`.

## Reading the response

| Section | Usage |
| --- | --- |
| `identity`, `role` | Stable sale, bill, cancellation and settlement identity, lifecycle statuses, current and draft pointers, financial approval state, and active permission context. |
| `original`, `refunds` | Sale total, original advance, live advance/posted/gross and approved refund accounting. Refund fields are `disbursed`, `reversed`, `netRefunded`, `reserved`, `remaining`, and `unreserved`. All amounts are exact decimal strings. |
| `currentApproval`, `openDraft`, `history` | Typed `SettlementRevisionDetails`. The current approval exposes its captured values and approved terms. Drafts expose captured evidence, an optional explicit proposal and reviewed predecessor version. History includes immutable approval, amendment and discard provenance. |
| `reconciliationByRevision` | Independent reconciliation against the authoritative approval and open draft. Values are `MATCH`, `STALE`, `INVALID`, and `NOT_APPLICABLE`. `historical` separately exposes supported unversioned accounting. |
| `refundPlans` | `SettlementRefundDetails` records carry exact terms, planner and terminal evidence, refund version, direct predecessor and successor, and superseding revision. Ordinary replacement and amendment supersession have separate links. `reserved: null` indicates unavailable accounting. |
| `recipientAuthorizations` | `SettlementRecipientAuthorization` exposes current scope, exact intent terms, authorizing username, consumption and eligibility. `planIntentId` is included only when consumption is currently available to that viewer. A replacement still requires an eligible selected plan with sufficient capacity. |
| `capabilities.operations` and record capabilities | `SettlementCapability` carries `allowed`, typed `reasons` and optional `review` with revision and refund versions. Operations are advisory. Server actions validate all conditions again. |
| `returns`, `warnings` | Product Returns aggregate progress and independent inventory warnings. Incomplete returns do not block financial planning. The complete `SettlementWarning` and `SettlementBlock` unions live with the DTO. |

Preserved summary fields include `proposal`, `approval`, `reconciliation`, and legacy capability booleans. Use `currentApproval` and `openDraft` to show approval and draft independently. Use names only from supported recipient provenance and usernames for actors. The DTO omits raw evidence, hashes, command payloads, execution references and bank destinations.

The read uses one read-only Repeatable Read transaction. Revision history is ordered by revision number. Refunds and authorizations are ordered by timestamp and ID. History is complete and grows proportionally with records. Relation reads are batched, and ID maps resolve lineage and consumption without per-record queries. If history eventually needs pagination, calculate totals and capabilities from the complete scoped evidence.

PostgreSQL 16 `EXPLAIN` used existing indexes for the scoped revision, refund, authorization and payment queries on the disposable schema. Refund and authorization queries sorted the scoped results. These plans verify index availability and query shape on the test database.

## Mutation inputs

All inputs include sale, cancellation and settlement IDs and a fresh `idempotencyKey` for each new intent.

| Actions | Additional input |
| --- | --- |
| `initializeSaleSettlement` | `expectedVersion: null`. |
| `proposeSaleSettlement`, `approveSaleSettlement` | `revisionId`, `expectedVersion`. Proposal also includes exact `proposedRetainedAmount`, plus `retentionReason` and `supportingReference` for positive retention. |
| `authorizeSaleRefundRecipient`, `createSaleRefundPlan` | `approvedRevisionId`, `expectedRevisionVersion`, `amount`, `method`. Authorization includes `recipient` name, `authorizationReason`, and `planIntentId`. Creation includes `purpose` and `recipient: { mode: "ORIGINAL_CUSTOMER" }` or `{ mode: "AUTHORIZED_ALTERNATIVE", recipientAuthorizationId, planIntentId }`. |
| `withdrawSaleRefundPlan`, `replaceSaleRefundPlan` | `approvedRevisionId`, `expectedRevisionVersion`, `refundId`, `expectedRefundVersion`. Withdrawal includes `withdrawalReason`. Replacement includes `replacementReason`, `replacementAmount`, `replacementMethod`, `replacementPurpose`, and the same recipient selection as creation. Refund plan and refund management keys may be at most 64 characters. |
| `openSaleSettlementAmendment` | `currentApprovedRevisionId`, `expectedApprovedRevisionVersion`, `amendmentReason`. |
| `proposeSaleSettlementAmendment`, `approveSaleSettlementAmendment`, `discardSaleSettlementAmendment` | Current approval ID and version, plus `revisionId` and `expectedVersion` for the amendment. Proposal takes the initial proposal terms. Discard takes `discardReason`. Approval takes only the reviewed IDs and versions. |

Refresh the authorized DTO after a successful mutation or a stale-version/state rejection. Require explicit review of refreshed terms before a new submission. Reuse a key and the identical payload for a transport retry of the same intent. Use a new key for changed terms or a newly reviewed intent. Keep the existing Product Returns panel independent of financial retention.

## Synthetic response excerpts

Each line is a partial `details` response. IDs, amounts and labels are synthetic.

```jsonl
{"identity":{"approvalState":"UNINITIALIZED"},"currentApproval":null,"openDraft":null,"capabilities":{"operations":{"initialize":{"allowed":true,"reasons":[],"review":null}}}}
{"identity":{"approvalState":"INITIALIZED"},"openDraft":{"id":"r1","version":1,"number":1,"proposal":null}}
{"identity":{"approvalState":"PROPOSED"},"openDraft":{"id":"r1","version":2,"proposal":{"retained":"0.00","obligation":"40.00","reviewedVersion":2}}}
{"identity":{"approvalState":"APPROVED"},"currentApproval":{"id":"r1","version":3,"approval":{"obligation":"40.00"}},"refundPlans":[]}
{"currentApproval":{"id":"r1"},"refunds":{"reserved":"15.00","unreserved":"25.00"},"refundPlans":[{"id":"f1","status":"PLANNED","amount":"10.00"},{"id":"f2","status":"PLANNED","amount":"5.00"}]}
{"refundPlans":[{"id":"f1","status":"SUPERSEDED","successorRefundId":"f3","supersededByRevisionId":null},{"id":"f3","status":"WITHDRAWN","replacesRefundId":"f1","successorRefundId":null}]}
{"currentApproval":{"id":"r1"},"openDraft":{"id":"r2","predecessorId":"r1","predecessorVersion":3,"version":1,"proposal":null},"capabilities":{"operations":{"createRefundPlan":{"allowed":false,"reasons":["OPEN_AMENDMENT"]}}}}
{"currentApproval":{"id":"r1","approval":{"obligation":"40.00"}},"openDraft":{"id":"r2","version":2,"proposal":{"retained":"8.00","obligation":"32.00"}}}
{"currentApproval":{"id":"r2","version":3},"openDraft":null,"refunds":{"reserved":"0.00"},"refundPlans":[{"id":"f1","status":"SUPERSEDED","supersededByRevisionId":"r2","successorRefundId":null}]}
{"currentApproval":{"id":"r1"},"openDraft":null,"history":[{"id":"r1","status":"APPROVED"},{"id":"r2","status":"DISCARDED","discard":{"reason":"Synthetic discard"}}],"refunds":{"reserved":"15.00"}}
{"reconciliationByRevision":{"currentApproval":"STALE","openDraft":"NOT_APPLICABLE"},"warnings":["STALE_CAPTURE","HISTORICAL_REFUNDS","INVALID_REFUNDS"],"refunds":null}
```
