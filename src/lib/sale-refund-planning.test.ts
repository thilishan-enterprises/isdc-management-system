import assert from "node:assert/strict";
import test from "node:test";
import {
  authorizeRefundRecipientInput, createRefundPlanInput, interpretRefundPlanningReplay,
  refundPlanningCommandDigest, refundRecipientIntentDigest, resolveOriginalRefundRecipient,
  interpretRefundManagementReplay, isRefundCapacityGuard, refundManagementCommandDigest,
  replaceRefundPlanInput, withdrawRefundPlanInput,
} from "./sale-refund-planning-command";
import { calculateSettlementFinancials, fitsRefundReservation, parseSettlementMoney } from "./sale-settlement-financials";

const scope = { saleId: "sale", cancellationId: "cancel", settlementId: "settlement",
  approvedRevisionId: "revision", expectedRevisionVersion: 2, amount: "5", method: "CASH", idempotencyKey: "key" };
const request = { ...scope, purpose: "Synthetic purpose", recipient: { mode: "ORIGINAL_CUSTOMER" } };
const authorization = { ...scope, recipient: "Recipient", authorizationReason: "Reason", planIntentId: "intent" };
const { amount: replacementAmount, method: replacementMethod, ...revisionScope } = scope;
const target = { ...revisionScope, refundId: "original", expectedRefundVersion: 1 };
const replacement = { ...target, replacementAmount, replacementMethod, replacementReason: " reason ",
  replacementPurpose: " purpose ", recipient: request.recipient };

test("withdrawal uses strict documented input and reviewed versions", () => {
  const input = { ...target, withdrawalReason: " reason " };
  assert.equal(withdrawRefundPlanInput.parse(input).withdrawalReason, "reason");
  for (const change of [{ withdrawalReason: " " }, { expectedRefundVersion: 0 }, { expectedRevisionVersion: 1.5 },
    { expectedRefundVersion: 2_147_483_648 }, { actorId: "forged" }, { adminPassword: "forged" }, { terminalAt: "forged" }]) {
    assert.equal(withdrawRefundPlanInput.safeParse({ ...input, ...change }).success, false);
  }
});

test("replacement validates exact positive Decimal amounts, reasons, purposes and methods", () => {
  assert.equal(replaceRefundPlanInput.parse(replacement).replacementAmount, "5.00");
  for (const change of [{ replacementAmount: "0" }, { replacementAmount: "1e2" }, { replacementAmount: "1.001" },
    { replacementAmount: "10000000000" }, { replacementAmount: 5 }, { replacementAmount: "-1" },
    { replacementMethod: "CARD" }, { replacementReason: " " }, { replacementPurpose: " " }, { available: "999.99" }]) {
    assert.equal(replaceRefundPlanInput.safeParse({ ...replacement, ...change }).success, false);
  }
});

test("replacement binds original identity, reviewed versions, scope and immutable successor intent", () => {
  const build = (change: object = {}) => ({ operation: "REPLACE_REFUND_PLAN" as const,
    input: replaceRefundPlanInput.parse({ ...replacement, ...change }) });
  const command = build();
  const digest = refundManagementCommandDigest("admin", command);
  assert.equal(digest, refundManagementCommandDigest("admin", build({ replacementAmount: "5.00", replacementReason: "reason" })));
  assert.notEqual(digest, refundManagementCommandDigest("other", command));
  for (const change of [{ refundId: "other" }, { saleId: "other" }, { cancellationId: "other" }, { settlementId: "other" },
    { approvedRevisionId: "other" }, { expectedRefundVersion: 2 }, { expectedRevisionVersion: 3 },
    { replacementAmount: "5.01" }, { replacementMethod: "BANK_TRANSFER" }, { replacementReason: "other" }, { replacementPurpose: "other" }]) {
    assert.notEqual(digest, refundManagementCommandDigest("admin", build(change)));
  }
  const alternative = { mode: "AUTHORIZED_ALTERNATIVE", recipientAuthorizationId: "auth", planIntentId: "intent" };
  const alternativeDigest = refundManagementCommandDigest("admin", build({ recipient: alternative }));
  for (const change of [{ planIntentId: "other" }, { recipientAuthorizationId: "other" }]) {
    assert.notEqual(alternativeDigest, refundManagementCommandDigest("admin", build({ recipient: { ...alternative, ...change } })));
  }
});

