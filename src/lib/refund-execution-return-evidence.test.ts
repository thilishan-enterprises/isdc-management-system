import assert from "node:assert/strict";
import { test } from "node:test";
import { evaluateRefundReturnEvidence } from "./refund-execution-return-evidence";

const at = new Date("2026-11-27T12:00:00Z");
type Item = Parameters<typeof evaluateRefundReturnEvidence>[0][number];

function evidence(): Item {
  return {
    id: "item", quantity: 3,
    returnPlanItems: [
      { id: "expected", type: "RETURN_EXPECTED", status: "CONFIRMED", quantity: 2, updatedAt: at,
        settlementId: null, approvedByUserId: null, approvedAt: null },
      { id: "retained", type: "RETAINED_BY_CUSTOMER", status: "CONFIRMED", quantity: 1, updatedAt: at,
        settlementId: "settlement", approvedByUserId: "admin", approvedAt: at },
    ],
    returnReceiptItems: [{
      id: "receipt", quantity: 2, receipt: { finalizedAt: at },
      inspections: [
        { id: "intact", quantity: 1, outcome: "RESTOCKABLE", inspection: { finalizedAt: at, saleReturn: { cancellationId: "cancel" } } },
        { id: "damaged", quantity: 1, outcome: "NOT_RESTOCKABLE", inspection: { finalizedAt: at, saleReturn: { cancellationId: "cancel" } } },
      ],
    }],
    returnDispositions: [
      { id: "first", type: "RETURNED_RESTOCKABLE", quantity: 1, inspectionItemId: "intact", planItemId: null,
        settlementId: null, approvedByUserId: null, approvedAt: null, sourceIssueMovementId: "issue", updatedAt: at },
      { id: "second", type: "RETURNED_NOT_RESTOCKABLE", quantity: 1, inspectionItemId: "damaged", planItemId: null,
        settlementId: null, approvedByUserId: null, approvedAt: null, sourceIssueMovementId: null, updatedAt: at },
      { id: "third", type: "RETAINED_BY_CUSTOMER", quantity: 1, inspectionItemId: null, planItemId: "retained",
        settlementId: "settlement", approvedByUserId: "admin", approvedAt: at, sourceIssueMovementId: null, updatedAt: at },
    ],
  };
}

test("execution return evidence accepts finalized dispositions without stock restoration", () => {
  const result = evaluateRefundReturnEvidence([evidence()], "cancel", "settlement");
  assert.equal(result.resolved, true);
  assert.deepEqual(result.unresolvedItems, []);
  assert.equal(evaluateRefundReturnEvidence([evidence()], "cancel", "settlement").digest, result.digest);
});

test("execution return evidence rejects missing, contradictory and cross-scope disposition evidence", () => {
  const item = evidence();
  const baseline = evaluateRefundReturnEvidence([item], "cancel", "settlement");
  item.returnDispositions[0].sourceIssueMovementId = null;
  const unresolved = evaluateRefundReturnEvidence([item], "cancel", "settlement");
  assert.equal(unresolved.resolved, false);
  assert.deepEqual(unresolved.unresolvedItems, [{ saleItemId: "item", unresolvedQuantity: 1 }]);
  assert.notEqual(unresolved.digest, baseline.digest);
  assert.equal(evaluateRefundReturnEvidence([evidence()], "other", "settlement").resolved, false);
  assert.equal(evaluateRefundReturnEvidence([evidence()], "cancel", "other").resolved, false);
  assert.equal(evaluateRefundReturnEvidence([], "cancel", "settlement").resolved, false);
});
