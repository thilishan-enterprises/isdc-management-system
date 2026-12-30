import assert from "node:assert/strict";
import test from "node:test";
import { buildSalesCustomerSearch } from "./sales-search";

type FixtureSale = {
  billNumber: string;
  customer: {
    fullName: string;
    nic: string;
    mobile: string;
    additionalMobile: string | null;
    address: string;
    sales: Array<{ billNumber: string; customerSnapshot: Record<string, string | null> | null }>;
  };
};

type ScalarCondition = { equals?: string; contains?: string; mode?: string };
type Where = Record<string, unknown>;

function matchesScalar(actual: string | null, condition: ScalarCondition) {
  if (actual === null) return false;
  const value = condition.mode === "insensitive" ? actual.toLowerCase() : actual;
  const expected = condition.mode === "insensitive"
    ? String(condition.equals ?? condition.contains).toLowerCase()
    : String(condition.equals ?? condition.contains);
  if ("equals" in condition) return value === expected;
  if ("contains" in condition) return value.includes(expected);
  return false;
}

function matchesSnapshot(snapshot: Record<string, string | null> | null, where: Where): boolean {
  if (!snapshot) return false;
  const alternatives = where.OR as Where[] | undefined;
  if (alternatives && !alternatives.some((entry) => matchesSnapshot(snapshot, entry))) return false;
  return Object.entries(where).every(([key, condition]) => {
    if (key === "OR") return true;
    return matchesScalar(snapshot[key] ?? null, condition as ScalarCondition);
  });
}

function matchesCustomer(customer: FixtureSale["customer"], where: Where): boolean {
  const alternatives = where.OR as Where[] | undefined;
  if (alternatives && !alternatives.some((entry) => matchesCustomer(customer, entry))) return false;
  return Object.entries(where).every(([key, condition]) => {
    if (key === "OR") return true;
    if (key === "sales") {
      return customer.sales.some((sale) => {
        const some = (condition as { some: Where }).some;
        if (some.billNumber) return matchesScalar(sale.billNumber, some.billNumber as ScalarCondition);
        const snapshotWhere = (some.customerSnapshot as { is?: Where } | undefined)?.is;
        if (snapshotWhere) return matchesSnapshot(sale.customerSnapshot, snapshotWhere);
        return false;
      });
    }
    return matchesScalar(customer[key as keyof FixtureSale["customer"]] as string | null, condition as ScalarCondition);
  });
}

function matchesSale(sale: FixtureSale, where: Where): boolean {
  const alternatives = where.OR as Where[] | undefined;
  if (alternatives && !alternatives.some((entry) => matchesSale(sale, entry))) return false;
  return Object.entries(where).every(([key, condition]) => {
    if (key === "OR") return true;
    if (key === "billNumber") return matchesScalar(sale.billNumber, condition as ScalarCondition);
    const customerWhere = (condition as { is?: Where }).is;
    if (key === "customer" && customerWhere) return matchesCustomer(sale.customer, customerWhere);
    return false;
  });
}