test("management replay interprets the distinct immutable command version semantics", () => {
  const command = { operation: "REPLACE_REFUND_PLAN" as const, input: replaceRefundPlanInput.parse(replacement) };
  const stored = { operation: command.operation, actorId: "admin", settlementId: "settlement", revisionId: "revision",
    expectedVersion: 2, resultVersion: 2, targetRefundId: "original", expectedRefundVersion: 1,
    resultRefundId: "successor", resultRefundVersion: 1, recipientAuthorizationId: null,
    payloadDigest: refundManagementCommandDigest("admin", command) };
  const replay = { success: true, approvedRevisionId: "revision", revisionVersion: 2, replayed: true,
    refundId: "original", refundVersion: 2 };
  assert.deepEqual(interpretRefundManagementReplay("admin", command, stored),
    { ...replay, successorRefundId: "successor", successorRefundVersion: 1 });
  assert.equal(interpretRefundManagementReplay("admin", command, { ...stored, resultRefundVersion: 2 }), null);
  const withdraw = { operation: "WITHDRAW_REFUND_PLAN" as const,
    input: withdrawRefundPlanInput.parse({ ...target, withdrawalReason: "reason" }) };
  assert.deepEqual(interpretRefundManagementReplay("admin", withdraw, { ...stored, operation: withdraw.operation,
    resultRefundId: null, resultRefundVersion: 2, payloadDigest: refundManagementCommandDigest("admin", withdraw) }), replay);
});

test("capacity mapping requires both the native code and the exact database guard message", () => {
  const originalMessage = "Refund evidence is unsupported or exceeds the approved obligation";
  assert.equal(isRefundCapacityGuard({ originalCode: "23514", originalMessage }), true);
  assert.equal(isRefundCapacityGuard({ originalCode: "40001", originalMessage }), false);
  assert.equal(isRefundCapacityGuard({ originalCode: "23514", originalMessage: "Other check" }), false);
  assert.equal(isRefundCapacityGuard(), false);
});

test("replacement adds the eligible reservation back exactly once", () => {
  const original = { id: "original", amount: "4.00", status: "PLANNED" as const, reversals: [] };
  const { available } = calculateSettlementFinancials({ advance: "10.00", retained: "0.50", payments: [],
    refunds: [original, { ...original, id: "other", amount: "2.50" }] });
  assert.equal(available.toFixed(2), "3.00");
  assert.equal(fitsRefundReservation("4.00", available), false);
  for (const amount of ["3.99", "4.00", "4.01", "7.00"]) {
    assert.equal(fitsRefundReservation(amount, available, parseSettlementMoney(original.amount)), true);
  }
  assert.equal(fitsRefundReservation("7.01", available, parseSettlementMoney(original.amount)), false);
});

test("planning validates Decimal bounds, supported methods, strict provenance and text limits", () => {
  for (const amount of ["0", "0.00", "-1", "1.001", "1e2", "NaN", "Infinity", "10000000000", "1,000", 5]) {
    assert.equal(createRefundPlanInput.safeParse({ ...request, amount }).success, false);
  }
  assert.equal(createRefundPlanInput.parse({ ...request, amount: "9999999999.99" }).amount, "9999999999.99");
  assert.equal(createRefundPlanInput.parse({ ...request, amount: "005.0", method: "BANK_TRANSFER" }).amount, "5.00");
  assert.equal(createRefundPlanInput.safeParse({ ...request, purpose: "  " }).success, false);
  assert.equal(createRefundPlanInput.safeParse({ ...request, method: "CHEQUE" }).success, false);
  assert.equal(createRefundPlanInput.safeParse({ ...request, recipient: { ...request.recipient, name: "Other" } }).success, false);
  assert.equal(createRefundPlanInput.safeParse({ ...request, idempotencyKey: "x".repeat(65) }).success, false);
  assert.equal(authorizeRefundRecipientInput.safeParse({ ...authorization, recipient: "x".repeat(201) }).success, false);
  assert.equal(authorizeRefundRecipientInput.safeParse({ ...authorization, authorizationReason: " " }).success, false);
});

