import assert from "node:assert/strict";
import test from "node:test";
import { preferCurrentCustomerProfile } from "./customer-display";

test("active collection workflows prefer current customer details over the sale snapshot", () => {
  const current = {
    fullName: "Current name", nic: "123456789012", mobile: "0770000001",
    additionalMobile: "0710000001", address: "Current address",
  };
  const snapshot = {
    fullName: "Sale-time name", nic: "987654321", mobile: "0770000002",
    additionalMobile: "0710000002", address: "Sale-time address",
  };

  assert.equal(preferCurrentCustomerProfile(current, snapshot), current);
});

test("legacy sales without a snapshot use their linked current customer profile", () => {
  const current = { fullName: "Current name", mobile: "0770000001" };

  assert.equal(preferCurrentCustomerProfile(current, null), current);
});

test("snapshot fallback remains available when current profile data is absent", () => {
  const snapshot = { fullName: "Sale-time name", mobile: "0770000002" };

  assert.equal(preferCurrentCustomerProfile(null, snapshot), snapshot);
});
