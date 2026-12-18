import type { Prisma } from "@/generated/prisma/client";

export const SALES_SEARCH_MODES = ["customer", "bill"] as const;
export type SalesSearchMode = (typeof SALES_SEARCH_MODES)[number];

function contains(value: string) {
  return { contains: value, mode: "insensitive" as const };
}

export function buildSalesCustomerSearch(
  q: string,
  mode: SalesSearchMode = "customer",
): Prisma.SaleWhereInput {
  const query = q.trim();
  if (mode === "bill") {
    const matchingBill = { equals: query, mode: "insensitive" as const };
    return {
      OR: [
        { billNumber: matchingBill },
        { customer: { is: { sales: { some: { billNumber: matchingBill } } } } },
      ],
    };
  }

  const historicalFields: Prisma.SaleCustomerSnapshotWhereInput = {
    OR: [
      { fullName: contains(query) },
      { nic: contains(query) },
      { mobile: contains(query) },
      { additionalMobile: contains(query) },
      { address: contains(query) },
    ],
  };

  return {
    OR: [
      { billNumber: contains(query) },
      {
        customer: {
          is: {
            OR: [
              { fullName: contains(query) },
              { nic: contains(query) },
              { mobile: contains(query) },
              { additionalMobile: contains(query) },
              { address: contains(query) },
              {
                sales: {
                  some: {
                    customerSnapshot: { is: historicalFields },
                  },
                },
              },
            ],
          },
        },
      },
    ],
  };
}
