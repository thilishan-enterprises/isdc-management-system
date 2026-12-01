import { Suspense } from "react";
import { connection } from "next/server";

import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth-guards";
import { Card, CardContent } from "@/components/ui/card";
import { SaleForm } from "../_components/sale-form";
import { RecentSalesTable } from "../_components/recent-sales-table";
import { calculateRecentSaleFinancials } from "../_lib/recent-sale-financials";
import { RouteToast } from "@/components/common/route-toast";

type PageProps = {
  searchParams: Promise<{
    created?: string;
    error?: string;
    bill?: string;
  }>;
};

function PageFallback() {
  return (
    <div className="mx-auto w-full max-w-[1440px] space-y-4" role="status">
      <div className="h-8 w-64 animate-pulse rounded-lg bg-muted" />
      <div className="h-72 animate-pulse rounded-xl bg-muted" />
      <span className="sr-only">Loading sale registration...</span>
    </div>
  );
}

function getTodayInSriLanka() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Colombo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());

  const values = Object.fromEntries(
    parts.map((part) => [part.type, part.value]),
  );

  return `${values.year}-${values.month}-${values.day}`;
}

export default function RegisterSalePage({ searchParams }: PageProps) {
  return (
    <Suspense fallback={<PageFallback />}>
      <RegisterSaleContent searchParams={searchParams} />
    </Suspense>
  );
}

async function RegisterSaleContent({ searchParams }: PageProps) {
  await connection();
  await searchParams;
  const session = await requireUser();

  const [products, employees, recentSales] = await Promise.all([
    prisma.product.findMany({
      where: {
        isActive: true,
      },
      orderBy: { name: "asc" },
      select: {
        id: true,
        name: true,
        price: true,
        stockQuantity: true,
        productBrands: {
          where: { isActive: true },
          orderBy: { brand: { name: "asc" } },
          select: {
            id: true,
            brandId: true,
            price: true,
            stockQuantity: true,
            brand: {
              select: { name: true },
            },
          },
        },
      },
    }),

    prisma.employee.findMany({
      where: { isActive: true },
      orderBy: { fullName: "asc" },
      select: { id: true, fullName: true },
    }),

    prisma.sale.findMany({
      orderBy: { createdAt: "desc" },
      take: 10,
      select: {
        id: true,
        billNumber: true,
        saleDate: true,
        totalAmount: true,
        advancePayment: true,

        customer: {
          select: {
            fullName: true,
          },
        },

        // Immutable customer details captured when this bill was registered.
        customerSnapshot: {
          select: {
            fullName: true,
          },
        },

        salesEmployee: {
          select: {
            fullName: true,
          },
        },

        payments: {
          where: { status: "POSTED" },
          select: { amount: true },
        },

        installments: {
          orderBy: {
            installmentNumber: "asc",
          },
          take: 1,
          select: {
            scheduledAmount: true,
          },
        },
      },
    }),
  ]);

  const serializedProducts = products.map((product) => ({
    id: product.id,
    name: product.name,
    price: String(product.price),
    stockQuantity: product.stockQuantity,
    productBrands: product.productBrands.map((option) => ({
      id: option.id,
      brandId: option.brandId,
      brandName: option.brand.name,
      price: String(option.price),
      stockQuantity: option.stockQuantity,
    })),
  }));

  const recentSaleRows = recentSales.map((sale) => {
    const customer = sale.customerSnapshot ?? sale.customer;
    const financials = calculateRecentSaleFinancials({
      totalAmount: String(sale.totalAmount),
      advancePayment: String(sale.advancePayment),
      postedPayments: sale.payments.map((payment) => ({
        amount: String(payment.amount),
      })),
      installments: [],
    });

    return {
      id: sale.id,
      billNumber: sale.billNumber,
      customerName: customer.fullName,
      totalAmount: String(sale.totalAmount),
      advancePayment: String(sale.advancePayment),
      outstandingAmount: (financials.outstandingCents / 100).toFixed(2),
      firstInstallmentAmount: sale.installments[0]
        ? String(sale.installments[0].scheduledAmount)
        : null,
      saleDate: sale.saleDate.toISOString(),
      salesmanName: sale.salesEmployee?.fullName ?? null,
    };
  });

  return (
    <div className="mx-auto w-full max-w-[1440px] space-y-5">
      <RouteToast messages={saleToastMessages} />

      <SaleForm
        products={serializedProducts}
        employees={employees}
        canManageEmployees={session.user.role === "ADMIN"}
        today={getTodayInSriLanka()}
      />

      {/* Recent sales */}
      <Card className="overflow-hidden border-border/70 shadow-sm">
        <CardContent className="p-0">
          <RecentSalesTable sales={recentSaleRows} />
        </CardContent>
      </Card>
    </div>
  );
}

const saleToastMessages = {
  created: {
    type: "success",
    title: "Sale Registered Successfully",
    description: "Bill #{bill} has been registered successfully.",
    clearParams: ["bill"],
  },
} as const;
