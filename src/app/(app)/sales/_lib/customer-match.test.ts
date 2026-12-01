import assert from "node:assert/strict";
import test from "node:test";
import {
  analyzeIdentifierMatches,
  rankCustomerMatches,
} from "./customer-match";

test("ranks NIC and mobile matches above name and address suggestions", () => {
  const ranked = rankCustomerMatches([
    { customerId: "name", matchedBy: ["Current customer name"] },
    { customerId: "mobile", matchedBy: ["Historical primary mobile"] },
    { customerId: "nic", matchedBy: ["Current NIC"] },
  ]);

  assert.deepEqual(
    ranked.map((match) => match.customerId),
    ["nic", "mobile", "name"],
  );
});

test("detects identifier fields that point to different customers", () => {
  assert.deepEqual(
    analyzeIdentifierMatches([
      { customerId: "a", matchedBy: ["Current NIC"] },
      { customerId: "b", matchedBy: ["Current primary mobile"] },
    ]),
    { hasIdentifierMatch: true, hasIdentifierConflict: true },
  );
});

test("name and address suggestions still permit a genuinely new customer", () => {
  assert.deepEqual(
    analyzeIdentifierMatches([
      {
        customerId: "a",
        matchedBy: ["Current customer name", "Historical address"],
      },
    ]),
    { hasIdentifierMatch: false, hasIdentifierConflict: false },
  );
});
