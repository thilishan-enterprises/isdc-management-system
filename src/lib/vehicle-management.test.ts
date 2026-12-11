import assert from "node:assert/strict";
import test from "node:test";
import { addCalendarMonths, centsOf, latestMaintenanceDate, normalizeVehicleRegistration, vehicleMaintenanceStatus } from "./vehicle-management";

test("registration comparison ignores case and whitespace while keeping a readable value", () => {
  assert.deepEqual(normalizeVehicleRegistration(" wp   pa-1234 "), { display: "WP PA-1234", normalized: "WPPA-1234" });
  assert.equal(normalizeVehicleRegistration("  "), null);
});

test("maintenance intervals use calendar months and clamp month ends", () => {
  assert.equal(addCalendarMonths("2027-01-31", 1), "2027-02-28");
  assert.equal(addCalendarMonths("2028-01-31", 1), "2028-02-29");
  assert.equal(addCalendarMonths("2027-11-30", 3), "2028-02-29");
  assert.equal(addCalendarMonths("2027-01-01", 0), null);
});

test("maintenance states distinguish overdue, today, soon and unscheduled", () => {
  assert.equal(vehicleMaintenanceStatus(null, "2027-01-01"), "NOT_SCHEDULED");
  assert.equal(vehicleMaintenanceStatus("2026-12-31", "2027-01-01"), "OVERDUE");
  assert.equal(vehicleMaintenanceStatus("2027-01-01", "2027-01-01"), "DUE_TODAY");
  assert.equal(vehicleMaintenanceStatus("2027-01-08", "2027-01-01"), "DUE_SOON");
  assert.equal(vehicleMaintenanceStatus("2027-01-09", "2027-01-01"), "UP_TO_DATE");
});

test("expense conversion uses exact decimal cents", () => {
  assert.equal(centsOf("18500.08"), BigInt(1_850_008));
  assert.equal(centsOf("0"), BigInt(0));
  assert.equal(centsOf("1.234"), null);
});

test("recorded service and opening maintenance use the most recent actual date", () => {
  const opening = new Date("2026-11-15T00:00:00.000Z");
  assert.equal(latestMaintenanceDate(opening, [new Date("2026-09-01T00:00:00.000Z")])?.toISOString().slice(0, 10), "2026-11-15");
  assert.equal(latestMaintenanceDate(opening, [new Date("2026-12-01T00:00:00.000Z")])?.toISOString().slice(0, 10), "2026-12-01");
});