test("original recipient resolution preserves exact database evidence and prefers the snapshot", () => {
  assert.deepEqual(resolveOriginalRefundRecipient(" Original ", "Current"), { recipient: " Original ", recipientBasis: "SALE_CUSTOMER_SNAPSHOT" });
  assert.deepEqual(resolveOriginalRefundRecipient(" ", "Current"), { recipient: "Current", recipientBasis: "LINKED_CUSTOMER_CURRENT" });
  assert.equal(resolveOriginalRefundRecipient(null, ""), null);
  assert.equal(resolveOriginalRefundRecipient("x".repeat(201), "Current"), null);
});

test("canonical recipient intent matches the PostgreSQL Unicode fixture", () => {
  assert.equal(refundRecipientIntentDigest({
    settlementId: "guard-parent-20", approvedRevisionId: "guard-revision-20", amount: "5.00",
    method: "CASH", recipient: "Réception — අනුමත", planIntentId: "unicode-intent-v1",
  }), "56f5fd1ca91cf9c9f666759997c14ef598a1251cd8ca3ec4d21aa3ae06598af9");
});

test("command digest binds exact normalized input, actor and revision scope", () => {
  const build = (changes: object = {}) => ({ operation: "AUTHORIZE_REFUND_RECIPIENT" as const,
    input: authorizeRefundRecipientInput.parse({ ...authorization, ...changes }) });
  const digest = refundPlanningCommandDigest("actor", build());
  assert.equal(digest, refundPlanningCommandDigest("actor", build({ amount: "5.00", recipient: " Recipient " })));
  assert.notEqual(digest, refundPlanningCommandDigest("other", build()));
  for (const change of [{ amount: "5.01" }, { method: "BANK_TRANSFER" }, { authorizationReason: "Other" },
    { planIntentId: "other" }, { recipient: "Other" }, { approvedRevisionId: "other" }, { settlementId: "other" },
    { saleId: "other" }, { cancellationId: "other" }, { expectedRevisionVersion: 3 }]) {
    assert.notEqual(digest, refundPlanningCommandDigest("actor", build(change)));
  }
  const alternative = (id: string) => ({ operation: "CREATE_REFUND_PLAN" as const, input: createRefundPlanInput.parse({
    ...request, recipient: { mode: "AUTHORIZED_ALTERNATIVE", recipientAuthorizationId: id, planIntentId: "intent" },
  }) });
  assert.notEqual(refundPlanningCommandDigest("actor", alternative("a")), refundPlanningCommandDigest("actor", alternative("b")));
});

test("replay exposes only the original committed version for the matching actor and operation", () => {
  const command = { operation: "CREATE_REFUND_PLAN" as const, input: createRefundPlanInput.parse(request) };
  const stored = { operation: command.operation, actorId: "actor", settlementId: "settlement", revisionId: "revision",
    expectedVersion: 2, resultVersion: 2, resultRefundId: "refund", resultRefundVersion: 1,
    recipientAuthorizationId: null, payloadDigest: refundPlanningCommandDigest("actor", command) };
  assert.deepEqual(interpretRefundPlanningReplay("actor", command, stored), {
    success: true, approvedRevisionId: "revision", revisionVersion: 2, refundId: "refund", refundVersion: 1, replayed: true,
  });
  assert.equal(interpretRefundPlanningReplay("other", command, stored), null);
  assert.equal(interpretRefundPlanningReplay("actor", command, { ...stored, resultRefundVersion: 2 }), null);
});
