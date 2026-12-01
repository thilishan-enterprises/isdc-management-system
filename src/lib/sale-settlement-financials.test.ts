import assert from "node:assert/strict";
import test from "node:test";
import { calculateSettlementFinancials, parseSettlementMoney } from "./sale-settlement-financials";
import { canonicalSettlementEvidence } from "./sale-settlement-evidence";

for (const [advance, posted, retained, gross, obligation] of [
  ["0", "0", "0", "0.00", "0.00"],
  ["25000", "0", "0", "25000.00", "25000.00"],
  ["0", "55000", "0", "55000.00", "55000.00"],
  ["25000", "55000", "15000", "80000.00", "65000.00"],
  ["25000", "55000", "80000", "80000.00", "0.00"],
  ["0.10", "0.20", "0.01", "0.30", "0.29"],
]) {
  test(`advance ${advance}, posted ${posted}, retained ${retained}`, () => {
    const result = calculateSettlementFinancials({
      advance, retained, refunds: [],
      payments: [{ amount: posted, status: "POSTED" }, { amount: "500", status: "VOIDED" }],
    });
    assert.equal(result.gross.toFixed(2), gross);
    assert.equal(result.obligation.toFixed(2), obligation);
  });
}

test("plans and initiated refunds reserve exactly once and cannot over-reserve", () => {
  const refunds = [
    { id: "plan", amount: "20000", status: "PLANNED", reversals: [] },
    { id: "started", amount: "30000", status: "INITIATED", initiatedAt: true, reversals: [] },
  ] as const;
  const input = { advance: "65000", payments: [], retained: "0", refunds };
  assert.equal(calculateSettlementFinancials(input).available.toFixed(2), "15000.00");
  assert.throws(() => calculateSettlementFinancials({
    ...input, refunds: [...refunds, { id: "excess", amount: "15000.01", status: "PLANNED", reversals: [] }],
  }), /INCONSISTENT_FINANCIAL_EVIDENCE/);
});

test("partial reversals preserve the original confirmed disbursement", () => {
  const result = calculateSettlementFinancials({
    advance: "70000", payments: [], retained: "0",
    refunds: [
      { id: "paid", amount: "20000", status: "PARTIALLY_REVERSED", initiatedAt: true, paidAt: true, confirmedByUserId: "admin", reversals: [{ id: "reversal", amount: "5000" }] },
      { id: "plan", amount: "15000", status: "PLANNED", reversals: [] },
    ],
  });
  assert.deepEqual([result.disbursed, result.net, result.remaining, result.available].map((amount) => amount.toFixed(2)),
    ["20000.00", "15000.00", "55000.00", "40000.00"]);
});

test("confirmed uncleared recovery increases mathematical capacity only until whole clearance", () => {
  const refund = { id: "paid", amount: "400.25", status: "PARTIALLY_REVERSED" as const,
    initiatedAt: true, paidAt: true, confirmedByUserId: "admin" };
  const input = { advance: "1000.00", payments: [], retained: "0.00" };
  const plan = { id: "plan", amount: "300.10", status: "PLANNED" as const, reversals: [] };
  const calculate = (awaitingClearance: boolean, planned = plan) => calculateSettlementFinancials({
    ...input, refunds: [{ ...refund, reversals: [{ id: "recovery", amount: "100.05", awaitingClearance }] }, planned],
  });
  const held = calculate(true);
  assert.deepEqual([held.available, held.unclearedRecovery, held.operationalAvailable, held.reserved]
    .map(amount => amount.toFixed(2)), ["399.70", "100.05", "299.65", "300.10"]);
  assert.equal(calculate(false).operationalAvailable.toFixed(2), "399.70");
  assert.throws(() => calculate(true, { ...plan, amount: "599.76" }), /INCONSISTENT_FINANCIAL_EVIDENCE/);
});

test("cleared recovery permits gross historical disbursements to exceed the obligation", () => {
  const terms = { amount: "100.00", initiatedAt: true, paidAt: true, confirmedByUserId: "admin" };
  const result = calculateSettlementFinancials({
    advance: "100.00", retained: "0", payments: [], refunds: [
      { ...terms, id: "first", status: "REVERSED", reversals: [{ id: "recovery", amount: "100.00" }] },
      { ...terms, id: "second", status: "PAID", reversals: [] },
    ],
  });
  assert.equal(result.disbursed.toFixed(2), "200.00");
  assert.equal(result.net.toFixed(2), "100.00");
  assert.equal(result.operationalAvailable.toFixed(2), "0.00");
});

