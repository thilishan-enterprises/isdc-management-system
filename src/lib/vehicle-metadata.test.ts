import assert from "node:assert/strict";
import test from "node:test";
import { parseVehicleMetadata } from "./vehicle-metadata";

test("vehicle metadata accepts optional values and parses exact calendar dates", () => {
  const empty = parseVehicleMetadata({ currentOdometerKm: "", licenceExpiryDate: "", insuranceExpiryDate: "" });
  assert.equal(empty.success, true);
  if (!empty.success) return;
  assert.equal(empty.currentOdometerKm, null);
  assert.equal(empty.licenceExpiryDate, null);
  assert.equal(empty.insuranceExpiryDate, null);

  const parsed = parseVehicleMetadata({ currentOdometerKm: "48210", licenceExpiryDate: "2027-04-30", insuranceExpiryDate: "2027-08-31" });
  assert.equal(parsed.success, true);
  if (!parsed.success) return;
  assert.equal(parsed.currentOdometerKm, 48210);
  assert.equal(parsed.licenceExpiryDate?.toISOString(), "2027-04-30T00:00:00.000Z");
  assert.equal(parsed.insuranceExpiryDate?.toISOString(), "2027-08-31T00:00:00.000Z");
});

test("vehicle metadata rejects fractional, negative, excessive and invalid date values", () => {
  for (const currentOdometerKm of ["-1", "1.5", "2147483648", "abc"]) {
    assert.equal(parseVehicleMetadata({ currentOdometerKm, licenceExpiryDate: "", insuranceExpiryDate: "" }).success, false);
  }
  assert.equal(parseVehicleMetadata({ currentOdometerKm: "0", licenceExpiryDate: "2027-02-29", insuranceExpiryDate: "" }).success, false);
});
