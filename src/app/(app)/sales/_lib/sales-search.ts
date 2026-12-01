import type { Prisma } from "@/generated/prisma/client";

function contains(value: string) {
  return { contains: value, mode: "insensitive" as const };
}

export function buildSalesCustomerSearch(q: string): Prisma.SaleWhereInput {
  const historicalFields: Prisma.SaleCustomerSnapshotWhereInput = {
    OR: [
      { fullName: contains(q) },
      { nic: contains(q) },
      { mobile: contains(q) },
      { additionalMobile: contains(q) },
      { address: contains(q) },
    ],
  };

  return {
    OR: [
      { billNumber: contains(q) },
      {
        customer: {
          is: {
            OR: [
              { fullName: contains(q) },
              { nic: contains(q) },
              { mobile: contains(q) },
              { additionalMobile: contains(q) },
              { address: contains(q) },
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