function fixtureSales(): FixtureSale[] {
  const linkedSales = [
    { billNumber: "4286", customerSnapshot: { fullName: "K D H Abeywardana", nic: "000000006", mobile: "0711415854", additionalMobile: null, address: "Colombo" } },
    { billNumber: "2714", customerSnapshot: { fullName: "K D H Abeywardana", nic: "000000006", mobile: "0711415854", additionalMobile: null, address: "Colombo" } },
  ];
  const linkedCustomer = {
    fullName: "K D H Abeywardana",
    nic: "000000006",
    mobile: "0711415854",
    additionalMobile: "07700004286",
    address: "Colombo",
    sales: linkedSales,
  };
  return [
    { billNumber: "4286", customer: linkedCustomer },
    { billNumber: "2714", customer: linkedCustomer },
    {
      billNumber: "3459",
      customer: {
        fullName: "Kumudu Perera",
        nic: "100000003",
        mobile: "0779834286",
        additionalMobile: "0712344286",
        address: "Galle",
        sales: [{ billNumber: "3459", customerSnapshot: { fullName: "Kumudu Perera", nic: "100000003", mobile: "0779834286", additionalMobile: "0712344286", address: "Galle" } }],
      },
    },
    {
      billNumber: "9182",
      customer: {
        fullName: "Current Customer Name",
        nic: "123456789",
        mobile: "0711111111",
        additionalMobile: null,
        address: "New Street",
        sales: [
          { billNumber: "9182", customerSnapshot: { fullName: "Old Customer Name", nic: "987654321", mobile: "07711114286", additionalMobile: "0760000000", address: "Old Street" } },
          { billNumber: "9183", customerSnapshot: { fullName: "Current Customer Name", nic: "123456789", mobile: "0711111111", additionalMobile: null, address: "New Street" } },
        ],
      },
    },
    {
      billNumber: "9183",
      customer: {
        fullName: "Current Customer Name",
        nic: "123456789",
        mobile: "0711111111",
        additionalMobile: null,
        address: "New Street",
        sales: [
          { billNumber: "9182", customerSnapshot: { fullName: "Old Customer Name", nic: "987654321", mobile: "07711114286", additionalMobile: "0760000000", address: "Old Street" } },
          { billNumber: "9183", customerSnapshot: { fullName: "Current Customer Name", nic: "123456789", mobile: "0711111111", additionalMobile: null, address: "New Street" } },
        ],
      },
    },
  ];
}

function search(query: string, mode: "customer" | "bill" = "customer") {
  const where = buildSalesCustomerSearch(query, mode) as Where;
  return fixtureSales().filter((sale) => matchesSale(sale, where));
}

test("Bill Number mode matches the exact bill and same-customer linked sales only", () => {
  assert.deepEqual(search("4286", "bill").map((sale) => sale.billNumber), ["4286", "2714"]);
});

test("Customer Details mode can find a four-digit mobile fragment", () => {
  assert.deepEqual(search("4286").map((sale) => sale.billNumber), ["4286", "2714", "3459", "9182", "9183"]);
});

test("Customer Details mode retains NIC, name, address and additional mobile matching", () => {
  assert.deepEqual(search("100000003").map((sale) => sale.billNumber), ["3459"]);
  assert.deepEqual(search("Kumudu Perera").map((sale) => sale.billNumber), ["3459"]);
  assert.deepEqual(search("Galle").map((sale) => sale.billNumber), ["3459"]);
  assert.deepEqual(search("0712344286").map((sale) => sale.billNumber), ["3459"]);
});

test("Customer Details mode searches historical sale-time customer snapshots", () => {
  assert.deepEqual(search("Old Customer Name").map((sale) => sale.billNumber), ["9182", "9183"]);
  assert.deepEqual(search("987654321").map((sale) => sale.billNumber), ["9182", "9183"]);
  assert.deepEqual(search("Old Street").map((sale) => sale.billNumber), ["9182", "9183"]);
});

test("current and historical customer names find related bills once each", () => {
  const currentProfileResults = search("Current Customer Name").map((sale) => sale.billNumber);
  const historicalProfileResults = search("Old Customer Name").map((sale) => sale.billNumber);
  assert.deepEqual(currentProfileResults, ["9182", "9183"]);
  assert.deepEqual(historicalProfileResults, ["9182", "9183"]);
  assert.equal(new Set(currentProfileResults).size, currentProfileResults.length);
  assert.equal(new Set(historicalProfileResults).size, historicalProfileResults.length);
  assert.equal(currentProfileResults.length, 2, "The root Sale predicate should produce the accurate filtered count.");
});

test("switching modes changes search conditions from partial identity to exact bill lookup", () => {
  assert.deepEqual(search("4286", "bill").map((sale) => sale.billNumber), ["4286", "2714"]);
  assert.ok(search("4286").some((sale) => sale.billNumber === "3459"));
  const billFilter = JSON.stringify(buildSalesCustomerSearch("4286", "bill"));
  const customerFilter = JSON.stringify(buildSalesCustomerSearch("4286", "customer"));
  assert.match(billFilter, /"equals":"4286"/);
  assert.doesNotMatch(billFilter, /mobile|additionalMobile|nic|fullName|address/);
  assert.match(customerFilter, /"mobile":\{"contains":"4286"/);
});
