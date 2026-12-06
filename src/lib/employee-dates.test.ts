import test from "node:test";
import assert from "node:assert/strict";
import { describeEmployeeAttendance, employeeDay, employeeMonth, dateText, operationalEmployeeOptions, withinEmployment } from "./employee-dates";

test("attendance uses qualifying activity on known employment dates and preserves manual overrides", () => {
  const employee = { joiningDate: employeeDay("2024-02-01"), resignationDate: employeeDay("2024-02-10") };
  const today = "2024-02-08";
  assert.equal(describeEmployeeAttendance("2024-02-02", employee, false, undefined, today).label, "Absent");
  assert.equal(describeEmployeeAttendance("2024-02-02", employee, true, undefined, today).label, "Present");
  assert.equal(describeEmployeeAttendance(today, employee, false, undefined, today).label, "In progress");
  assert.equal(describeEmployeeAttendance("2024-02-09", employee, false, undefined, today).label, "Upcoming");
  assert.equal(describeEmployeeAttendance("2024-01-31", employee, false, undefined, today).label, "Not employed");
  assert.equal(describeEmployeeAttendance("2024-02-02", { joiningDate: null, resignationDate: null }, false, undefined, today).label, "Not recorded");
  assert.deepEqual(describeEmployeeAttendance("2024-02-02", employee, true, "LEAVE", today),
    { label: "Leave", manual: true, conflict: true });
});

test("shows every calendar day including leap day", () => {
  const result = employeeMonth("2024-02", "2024-03-04");
  assert.equal(result.days.length, 29);
  assert.equal(result.days.at(-1), "2024-02-29");
  assert.equal(dateText(result.end), "2024-03-01");
  assert.equal(employeeDay("2023-02-29"), null);
});

test("current Asia/Colombo month stops at the provided business date", () => {
  assert.deepEqual(employeeMonth("2026-12", "2026-12-03").days, ["2026-12-01", "2026-12-02", "2026-12-03"]);
  assert.equal(employeeMonth("2027-01", "2026-12-03").month, "2026-12");
});

test("known employment dates are inclusive and missing dates remain unknown", () => {
  const employee = { joiningDate: employeeDay("2024-02-01"), resignationDate: employeeDay("2024-02-10") };
  assert.equal(withinEmployment("2024-01-31", employee), false);
  assert.equal(withinEmployment("2024-02-01", employee), true);
  assert.equal(withinEmployment("2024-02-10", employee), true);
  assert.equal(withinEmployment("2024-02-11", employee), false);
  assert.equal(withinEmployment("2024-02-11", { joiningDate: null, resignationDate: null }), true);
  assert.deepEqual(operationalEmployeeOptions([{ id: "e", fullName: "Example", resignationDate: employee.resignationDate }], "2024-02-11"),
    [{ id: "e", fullName: "Example", currentEligible: false }]);
});
