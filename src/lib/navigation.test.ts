import assert from "node:assert/strict";
import test from "node:test";
import { getNavigationForRole, getNavigationTitle } from "./navigation";

test("administrator navigation keeps Reports immediately above bottom Settings", () => {
  const groups = getNavigationForRole("ADMIN");
  const items = groups.flatMap(group => group.items);

  assert.deepEqual(items.map(item => item.title), [
    "Dashboard",
    "Add New Sale",
    "Collections",
    "Customer Base",
    "Products",
    "Employees",
    "Vehicles",
    "Users",
    "Customers",
    "Reports",
    "Settings",
  ]);
  assert.equal(groups.some(group => group.title === "Reporting"), false);
  assert.equal(items.at(-2)?.href, "/reports");
  assert.equal(items.at(-1)?.href, "/settings");
});

test("staff navigation retains its role-specific route and hides administrator links", () => {
  const items = getNavigationForRole("STAFF").flatMap(group => group.items);

  assert.deepEqual(items.map(item => item.title), [
    "Dashboard",
    "Add New Sale",
    "Collections",
    "Customer Base",
    "Employees",
    "Vehicles",
    "Customers",
  ]);
  assert.equal(items.find(item => item.title === "Employees")?.href, "/sales/employee-commissions");
  assert.equal(items.some(item => item.title === "Reports" || item.title === "Settings"), false);
});

test("navigation title mapping and destinations stay unchanged", () => {
  assert.equal(getNavigationTitle("/reports/receivables"), "Reports");
  assert.equal(getNavigationTitle("/sales/employee-commissions"), "Employees");
  assert.equal(getNavigationTitle("/sales/7124/edit"), "Sales");
});
