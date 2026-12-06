import assert from "node:assert/strict";
import test from "node:test";
import { Prisma } from "@/generated/prisma/client";
import { allocateCommissionPayment, type CommissionBalance } from "./employee-commission-balances";

const row = (day: string, unpaid: string): CommissionBalance => ({
  businessDate: new Date(day), earned: new Prisma.Decimal(0), paid: new Prisma.Decimal(0),
  unpaid: new Prisma.Decimal(unpaid), unresolved: 0,
});

test("uses oldest known balances after applying forward credit once", () => {
  const plan = allocateCommissionPayment([
    row("2024-01-01", "100"), row("2024-01-02", "-1000"),
    row("2024-01-03", "3000"), row("2024-01-04", "100"),
  ], BigInt(215000));
  assert.deepEqual(plan.credit.map(transfer => transfer.value), [BigInt(100000)]);
  assert.deepEqual(plan.cash.map(payment => payment.amount), ["100.00", "2000.00", "50.00"]);
  assert.equal(plan.unallocated, BigInt(0));
});