test("rejects invalid monetary strings and aggregate overflow", () => {
  for (const value of ["-1", "+1", "0.001", "1e2", "1,000", "NaN", "Infinity", "10000000000", "LKR 5"]) {
    assert.throws(() => parseSettlementMoney(value));
  }
  assert.equal(parseSettlementMoney("9999999999.99").toFixed(2), "9999999999.99");
  assert.throws(() => calculateSettlementFinancials({
    advance: "9999999999.99", payments: [{ amount: "0.01", status: "POSTED" }], retained: "0", refunds: [],
  }), /MONEY_OVERFLOW/);
});

test("financial evidence is stable across order and detects same-total identity changes", () => {
  const payments = [{ id: "p2", amount: "0.2" }, { id: "p1", amount: "1" }];
  const first = canonicalSettlementEvidence("sale", "0", payments);
  assert.deepEqual(canonicalSettlementEvidence("sale", "0.00", [...payments].reverse()), first);
  const different = canonicalSettlementEvidence("sale", "0", [{ ...payments[0], id: "p3" }, payments[1]]);
  assert.equal(different.gross, first.gross);
  assert.notEqual(different.digest, first.digest);
  assert.notEqual(canonicalSettlementEvidence("sale", "0", [{ ...payments[0], amount: "0.21" }, payments[1]]).digest, first.digest);
});

test("unused terminal plans release capacity and cannot carry execution evidence", () => {
  const evidence = { terminalAt: new Date("2026-11-26"), terminalByUserId: "admin", terminalReason: "Synthetic transition" };
  for (const status of ["WITHDRAWN", "SUPERSEDED"] as const) {
    const refund = { id: status, status, amount: "20.05", ...evidence, reversals: [] };
    const input = { advance: "20.05", payments: [], retained: "0", refunds: [refund] };
    const result = calculateSettlementFinancials(input);
    assert.equal(result.disbursed.toFixed(2), "0.00");
    assert.equal(result.reserved.toFixed(2), "0.00");
    assert.equal(result.available.toFixed(2), "20.05");
    for (const update of [{ terminalReason: " " }, { terminalAt: undefined }, { initiatedAt: true },
      { failedAt: true }, { paidAt: true }, { confirmedByUserId: "admin" }, { failureReason: "Unexpected" },
      { reversals: [{ id: "r", amount: "0.01" }] }]) {
      assert.throws(() => calculateSettlementFinancials({ ...input, refunds: [{ ...refund, ...update }] }),
        /INCONSISTENT_FINANCIAL_EVIDENCE/);
    }
  }
});

test("ambiguous failed history does not expose safe availability", () => {
  const refund = { id: "legacy-failed", amount: "1.00", status: "FAILED" as const,
    failedAt: new Date("2026-11-26T01:00:00Z"), failureReason: "Synthetic failure", reversals: [] };
  const input = { advance: "1.00", payments: [], retained: "0", refunds: [refund] };
  assert.throws(() => calculateSettlementFinancials(input), /INCONSISTENT_FINANCIAL_EVIDENCE/);
  const resolved = { ...refund, initiatedAt: new Date("2026-11-26T00:00:00Z") };
  assert.equal(calculateSettlementFinancials({ ...input, refunds: [resolved] }).available.toFixed(2), "1.00");
});

test("lifetime confirmed and reversed aggregates retain exact wide precision", () => {
  const amount = "9999999999.99";
  const refunds = ["first", "second"].map(id => ({
    id, amount, status: "REVERSED" as const, initiatedAt: true, paidAt: true,
    confirmedByUserId: "admin", reversals: [{ id: `reverse-${id}`, amount }],
  }));
  const result = calculateSettlementFinancials({ advance: amount, payments: [], retained: "0.01", refunds });
  assert.equal(result.disbursed.toFixed(2), "19999999999.98");
  assert.equal(result.reversed.toFixed(2), "19999999999.98");
  assert.equal(result.net.toFixed(2), "0.00");
  assert.equal(result.available.toFixed(2), "9999999999.98");
});
